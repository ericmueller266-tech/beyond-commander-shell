#!/usr/bin/env node
// 网页补丁按执行环境拆分，避免把后台能力暴露给页面脚本。
//   inject/bundle-isolated.js  —— 放进网页的隔离环境：注入运行时 + 原扩展后台 + 隔离环境的补丁脚本
//   inject/bundle-main.js      —— 放进网页自己的环境（原扩展里 world: MAIN 的脚本，例如中文发送保护）
// Signal 桌面端使用独立入口。绿色模式只包含嵌入所需的通信代码。
// 用法：node tools/build-patch-bundle.cjs <patch 文件夹>
'use strict';
const fs = require('fs');
const path = require('path');

const patchDir = path.resolve(process.argv[2] || path.join(__dirname, '../payload/resources/app/patch'));
const frontend = path.resolve(__dirname, '../frontend');
const source = path.join(frontend, 'patch');

// 同一份源码服务旧扩展、网页隔离世界和桌面端。只按显式声明选择目标，
// 不依赖函数名、缩进或文件顺序定位代码。未声明目标的行由三者共用。
const registry = require('../frontend/adapters/registry.json');
function patterns(scope) {
  if (!['guard', 'translate', 'crm', 'legacy', 'legacy-translate'].includes(scope)) throw Error('Unknown scope: ' + scope);
  return registry.filter(entry => !entry.desktop && (scope !== 'crm' || entry.crm) &&
    (!scope.startsWith('legacy') || entry.legacy !== false)).flatMap(entry =>
      scope.endsWith('translate') || scope === 'crm' ? entry.translationMatches || entry.matches : entry.matches);
}
function extensionManifest(file) {
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const group of manifest.content_scripts || manifest) {
    const key = group.matches[0];
    if (key.startsWith('@')) group.matches = patterns(key.slice(1));
  }
  return manifest;
}
// The translation port enforces route prefixes. Trusted editor writes historically
// check the top-frame host only, except for sites with an explicit callerPath.
function callerCheck(channel) {
  if (!['worker', 'remote'].includes(channel)) throw Error('Unknown channel: ' + channel);
  const rules = registry.filter(entry => !entry.desktop).flatMap(entry =>
    (entry.translationMatches || entry.matches).map(pattern => {
      const [,host,prefix] = pattern.match(/^https:\/\/([^/]+)(\/.*)\*$/);
      return [host, channel === 'worker' ? prefix : '/', entry.callerPath || null];
    }));
  return JSON.stringify(rules) + '.some(([host, prefix, path]) => (' + moduleSource('adapters/caller.js') + ')(url, host, prefix, path))';
}
function translationScope(target) {
  if (target === 'desktop') return 'if (globalThis.__sdGate) {';
  return 'if (location.protocol === "https:" && ' + JSON.stringify(patterns('translate')) +
    '.some(pattern => (' + moduleSource('adapters/match.js') + ')(pattern, location))) {';
}
function moduleSource(file) {
  return fs.readFileSync(path.join(frontend, file), 'utf8').trimEnd();
}
// The trusted shell has one script entry point. Keep the workspace sources
// outside the served UI directory and preserve synchronous initialization.
function workspaceSource() {
  const used = new Set();
  return moduleSource('ui/app.js').replace(/^\/\/ #include (.+)$/gm, (_, file) => {
    if (!/^workspace\/[a-z0-9-]+\.js$/.test(file) || used.has(file))
      throw Error('Unexpected workspace source: ' + file);
    used.add(file);
    const source = moduleSource(file);
    if (/^\/\/ #include /m.test(source)) throw Error('Only app.js may compose workspace modules');
    return source;
  });
}
function adapterFactories(target, translator) {
  // MAIN 和启动锁只拿输入及发送规则，桌面端规则只进入受宿主验证的桌面脚本。
  return registry.filter(entry => !!entry.desktop === (target === 'desktop' && translator)).map(entry => {
    const factory = moduleSource('adapters/' + entry.id + '.js');
    const lines = [];
    let messages = false;
    for (const line of factory.split('\n')) {
      if (line.trim() === '// #messages') messages = true;
      else if (line.trim() === '// #endmessages') messages = false;
      else if (!messages || translator) lines.push(line);
    }
    if (messages) throw Error('Unterminated messages section in ' + entry.id);
    return '[' + JSON.stringify(entry) + ', ' + lines.join('\n') + '],';
  }).join('\n');
}


