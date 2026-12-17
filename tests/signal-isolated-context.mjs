// 网页桥只连 Signal 自己的隔离环境（installer/signal-isolated-context.patch）
// 指挥舱内嵌桌面端时，每接管一次就往 Signal 页面加一个 bt_sd_* 隔离环境；Runtime.enable 重放时它们排在
// Electron 预加载环境后面。原来“来一个隔离环境就用一个”，网页桥重启后连到 bt_sd_* 里，一直读不到消息。
// 改名的环境（Signal 将来不叫 Electron Isolated Context）不按到达顺序选：确认里面有 Signal 的数据，恰好一个才用。
// 用法：node tests/signal-isolated-context.mjs <网页桥 src/cdp.js>
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(process.argv[2]).href);
const { CdpClient, isolatedContextRank, SIGNAL_PROBE } = mod;
let failed = false; const ok = (v, what) => { console.log((v ? 'ok   ' : 'FAIL ') + what); if (!v) failed = true; };
const ctx = (id, name, type) => ({ id, origin: 'file://', name, auxData: { isDefault: type === 'default', type, frameId: 'F' } });
const created = (c, x) => c._onMessage({ data: JSON.stringify({ method: 'Runtime.executionContextCreated', params: { context: x } }) });
const destroyed = (c, id) => c._onMessage({ data: JSON.stringify({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: id } }) });
const until = async (cond, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await new Promise((r) => setTimeout(r, 10)); } return cond(); };
const bt = (n) => 'bt_sd_' + n.repeat(32).slice(0, 32);   // 指挥舱真实的环境名：bt_sd_ + 32 位十六进制

// 已连上的客户端；_send 换成假的：只回答“这个环境里有没有 Signal 数据”（delay：回答前先等，模拟确认还在路上）
const client = (data = new Set(), delay = 0) => {
  const c = new CdpClient({ port: 1 });
  c._connected = true; c.probeRetryMs = 20; c.probes = 0; c.answered = 0;
  c._send = async (method, params = {}) => {
    if (method === 'Runtime.evaluate' && params.expression === SIGNAL_PROBE) {
      c.probes++;
      if (delay) await new Promise((r) => setTimeout(r, delay));
      c.answered++;
      return { result: { type: 'boolean', value: data.has(params.contextId) } };
    }
    return {};
  };
  return c;
};
const rounds = (c, n, per) => { const start = c.probes; return until(() => c.probes >= start + n * per); };

ok(typeof isolatedContextRank === 'function' && typeof SIGNAL_PROBE === 'string' &&
   isolatedContextRank(ctx(2, 'Electron Isolated Context', 'isolated')) === 2 &&
   isolatedContextRank(ctx(5, 'bt_sd_6f96a9a24f0a4dc9a8f17a9270d34b16', 'isolated')) === 0 &&
   isolatedContextRank(ctx(5, 'bt_patch', 'isolated')) === 0 &&
   isolatedContextRank(ctx(6, 'Some Other World', 'isolated')) === 1 &&
   isolatedContextRank(ctx(7, 'bt_other', 'isolated')) === 1 &&
   isolatedContextRank(ctx(8, 'bt_sd_short', 'isolated')) === 1 &&
   isolatedContextRank(ctx(1, '', 'default')) === 0, 'rank: Electron world first; only cockpit worlds (bt_patch, bt_sd_<32 hex>) and the main world never; other names need confirming');

// 2026-12-17 真机上 Account4 的重放顺序
const c = client(new Set([31]));
let changes = 0, lost = 0; c.on('context-changed', () => changes++); c.on('context-lost', () => lost++);
for (const x of [ctx(10, bt('6f96'), 'isolated'), ctx(9, bt('f80a'), 'isolated'), ctx(8, bt('d2b7'), 'isolated'), ctx(7, bt('860d'), 'isolated'),
  ctx(4, bt('c452'), 'isolated'), ctx(3, bt('568d'), 'isolated'), ctx(2, 'Electron Isolated Context', 'isolated'),
  ctx(6, bt('7f2e'), 'isolated'), ctx(12, bt('b76d'), 'isolated'), ctx(1, '', 'default')]) created(c, x);
