using System.Reflection;
using System.Text.Json.Nodes;

namespace BeyondShell;

// 界面调过来的参数（照 ipcRenderer.invoke 的 ...a）
internal sealed class A
{
    readonly JsonArray a;
    public A(JsonArray a) { this.a = a ?? new JsonArray(); }
    public int Count => a.Count;
    public JsonNode this[int i] => i >= 0 && i < a.Count ? a[i] : null;
    public string S(int i) => J.Str(this[i]);                   // 没有 = null
    public string Str(int i) => J.Str(this[i]) ?? "";          // String(x ?? '') 的样子（null/undefined → ''）
    public double N(int i) => J.Num(this[i]);                   // 不是数 = NaN
    public double N0(int i) { double d = N(i); return double.IsFinite(d) ? d : 0; }   // Number(x) || 0
    public bool T(int i) => J.Truthy(this[i]);                  // !!x
    public bool IsBool(int i) => J.IsTrue(this[i]) || J.IsFalse(this[i]);
    public bool IsTrue(int i) => J.IsTrue(this[i]);
    public bool IsNum(int i) => J.IsNum(this[i]);
    public bool IsStr(int i) => J.IsStr(this[i]);
    public bool Missing(int i) => this[i] == null;
    // Number.isSafeInteger
    public bool IsInt(int i) { if (!IsNum(i)) return false; double d = N(i); return d == Math.Floor(d) && Math.Abs(d) <= 9007199254740991; }
    public int Int(int i) => IsNum(i) ? (int)N(i) : 0;
}

// window.bt：照 preload.js 一条一条对上。界面那边的 app.js 一个字不改。
internal static class Bridge
{
    static readonly Dictionary<string, Func<A, object>> handlers = new();

    // 注册（照 main.js 的 h(name, fn)）
    public static void H(string name, Func<A, object> fn) => handlers[name] = fn;
    public static void H(string name, Action<A> fn) => handlers[name] = a => { fn(a); return null; };

    public static bool Has(string name) => handlers.ContainsKey(name);
    public static IEnumerable<string> Names => handlers.Keys;

    public static async Task<object> Invoke(string name, A args)
    {
        if (!handlers.TryGetValue(name, out var fn)) { Log.Write("ipc unknown", name); return null; }
        object r = fn(args);
        if (r is Task task)
        {
            await task;
            var prop = task.GetType().GetProperty("Result", BindingFlags.Public | BindingFlags.Instance);
            r = prop?.GetValue(task);
            if (r != null && r.GetType().Name == "VoidTaskResult") r = null;
            if (r is Task) r = null;   // 返回的是“还在跑的事”（照 JS 里把 Promise 交回界面：拿不到内容）
        }
        return r;
    }