function compile(source, target, translator = false) {
  const output = [];
  let active = true, section = false;
  for (const line of source.split('\n')) {
    if (line.startsWith('// #target ')) {
      const targets = line.slice(11).split(' ');
      if (section || targets.some(name => !['web', 'desktop', 'compat'].includes(name)))
        throw Error('Invalid target declaration: ' + line);
      section = true;
      active = targets.includes(target);
    } else if (line === '// #endtarget') {
      if (!section) throw Error('Unmatched endtarget');
      section = false;
      active = true;
    } else if (active) {
      if (line.startsWith('// #include ')) output.push(compile(moduleSource(line.slice(12)), target, translator));
      else if (line === '// #composer-pictographs') output.push('return ' + JSON.stringify(fs.readFileSync(path.join(frontend, 'fonts/Pictographs.woff2'), 'base64')) + ';');
      else if (line.startsWith('// #caller ')) output.push(callerCheck(line.slice(11)));
      else if (line === '// #factories') output.push(adapterFactories(target, translator));
      else if (line === '// #translate-scope') output.push(translationScope(target));
      else output.push(line);
    }
  }
  if (section) throw Error('Missing endtarget');
  return output.join('\n');
}
function read(rel, target = 'web') {
  const file = path.join(source, rel);
  if (fs.existsSync(file + '.in')) return compile(fs.readFileSync(file + '.in', 'utf8'), target, rel === 'contentscript/wbx-translate.js');
  return fs.readFileSync(file, 'utf8');
}

fs.cpSync(source, patchDir, { recursive: true, filter: file => !file.endsWith('.in') });
for (const file of fs.readdirSync(source, { recursive: true })) {
  if (!file.endsWith('.in')) continue;
  const rel = file.slice(0, -3).split(path.sep).join('/');
  fs.writeFileSync(path.join(patchDir, rel), read(rel, 'compat'));
}
// 早期的 payload 包含已停用的转写脚本，不能把它们重新带回旧扩展。
for (const rel of ['background/bt-wa-audio.js', 'background/bt-web-audio.js',
  'contentscript/bt-wa-transcription.js', 'contentscript/bt-web-transcription.js'])
  fs.rmSync(path.join(patchDir, rel), { force: true });

