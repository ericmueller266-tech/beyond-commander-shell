const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { compactScript } = require('../tools/compact-script.cjs');
const { read } = require('../tools/frontend-source.cjs');

// R80：补丁由指挥舱直接注入网页。这里用和打包时同一个脚本生成注入包，检查它完整、能编译、没有带回被检测的痕迹。
const patch = path.join(__dirname, '../payload/resources/app/patch');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-patch-'));
const tmp = path.join(root, 'patch');
test.after(() => fs.rmSync(root, {recursive:true, force:true}));
execFileSync(process.execPath, [path.join(__dirname, '../tools/build-patch-bundle.cjs'), tmp]);
const iso = fs.readFileSync(path.join(tmp, 'inject/bundle-isolated.js'), 'utf8');
const main = fs.readFileSync(path.join(tmp, 'inject/bundle-main.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(patch, 'manifest.json'), 'utf8'));
const cs = fs.readdirSync(path.join(__dirname, '../src'), { recursive: true }).filter(f => f.endsWith('.cs'))
  .map(f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8')).join('\n');

test('a clean build supplies the migration extension, desktop bundles and workspace', () => {
  for (const file of ['contentscript/bt-translate-core.js', 'background/worker.js', 'manifest.json',
    'inject/signal-desktop.js', 'inject/signal-desktop-green.js', '../send-guard/wbx-input-lock.js', '../ui/index.html'])
    assert.ok(fs.statSync(path.join(tmp, file)).size, file);
  const reader = cs.match(/const string ReadSendEditor = """([\s\S]*?)""";/)[1].trim().replaceAll('\r\n', '\n');
  for (const file of ['contentscript/wbx-translate.js','contentscript/wbx-main-send-guard.js'])
    assert.ok(read(file).includes(reader), 'host and page must read the same draft in '+file);
  for (const bundle of [iso, main]) {
    assert.ok(bundle.includes(compactScript(reader)), 'draft reader must be present in both worlds');
    assert.equal(bundle.search(/[^\x00-\xff]/),-1,'page script must fit one-byte storage');
  }
  assert.doesNotMatch(main, /sourceURL/);
  assert.match(main, /f\[1\]\.call\(window, priv\)/);
});

test('workspace calls belong to the shipped host bridge', () => {
  const bridge = fs.readFileSync(path.join(__dirname,'../src/Host/Bridge.cs'),'utf8');
  const literal = bridge.match(/window\.bt = (\{[\s\S]*?\n  \});/);
  assert.ok(literal, 'host API declaration');
  const methods = vm.runInNewContext('('+literal[1]+')');
  const ui = fs.readFileSync(path.join(tmp,'../ui/app.js'),'utf8');
  const calls = new Set(Array.from(ui.matchAll(/\bapi\.(\w+)\s*\(/g),m=>m[1]));
  assert.ok(calls.has('state') && calls.has('diagExport'));
  assert.equal(typeof methods.setComfort,'function');
  for (const key of ['aiScanChannels','aiScanCollect','aiScanAsk','healthSnapshot','healthClear','healthMark','healthFix']) {
    assert.equal(key in methods,false,key);
    assert.ok(!cs.includes('h("'+key+'"'),key+' must also be unregistered in the host');
  }
  assert.doesNotMatch(cs,/trHealthTick|checkGpuResets|RegisterHotKey\(hostHwnd, HOTKEY_MARK|aiScanRunning|traceFocusOwner/);
  for(const file of ['inject/bundle-isolated.js','inject/signal-desktop.js','contentscript/bt-translate-core.js'])
    assert.doesNotMatch(fs.readFileSync(path.join(tmp,file),'utf8'),/bt:health:|btHealthTimer|healthFlush/);
  assert.deepEqual([...calls].filter(name=>typeof methods[name]!=='function'),[]);
});

test('only message mirrors participate in the submitted body check',()=>{
  const reader=cs.match(/const string ReadSendEditor = """([\s\S]*?)""";/)[1];
  const bodyField=vm.runInNewContext('('+reader.match(/function bodyField\(name\)[\s\S]*?\n        }/)[0]+')');
  for(const name of ['caption','draft[message]','messageBody','text','attachment_caption','message.content','正文','配文'])
    assert.equal(bodyField(name),true,name);
  for(const name of ['csrf_token','message_id','messageId','captionToken','recipient','threadId','nonce','message[type]'])
    assert.equal(bodyField(name),false,name);
});

test('inject bundles compile', () => {
  new vm.Script(iso, { filename: 'bundle-isolated.js' });
  new vm.Script(main, { filename: 'bundle-main.js' });
});

test('every manifest content script is in the right bundle', () => {
  const src = f => compactScript(fs.readFileSync(path.join(patch, f), 'utf8'));
  for (const g of manifest.content_scripts) for (const f of g.js) {
    if (g.world === 'MAIN') assert.ok(main.includes(src(f)), f + ' missing from main bundle');
    else assert.ok(iso.includes('//# sourceURL=beyond-patch/' + f), f + ' missing from isolated bundle');
  }
  // 中文发送保护必须在网页环境里，输入锁在隔离环境里
  assert.ok(main.includes(src('contentscript/wbx-main-send-guard.js')));
  assert.ok(iso.includes('beyond-patch/contentscript/wbx-input-lock.js'));
  const lock=src('contentscript/wbx-input-lock.js').trim();
  const [early,rest]=iso.split('/* end of early send lock */');
  assert.equal(early.split(lock).length,2,'one standalone lock before the runtime');
  new vm.Script(early);
  assert.ok(!rest.includes(lock),'the runtime must not carry a second copy of the lock');
  // 网页环境里看不到补丁文件名（报错时网页能看到文件名）
  assert.ok(!/beyond-patch|sourceURL|\[bt\]/.test(main.replace(src('contentscript/wbx-main-send-guard.js'), '').replace(src('contentscript/bt-contact-key.js'), '')));
});

test('shared helpers execute once in the first matching isolated group', () => {
  for (const bundle of [iso,fs.readFileSync(path.join(tmp,'inject/signal-desktop.js'),'utf8')]) {
    const start=bundle.indexOf(';(function (R) {'), end=bundle.indexOf('})(globalThis.__btRuntime);',start);
    assert.ok(start>0 && end>start);
    const groups=[];
    let runs=0;
    const context={location:{hostname:'fixture.invalid'},__btRuntime:{
      background(){},group(def,files){groups.push({def,files});},start(){}
    },set btCopyText(fn){assert.equal(typeof fn,'function');runs++;}};
    vm.runInNewContext(bundle.slice(start,end)+'})(globalThis.__btRuntime);',context);
    const helpers=groups.flatMap(g=>g.files.filter(([file])=>file==='contentscript/bt-clipboard.js'));
    assert.equal(helpers.length,2);
    assert.equal(helpers[1],helpers[0]);
    for(const [,run] of helpers) run.call(context);
    assert.equal(runs,1);
  }
});

test('Badoo guard watchdog follows the current document and restricts late injection',async()=>{
  const worker=fs.readFileSync(path.join(tmp,'background/worker.js'),'utf8');
  const built=JSON.parse(fs.readFileSync(path.join(tmp,'manifest.json'),'utf8'));
  async function inspect(url, current=url) {
    const pending=new Map(),event={addListener(){}},tab={id:7,url,status:'complete'};
    let alerts=0,pings=0,files=0;
    const document={documentElement:{append:()=>alerts++},getElementById:()=>null,
      dispatchEvent:()=>{pings++;return true;},
      createElement:()=>({style:{},setAttribute(){},append(){}})};
    const chrome={runtime:{id:'extension',getManifest:()=>built,onConnect:event,onMessage:event},
      storage:{local:{}},tabs:{query:async()=>[tab],get:async()=>tab,onActivated:event,onRemoved:event,onUpdated:event},
      scripting:{executeScript:async o=>{
        if(o.files){files++;return [];}
        // Chrome serializes the function without its worker closure.
        const fn=vm.runInNewContext('('+o.func+')',{document,URL,location:new URL(current),Event});
        return [{result:fn(...(o.args||[]))}];
      }}};
    vm.runInNewContext(worker,{chrome,URL,BTStorage:{create:()=>({})},importScripts(){},
      handleDrawerRequest(){},setInterval(){},clearTimeout(){},setTimeout(fn,ms){pending.set(ms,fn);}});
    await new Promise(resolve=>setImmediate(resolve));
    await pending.get(1500)?.();
    const watch=[alerts,pings];
    pending.get(500)?.();
    // The retry timer starts ensureScripts without returning its promise.
    await new Promise(resolve=>setImmediate(resolve));
    return [...watch,files];
  }
  const regional='https://usc1.badoo.com/pt/messages/fixture';
  const counts=[await inspect(regional),await inspect('https://web.whatsapp.com/','https://example.test/'),
    await inspect('https://example.test/region.badoo.com/'),await inspect('https://badoo.com/messages/test'),
    await inspect('https://web.telegram.org/k/','https://web.telegram.org/login/')];
  console.log('guard watchdog alerts, probes, file groups',JSON.stringify(counts));
  assert.deepEqual(counts,[[1,1,2],[0,0,0],[0,0,0],[1,1,2],[0,0,0]]);
});

test('Signal scope is stable across simultaneous first opens and failed storage writes', async () => {
  const script = fs.readFileSync(path.join(tmp, 'background/worker.js'), 'utf8');
  const profile = 'bt:chrome:profile-id';
  let fail=false, saved, writes = 0, ids = 0;
  const local = {
    async get(key) { return key === profile ? { [key]: saved } : {}; },
    async set(items) {
      writes++;
      if (fail) throw Error('disk busy');
      saved = items[profile];
    }
  };
  function openWorker(host) {
    const messages = [], event = { addListener() {} };
    const chrome = {
      runtime: { id:'extension', getManifest:()=>({content_scripts:[]}), onConnect:event,
        onMessage:{addListener:fn=>messages.push(fn)} },
      storage:{local}, tabs:{query:async()=>[],onActivated:event,onRemoved:event,onUpdated:event}
    };
    vm.runInNewContext(script, {chrome, URL, __btRuntime:host && {host}, crypto:{randomUUID:()=> 'id-'+(++ids)},
      BTStorage:{create:()=>({})}, importScripts(){}, handleDrawerRequest(){}, setInterval(){}});
    return id => new Promise((resolve,reject) => {
      const req = {channel:'__bt_signal_scope_v49',action:'scope'};
      const sender = {id:'extension',frameId:0,tab:{id},url:'http://127.0.0.1:7790/'};
      if (!messages.some(fn=>fn(req,sender,resolve))) reject(Error('missing Signal scope handler'));
    });
  }
  const scope = openWorker();
  const first = await Promise.all([scope(1),scope(2)]);
  assert.ok(first.every(r=>r.ok && r.workspace.profileId===saved), 'new tabs must share a durable identity');
  saved = undefined;
  fail=true;
  const retry = openWorker();
  const failed = await Promise.all([retry(1),retry(2)]);
  assert.ok(failed.every(r=>!r.ok), 'a failed write must not publish a second profile');
  fail=false;
  const ready = await Promise.all([retry(1),retry(2),retry(3)]);
  assert.equal(writes,3);
  assert.ok(ready.every(r=>r.ok && r.workspace.scope==='bt49:'+saved+':'));
  assert.equal((await openWorker()(4)).workspace.profileId, saved);
  const host = async op => { assert.equal(op,'workspaceProfile'); return 'shared-profile'; };
  const injected = await Promise.all([openWorker(host)(5),openWorker(host)(6)]);
  assert.ok(injected.every(r=>r.ok && r.workspace.scope==='bt49:shared-profile:'));
  assert.equal(writes,3);
});

test('background modules run with the proxied fetch', () => {
  for (const f of ['background/worker.js', 'background/drawer-service.js', 'background/bt-store.js', 'background/bt-remote-host.js'])
    assert.ok(iso.includes('//# sourceURL=beyond-patch/' + f), f);
  assert.match(iso, /\.call\(globalThis, globalThis\.__btRuntime\.bgFetch, function \(\) \{\}\)/);
});

test('no detectable debugger domains are enabled by the commander', () => {
  // Runtime / Console / Debugger / Network 调试域一打开，网页就可能检测出来（谷歌“浏览器不安全”、反机器人检测）
  // 第一个例外只限本机 Signal 桌面端。SdTheme 换主题时短暂打开 Runtime 查找 Electron 隔离环境，用完立刻关闭。
  const sd = cs.match(/static async Task SdTheme\(string key,PatchPage p\)[\s\S]*?\r?\n    \}\r?\n/);
  assert.ok(sd && sd[0].includes('"Runtime.disable"'), 'SdTheme must turn Runtime off again');
  // 第二个例外：Signal 网页桥（C# 版，原来是 Node 的 cdp.js）只连本机官方 Signal 桌面端的 background.html，
  // 和 Node 版一样要用 Runtime.enable / Runtime.addBinding。只放过这一个文件，并锁死它连不到网站：
  // 只连回环地址、只认 background.html 页面、不开其他调试域；SignalBridge 里别的文件照样不许用。
  const bridgeRel = path.join('SignalBridge', 'CdpClient.cs');
  const bridge = fs.readFileSync(path.join(__dirname, '../src', bridgeRel), 'utf8');
  assert.match(bridge, /new\[\] \{ "127\.0\.0\.1", "::1" \}/, 'bridge must default to loopback only');
  // 运行时拒绝用例在 tests/signal-panel-store/CdpTests.cs（非本机地址、网站同名页面、指向别处的调试地址、两个同名页面）；
  // 这里再锁住这几道检查本身不被删掉
  assert.match(bridge, /\(string\)t\?\["type"\] == "page" && IsSignalBackgroundUrl\(\(string\)t\?\["url"\]\)/, 'bridge must only attach to Signal background.html');
  assert.match(bridge, /u\.IsFile && u\.IsLoopback && u\.AbsolutePath\.EndsWith\("\/background\.html"/, 'Signal page must be a local file');
  assert.match(bridge, /if \(!IsOwnDebuggerUrl\(\(string\)pages\[0\]\["webSocketDebuggerUrl"\]\)\) throw/, 'debugger socket must be on this machine');
  assert.match(bridge, /if \(!string\.IsNullOrEmpty\(host\) && !IsLoopbackHost\(host\)\) throw/, 'non-loopback host must be refused');
  const cdpTests = fs.readFileSync(path.join(__dirname, 'signal-panel-store/CdpTests.cs'), 'utf8');
  for (const name of ['non-loopback host refused at construction', '"cdp: refused - " + label', '"website page named background.html"', '"debugger address on another machine"', '"two Signal-like pages (ambiguous)"'])
    assert.ok(cdpTests.includes(name), 'runtime rejection test missing: ' + name);
  for (const domain of ['Console.enable', 'Debugger.enable', 'Network.enable', 'Log.enable'])
    assert.ok(!bridge.includes('"' + domain + '"'), domain + ' must not be used by the bridge');
  assert.ok(!/new CdpClient\(\s*"(?!127\.0\.0\.1"|::1")/.test(cs), 'the bridge must not be pointed at a non-loopback host');
  assert.ok(cs.includes(bridge), 'bridge exemption must match the whole bridge file');
  const sites = cs.replace(sd[0], '').replace(bridge, '');
  for (const domain of ['Runtime.enable', 'Console.enable', 'Debugger.enable', 'Network.enable', 'Log.enable'])
    assert.ok(!sites.includes('"' + domain + '"'), domain + ' must not be used');
  assert.ok(!/Runtime\.addBinding/.test(cs.replace(bridge, '')), 'bindings need Runtime.enable; use the pump instead');
  // 绿色模式下换成只在指挥舱自己页面运行的版本，但仍然放在隔离环境里
  assert.match(cs, /addScriptToEvaluateOnNewDocument", new \{ source = (injectIsolated|srcIso|iso), worldName = WORLD/);
  assert.match(cs, /greenIsolated \?\?= onlyOnOwnPages\(injectIsolated\)/);
});

test('background never uses the site storage', () => {
  // 隔离环境和网站共用 IndexedDB / localStorage：网站能看到。补丁数据必须走指挥舱
  const bg = fs.readFileSync(path.join(patch, 'background/bt-store.js'), 'utf8');
  assert.match(bg, /if\(rt&&rt\.host\)return rt\.host\('bubble'/);
  const crm = fs.readFileSync(path.join(patch, 'contentscript/wbx-crm.js'), 'utf8');
  assert.ok(!/localStorage\.setItem/.test(crm), 'content scripts must not write the site localStorage');
});

test('no extension is loaded once a profile is migrated', () => {
  // 绿色模式（只多开）的环境 / 分身也不带扩展：否则从没用补丁模式开过的环境每次启动都带上旧扩展
  assert.match(cs, /if \(!patchMigrated\(key\) && !greenFor\(key\)\) foreach \(var a in new\[\] \{ \$"--load-extension=/);
  assert.match(cs, /var ext = patchMigrated\(key\) \|\| greenFor\(key\) \? Array\.Empty<string>\(\)/);
  assert.match(cs, /if \(!patchMigrated\(key\) && !greenFor\(key\)\)\s*\{\s*await p\.pipe\.Send\("Extensions\.loadUnpacked"/);
  assert.match(cs, /if \(!patchMigrated\(key\) && !greenFor\(key\)\) args\.AddRange\(/);
});

function loadCompatRuntime(overrides = {}) {
  const noop = () => {};
  function Document() {}
  Document.prototype.createElement = function () {
    return {ownerDocument:this, isConnected:true, getRootNode:() => this};
  };
  const win = { location: { href: 'http://127.0.0.1:7790/?workspace=1', origin: 'http://127.0.0.1:7790' }, Document,
    document: { readyState: 'complete', hidden: false, documentElement: {}, addEventListener: noop },
    MutationObserver: class { observe() {} }, addEventListener: noop, setInterval: noop, setTimeout, clearTimeout, crypto: require('node:crypto').webcrypto, console };
  win.top = win; win.window = win;
  Object.setPrototypeOf(win.document, Document.prototype);
  const ctx = vm.createContext(win);
  Object.assign(ctx, {Request, Response, Headers, URL, DOMException, atob}, overrides);
  vm.runInContext(fs.readFileSync(path.join(tmp, 'inject/bt-runtime.js'), 'utf8'), ctx);
  return ctx;
}

test('detached styles stop polling after collection and owned styles remount once', () => {
  let sync, reads = 0;
  const refs = [];
  const ctx = loadCompatRuntime({
    WeakRef:class {
      constructor(node) { this.node = node; refs.push(this); }
      deref() { reads++; return this.node; }
    },
    CSSStyleSheet:class { replaceSync(text) { this.text = text; } },
    setInterval(fn, delay) { if (delay === 1000 && fn.name === 'syncStyles') sync = fn; }
  });
  const doc = ctx.document;
  doc.adoptedStyleSheets = [];
  // 模拟回收结果，避免依赖特定引擎触发 GC 的时机。
  for (let i = 0; i < 50; i++) doc.createElement('style');
  sync();
  assert.equal(doc.adoptedStyleSheets.length, 50);
  for (const ref of refs.slice(1)) ref.node = undefined;
  refs[0].node.isConnected = false;
  doc.hidden=true;
  reads=0;
  sync();
  assert.equal(reads,0,'background sweep does not walk styles');
  doc.hidden=false;
  sync();
  assert.equal(doc.adoptedStyleSheets.length, 0);
  refs[0].node.isConnected = true;
  reads = 0;
  sync(); sync();
  assert.equal(reads, 2, 'collected styles are removed from later scans');
  assert.equal(doc.adoptedStyleSheets.length, 1);
});

test('compat fetch releases abort listeners after success, host failure and cancellation', async () => {
  const {getEventListeners} = require('node:events');
  const ctx = loadCompatRuntime();
  const controller = new AbortController();
  const {signal} = controller;
  for (const outcome of ['success', 'failure', 'success', 'abort']) {
    const result = ctx.__btRuntime.bgFetch('https://fixture.invalid/request', {signal});
    const request = (await ctx.__btPump()).find(m => m.op === 'fetch');
    if (outcome === 'abort') controller.abort();
    ctx.__btReply(request.id, outcome !== 'failure', outcome === 'failure' ? 'offline' : {status:200, body:'b2s='});
    if (outcome === 'success') assert.equal(await (await result).text(), 'ok');
    else await assert.rejects(result, outcome === 'failure' ? /offline/ : {name:'AbortError'});
    assert.equal(getEventListeners(signal, 'abort').length, 0, outcome);
  }
});

test('page matching ignores the port like Chrome does (Signal pages on 127.0.0.1:<port>)', () => {
  // Signal 面板的端口由本机分配，匹配时只对显式指定的端口作约束。
  const ctx = loadCompatRuntime();
  const { matches } = ctx.__btRuntime;
  const signal = manifest.content_scripts.find(g => g.js.includes('contentscript/bt-signal-integration.js')).matches;
  for (const url of ['http://127.0.0.1:7790/?workspace=1', 'http://127.0.0.1:7790/?workspace=1&settings=1', 'http://127.0.0.1:43127/?panel=x'])
    assert.ok(matches(signal, url), 'Signal page not matched: ' + url);
  for (const url of ['http://127.0.0.10:7790/', 'https://127.0.0.1:7790/', 'http://127.0.0.1.example.com/'])
    assert.ok(!matches(signal, url), 'matched a page that is not ours: ' + url);
  assert.ok(matches(['https://web.whatsapp.com/*'], 'https://web.whatsapp.com/'));
  assert.ok(!matches(['https://web.whatsapp.com/*'], 'https://web.whatsapp.com.example.com/'));
  assert.ok(matches(['https://*.facebook.com/*'], 'https://facebook.com/messages/t/1'));
  const regional=['https://*.badoo.com/*'];
  assert.ok(matches(regional, 'https://usc1.badoo.com:8443/pt/messages/fixture'));
  assert.ok(!matches(regional, 'https://example.test/region.badoo.com/'));
  assert.ok(!matches(regional, 'https://example.test/?next=https://usc1.badoo.com/'));
  assert.ok(!matches(['http://localhost:8080/*'], 'http://localhost:9090/'), 'an explicit port still has to match');
});

test('main world bundle leaks no new globals on chat sites', () => {
  // 网页环境里只运行补丁原有的网页环境脚本；转接只在指挥舱自己的页面上启用
  const window = { top: null, location: { href: 'https://web.whatsapp.com/', origin: 'https://web.whatsapp.com' } };
  window.top = window;
  const doc = { addEventListener() {}, dispatchEvent() { return true; }, documentElement: {}, querySelector() { return null; }, querySelectorAll() { return []; } };
  Object.assign(window,{window,document:doc,setInterval(){},console:{error(){}},Event:class{},CustomEvent:class{}});
  const ctx = vm.createContext(window);
  const keys = () => vm.runInContext('Reflect.ownKeys(globalThis)',ctx);
  const before = new Set(keys());
  vm.runInContext(main, ctx);
  const added = Array.from(keys()).filter(k => !before.has(k));
  assert.deepEqual(added,[],'no additions to the page global');
  assert.ok(!added.includes('chrome'), 'chrome shim must not appear on chat sites');
});
