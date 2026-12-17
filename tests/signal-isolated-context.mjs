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

// 已连上的客户端；_send 换成假的：只回答“这个环境里有没有 Signal 数据”
const client = (data = new Set()) => {
  const c = new CdpClient({ port: 1 });
  c._connected = true; c.probeRetryMs = 20; c.probes = 0;
  c._send = async (method, params = {}) => {
    if (method === 'Runtime.evaluate' && params.expression === SIGNAL_PROBE) { c.probes++; return { result: { type: 'boolean', value: data.has(params.contextId) } }; }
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