ok(c._isolatedContextId === 2 && c.isConnected && c.contextState === 'electron', 'bridge restarted after embedding: uses Signal\'s own world (2), not the last bt_sd world (12)');
const before = changes;
created(c, ctx(30, bt('0123'), 'isolated')); created(c, ctx(31, 'Some Other World', 'isolated'));
await new Promise((r) => setTimeout(r, 0));
ok(c._isolatedContextId === 2 && changes === before && c.probes === 0, 'later bt_sd / lower-ranked worlds (even with Signal data) do not take over');
destroyed(c, 2); destroyed(c, 31);
ok(c._isolatedContextId == null && lost === 1, 'Signal\'s world destroyed: context lost');
created(c, ctx(40, bt('fedc'), 'isolated'));
ok(c._isolatedContextId == null && !c.isConnected && c.contextState === 'waiting', 'after reload, a bt_sd world alone is not used');
created(c, ctx(41, 'Electron Isolated Context', 'isolated'));
ok(c._isolatedContextId === 41 && c.isConnected, 'after reload, Signal\'s new world is picked up');

// 改名环境：正反两种到达顺序结果一样，只用确认有 Signal 数据的那个
for (const reversed of [false, true]) {
  const r = client(new Set([3]));
  const worlds = [ctx(3, 'Preload World', 'isolated'), ctx(4, 'Some Other World', 'isolated')];
  if (reversed) worlds.reverse();
  for (const x of [...worlds, ctx(5, bt('aaaa'), 'isolated'), ctx(1, '', 'default')]) created(r, x);
  ok(await until(() => r._isolatedContextId === 3) && r.contextState === 'confirmed:Preload World',
     'renamed preload world confirmed by its Signal data, not arrival order (' + (reversed ? 'unrelated first' : 'unrelated last') + ')');
  r.close();
}

// 只有无关的改名环境：不就绪、状态说明原因；数据后来出现（Signal 启动慢）再就绪
{
  const data = new Set();
  const u = client(data);
  created(u, ctx(4, 'Some Other World', 'isolated')); created(u, ctx(1, '', 'default'));
  ok(await rounds(u, 3, 1) && u._isolatedContextId == null && !u.isConnected && u.contextState === 'unconfirmed:Some Other World',
     'only an unrelated world: not ready, diagnosable state (' + u.contextState + ')');
  data.add(4);
  ok(await until(() => u._isolatedContextId === 4 && u.isConnected && u.contextState === 'confirmed:Some Other World'), 'renamed world confirmed once Signal\'s data appears');
  u.close();
}

// 两个都像 Signal：不猜
{
  const a = client(new Set([3, 4]));
  created(a, ctx(3, 'Preload World', 'isolated')); created(a, ctx(4, 'Other Preload', 'isolated'));
  ok(await rounds(a, 3, 2) && a._isolatedContextId == null && !a.isConnected && a.contextState.startsWith('ambiguous:'), 'two worlds both look like Signal: not ready, ambiguous (' + a.contextState + ')');
  destroyed(a, 4);
  ok(await until(() => a._isolatedContextId === 3), 'ambiguity resolved when one world goes away');
  a.close();
}

