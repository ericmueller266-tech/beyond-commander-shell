// 把 testset/*.jsonl 展开成逐条测试题 testset/items.jsonl（固定顺序，可重复生成）。
// 三语对照的题（单句、长句、口语、数字）每组分到三个方向，两种轮换：
//   A：中→英、西→中、英→西      B：英→中、中→西、西→英
// 这样六个方向题量相同。歧义题按原文语言出两道（译成另外两种语言），带上下文。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) =>
  readFileSync(join(here, "testset", name), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
const CODE = { zh: "zh-CN", en: "en", es: "es" };
const PATTERN_A = [["zh", "en"], ["es", "zh"], ["en", "es"]];
const PATTERN_B = [["en", "zh"], ["zh", "es"], ["es", "en"]];
// 用途：自己写的（原文中文，或英西互译）= 输入翻译；译成中文 = 消息翻译
const laneOf = (src, tgt) => (tgt === "zh" ? "bubble" : "draft");

const items = [];
function triples(file, cat, total) {
  const rows = read(file);
  const out = [];
  rows.forEach((row, i) => {
    for (const [s, t] of i % 2 === 0 ? PATTERN_A : PATTERN_B) {
      out.push({
        id: `${row.id}-${s}-${t}`,
        cat,
        src: CODE[s],
        tgt: CODE[t],
        text: row[s],
        ref: row[t],
        ctx: [],
        author: t === "zh" ? "them" : "me",
        lane: laneOf(s, t),
        checks: row.checks || [],
      });
    }
  });
  // 34 组 × 3 = 102 道，去掉最后两组里的英→西、西→英各一道，凑整 100 道（各方向 17/17/17/17/16/16）
  if (total && out.length > total) {
    const drop = new Set();
    for (let i = out.length - 1; i >= 0 && drop.size < out.length - total; i--) {
      const it = out[i];
      if ((it.src === "en" && it.tgt === "es") || (it.src === "es" && it.tgt === "en")) {
        if (![...drop].some((j) => out[j].src === it.src)) drop.add(i);
      }
    }
    return out.filter((_, i) => !drop.has(i));
  }
  return out;
}
items.push(...triples("single.jsonl", "single"));
items.push(...triples("long.jsonl", "long", 100));
items.push(...triples("colloquial.jsonl", "colloquial", 100));
items.push(...triples("numbers.jsonl", "numbers", 100));
for (const row of read("ambiguity.jsonl")) {
  for (const [t, ref] of Object.entries(row.refs)) {
    const ctx = Array.isArray(row.ctx) ? row.ctx : row.ctx?.[t] || [];
    items.push({
      id: `${row.id}-${row.src}-${t}`,
      cat: "ambiguity",
      src: CODE[row.src],
      tgt: CODE[t],
      text: row.text,
      ref,
      ctx,
      author: row.src === "zh" ? "me" : "them",
      lane: laneOf(row.src, t),
      checks: [],
      note: row.note,
    });
  }
}
const ids = new Set();
for (const it of items) {
  if (ids.has(it.id)) throw new Error("duplicate id " + it.id);
  ids.add(it.id);
  if (!it.text || !it.ref) throw new Error("empty text/ref " + it.id);
}
writeFileSync(join(here, "testset", "items.jsonl"), items.map((x) => JSON.stringify(x)).join("\n") + "\n");
const count = {};
for (const it of items) {
  const k = it.cat + " " + it.src + ">" + it.tgt;
  count[k] = (count[k] || 0) + 1;
}
const byCat = {};
for (const it of items) byCat[it.cat] = (byCat[it.cat] || 0) + 1;
console.log("items", items.length, JSON.stringify(byCat));
console.log(Object.entries(count).map(([k, v]) => k + ": " + v).join("\n"));