if (path.basename(patchDir) === 'patch') {
  const app = path.dirname(patchDir);
  fs.cpSync(path.join(frontend, 'ui'), path.join(app, 'ui'), {recursive:true});
  // 工作台和两个发布页共用同一份文案，避免源码快照带入旧版说明。
  const rows = fs.readFileSync(path.join(__dirname, 'assets/update-notes.txt'), 'utf8').trimEnd().split(/\r?\n/);
  const sites=registry.filter(site=>!site.desktop).map(site=>{
    if(!site.launchName || !site.matches.some(m=>site.launchUrl?.startsWith(m.slice(0,-1))))throw Error('Invalid launch target: '+site.id);
    const icon={textnow:['textnow.webp','webp'],badoo:['badoo.ico','x-icon'],'google-voice':['google-voice.svg','svg+xml'],pof:['pof.png','png']}[site.id];
    // 同一份图片用于网站入口和可保存为 PNG 的分身图标。
    return [site.id,site.launchName,icon?'data:image/'+icon[1]+';base64,'+fs.readFileSync(path.join(frontend,'ui',icon[0])).toString('base64'):''];
  });
  const parts = workspaceSource().replace('/* registered-sites */ []', JSON.stringify(sites)).split(/^\/\/ #update-notes\r?$/m);
  if (parts.length !== 2 || rows.some(row => !/^[^　]+　[^　]+$/.test(row)))
    throw Error('检查工作台更新说明入口和 tools/assets/update-notes.txt 的格式');
  fs.writeFileSync(path.join(app, 'ui/app.js'), parts.join('const UPDATE_NOTES=' + JSON.stringify(rows) + ';') + '\n');
  const legacy = path.join(app, 'send-guard');
  fs.mkdirSync(legacy, {recursive:true});
  fs.writeFileSync(path.join(legacy, 'manifest.json'), JSON.stringify(extensionManifest(path.join(frontend,'send-guard/manifest.json')), null, 2) + '\n');
  fs.writeFileSync(path.join(legacy, 'wbx-input-lock.js'), compile(moduleSource('send-guard/wbx-input-lock.js.in'), 'compat'));
}

const scripts = 'contentscript/wbx-scripts.json';
fs.writeFileSync(path.join(patchDir, scripts), JSON.stringify(extensionManifest(path.join(source, scripts)), null, 2) + '\n');
const manifest = extensionManifest(path.join(source, 'manifest.json'));
fs.writeFileSync(path.join(patchDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// 原扩展后台：worker.js 用 importScripts 依次加载这些模块；drawer-service.js 的函数要和 worker.js 在同一个作用域
const BG_MODULES = ['background/bt-log.js', 'background/bt-remote-host.js',
  'background/bt-store.js', 'background/bt-custom-channels.js', 'beyond-shell-v2/bt-pack.js', 'background/bt-data.js'];
const BG_WORKER = ['background/drawer-service.js', 'background/worker.js'];

const SOURCE_URL = rel => '\n//# sourceURL=beyond-patch/' + rel + '\n';
// 每个文件包成一个函数：一个文件出错不影响其它文件（和浏览器里一个文件一个脚本一样）
const fileFn = (rel, target) => JSON.stringify(rel) + ', function () {\n' + read(rel, target) + SOURCE_URL(rel) + '}';
// 网页环境里的脚本不带 sourceURL：网页的报错处理能看到出错文件名，别让它看到补丁的文件名
// 网页环境里的脚本拿到的 globalThis 是一个私有对象：它们之间共享的东西（BTContactKey）不挂到网页的 window 上，网页看不到
const mainFileFn = rel => '"f"' + ', function (globalThis) {\n' + read(rel) + '\n}';
// 后台代码里的 fetch 换成运行时的 bgFetch（跨站请求由指挥舱发）；importScripts 不需要（模块已经按顺序放进来了）
const bgFn = (rels, target) => JSON.stringify(rels.join('+')) + ', function () { return (function (fetch, importScripts) {\n' +
  rels.map(rel => read(rel, target) + SOURCE_URL(rel)).join('\n;\n') + '\n}).call(globalThis, globalThis.__btRuntime.bgFetch, function () {}); }';

const isolated = [], main = [];
const lockFile = 'contentscript/wbx-input-lock.js';
const mainFiles = new Set();
const isolatedFiles = new Set(), shared = new Map();
for (const g of manifest.content_scripts || []) {
  const world = g.world === 'MAIN' ? 'MAIN' : 'ISOLATED';
  const files = (g.js || []).filter(f => world !== 'MAIN' || !mainFiles.has(f));
  for (const file of files) {
    if (world === 'MAIN') mainFiles.add(file);
    else {
      if (isolatedFiles.has(file) && !shared.has(file)) shared.set(file, 'shared' + shared.size);
      isolatedFiles.add(file);
    }
  }
  if (!files.length) continue;
  const def = { matches: g.matches || [], allFrames: !!g.all_frames, background: world === 'ISOLATED' && !g.all_frames };
  (world === 'MAIN' ? main : isolated).push({ def, files });
}

// 指挥舱自己的页面（工作台、翻译数据页）：要有运行时和后台（数据页的导入导出由后台处理），没有补丁脚本
const PAGE_HOST = 'https://beyond-commander.invalid';
isolated.push({ def: { matches: [PAGE_HOST + '/*'], allFrames: false, background: true }, files: [] });
// 这些页面的脚本在网页环境里跑：给它们一个最小的 chrome.storage / chrome.runtime，经 DOM 事件转给隔离环境
const PAGE_SHIM = `if (location.origin === ${JSON.stringify(PAGE_HOST)}) (function () {
  var seq = 0, waiting = {}, listeners = [], lastError;
  document.addEventListener('bt-page-reply', function (e) { var r = JSON.parse(e.detail), w = waiting[r.id]; if (!w) return; delete waiting[r.id]; r.ok ? w[0](r.value) : w[1](new Error(r.value)); });
  document.addEventListener('bt-page-storage', function (e) { var d = JSON.parse(e.detail); listeners.slice().forEach(function (f) { try { f(d.changes, d.area); } catch (x) {} }); });
  function call(api, args) { return new Promise(function (res, rej) { var id = ++seq; waiting[id] = [res, rej]; document.dispatchEvent(new CustomEvent('bt-page-call', { detail: JSON.stringify({ id: id, api: api, args: args }) })); }); }
  function cb(p, f) { if (typeof f !== 'function') return p; p.then(function (v) { lastError = undefined; f(v); }, function (e) { lastError = { message: e.message }; try { f(undefined); } finally { lastError = undefined; } }); }
  var api = {
    runtime: { id: 'cpkfemlfalbifibiffapobllbcekbgmc', getURL: function (p) { return ${JSON.stringify(PAGE_HOST)} + '/' + String(p || '').replace(/^\\//, ''); },
      get lastError() { return lastError; }, sendMessage: function (m, f) { return cb(call('sendMessage', [m]), f); } },
    storage: { local: { get: function (k, f) { if (typeof k === 'function') { f = k; k = null; } return cb(call('storage.get', [k]), f); },
      set: function (o, f) { return cb(call('storage.set', [o]), f); }, remove: function (k, f) { return cb(call('storage.remove', [k]), f); } },
      onChanged: { addListener: function (f) { listeners.push(f); }, removeListener: function (f) { listeners = listeners.filter(function (x) { return x !== f; }); } } }
  };
  try { window.chrome = Object.assign(window.chrome || {}, api); } catch (e) { Object.defineProperty(window, 'chrome', { value: api, configurable: true }); }
})();`;
function isolatedBundle(target) {
  const runtime = read('inject/bt-runtime.js', target);
  // CRM 和翻译的匹配范围不同。共用脚本只打包一次，由本页首个实际匹配的组在原位置执行。
  const entry = file => shared.get(file) || '[' + fileFn(file, target) + ']';
  return [
  '/* 由 tools/build-patch-bundle.cjs 生成，不要手改 */',
  'globalThis.__btManifest = ' + JSON.stringify(manifest) + ';',
  runtime,
  ';(function (R) {',
  'if (!R || R.__bundled) return; R.__bundled = true;',
  'R.background([' + [...BG_MODULES.map(rel => '[' + bgFn([rel], target) + ']'), '[' + bgFn(BG_WORKER, target) + ']'].join(',\n') + ']);',
  'function once(name, run) { let done = false; return [name, function () { if (done) return; done = true; run.call(this); }]; }',
  ...Array.from(shared, ([file, name]) => 'const ' + name + ' = once(' + fileFn(file, target) + ');'),
  // The self-contained lock runs before the runtime in every matching web
  // frame. Retain its group for route and IME matching, never duplicate its
  // adapter factories. The desktop entry has its own guard and uses file:.
  ...isolated.map(({ def, files }) => 'R.group(' + JSON.stringify(def) + ', [' + files.filter(f=>f!==lockFile).map(entry).join(',\n') + ']);'),
  'R.start();',
  `if(location.hostname==='127.0.0.1'&&location.protocol==='http:'&&location.pathname==='/'){
    const valid=()=>document.querySelector('#app #thread #messages')&&document.querySelector('#conversationList');
    // Signal 网页桥的侧栏属于页面。仅接收用户直接点按，抢在独立浏览器回退前处理。
    document.addEventListener('click',e=>{
      if(!e.isTrusted||!e.target.closest?.('#bt-rail [data-bt-action=googleTranslate],#bt-more-tools [data-bt-google-shortcut]')||!valid())return;
      e.preventDefault();
      R.host('googleTranslate',{},4000).catch(()=>{});
    },true);
    document.addEventListener('bt-reply-due',e=>{
      if(!valid())return;
      try{const {token,name}=JSON.parse(e.detail);R.host('replyDue',{token,name},3000).catch(()=>{});}catch{}
    });
    document.addEventListener('bt-reply-read',e=>{if(valid())R.host('replyRead',{token:e.detail},3000).catch(()=>{});});
    globalThis.__btReplyJump=token=>valid()&&document.dispatchEvent(new CustomEvent('bt-reply-jump',{detail:token}));
  }`,
  '})(globalThis.__btRuntime);'
].join('\n');

}

// 网页自己的环境里不放任何全局变量：匹配函数和脚本都在一个立即执行的函数里
const lockGroup=manifest.content_scripts.find(group=>group.js?.includes(lockFile));
if (!lockGroup?.all_frames || lockGroup.run_at!=='document_start' || lockGroup.world==='MAIN')
  throw Error('Expected an isolated document-start lock in all matching frames');
const chatPatterns=lockGroup.matches;
const outMain = [
  '/* 由 tools/build-patch-bundle.cjs 生成，不要手改 */',
  PAGE_SHIM,
  '(function () {',
  'var TOP; try { TOP = window.top === window; } catch (e) { TOP = false; }',
  'var priv = {};',
  'try { ('+fs.readFileSync(path.join(frontend,'inject/chat-credentials.js'),'utf8')+')('+JSON.stringify(chatPatterns)+'); } catch {}',
  fs.readFileSync(path.join(frontend,'inject/wa-typing.js'),'utf8'),
  moduleSource('adapters/manifest-match.js'),
  'var groups = [' + main.map(({ def, files }) => '{ def: ' + JSON.stringify(def) + ', done: false, files: [' + files.map(f => '[' + mainFileFn(f) + ']').join(',\n') + '] }').join(',\n') + '];',
  'function run() { var h = location; groups.forEach(function (g) { if (g.done || (!TOP && !g.def.allFrames) || !matchesManifest(g.def.matches, h)) return; g.done = true;',
  '  g.files.forEach(function (f) { try { f[1].call(window, priv); } catch (e) { void e; } }); }); }',
  'run(); if (TOP) { var last = location.href; setInterval(function () { if (location.href !== last) { last = location.href; run(); } }, 1000); }',
  '})();'
].join('\n');

const desktopGuard = fs.readFileSync(path.join(frontend, 'inject/signal-desktop-guard.js'), 'utf8');
const desktop = "(()=>{if(window!==top||location.protocol!=='file:'||!location.pathname.endsWith('/background.html'))return;\n" +
  desktopGuard + "\nif(globalThis.__btRuntime)return;\n" + isolatedBundle('desktop') + "\n})();";
new Function(desktop);
fs.writeFileSync(path.join(patchDir, 'inject/signal-desktop.js'), desktop);
fs.copyFileSync(path.join(frontend, 'inject/signal-desktop-green.js'), path.join(patchDir, 'inject/signal-desktop-green.js'));


// The host can mount this self-contained capture listener while the full
// runtime is loading. It also runs first on subsequent document starts.
const earlyLock = read(lockFile);
const lockHosts = chatPatterns.map(match=>new URL(match).hostname);
const outIsolated = "if(location.protocol==='https:'&&"+JSON.stringify(lockHosts)+
  ".some(h=>h===location.hostname||(h.startsWith('*.')&&location.hostname.endsWith(h.slice(1))))){\n" + earlyLock + SOURCE_URL(lockFile) +
  "\n}\n/* end of early send lock */\n" + isolatedBundle('web');
fs.writeFileSync(path.join(patchDir, 'inject/bundle-isolated.js'), outIsolated);
fs.writeFileSync(path.join(patchDir, 'inject/bundle-main.js'), outMain);
console.log('patch bundle', (outIsolated.length / 1024).toFixed(0) + ' KB isolated,', (outMain.length / 1024).toFixed(0) + ' KB main,',
  isolated.length + ' isolated groups,', main.length + ' main groups');
