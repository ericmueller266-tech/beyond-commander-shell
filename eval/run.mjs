// 翻译准确性测试：用同一批题，分别按“优化前”“优化后”的代码向真实的翻译渠道发请求，记下译文、耗时、用量。
// 用法：node eval/run.mjs --channel hymt|edge|google --version before|after|auto --shard 0/4 --out results/x.jsonl --core <bt-translate-core.js>
// auto 只用于微软：优化后的接口，但不告诉原文语言（单独看“告诉原文语言”这一项有没有用）
// repeat 只用于混元：优化后的代码再跑一遍。混元按官方参数随机采样（temperature 0.7），同样的代码两次结果也会有差别，
// 用“优化后 vs 再跑一遍”的差别当噪声水平，看优化前后的差别是不是比噪声大
// 腾讯混元：需要本机 127.0.0.1:8991 已经跑着 llama-server（和指挥舱同样的启动参数）；传 --pid 可记录它的 CPU 和内存。
// 只测不需要密钥的渠道。付费 AI 渠道没有密钥，不在这里测，报告里写“未实测”。
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, def = "") => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const channel = arg("channel"),
  version = arg("version"),
  shardSpec = arg("shard", "0/1"),
  [shard, shards] = (shardSpec || "").split("/").map(Number),
  outFile = resolve(arg("out", `results/${channel}-${version}-${shard}.jsonl`)),
  corePath = resolve(arg("core", join(here, "../payload/resources/app/patch/contentscript/bt-translate-core.js"))),
  pid = Number(arg("pid", "0")) || 0,
  limit = Number(arg("limit", "0")) || 0,
  pace = Number(arg("pace", channel === "hymt" ? "0" : "700"));