// 分阶段到达：先确认 A，之后来了同样像 Signal 的 B -> 重新确认唯一性：ambiguous、撤掉 A、不就绪；A 走后 B 确认、恢复。正反两种顺序
for (const threeFirst of [true, false]) {
  const s = client(new Set([3, 4]));
  const A = threeFirst ? ctx(3, 'Preload World', 'isolated') : ctx(4, 'Other Preload', 'isolated');
  const B = threeFirst ? ctx(4, 'Other Preload', 'isolated') : ctx(3, 'Preload World', 'isolated');
  const order = threeFirst ? '3 then 4' : '4 then 3';
  let lostS = 0, changesS = 0; s.on('context-lost', () => lostS++); s.on('context-changed', () => changesS++);
  created(s, A);
  ok(await until(() => s._isolatedContextId === A.id) && s.contextState === 'confirmed:' + A.name, 'staged arrival (' + order + '): first world confirmed alone');
  created(s, B);
  ok(await until(() => s._isolatedContextId == null && !s.isConnected && s.contextState.startsWith('ambiguous:')) && lostS === 1,
     'staged arrival (' + order + '): a second Signal-like world arrives -> uniqueness re-checked, not ready, ambiguous (' + s.contextState + ', lost ' + lostS + ')');
  let waited = false; try { await s.whenReady(100); } catch { waited = true; }
  ok(waited, 'staged arrival (' + order + '): while ambiguous, nothing runs in either world');
  destroyed(s, A.id);
  ok(await until(() => s._isolatedContextId === B.id && s.isConnected && s.contextState === 'confirmed:' + B.name) && changesS === 2,
     'staged arrival (' + order + '): ambiguity resolved -> the remaining world is confirmed and used');
  s.close();
}

// 分阶段到达（反例）：确认 A 后来了没有 Signal 数据的改名环境 -> 重新确认，但 A 仍唯一，保留、不掉线；指挥舱环境不确认
{
  const n = client(new Set([3]));
  let lostN = 0; n.on('context-lost', () => lostN++);
  created(n, ctx(3, 'Preload World', 'isolated'));
  ok(await until(() => n._isolatedContextId === 3), 'late unrelated world: first world confirmed');
  const before = n.probes;
  created(n, ctx(4, 'Some Other World', 'isolated'));
  ok(await until(() => n.answered >= before + 2) && await until(() => !n._probing), 'late unrelated world: both worlds re-checked');
  ok(n._isolatedContextId === 3 && n.isConnected && lostN === 0 && n.contextState === 'confirmed:Preload World',
     'late unrelated world: confirmed world kept, no context loss (' + n.contextState + ')');
  const after = n.probes;
  created(n, ctx(8, bt('bbbb'), 'isolated'));
  ok(n.probes === after && n._isolatedContextId === 3, 'cockpit world arriving later is not probed and changes nothing');
  n.close();
}

// 确认还在路上时候选全走了：状态回到 waiting，不被过时的结果改成 unconfirmed:
{
  const w = client(new Set(), 100);
  created(w, ctx(3, 'Some Other World', 'isolated'));
  ok(w.probes === 1, 'probe in flight before the world goes away');
  destroyed(w, 3);
  ok(await until(() => w.answered >= 1) && await until(() => !w._probing) && !(await until(() => w.contextState !== 'waiting', 200)) && !w.isConnected,
     'every candidate left while probing -> state stays waiting (' + w.contextState + ')');
  w.close();
}

// 改名环境重载后不能误就绪
{
  const data = new Set([3]);
  const p = client(data);
  let lostP = 0; p.on('context-lost', () => lostP++);
  created(p, ctx(3, 'Preload World', 'isolated'));
  ok(await until(() => p._isolatedContextId === 3), 'renamed world selected before reload');
  destroyed(p, 3);
  created(p, ctx(7, 'Some Other World', 'isolated')); created(p, ctx(8, bt('bbbb'), 'isolated'));
  ok(await rounds(p, 2, 1) && p._isolatedContextId == null && !p.isConnected && lostP === 1 && p.contextState === 'unconfirmed:Some Other World',
     'after reload, unrelated / bt_sd worlds do not make the bridge ready (' + p.contextState + ')');
  data.add(9); created(p, ctx(9, 'Preload World', 'isolated'));
  ok(await until(() => p._isolatedContextId === 9 && p.isConnected), 'after reload, the new Signal world is confirmed and used');
  p.close();
}

