// 网页桥只连 Signal 自己的隔离环境（installer/signal-isolated-context.patch）
// 指挥舱内嵌桌面端时，每接管一次就往 Signal 页面加一个 bt_sd_* 隔离环境；Runtime.enable 重放时它们排在
// Electron 预加载环境后面。原来“来一个隔离环境就用一个”，网页桥重启后连到 bt_sd_* 里，一直读不到消息。
// 用法：node tests/signal-isolated-context.mjs <网页桥 src/cdp.js>
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(process.argv[2]).href);
const { CdpClient, isolatedContextRank } = mod;
let failed = false; const ok = (v, what) => { console.log((v ? 'ok   ' : 'FAIL ') + what); if (!v) failed = true; };
const ctx = (id, name, type) => ({ id, origin: 'file://', name, auxData: { isDefault: type === 'default', type, frameId: 'F' } });
const created = (c, x) => c._onMessage({ data: JSON.stringify({ method: 'Runtime.executionContextCreated', params: { context: x } }) });
const destroyed = (c, id) => c._onMessage({ data: JSON.stringify({ method: 'Runtime.executionContextDestroyed', params: { executionContextId: id } }) });

ok(typeof isolatedContextRank === 'function' &&
   isolatedContextRank(ctx(2, 'Electron Isolated Context', 'isolated')) === 2 &&
   isolatedContextRank(ctx(5, 'bt_sd_6f96a9a24f0a4dc9a8f17a9270d34b16', 'isolated')) === 0 &&
   isolatedContextRank(ctx(6, 'Some Other World', 'isolated')) === 1 &&
   isolatedContextRank(ctx(1, '', 'default')) === 0, 'rank: Electron world first, other isolated as fallback, cockpit bt_* and main world never');

// 2026-12-17 真机上 Account4 的重放顺序
const c = new CdpClient({ port: 1 });
let changes = 0, lost = 0; c.on('context-changed', () => changes++); c.on('context-lost', () => lost++);
for (const x of [ctx(10, 'bt_sd_6f96', 'isolated'), ctx(9, 'bt_sd_f80a', 'isolated'), ctx(8, 'bt_sd_d2b7', 'isolated'), ctx(7, 'bt_sd_860d', 'isolated'),
  ctx(4, 'bt_sd_c452', 'isolated'), ctx(3, 'bt_sd_568d', 'isolated'), ctx(2, 'Electron Isolated Context', 'isolated'),
  ctx(6, 'bt_sd_7f2e', 'isolated'), ctx(12, 'bt_sd_b76d', 'isolated'), ctx(1, '', 'default')]) created(c, x);
ok(c._isolatedContextId === 2, 'bridge restarted after embedding: uses Signal\'s own world (2), not the last bt_sd world (12)');
const before = changes;
created(c, ctx(30, 'bt_sd_0123', 'isolated')); created(c, ctx(31, 'Some Other World', 'isolated'));
ok(c._isolatedContextId === 2 && changes === before, 'later bt_sd / lower-ranked worlds do not take over');
destroyed(c, 2);
ok(c._isolatedContextId == null && lost === 1, 'Signal\'s world destroyed: context lost');
created(c, ctx(40, 'bt_sd_fedc', 'isolated'));
ok(c._isolatedContextId == null, 'after reload, a bt_sd world alone is not used');
created(c, ctx(41, 'Electron Isolated Context', 'isolated'));
ok(c._isolatedContextId === 41, 'after reload, Signal\'s new world is picked up');

const renamed = new CdpClient({ port: 1 });
for (const x of [ctx(3, 'Preload World', 'isolated'), ctx(5, 'bt_sd_aaaa', 'isolated'), ctx(1, '', 'default')]) created(renamed, x);
ok(renamed._isolatedContextId === 3, 'renamed preload world still found, bt_sd world skipped');

const cockpitOnly = new CdpClient({ port: 1 });
for (const x of [ctx(5, 'bt_sd_aaaa', 'isolated'), ctx(1, '', 'default')]) created(cockpitOnly, x);
ok(cockpitOnly._isolatedContextId == null, 'only cockpit worlds: not connected rather than connected to the wrong world');

for (const x of [c, renamed, cockpitOnly]) x.close?.();
process.exit(failed ? 1 : 0);