// v-xxx 只用于混元：产品里现在的代码（同 after），用来比较不同的模型精度 / 采样温度（见 .github/workflows/hymt-variants.yml）
const variant = /^v-[a-z0-9]+$/.test(version);
if (!["hymt", "edge", "google"].includes(channel) || (!variant && !["before", "after", "auto", "repeat"].includes(version)) ||
    (version === "auto" && channel !== "edge") || ((version === "repeat" || variant) && channel !== "hymt")) {
  console.error("usage: --channel hymt|edge|google --version before|after (|auto for edge, |repeat for hymt)");
  process.exit(2);
}
if (!/^\d+\/\d+$/.test(shardSpec) || !Number.isSafeInteger(shards) || shard >= shards) {
  throw new Error("Invalid --shard, expected 0 <= index < count");
}
const core = require(corePath);
const base = require(join(here, "baseline.cjs"));
let items = readFileSync(join(here, "testset/items.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((_, i) => i % shards === shard);
const shardIds = new Set(items.map(item => item.id));
if (limit) items = items.slice(0, limit);
mkdirSync(dirname(outFile), { recursive: true });
const done = new Set();
if (existsSync(outFile)) {
  const previous = readFileSync(outFile, "utf8");
  for (const line of previous.split("\n").filter(l => l.trim())) {
    const row = JSON.parse(line);
    if (row.channel !== channel || row.version !== version || !shardIds.has(row.id) || done.has(row.id))
      throw new Error("Cannot resume, existing rows conflict with the selected evaluation");
    done.add(row.id);
  }
  if (previous && !previous.endsWith("\n")) appendFileSync(outFile, "\n");
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===== llama-server 进程的 CPU 和内存（Linux /proc） =====
function procSample() {
  if (!pid) return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(fields[11]) + Number(fields[12]); // utime + stime
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const kb = (k) => Number((status.match(new RegExp("^" + k + ":\\s+(\\d+)", "m")) || [])[1] || 0);
    return { cpuMs: (ticks * 1000) / 100, rssKb: kb("VmRSS"), hwmKb: kb("VmHWM") };
  } catch {
    return null;
  }
}

// HY_TEMP：覆盖混元请求里的 temperature（比较采样温度用）
const hyTemp = process.env.HY_TEMP ? Number(process.env.HY_TEMP) : null;
async function post(url, body, timeoutMs, headers = {}) {
  if (hyTemp !== null && Number.isFinite(hyTemp) && body && typeof body === "object" && "temperature" in body) body = { ...body, temperature: hyTemp };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  return { status: res.status, text };
}

// ===== 腾讯混元 =====
async function hymtBefore(it) {
  let { body, hasHistory } = base.hymtBody(it.text, it.tgt, { lane: it.lane, context: it.ctx });
  const timeout = base.hymtTimeout(it.text);
  let r = await post(core.HYMT.url, body, timeout);
  let attempts = 1;
  if ((r.status === 400 || r.status === 500) && hasHistory && /context|n_ctx|exceed|kv cache|too long/i.test(r.text)) {
    ({ body } = base.hymtBody(it.text, it.tgt, { lane: it.lane, context: it.ctx, noHistory: true }));
    r = await post(core.HYMT.url, body, timeout);
    attempts++;
  }
  if (r.status < 200 || r.status >= 300) return { out: "", error: "HTTP " + r.status, attempts };
  const data = JSON.parse(r.text);
  const choice = data?.choices?.[0];
  const acc = base.hymtAccept(choice?.message?.content, it.tgt);
  return {
    out: acc.out,
    raw: choice?.message?.content || "",
    error: acc.why,
    finish: choice?.finish_reason || "",
    usage: data?.usage || null,
    attempts,
  };
}
// 优化后：直接调用产品里同一个函数 core.hymtTranslate（网页补丁、Signal 也是调它）
async function hymtAfter(it) {
  const r = await core.hymtTranslate({
    text: it.text,
    to: it.tgt,
    context: it.ctx,
    post,
    timeoutMs: core.hymtTimeout(it.text),
  });
  return {
    out: r.ok ? r.text : "",
    raw: r.raw,
    error: r.error,
    finish: r.truncated ? "length" : "stop",
    usage: r.usage,
    attempts: r.attempts,
  };
}

// ===== 微软（免费） =====
// 优化前：原来的写法，先取令牌（edge.microsoft.com/translate/auth）再请求 api-edge。2026 年 7–8 月起微软停用了这个接口，
// 预计一条都翻不出来（产品里会悄悄改走谷歌）。照原样跑，如实记下结果。
const edgeAuth = { token: "", exp: 0 };
async function edgeToken() {
  if (edgeAuth.token && Date.now() < edgeAuth.exp) return edgeAuth.token;
  const res = await fetch("https://edge.microsoft.com/translate/auth", { signal: AbortSignal.timeout(10000) });
  const tok = (await res.text()).trim();
  if (res.status !== 200 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok))
    throw Object.assign(new Error("edge auth " + res.status), { permanent: res.status >= 400 && res.status < 500 && res.status !== 429 });
  edgeAuth.token = tok;
  edgeAuth.exp = Date.now() + 8 * 60 * 1000;
  return tok;
}
// 优化后：Edge 浏览器自带翻译现在用的接口（产品里调的是同一份公共代码 core.EDGE_URL / edgeQuery / edgeBody / edgeParse）
async function edgeNow(it) {
  const query = core.edgeQuery(it.tgt, version === "auto" ? "" : core.sourceHint(it.text));
  const r = await post(core.EDGE_URL + "?" + query, core.edgeBody(it.text), 15000);
  const p = core.edgeParse(r.status, r.text);
  if (!p.ok) return { out: "", error: p.error, retry: r.status === 429 || r.status >= 500, query };
  return { out: p.text, error: "", query };
}
async function edge(it) {
  if (version !== "before") return edgeNow(it);
  const query = base.edgeQuery(it.tgt);
  const tok = await edgeToken();
  const r = await post("https://api-edge.cognitive.microsofttranslator.com/translate?" + query, [{ Text: it.text }], 15000, {
    Authorization: "Bearer " + tok,
  });
  if (r.status === 401) edgeAuth.exp = 0;
  if (r.status < 200 || r.status >= 300) return { out: "", error: "HTTP " + r.status, retry: r.status === 429 || r.status >= 500 || r.status === 401 };
  const out = JSON.parse(r.text)?.[0]?.translations?.[0]?.text || "";
  return { out: out.trim(), error: out.trim() ? "" : "空结果", query };
}

// ===== 谷歌（免费） =====
async function google(it) {
  const query = version === "before" ? base.googleQuery(it.text, it.tgt) : core.googleQuery(it.text, it.tgt, core.sourceHint(it.text));
  const res = await fetch("https://translate.googleapis.com/translate_a/single?" + query, { signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  if (res.status < 200 || res.status >= 300)
    return { out: "", error: "HTTP " + res.status, retry: res.status === 429 || res.status >= 500 };
  const data = JSON.parse(text);
  const out = (data?.[0] || []).map((row) => row?.[0] || "").join("");
  return { out: out.trim(), error: out.trim() ? "" : "空结果", query: query.replace(/&q=.*/, "") };
}

const run = { hymt: version === "before" ? hymtBefore : hymtAfter, edge, google }[channel];   // v-xxx 也走 hymtAfter
console.log(`[${channel} ${version}] shard ${shard}/${shards}: ${items.length} items (${done.size} already done), core ${core.VERSION}`);
const start = procSample();
let n = 0,
  fails = 0;
for (const it of items) {
  if (done.has(it.id)) continue;
  let row,
    tries = 0;
  const before = procSample();
  const t0 = performance.now();
  for (;;) {
    tries++;
    try {
      row = await run(it);
    } catch (e) {
      // 混元超时就是这台机器算得太慢，算失败、不重试（和指挥舱一样）；免费渠道的网络错误重试
      // 404 这类说明接口已经不在了：不重试（不然每题白等 9 秒）
      row = { out: "", error: String(e?.name === "TimeoutError" ? "超时" : e?.message || e), retry: channel !== "hymt" && !e?.permanent };
    }
    // 网络抖动、限流：等一会儿再试（最多 3 次），不把云端网络问题算成翻译失败；两个版本规则一样
    if (row.retry && tries < 3) {
      await sleep(3000 * tries);
      continue;
    }
    break;
  }
  const ms = Math.round(performance.now() - t0);
  const after = procSample();
  const rec = {
    id: it.id,
    channel,
    version,
    out: row.out || "",
    ok: !!row.out,
    error: row.error || "",
    ms,
    tries,
    attempts: row.attempts || 1,
    finish: row.finish || "",
    usage: row.usage || null,
    raw: row.raw && row.raw !== row.out ? String(row.raw).slice(0, 2000) : undefined,
    query: row.query,
    cpuMs: before && after ? Math.round(after.cpuMs - before.cpuMs) : undefined,
    rssKb: after?.rssKb,
  };
  appendFileSync(outFile, JSON.stringify(rec) + "\n");
  n++;
  if (!rec.ok) fails++;
  if (n % 25 === 0) console.log(`  ${n} done, ${fails} failed, last ${ms} ms`);
  if (pace) await sleep(pace);
}
const end = procSample();
const summary = { channel, version, shard, shards, items: items.length, ran: n, failed: fails, core: core.VERSION, proc: { start, end } };
writeFileSync(outFile.replace(/\.jsonl$/i, "") + ".summary.json", JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary));
