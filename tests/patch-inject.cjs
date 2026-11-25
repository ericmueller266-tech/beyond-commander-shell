const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

// R80：补丁由指挥舱直接注入网页。这里用和打包时同一个脚本生成注入包，检查它完整、能编译、没有带回被检测的痕迹。
const patch = path.join(__dirname, '../payload/resources/app/patch');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-patch-'));
fs.cpSync(patch, tmp, { recursive: true });
execFileSync(process.execPath, [path.join(__dirname, '../tools/build-patch-bundle.cjs'), tmp]);
const iso = fs.readFileSync(path.join(tmp, 'inject/bundle-isolated.js'), 'utf8');
const main = fs.readFileSync(path.join(tmp, 'inject/bundle-main.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(patch, 'manifest.json'), 'utf8'));
const cs = fs.readdirSync(path.join(__dirname, '../src'), { recursive: true }).filter(f => f.endsWith('.cs'))
  .map(f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8')).join('\n');

test('inject bundles compile', () => {
  new vm.Script(iso, { filename: 'bundle-isolated.js' });
  new vm.Script(main, { filename: 'bundle-main.js' });
});

test('every manifest content script is in the right bundle', () => {
  for (const g of manifest.content_scripts) for (const f of g.js) {
    const bundle = g.world === 'MAIN' ? main : iso;
    assert.ok(bundle.includes('//# sourceURL=beyond-patch/' + f), f + ' missing from ' + (g.world === 'MAIN' ? 'main' : 'isolated') + ' bundle');
  }
  // 中文发送保护必须在网页环境里，输入锁在隔离环境里
  assert.ok(main.includes('beyond-patch/contentscript/wbx-main-send-guard.js'));
  assert.ok(iso.includes('beyond-patch/contentscript/wbx-input-lock.js'));
});

test('background modules run with the proxied fetch', () => {
  for (const f of ['background/worker.js', 'background/drawer-service.js', 'background/bt-store.js', 'background/bt-remote-host.js'])
    assert.ok(iso.includes('//# sourceURL=beyond-patch/' + f), f);
  assert.match(iso, /\.call\(globalThis, globalThis\.__btRuntime\.bgFetch, function \(\) \{\}\)/);
});

test('no detectable debugger domains are enabled by the commander', () => {
  // Runtime / Console / Debugger / Network 调试域一打开，网页就可能检测出来（谷歌“浏览器不安全”、反机器人检测）
  for (const domain of ['Runtime.enable', 'Console.enable', 'Debugger.enable', 'Network.enable', 'Log.enable'])
    assert.ok(!cs.includes('"' + domain + '"'), domain + ' must not be used');
  assert.ok(!/Runtime\.addBinding/.test(cs), 'bindings need Runtime.enable; use the pump instead');
  assert.match(cs, /addScriptToEvaluateOnNewDocument", new \{ source = injectIsolated, worldName = WORLD/);
});

test('no extension is loaded once a profile is migrated', () => {
  assert.match(cs, /if \(!patchMigrated\(key\)\) foreach \(var a in new\[\] \{ \$"--load-extension=/);
  assert.match(cs, /var ext = patchMigrated\(key\) \? Array\.Empty<string>\(\)/);
  assert.match(cs, /if \(!patchMigrated\(key\)\)\s*\{\s*await p\.pipe\.Send\("Extensions\.loadUnpacked"/);
});

test('main world bundle leaks no new globals on chat sites', () => {
  // 网页环境里只运行补丁原有的网页环境脚本；转接只在指挥舱自己的页面上启用
  const window = { top: null, location: { href: 'https://web.whatsapp.com/', origin: 'https://web.whatsapp.com' } };
  window.top = window;
  const before = new Set(Object.keys(window));
  const doc = { addEventListener() {}, dispatchEvent() { return true; }, documentElement: {}, querySelector() { return null; }, querySelectorAll() { return []; } };
  const ctx = vm.createContext({ window, location: window.location, document: doc, setInterval() {}, console: { error() {} }, Event: class {}, CustomEvent: class {} });
  vm.runInContext(main, ctx);
  const added = Object.keys(window).filter(k => !before.has(k));
  assert.ok(!added.includes('chrome'), 'chrome shim must not appear on chat sites');
});