    // 注入到界面里：先于 app.js 运行
    public const string Shim = """
(() => {
  'use strict';
  if (window !== window.top || location.origin !== 'https://beyond.ui' || location.pathname !== '/index.html') return;
  const wv = window.chrome && window.chrome.webview;
  if (!wv || window.bt) return;
  // Reload can reuse the native WebView and restart the sequence at one.
  const documentId = crypto.getRandomValues(new Uint32Array(4)).join('-');
  let seq = 0;
  const waiting = new Map(), listeners = new Map();
  wv.addEventListener('message', e => {
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.r !== undefined) {
      if (m.documentId !== documentId) return;
      const w = waiting.get(m.r); if (!w) return;
      waiting.delete(m.r);
      w(m.v === null ? null : m.v);
      return;
    }
    if (m.ev) for (const fn of (listeners.get(m.ev) || [])) { try { fn(m.v); } catch (err) { console.error(err); } }
  });
  const post = msg => { try { wv.postMessage(msg); return true; } catch (err) { console.error(err); return false; } };
  const call = (name, ...a) => new Promise(resolve => {
    const id = ++seq;
    waiting.set(id, resolve);
    if (!post({ c: name, id, documentId, a: a.map(v => v === undefined ? null : v), t: Date.now() })) {
      waiting.delete(id);
      resolve(null);
    }
  });
  // 卡顿记录：页面自己卡了多久（每 0.1 秒看一次晚了多少），10 秒内超过 0.15 秒的报给指挥舱记日志
  (() => { let last = performance.now(), worst = 0;
    setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 100); last = now; }, 100);
    setInterval(() => { if (worst >= 150) post({ c: '__perf', id: 0, a: [Math.round(worst)] }); worst = 0; }, 10000); })();
  window.__btPost = post;
  window.bt = {
    setAdsServiceMode: on => call('setAdsServiceMode', !!on),
    state: () => call('state'), requestState: () => call('state', true), refresh: () => call('refresh'),
    hostRect: r => call('hostRect', r), overlay: on => call('overlay', on),
    select: id => call('select', id), selectStarting: key => call('selectStarting', key), prewarm: id => call('prewarm', id), closeTab: id => call('closeTab', id),
    sdList:()=>call('sdList'),sdWebAdd:(key,name,note)=>call('sdWebAdd',key,name,note),sdAdd:key=>call('sdAdd',key),sdAction:(key,op)=>call('sdAction',key,op),
    openWs: key => call('openWs', key), closeWs: key => call('closeWs', key), setNote: (key, note) => call('setNote', key, note), rename: (key, name, syncAds) => call('rename', key, name, !!syncAds), popupMenu: (items, x, y, theme) => call('popupMenu', items, x, y, theme), setIcon: (key, icon) => call('setIcon', key, icon),
    moveSidebar: (bucket, source, anchor, edge) => call('moveSidebar', bucket, source, anchor, edge),
    addGroup: n => call('addGroup', n), renameGroup: (id, n) => call('renameGroup', id, n), delGroup: id => call('delGroup', id), moveGroup: (id, d) => call('moveGroup', id, d), setGroup: (key, id) => call('setGroup', key, id),
    setOrdinaryChrome: (key, on) => call('setOrdinaryChrome', key, on),
    copyPatchFolder: key => call('copyPatchFolder', key),
    newChrome: (name, note, site='') => call('newChrome', name, note, site), newChromeBatch: (names,group) => call('newChromeBatch', names, group),
    deleteChrome: (name, root) => call('deleteChrome', name, root),
    openAds: (id, name) => call('openAds', id, name),
    reloadAds: () => call('reloadAds'), removeAds: id => call('removeAds', id), addAds: list => call('addAds', list), openAdsClient: () => call('openAdsClient'), adsEditor: forNew => call('adsEditor', !!forNew),
    detectInstalled: () => call('detectInstalled'), reloadBit: () => call('reloadBit'), addBit: list => call('addBit', list), removeBit: id => call('removeBit', id), createBit: opts => call('createBit', opts), bitEditor: () => call('bitEditor'), setBitConfig: opts => call('setBitConfig', opts),
    captureList: () => call('captureList'), capture: list => call('capture', list),
    downloadFolder: reset => call('downloadFolder',!!reset), pickPath: () => call('pickPath'), setKey: k => call('setKey', k), setAdsConfig: o => call('setAdsConfig', o), setGreenMode: o => call('setGreenMode', o), setRestore: on => call('setRestore', on), noticeSeen: v => call('noticeSeen', Number(v) || 0), setTheme: t => call('setTheme', t), ctxMenu: items => call('ctxMenu', items),
    exportThemeDiagnostic: () => call('exportThemeDiagnostic'), exportConfig: () => call('exportConfig'), importConfig: () => call('importConfig'), openDataPage: () => call('openDataPage'), setEmbedMode: m => call('setEmbedMode', m),
    resizeBackdrop: (jpeg,position) => post({c:'__backdrop',a:[jpeg,position]}),
    pageBrand: (logo,icon) => call('pageBrand',logo,icon),
    signalWallpaper: (...args) => call('signalWallpaper',...args),
    petNoticeAt: (x,y) => call('petNoticeAt',x,y),
    petModels: service => call('petModels',service),
    configurePet: (...args) => call('configurePet', ...args),
    generatePetPortrait: (key,png,style,model='') => call('generatePetPortrait', key,png,style,model),
    generatePetAction: (key,png,action,model='') => call('generatePetAction', key,png,action,model),
    openPetGallery: () => call('openPetGallery'),
    syncCommanderName: name => call('syncCommanderName', name),
    aiScanChannels: () => call('aiScanChannels'),
    aiKeys: () => call('aiKeys'), aiModels: opts => call('aiModels',opts), aiBalance: id => call('aiBalance',id),
    chromeShortcut: name => call('chromeShortcut', name),
    releaseWs: key => call('releaseWs', key),
    reclaimWs: key => call('reclaimWs', key),
    aiKeySave: record => call('aiKeySave', record),
    aiKeyRemove: id => call('aiKeyRemove', id),
    aiKeysImport: () => call('aiKeysImport'),
    aiApplyChannel: choice => call('aiApplyChannel', choice),
    aiGlobalChannel: () => call('aiGlobalChannel'),
    aiScanCollect: () => call('aiScanCollect'),
    aiScanAsk: (id, model, messages) => call('aiScanAsk', id, model, messages),
    shortcutIcon: o => call('shortcutIcon', o),
    themePainted: token => call('themePainted', token),
    hyInstall: () => call('hyInstall'), hyInstallRuntime: () => call('hyInstallRuntime'), hyCancel: () => call('hyCancel'), hyUpgrade: () => call('hyUpgrade'), hyRemove: () => call('hyRemove'),
    setBrowserNotifications: (key, enabled) => call('setBrowserNotifications', key, enabled),
    setBgMode: (key, mode) => call('setBgMode', key, mode), setAutoLaunch: (key, on) => call('setAutoLaunch', key, !!on), healthSnapshot: () => call('healthSnapshot'), coverShown: id => call('coverShown', id), healthClear: () => call('healthClear'), healthMark: () => call('healthMark'), healthFix: id => call('healthFix', String(id)), setBgSaver: on => call('setBgSaver', !!on),
    inputOwner: (action, id, epoch, at) => call('inputOwner', action, id, epoch, at),
    repairChatInput: id => call('repairChatInput', id),
    nav: (kind, arg) => call('nav', kind, arg),
    releaseCheck: () => call('releaseCheck'), releaseDownload: build => call('releaseDownload', String(build)),
    releaseInstall: build => call('releaseInstall',String(build)), releaseProgress: () => call('releaseProgress'), releaseCancel: () => call('releaseCancel'),
    releaseNotes: seen => call('releaseNotes', String(seen || '')),
    diagExport: () => call('diagExport'), versionInfo: () => call('versionInfo'), copyText: text => call('copyText', String(text || '')),
    backupNow: () => call('backupNow'), backupList: () => call('backupList'), backupCheck: name => call('backupCheck', name),
    backupRestore: name => call('backupRestore', name), backupOpen: () => call('backupOpen'),
    win: a => call('win', a), quit: () => call('quit'), setBadge: (d, n) => call('setBadge', d, n),
    lockNow: () => call('lockNow'), unlock: pin => call('unlock', String(pin || '')), setLockPin: (pin, current) => call('setLockPin', String(pin || ''), String(current || '')),
    clearLock: current => call('clearLock', String(current || '')), setLockAuto: min => call('setLockAuto', Number(min) || 0), setLockOnSystem: on => call('setLockOnSystem', !!on), setRoundWindow: on => call('setRoundWindow', !!on), setCompatDisplay: on => call('setCompatDisplay', !!on), restartCommander: () => call('restartCommander'),
    on: (ch, fn) => { if (['state', 'selection', 'toast', 'maximized', 'askQuit', 'unreadTotal', 'imeCover', 'resizing', 'themeCommit', 'navbar', 'pagePointer', 'petOff'].includes(ch)) { if (!listeners.has(ch)) listeners.set(ch, []); listeners.get(ch).push(fn); } },
  };
  // 无边框窗口的拖动：照 Electron 的 -webkit-app-region。按住可拖的区域，交给主程序做系统拖动（双击 = 最大化 / 还原）
  const region = el => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const v = (cs.getPropertyValue('-webkit-app-region') || cs.getPropertyValue('app-region') || '').trim();
      if (v === 'drag' || v === 'no-drag') return v;
    }
    return '';
  };
  const editable = el => !!(el && el.closest && el.closest('input, textarea, select, button, a, [contenteditable=""], [contenteditable="true"]'));
  let sizing = null, resizeFrame = 0;
  window.addEventListener('pointerdown', ev => {
    const handle = ev.target.closest?.('#windowTopResize');
    if (!handle || sizing || ev.button !== 0 || !ev.isPrimary) return;
    handle.setPointerCapture(ev.pointerId);
    sizing = { id: ev.pointerId, x: ev.screenX, y: ev.screenY, dx: 0, dy: 0 };
    post({ c: '__resizeTop', a: ['begin', ev.pointerId, ev.target.dataset.edge || 'top'] });
    ev.preventDefault();
  }, true);
  window.addEventListener('pointermove', ev => {
    if (sizing?.id !== ev.pointerId) return;
    sizing.dx = ev.screenX - sizing.x; sizing.dy = ev.screenY - sizing.y;
    if (!resizeFrame) resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (sizing) post({ c: '__resizeTop', a: ['move', sizing.id, sizing.dx, sizing.dy] });
    });
  }, true);
  function finishResize(ev) {
    if (!sizing || (ev.pointerId != null && ev.pointerId !== sizing.id)) return;
    if (ev.type === 'pointerup') { sizing.dx = ev.screenX - sizing.x; sizing.dy = ev.screenY - sizing.y; }
    cancelAnimationFrame(resizeFrame); resizeFrame = 0;
    post({ c: '__resizeTop', a: ['end', sizing.id, sizing.dx, sizing.dy] });
    sizing = null;
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) window.addEventListener(name, finishResize, true);
  window.addEventListener('mousedown', ev => {
    if (ev.button !== 0 || ev.defaultPrevented || editable(ev.target) || region(ev.target) !== 'drag') return;
    if (ev.detail === 2) { post({ c: '__drag', a: ['dbl'] }); ev.preventDefault(); return; }
    post({ c: '__drag', a: ['move', ev.screenX, ev.screenY] }); ev.preventDefault();
  }, true);
  // R36：before-input-event —— 记下在指挥舱自己的界面里按键的时间（见 ensureInputWake）
  let lastKey = 0;
  window.addEventListener('keydown', ev => {
    const now = Date.now();
    if (now - lastKey < 40 && !ev.ctrlKey && !ev.altKey) return;
    lastKey = now;
    post({ c: '__key', a: [{ type: 'keyDown', key: ev.key, code: ev.code, control: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey, meta: ev.metaKey, isComposing: !!ev.isComposing, editable: editable(ev.target) || !!(ev.target && ev.target.isContentEditable) }] });
  }, true);
})();
""";
}

