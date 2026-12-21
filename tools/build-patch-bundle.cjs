#!/usr/bin/env node
// 网页补丁按执行环境拆分，避免把后台能力暴露给页面脚本。
//   inject/bundle-isolated.js  —— 放进网页的隔离环境：注入运行时 + 原扩展后台 + 隔离环境的补丁脚本
//   inject/bundle-main.js      —— 放进网页自己的环境（原扩展里 world: MAIN 的脚本，例如中文发送保护）
// Signal 桌面端另由 signal-desktop-bundle.cjs 生成普通和绿色模式脚本，宿主按模式选用。
// 用法：node tools/build-patch-bundle.cjs <patch 文件夹>
'use strict';
const fs = require('fs');
const path = require('path');

const patchDir = path.resolve(process.argv[2] || path.join(__dirname, '../payload/resources/app/patch'));
const read = rel => fs.readFileSync(path.join(patchDir, rel), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

// 原扩展后台：worker.js 用 importScripts 依次加载这些模块；drawer-service.js 的函数要和 worker.js 在同一个作用域
const BG_MODULES = ['background/bt-log.js', 'background/bt-remote-host.js',
  'background/bt-store.js', 'background/bt-custom-channels.js', 'beyond-shell-v2/bt-pack.js', 'background/bt-data.js'];
const BG_WORKER = ['background/drawer-service.js', 'background/worker.js'];

const SOURCE_URL = rel => '\n//# sourceURL=beyond-patch/' + rel + '\n';
// 每个文件包成一个函数：一个文件出错不影响其它文件（和浏览器里一个文件一个脚本一样）
const fileFn = rel => JSON.stringify(rel) + ', function () {\n' + read(rel) + SOURCE_URL(rel) + '}';
// 网页环境里的脚本不带 sourceURL：网页的报错处理能看到出错文件名，别让它看到补丁的文件名
// 网页环境里的脚本拿到的 globalThis 是一个私有对象：它们之间共享的东西（BTContactKey）不挂到网页的 window 上，网页看不到
const mainFileFn = rel => '"f"' + ', function (globalThis) {\n' + read(rel) + '\n}';
// 后台代码里的 fetch 换成运行时的 bgFetch（跨站请求由指挥舱发）；importScripts 不需要（模块已经按顺序放进来了）
const bgFn = rels => JSON.stringify(rels.join('+')) + ', function () { return (function (fetch, importScripts) {\n' +
  rels.map(rel => (rel==='background/worker.js'?require('./translation-stability.cjs').safeWorkerErrors(read(rel)):read(rel)) + SOURCE_URL(rel)).join('\n;\n') + '\n}).call(globalThis, globalThis.__btRuntime.bgFetch, function () {}); }';

const isolated = [], main = [];
const seen = { ISOLATED: new Set(), MAIN: new Set() };
for (const g of manifest.content_scripts || []) {
  const world = g.world === 'MAIN' ? 'MAIN' : 'ISOLATED';
  // 同一个文件在同一个环境里只跑一次（bt-clipboard.js 在两组里都有）
  const files = (g.js || []).filter(f => !seen[world].has(f));
  files.forEach(f => seen[world].add(f));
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
const runtime = require('./send-safety.cjs').runtime(
  require('./translation-stability.cjs').runtimeStability(read('inject/bt-runtime.js')));
let outIsolated = [
  '/* 由 tools/build-patch-bundle.cjs 生成，不要手改 */',
  'globalThis.__btManifest = ' + JSON.stringify(manifest) + ';',
  runtime,
  ';(function (R) {',
  'if (!R || R.__bundled) return; R.__bundled = true;',
  'R.background([' + [...BG_MODULES.map(rel => '[' + bgFn([rel]) + ']'), '[' + bgFn(BG_WORKER) + ']'].join(',\n') + ']);',
  ...isolated.map(({ def, files }) => 'R.group(' + JSON.stringify(def) + ', [' + files.map(f => '[' + fileFn(f) + ']').join(',\n') + ']);'),
  'R.start();',
  `if(location.hostname==='127.0.0.1'&&location.protocol==='http:'&&location.pathname==='/'){
    const valid=()=>document.querySelector('#app #thread #messages')&&document.querySelector('#conversationList');
    document.addEventListener('bt-reply-due',e=>{
      if(!valid())return;
      try{const {token,name}=JSON.parse(e.detail);R.host('replyDue',{token,name},3000).catch(()=>{});}catch{}
    });
    document.addEventListener('bt-reply-read',e=>{if(valid())R.host('replyRead',{token:e.detail},3000).catch(()=>{});});
    globalThis.__btReplyJump=token=>valid()&&document.dispatchEvent(new CustomEvent('bt-reply-jump',{detail:token}));
  }`,
  '})(globalThis.__btRuntime);'
].join('\n');

// 网页自己的环境里不放任何全局变量：匹配函数和脚本都在一个立即执行的函数里
const chatPatterns=manifest.content_scripts.find(group=>group.js?.includes('contentscript/wbx-input-lock.js')).matches;
const outMain = [
  '/* 由 tools/build-patch-bundle.cjs 生成，不要手改 */',
  PAGE_SHIM,
  '(function () {',
  'var TOP; try { TOP = window.top === window; } catch (e) { TOP = false; }',
  'var priv = {};',
  'try { ('+fs.readFileSync(path.join(__dirname,'assets/chat-credentials.js'),'utf8')+')('+JSON.stringify(chatPatterns)+'); } catch {}',
  fs.readFileSync(path.join(__dirname,'assets/wa-typing.js'),'utf8'),
  'function rx(p) { return new RegExp("^" + p.replace(/[.+?^${}()|[\\]\\\\]/g, "\\\\$&").replace(/\\*/g, ".*") + "$"); }',
  'function match(ps, h) { return ps.some(function (p) { try { return rx(p).test(h); } catch (e) { return false; } }); }',
  'var groups = [' + main.map(({ def, files }) => '{ def: ' + JSON.stringify(def) + ', done: false, files: [' + files.map(f => '[' + mainFileFn(f) + ']').join(',\n') + '] }').join(',\n') + '];',
  'function run() { var h = location.href; groups.forEach(function (g) { if (g.done || (!TOP && !g.def.allFrames) || !match(g.def.matches, h)) return; g.done = true;',
  '  g.files.forEach(function (f) { try { f[1].call(window, priv); } catch (e) { void e; } }); }); }',
  'run(); if (TOP) { var last = location.href; setInterval(function () { if (location.href !== last) { last = location.href; run(); } }, 1000); }',
  '})();'
].join('\n');

fs.mkdirSync(path.join(patchDir, 'inject'), { recursive: true });
outIsolated=require('./prepare-bubbles.cjs').patch(outIsolated);
require('./signal-desktop-bundle.cjs')(patchDir,outIsolated);
// The host can mount this self-contained capture listener while the full
// runtime is loading. It also runs first on subsequent document starts.
const earlyLock = read('contentscript/wbx-input-lock.js');
const lockHosts = chatPatterns.map(match=>new URL(match).hostname);
outIsolated = "if(location.protocol==='https:'&&"+JSON.stringify(lockHosts)+
  ".some(h=>h===location.hostname||(h.startsWith('*.')&&location.hostname.endsWith(h.slice(1))))){\n" + earlyLock +
  "\n}\n/* end of early send lock */\n" + outIsolated;
fs.writeFileSync(path.join(patchDir, 'inject/bundle-isolated.js'), outIsolated);
fs.writeFileSync(path.join(patchDir, 'inject/bundle-main.js'), outMain);
console.log('patch bundle', (outIsolated.length / 1024).toFixed(0) + ' KB isolated,', (outMain.length / 1024).toFixed(0) + ' KB main,',
  isolated.length + ' isolated groups,', main.length + ' main groups');