// 只连本机的官方 Signal：非本机地址、网站上同名的 background.html、指向别处的调试地址一律拒绝
{
  for (const bad of ['192.168.1.5', '10.0.0.1', 'example.com', '127.0.0.1.evil.com', '0.0.0.0', '::', '[2001:db8::1]', 'localhost.evil.com']) {
    let refused = false; try { new CdpClient({ host: bad, port: 9222 }); } catch { refused = true; }
    ok(refused, 'non-loopback host refused at construction (' + bad + ')');
  }
  let allOk = true;
  for (const good of ['127.0.0.1', '::1', '[::1]', 'localhost', 'LOCALHOST', '127.0.0.2']) try { new CdpClient({ host: good, port: 9222 }); } catch { allOk = false; }
  ok(allOk, 'loopback hosts accepted (127.0.0.1, ::1, [::1], localhost, 127.0.0.2)');

  const port = 9555;
  const signalUrl = 'file:///C:/Users/u/AppData/Local/Programs/signal-desktop/resources/app.asar/background.html';
  const target = (url, ws, type = 'page') => ({ id: 'T', type, title: 'Signal', url, webSocketDebuggerUrl: ws ?? `ws://127.0.0.1:${port}/devtools/page/T` });
  const realFetch = globalThis.fetch;
  const find = async (...targets) => {
    const asked = [];
    globalThis.fetch = async (url) => { asked.push(String(url)); return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(targets)) }; };
    try { const c = new CdpClient({ port }); const page = await c._findRendererTarget(); return { found: !!page, error: '', fetched: asked.join(',') }; }
    catch (e) { return { found: false, error: e.message, fetched: asked.join(',') }; }
    finally { globalThis.fetch = realFetch; }
  };
  const one = await find(target(signalUrl));
  ok(one.found && one.fetched === `http://127.0.0.1:${port}/json`, 'Signal\'s local background.html found, /json read from loopback only (' + one.fetched + ')');
  const rejects = [
    ['website page named background.html', [target('https://example.com/background.html')]],
    ['http page on loopback', [target('http://127.0.0.1:8080/background.html')]],
    ['file on a network share', [target('file://server/share/background.html')]],
    ['extension page', [target('chrome-extension://abc/background.html')]],
    ['look-alike file name', [target('file:///C:/x/not-background.html.bak')]],
    ['query-string trick', [target('https://evil.test/?x=/background.html')]],
    ['not a page (worker)', [target(signalUrl, undefined, 'service_worker')]],
    ['debugger address on another machine', [target(signalUrl, `ws://10.0.0.5:${port}/devtools/page/T`)]],
    ['debugger address on another port', [target(signalUrl, 'ws://127.0.0.1:9999/devtools/page/T')]],
    ['debugger address not a page socket', [target(signalUrl, `ws://127.0.0.1:${port}/devtools/browser/X`)]],
    ['debugger address over wss to a host', [target(signalUrl, 'wss://example.com/devtools/page/T')]],
    ['two Signal-like pages (ambiguous)', [target(signalUrl), target('file:///D:/Other/resources/app.asar/background.html')]],
  ];
  for (const [label, targets] of rejects) {
    const r = await find(...targets);
    ok(!r.found && r.error.includes(`not found on port ${port}`), 'refused - ' + label + ' (' + r.error + ')');
  }
  const mixed = await find(target('https://example.com/background.html'), target(signalUrl));
  ok(mixed.found, 'website look-alike next to Signal\'s page is ignored, Signal\'s page used');
}

// 只有指挥舱自己的环境：宁可不连，也不连错（也不去确认它们）
{
  const k = client(new Set([5, 6]));
  // 确认是同步发起的（第一次 _send 在任何 await 之前）：这里不用等
  for (const x of [ctx(5, bt('aaaa'), 'isolated'), ctx(6, 'bt_patch', 'isolated'), ctx(1, '', 'default')]) created(k, x);
  ok(k._isolatedContextId == null && !k.isConnected && k.probes === 0 && k.contextState === 'waiting', 'only cockpit worlds: not connected rather than connected to the wrong world');
  k.close();
}

c.close();
process.exit(failed ? 1 : 0);
