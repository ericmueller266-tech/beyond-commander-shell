'use strict';
// Beyond 出海指挥舱 — 主进程
// 窗口怎么“嵌”进来（默认“停靠”）：被管理的窗口仍是独立的顶层窗口，只是归属指挥舱、贴在右侧显示区上，
//   跟着指挥舱移动/最小化。这样它能正常被激活（粘贴、快捷键、输入法都正常）、正常绘制、点击坐标准确。
//   旧的“子窗口”方式（跨进程 SetParent）保留为设置里的兼容模式。
// 红线：只嵌入本程序启动的窗口（按进程号锁定）、用户在“捕获”列表里亲手勾选的窗口，
//       以及用户点“AdsPower 设置”时收进来的 AdsPower 客户端窗口；用户自己打开的浏览器一律不碰；
//       退出时只关闭/归还本程序管理的窗口。
const { app, BrowserWindow, ipcMain, dialog, screen, shell, clipboard, Menu, Tray, nativeTheme, nativeImage, globalShortcut } = require('electron');
// Check before the singleton lock, session restore, native hooks, or service startup.
try {
  if (require('./device-guard.cjs')(require('node:os').hostname(), process.env.COMPUTERNAME)) {
    dialog.showErrorBox('出海指挥舱', '此设备已被禁止启动指挥舱。');
    app.exit(23);
    return;
  }
} catch {
  dialog.showErrorBox('出海指挥舱', '无法读取设备限制或本机名称，请重新安装完整补丁。');
  app.exit(1);
  return;
}
const path = require('node:path');
const fs = require('node:fs');
const SidebarOrder = require('./ui/sidebar-order');
const PinnedTabs = require('./pinned-tabs');
const { createWindowGroup, createPlacementQueue } = require('./window-group');
const { createThemeCoordinator } = require('./theme-coordinator');
const { createThemeCurtain } = require('./theme-curtain');
const { createTaskLimiter } = require('./task-limiter');
const { createBitBrowser, normalizeUrl: normalizeBitUrl } = require('./bit-browser');
const { createIdleConfigSaver } = require('./idle-config-save');
const { createSignalMonitor } = require('./signal-health');
const maint = require('./maintenance');   // R51：更新包、诊断包、自动备份
const { boundedMap } = require('./bounded-map');
const { createAppLock } = require('./app-lock');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');

const IS_WIN = process.platform === 'win32';
const ROOT = app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..');
const PATCH_DIR = path.join(__dirname, 'patch');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const DEFAULT_PROFILES = path.join(ROOT, 'chrome_profiles');
const LOG_PATH = path.join(ROOT, 'commander.log');
const PID_FILE = path.join(process.env.LOCALAPPDATA || app.getPath('temp'), 'BeyondTranslator', 'workbench.pid');
const HOME_URL = 'chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc/home.html';
const DATA_URL = 'chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc/beyond-shell-v2/data.html';   // 翻译器的“资料与备份”页

// 日志先记在内存里，攒一小批再在后台写盘。以前每条都同步写：启动、切窗口时一秒几十条，
// 每条都让主线程停下来等磁盘（杀毒软件还会顺带扫一遍），窗口跟手就差。
// 退出时同步写完；日志超过 4MB 就把旧的改名成 commander.1.log，不再无限变大。
const LOG_MAX = 4 << 20, LOG_OLD = LOG_PATH.replace(/\.log$/, '.1.log');
let logBuf = [], logTimer = null, logWriting = null, logSize = -1;
function logRotate(add) {
  try {
    if (logSize < 0) { try { logSize = fs.statSync(LOG_PATH).size; } catch { logSize = 0; } }
    if (logSize + add <= LOG_MAX) return;
    try { fs.rmSync(LOG_OLD, { force: true }); } catch {}
    fs.renameSync(LOG_PATH, LOG_OLD); logSize = 0;
  } catch { logSize = 0; }
}
function takeLog() { const data = logBuf.join(''); logBuf = []; return data; }
function flushLogSync() {
  clearTimeout(logTimer); logTimer = null;
  if (!logBuf.length) return;
  const data = takeLog();
  try { const n = Buffer.byteLength(data); logRotate(n); fs.appendFileSync(LOG_PATH, data); logSize += n; } catch {}
}
function flushLogSoon() {
  logTimer = null;
  if (logWriting || !logBuf.length) return;
  logWriting = (async () => {
    while (logBuf.length) {
      const data = takeLog(), n = Buffer.byteLength(data);
      logRotate(n);
      try { await fs.promises.appendFile(LOG_PATH, data); logSize += n; } catch {}
    }
  })().finally(() => {
    logWriting = null;
    if (logBuf.length && !logTimer) { logTimer = setTimeout(flushLogSoon, 200); logTimer.unref?.(); }
  });
}
// R58 指挥舱体检：日志里的异常事件顺手记进体检（只在内存里）
let healthMon = { fromLog: () => null, add() {}, level: () => 'ok', list: () => [], clear() {}, exportSafe: () => [] };
try { healthMon = require('./health').createHealth(); } catch {}
let healthDirty = false;
function log(...a) {
  try { const it = healthMon.fromLog(a.join(' ')); if (it && it.level !== 'info') healthDirty = true; } catch {}
  logBuf.push(new Date().toISOString() + ' ' + a.join(' ') + '\n');
  if (logBuf.length > 5000) logBuf.splice(0, logBuf.length - 5000);   // 磁盘一直写不进去时不让内存越攒越多
  if (!logTimer && !logWriting) { logTimer = setTimeout(flushLogSoon, 200); logTimer.unref?.(); }
}
process.on('exit', flushLogSync);
// R16：主进程里漏掉的异常只记日志（以前会弹一个系统错误框挡在最前面，要点掉才能继续）。同一条最多记 20 次
const errSeen = new Map();
// main.js 还没加载完就出错：程序起不来。照样弹框告诉你并退出——不然进程挂着、窗口不出来，再点图标也没反应
let mainLoaded = false;
const logCrash = (kind, e) => {
  try {
    const text = String((e && (e.stack || e.message)) || e), head = text.split('\n')[0].slice(0, 200), n = (errSeen.get(head) || 0) + 1;
    if (errSeen.size > 200) errSeen.clear();
    errSeen.set(head, n);
    if (n <= 20) log(kind, n > 1 ? `(x${n})` : '', text.slice(0, 2000));
    if (n === 1) { clearTimeout(logTimer); flushLogSoon(); }
  } catch {}
  if (!mainLoaded && kind === 'uncaught') {
    try { flushLogSync(); } catch {}
    try { dialog.showErrorBox('出海指挥舱启动失败', String((e && (e.stack || e.message)) || e).slice(0, 1500) + '\n\n详情见 commander.log'); } catch {}
    try { app.exit(1); } catch {}
  }
};
process.on('uncaughtException', e => logCrash('uncaught', e));
process.on('unhandledRejection', e => logCrash('unhandled rejection', e));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
// R62：两个 PowerShell 小助手（拖动保护、隐藏启动）运行时要临时编译一段 C#，编译用的是系统临时文件夹。
// 用户名是中文时临时文件夹路径也是中文，在非中文系统语言的电脑上可能编译失败。这种电脑上给它们换一个纯英文的临时文件夹。
const NON_ASCII = /[^\x20-\x7e]/;
function helperEnv() {
  const t = process.env.TEMP || process.env.TMP || '';
  if (!IS_WIN || !NON_ASCII.test(t)) return process.env;
  const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'BeyondCommander', 'tmp');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { return process.env; }
  return { ...process.env, TEMP: dir, TMP: dir };
}
const run = (file, args, opts = {}) => new Promise(resolve => execFile(file, args, { windowsHide: true, encoding: 'utf8', timeout: 30000, maxBuffer: 8 << 20, ...opts }, (err, out) => resolve(err ? '' : String(out || ''))));
function portOpen(port) {
  return new Promise(resolve => {
    const s = net.connect({ port, host: '127.0.0.1' });
    const done = ok => { s.destroy(); resolve(ok); };
    s.setTimeout(500, () => done(false)); s.once('connect', () => done(true)); s.once('error', () => done(false));
  });
}

// ------------------------------------------------------------ 配置
// notes：按工作区 key（chrome:<名称小写> / ads:<user_id>）存备注
// adsWorkspaces：用户自己加进左侧列表的 ADS 环境（固定在左侧，重启后还在）
// lastOpen：上次退出时开着的工作区，重启只标记，点击后启动
function cleanMuted(keys) {
  return Array.isArray(keys) ? [...new Set(keys.filter(k => typeof k === 'string' && /^(chrome|ads|bit):.+/.test(k)))] : [];
}
function loadConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); }
  catch { try { c = JSON.parse(fs.readFileSync(CONFIG_PATH + '.bak', 'utf8')); } catch {} }
  if (!c || typeof c !== 'object' || Array.isArray(c)) c = {};
  const cfg = { profilesRoot: '', chromePath: '', adsKey: '', adsUrl: '', bitUrl: '', bitKey: '', bitExe: '', bitWorkspaces: [], notes: {}, adsWorkspaces: [], adsHidden: [], lastOpen: [], restoreOnStart: true, adsServiceMode: false, ...c };
  cfg.ordinaryChrome = Array.isArray(cfg.ordinaryChrome) ? [...new Set(cfg.ordinaryChrome.filter(k => typeof k === 'string' && k.startsWith('chrome:')))] : [];
  if (!cfg.notes || typeof cfg.notes !== 'object') cfg.notes = {};
  if (!cfg.aliases || typeof cfg.aliases !== 'object') cfg.aliases = {};   // 自己起的显示名（按 key）
  // 旧版按分身名存的备注，搬到按 key 存
  if (cfg.profileNotes && typeof cfg.profileNotes === 'object') {
    for (const [n, v] of Object.entries(cfg.profileNotes)) if (v && !cfg.notes['chrome:' + n.toLowerCase()]) cfg.notes['chrome:' + n.toLowerCase()] = String(v);
    delete cfg.profileNotes;
  }
  if (!Array.isArray(cfg.adsWorkspaces)) cfg.adsWorkspaces = [];
  if (!Array.isArray(cfg.bitWorkspaces)) cfg.bitWorkspaces = [];
  cfg.bitWorkspaces = cfg.bitWorkspaces.filter(b => b && b.id).map(b => ({ id: String(b.id), name: String(b.name || ''), seq: String(b.seq ?? ''), remark: String(b.remark || '') }));
  if (!Array.isArray(cfg.adsHidden)) cfg.adsHidden = [];
  // 上一版把 AdsPower 里的环境全自动加进了列表：清掉，只留当时开着的，其余由用户自己选择添加
  if (cfg.adsListV !== 3) { const open = new Set(Array.isArray(cfg.lastOpen) ? cfg.lastOpen : []); cfg.adsWorkspaces = cfg.adsWorkspaces.filter(a => a && open.has('ads:' + a.userId)); cfg.adsListV = 3; }
  cfg.adsHidden = cfg.adsHidden.map(String);
  cfg.adsWorkspaces = cfg.adsWorkspaces.filter(a => a && a.userId).map(a => ({ userId: String(a.userId), name: String(a.name || ''), serial: String(a.serial ?? '') }));
  cfg.embedMode = cfg.embedMode === 'dock' ? 'dock' : 'child';   // 停靠方式窗口浮在上面、能被拖走：不用了，固定嵌成子窗口
  if (cfg.theme !== 'dark') cfg.theme = 'light';
  if (!cfg.icons || typeof cfg.icons !== 'object') cfg.icons = {};
  // 自定义分组：groups = [{ id, name }]，groupOf = { 工作区 key: 分组 id }（不在里面的就在默认的“谷歌 / ADS”分组）
  if (!Array.isArray(cfg.groups)) cfg.groups = [];
  cfg.groups = cfg.groups.filter(g => g && g.id).map(g => ({ id: String(g.id), name: String(g.name || '未命名分组').slice(0, 30) }));
  cfg.sidebarOrder = SidebarOrder.clean(cfg.sidebarOrder, cfg.groups);
  if (!cfg.groupOf || typeof cfg.groupOf !== 'object') cfg.groupOf = {};
  for (const [k, v] of Object.entries(cfg.groupOf)) if (!cfg.groups.some(g => g.id === v)) delete cfg.groupOf[k];   // 自定义图标：{ key: { bg, text, img } }
  if (!Array.isArray(cfg.lastOpen)) cfg.lastOpen = [];
  // R45：量到的原生顶栏高度（物理像素），只留合理的数
  cfg.navTopH = Object.fromEntries(Object.entries(cfg.navTopH && typeof cfg.navTopH === 'object' ? cfg.navTopH : {}).filter(([k, v]) => typeof k === 'string' && Number.isInteger(v) && v >= 10 && v <= 400));
  cfg.lastOpen = cfg.lastOpen.filter(k => typeof k === 'string');
  cfg.pinnedTabs = PinnedTabs.cleanGroups(cfg.pinnedTabs);
  cfg.mutedBrowsers = cleanMuted(cfg.mutedBrowsers);
  cfg.autoLaunch = Object.fromEntries(Object.entries(cfg.autoLaunch && typeof cfg.autoLaunch === 'object' ? cfg.autoLaunch : {}).filter(([k, v]) => v === true && /^(chrome|ads|bit):/.test(k)));
  return cfg;
}
let config = loadConfig();
// “当前停在哪个窗口”“哪些窗口开着”这类导航记录：攒一下在后台写（以前每点一次左侧都同步写整个 config.json 并刷盘）。
// 其它设置仍然立刻同步保存；同步保存会让还没写完的后台快照作废，旧快照不会盖掉新设置。
let navDirty = false;
const navSaver = createIdleConfigSaver({ fs, path, file: CONFIG_PATH, serialize: () => JSON.stringify(config, null, 2),
  onError: e => log('config idle save', e.message), onWritten: () => { navDirty = false; } });
function saveNav() { navDirty = true; navSaver.schedule(); }
// 上次异常退出留下的后台保存临时文件
try { for (const f of fs.readdirSync(ROOT)) if (/^config\.json\.idle-\d+-\d+\.(tmp|bak)$/.test(f)) fs.rmSync(path.join(ROOT, f), { force: true }); } catch {}
const saveConfig = () => {
  navSaver.cancel(); navDirty = false;
  const temp = CONFIG_PATH + '.tmp';
  try {
    const data = JSON.stringify(config, null, 2);
    const fd = fs.openSync(temp, 'w');
    try { fs.writeFileSync(fd, data, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (exists(CONFIG_PATH)) fs.copyFileSync(CONFIG_PATH, CONFIG_PATH + '.bak');
    fs.renameSync(temp, CONFIG_PATH);
  } catch (e) {
    try { fs.unlinkSync(temp); } catch {}
    log('config', e.message);
    throw new Error('设置保存失败，请检查程序目录是否可写及磁盘剩余空间。');
  }
};
const profilesRoot = () => config.profilesRoot || DEFAULT_PROFILES;
const profileDirs = require('./chrome-profiles');
const validName = profileDirs.validName;
const isWsKey = k => typeof k === 'string' && (k.startsWith('chrome:') || k.startsWith('ads:') || k.startsWith('bit:'));
function rememberOpen(key) {
  if (!isWsKey(key) || config.lastOpen.includes(key)) return;
  config.lastOpen.push(key); saveNav();
}
function forgetOpen(key) {
  if (!config.lastOpen.includes(key)) return;
  config.lastOpen = config.lastOpen.filter(k => k !== key); saveNav();
}

// ------------------------------------------------------------ Win32（只在 Windows 上加载）
let W = null, bgSaver = null, bgNative = null;   // bgNative：R66 进程列表 / 端口表（kernel32、iphlpapi）
if (IS_WIN) {
  try {
    const koffi = require('koffi');
    const u = koffi.load('user32.dll');
    koffi.proto('bool __stdcall BtEnumProc(intptr_t hwnd, intptr_t lparam)');
    koffi.struct('BtRECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
    koffi.struct('BtPOINT', { x: 'int32', y: 'int32' });
    koffi.struct('BtMONITORINFO', { cbSize: 'uint32', rcMonitor: 'BtRECT', rcWork: 'BtRECT', dwFlags: 'uint32' });
    const g = koffi.load('gdi32.dll');
    W = {
      GetPixel: g.func('uint32_t __stdcall GetPixel(intptr_t dc, int x, int y)'),
      CreateRectRgn: g.func('intptr_t __stdcall CreateRectRgn(int l, int t, int r, int b)'),
      CombineRgn: g.func('int __stdcall CombineRgn(intptr_t dst, intptr_t a, intptr_t b, int mode)'),
      DeleteObject: g.func('bool __stdcall DeleteObject(intptr_t h)'),
      SetWindowRgn: u.func('int __stdcall SetWindowRgn(intptr_t hwnd, intptr_t rgn, bool redraw)'),
      GetWindowRgn: u.func('int __stdcall GetWindowRgn(intptr_t hwnd, intptr_t rgn)'),
      WindowFromPoint: u.func('intptr_t __stdcall WindowFromPoint(BtPOINT pt)'),
      IsChild: u.func('bool __stdcall IsChild(intptr_t parent, intptr_t hwnd)'),
      FindWindowExW: u.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 title)'),   // R42：找网页内容区
      GetDC: u.func('intptr_t __stdcall GetDC(intptr_t hwnd)'),
      ReleaseDC: u.func('int __stdcall ReleaseDC(intptr_t hwnd, intptr_t dc)'),
      SetForegroundWindow: u.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)'),
      GetForegroundWindow: u.func('intptr_t __stdcall GetForegroundWindow()'),
      LockSetForegroundWindow: u.func('bool __stdcall LockSetForegroundWindow(uint32_t code)'),   // 1 锁住 / 2 解锁：别的程序抢不走前台
      GetAsyncKeyState: u.func('int16_t __stdcall GetAsyncKeyState(int vk)'),
      MonitorFromWindow: u.func('intptr_t __stdcall MonitorFromWindow(intptr_t hwnd, uint32_t flags)'),
      GetMonitorInfoW: u.func('bool __stdcall GetMonitorInfoW(intptr_t mon, _Inout_ BtMONITORINFO *mi)'),
      ClientToScreen: u.func('bool __stdcall ClientToScreen(intptr_t hwnd, _Inout_ BtPOINT *p)'),
      GetCursorPos: u.func('bool __stdcall GetCursorPos(_Out_ BtPOINT *p)'),
      SetCursorPos: u.func('bool __stdcall SetCursorPos(int x, int y)'),
      mouse_event: u.func('void __stdcall mouse_event(uint32_t flags, int32_t dx, int32_t dy, uint32_t data, uintptr_t extra)'),
      GetDpiForWindow: u.func('uint32_t __stdcall GetDpiForWindow(intptr_t hwnd)'),
      GetWindowRect: u.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ BtRECT *r)'),
      EnumWindows: u.func('bool __stdcall EnumWindows(BtEnumProc *cb, intptr_t lparam)'),
      GetWindowThreadProcessId: u.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)'),
      IsWindowVisible: u.func('bool __stdcall IsWindowVisible(intptr_t hwnd)'),
      IsWindow: u.func('bool __stdcall IsWindow(intptr_t hwnd)'),
      IsZoomed: u.func('bool __stdcall IsZoomed(intptr_t hwnd)'),
      IsIconic: u.func('bool __stdcall IsIconic(intptr_t hwnd)'),
      GetWindowTextW: u.func('int __stdcall GetWindowTextW(intptr_t hwnd, uint8_t *buf, int n)'),
      GetClassNameW: u.func('int __stdcall GetClassNameW(intptr_t hwnd, uint8_t *buf, int n)'),
      GetWindow: u.func('intptr_t __stdcall GetWindow(intptr_t hwnd, uint32_t cmd)'),
      GetWindowLongPtrW: u.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)'),
      SetWindowLongPtrW: u.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int index, intptr_t value)'),
      GetParent: u.func('intptr_t __stdcall GetParent(intptr_t hwnd)'),
      SetParent: u.func('intptr_t __stdcall SetParent(intptr_t child, intptr_t parent)'),
      SetWindowPos: u.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
      ShowWindow: u.func('bool __stdcall ShowWindow(intptr_t hwnd, int cmd)'),
      ShowWindowAsync: u.func('bool __stdcall ShowWindowAsync(intptr_t hwnd, int cmd)'),   // 不等对方程序回应
      IsHungAppWindow: u.func('bool __stdcall IsHungAppWindow(intptr_t hwnd)'),          // 对方程序卡死了（5 秒不处理消息）
      PostMessageW: u.func('bool __stdcall PostMessageW(intptr_t hwnd, uint32_t msg, uintptr_t w, intptr_t l)'),
      SetFocus: u.func('intptr_t __stdcall SetFocus(intptr_t hwnd)'),
      GetKeyboardLayout: u.func('intptr_t __stdcall GetKeyboardLayout(uint32_t thread)'),   // R36：只用来记日志（指挥舱和浏览器各自的输入语言）
    };
    // 一次拷一小块屏幕（量标签栏高度用）。缺了也不影响嵌入，退回逐点读取。
    try {
      Object.assign(W, {
        CreateCompatibleDC: g.func('intptr_t __stdcall CreateCompatibleDC(intptr_t dc)'),
        CreateCompatibleBitmap: g.func('intptr_t __stdcall CreateCompatibleBitmap(intptr_t dc, int cx, int cy)'),
        SelectObject: g.func('intptr_t __stdcall SelectObject(intptr_t dc, intptr_t obj)'),
        BitBlt: g.func('bool __stdcall BitBlt(intptr_t dst, int x, int y, int cx, int cy, intptr_t src, int x1, int y1, uint32_t rop)'),
        GetDIBits: g.func('int __stdcall GetDIBits(intptr_t dc, intptr_t bmp, uint32_t start, uint32_t lines, _Out_ void *bits, _Inout_ void *info, uint32_t usage)'),
        DeleteDC: g.func('bool __stdcall DeleteDC(intptr_t dc)'),
      });
    } catch (e) { log('screen grab unavailable', e.message); }
    // R17：发一个系统事件，让 Chrome 重新判断窗口是不是被挡住（见 nudgeVisibility）
    try { W.NotifyWinEvent = u.func('void __stdcall NotifyWinEvent(uint32_t event, intptr_t hwnd, int32_t idObject, int32_t idChild)'); }
    catch (e) { log('visibility nudge unavailable', e.message); }
    // R19：量浏览器网页区在窗口里的位置（Chrome 左边自带的那圈系统边框有多宽，见 leftInset）
    try { W.GetClientRect = u.func('bool __stdcall GetClientRect(intptr_t hwnd, _Out_ BtRECT *r)'); }
    catch (e) { log('client rect unavailable', e.message); }
    // 探测浏览器能不能马上回应（发一个空消息，最多等几十毫秒）。缺了就退回只看“是否无响应”。
    try { W.SendMessageTimeoutW = u.func('intptr_t __stdcall SendMessageTimeoutW(intptr_t hwnd, uint32_t msg, uintptr_t w, intptr_t l, uint32_t flags, uint32_t timeout, uintptr_t *result)'); }
    catch (e) { log('responsiveness probe unavailable', e.message); }
    // R31：查键盘焦点 / 激活窗口在谁身上（嵌进来的浏览器和指挥舱共用一条输入队列，从这边就查得到）
    try { W.GetFocus = u.func('intptr_t __stdcall GetFocus()'); W.GetActiveWindow = u.func('intptr_t __stdcall GetActiveWindow()'); }
    catch (e) { log('focus probe unavailable', e.message); }
    // GetFocus reports the caller's input queue. The text editor can belong to
    // another thread even while the commander is the foreground window.
    try {
      const guiInfo = koffi.struct('BtGuiThreadInfo', {
        cbSize:'uint32', flags:'uint32', active:'intptr_t', focus:'intptr_t', capture:'intptr_t',
        menuOwner:'intptr_t', moveSize:'intptr_t', caret:'intptr_t', caretRect:'BtRECT'
      });
      const infoSize = koffi.sizeof(guiInfo);
      const readGui = u.func('int __stdcall GetGUIThreadInfo(uint32_t tid, _Inout_ BtGuiThreadInfo *info)');
      const info = {cbSize:infoSize,flags:0,active:0,focus:0,capture:0,menuOwner:0,moveSize:0,caret:0,
        caretRect:{left:0,top:0,right:0,bottom:0}};
      W.foregroundFocus = () => {
        try { if (readGui(0,info)) return info.focus; }
        catch { W.foregroundFocus = W.GetFocus; log('foreground focus probe fallback'); }
        return W.GetFocus();
      };
    } catch (e) { log('foreground focus probe unavailable', e.message); }
    // Optional, read-only process identity lookup. Its failure must not disable
    // the existing embedding component or fall back to unverified PID hints.
    try {
      const kernel=koffi.load('kernel32.dll');
      Object.assign(W,{
        OpenProcess:kernel.func('intptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)'),
        QueryFullProcessImageNameW:kernel.func('int __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, uint8_t *buffer, _Inout_ uint32_t *size)'),
        CloseHandle:kernel.func('int __stdcall CloseHandle(intptr_t process)'),
      });
    } catch { log('ads pid lookup unavailable'); }
    // R55：后台省电（没在看的浏览器窗口降低优先级，照常收消息）。见 background-saver.js
    try { const bs = require('./background-saver'); const native = bs.windowsNative(koffi, log); bgNative = native; if (native) bgSaver = bs.createBackgroundSaver({ native, log, deepTrimAfterMs: Infinity /* R56c：电脑卡死后先停掉“让出内存”（强制换页可能拖慢整机），只保留降优先级 */, onChange: () => { try { push(); } catch {} } }); log('background saver', bgSaver ? 'ready' : 'unavailable'); }
    catch (e) { log('background saver unavailable', e.message); }
  } catch (e) { log('koffi load failed', e.stack || e.message); }
}
const GWL_STYLE = -16, GWL_EXSTYLE = -20, GWLP_HWNDPARENT = -8, GW_HWNDPREV = 3, GW_OWNER = 4, GW_CHILD = 5;
const WS_CHILD = 0x40000000n, WS_POPUP = 0x80000000n, WS_CAPTION = 0x00C00000n, WS_THICKFRAME = 0x00040000n,
  WS_SYSMENU = 0x00080000n, WS_MINIMIZEBOX = 0x00020000n, WS_MAXIMIZEBOX = 0x00010000n,
  WS_VISIBLE = 0x10000000n, WS_MINIMIZE = 0x20000000n, WS_MAXIMIZE = 0x01000000n;
const WS_EX_APPWINDOW = 0x00040000n, WS_EX_TOOLWINDOW = 0x00000080n, WS_EX_TOPMOST = 0x00000008n,
  WS_EX_LAYERED = 0x00080000n, WS_EX_TRANSPARENT = 0x00000020n, WS_EX_NOACTIVATE = 0x08000000n;
const SW = { HIDE: 0, SHOWNOACTIVATE: 4, SHOW: 5, SHOWNA: 8, RESTORE: 9 };
const SWP = { NOSIZE: 1, NOMOVE: 2, NOZORDER: 4, NOACTIVATE: 0x10, FRAMECHANGED: 0x20, SHOWWINDOW: 0x40, ASYNC: 0x4000 };   // ASYNC：不等对方程序回应
const big = v => BigInt.asIntN(64, BigInt(v));
const num = v => Number(BigInt.asIntN(64, BigInt(v)));   // window styles fit in 32 bits; keep sign for SetWindowLongPtr

const win32 = {
  text(h, fn) { const b = Buffer.alloc(1024); const n = W[fn](h, b, 512); return n > 0 ? b.subarray(0, n * 2).toString('utf16le') : ''; },
  title(h) { return W ? this.text(h, 'GetWindowTextW') : ''; },
  cls(h) { return W ? this.text(h, 'GetClassNameW') : ''; },
  // Chromium's Chrome_RenderWidgetHostHWND is an accessibility / hit-test proxy.
  // Resolve it only within the verified browser frame. Preserve actual child editors.
  inputTarget(tab, hwnd) {
    if (!hwnd || !['chrome', 'ads', 'bit'].includes(tab.type) || !this.cls(tab.hwnd).startsWith('Chrome_WidgetWin')) return 0;
    if (hwnd === tab.hwnd) return hwnd;
    if (!W.IsChild(tab.hwnd, hwnd)) return 0;
    if (this.cls(hwnd) !== 'Chrome_RenderWidgetHostHWND') return hwnd;
    const parent = Number(W.GetParent(hwnd));
    if (parent === tab.hwnd) return parent;
    return parent && W.IsChild(tab.hwnd, parent) && this.cls(parent).startsWith('Chrome_WidgetWin') ? parent : tab.hwnd;
  },
  // R19：Chrome 的窗口左、右、下各带一圈系统边框（当顶层窗口时是透明的、拖它改大小用；150% 缩放下 12 像素）。
  // 嵌进指挥舱以后，左边这一圈夹在左侧栏和网页中间，就是切窗口时出现的那条缝。量出它有多宽：窗口外框左边到网页区左边。
  leftInset(h) {
    if (!W || !W.GetClientRect || !this.cls(h).startsWith('Chrome_WidgetWin')) return 0;
    const wr = {}, cr = {}, p = { x: 0, y: 0 };
    if (!W.GetWindowRect(h, wr) || !W.GetClientRect(h, cr) || !W.ClientToScreen(h, p)) return 0;
    const l = p.x - wr.left;
    return Number.isInteger(l) && l > 0 && l <= 48 && cr.right > 0 ? l : 0;   // 量出怪数（最小化着、没取到）就当没有
  },
  // R51：右边、下边那两圈边框也量出来（指挥舱外面加了一圈玻璃边以后，浏览器不再贴着指挥舱外沿，这两圈露在里面要剪掉）
  edgeInsets(h) {
    if (!W || !W.GetClientRect || !this.cls(h).startsWith('Chrome_WidgetWin')) return { r: 0, b: 0 };
    const wr = {}, cr = {}, p = { x: 0, y: 0 };
    if (!W.GetWindowRect(h, wr) || !W.GetClientRect(h, cr) || !W.ClientToScreen(h, p) || cr.right <= 0) return { r: 0, b: 0 };
    const ok = v => Number.isInteger(v) && v > 0 && v <= 48 ? v : 0;
    return { r: ok(wr.right - (p.x + cr.right)), b: ok(wr.bottom - (p.y + cr.bottom)) };
  },
  pid(h) { if (!W) return 0; const out = [0]; W.GetWindowThreadProcessId(h, out); return out[0]; },
  style(h) { return big(W.GetWindowLongPtrW(h, GWL_STYLE)); },
  exstyle(h) { return big(W.GetWindowLongPtrW(h, GWL_EXSTYLE)); },
  topWindows() {
    if (!W) return [];
    const list = [];
    W.EnumWindows((h) => { if (W.IsWindowVisible(h) && !W.GetWindow(h, GW_OWNER) && this.title(h)) list.push(Number(h)); return true; }, 0);
    return list;
  },
  // 一次扫完所有顶层窗口，找齐所有“在等窗口出现”的进程（wanted：进程号 → 是否也要隐藏的窗口）。
  // 以前每个在等的启动每 50ms 各扫一遍：恢复十几个环境时，主线程一秒要回调几万次，点什么都发涩。
  mainWindowsOf(wanted) {
    const found = new Map();
    if (!W || !wanted.size) return found;
    W.EnumWindows((h) => {
      const pid = this.pid(h);
      if (wanted.has(pid) && !found.has(pid) && (wanted.get(pid) || W.IsWindowVisible(h)) && !W.GetWindow(h, GW_OWNER) && this.cls(h).startsWith('Chrome_WidgetWin') && this.title(h)) found.set(pid, Number(h));
      return found.size < wanted.size;
    }, 0);
    return found;
  },
  mainWindowOf(pid, includeHidden = false) {
    if (!W) return 0;
    let found = 0;
    W.EnumWindows((h) => {
      if (this.pid(h) === pid && (includeHidden || W.IsWindowVisible(h)) && !W.GetWindow(h, GW_OWNER) && this.cls(h).startsWith('Chrome_WidgetWin') && this.title(h)) { found = Number(h); return false; }
      return true;
    }, 0);
    return found;
  },
  // 还原保存的样式时去掉“最小化/最大化/可见/子窗口”这些状态位，状态交给 ShowWindow 处理
  savedStyle(st, child) { return (big(st) & ~(WS_VISIBLE | WS_MINIMIZE | WS_MAXIMIZE | WS_CHILD)) | (this.style(child) & WS_VISIBLE); },
  // ---- 停靠（默认）
  dock(child, host) {
    W.ShowWindow(child, SW.HIDE);
    if (W.IsZoomed(child) || W.IsIconic(child)) { W.ShowWindow(child, SW.SHOWNOACTIVATE); W.ShowWindow(child, SW.HIDE); }   // 最小化/最大化的先还原
    const st = (this.style(child) & ~(WS_CHILD | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_POPUP;
    W.SetWindowLongPtrW(child, GWL_STYLE, num(st));
    W.SetWindowLongPtrW(child, GWL_EXSTYLE, num(this.exstyle(child) & ~WS_EX_APPWINDOW));   // 归属指挥舱后不进任务栏 / Alt+Tab
    W.SetWindowLongPtrW(child, GWLP_HWNDPARENT, host);                                        // 归属：跟着指挥舱最小化、永远在指挥舱上面
    W.SetWindowPos(child, 0, 0, 0, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.FRAMECHANGED | SWP.NOMOVE | SWP.NOSIZE);
  },
  // 摆到显示区（屏幕坐标），叠放顺序紧贴在指挥舱上面：不会盖到用户正在用的别的程序上
  placeDock(child, r) {
    let prev = Number(W.GetWindow(hostHwnd, GW_HWNDPREV));
    for (let i = 0; prev && i < 64 && (prev === child || tabs.some(t => t.hwnd === prev)); i++) prev = Number(W.GetWindow(prev, GW_HWNDPREV));
    const after = prev && !(this.exstyle(prev) & WS_EX_TOPMOST) ? prev : 0 /* HWND_TOP */;
    W.SetWindowPos(child, after, r.x, r.y, Math.max(50, r.w), Math.max(50, r.h), SWP.NOACTIVATE | SWP.ASYNC);
  },
  // 解除停靠。back：放回桌面并显示（外部窗口 / AdsPower 客户端）；否则藏到屏幕外（随后关闭）
  undock(child, st, ex, back) {
    W.ShowWindow(child, SW.HIDE);
    W.SetWindowLongPtrW(child, GWLP_HWNDPARENT, 0);
    W.SetWindowLongPtrW(child, GWL_STYLE, num(this.savedStyle(st, child)));
    W.SetWindowLongPtrW(child, GWL_EXSTYLE, num(ex));
    if (back) W.SetWindowPos(child, 0, back.x, back.y, back.w, back.h, SWP.NOZORDER | SWP.FRAMECHANGED | SWP.SHOWWINDOW);
    else W.SetWindowPos(child, 0, -32000, -32000, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.FRAMECHANGED | SWP.NOSIZE);
  },
  // ---- 兼容模式：跨进程子窗口（旧方式）
  embed(child, host, top = 0) {
    W.ShowWindow(child, 0);
    if (W.IsZoomed(child) || W.IsIconic(child)) { W.ShowWindow(child, SW.SHOWNOACTIVATE); W.ShowWindow(child, SW.HIDE); }   // 最大化 / 最小化着的窗口先还原，否则嵌进来是空白
    const r = physicalRect();   // 还是顶层窗口时先调成显示区的大小（原地改大小，不挪到屏幕外：挪出去有的程序会停止绘制）
    // R19：连左边那圈边框一起算好，摆进来时不用再改一次大小（改一次网页就重排一次）。
    // R20：在屏幕外打开、还没显示过的浏览器量不到边框（算成 0），先按上一个浏览器量到的宽度算，嵌进来时一次调到位
    let inL = this.leftInset?.(child) || 0;
    if (!inL && this.lastInL && (this.cls?.(child) || '').startsWith('Chrome_WidgetWin')) inL = this.lastInL;
    // R48：藏原生顶栏时连顶栏那截一起算上（窗口要高出 top 那么多）。以前嵌回来先按显示区高度缩一次、摆的时候再拉高一次，
    // 每次切窗口网页都要重排两次
    const eg = this.edgeInsets?.(child) || { r: 0, b: 0 }, inR = eg.r || (inL ? inL : 0), inB = eg.b || (inL ? inL : 0);
    if (r) W.SetWindowPos(child, 0, 0, 0, Math.max(50, r.w + inL + inR), Math.max(50, r.h + top + inB), SWP.NOZORDER | SWP.NOACTIVATE | SWP.NOMOVE);
    let st = this.style(child);
    st = (st & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_CHILD;
    W.SetWindowLongPtrW(child, GWL_STYLE, num(st));
    const ex = (this.exstyle(child) & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW;      // 不进任务栏 / Alt+Tab
    W.SetWindowLongPtrW(child, GWL_EXSTYLE, num(ex));
    timedNative('embed SetParent', () => W.SetParent(child, host));
    if (Number(W.GetParent(child)) !== Number(host) || !(this.style(child) & WS_CHILD)) throw new Error('浏览器未能固定嵌入，请检查指挥舱和浏览器是否以相同权限运行。');
    // R20：先把（还藏着的）窗口挪进显示区，再让它按新样式重算边框。
    // 停放在屏幕外（-32000）时重算，Chrome 找不到窗口在哪块屏幕上，会把左、右、下那圈边框算成 0；显示出来以后一有重算
    // （比如剪右上角按钮）又变回 12 像素，网页就往右跳一下——切窗口时的“抖一下”就是这个。在显示区里重算，一开始就是对的。
    if (r) W.SetWindowPos(child, 0, r.x - inL, r.y - top, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.NOSIZE);
    W.SetWindowPos(child, 0, 0, 0, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.FRAMECHANGED | SWP.NOMOVE | SWP.NOSIZE);
  },
  place(child, r) { W.SetWindowPos(child, 0 /* HWND_TOP：盖在界面渲染层之上 */, r.x, r.y, Math.max(50, r.w), Math.max(50, r.h), SWP.NOACTIVATE | SWP.ASYNC); },
  raise(child) { W.SetWindowPos(child, 0, 0, 0, 0, 0, SWP.NOMOVE | SWP.NOSIZE | SWP.NOACTIVATE | SWP.ASYNC); },
  show(child, on) { W.ShowWindowAsync(child, on ? SW.SHOWNA : SW.HIDE); },
  // 嵌进来的浏览器变成子窗口后收不到“窗口被激活”的消息，会以为自己在后台：
  // 打字还行，但粘贴、快捷键、输入法这些会失灵。给焦点时顺手告诉它“你是激活的”。
  focus(child) {
    const current = Number((W.foregroundFocus || W.GetFocus)?.() || 0);
    if (current === child || (current && W.IsChild?.(child, current))) return;
    W.SetFocus(child);
    // activate() performs the bounded synchronous IME handshake after SetFocus.
  },
  // 关闭前先解除父子关系：子窗口会随父窗口一起被销毁，浏览器来不及保存
  detach(child, st, ex) {
    W.ShowWindow(child, 0);
    W.SetParent(child, 0);
    W.SetWindowLongPtrW(child, GWL_STYLE, num(this.savedStyle(st, child)));
    W.SetWindowLongPtrW(child, GWL_EXSTYLE, num(ex));
    W.SetWindowPos(child, 0, -32000, -32000, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.FRAMECHANGED | SWP.NOSIZE);
  },
  // 捕获来的外部窗口 / AdsPower 客户端：原样放回桌面
  release(child, st, ex, back) {
    W.ShowWindow(child, 0);
    W.SetParent(child, 0);
    W.SetWindowLongPtrW(child, GWL_STYLE, num(this.savedStyle(st, child)));
    W.SetWindowLongPtrW(child, GWL_EXSTYLE, num(ex));
    W.SetWindowPos(child, 0, back.x, back.y, back.w, back.h, SWP.NOZORDER | SWP.FRAMECHANGED | SWP.SHOWWINDOW);
  },
  close(h) { W.PostMessageW(h, 0x0010, 0, 0); },
  // 停放：后台的浏览器不挂在指挥舱下面，变成隐藏的独立窗口（不进任务栏）
  park(child) {
    W.ShowWindowAsync(child, 0);
    timedNative('park SetParent', () => W.SetParent(child, 0));
    const st = (this.style(child) & ~WS_CHILD) | WS_POPUP;
    W.SetWindowLongPtrW(child, GWL_STYLE, num(st));
    // R20：先在原地（还在屏幕上、已经藏起来）按新样式重算边框，再挪到屏幕外。两步分开：挪的同时重算，
    // Chrome 可能把边框算成 0，网页区在后台变大一圈重排一次，切回来又得变回去
    W.SetWindowPos(child, 0, 0, 0, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.FRAMECHANGED | SWP.NOMOVE | SWP.NOSIZE | SWP.ASYNC);
    W.SetWindowPos(child, 0, -32000, -32000, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.NOSIZE | SWP.ASYNC);
  },
};

// ------------------------------------------------------------ 引擎
const signalMonitor = createSignalMonitor();
let signalHealth = { label: '检测中', ready: false };
async function refreshSignalHealth() {
  const next = await signalMonitor.poll();
  if (!next || quitting) return;
  if (next.label !== signalHealth.label || next.ready !== signalHealth.ready) { signalHealth = next; push(); }
}

const engines = { chrome: '', ads: false, adsBase: '', adsInstalled: false, bit: false, bitInstalled: false, signal: false };
let adsList = [];
async function findChrome() {
  if (config.chromePath && exists(config.chromePath)) return config.chromePath;
  if (!IS_WIN) return '';
  for (const hive of ['HKCU', 'HKLM']) {
    const out = await run('reg', ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe`, '/ve']);
    const m = out.match(/REG_SZ\s+(.+chrome\.exe)/i);
    if (m && exists(m[1].trim())) return m[1].trim();
  }
  const guesses = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(b => path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return guesses.find(exists) || '';
}
let adsLast = 0, adsQueue = Promise.resolve();
// 比特浏览器：接口细节在 bit-browser.js；窗口、未读、主题、启动 / 退出客户端和 AdsPower 走同一套（见下面“比特浏览器”一节）
const bit = createBitBrowser({ getConfig: () => config, log: (...a) => log(...a), run: (...a) => run(...a), processes: () => processList(), sleep: ms => sleep(ms), exists: f => exists(f), path, isWin: IS_WIN });
function ads(p, options = {}) {
  const result = adsQueue.then(() => adsRequest(p, options));
  adsQueue = result.catch(() => {});
  return result;
}
async function adsRequest(p, { query = {}, body } = {}) {
  const wait = adsLast + 1100 - Date.now(); if (wait > 0) await sleep(wait); adsLast = Date.now();   // AdsPower：每秒 1 次
  const url = new URL(engines.adsBase + p);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  const headers = { 'Content-Type': 'application/json' };
  if (config.adsKey) headers.Authorization = 'Bearer ' + config.adsKey;
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('AdsPower HTTP 请求失败（' + res.status + '），操作结果未确认，请检查客户端后再操作。');
  const data = await res.json().catch(() => { throw new Error('AdsPower 响应格式无效，操作结果未确认。'); });
  if (!data || data.code !== 0) throw new Error('AdsPower 接口返回错误（code=' + (Number.isInteger(data?.code) ? data.code : 'invalid') + '），请检查客户端。');
  return data.data;
}
async function findAds() {
  const cands = [];
  if (config.adsUrl) cands.push(config.adsUrl);
  try { const t = fs.readFileSync(path.join(process.env.APPDATA || '', 'adspower_global', 'cwd_global', 'source', 'local_api'), 'utf8'); const m = t.match(/https?:\/\/[^\s"']+/); if (m) cands.push(m[0]); } catch {}
  cands.push('http://127.0.0.1:50325', 'http://local.adspower.net:50325');
  for (const u of [...new Set(cands.map(x => x.replace(/\/+$/, '')))]) {
    try { const r = await fetch(u + '/status', { headers: config.adsKey ? { Authorization: 'Bearer ' + config.adsKey } : {}, signal: AbortSignal.timeout(2500) }); const j = await r.json(); if (j && j.code === 0) { engines.adsBase = u; return true; } } catch {}
  }
  engines.adsBase = ''; return false;
}
// R46：本地离线翻译引擎（MTranServer）删掉了，指挥舱不再启动它；本地翻译只留腾讯混元（LocalHY）。
// ------------------------------------------------------------ R38：腾讯混元本地翻译模型（可选，自己决定下不下）
// 模型：腾讯 Hy-MT2 1.8B（Apache-2.0），约 1.1 GB；运行程序：llama.cpp 的 llama-server（纯 CPU 版）。都放在指挥舱目录下的 LocalHY 文件夹里。
// 下载好以后随指挥舱启动、随指挥舱退出，只听本机 127.0.0.1:8991。翻译补丁和 Signal 网页桥里选“腾讯混元”就用它。
const HY_DIR = path.join(ROOT, 'LocalHY'), HY_RUNTIME = path.join(HY_DIR, 'runtime'), HY_PORT = 8991;
const HY_MODEL_FILE = 'Hy-MT2-1.8B-Q4_K_M.gguf', HY_MODEL = path.join(HY_DIR, HY_MODEL_FILE), HY_MODEL_MIN = 900 * 1024 * 1024;
const HY_MODEL_URLS = ['https://huggingface.co', 'https://hf-mirror.com'].map(h => `${h}/tencent/Hy-MT2-1.8B-GGUF/resolve/main/${HY_MODEL_FILE}?download=true`);
const HY_RELEASE_API = 'https://api.github.com/repos/ggml-org/llama.cpp/releases/latest';
const hy = { installed: false, running: false, busy: false, step: '', done: 0, total: 0, error: '', child: null, abort: null, pushAt: 0, starting: false };
const hyFetch = (url, opts) => { let f = null; try { f = require('electron').net; } catch {} return f && typeof f.fetch === 'function' ? f.fetch(url, opts) : fetch(url, opts); };   // 走系统代理
function hyExe() {
  const want = IS_WIN ? 'llama-server.exe' : 'llama-server';
  const look = (dir, depth) => {
    let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return ''; }
    const hit = list.find(d => d.isFile() && d.name.toLowerCase() === want); if (hit) return path.join(dir, hit.name);
    if (depth > 0) for (const d of list) if (d.isDirectory()) { const r = look(path.join(dir, d.name), depth - 1); if (r) return r; }
    return '';
  };
  return look(HY_RUNTIME, 3);
}
// R39：运行程序（llama.cpp 的 Windows 纯 CPU 版）去哪下。三条路，前一条不行就试下一条：
//   1. GitHub 的接口查最新版的文件列表（同一个出口 IP 每小时只让查 60 次，用代理 / 公司网络时经常被拒绝 —— R38 只走这一条，被拒绝就报“没找到”）；
//   2. 打开发布页的“最新版”链接，从跳转后的网址里读出版本号，按固定的命名规则拼出下载地址；
//   3. 一个已知的版本。
const HY_RELEASES = 'https://github.com/ggml-org/llama.cpp/releases', HY_PINNED_TAG = 'b9196';
const hyRuntimeUrl = tag => `${HY_RELEASES}/download/${tag}/llama-${tag}-bin-win-cpu-x64.zip`;
async function hyRuntimeUrls() {
  const urls = [], why = [];
  try {
    const res = await hyFetch(HY_RELEASE_API, { signal: hy.abort.signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BeyondCommander' } });
    if (!res.ok) why.push('接口返回 ' + res.status + (res.status === 403 || res.status === 429 ? '（查询次数用完）' : ''));
    else {
      const rel = await res.json();
      const asset = (rel.assets || []).find(a => /\.zip$/i.test(a.name) && /win/i.test(a.name) && /cpu/i.test(a.name) && /x64/i.test(a.name) && !/arm/i.test(a.name));
      if (asset && /^https:\/\/github\.com\//.test(asset.browser_download_url || '')) urls.push(asset.browser_download_url); else why.push('最新版里没有 win-cpu-x64 的压缩包');
    }
  } catch (e) { if (hy.abort.signal.aborted) throw new Error('已取消'); why.push('接口连不上（' + String(e && e.message || e).slice(0, 80) + '）'); }
  if (!urls.length) {
    try {
      const res = await hyFetch(HY_RELEASES + '/latest', { signal: hy.abort.signal, redirect: 'follow', headers: { 'User-Agent': 'BeyondCommander' } });
      const tag = /\/releases\/tag\/(b\d{3,6})(?:$|[?#/])/.exec(String(res.url || ''))?.[1];
      try { await res.body?.cancel(); } catch {}
      if (tag) urls.push(hyRuntimeUrl(tag)); else why.push('发布页没读出版本号');
    } catch (e) { if (hy.abort.signal.aborted) throw new Error('已取消'); why.push('发布页连不上（' + String(e && e.message || e).slice(0, 80) + '）'); }
  }
  if (why.length) log('hy runtime lookup', why.join('; '), 'candidates', urls.length);
  if (!urls.includes(hyRuntimeUrl(HY_PINNED_TAG))) urls.push(hyRuntimeUrl(HY_PINNED_TAG));
  return urls;
}
function hyModelOk() { try { return fs.statSync(HY_MODEL).size >= HY_MODEL_MIN; } catch { return false; } }
function hyState() {
  return { needRuntime: !!hy.needRuntime, installed: hy.installed, running: hy.running, busy: hy.busy, starting: hy.starting, step: hy.step, pct: hy.total ? Math.min(100, Math.floor(hy.done * 100 / hy.total)) : 0, mb: Math.round(hy.done / 1048576), error: hy.error, dir: HY_DIR };
}
function hyPush(force) { const now = Date.now(); if (!force && now - hy.pushAt < 700) return; hy.pushAt = now; try { push(); } catch {} }
async function hyDownload(urls, dest, label, minBytes) {
  let last = new Error('下载失败');
  for (const url of urls) {
    const part = dest + '.part';
    try {
      hy.step = label; hy.done = 0; hy.total = 0; hyPush(true);
      const res = await hyFetch(url, { signal: hy.abort.signal, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error('服务器返回 ' + res.status);
      hy.total = Number(res.headers.get('content-length')) || 0;
      const out = fs.createWriteStream(part);
      try {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
          hy.done += value.length; hyPush();
        }
      } finally { await new Promise(r => out.end(r)); }
      if (hy.done < minBytes || (hy.total && hy.done !== hy.total)) throw new Error('文件没下完整');
      fs.renameSync(part, dest); return;
    } catch (e) {
      try { fs.rmSync(part, { force: true }); } catch {}
      if (hy.abort.signal.aborted) throw new Error('已取消');
      last = e; let host = ''; try { host = new URL(url).hostname; } catch {} log('hy download failed', label, host, e.message);
    }
  }
  throw last;
}
async function hyInstall() {
  if (hy.busy) return hyState();
  hy.busy = true; hy.error = ''; hy.abort = new AbortController(); hyPush(true);
  try {
    fs.mkdirSync(HY_RUNTIME, { recursive: true });
    if (!hyExe()) {
      hy.step = '查找运行程序'; hyPush(true);
      const zip = path.join(HY_DIR, 'runtime.zip'), urls = await hyRuntimeUrls();
      await hyDownload(urls, zip, '下载运行程序', 1024 * 1024);
      hy.step = '解压运行程序'; hyPush(true);
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'Expand-Archive -LiteralPath $env:BT_HY_ZIP -DestinationPath $env:BT_HY_OUT -Force'], { timeout: 180000, env: { ...process.env, BT_HY_ZIP: zip, BT_HY_OUT: HY_RUNTIME } });
      try { fs.rmSync(zip, { force: true }); } catch {}
      if (!hyExe()) throw new Error('运行程序解压后没找到 llama-server.exe');
      log('hy runtime ready', path.basename(path.dirname(hyExe())));
    }
    if (!hyModelOk()) {
      await hyDownload(HY_MODEL_URLS, HY_MODEL, '下载模型（约 1.1 GB）', HY_MODEL_MIN);
      const fd = fs.openSync(HY_MODEL, 'r'), head = Buffer.alloc(4); fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd);
      if (head.toString('latin1') !== 'GGUF') { fs.rmSync(HY_MODEL, { force: true }); throw new Error('下载到的不是模型文件'); }
      log('hy model ready', fs.statSync(HY_MODEL).size);
    }
    hy.installed = true; hy.step = ''; toast('腾讯混元翻译模型已下载好，正在启动。', 'ok');
    hyStart();
  } catch (e) {
    hy.error = e.message === '已取消' ? '' : String(e.message || e).slice(0, 200); hy.step = '';
    log('hy install', e.message);
    if (e.message !== '已取消') toast('腾讯混元没下载成功：' + hy.error + '。可以再点一次；多半是这台电脑的网络到不了下载站。', 'warn');
  } finally { hy.busy = false; hy.abort = null; hyPush(true); }
  return hyState();
}
function hyCancel() { try { hy.abort?.abort(); } catch {} return hyState(); }
// R61：别人电脑上混元“重新下载也用不了”：运行程序（llama-server）要用微软 VC++ 运行库，很多电脑没装，程序一启动就退出。
// 启动前先看系统里有没有这几个文件；没有就不白启动，提示一键安装（从微软官网下载安装包，Windows 会弹一次管理员确认）。
const HY_RUNTIME_DLLS = ['vcruntime140.dll', 'msvcp140.dll'];   // 只查一定要用的两个；其他缺的由启动失败的退出码认出来
function hyRuntimeMissing() {
  if (!IS_WIN || process.platform !== 'win32') return [];
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), exe = hyExe(), local = exe ? path.dirname(exe) : '';
  return HY_RUNTIME_DLLS.filter(f => !fs.existsSync(path.join(sys, f)) && !(local && fs.existsSync(path.join(local, f))));
}
async function hyInstallRuntime() {
  if (hy.busy || !IS_WIN) return hyState();
  hy.busy = true; hy.error = ''; hy.abort = new AbortController(); hyPush(true);
  try {
    fs.mkdirSync(HY_DIR, { recursive: true });
    const file = path.join(HY_DIR, 'vc_redist.x64.exe');
    await hyDownload(['https://aka.ms/vs/17/release/vc_redist.x64.exe'], file, '下载微软运行库', 5 * 1048576);
    hy.step = '安装微软运行库（请在弹出的窗口里点“是”）'; hyPush(true);
    const ps = `$p = Start-Process -FilePath '${file.replace(/'/g, "''")}' -ArgumentList '/install','/passive','/norestart' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
    const code = await new Promise(res => { const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, stdio: 'ignore' }); c.on('error', () => res(-1)); c.on('exit', res); });
    log('hy runtime install', code);
    try { fs.rmSync(file, { force: true }); } catch {}
    if (hyRuntimeMissing().length) throw new Error(code === 1 || code === -1 ? '没装上（管理员确认被取消了？）' : '安装程序结束了（' + code + '），但运行库还是没有');
    hy.needRuntime = false; hy.step = ''; toast('微软运行库装好了，正在启动腾讯混元。', 'ok');
    hy.busy = false; hy.abort = null; hyStart();
  } catch (e) {
    hy.error = e.message === '已取消' ? '' : '运行库没装上：' + String(e.message || e).slice(0, 160); hy.step = '';
    if (hy.error) toast(hy.error + '。也可以自己在微软官网搜“VC++ 运行库 x64”下载安装。', 'warn');
  } finally { hy.busy = false; hy.abort = null; hyPush(true); }
  return hyState();
}
async function hyStart() {
  hy.installed = !!hyExe() && hyModelOk();
  if (!hy.installed || hy.child || hy.starting || quitting) return;
  { const miss = hyRuntimeMissing();
    if (miss.length) { hy.needRuntime = true; hy.error = '这台电脑缺少微软 VC++ 运行库（' + miss.join('、') + '），腾讯混元启动不了。点“腾讯混元”可以一键安装'; log('hy runtime missing', miss.length); hyPush(true); return; }
    hy.needRuntime = false; }
  if (await portOpen(HY_PORT)) { hy.running = true; hyPush(true); return; }   // 已经在跑（上次没退干净 / 别的指挥舱开的）
  const exe = hyExe(); hy.starting = true; hy.error = '';
  let logFd = 'ignore'; try { logFd = fs.openSync(path.join(HY_DIR, 'server.log'), 'w'); } catch {}
  const threads = Math.max(2, Math.min(4, Math.floor((require('os').cpus().length || 4) / 2)));
  // 采样参数按模型说明页；--jinja 用模型自带的对话模板
  // R54：-np 2：最多同时算 2 条（以前默认 4 条，几个浏览器一起翻时每条都慢到超时）；-c 8192：两条各有 4096 的上下文，带背景的消息也装得下
  // R62：用户名 / 文件夹是中文时，llama-server 按系统代码页读命令行里的路径，中文变乱码 → “找不到模型文件”直接退出（重新下载也没用）。
  // 改成从程序所在目录出发的相对路径（..\..\Hy-MT2…gguf，纯英文），中文部分由工作目录带过去（工作目录是按 Unicode 设置的，不会乱码）。
  const exeDir = path.dirname(exe);
  let hyCwd = exeDir, modelArg = path.relative(exeDir, HY_MODEL);
  if (!modelArg || /[^\x20-\x7e]/.test(modelArg) || path.isAbsolute(modelArg)) { hyCwd = HY_DIR; modelArg = HY_MODEL_FILE; }
  const args = ['-m', modelArg, '-c', '8192', '-np', '2', '--host', '127.0.0.1', '--port', String(HY_PORT), '--jinja', '--temp', '0.7', '--top-p', '0.6', '--top-k', '20', '--repeat-penalty', '1.05', '-t', String(threads)];
  let child;
  try { child = spawn(exe, args, { cwd: hyCwd, windowsHide: true, stdio: ['ignore', logFd, logFd] }); }
  catch (e) { hy.starting = false; hy.error = '启动不了：' + e.message; log('hy start', e.message); hyPush(true); return; }
  finally { if (typeof logFd === 'number') { try { fs.closeSync(logFd); } catch {} } }
  hy.child = child; log('hy starting', threads, 'threads', /[^\x20-\x7e]/.test(HY_MODEL) ? 'non-ascii-path' : 'ascii-path');
  // R66：启动恢复窗口那一阵，混元读 1 GB 的模型、浏览器们也在启动，互相抢 CPU 和硬盘。恢复期间先让混元低一档，恢复完再调回普通
  if (typeof restoringSession !== 'undefined' && restoringSession && child.pid) { try { if (bgNative?.setPriority(child.pid, 0x4000 /* BELOW_NORMAL */)) { hy.lowered = child.pid; log('hy priority', 'below-normal while restoring'); } } catch {} }
  child.once('error', e => { log('hy error', e.message); });
  child.once('exit', code => {
    if (hy.child === child) hy.child = null;
    const was = hy.running; hy.running = false; hy.starting = false;
    if (!quitting && !hy.removing) {
      const u = (Number(code) >>> 0);
      if (u === 0xC0000135 || u === 0xC0000142 || u === 0xC000007B) { hy.needRuntime = true; hy.error = '这台电脑缺少微软 VC++ 运行库，腾讯混元启动不了。点“腾讯混元”可以一键安装'; }   // 缺 DLL / DLL 初始化失败 / 位数不对
      else if (u === 0xC000001D) hy.error = '这台电脑的 CPU 太老，跑不了腾讯混元（可以继续用在线翻译）';
      else hy.error = was ? '模型服务退出了（' + code + '），重启指挥舱会再启动' : '模型服务没启动起来（' + code + '），原因在 LocalHY\\server.log 里';
      log('hy exit', code);
    }
    hyPush(true);
  });
  for (let i = 0; i < 90 && hy.child === child && !quitting; i++) {   // 加载模型要几秒到几十秒
    await sleep(1500);
    try { const r = await fetch(`http://127.0.0.1:${HY_PORT}/health`, { signal: AbortSignal.timeout(1200) }); if (r.ok) { hy.running = true; hy.starting = false; log('hy ready'); hyPush(true); return; } } catch {}
  }
  hy.starting = false; hyPush(true);
}
function hyStop() { const c = hy.child; hy.child = null; hy.running = false; if (c) { try { c.kill(); } catch {} } }
function hyRestorePriority() {
  const pid = hy.lowered; if (!pid) return; hy.lowered = 0;
  if (hy.child && hy.child.pid === pid) { try { bgNative?.setPriority(pid, 0x20 /* NORMAL */); log('hy priority', 'normal'); } catch {} }
}
async function hyRemove() {
  if (hy.busy) return hyState();
  hy.removing = true; hyStop(); await sleep(800);
  try { if (path.dirname(HY_DIR) === ROOT && path.basename(HY_DIR) === 'LocalHY') fs.rmSync(HY_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
  catch (e) { log('hy remove', e.message); toast('没删干净（文件还被占用）：退出指挥舱后手动删掉 LocalHY 文件夹。', 'warn'); }
  hy.removing = false; hy.installed = !!hyExe() && hyModelOk(); hy.error = ''; hyPush(true);
  if (!hy.installed) toast('腾讯混元翻译模型已删除。', 'ok');
  return hyState();
}
function startHiddenFile(f) {
  if (!IS_WIN || !exists(f)) return false;
  const p = spawn('wscript.exe', [f], { cwd: path.dirname(f), detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', () => {}); p.unref(); return true;
}
function startHidden(rel) {
  const f = path.join(ROOT, rel);
  if (!IS_WIN || !exists(f)) return false;
  const p = spawn('wscript.exe', [f], { cwd: path.dirname(f), detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', () => {}); p.unref(); return true;
}
async function loadAdsList() {
  adsList = [];
  if (!engines.ads) return;
  try { adsList = (await ads('/api/v1/user/list', { query: { page: '1', page_size: '100' } }))?.list || []; } catch (e) { log('ads list', e.message); }
  syncAdsWorkspaces();
}
// 左侧只显示用户自己加进来的 ADS 环境；名称、编号、顺序跟 AdsPower 同步，AdsPower 里删掉的也去掉
function syncAdsWorkspaces() {
  if (!adsList.length) return;
  let changed = false;
  if (adsList.length < 100) {   // 拿到的是完整列表：AdsPower 里已删掉的环境，这里也去掉（开着的除外）
    const ids = new Set(adsList.map(r => String(r.user_id)));
    const keep = config.adsWorkspaces.filter(a => ids.has(a.userId) || tabs.some(t => t.key === 'ads:' + a.userId));
    if (keep.length !== config.adsWorkspaces.length) { config.adsWorkspaces = keep; changed = true; }
  }
  const order = new Map(adsList.map((r, i) => [String(r.user_id), i]));
  config.adsWorkspaces.sort((a, b) => (order.get(a.userId) ?? -1) - (order.get(b.userId) ?? -1));
  for (const w of config.adsWorkspaces) {
    const r = adsList.find(x => String(x.user_id) === w.userId);
    if (r && (String(r.name || '') !== w.name || String(r.serial_number ?? '') !== w.serial)) { w.name = String(r.name || ''); w.serial = String(r.serial_number ?? ''); changed = true; }
  }
  if (changed) saveConfig();
}
// R40：Signal 桌面端不跟着启动。
// Signal 面板只在“面板自己刚启动”的那一刻，把设了自动启动的账号拉起来（Signal 桌面端 + 网页桥）。
// 面板是独立的后台程序，指挥舱退出后它还在；用“更新并检查.bat”更新后，它是带着“这次不自动启动”重新开的。
// 所以再开指挥舱时面板已经在了 → 指挥舱不用启动它 → 没有人去拉账号 → 要手动点启动。
// 现在：每次开指挥舱，问一次面板，把“设了自动启动、现在没在运行、也不在启动中”的账号启动起来。只在开指挥舱时做一次，
// 你中途手动关掉的账号不会被再拉起来。没设自动启动的账号不动。
// ------------------------------------------------------------ R42：指挥舱自己的浏览器顶栏
// 谷歌分身、AdsPower、比特浏览器的原生顶栏（标签栏 + 地址栏）藏起来，换成指挥舱顶栏里的：标签页、后退、前进、刷新、地址栏。
// 怎么藏：找到网页内容区（Chrome 给每个网页建的 Chrome_RenderWidgetHostHWND 子窗口）离窗口顶上多高，就是原生顶栏的高度 H；
// 窗口往上多挪 H，再用窗口区域把上面这 H 剪掉。出现提示条、书签栏时 H 会变，每 0.4 秒量一次，变了就重新摆。
// 量不到（找不到内容区、网页全屏）就不藏：原生顶栏照常显示，自己的顶栏也照常能用。
// “显示原生顶栏”按钮：只对当前这个窗口，再点一下藏回去；不存，重启后都是藏着的。
// 标签页、地址、前进后退都是通过浏览器的调试连接（谷歌分身的私有管道、ADS / 比特的调试端口）读写的，不改网页。
const NAV_TYPES = new Set(['chrome', 'ads', 'bit']);
const navConn = t => (t && ((t.type === 'chrome' && t.pipe) || ((t.type === 'ads' || t.type === 'bit') && t.cdp))) || null;
function navWanted(t) { return !!t && !t.ordinary && NAV_TYPES.has(t.type) && config.ownBar !== false; }
// R45：量到的顶栏高度存进设置（按环境，另外每种浏览器存一个最近的值）：重开指挥舱后第一次点开就按它藏，不用等量
const savedTopH = t => { const m = config.navTopH || {}; return m[t.key] ?? m['type:' + t.type]; };
function rememberTopH(t, h) {
  const m = config.navTopH = (config.navTopH && typeof config.navTopH === 'object') ? config.navTopH : {};
  let changed = false;
  for (const k of [t.key, 'type:' + t.type]) if (k && Math.abs((m[k] || 0) - h) > 1) { m[k] = h; changed = true; }
  const keys = Object.keys(m); if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete m[k];
  if (changed) saveNav();   // 空闲时写盘，不卡界面
}
function measureTopH(t) {
  if (!W || !W.FindWindowExW || !W.IsWindow(t.hwnd)) return 0;
  const wr = {}; if (!W.GetWindowRect(t.hwnd, wr)) return 0;
  let best = null, h = 0;
  for (let i = 0; i < 32; i++) {
    h = Number(W.FindWindowExW(t.hwnd, h, 'Chrome_RenderWidgetHostHWND', null)); if (!h) break;
    if (!(win32.style(h) & WS_VISIBLE)) continue;   // R45：看它自己的“可见”标志（浏览器窗口还藏着、还没显示时也量得出来）
    const r = {}; if (!W.GetWindowRect(h, r)) continue;
    const area = (r.right - r.left) * (r.bottom - r.top);
    if (area > 0 && (!best || area > best.area)) best = { top: r.top - wr.top, area };
  }
  if (!best) return 0;
  const k = (W.GetDpiForWindow(t.hwnd) || 96) / 96;
  return best.top >= 20 * k && best.top <= 260 * k ? best.top : 0;
}
function topInset(t) {
  if (!navWanted(t) || t.nativeBar || t.mode === 'dock' || !clipWanted(t)) return 0;
  return t.topH ?? savedTopH(t) ?? 0;
}
// R43：AdsPower（SunBrowser）里找不到上面那个内容区子窗口（新版 Chromium 不一定建它），R42 就没藏。
// 改成两种办法：先找子窗口；找不到就问当前网页“可见区域多高”（调试连接，见 navRead），
// 用浏览器窗口的客户区高度减去网页可见高度，就是顶栏 + 提示条的高度（网页可见区域一直贴到窗口底）。
const clientH = h => { const cr = {}; return W && W.GetClientRect && W.GetClientRect(h, cr) ? cr.bottom : 0; };
// R48：切到 ADS 窗口时网页顶上先被截掉一截、过一下才跳成完整的：
// 切过去时窗口会改一次大小（嵌回来、再按藏顶栏的位置摆），网页的可见高度要过一会儿才跟上。
// 以前正好在这中间量，拿“新窗口高度 − 旧网页高度”算，顶栏算高了一大截，网页顶上就被多剪掉；下一秒量对了才跳回来。
// 现在：窗口改过大小后 0.6 秒内问到的网页高度不用；已经有值时，新值要连着量到两次一样才换。
const VP_SETTLE_MS = 600;
function topFromViewport(t) {
  const v = t.vpInfo; if (!v || Date.now() - v.at > 5000 || !W || !W.GetClientRect) return 0;
  if (t.placedAt && (v.asked ?? v.at) < t.placedAt + VP_SETTLE_MS) return 0;
  const wr = {}, cr = {}, p = { x: 0, y: 0 };
  if (!W.GetWindowRect(t.hwnd, wr) || !W.GetClientRect(t.hwnd, cr) || !W.ClientToScreen(t.hwnd, p)) return 0;
  if (Math.abs(cr.bottom - v.ch) > 1) return 0;   // 量完以后窗口改过大小（比如刚藏好顶栏）：等下一次量，不拿旧数算
  const k = (W.GetDpiForWindow(t.hwnd) || 96) / 96, top = (p.y - wr.top) + cr.bottom - Math.round(v.ih * v.dpr);
  return !v.fs && top >= 20 * k && top <= 260 * k ? top : 0;
}
function childClasses(h) {
  const out = []; let c = 0;
  try { for (let i = 0; i < 16; i++) { c = Number(W.FindWindowExW(h, c, null, null)); if (!c) break; out.push(win32.cls(c) + (W.IsWindowVisible(c) ? '' : '(hidden)')); } } catch {}
  return out.join(',');
}
function refreshTopH(t) {
  if (!navWanted(t) || t.nativeBar || !W) return false;
  const now = Date.now(); if (now - (t.topHAt || 0) < 400) return false; t.topHAt = now;
  let h = measureTopH(t), via = 'window';
  if (!h) { h = topFromViewport(t); via = 'page'; }
  if (!h) {
    if (!t.topH && !t.topHLogged && (t.topHTries = (t.topHTries || 0) + 1) > 25) { t.topHLogged = true; log('own bar: content area not found', t.type, win32.cls(t.hwnd), 'children', childClasses(t.hwnd), 'page', t.vpInfo ? JSON.stringify(t.vpInfo) : '-'); }
    return false;
  }
  if (via !== t.topVia) { t.topVia = via; log('own bar measure', t.type, via); }
  if (t.topH != null && Math.abs(h - t.topH) <= 1) { t.topCand = null; return false; }
  if (via === 'page' && t.topH != null) {   // R48：问网页量出来的新高度：连着两次（不同的两次读数）一样才换，一次偶然的不跟
    const c = t.topCand, at = t.vpInfo.at;
    if (!c || Math.abs(c.h - h) > 1) { t.topCand = { h, at }; return false; }
    if (c.at === at) return false;
    t.topCand = null;
  }
  log('own bar top', t.type, t.topH ?? '-', '->', h); t.topH = h; rememberTopH(t, h); t.clipKey = ''; return true;
}
// R48：Messenger / Facebook / Instagram / Snapchat 的输入框（Lexical）只认“真打字”，翻译插件回填译文时要借浏览器的调试接口打一次字。
// 借的那一下浏览器顶上会弹一条“Beyond 翻译补丁已开始调试此浏览器”，网页被往下推五六十像素，一秒后收回去——回车翻译后界面跳一下就是它。
// 带上这个启动参数就不弹这条（实测：不带时网页高度 793→737→793，带了一直是 793；也不会出“不受支持的命令行标记”提示）。
const SILENT_DEBUGGER = '--silent-debugger-extension-api';
// ---- R48：客户跟进在各个浏览器之间同步
// 每个谷歌分身 / ADS / 比特环境里的翻译补丁各存一份客户跟进（在那个浏览器自己的扩展存储里），以前互相看不到。
// 现在指挥舱当中转：每 15 秒通过已有的调试连接问一下各个浏览器里补丁的后台（不开端口、不碰网页，网站看不到），
// 谁新加 / 改 / 删了什么，合进指挥舱目录下的 crm-hub.json，再写回每个浏览器。按“上次同步时这个浏览器是什么样”做三方合并：
// 只把这个浏览器自己改了的部分合过去，不会拿旧数据盖掉别处的新改动；删掉的客户 / 记录在别处也删掉。
const CRM_DATA_KEY = 'gm:crm:wa-crm-data', crmHubPath = () => path.join(ROOT, 'crm-hub.json');
const CRM_FIELDS = ['name', 'phone', 'job', 'platformId', 'email', 'notes', 'timezone', 'city', 'siteLabel'];
const crmObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const crmEq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function crmNorm(v) {   // 和补丁里 bt-store.js 的 contact() 一样的规整，两边比较才对得上
  const src = crmObj(v) ? v : {}, out = { records: [] };
  for (const k of CRM_FIELDS) out[k] = String(src[k] ?? '');
  const seen = new Set();
  for (const r of Array.isArray(src.records) ? src.records : []) {
    if (!crmObj(r) || typeof r.content !== 'string' || !r.content.trim()) continue;
    const time = Number.isFinite(r.time) ? r.time : 0, id = String(r.id || `${time}:${r.content.length}:${r.content.slice(0, 24)}`);
    if (seen.has(id)) continue; seen.add(id);
    out.records.push({ id, time, content: r.content, ...(Number.isFinite(r.editedAt) ? { editedAt: r.editedAt } : {}) });
  }
  out.records.sort((a, b) => b.time - a.time); return out;
}
// Conflicts are ordinary follow-up records so older extensions and exports retain them.
function crmConflict(contact, kind, field, variants) {
  const content = JSON.stringify({ kind, field, variants });
  let hash = 0xcbf29ce484222325n;
  for (const ch of content) hash = BigInt.asUintN(64, (hash ^ BigInt(ch.codePointAt(0))) * 0x100000001b3n);
  const id = 'sync-conflict:' + hash.toString(16);
  if (!contact.records.some(r => r.id === id)) contact.records.unshift({ id, time: Date.now(), content });
}
function crmApply3(h, b, c) {
  const out = crmNorm(h), base = crmNorm(b), cur = crmNorm(c);
  for (const key of CRM_FIELDS) {
    if (cur[key] === base[key] || out[key] === cur[key]) continue;
    if (out[key] !== base[key]) crmConflict(out, 'field', key, [out[key], cur[key]]);
    else out[key] = cur[key];
  }
  const records = rows => new Map(rows.map(r => [r.id, r]));
  const live = records(out.records), before = records(base.records), after = records(cur.records);
  const conflicts = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(id), incoming = after.get(id), existing = live.get(id);
    if (crmEq(was, incoming) || crmEq(existing, incoming)) continue;
    if (crmEq(existing, was)) {
      if (incoming) live.set(id, incoming); else live.delete(id);
    } else {
      if (!existing && incoming) live.set(id, incoming);
      conflicts.push([id, [existing?.content ?? null, incoming?.content ?? null]]);
    }
  }
  out.records = [...live.values()];
  for (const [id, versions] of conflicts) crmConflict(out, 'record', id, versions);
  return crmNorm(out);
}
function crmUnion(h, c) { return crmApply3(h, {}, c); }
// 一个浏览器的改动并进中转：base = 上次同步完它应有的样子，cur = 现在读到的；first = 第一次同步（只合并，不删）
function crmMergeBrowser(hub, base, cur, first) {
  let changed = false;
  for (const k of new Set([...Object.keys(base), ...Object.keys(cur)])) {
    const b = base[k] ? crmNorm(base[k]) : null, c = cur[k] ? crmNorm(cur[k]) : null;
    if (!first && crmEq(b, c)) continue;
    const h = hub[k] ? crmNorm(hub[k]) : null; let next;
    if (first) next = c ? (h ? crmUnion(h, c) : c) : h;
    else if (!c) {
      next = !h || crmEq(h,b) ? null : crmNorm(h);
      if (next) crmConflict(next, 'delete', '', []);
    }                                  // 这个浏览器里删掉了这个客户
    else if (!b) next = h ? crmUnion(h, c) : c;                // 新加的
    else {
      next = h ? crmApply3(h, b, c) : crmNorm(c);
      if (!h) crmConflict(next, 'delete', '', []);
    }                    // 改过的
    if (crmEq(next, h)) continue;
    if (next) hub[k] = next; else delete hub[k];
    changed = true;
  }
  return changed;
}
const crmSync = { hub: null, busy: false, dirty: false, saveFailures: 0, nextSaveAt: 0, sig: new Map(), pushed: new Map(), loggedErr: new Set() };
function crmHub() {
  if (crmSync.hub) return crmSync.hub;
  let h = null;
  for (const f of [crmHubPath(), crmHubPath() + '.bak']) { try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); if (crmObj(v) && crmObj(v.contacts)) { h = v; break; } } catch {} }
  h ||= { v: 1, rev: 0, contacts: {}, bases: {} }; if (!crmObj(h.bases)) h.bases = {};
  return crmSync.hub = h;
}
const crmRetryDelays = [15000, 30000, 60000];
function flushCrm(force = false) {
  if (!crmSync.dirty) return true;
  if (!force && Date.now() < crmSync.nextSaveAt) return false;
  const h = crmHub(), file = crmHubPath(), tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(h));
    try { if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak'); } catch {}
    fs.renameSync(tmp, file);
    crmSync.dirty = false;
    if (crmSync.saveFailures) toast('客户跟进已补存到磁盘。', 'ok');
    crmSync.saveFailures = 0;
    crmSync.nextSaveAt = 0;
    return true;
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch {}
    const delay = crmRetryDelays[crmSync.saveFailures++];
    crmSync.nextSaveAt = delay === undefined ? Infinity : Date.now() + delay;
    log('crm sync save failed', error.code || 'WRITE_FAILED', crmSync.saveFailures);
    if (crmSync.saveFailures === 1) toast('客户跟进还未写入磁盘，将自动重试。', 'warn');
    if (crmSync.saveFailures === crmRetryDelays.length + 1) toast('客户跟进尚未保存。检查磁盘空间和目录权限后，在设置里点“立即备份”可重新保存。', 'warn');
    return false;
  }
}
const CRM_SIG_JS = `(async()=>{if(!globalThis.__btStore||!globalThis.BTStorage)return '';const r=await chrome.storage.local.get('${CRM_DATA_KEY}');const s=JSON.stringify(r['${CRM_DATA_KEY}']||{});let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return s.length+':'+h})()`;
const CRM_READ_JS = `(async()=>{const r=await chrome.storage.local.get('${CRM_DATA_KEY}');return r['${CRM_DATA_KEY}']||{}})()`;
// R66：问补丁后台（service worker）时，连上、问完、马上断开。以前连上就一直挂着：调试连接挂着的 service worker 不会休眠，
// 每个浏览器的补丁后台都一直醒着占内存（十几个浏览器就是十几份）。补丁检查（patch-health.js）一直是用完就断。
async function workerEval(conn, targetId, expression, timeout = 4000) {
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true }, 3000);
  try { return await conn.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout, sessionId); }
  finally { conn.send('Target.detachFromTarget', { sessionId }, 1500).catch(() => {}); }
}
async function crmWorker(conn) {
  const list = ((await conn.send('Target.getTargets', {}, 3000)).targetInfos || []).filter(x => x.type === 'service_worker' && /^chrome-extension:\/\/[a-p]{32}\/background\/worker\.js$/.test(x.url || ''));
  for (const x of list) {
    const r = await workerEval(conn, x.targetId, CRM_SIG_JS, 4000).catch(() => null);
    const sig = r?.result?.value; if (typeof sig === 'string' && sig) return { id: x.targetId, sig };
  }
  return null;   // 补丁后台这会儿没在跑（浏览器闲着时会自己停）：下一轮再说
}
const crmEval = async (conn, id, expression) => {
  const r = await workerEval(conn, id, expression, 8000);
  if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'evaluate failed');
  return r?.result?.value;
};
async function crmSyncTick() {
  if (crmSync.busy || quitting) return;
  if (config.crmSync === false) { flushCrm(); return; }
  crmSync.busy = true;
  try {
    // A window-only Chrome session has no bridge to poll. Avoid synchronously loading
    // the CRM database on first launch if the workbench only contains such sessions.
    const connected = tabs.filter(t => ['chrome', 'ads', 'bit'].includes(t.type) && t.key && navConn(t));
    if (!connected.length) return;
    const hub = crmHub(), seen = new Set(), live = [];
    for (const t of connected) {
      if (seen.has(t.key)) continue;
      const conn = navConn(t); if (!conn) continue; seen.add(t.key);
      try {
        const w = await crmWorker(conn); if (!w) continue;
        // 这个浏览器没改过、中转也没变：不用读
        if (crmSync.sig.get(t.key) === w.sig && crmSync.pushed.get(t.key) === hub.rev && hub.bases[t.key]) continue;
        const cur = await crmEval(conn, w.id, CRM_READ_JS);
        if (!crmObj(cur)) continue;
        const first = !hub.bases[t.key];
        if (crmMergeBrowser(hub.contacts, hub.bases[t.key] || {}, cur, first)) { hub.rev++; crmSync.dirty = true; }
        live.push({ t, conn, w, cur });
      } catch (e) { if (!crmSync.loggedErr.has(t.key)) { crmSync.loggedErr.add(t.key); log('crm sync read', t.type, e.message); } }
    }
    for (const { t, conn, w, cur } of live) {
      const base = {}, next = {};
      for (const k of new Set([...Object.keys(cur), ...Object.keys(hub.contacts)])) {
        const c = cur[k] ? crmNorm(cur[k]) : null, h = hub.contacts[k] || null;
        if (!crmEq(c, h)) { base[k] = c; next[k] = h; }
      }
      const nb = {}; for (const [k, v] of Object.entries(cur)) nb[k] = crmNorm(v);
      if (Object.keys(next).length) {
        try {
          const r = await crmEval(conn, w.id, `globalThis.__btStore.request(${JSON.stringify({ op: 'crm-sync', base, next })},'beyond-sync').then(r=>({skipped:r.skipped,n:Object.keys(r.value||{}).length}))`);
          const skipped = new Set(r?.skipped || []);
          for (const k of Object.keys(next)) if (!skipped.has(k)) { if (next[k]) nb[k] = next[k]; else delete nb[k]; }
          log('crm sync', t.type, 'wrote', Object.keys(next).length - skipped.size, skipped.size ? 'skipped ' + skipped.size : '');
        } catch (e) { log('crm sync write', t.type, e.message); continue; }
        crmSync.sig.delete(t.key);   // 写过了：下一轮重新读一次确认
      } else crmSync.sig.set(t.key, w.sig);
      hub.bases[t.key] = nb; crmSync.pushed.set(t.key, hub.rev); crmSync.dirty = true;
    }
  } catch (e) { log('crm sync', e.message); }
  finally { crmSync.busy = false; flushCrm(); }
}
// ---- 标签页、地址
const navSessions = new WeakMap();   // 调试连接 → (网页 id → 会话)
function navSession(conn, targetId) {
  let m = navSessions.get(conn); if (!m) navSessions.set(conn, m = new Map());
  if (!m.has(targetId)) { const p = conn.send('Target.attachToTarget', { targetId, flatten: true }, 4000).then(r => r.sessionId); m.set(targetId, p); p.catch(() => { if (m.get(targetId) === p) m.delete(targetId); }); }
  return m.get(targetId);
}
async function navCall(conn, targetId, method, params = {}, timeout = 4000) {
  for (let i = 0; ; i++) {
    const session = navSession(conn, targetId), sid = await session;
    try { return await conn.send(method, params, timeout, sid); }
    catch (e) { if (i || !/session/i.test(String(e && e.message))) throw e;
      const sessions = navSessions.get(conn);
      if (sessions?.get(targetId) === session) sessions.delete(targetId); }
  }
}
const navPage = x => x && x.type === 'page' && !/^devtools:/i.test(x.url || '');
const navTitle = x => String(x.title || '').trim() || (/^chrome:\/\/newtab|^chrome-search:|^about:blank/i.test(x.url || '') ? '新标签页' : String(x.url || ''));
function navUrl(text) {
  const s = String(text || '').trim(); if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^\s:/]+:\d+([/?#]|$)/i.test(s)) return /^(https?|file|ftp|chrome|chrome-extension|about|edge|view-source):/i.test(s) ? s : '';
  if (!/\s/.test(s) && /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(s)) return 'http://' + s;
  if (!/\s/.test(s) && /^[^\s/?#]+\.[a-z\u00a1-\uffff]{2,}(:\d+)?([/?#].*)?$/i.test(s)) return 'https://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}
// R44：标签上的网站小图标。通过这个浏览器自己去取（走这个环境自己的网络 / 代理，多半直接从它的缓存里拿），
// 不由指挥舱直接上网取。每个网站只取一次，转成 data: 图片交给界面；取不到就显示首字母，10 分钟后再试。
const navIcons = new Map();   // 网站（host）→ { d: data URL 或 ''，at }
const ICON_JS = "(()=>{const l=[...document.querySelectorAll('link[rel~=\"icon\"]')];const p=l.find(x=>/(^|\\s)icon(\\s|$)/i.test(x.rel))||l[0];return p&&p.href?p.href:location.origin+'/favicon.ico'})()";
function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  if (b.length > 3 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(b.toString('utf8', 0, Math.min(b.length, 400)))) return 'image/svg+xml';
  return '';
}
const iconHost = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : ''; } catch { return ''; } };
async function navIcon(conn, x) {
  const host = iconHost(x.url); if (!host) return;
  const had = navIcons.get(host); if (had && (had.d || Date.now() - had.at < 600000)) return;
  navIcons.set(host, { d: '', at: Date.now() });
  let d = '';
  try {
    const r = await navCall(conn, x.targetId, 'Runtime.evaluate', { expression: ICON_JS, returnByValue: true }, 1500);
    const href = String(r?.result?.value || '');
    if (/^data:image\/(png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)[;,]/i.test(href) && href.length < 90000) d = href;
    else if (/^https?:/i.test(href)) {
      const res = await navCall(conn, x.targetId, 'Network.loadNetworkResource', { frameId: x.targetId, url: href, options: { disableCache: false, includeCredentials: false } }, 6000);
      const rs = res && res.resource;
      if (rs && rs.success && rs.stream) {
        const parts = []; let size = 0;
        try {
          for (let i = 0; i < 12; i++) {
            const c = await navCall(conn, x.targetId, 'IO.read', { handle: rs.stream, size: 32768 }, 3000);
            const b = Buffer.from(String(c.data || ''), c.base64Encoded ? 'base64' : 'utf8'); parts.push(b); size += b.length;
            if (c.eof || size > 65536) break;
          }
        } finally { navCall(conn, x.targetId, 'IO.close', { handle: rs.stream }, 2000).catch(() => {}); }
        const buf = Buffer.concat(parts), type = buf.length && buf.length <= 65536 ? sniffImage(buf) : '';
        if (type) d = 'data:' + type + ';base64,' + buf.toString('base64');
      }
    }
  } catch {}
  navIcons.set(host, { d, at: Date.now() });
  if (navIcons.size > 200) navIcons.delete(navIcons.keys().next().value);
}
let navSent = '', navTimer = null, iconJobs = 0;
function loadNavIcons(conn, pages) {
  for (const page of pages) {
    if (iconJobs >= 2) break;
    iconJobs++;
    navIcon(conn, page).finally(() => { iconJobs--; }).catch(() => {});
  }
}
// Polling and first-reveal measurement share a single read for each window.
function readOwnBar(t) {
  if (!t.navReading) t.navReading = navRead(t).finally(() => { t.navReading = null; });
  return t.navReading;
}
async function navRead(t) {
  const revision = t.navRevision;
  const conn = navConn(t); if (!conn) return { tabId: t.id, supported: false, nativeBar: !!t.nativeBar, hidden: topInset(t) > 0, tabs: [] };
  const pages = ((await conn.send('Target.getTargets', {}, 3000)).targetInfos || []).filter(navPage);
  if (revision !== t.navRevision) return null;
  // 顺序：已有的保持原位，新开的排在后面（浏览器不告诉我们它自己的标签顺序）
  const order = t.navOrder || [], known = new Set(order), ids = new Set(pages.map(x => x.targetId));
  t.navOrder = [...order.filter(id => ids.has(id)), ...pages.map(x => x.targetId).filter(id => !known.has(id))];
  const byId = new Map(pages.map(x => [x.targetId, x]));
  const windowTitle = W && W.IsWindow(t.hwnd) ? win32.title(t.hwnd) : '';
  const sig = t.navOrder.join(',') + '|' + windowTitle;
  let active = byId.has(t.navActive) ? t.navActive : null;
  const initialActive = t.navActive;
  if (sig !== t.navSig || !active || Date.now() - (t.navCheckAt || 0) > 3000) {
    t.navSig = sig; t.navCheckAt = Date.now();
    const title = windowTitle.replace(/ - (Google Chrome|SunBrowser|BitBrowser|比特浏览器|Chromium)$/, '');
    const matches = pages.filter(x => x.title === title);
    const preferred = (matches.length === 1 && matches[0].targetId) || active || (t.navOrder[0] ?? null);
    active = preferred;
    if (pages.length > 1) {
      const probe = id => navCall(conn, id, 'Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, 1500)
        .then(r => r?.result?.value === 'visible', () => false);
      const cached = navSessions.get(conn)?.has(preferred);
      const first = probe(preferred);
      // A visible preferred tab wins under both the unique-visible and ambiguous rules.
      // A hung preferred renderer must not delay polling the other candidates by a full CDP timeout.
      let timer, confirmed = false;
      if (cached) {
        try { confirmed = await Promise.race([first, new Promise(resolve => { timer = setTimeout(() => resolve(false), 75); })]); }
        finally { clearTimeout(timer); }
      }
      if (!confirmed && t.navRevision === revision) {
        const seen = await Promise.all(pages.map(x => x.targetId === preferred ? first : probe(x.targetId)));
        const visible = pages.filter((_, i) => seen[i]);
        if (visible.length === 1) active = visible[0].targetId;
      }
    }
  }
  // A user action can create or activate a target while visibility probes are pending.
  // Keep that newer selection; navTick discards this sample if the target was not listed.
  if (revision !== t.navRevision) return null;
  if (t.navActive !== initialActive) {
    if (byId.has(t.navActive)) active = t.navActive;
  } else t.navActive = active;
  // R43：当前网页的可见高度（量原生顶栏用，见 topFromViewport）
  // R48：问之前、问完各量一次窗口高度，两次一样才算数；记下“问的时刻”（topFromViewport 用它判断是不是窗口刚改过大小时量的）
  if (active) try {
    const ch0 = clientH(t.hwnd), asked = Date.now();
    const r = await navCall(conn, active, 'Runtime.evaluate', { expression: '[innerHeight, devicePixelRatio, document.fullscreenElement ? 1 : 0]', returnByValue: true }, 1500);
    const [ih, dpr, fs] = Array.isArray(r?.result?.value) ? r.result.value : [];
    const ch = clientH(t.hwnd);
    if (ih > 0 && dpr > 0 && ch > 0 && ch === ch0) t.vpInfo = { ih, dpr, fs: !!fs, ch, at: Date.now(), asked };
  } catch {}
  let canBack = false, canFwd = false;
  if (active) try {
    const h = await navCall(conn, active, 'Page.getNavigationHistory', {}, 2000);
    canBack = h.currentIndex > 0; canFwd = h.currentIndex < (h.entries || []).length - 1; t.navHistory = h;
  } catch { t.navHistory = null; }
  // 图标：每次最多取 2 个网站（不拖慢顶栏），先取当前标签的
  if (revision !== t.navRevision) return null;
  const want = pages.filter(x => { const h = iconHost(x.url), c = h && navIcons.get(h); return h && (!c || (!c.d && Date.now() - c.at >= 600000)); })
    .sort((x, y) => (y.targetId === active) - (x.targetId === active)).slice(0, 2);
  if (activeTab() === t) loadNavIcons(conn, want);
  const cur = byId.get(active);
  const rows = t.navOrder.map(id => byId.get(id)).map(x => ({ id:x.targetId, title:navTitle(x).slice(0,200),
    url:(x.url || '').length <= 16000 ? String(x.url || '') : '', icon:(navIcons.get(iconHost(x.url)) || {}).d || '' }));
  t.navPages = rows;
  const pins = config.pinnedTabs?.[t.key];
  const displayTabs = pins?.length ? PinnedTabs.compose(pins,rows,saveNav,t.boundPins ||= new Set()) : rows;
  return { tabId:t.id, supported:true, nativeBar:!!t.nativeBar, hidden:topInset(t)>0, active,
    url:cur ? cur.url : '', canBack, canFwd, tabs:displayTabs };
}
function navSend(v) {
  const key = v ? JSON.stringify(v) : '';
  if (key === navSent || !mainWin || mainWin.isDestroyed()) return;
  navSent = key; mainWin.webContents.send('navbar', v || null);
}
let themeAssertAt = 0;
async function navTick() {
  const t = activeTab();
  // R50：正在看的那个浏览器，每 2 秒把网页的深浅色再确认一次（翻译插件回填译文时借调试接口、用完断开，也会把模拟清掉）
  if (t && ['chrome', 'ads', 'bit'].includes(t.type) && !away() && Date.now() - themeAssertAt > 2000) {
    themeAssertAt = Date.now(); const c = typeof themeConn === 'function' ? themeConn(t) : null;
    // R53：以前每 2 秒对这个浏览器的每个网页都重设一次深浅色。浏览器每收到一次都要把整页样式重算一遍（即使值没变），
    // Facebook / Instagram 这种大页面每 2 秒顿一下。现在先问网页“现在是深色吗”（很便宜），只有不对时才重设。
    if (c && c.themeFollowing && c.pages) for (const sid of c.pages) assertScheme(c, sid);
  }
  if (!navWanted(t) || away() || appLock.locked) return navSend(null);
  if (t.navPolling) return;
  t.navPolling = true;
  const current = () => activeTab() === t && navWanted(t) && !away() && !appLock.locked;
  try {
    const view = await readOwnBar(t);
    if (current()) {
      if (!view || (view.supported && view.active !== t.navActive)) navSoon(0);
      else { t.navView = view; navSend(view); }
    }
  } catch (e) {
    if (!t.navErrLogged) { t.navErrLogged = true; log('own bar read', t.type, e.message); }
    if (current()) navSend({ tabId:t.id, supported:false, nativeBar:!!t.nativeBar, hidden:topInset(t)>0, tabs:[] });
  } finally { t.navPolling = false; }
}
// R45：第一次点开一个浏览器时，原生顶栏会闪一下：那时还不知道顶栏多高，先按 0 显示，量好再藏。
// 现在显示之前先量：能直接量（找内容区子窗口）就当场量；要问网页（AdsPower）就先等一下（最多 0.8 秒，期间显示“窗口载入中”），
// 量好再显示。以前量过的（存在设置里）直接按存的值显示，之后照常复核。
function topGate(t) {
  if (!navWanted(t) || t.nativeBar || t.mode === 'dock' || t.topH != null || !W || !clipWanted(t)) return false;
  const h = measureTopH(t);
  if (h) { log('own bar top', t.type, '- ->', h, 'before show'); t.topH = h; rememberTopH(t, h); t.clipKey = ''; return false; }
  if (savedTopH(t) != null) return false;                       // 有存的值：先按它显示
  t.topGateAt ??= Date.now();
  if (Date.now() - t.topGateAt > 800) return false;             // 等太久了：先显示，量好再藏
  if (!t.topPriming) {
    t.topPriming = true;
    Promise.race([readOwnBar(t).catch(() => null), sleep(700)]).then(() => {
      t.topPriming = false;
      const v = topFromViewport(t);
      if (v && t.topH == null) { log('own bar top', t.type, '- ->', v, 'before show (page)'); t.topH = v; rememberTopH(t, v); t.clipKey = ''; }
      if (activeTab() === t) layout();
    });
  }
  setTimeout(() => { if (activeTab() === t) layout(); }, 820);
  return true;
}
function navSoon(ms = 150) { clearTimeout(navTimer); navTimer = setTimeout(() => { navTimer = null; navTick(); }, ms); }
// 点完顶栏上的按钮：键盘焦点还给网页（并重新接输入法）
function navBack2Page(t) {
  const pointer = t.pagePointer, target = t.navActive, shellAt = t.shellIntentAt;
  setTimeout(() => {
    if (activeTab() === t && t.navActive === target && t.shellIntentAt === shellAt && t.pagePointer === pointer &&
        !overlay && !t.shellEditing && !t.addressEditing && mainWin && !mainWin.isDestroyed() && mainWin.isFocused()) {
      const focused = W?.foregroundFocus ? Number(W.foregroundFocus()) : 0;
      if (!focused || !focusInsideBrowser(t, focused)) activate(t);
    }
    navSoon();
  }, 60);
}
async function openPinnedTab(t,conn,id) {
  const pin = config.pinnedTabs[t.key]?.find(p=>p.id===id);
  if (!pin) throw Error('标签已取消固定。');
  t.openingPins ||= new Map();
  if (t.openingPins.has(id)) return t.openingPins.get(id);
  const epoch = selectionEpoch;
  const chosen = () => activeTab()===t && selectionEpoch===epoch && config.pinnedTabs[t.key]?.some(p=>p.id===id);
  const job = (async()=>{
    const pages = ((await conn.send('Target.getTargets',{},3000)).targetInfos || []).filter(navPage);
    if (!chosen()) return false;
    let target = pages.find(p=>p.targetId===pin.target)?.targetId;
    if (!target) {
      // The browser may have restored tabs between the last navbar tick and this click.
      const rows=pages.map(p=>({id:p.targetId,url:p.url,title:p.title}));
      target=PinnedTabs.compose(config.pinnedTabs[t.key],rows,saveNav,t.boundPins ||= new Set()).find(p=>p.pinId===id)?.id;
    }
    if (!target) {
      const opened=await conn.send('Target.createTarget',{url:pin.url,background:true},6000);
      target=opened?.targetId;
      if (!target) throw Error('浏览器未能打开固定页。');
      const stored=config.pinnedTabs[t.key]?.find(p=>p.id===id);
      if (stored) { stored.target=target; saveNav(); }
    }
    if (!chosen()) return false;
    await conn.send('Target.activateTarget',{targetId:target},4000);
    if (chosen()) { t.navActive=target; t.navCheckAt=Date.now(); navBack2Page(t); }
    return true;
  })().finally(()=>t.openingPins.delete(id));
  t.openingPins.set(id,job); return job;
}
function forgetNavTarget(t, conn, id) {
  t.navRevision = (t.navRevision || 0) + 1;
  t.navOrder = (t.navOrder || []).filter(v => v !== id);
  t.navPages = (t.navPages || []).filter(v => v.id !== id);
  navSessions.get(conn)?.delete(id);
  if (t.navActive === id) t.navActive = null;
  if (t.navView?.supported) {
    const currentGone = t.navView.active === id;
    const tabs = t.navView.tabs.flatMap(v => v.id !== id ? [v] : v.pinId ? [{...v, id:null}] : []);
    t.navView = {...t.navView, tabs, ...(currentGone ? {active:null,url:'',canBack:false,canFwd:false} : {})};
    if (activeTab() === t && navWanted(t) && !away() && !appLock.locked) navSend(t.navView);
  }
  navSoon(0);
  return false;
}
async function navAction(kind, arg) {
  const t = activeTab(); if (!navWanted(t)) return false;
  const scoped = arg && typeof arg === 'object';
  if (scoped && (arg.tabId !== t.id || (arg.epoch != null && arg.epoch !== hostLayoutEpoch))) return false;
  if (kind === 'addressFocus') {
    if (!scoped || !mainWin || mainWin.isDestroyed()) return false;
    if (arg.editing && (overlay || away())) return false;
    if (arg.editing && W && ![hostHwnd,t.hwnd].includes(Number(W.GetForegroundWindow()))) return false;
    t.addressEditing = !!arg.editing;
    if (t.addressEditing) {
      hostKeyAt = Date.now();
      clearTimeout(t.inputWakeTimer);
      clearTimeout(t.modeWakeTimer);
      mainWin.webContents.focus();
    }
    return true;
  }
  const conn = navConn(t); if (!conn && kind !== 'native' && kind !== 'movePin') return false;
  if (['pin','unpin','pinName','pinIcon','movePin','openPin'].includes(kind)) {
    if (!arg || arg.tabId !== t.id || !isWsKey(t.key)) throw Error('已切换浏览器，请在当前标签上重新操作。');
    if (kind === 'openPin') return openPinnedTab(t, conn, arg.pinId);
    let livePages = t.navPages || [];
    if (kind === 'pin') {
      const pages = (await conn.send('Target.getTargets', {}, 3000)).targetInfos || [];
      if (activeTab() !== t) throw Error('浏览器已切换。');
      livePages=pages.filter(navPage).map(x=>({id:x.targetId,url:x.url,title:navTitle(x).slice(0,200),icon:navIcons.get(iconHost(x.url))?.d || ''}));
    }
    const old = config.pinnedTabs[t.key];
    const next = PinnedTabs.edit(old || [],kind,arg,livePages);
    if (next.length) config.pinnedTabs[t.key]=next; else delete config.pinnedTabs[t.key];
    try { saveConfig(); } catch (e) { if (old) config.pinnedTabs[t.key]=old; else delete config.pinnedTabs[t.key]; throw e; }
    if (kind === 'unpin') t.boundPins?.delete(arg.pinId);
    if (kind === 'pin') (t.boundPins ||= new Set()).add(next.find(p=>p.target===arg.target).id);
    if (kind === 'movePin' && t.navView?.supported) {
      const tabs = PinnedTabs.compose(next, livePages, saveNav, t.boundPins ||= new Set());
      t.navView = {...t.navView, tabs};
      navSend(t.navView);
    }
    navSoon(); return {ok:true};
  }
  const target = t.navActive;
  if (scoped) {
    if (['back','fwd','go','reload'].includes(kind) && (!arg.target || arg.target !== target)) return false;
    arg = arg.value;
  }
  switch (kind) {
    case 'native':
      t.nativeBar = !t.nativeBar; t.clipKey = ''; t.topHAt = 0; log('own bar native', t.type, t.nativeBar ? 'shown' : 'hidden');
      layout(); push(); navSoon(300); return true;
    case 'go': {
      const url = navUrl(arg); if (!url || !target) return false;
      const result = await navCall(conn, target, 'Page.navigate', { url }, 8000);
      if (result?.errorText) return false;
      navBack2Page(t); return true;
    }
    case 'back': case 'fwd': {
      if (!target) return false;
      const h = await navCall(conn, target, 'Page.getNavigationHistory', {}, 3000), i = h.currentIndex + (kind === 'back' ? -1 : 1), e = (h.entries || [])[i];
      if (!e) return false;
      await navCall(conn, target, 'Page.navigateToHistoryEntry', { entryId: e.id }, 5000); navBack2Page(t); return true;
    }
    case 'reload': if (!target) return false; await navCall(conn, target, 'Page.reload', { ignoreCache: !!arg }, 5000); navBack2Page(t); return true;
    case 'tab':
      try { await conn.send('Target.activateTarget', { targetId: String(arg) }, 4000); }
      catch (e) { if (/No target with given id found/i.test(e.message)) return forgetNavTarget(t, conn, String(arg)); throw e; }
      t.navActive = String(arg); t.navCheckAt = Date.now(); navBack2Page(t); return true;
    case 'close': {
      const pages = ((await conn.send('Target.getTargets', {}, 3000)).targetInfos || []).filter(navPage);
      if (!pages.some(x => x.targetId === String(arg))) return forgetNavTarget(t, conn, String(arg));
      if (pages.length <= 1) { toast('这是最后一个标签页，关掉会关闭整个浏览器。要关浏览器请用左侧的关闭', 'warn'); return false; }
      try {
        const result = await conn.send('Target.closeTarget', { targetId: String(arg) }, 4000);
        if (result?.success === false) throw Error('浏览器未能关闭这个标签页。');
      }
      catch (e) { if (/No target with given id found/i.test(e.message)) return forgetNavTarget(t, conn, String(arg)); throw e; }
      forgetNavTarget(t, conn, String(arg)); return true;
    }
    case 'new': {
      const r = await conn.send('Target.createTarget', { url: 'chrome://newtab/' }, 6000);
      if (r && r.targetId) { t.navActive = r.targetId; t.navCheckAt = Date.now(); try { await conn.send('Target.activateTarget', { targetId: r.targetId }, 4000); } catch {} }
      navBack2Page(t); return true;
    }
  }
  return false;
}
// R41：把指挥舱这份 Signal 网页桥同步到旁边的 Beyond Translator（基于 Wavebox 的那个翻译器）。
// 两边用的是同一个 Signal 面板（同一个端口、同一份账号数据），但各带一份程序文件：谁启动面板，面板就装谁文件夹里的网页桥。
// 只更新指挥舱这边的话，从翻译器启动时又会装回旧的。现在每次开指挥舱核对一次：
//   - 翻译器那边的网页桥版本比指挥舱旧：换成指挥舱的 signalwebapp-main.zip；
//   - 翻译器那边的面板版本比指挥舱旧：把面板这一套文件（互相配套的）整套换成指挥舱的。
// 只升不降；换之前把原文件存到 翻译器\Signal-web\_同步前备份_时间\。账号数据不在这些文件夹里，不受影响。旁边没有翻译器就什么都不做。
const SIGNAL_PANEL_SET = ['device-policy.json', 'test-device-policy.ps1', 'SignalPanel.ps1', 'panel.html', 'start-hidden.vbs', 'update-and-check.ps1', '更新并检查.bat', '打开账户面板.bat', 'account-delete.mjs', 'storage-migrate.mjs',
  'bt-audio-panel.ps1', 'bt-workspaces.ps1', 'bt-channel-library.cjs', 'bt-signal.html', 'bt-signal.js', 'bt-signal.css', 'bt-logo.png', 'bt-tray.ico', 'install-voice-runtime.ps1', '安装语音运行库.bat'];
// 从 zip 里读一个小文本文件（不解压整个包）
function zipReadText(file, name) {
  const buf = fs.readFileSync(file); let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let i = 0; i < n && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nlen) === name) {
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(start, start + csize);
      return (method === 0 ? raw : require('zlib').inflateRawSync(raw)).toString('utf8');
    }
    p += 46 + nlen + xlen + clen;
  }
  throw new Error('not found in zip: ' + name);
}
const bridgeVersionOf = zip => { try { const m = /media\.(\d+)$/.exec(String(JSON.parse(zipReadText(zip, 'signalwebapp-main/package.json').replace(/^\uFEFF/, '')).version || '')); return m ? Number(m[1]) : 0; } catch { return 0; } };
const panelBuildOf = file => { try { const m = /panelBuild = 'signal-panel-media(\d+)'/.exec(fs.readFileSync(file, 'utf8')); return m ? Number(m[1]) : 0; } catch { return 0; } };
function syncTranslatorSignal(src = path.join(ROOT, 'Signal-web'), dst = path.join(ROOT, '..', 'Beyond Translator', 'Signal-web')) {
  try {
    if (!fs.existsSync(path.join(dst, 'SignalPanel.ps1')) || !fs.existsSync(path.join(src, 'SignalPanel.ps1')) || path.resolve(src) === path.resolve(dst)) return null;
    const mine = { bridge: bridgeVersionOf(path.join(src, 'signalwebapp-main.zip')), panel: panelBuildOf(path.join(src, 'SignalPanel.ps1')) };
    const theirs = { bridge: bridgeVersionOf(path.join(dst, 'signalwebapp-main.zip')), panel: panelBuildOf(path.join(dst, 'SignalPanel.ps1')) };
    const files = [];
    if (mine.panel && mine.panel > theirs.panel) files.push(...SIGNAL_PANEL_SET.filter(f => fs.existsSync(path.join(src, f))));
    if (mine.bridge && mine.bridge > theirs.bridge) files.push('signalwebapp-main.zip');
    if (!files.length) return { copied: 0, mine, theirs };
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14), backup = path.join(dst, '_同步前备份_' + stamp);
    fs.mkdirSync(backup, { recursive: true });
    for (const f of files) if (fs.existsSync(path.join(dst, f))) fs.copyFileSync(path.join(dst, f), path.join(backup, f));
    for (const f of files) { const tmp = path.join(dst, f + '.sync-tmp'); fs.copyFileSync(path.join(src, f), tmp); fs.renameSync(tmp, path.join(dst, f)); }
    log('translator signal sync', 'copied', files.length, 'bridge', theirs.bridge, '->', files.includes('signalwebapp-main.zip') ? mine.bridge : theirs.bridge, 'panel', theirs.panel, '->', files.length > 1 || !files.includes('signalwebapp-main.zip') ? mine.panel : theirs.panel, 'backup', backup);
    return { copied: files.length, files, mine, theirs, backup };
  } catch (e) { log('translator signal sync failed', e.message); return null; }
}
let signalAutoStartDone = false, translatorSyncDone = false;
function signalPanelCall(route, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = { Origin: 'http://127.0.0.1:7790', 'X-Signal-Panel': '1' };
    if (process.env.LOCALAPPDATA) {
      try {
        const token = fs.readFileSync(path.join(process.env.LOCALAPPDATA, 'SignalWebPanel', 'panel-token'), 'utf8').trim();
        if (token) headers.Authorization = 'Bearer ' + token;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const req = require('http').request({ host: '127.0.0.1', port: 7790, path: route, method, timeout: 20000,
      headers: { ...headers, ...(data ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length } : {}) } }, res => {
      const parts = []; res.on('data', c => parts.push(c)); res.on('end', () => { if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error('面板返回 ' + res.statusCode)); try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8').replace(/^\uFEFF/, ''))); } catch (e) { reject(new Error('面板回的内容读不懂')); } });
    });
    req.on('timeout', () => req.destroy(new Error('面板没回应'))); req.on('error', reject); if (data) req.write(data); req.end();
  });
}
async function signalAutoStart(panelWasUp, call = signalPanelCall) {
  if (signalAutoStartDone) return; signalAutoStartDone = true;
  // 面板是指挥舱这次刚启动的：它自己会拉；等它起来后再核对一遍，漏掉的补上
  for (let i = 0; i < 40 && !(await portOpen(7790)); i++) await sleep(1500);
  if (!panelWasUp) await sleep(6000);
  const st = await call('/api/state');
  if (!st || !Array.isArray(st.accounts)) { log('signal auto-start: not the expected panel'); return; }
  const pending = new Set((Array.isArray(st.pending) ? st.pending : []).map(String));
  const want = st.accounts.filter(a => a && a.name && (st.autoStartAccounts === true || a.autoStart === true) && a.running !== true && a.starting !== true && !pending.has(String(a.name)));
  for (const a of want) { try { await call('/api/start', 'POST', { name: String(a.name) }); } catch (e) { log('signal auto-start', String(a.name), 'failed', e.message); } }
  log('signal auto-start', 'started', want.length, 'of', st.accounts.length, 'auto', st.accounts.filter(a => st.autoStartAccounts === true || a.autoStart === true).length, 'panel was', panelWasUp ? 'running' : 'launched now');
}
async function refreshEngines() {
  const [chrome, adsOk, bitOk] = await Promise.all([findChrome(), findAds(), bit.find().catch(() => false)]);
  engines.chrome = chrome; engines.ads = adsOk; engines.bit = bitOk;
  await loadAdsList();
  await loadBitList();
  detectInstalled().catch(e => log('detect installed', e.message));   // 后台查，不拖慢启动
  engines.signal = await portOpen(7790);
  const panelWasUp = engines.signal;
  refreshSignalHealth().catch(() => {});
  if (!translatorSyncDone) { translatorSyncDone = true; const r = syncTranslatorSignal(); if (r && r.copied) toast('已把 Signal 网页桥同步到 Beyond Translator（media.' + r.mine.bridge + '）。翻译器下次启动时生效', 'ok'); }   // R41
  if (!engines.signal) startHidden('Signal-web\\start-hidden.vbs');
  signalAutoStart(panelWasUp).catch(e => log('signal auto-start failed', e.message));   // R40
  hyStart().catch(e => log('hy start', e.message));   // R38：下载过腾讯混元的话，后台拉起
  push();
}
const deleting = new Set();   // 正在后台删除的分身：列表里马上消失，删完（或失败）再处理
let profileListing = null;
function listProfiles() {
  const root = profilesRoot();
  if (!profileListing || profileListing.root !== root || Date.now() >= profileListing.until) {
    // R66：每次刷新界面都要列一遍分身文件夹（每个分身要查好几次磁盘，杀毒软件还会顺带扫），以前 1.5 秒就重列一次。
    // 新建 / 删除分身时会立刻重列；只有在外面手动拷进来的分身要等最多 30 秒才出现
    profileListing = { root, until: Date.now() + 30000, names: profileDirs.list(root) };
  }
  return profileListing.names.filter(n => !deleting.has(n));
}

// ------------------------------------------------------------ 受控窗口
let mainWin = null, hostHwnd = 0, hostRect = null, overlay = false;
// R24：锁屏（见 app-lock.js）。锁着时当作“界面整个盖住了浏览器”：所有浏览器窗口都藏起来，看不到也点不到。
// overlay = 弹窗盖着（界面报上来的）或者锁着；界面关弹窗时不会把锁着的浏览器放出来
let modalOverlay = false;
let appLock;
try {
  appLock = createAppLock({ fs, file: path.join(ROOT, 'lock.json'), log, onChange: on => {
  overlay = on || modalOverlay;
  if (on) { try { if (menuWin && !menuWin.isDestroyed()) menuWin.hide(); } catch {} }
  layout(); push();
  // 浏览器藏起来以后，按键要有地方去：交给指挥舱界面（只在指挥舱本来就在前台时）
  if (on) { try { if (mainWin && !mainWin.isDestroyed() && mainWin.isFocused()) mainWin.webContents.focus(); } catch {} }
  else refocusSoon();   // R36：解锁后把焦点还给网页
  } });
} catch (error) {
  dialog.showErrorBox('指挥舱锁屏设置无法读取', error.message);
  app.exit(1);
  return;
}
// R36：弹窗关掉 / 解锁以后，浏览器重新显示出来，但键盘焦点还留在指挥舱界面里：要先点一下网页才能打字。
// 现在和切完主题一样：指挥舱在前台、鼠标不在侧栏上，就把焦点还给正在用的那个窗口（并重新接输入法）。
function refocusSoon(ms = 150) {
  const from = Date.now();
  setTimeout(() => {
    const t = activeTab();
    if (hostKeyAt >= from) return;   // 这期间你已经在指挥舱界面里打字了
    if (t && !overlay && !themeSyncBusy && !quitting && mainWin && !mainWin.isDestroyed() && mainWin.isFocused() && (cursorInHost())) activate(t);
  }, ms);
}
overlay = appLock.locked;                            // 设了锁：一启动就是锁着的，恢复的浏览器都在后台藏着
let themeSyncBusy = false, themeCaption = null, themeCurtain = null;
let lastThemeTransition = null;
const themeActivationGuards = new Map();
const tabs = [];        // {id,type,name,key,hwnd,style,exstyle,pipe,child,userId}
const pending = [];     // {type,name,key,pid,port,userId,deadline,nextScan,pipe,child,patchError}
let activeId = null, seq = 0, selectionEpoch = 0;
let windowGroup = null, placementQueue = null;
let hostLayoutEpoch = 0, awaitingHostRect = false, awaitingHostRectAt = 0, pendingActivationId = null;

function wsState(key, open, starting) {
  const t = open.get(key);
  if (t) return { state: 'open', tabId: t.id, unread: t.unread || 0, patchHealth: t.frozen ? '' : (t.patchHealth || ''), frozen: !!t.frozen };   // R60：冻着的窗口补丁查不到是正常的，不挂标签
  if (starting.has(key)) return { state: 'starting', tabId: null };
  return { state: 'closed', tabId: null, restored: restoredKeys.has(key) };
}
function snapshot() {
  const open = new Map(), starting = new Set(pending.map(p => p.key));
  for (const t of tabs) if (!open.has(t.key)) open.set(t.key, t);
  const added = new Set(config.adsWorkspaces.map(a => a.userId));
  const bitAdded = new Set(config.bitWorkspaces.map(b => b.id));
  const ordinaryChrome = new Set(config.ordinaryChrome);
  return {
    engines: { chrome: !!engines.chrome, chromePath: engines.chrome, ads: engines.ads, adsBase: engines.adsBase, adsInstalled: engines.adsInstalled, bit: engines.bit, bitBase: bit.base, bitInstalled: engines.bitInstalled, signal: engines.signal, signalHealth, hy: hyState() },
    workspaces: [
      ...listProfiles().map(n => { const key = 'chrome:' + n.toLowerCase(); return { key, type: 'chrome', name: n, ordinary: ordinaryChrome.has(key), alias: config.aliases[key] || '', note: config.notes[key] || '', icon: config.icons[key] || null, group: config.groupOf[key] || null, ...wsState(key, open, starting) }; }),
      ...config.adsWorkspaces.map(a => { const key = 'ads:' + a.userId; return { key, type: 'ads', name: a.name || ('环境 ' + a.serial), alias: config.aliases[key] || '', serial: a.serial, userId: a.userId, note: config.notes[key] || '', icon: config.icons[key] || null, group: config.groupOf[key] || null, ...wsState(key, open, starting) }; }),
      ...config.bitWorkspaces.map(b => { const key = 'bit:' + b.id; return { key, type: 'bit', name: b.name || ('比特环境 ' + b.seq), alias: config.aliases[key] || '', seq: b.seq, bitId: b.id, remark: b.remark, note: config.notes[key] || '', icon: config.icons[key] || null, group: config.groupOf[key] || null, ...wsState(key, open, starting) }; }),
    ],
    mutedBrowsers: config.mutedBrowsers, autoLaunch: config.autoLaunch || {}, health: { level: healthMon.level(), n: healthMon.list().filter(x => x.kind !== 'mark' && x.level !== 'info' && Date.now() - x.last < 600000).length }, bgModes: config.bgModes || {}, bgSaver: config.bgSaver !== false, bgSaverReady: !!bgSaver, bgLevels: bgSaver ? Object.fromEntries(tabs.filter(t => t.key).map(t => [t.key, bgSaver.levelOf(t.windowPid)])) : {},
    groups: config.groups,
    sidebarOrder: config.sidebarOrder,
    external: tabs.filter(t => !isWsKey(t.key)).map(t => ({ id: t.id, type: t.type, name: t.name, unread: t.unread || 0 })),
    unreadTotal,
    adsAll: adsList.slice(0, 100).map(r => ({ id: String(r.user_id), name: String(r.name || ''), serial: String(r.serial_number ?? ''), group: String(r.group_name || ''), added: added.has(String(r.user_id)) })),
    bitAll: bitList.slice(0, 500).map(b => ({ ...b, added: bitAdded.has(b.id) })),
    profilesRoot: profilesRoot(),
    navMode: navWanted(activeTab()), activeId, layoutEpoch: hostLayoutEpoch, hasKey: !!config.adsKey, locked: appLock.locked, lock: appLock.info(), hasBitKey: !!config.bitKey, bitUrl: config.bitUrl || '', embedding: !!W, restoreOnStart: config.restoreOnStart !== false, adsServiceMode: config.adsServiceMode === true, roundWindow: config.roundWindow !== false, compatDisplay: config.compatDisplay === true, compatDisplayOn: typeof COMPAT_DISPLAY !== 'undefined' && COMPAT_DISPLAY, embedMode: config.embedMode, theme: config.theme,
  };
}
// 同一段操作里多处都会要求刷新界面（开一个窗口要推五六次）：合并成一次，在这段操作做完时立刻发出，界面只重画一遍
let pushQueued = false;
function sendState() { pushQueued = false; if (!themeSyncBusy && mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state', snapshot()); }
const push = () => { if (pushQueued) return; pushQueued = true; queueMicrotask(sendState); };
function sendSelection() {
  if (pushQueued || !mainWin || mainWin.isDestroyed() || themeSyncBusy || appLock.locked) { push(); return; }
  mainWin.webContents.send('selection', { activeId, layoutEpoch: hostLayoutEpoch, navMode: navWanted(activeTab()) });
}
const toast = (text, kind = 'info') => { log(text); if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('toast', { text, kind }); };

function physicalRect() {
  if (!hostRect || !mainWin) return null;
  const scale = screen.getDisplayMatching(mainWin.getBounds()).scaleFactor * mainWin.webContents.getZoomFactor();
  return { x: Math.round(hostRect.x * scale), y: Math.round(hostRect.y * scale), w: Math.round(hostRect.w * scale), h: Math.round(hostRect.h * scale) };
}
const activeTab = () => tabs.find(x => x.id === activeId);
// 显示区在屏幕上的位置（物理像素）：停靠模式用屏幕坐标，兼容模式用指挥舱窗口内坐标
function targetRect(t) {
  const r = physicalRect(); if (!r || t.mode !== 'dock') return r;
  const p = { x: r.x, y: r.y }; W.ClientToScreen(hostHwnd, p);
  return { x: p.x, y: p.y, w: r.w, h: r.h };
}
function showTab(t, on) {
  t.wantShown = on;
  if (t.mode === 'dock') W.ShowWindow(t.hwnd, on ? SW.SHOWNA : SW.HIDE);
  else win32.show(t.hwnd, on);
}
function placeTab(t, r, reveal = false) {
  if (reveal) { t.pendingReveal = true; t.pendingRevealAt = Date.now(); }
  if (!placementQueue) return;
  placementQueue.set({ hwnd: t.hwnd, pid: win32.pid(t.hwnd), tab: t, epoch: hostLayoutEpoch, reveal: !!t.pendingReveal }, r);
}
function initWindowGroup() {
  const hostPid = process.pid;
  windowGroup = createWindowGroup({
    valid: member => !quitting && W.IsWindow(hostHwnd) && win32.pid(hostHwnd) === hostPid &&
      !!activeTab() && activeTab().hwnd === member.hwnd && W.IsWindow(member.hwnd) &&
      win32.pid(member.hwnd) === member.pid && Number(W.GetParent(member.hwnd)) === Number(hostHwnd),
    apply: frame => {
      if (mainWin.isDestroyed() || mainWin.isMinimized() || mainWin.isMaximized()) return;
      W.SetWindowPos(hostHwnd, 0, frame.x, frame.y, frame.w, frame.h, SWP.NOZORDER | SWP.NOACTIVATE | SWP.ASYNC);
    },
    onError: e => log('window group apply error', e.message),
  });
  placementQueue = createPlacementQueue({
    valid: member => !quitting && tabs.includes(member.tab) && activeTab() === member.tab &&
      !awaitingHostRect && member.epoch === hostLayoutEpoch && !member.tab.parked && !member.tab.deferred && !overlay && !themeSyncBusy && !away() &&
      W.IsWindow(member.hwnd) && win32.pid(member.hwnd) === member.pid,
    apply: (member, frame) => {
      member.tab.placedAt = Date.now();
      const st = member.tab.switchStat; if (st && !member.reveal && member.tab.placedAt - st.at < 1500) st.moves++;
      // R59c：切窗口时，趁它还藏着就换成独立窗口，露出来时已经是独立窗口——切换时不再有“换一下”的那一闪
      // R66：浏览器卡死（5 秒以上没响应）时不换：换窗口类型要等它回应，它不回应指挥舱就跟着卡住。缓过来以后 imeLiftTick 会补上
      if (member.reveal && typeof liftWanted === 'function' && !member.tab.lifted && !member.tab.liftBusy && liftWanted(member.tab) && !hostGesture && !themeSyncBusy && !W.IsWindowVisible(member.hwnd) && !W.IsHungAppWindow(member.hwnd)) {
        try { if (liftNow(member.tab)) log('ime lift', 'lift', member.tab.type, 'reveal'); } catch (e) { member.tab.liftFailAt = Date.now(); log('ime lift', 'lift failed', e.message); }
      }
      if (member.tab.mode === 'dock') win32.placeDock(member.hwnd, frame);
      else if (member.tab.lifted) placeLiftedNow(member.tab, frame);   // R59：浮起来的按屏幕坐标摆
      else { const f = embedFrame(member.tab, frame); if (topInset(member.tab)) topClip(member.tab, f.w, f.h, topInset(member.tab)); win32.place(member.hwnd, f); }   // R42：先剪再挪，顶栏不会闪出来
      clearTimeout(member.tab.sizeCheckTimer);
      member.tab.sizeCheckTimer = setTimeout(() => {
        if (activeTab() === member.tab && member.epoch === hostLayoutEpoch && !awaitingHostRect && !overlay && !away() && W.IsWindow(member.hwnd)) checkSize(member.tab, frame);
      }, 200);
      if (member.reveal) {
        member.tab.pendingReveal = false;
        member.tab.revealedAt = Date.now();
        // 诊断：从点击到真正显示超过 0.4 秒的记一笔（commander.log 里搜 slow reveal）
        if (member.tab.selectAt && member.tab.revealedAt - member.tab.selectAt > 400) log('slow reveal', member.tab.type, member.tab.revealedAt - member.tab.selectAt, 'ms');
        // R54：每次切窗口都记一行“switch”：点到显示用了多久、显示后 1.5 秒内又挪 / 改了几次大小（看得见的跳动）、输入法唤醒结果。
        // 卡顿要靠这些数字才能定位，导出诊断包时一起带上。
        { const tab = member.tab, st = { at: tab.revealedAt, ms: tab.selectAt ? tab.revealedAt - tab.selectAt : -1, moves: 0, pre: tab.prewarmAt && tab.revealedAt - tab.prewarmAt < 15000 }; tab.switchStat = st;
          setTimeout(() => { if (tab.switchStat === st) { log('switch', tab.type, 'reveal', st.ms, 'ms', 'moves', st.moves, 'wake', tab.inputWakeSkip || (tab.inputWakeOkAt >= st.at ? 'ok' : '-'), 'pre', st.pre ? 'yes' : 'no'); tab.switchStat = null; } }, 1500); }
        member.tab.selectAt = 0;
        if (member.tab.lifted) {   // R59h：新的独立窗口放到还没藏的旧窗口上面
          const old = tabs.find(o => o !== member.tab && o.lifted && W.IsWindowVisible(o.hwnd));
          if (old) W.SetWindowPos(member.hwnd, Number(W.GetWindow(old.hwnd, GW_HWNDPREV)) || 0, 0, 0, 0, 0, SWP.NOMOVE | SWP.NOSIZE | SWP.NOACTIVATE);
        }
        // R19：显示之前先把左边那圈边框剪掉（窗口区域），第一眼就是贴着侧栏的，不会先有缝再合上
        if ((member.tab.inL || member.tab.inR || member.tab.inB || topInset(member.tab)) && clipWanted(member.tab)) clip(member.tab, { left: 0, top: 0, right: frame.w + (member.tab.inL || 0) + (member.tab.inR || 0), bottom: frame.h + topInset(member.tab) + (member.tab.inB || 0) }, (W.GetDpiForWindow(member.hwnd) || 96) / 96, false);
        showTab(member.tab, true);
        nudgeVisibility(member.tab);
        if (pendingActivationId === member.tab.id) { pendingActivationId = null; if (hostKeyAt < (member.tab.pickedAt || 0)) activate(member.tab); }   // R36：点完左侧马上在搜索框里打字的，不抢焦点
      }
    },
    onError: e => log('window placement error', e.message),
  });
  const mode = next => { windowGroup.setMode(next); placementQueue.clear(); };
  mainWin.on('minimize', () => { log('host minimized'); mode('minimized'); });
  mainWin.on('maximize', () => mode('maximized'));
  mainWin.on('restore', () => mode(mainWin.isMaximized() ? 'maximized' : 'normal'));
  mainWin.on('unmaximize', () => mode('normal'));
}
// R19：切窗口时左侧栏和网页之间的那条缝。Chrome 的窗口左、右、下各带一圈系统边框（顶层窗口时透明、拖它改大小用，
// 150% 缩放下 12 像素）。嵌进指挥舱以后这圈不再透明：左边那圈夹在侧栏和网页中间，就是那条缝；
// 右边、下边那两圈在指挥舱外沿，照旧当拖动改大小的把手，不动它们。
// 现在摆放时把窗口往左多放出这一圈，网页区正好从显示区左边开始；这一圈再用窗口区域剪掉（clip），不盖侧栏、也点不到。
function measureLeftInset(t) {
  const l = win32.leftInset ? win32.leftInset(t.hwnd) : 0;
  if (l) win32.lastInL = l;                                  // R20：给还没显示过的浏览器嵌入时参考
  if (l !== (t.inL || 0)) { log('frame inset', t.type, t.inL || 0, '->', l, 'dpi', W.GetDpiForWindow ? W.GetDpiForWindow(t.hwnd) : 0); t.inL = l; t.clipKey = ''; }
  const eg = win32.edgeInsets ? win32.edgeInsets(t.hwnd) : { r: 0, b: 0 };
  if (eg.r !== (t.inR || 0) || eg.b !== (t.inB || 0)) { log('frame inset rb', t.type, (t.inR || 0) + '/' + (t.inB || 0), '->', eg.r + '/' + eg.b); t.inR = eg.r; t.inB = eg.b; t.clipKey = ''; }
  return l;
}
const withLeftInset = (r, l) => l ? { x: r.x - l, y: r.y, w: r.w + l, h: r.h } : r;
// R42：原生顶栏藏起来时，窗口再往上挪出顶栏那么高（挪出去的那截用窗口区域剪掉，露出的是指挥舱自己的顶栏）
const withTopInset = (r, h) => h ? { x: r.x, y: r.y - h, w: r.w, h: r.h + h } : r;
const withEdgeInsets = (r, t) => (t.inR || t.inB) ? { x: r.x, y: r.y, w: r.w + (t.inR || 0), h: r.h + (t.inB || 0) } : r;   // R51：右、下边框也挪到看不见的地方
const embedFrame = (t, r) => withTopInset(withEdgeInsets(withLeftInset(r, measureLeftInset(t)), t), topInset(t));
// R17：点开分身后网页不出来、要手动刷新一下的原因——
// 新版 Chrome 自己判断窗口有没有被别的窗口挡住：挡住了就暂停绘制，网页也以为自己在后台。它只在“前台窗口切换、
// 鼠标松开”这类系统事件之后才重新判断；窗口被指挥舱嵌进来、显示出来不算。浏览器停放在屏幕外（-32000）时被判成
// “挡住了”，显示出来以后一直停在这个状态，直到你在里面点一下鼠标（点刷新按钮正好会触发重判，所以看起来是“刷新才出来”）。
// 现在显示出来后由指挥舱自己发一个这类事件，Chrome 马上重判、开始绘制。
const EVENT_SYSTEM_CAPTUREEND = 0x0009, EVENT_OBJECT_STATECHANGE = 0x800A;
function nudgeVisibility(t) {
  if (!W || !t || !['chrome', 'ads', 'bit'].includes(t.type)) return;
  clearTimeout(t.nudgeTimer);
  let round = 0, checked = false;
  const fire = () => {
    t.nudgeTimer = 0;
    if (activeTab() !== t || !W.IsWindow(t.hwnd)) return;
    if (W.IsWindowVisible(t.hwnd)) {   // 显示是异步的：真显示出来了再发，不然 Chrome 重判时它还藏着
      if (W.NotifyWinEvent) {
        try { W.NotifyWinEvent(EVENT_SYSTEM_CAPTUREEND, hostHwnd, 0 /* OBJID_WINDOW */, 0 /* CHILDID_SELF */); W.NotifyWinEvent(EVENT_OBJECT_STATECHANGE, hostHwnd, 0, 0); }
        catch (e) { log('visibility nudge', e.message); }
      }
      // 第二次发完以后看一眼网页：没打开成功的替你刷新；还以为自己在后台的记一笔（诊断）
      if (round >= 1 && !checked) { checked = true; healPages(t.pipe || t.cdp, t.name, { visibleCheck: true }); }
    }
    if (++round < 3) t.nudgeTimer = setTimeout(fire, round === 1 ? 250 : 900);
  };
  t.nudgeTimer = setTimeout(fire, 60);
}
// R17：网页没打开成功（Chrome 的“无法访问此网站”页）就替你刷新，只动打开失败的标签。
// 例如 Signal 分身：指挥舱启动时同时拉起 Signal 网页桥，桥还没起来时 Chrome 已经在打开 127.0.0.1:7790，打不开就停在错误页。
// 本机地址等端口能连上了再刷（最多 3 次）；其它网址最多刷 2 次。
const isLocalUrl = u => { try { return /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(new URL(u).hostname); } catch { return false; } };
async function scanPages(conn) {
  const pages = ((await conn.send('Target.getTargets', {}, 4000)).targetInfos || []).filter(x => x.type === 'page' && /^https?:/i.test(x.url));
  const out = { total: pages.length, hidden: 0, failed: [] };
  for (const x of pages) {
    try {
      // R50：用常驻的会话问（见 navSession），不再连上又断开：断开会把网页的深浅色模拟清掉
      const r = await navCall(conn, x.targetId, 'Runtime.evaluate', { expression: '[location.href, document.visibilityState]', returnByValue: true }, 3000);
      const [href, vis] = Array.isArray(r?.result?.value) ? r.result.value : [];
      if (/^chrome-error:/i.test(href || '')) out.failed.push(x);
      if (vis === 'hidden') out.hidden++;
    } catch {}
  }
  return out;
}
const healState = new WeakMap();   // 调试连接 → 正在查 / 上次查的时间：同一个浏览器同时只查一轮，点开时 4 秒内只查一次
function healPages(conn, name, { watchMs = 0, visibleCheck = false } = {}) {
  if (!conn || typeof conn.send !== 'function') return Promise.resolve(0);
  const last = healState.get(conn);
  if (last === 'running' || (!watchMs && Date.now() - (last || 0) < 4000)) return Promise.resolve(0);
  healState.set(conn, 'running');
  const until = Date.now() + watchMs, tries = new Map(), cap = x => (isLocalUrl(x.url) ? 3 : 2);
  let reloaded = 0, first = true;
  return (async () => {
    for (;;) {
      let scan;
      try { scan = await scanPages(conn); } catch { break; }   // 调试连接断了（浏览器关了）
      if (first && visibleCheck && scan.total && scan.hidden === scan.total) log('page hidden after reveal', name, scan.total);
      first = false;
      let waiting = false;
      for (const x of scan.failed) {
        const n = tries.get(x.targetId) || 0, local = isLocalUrl(x.url);
        if (n >= cap(x)) continue;
        if (local) { let port = 80; try { const u = new URL(x.url); port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80); } catch {} if (!await portOpen(port)) { waiting = true; continue; } }
        tries.set(x.targetId, n + 1);
        try { await reloadTarget(conn, x.targetId); reloaded++; log('reload failed page', name, local ? new URL(x.url).host : 'web', n + 1); } catch {}
      }
      const more = waiting || scan.failed.some(x => (tries.get(x.targetId) || 0) < cap(x));
      if (!more || quitting || Date.now() >= until) break;
      await sleep(2500);                       // 等刚刷新的页面打开再看
    }
    return reloaded;
  })().finally(() => healState.set(conn, Date.now()));
}
// 把键盘焦点交给它。只在指挥舱（或它管的窗口）本来就在前台时做，不从别的程序手里抢焦点
// 只告诉嵌进来的浏览器“你是激活的”，不动焦点（你刚点中的输入框不受影响）。
// 子窗口收不到真正的激活消息，会以为自己在后台：英文也许还能打，中文输入法、粘贴、快捷键会失灵（“有时候打不进字”）。
function markActive(t) {
  if (!W || !t || !t.hwnd || t.mode === 'dock' || !W.IsWindow(t.hwnd)) return;
  // Let Chromium's mouse dispatch choose the editing client. Asynchronous
  // activation messages sent to its frame may arrive after this real click.
  scheduleInputWake(t, 'click');
}
// Keep Chromium's native editing client in control of composition and caret placement.
// The explicit compatibility command and unrecognized windows retain the legacy handshake.
const WM_ACTIVATE = 0x0006, WA_ACTIVE = 1;
let hostKeyAt = 0;   // R36：你最后一次在指挥舱自己的界面里按键的时间（见 ensureInputWake）
// R36 诊断：指挥舱和这个浏览器各自的输入语言（低 16 位，0804 = 中文，0409 = 英文）。只在变化时记一条，不改任何东西
function noteInputLang(t) {
  try {
    if (!W.GetKeyboardLayout) return;
    const tid = Number(W.GetWindowThreadProcessId(t.hwnd, [0])), hex = v => (Number(BigInt.asUintN(64, BigInt(v)) & 0xffffn)).toString(16).padStart(4, '0');
    const pair = hex(W.GetKeyboardLayout(0)) + '/' + (tid ? hex(W.GetKeyboardLayout(tid)) : '----');
    if (t.inputLang !== pair) { t.inputLang = pair; log('input lang', t.type, t.name, 'host/tab', pair); }
  } catch {}
}
function focusInsideBrowser(t, focus) {
  return !!focus && (focus === t.hwnd || !!W.IsChild?.(t.hwnd, focus));
}
function wakeInput(t, why, takeFocus = false) {
  const skip = r => { t && (t.inputWakeSkip = r); return false; };
  if (!W || !t || !t.hwnd || t.mode === 'dock' || !W.GetFocus || !W.SendMessageTimeoutW) return skip('unsupported');
  if (t.lifted || t.liftBusy) return skip('lifted');   // R59：独立窗口，输入法由 Windows 正常处理
  if (t.addressEditing || t.shellEditing) return skip('address');
  if (overlay || themeSyncBusy) return skip('busy-ui');
  if (!W.IsWindow(t.hwnd)) return skip('gone');
  if (Number(W.GetForegroundWindow()) !== hostHwnd) return skip('background');                                            // 指挥舱不在前台：不动
  if (!W.IsWindowVisible(t.hwnd)) return skip('hidden');                                                                  // 刚切过来还没显示出来：稍后再试
  if (Number(W.GetParent(t.hwnd)) !== Number(hostHwnd) || !(win32.style(t.hwnd) & WS_CHILD)) return skip('parked');     // 没嵌着（停放着）
  const now = Date.now();
  const readFocus = () => Number((W.foregroundFocus || W.GetFocus)());
  // The actual OS keyboard owner is authoritative. Merely receiving WM_ACTIVATE
  // says nothing about the editor, its composition or the candidate position.
  const acceptOwner = (current, target) => {
    if (target !== current) {
      if (!responsive(t.hwnd, 12)) return skip('not-responding');
      if (readFocus() !== current || Number(W.GetForegroundWindow()) !== hostHwnd) return skip('focus-changed');
      timedNative('browser input focus', () => W.SetFocus(target));
      if (readFocus() !== target || Number(W.GetForegroundWindow()) !== hostHwnd) return skip('focus-changed');
    }
    t.inputWakeSkip = 'native-focus';
    return true;
  };
  let originalFocus = readFocus();
  // R54b：fix9～fix15 起，只要焦点已经在浏览器里就直接算“接上了”（日志里全是 wake native-focus），不再给浏览器发激活。
  // 浏览器嵌成子窗口后，只有收到激活它才会把输入法接到自己的输入框上；不激活 = 系统显示“中”，网页里却打出英文字母。
  // （你点一下侧栏再点回输入框就好，正是因为鼠标点击让浏览器激活了。）现在：切过来 / 指挥舱回到前台后的第一次，一定走下面的激活；
  // 之后输入法切换之类的小事件，才用只放焦点的快捷方式。
  const activationDue = !!t.needActivation && why !== 'input-mode';
  const nativeOwner = win32.inputTarget?.(t, originalFocus);
  if (nativeOwner && why !== 'manual' && !activationDue) return acceptOwner(originalFocus, nativeOwner);
  if (!activationDue && now - (t.inputWakeOkAt || 0) < 200) return skip('recent');      // 刚接上过：不重复
  if (now - (t.inputWakeAt || 0) < 200) return skip('cooldown');      // R36：刚试过但没成：稍后再试（以前这里也算“刚做过”，就不再试了）
  if (!responsive(t.hwnd, why === 'input-mode' ? 12 : 40)) return skip('not-responding');                                                             // 正忙：稍后再试
  originalFocus = readFocus();
  if (!focusInsideBrowser(t, originalFocus)) {
    // 焦点不在它身上就不能发：它会把焦点抢过去，顺带把自己激活成前台窗口
    if (!takeFocus) return skip('no-focus');
    if (originalFocus && originalFocus !== hostHwnd && W.IsChild && win32.pid &&
        !(W.IsChild(hostHwnd, originalFocus) && win32.pid(originalFocus) === process.pid)) return skip('focus-changed');
    if (Number(W.GetForegroundWindow()) !== hostHwnd) return skip('background');
    timedNative('focus', () => W.SetFocus(t.hwnd));
    originalFocus = readFocus();
    if (!focusInsideBrowser(t, originalFocus)) return skip('no-focus');
  }
  const owner = win32.inputTarget?.(t, originalFocus);
  if (owner && why !== 'manual' && !activationDue) return acceptOwner(originalFocus, owner);
  if (owner && owner !== originalFocus && !acceptOwner(originalFocus, owner)) return false;
  originalFocus = owner || originalFocus;
  t.inputWakeSkip = '';
  t.inputWakeAt = now;
  let replied = false;
  try {
    timedNative('input wake', () => {
      const st = win32.style(t.hwnd);
      try {
        W.SetWindowLongPtrW(t.hwnd, GWL_STYLE, num(st & ~WS_CHILD));
        replied = Number(W.SendMessageTimeoutW(t.hwnd, WM_ACTIVATE, WA_ACTIVE, 0, SMTO_ABORTIFHUNG, why === 'input-mode' || why === 'manual' ? 45 : 300, null)) !== 0;
      } finally {
        W.SetWindowLongPtrW(t.hwnd, GWL_STYLE, num(win32.style(t.hwnd) | WS_CHILD));   // 无论如何都放回去
      }
    });
  } catch (e) { log('input wake failed', t.type, t.name, e.message); return false; }
  // 保险：前台、激活的都应该还是指挥舱。万一不是，还原并记日志
  const fg = Number(W.GetForegroundWindow()), act = W.GetActiveWindow ? Number(W.GetActiveWindow()) : hostHwnd;
  if (fg !== hostHwnd && fg !== t.hwnd) return skip('background');
  const returnedFromBrowser = fg === t.hwnd || (fg === hostHwnd && act === t.hwnd);
  if (returnedFromBrowser) {
    log('input wake side effect', t.type, t.name, why, fg !== hostHwnd ? 'foreground' : 'active');
    t.returnedFocusAt = Date.now();
    W.SetForegroundWindow(hostHwnd);
  }
  // Re-activating the commander can leave the keyboard on its frame, even
  // though the web editor still displays its caret. Restore the exact original
  // browser HWND only if our own synchronous activation displaced it.
  if (Number(W.GetForegroundWindow()) === hostHwnd && focusInsideBrowser(t, originalFocus)) {
    const after = Number((W.foregroundFocus || W.GetFocus)());
    const ownFrame = !after || after === hostHwnd ||
      (returnedFromBrowser && !focusInsideBrowser(t, after) && W.IsChild?.(hostHwnd, after) &&
       win32.pid && win32.pid(after) === process.pid);
    if (!t.addressEditing && W.IsWindow(originalFocus) && after !== originalFocus &&
        (after === t.hwnd || ownFrame)) {
      // R54e：激活之后键盘焦点有时停在指挥舱自己的窗口框上（不是任何输入框）。这时打字，输入法找不到输入框，
      // 就在窗口左上角弹出一个小的拼音框（da's'da 那种），看起来像换了个输入法。现在只要焦点停在指挥舱窗口框上，就放回浏览器。
      if (after !== t.hwnd && !(returnedFromBrowser && ownFrame && after !== hostHwnd && after)) log('ime focus back from frame', t.type, after === hostHwnd ? 'host' : after ? 'other' : 'none');
      W.SetFocus(originalFocus);
      if (Number((W.foregroundFocus || W.GetFocus)()) !== originalFocus) return skip('focus-not-restored');
    }
  }
  // The host renderer can receive its focus notification after WM_ACTIVATE returns.
  // Only recheck the editor from this gesture; never operate a different account or a newly claimed shell field.
  const intent = t.pagePointer;
  if (returnedFromBrowser && intent && intent.epoch === selectionEpoch && intent.target === t.navActive) {
    intent.focus = originalFocus;
    setTimeout(() => {
      if (t.pagePointer === intent && intent.epoch === selectionEpoch && activeTab() === t &&
          !t.shellEditing && !t.addressEditing && hostKeyAt < now && Number(W.GetForegroundWindow()) === hostHwnd) {
        returnPageFocus(t, intent);
      }
    }, 32);
  }
  if ((why === 'input-mode' || why === 'manual') && Number((W.foregroundFocus || W.GetFocus)()) !== originalFocus) return skip('focus-changed');
  // R55：日志显示每次激活后指挥舱自己会“晚一拍”把焦点拿回窗口框（激活消息处理完之后才轮到它）。上面那次放回之后，
  // 焦点又落到指挥舱窗口框上，这时打字就出现左上角的小拼音框。现在激活后 0.06 / 0.18 / 0.4 / 0.8 秒各复查一次：
  // 你没在指挥舱自己的输入框（搜索、改名等）里、也没点过指挥舱界面，焦点却停在指挥舱窗口框上，就放回浏览器。
  if (replied && activationDue && W.IsWindow(originalFocus) && focusInsideBrowser(t, originalFocus)) {
    const sel = () => (typeof selectionEpoch === 'undefined' ? 0 : selectionEpoch);
    const target = originalFocus, from = Date.now(), epoch = sel(), nav = t.navActive, keyAt = hostKeyAt;
    const steps = [60, 120, 220, 400];
    const check = i => {
      if (quitting || activeTab() !== t || sel() !== epoch || t.navActive !== nav || overlay || themeSyncBusy) return;
      if (t.addressEditing || t.shellEditing || (t.shellIntentAt || 0) > from || hostKeyAt !== keyAt || !W.IsWindow(target)) return;
      if (Number(W.GetForegroundWindow()) === hostHwnd) {
        const f = Number((W.foregroundFocus || W.GetFocus)());
        if (f === hostHwnd || f === 0) { W.SetFocus(target); log('ime focus back from frame', t.type, 'late', steps[i]); }
      }
      if (i + 1 < steps.length) setTimeout(() => check(i + 1), steps[i + 1] - steps[i]);
    };
    setTimeout(() => check(0), steps[0]);
  }
  if (!replied) { t.inputWakeSkip = 'no-reply'; log('input wake no reply', t.type, t.name, why); }
  else { t.inputWakeOkAt = Date.now(); if (activationDue) { t.needActivation = false; t.inputWakeSkip = 'activated'; } noteInputLang(t); }
  if (replied && !t.inputWakeLogged) { t.inputWakeLogged = true; log('input wake ok', t.type, t.name, why); }
  return replied;
}
// R35：快速切窗口回来还是只能打英文 —— 上面那一步在窗口“刚切过来”的一瞬间常常做不成（还没显示出来、浏览器正忙着画、
// 焦点被指挥舱自己的界面先拿走了），以前做不成就算了，也不记日志。现在做不成就隔一会儿再试（0.15 / 0.3 / 0.6 / 1 / 1.6 / 2.5 秒），
// 直到做成、或者你已经切到别的窗口。鼠标停在侧栏上（你正在用侧栏）时不抢焦点。最后还是没做成，记一条日志写明原因。
const INPUT_WAKE_RETRY = [150, 300, 600, 1000, 1600, 2500];
function ensureInputWake(t, why, takeFocus = false, tries = 0) {
  clearTimeout(t.inputWakeTimer);
  if (wakeInput(t, why, takeFocus)) return true;
  const reason = t.inputWakeSkip;
  if (reason === 'focus-changed' || reason === 'address' || reason === 'recent' || reason === 'unsupported' || reason === 'gone') return false;   // R36：'parked'（还没挂回指挥舱下面）也再试
  if (tries === 0) t.inputWakeFrom = Date.now();
  if (tries >= INPUT_WAKE_RETRY.length) { log('input wake gave up', t.type, t.name, why, reason); return false; }
  const target = t.navActive, pickedAt = t.pickedAt;
  t.inputWakeTimer = setTimeout(() => {
    if (activeTab() !== t || t.navActive !== target || t.pickedAt !== pickedAt || quitting) return;
    // R36：这期间你在指挥舱自己的界面里打过字（搜索、改名……）：焦点是你要放在那儿的，不再往回拿
    if (hostKeyAt >= (t.inputWakeFrom || 0)) { log('input wake stopped', t.type, t.name, why, 'typing in commander'); return; }
    ensureInputWake(t, why, takeFocus || !cursorInSide(), tries + 1);
  }, INPUT_WAKE_RETRY[tries]);
  return false;
}
function observeBrowserInputState(line) {
  const match = /^INPUTSTATE (\d+) (\d+) (\d+) (-1|0|1) ([01])(?: (frame|proxy|child) (inside|outside|none))?$/.exec(line);
  if (!match) return;
  const t = activeTab(), hwnd = Number(match[1]), focus = Number(match[2]);
  if (!t || t.mode !== 'child' || t.hwnd !== hwnd) return;
  const layout = Number(match[3]), native = Number(match[4]), initial = match[5] === '1';
  if (match[6] && (layout & 0x3ff) === 4) {
    const role = match[6] + '/' + match[7];
    if (role !== t.lastImeRole && Date.now() - (t.lastImeRoleAt || 0) >= 2000) {
      t.lastImeRole = role; t.lastImeRoleAt = Date.now();
      log('ime focus/caret', t.type, role);
    }
  }
  const old = t.inputModeSample;
  t.inputModeSample = { focus, layout, native };
  if (initial || !old || old.focus !== focus || (layout & 0x3ff) !== 4) {
    clearTimeout(t.modeWakeTimer); return;
  }
  if (native === 0) { clearTimeout(t.modeWakeTimer); return; }
  if (old.layout !== layout && t.inputLayoutNotice?.layout === layout && Date.now() - t.inputLayoutNotice.at < 800) return;
  if (old.layout !== layout || (old.native !== 1 && native === 1)) queueInputModeWake(t, focus);
}
function noteInputShortcut(t, result) {
  if (t.lastShortcutResult === result) return;
  t.lastShortcutResult = result;
  log('input shortcut',t.type,result);
}
// Language changes can occur while the same editor stays focused. A delayed
// attempt belongs to this exact tab and focus HWND. It must never acquire focus.
function queueInputModeWake(t, focus, shortcut = false, manual = false) {
  if (!t || !focus || !W?.GetFocus || !focusInsideBrowser(t, focus)) return;
  const timer = shortcut ? 'shortcutWakeTimer' : 'modeWakeTimer';
  if (manual) { clearTimeout(t.shortcutWakeTimer); t.shortcutWakeTimer = null; }
  if (!shortcut && t.shortcutWakeTimer) return;
  clearTimeout(t[timer]);
  if (shortcut) clearTimeout(t.modeWakeTimer);
  const epoch = selectionEpoch, target = t.navActive;
  const eligible = () => selectionEpoch === epoch && t.navActive === target && !quitting && !overlay && !themeSyncBusy && activeTab() === t &&
    t.mode === 'child' && !t.parked && !t.deferred && Number(W.GetForegroundWindow()) === hostHwnd &&
    Number((W.foregroundFocus || W.GetFocus)()) === focus && W.IsWindowVisible(t.hwnd) && Number(W.GetParent(t.hwnd)) === hostHwnd;
  const run = attempt => {
    t[timer] = null;
    if (!eligible() || t.addressEditing || t.shellEditing) {
      if (shortcut) noteInputShortcut(t, 'owner-changed');
      return;
    }
    if (shortcut) {
      const tid = Number(W.GetWindowThreadProcessId(focus,[0]));
      if (!tid || (Number(W.GetKeyboardLayout(tid)) & 0x3ff) !== 4) return;
    }
    const woke = wakeInput(t, manual ? 'manual' : 'input-mode', false);
    if (woke) { if (shortcut) noteInputShortcut(t, t.inputWakeSkip === 'native-focus' ? 'native-focus' : 'ack'); return; }
    if (attempt < 2 && ['recent','cooldown','not-responding','no-reply'].includes(t.inputWakeSkip))
      t[timer] = setTimeout(() => run(attempt + 1), 240);
    else if (shortcut) noteInputShortcut(t,t.inputWakeSkip || 'no-ack');
  };
  t[timer] = setTimeout(() => run(0), 0);
}
// A Ctrl+Space release can leave both HKL and the sampled IME flags unchanged.
function observeInputShortcut(line) {
  const match = /^INPUTCHORD (\d+) (\d+)$/.exec(line);
  if (!match) return;
  const t = activeTab(), focus = Number(match[2]);
  if (!t || t.hwnd !== Number(match[1]) || !focusInsideBrowser(t, focus) || t.addressEditing || t.shellEditing) return;
  const epoch = selectionEpoch, target = t.navActive;
  // Do not race Windows processing the shortcut or replay the original keys.
  clearTimeout(t.shortcutWakeTimer);
  t.shortcutWakeTimer = setTimeout(() => {
    t.shortcutWakeTimer = null;
    if (activeTab() !== t || selectionEpoch !== epoch || t.navActive !== target || t.addressEditing || t.shellEditing || overlay || themeSyncBusy || quitting ||
        t.mode !== 'child' || t.parked || t.deferred || Number(W.GetForegroundWindow()) !== hostHwnd ||
        !W.IsWindowVisible(t.hwnd) || Number(W.GetParent(t.hwnd)) !== hostHwnd) { noteInputShortcut(t, 'owner-changed'); return; }
    const nowFocused = Number((W.foregroundFocus || W.GetFocus)());
    if (nowFocused !== focus && !(focus === t.hwnd && focusInsideBrowser(t, nowFocused))) {
      noteInputShortcut(t, 'focus-changed'); return;
    }
    const tid = Number(W.GetWindowThreadProcessId(nowFocused,[0]));
    if (!tid || (Number(W.GetKeyboardLayout(tid)) & 0x3ff) !== 4) { noteInputShortcut(t, 'other-layout'); return; }
    queueInputModeWake(t, nowFocused, true);
  }, 65);
}
// 点进网页后等一小会儿（让网页先把焦点放到刚点的输入框上）再接输入法
function scheduleInputWake(t, why, ms = 120) {
  clearTimeout(t.inputWakeTimer);
  const from = Date.now(), target = t.navActive, pickedAt = t.pickedAt;
  t.inputWakeTimer = setTimeout(() => { if (activeTab() === t && t.navActive === target && t.pickedAt === pickedAt && hostKeyAt < from) ensureInputWake(t, why, true); }, ms);
}
function activate(t, tries = 0, from = Date.now()) {
  // R54b：每次切到这个窗口 / 指挥舱回到前台，都要真正“激活”一次浏览器（见 wakeInput），只把焦点放过去不够
  if (t && tries === 0) t.needActivation = true;
  if (t && tries === 0) { try { bgSaver?.wake(t); } catch {} if (t.frozen && typeof setFrozen === 'function') setFrozen(t, false); }   // R55：切回来立刻恢复全速；R60：冻着的马上解冻
  navSoon(80);
  if (!W || !t || t.addressEditing || t.shellEditing || overlay || themeSyncBusy) return;
  const fg = Number(W.GetForegroundWindow());
  if (fg !== hostHwnd && !tabs.some(x => x.hwnd === fg)) return;
  if (t.lifted) { if (fg !== t.hwnd && !t.liftBusy) W.SetForegroundWindow(t.hwnd); return; }   // R59：浮起来的直接让它当前台窗口
  if (t.mode !== 'dock') {
    const intent = t.pagePointer;
    if (intent?.focus && intent.epoch === selectionEpoch && intent.target === t.navActive && W.foregroundFocus &&
        Number(W.foregroundFocus()) === intent.focus && focusInsideBrowser(t, intent.focus) &&
        (win32.inputTarget?.(t, intent.focus) || intent.focus) === intent.focus) return;
    // R25：给焦点要等浏览器回应：它正忙就隔 0.15 秒再给（最多 2 秒），界面不跟着卡
    // R36：等它回应的这段时间里，你要是在指挥舱自己的界面里打了字（搜索框），就不再把焦点拿给浏览器
    const target = t.navActive, pickedAt = t.pickedAt;
    if (!responsive(t.hwnd, 40)) { if (tries < 12) setTimeout(() => { if (activeTab() === t && t.navActive === target && t.pickedAt === pickedAt && hostKeyAt < from) activate(t, tries + 1, from); }, 150); return; }
    const focusStart = Date.now();
    timedNative('focus', () => {
      const saved = t.editorFocus;
      if (saved && saved.target === t.navActive && saved.hwnd !== t.hwnd && W.IsWindow(saved.hwnd) &&
          W.IsWindowVisible(saved.hwnd) && W.IsChild(t.hwnd, saved.hwnd) && win32.pid(saved.hwnd) === saved.pid &&
          !focusInsideBrowser(t, Number((W.foregroundFocus || W.GetFocus)()))) W.SetFocus(win32.inputTarget?.(t, saved.hwnd) || saved.hwnd);
      else win32.focus(t.hwnd);
    });
    if (Date.now() - focusStart >= 100) {
      // A busy browser already held the UI thread. Let queued clicks/input run before the IME handshake.
      const epoch = selectionEpoch;
      clearTimeout(t.inputWakeTimer);
      t.inputWakeTimer = setTimeout(() => {
        if (activeTab() === t && selectionEpoch === epoch && t.navActive === target && hostKeyAt < from && !t.addressEditing && !t.shellEditing) ensureInputWake(t, 'focus');
      }, 16);
      return;
    }
    ensureInputWake(t, 'focus');   // R31：切过来、指挥舱回到前台、切完主题：把输入法接上（R35：一次没做成会再试）
    return;
  }
  if (fg === t.hwnd) return;
  if (fg === hostHwnd || tabs.some(x => x.hwnd === fg)) W.SetForegroundWindow(t.hwnd);
}
const away = () => !mainWin || mainWin.isDestroyed() || mainWin.isMinimized() || !mainWin.isVisible();
// 卡顿的主要原因：跨程序的子窗口会和指挥舱“共用一条输入队列”。开 10 个 ADS 窗口，就是 10 个浏览器 + 指挥舱排一条队，
// 任何一个忙一下大家都等；指挥舱挪动、改大小时 Windows 还要挨个通知所有子窗口。
// 所以只让正在显示的那一个挂在指挥舱下面，其它的停放成隐藏的独立窗口；切过去时再挂回来。
let parkProbeUntil = 0;
function parkTab(x) {
  // R59g：独立窗口不用停放（停放是因为子窗口和指挥舱共用输入队列，独立窗口没有这个问题）：藏起来就行
  if (x && x.lifted) { if (!x.hideAfterSwitch && W.IsWindowVisible(x.hwnd)) W.ShowWindow(x.hwnd, SW.HIDE); x.parkPending = false; return; }
  if (!x || x.deferred || x.mode !== 'child' || x.parked || !W.IsWindow(x.hwnd)) return;
  // R16：正忙的先不停放（停放要等对方处理完）。它已经藏起来了（调用前 showTab 是异步隐藏），停放由维护循环稍后补上。
  // 刚有一个没回应：这一小会儿别的后台窗口也先不问，免得开得多时每个都让主线程等一下
  const now = Date.now();
  let busy = now < (x.parkRetryAt || 0) || now < parkProbeUntil;
  if (!busy && !responsive(x.hwnd, 25)) {
    busy = true; x.parkRetryAt = Date.now() + 500; parkProbeUntil = Date.now() + 250;
    if (!x.parkLogged) { x.parkLogged = true; log('park waits: window busy', x.type); }
  }
  if (busy) { x.parkPending = true; return; }
  try { timedNative('park', () => win32.park(x.hwnd)); x.pagePointer = null; x.parked = true; x.parkPending = false; x.parkLogged = false; x.parkRetryAt = 0; x.settled = false; } catch (e) { x.parkRetryAt = Date.now() + 1000; log('park', e.message); }
}
// R14：不再因为“这个浏览器正在后台换主题”而拒绝放出来——点了就显示（后台换主题会先让路，见 yieldThemePrep）。
// 浏览器正忙时仍不去动它：维护循环会在它缓过来后自动再放一次，不用再点。
function unparkTab(x) {
  if (x && (x.deferred || x.parked) && W.IsWindow(x.hwnd) && !readyFor(x)) {
    if (!x.hungLogged) { x.hungLogged = true; log(W.IsHungAppWindow(x.hwnd) ? 'unpark waits: window not responding' : 'unpark waits: window busy', x.type); }
    return;
  }
  if (x) x.hungLogged = false;
  if (x?.deferred) {
    if (!W.IsWindow(x.hwnd) || W.IsHungAppWindow(x.hwnd)) return;
    if (x.mode === 'dock') win32.dock(x.hwnd, hostHwnd); else timedNative('embed', () => win32.embed(x.hwnd, hostHwnd, topInset(x)));
    x.deferred = false; x.clipKey = '';
  }
  if (!x || !x.parked || !W.IsWindow(x.hwnd) || W.IsHungAppWindow(x.hwnd)) return;
  try { timedNative('embed', () => win32.embed(x.hwnd, hostHwnd, topInset(x))); x.parked = false; x.clipKey = ''; } catch (e) { log('unpark', e.message); throw e; }
}
// R16：浏览器能不能马上回应。嵌入、停放用的 SetParent / ShowWindow 都要等对方处理完才返回：
// 对方正忙（刚启动、在加载大页面）一两秒，指挥舱主线程就跟着卡一两秒，点什么都没反应。
// 先发一个空消息问一下，几十毫秒内没回就先不碰它，稍后再试。
const SMTO_ABORTIFHUNG = 0x2;
function responsive(hwnd, ms = 40) {
  if (!W) return false;
  if (W.IsHungAppWindow(hwnd)) return false;
  if (!W.SendMessageTimeoutW) return true;
  try { return Number(W.SendMessageTimeoutW(hwnd, 0 /* WM_NULL */, 0, 0, SMTO_ABORTIFHUNG, ms, null)) !== 0; }
  catch { return true; }
}
// R25：改别的程序窗口的样式、窗口区域、父窗口、给它焦点，Windows 都要等那个窗口处理完消息才返回。
// 那个浏览器正忙或卡住，指挥舱主线程就跟着卡住：整个指挥舱点不动、计时器全部迟到。
// （R23 日志：切换主题时一个 ADS 浏览器 10 秒没回应，之后指挥舱 70 秒没有任何动静，25 秒的超时晚了 70 秒才报出来。）
// 所以这类调用先问一下它能不能马上回应，不能就先不做、稍后再试；做了超过 0.15 秒的记一笔（日志里搜 slow native）。
let lastNative = '', longestNativeMs = 0, stallTick = Date.now();
function timedNative(label, fn) {
  const t0 = Date.now();
  try { return fn(); }
  finally {
    const ms = Date.now() - t0;
    if (ms > longestNativeMs) { lastNative = label; longestNativeMs = ms; }
    if (ms >= 150) log('slow native', label, ms, 'ms');
  }
}
// 等它能回应（不占主线程：每 0.15 秒问一次，每次最多等 50 毫秒）；到时间还不行返回 false
async function untilResponsive(hwnd, ms) {
  const until = Date.now() + ms;
  for (;;) {
    if (!W || !W.IsWindow(hwnd)) return false;
    if (responsive(hwnd, 50)) return true;
    if (Date.now() >= until) return false;
    await sleep(150);
  }
}
// “不抢焦点”标记（WS_EX_NOACTIVATE）放开时窗口正忙：记下来，维护循环里每 0.4 秒再试，缓过来就放开
const noActivateLater = new Map();      // 窗口 → 进程号
function clearNoActivate(hwnd, pid) {
  if (!W || !W.IsWindow(hwnd) || win32.pid(hwnd) !== pid || !(win32.exstyle(hwnd) & WS_EX_NOACTIVATE)) {
    noActivateLater.delete(hwnd); return true;
  }
  if (!responsive(hwnd, 20)) { noActivateLater.set(hwnd, pid); return false; }
  noActivateLater.delete(hwnd);
  timedNative('clear noactivate', () => W.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, num(win32.exstyle(hwnd) & ~WS_EX_NOACTIVATE)));
  return true;
}
let noActivateRetryAt = 0;
// 兜底：正在看的浏览器不在切主题，却还带着“不可激活”标记 —— 点进去也拿不到焦点、打不进字。清掉并记日志（以后能查是哪里漏清的）。
let stuckCheckAt = 0;
function checkStuckNoActivate() {
  if (!W || themeSyncBusy || overlay || Date.now() < stuckCheckAt) return;
  stuckCheckAt = Date.now() + 500;
  const t = activeTab();
  if (!t || !t.hwnd || !['chrome', 'ads', 'bit'].includes(t.type) || !W.IsWindow(t.hwnd) || !W.IsWindowVisible(t.hwnd)) return;
  if (!(win32.exstyle(t.hwnd) & WS_EX_NOACTIVATE)) return;
  const pid = win32.pid(t.hwnd);
  themeActivationGuards.delete(t.hwnd);
  if (clearNoActivate(t.hwnd, pid)) log('stuck noactivate cleared', t.type, t.name);
}
function retryNoActivate() {
  if (!noActivateLater.size || Date.now() < noActivateRetryAt) return;
  noActivateRetryAt = Date.now() + 400;
  // Rotate failed probes to the back so one hung environment cannot starve the others.
  for (const [hwnd, pid] of [...noActivateLater].slice(0, 3)) {
    noActivateLater.delete(hwnd);
    clearNoActivate(hwnd, pid);
  }   // 一轮最多问 3 个
}
// 加“不抢焦点”标记。返回 null：窗口正忙，没加（它忙着也抢不了焦点）；否则返回要记下的原状态
function setNoActivate(hwnd) {
  if (noActivateLater.has(hwnd)) {
    const previousPid = noActivateLater.get(hwnd);
    noActivateLater.delete(hwnd);
    if (win32.pid(hwnd) === previousPid && (win32.exstyle(hwnd) & WS_EX_NOACTIVATE)) return { pid: previousPid, had: false };
  }   // 上次的还没放开：标记还在，原来是没有的
  if (!responsive(hwnd, 20)) return null;
  const ex = win32.exstyle(hwnd), had = !!(ex & WS_EX_NOACTIVATE);
  if (!had) timedNative('set noactivate', () => W.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, num(ex | WS_EX_NOACTIVATE)));
  return { pid: win32.pid(hwnd), had };
}
// 没回应的窗口：隔一会儿再问（0.25 秒，再不行 0.5 秒）。退避期内直接当它还忙，不再问——
// 改窗口大小时 layout 一秒几十次，每次都问一个忙着的窗口，主线程每次都要等满
const busyBackoff = x => { x.busyTries = Math.min((x.busyTries || 0) + 1, 2); x.busyUntil = Date.now() + 250 * x.busyTries; };
function readyFor(x, ms = 40) {
  if (Date.now() < (x.busyUntil || 0)) return false;
  if (responsive(x.hwnd, ms)) { x.busyTries = 0; x.busyUntil = 0; return true; }
  busyBackoff(x); return false;
}
let captionRefreshQueued = false;
function layout() {
  // The transition owns native visibility until its final reveal. Resize/state
  // IPC must not re-embed or park a window while its settings page is loading.
  if (!W || themeSyncBusy) return;
  if (!captionRefreshQueued) {
    captionRefreshQueued = true;
    setTimeout(() => { captionRefreshQueued = false; updateCaption(true); }, 0);
  }
  const t = activeTab();
  // 后台窗口已经藏好的不再重复发“隐藏”（拖动窗口时每个 move 事件都会走到这里，开得多时一次要给十几个浏览器发消息）
  for (const x of tabs) if (x !== t) {
    // R59h：切窗口时，上一个（独立窗口）先别藏：等新窗口真的画出来再藏（见 imeLiftTick），中间不露出底下的“窗口载入中”
    if (x.lifted && t && !overlay && !away() && W.IsWindowVisible(x.hwnd)) { if (!x.hideAfterSwitch) { x.hideAfterSwitch = true; x.hideAfterSwitchAt = Date.now(); } x.wantShown = false; }
    else if (x.wantShown !== false || W.IsWindowVisible(x.hwnd)) showTab(x, false);
    if (!x.parked && !x.deferred && x.mode === 'child') x.parkPending = true;
  }
  if (!t || overlay || away() || awaitingHostRect) { if (t) showTab(t, false); return; }
  // R59i（诊断包）：拖动指挥舱时每个 move 事件都会走到这里，以前看到浏览器藏着就当成“该显示”，马上又显示出来，
  // 盖住了加载动画（你看到的“只闪一下”），松手后也就不再换成独立窗口了。拖动期间这里不碰它，松手后统一摆好、显示
  if (typeof hostGesture !== 'undefined' && hostGesture && t.gestureHidden) return;
  const r = targetRect(t); if (!r) return;
  try { unparkTab(t); }
  catch (e) { showTab(t, false); if (activeId === t.id) activeId = null; log('embed failed', t.type, t.hwnd, e.message); toast(e.message, 'warn'); push(); return; }
  if (t.deferred || t.parked) return;
  if (topGate(t)) return;   // R45：先量好原生顶栏多高再显示
  const reveal = t.wantShown !== true || t.pendingReveal || !W.IsWindowVisible(t.hwnd) || pendingActivationId === t.id;
  placeTab(t, r, !!reveal);
}
// 有的程序有最小窗口尺寸：定位后只保留诊断，不弹出打断操作的提示
function checkSize(t, r) {
  const rc = {}; W.GetWindowRect(t.hwnd, rc);
  const tooBig = (rc.right - rc.left) > r.w + (t.inL || 0) + (t.inR || 0) + 4 || (rc.bottom - rc.top) > r.h + topInset(t) + (t.inB || 0) + 4;
  if (tooBig === !!t.tooBig) return;
  t.tooBig = tooBig; log('size', t.type, JSON.stringify(rc), JSON.stringify(r));
  // Keep diagnostics without interrupting the workspace with a size warning.
}
// Passive reconciliation only: input gestures belong to the window-group controller.
function keepDocked(t) {
  if (awaitingHostRect || t.pendingReveal) return;
  // 不再等松开鼠标：拖动只会改变窗口位置（选字不会），发现被拖离就立刻拉回，窗口拖不走
  const want = targetRect(t); if (!want) return;
  if (!W.IsWindowVisible(t.hwnd)) {
    // 程序自己把窗口藏起来了（比如在 AdsPower 里点了关闭 → 缩到托盘）：从指挥舱拿掉，不再硬拽出来
    if (t.type === 'adsui' || t.type === 'capture') { t.hiddenSince = t.hiddenSince || Date.now(); if (Date.now() - t.hiddenSince > 800) dropHidden(t); return; }
    placeTab(t, want, true); return;
  }
  t.hiddenSince = 0;
  if (W.IsIconic(t.hwnd) || W.IsZoomed(t.hwnd)) { W.ShowWindow(t.hwnd, SW.SHOWNOACTIVATE); placeTab(t, want); return; }
  const rc = {}; W.GetWindowRect(t.hwnd, rc);
  const w = rc.right - rc.left, h = rc.bottom - rc.top;
  const off = Math.abs(rc.left - want.x) > 2 || Math.abs(rc.top - want.y) > 2 || w < want.w - 2 || h < want.h - 2 || ((w > want.w + 2 || h > want.h + 2) && !t.tooBig);
  if (!off) { t.settled = true; return; }
  if (isFullscreen(t.hwnd, rc)) return;   // 网页全屏（F11、视频全屏）不拦
  // 位置对、只是大小差几个像素（程序按自己的 DPI 取整）：同一个目标 1.5 秒内只摆一次。
  // 不然每 50ms 改一次大小，AdsPower 来不及重画，显示区一大块黑的、内容被截掉。
  const posOk = Math.abs(rc.left - want.x) <= 2 && Math.abs(rc.top - want.y) <= 2;
  const key = `${want.x},${want.y},${want.w},${want.h}`;
  if (posOk && t.lastFix && t.lastFix.key === key && Date.now() - t.lastFix.at < 1500) return;
  if (posOk && t.lastFix && t.lastFix.key === key && !t.sizeLogged) { t.sizeLogged = true; log('size settle', t.type, JSON.stringify(rc), key); }
  t.lastFix = { key, at: Date.now() };
  placeTab(t, want);
}
// 让停靠窗口按现在的大小整块重画：先小 1 像素、再改回来（Electron 程序改大小后偶尔只画一部分，其余是黑的）
function repaint(t) {
  if (!W || !t || t.mode !== 'dock' || !W.IsWindow(t.hwnd)) return;
  const r = targetRect(t); if (!r) return;
  W.SetWindowPos(t.hwnd, 0, r.x, r.y, Math.max(50, r.w - 1), Math.max(50, r.h - 1), SWP.NOZORDER | SWP.NOACTIVATE | SWP.ASYNC);
  setTimeout(() => { if (W.IsWindow(t.hwnd) && activeTab() === t) { placeTab(t, r); t.lastFix = { key: `${r.x},${r.y},${r.w},${r.h}`, at: Date.now() }; } }, 80);
}
// 子窗口被拖离原位、被最大化/最小化：松开鼠标后马上放回显示区
function keepEmbedded(t) {
  if (t.lifted) return keepLifted(t);   // R59
  if (t.liftBusy || t.gestureHidden) return;
  if (awaitingHostRect || t.pendingReveal) return;
  if (['chrome', 'ads', 'bit'].includes(t.type) && !t.deferred && !t.parked &&
      (Number(W.GetParent(t.hwnd)) !== Number(hostHwnd) || !(win32.style(t.hwnd) & WS_CHILD)) && readyFor(t)) {
    try { win32.embed(t.hwnd, hostHwnd, topInset(t)); t.clipKey = ''; t.settled = false; log('embed repaired', t.type, t.hwnd); }
    catch (e) { showTab(t, false); if (activeId === t.id) activeId = null; log('embed repair failed', t.type, t.hwnd, e.message); toast(e.message, 'warn'); push(); return; }
  }
  // Align browser content through the shared placement queue.
  const r = physicalRect(); if (!r) return;
  if (!W.IsWindowVisible(t.hwnd)) {
    // 程序自己把窗口藏起来了（比如在 AdsPower 里点了关闭 → 缩到托盘）：还给它，不然这里一直是“窗口载入中”
    if (t.type === 'adsui' || t.type === 'capture') { t.hiddenSince = t.hiddenSince || Date.now(); if (Date.now() - t.hiddenSince > 800) dropHidden(t); return; }
    placeTab(t, r, true); return;
  }
  t.hiddenSince = 0;
  if (W.IsIconic(t.hwnd) || W.IsZoomed(t.hwnd)) {
    // 浏览器被最大化（双击了标签栏空白处）→ 最大化 / 还原整个指挥舱；被最小化 → 最小化指挥舱
    const zoomed = W.IsZoomed(t.hwnd), iconic = W.IsIconic(t.hwnd);
    W.ShowWindow(t.hwnd, SW.SHOWNOACTIVATE); placeTab(t, r);
    if (zoomed && clipWanted(t)) { mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize(); }
    else if (iconic && clipWanted(t) && t.nativeMinEpoch === selectionEpoch && Date.now() < t.nativeMinUntil) {
      t.nativeMinUntil = 0; log('host minimize from browser caption'); mainWin.minimize();
    }
    return;
  }
  const o = { x: 0, y: 0 }; W.ClientToScreen(hostHwnd, o);
  const rc = {}; W.GetWindowRect(t.hwnd, rc);
  const x = rc.left - o.x, y = rc.top - o.y, w = rc.right - rc.left, h = rc.bottom - rc.top;
  if (isFullscreen(t.hwnd, rc)) return;   // 网页全屏（F11、视频全屏）铺满显示器：不拉回
  if (refreshTopH(t)) { placeTab(t, r); return; }   // R42：网页内容区的位置变了（出现提示条、书签栏等）：重新摆
  const want = embedFrame(t, r);   // R19：窗口要往左多出左边框那一圈；R42：往上多出原生顶栏那么高
  if (Math.abs(x - want.x) > 2 || Math.abs(y - want.y) > 2 || w < want.w - 2 || h < want.h - 2) {
    placeTab(t, r);
    return;
  }
  // R19：左边框剪掉了没有（浏览器偶尔会自己把窗口区域重置掉）：没剪就当场补上，不等标签栏那一轮（0.25 秒）
  if ((t.inL || t.inR || t.inB || topInset(t)) && clipWanted(t)) clip(t, rc, (W.GetDpiForWindow(t.hwnd) || 96) / 96, false);
  t.settled = true;                                   // 在原位待过了：以后再跑出去才可能是被拖的
}
function isFullscreen(hwnd, rc) {
  const mi = { cbSize: 40, rcMonitor: { left: 0, top: 0, right: 0, bottom: 0 }, rcWork: { left: 0, top: 0, right: 0, bottom: 0 }, dwFlags: 0 };
  if (!W.GetMonitorInfoW(W.MonitorFromWindow(hwnd, 2 /* NEAREST */), mi)) return false;
  const m = mi.rcMonitor;
  return rc.left <= m.left && rc.top <= m.top && rc.right >= m.right && rc.bottom >= m.bottom;
}
function dropHidden(t) {
  if (activeId === t.id) windowGroup?.cancel();
  placementQueue?.remove(t.hwnd);
  const i = tabs.indexOf(t); if (i < 0) return;
  tabs.splice(i, 1);
  if (activeId === t.id) activeId = null;
  try {
    if (t.mode === 'dock') W.SetWindowLongPtrW(t.hwnd, GWLP_HWNDPARENT, 0); else W.SetParent(t.hwnd, 0);
    W.SetWindowLongPtrW(t.hwnd, GWL_STYLE, num(win32.savedStyle(t.style, t.hwnd)));
    W.SetWindowLongPtrW(t.hwnd, GWL_EXSTYLE, num(t.exstyle));
    W.SetWindowPos(t.hwnd, 0, 0, 0, 0, 0, SWP.NOZORDER | SWP.NOACTIVATE | SWP.FRAMECHANGED | SWP.NOMOVE | SWP.NOSIZE);
  } catch (e) { log('dropHidden', e.message); }
  layout(); push();
  toast(`「${t.name}」自己关到后台了，已从指挥舱拿掉。需要时再点一次。`);
}
function cursorInHost() {
  if (!hostRect || !mainWin) return false;
  const c = screen.getCursorScreenPoint(), b = mainWin.getContentBounds();
  const x = c.x - b.x, y = c.y - b.y;
  return x >= hostRect.x && y >= hostRect.y && x < hostRect.x + hostRect.w && y < hostRect.y + hostRect.h;
}
// 鼠标一进入浏览器（别的程序的窗口），指挥舱收不到“鼠标离开”，刚经过的按钮、把手的悬停提示会一直挂着。
// 进入时给界面发一个“鼠标挪到显示区中间”（那里没有任何提示），提示和悬停效果就消失了。
let mouseWasInBrowser = false;
function clearHoverWhenInBrowser() {
  if (!mainWin || mainWin.isDestroyed()) return;
  const t = activeTab();
  const inside = !!t && !overlay && !away() && cursorInHost();
  // 按着鼠标时不发：拖侧栏宽窄时鼠标也会进到浏览器这边，发了界面会以为鼠标跳到了显示区中间，侧栏一下子变得很宽
  const pressed = W && (W.GetAsyncKeyState(0x01) & 0x8000);
  if (inside && !mouseWasInBrowser && hostRect && !pressed) {
    mainWin.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(hostRect.x + hostRect.w / 2), y: Math.round(hostRect.y + hostRect.h / 2) });
  }
  mouseWasInBrowser = inside;
}
function cursorInSide() {
  if (!hostRect || !mainWin) return false;
  const c = screen.getCursorScreenPoint(), b = mainWin.getContentBounds();
  return c.x - b.x < hostRect.x && c.y >= b.y && c.y < b.y + b.height && c.x >= b.x;
}
// 指挥舱被激活时（任务栏点回来、Alt+Tab），鼠标在网页区域就把焦点交给网页
function refocus() {
  const t = activeTab();
  if (!W || !t || overlay || themeSyncBusy) return;
  if (cursorInHost()) activate(t);
}
function select(id, byUser = false, publish = push) {
  if (byUser) selectionEpoch++;
  const chosen = tabs.find(t => t.id === id);
  const nextId = chosen ? chosen.id : null;
  if (byUser && chosen && nextId === activeId) {
    // Keep an in-flight placement. Its reveal handler will deliver keyboard focus.
    if (awaitingHostRect || chosen.pendingReveal) { pendingActivationId = nextId; return; }
    if (chosen.wantShown === true && !chosen.deferred && !chosen.parked && W?.IsWindowVisible(chosen.hwnd)) {
      pendingActivationId = null;
      activate(chosen);
      return;
    }
  }
  windowGroup?.cancel(); placementQueue?.clear();
  if (nextId !== activeId) { if (chosen) { chosen.addressEditing = false; chosen.shellEditing = false; } hostLayoutEpoch++; awaitingHostRect = nextId !== null; awaitingHostRectAt = Date.now(); }
  activeId = nextId;
  pendingActivationId = byUser ? activeId : null;
  const target = activeTab();
  if (target && byUser) { target.selectAt = Date.now(); target.pickedAt = target.selectAt; target.busyUntil = 0; target.busyTries = 0; }
  // R14：点开的窗口如果正在后台换主题，让它先停下、马上显示（以前这里会弹全屏“正在同步主题…”，最长 25 秒）
  yieldThemePrep(target);
  layout(); publish();
  kickThemePrep(1200);                      // 刚切走的窗口藏起来了：稍后在后台把它的主题补上
  const cur = activeTab();
  if (cur && isWsKey(cur.key) && config.lastActive !== cur.key) { config.lastActive = cur.key; saveNav(); }   // 下次启动恢复后停在这个窗口（后台保存，点击不等磁盘）
  if (byUser && !awaitingHostRect && !activeTab()?.pendingReveal) { pendingActivationId = null; activate(activeTab()); }
  const t = activeTab(); if (t && t.mode === 'dock') setTimeout(() => { if (activeTab() === t && !awaitingHostRect && !t.pendingReveal) repaint(t); }, 300);
}
// 窗口原来在桌面上的位置：放回桌面时用；在屏幕外 / 太小就用默认位置
function homeRect(rc) {
  const w = rc.right - rc.left, h = rc.bottom - rc.top;
  return rc.left > -10000 && rc.top > -10000 && w >= 400 && h >= 300 ? { x: rc.left, y: rc.top, w, h } : { x: 120, y: 120, w: 1280, h: 800 };
}
function addTab(p, hwnd) {
  // 启动中的最后一次点击可以接管静默恢复，但过时请求不能抢走选择。
  if (p.launchIntent) { p.quiet = p.launchIntent.quiet; p.selectionEpoch = p.launchIntent.epoch; }
  if (tabs.some(t => t.hwnd === hwnd || (p.key && t.key === p.key))) { log('duplicate window ignored', p.type, p.key, hwnd); return; }
  // AdsPower 客户端自己的界面一律用停靠方式：它在托盘里藏着时，被收成跨进程子窗口后不会重新绘制，
  // 一直是“窗口载入中”（日志里只有停靠方式那次画出来了、自动点到了“新建环境”）。
  // 浏览器窗口（Chrome 分身 / ADS 环境）仍按设置用子窗口，不会浮起来、拖不走。
  const mode = ['chrome', 'ads', 'bit'].includes(p.type) ? 'child' : p.type === 'adsui' ? 'dock' : (config.embedMode === 'child' ? 'child' : 'dock');
  const rc = {}; W.GetWindowRect(hwnd, rc);
  const t = { id: ++seq, type: p.type, ordinary: p.ordinary === true, name: dispName(p.key, p.name), key: p.key, hwnd, windowPid: Number(p.pid || p.child?.pid) || Number(win32.pid(hwnd)) || 0, mode, home: homeRect(rc), style: win32.style(hwnd), exstyle: win32.exstyle(hwnd), pipe: p.pipe, child: p.child, cdp: p.cdp, userId: p.userId, bitId: p.bitId, port: p.port || 0, unread: 0 };
  const selectedLaunch = !p.quiet && (p.selectionEpoch === undefined || p.selectionEpoch === selectionEpoch);
  if (!selectedLaunch || themeSyncBusy) {
    // 后台恢复或落后于用户点击的启动，只登记并隐藏；用户选中之前不 SetParent、不显示、不激活。
    W.ShowWindowAsync(hwnd, SW.HIDE); t.deferred = true; t.wantShown = false;
  } else if (mode === 'dock') win32.dock(hwnd, hostHwnd); else win32.embed(hwnd, hostHwnd);
  t.launchRecord = p;
  tabs.push(t);
  if(themeSyncBusy || nativeThemePreparing.has(t.cdp || t.pipe))guardThemeActivation(t);
  rememberOpen(t.key);
  // 启动时恢复的窗口在后台打开，不抢画面：以前每恢复好一个就切过去，画面在几个 ADS 窗口之间来回跳。
  // 静默请求不会自动选择任何窗口。
  if (selectedLaunch) select(t.id, true);
  else push();
  log('tab', t.type, mode, hwnd, win32.title(hwnd), selectedLaunch ? '' : '(background)');
  // 刚还原的窗口稍后可能自己恢复成原来的大小、或被拖走：轮询（keepEmbedded / keepDocked）随时放回
  if (selectedLaunch || p.patchError) toast(`「${t.name}」${t.ordinary ? '窗口已打开' : '已就绪'}` + (p.patchError ? `，但翻译补丁没装上：${p.patchError}` : ''), p.patchError ? 'warn' : 'ok');
}
// byUser：用户手动关的才从“下次自动打开”里去掉；退出程序时关掉的保留，下次启动恢复。
// 关闭一个窗口：先把它藏起来、列表马上更新（界面不等），真正的关闭放到后台做。
// 只关一个窗口时不把浏览器从指挥舱里拆出来：拆的那几步要等浏览器回应，它正在关闭时回应很慢，整个界面会卡一下。
// 退出整个程序时才需要拆（指挥舱主窗口销毁时，里面的子窗口会被连带销毁，浏览器来不及保存）。
async function closeTab(t, byUser = true) {
  if (t && t.lifted) { if (W && W.IsHungAppWindow(t.hwnd)) log('ime lift', 'lower skipped: not responding', t.type); else lowerNow(t, 'close'); }   // R59：先换回子窗口，后面的解开 / 关闭照旧；R66：卡死的不等它（要关的正是卡死的窗口时最常见）
  if (activeId === t.id) windowGroup?.cancel();
  placementQueue?.remove(t.hwnd);
  try { t.cdp?.close?.(); } catch {}
  const i = tabs.indexOf(t); if (i < 0) return;
  tabs.splice(i, 1);
  if (byUser) forgetOpen(t.key);
  if (activeId === t.id) activeId = null;
  const alive = () => W && W.IsWindow(t.hwnd);
  const back = t.type === 'capture' || t.type === 'adsui' ? t.home : null;   // 外部窗口 / AdsPower 客户端：原样放回桌面
  if (alive() && !back) W.ShowWindowAsync(t.hwnd, 0);
  layout(); push();                                   // 界面立刻更新
  await sleep(0);                                     // 让界面先画出来，再做后面的事
  try {
    // R25：外部窗口 / AdsPower 客户端要原样还回去；退出时挂在指挥舱下面的浏览器要先解开（不然跟着指挥舱一起被销毁）。
    // 这几步都要等对方回应：先在后台等它能回应（最多 4 秒，不占主线程），再做。要关的浏览器正忙就不等它
    const mustDetach = !back && quitting && !t.parked;
    const ready = alive() && ((back || mustDetach) ? await untilResponsive(t.hwnd, 4000) : responsive(t.hwnd, 50));
    if (ready) unclip(t);                                // 还原成完整窗口（右上角剪掉的那块）
    if (alive()) {
      // 外部窗口 / AdsPower 客户端一定要还回桌面：4 秒还没缓过来也照做（和以前一样要等它），剪掉的那块一起还原
      if (back) timedNative('release window', () => { if (t.clipKey) { W.SetWindowRgn(t.hwnd, 0, true); t.clipKey = ''; } if (t.mode === 'dock') win32.undock(t.hwnd, t.style, t.exstyle, back); else win32.release(t.hwnd, t.style, t.exstyle, back); });
      else if (mustDetach && ready) { timedNative('detach window', () => { if (t.mode === 'dock') win32.undock(t.hwnd, t.style, t.exstyle, null); else win32.detach(t.hwnd, t.style, t.exstyle); }); }
      else if (mustDetach) log('detach skipped: window not responding', t.type);
    }
    if (t.ordinary) { if (alive() && t.windowPid === win32.pid(t.hwnd)) win32.close(t.hwnd); }
    else if (t.type === 'chrome') { try { await t.pipe.send('Browser.close', {}, 8000); } catch { if (alive()) win32.close(t.hwnd); } }
    else if (t.type === 'ads') { try { await ads('/api/v1/browser/stop', { query: { user_id: t.userId } }); } catch { if (alive()) win32.close(t.hwnd); } }
    else if (t.type === 'bit') { try { await bit.close(t.bitId); } catch { if (alive()) win32.close(t.hwnd); } }
  } catch (e) { log('close', e.message); }
  push();
}
function vanish(t, publish = true) {
  if (activeId === t.id) windowGroup?.cancel();
  placementQueue?.remove(t.hwnd);
  log('window removed', t.type, t.name, t.hwnd, 'exists', !!(W && W.IsWindow(t.hwnd)));
  // 窗口被用户在浏览器里自己关掉了
  const i = tabs.indexOf(t); if (i < 0) return;
  tabs.splice(i, 1); forgetOpen(t.key);
  if (activeId === t.id) activeId = null;
  if (publish) { layout(); push(); }
}

// Chrome 分身：私有管道启动并装补丁（谷歌 137+ 不再支持 --load-extension）
function cdpTransport(write) {
  let n = 0, closed = false;
  const waiting = new Map(), listeners = new Set();
  const fail = error => {
    if (closed) return;
    closed = true;
    for (const item of waiting.values()) { clearTimeout(item.timer); item.reject(error); }
    waiting.clear(); listeners.clear();
  };
  return {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    send(method, params = {}, timeout = 20000, sessionId) {
      if (closed) return Promise.reject(new Error('调试连接已断开'));
      const id = ++n;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(method + ' 超时')); }, timeout);
        waiting.set(id, { resolve, reject, timer });
        try { write(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); }
        catch (e) { fail(e); }
      });
    },
    receive(raw) {
      let j; try { j = JSON.parse(raw); } catch { return; }
      if (j.id) {
        const item = waiting.get(j.id); if (!item) return;
        waiting.delete(j.id); clearTimeout(item.timer);
        j.error ? item.reject(new Error(j.error.message || '调试请求失败')) : item.resolve(j.result);
      } else if (j.method) for (const fn of listeners) { try { fn(j); } catch (e) { log('cdp listener', e.message); } }
    },
    fail,
  };
}
function chromePipe(child) {
  const out = child.stdio[3], inp = child.stdio[4];
  const api = cdpTransport(raw => out.write(raw + '\0'));
  let buf = Buffer.alloc(0);
  const disconnected = () => { buf = Buffer.alloc(0); api.fail(new Error('Chrome 调试管道已断开')); };
  out.on('error', disconnected); inp.on('error', disconnected);
  inp.on('end', disconnected); child.once('exit', disconnected);
  inp.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]); let i;
    while ((i = buf.indexOf(0)) >= 0) {
      const raw = buf.subarray(0, i).toString('utf8'); buf = buf.subarray(i + 1);
      api.receive(raw);
    }
  });
  return api;
}
// 重新载入一个标签页（恢复出来的网页比翻译补丁先加载，重载一次补丁才生效）
async function reloadTarget(pipe, targetId) {
  const { sessionId } = await pipe.send('Target.attachToTarget', { targetId, flatten: true }, 5000);
  try { await pipe.send('Page.reload', {}, 5000, sessionId); }
  finally { await pipe.send('Target.detachFromTarget', { sessionId }, 3000).catch(() => {}); }
}
const isBlankUrl = u => !u || u === 'about:blank' || /^chrome:\/\/(newtab|new-tab-page)\/?$/i.test(u) || /^chrome-search:\/\//i.test(u);
// 找正在用这个分身文件夹的 Chrome 主进程
async function chromePidForProfile(dir) {
  if (!IS_WIN) return 0;
  const d = String(dir).replace(/'/g, "''");
  const ps = `$d = ('--user-data-dir=' + '${d}').ToLower(); Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | ` +
    `Where-Object { $_.CommandLine -and $_.CommandLine -notlike '*--type=*' -and ($_.CommandLine.ToLower().Replace('"','') -match ([regex]::Escape($d) + '(\\s|$)')) } | Select-Object -First 1 -ExpandProperty ProcessId`;   // 路径后面必须是空格或结尾：找 222 不会认成 2222
  const out = await run('powershell.exe', ['-NoProfile', '-Command', ps]);
  return Number(String(out).trim()) || 0;
}
async function adoptRunningChrome(dir, name, key, quiet, requestEpoch) {
  const pid = await chromePidForProfile(dir);
  if (!pid) return false;
  log('adopt running chrome', name, pid);
  pending.push({ type: 'chrome', name, key, dir, pid, pipe: null, child: null, deadline: Date.now() + 15000, quiet, selectionEpoch: requestEpoch, patchError: '' }); push();
  toast(`「${name}」上次没打开完整，一直在后台运行，已经接回来。`, 'ok');
  return true;
}
// Chrome 分身意外退出（不是通过指挥舱关掉的）：以前窗口只是悄悄从左侧消失。
// - 崩溃（退出码不是 0，例如 3221225477 = 0xC0000005 内存访问违规）：提示并自动重开一次，Chrome 会恢复刚才的标签页；
// - 刚打开 10 秒内就正常退出：同样自动重开一次；
// - 用了一会儿后正常退出（比如在 Chrome 里关掉了最后一个标签）：只提示，不自动重开。
// 同一个分身 2 分钟内最多自动重开 1 次，避免“崩溃 → 重开 → 再崩溃”的循环。
const chromeRestarts = new Map();
function recoverChrome(name, key, code, aliveMs, wasActive) {
  const crashed = code !== 0 && code !== null;
  const hex = crashed ? ' 0x' + (Number(code) >>> 0).toString(16).toUpperCase() : '';
  if (!crashed && aliveMs > 10000) { toast(`「${dispName(key, name)}」的 Chrome 已关闭。需要时在左侧再点一次。`); return; }
  const recent = (chromeRestarts.get(key) || []).filter(at => Date.now() - at < 120000);
  if (recent.length >= 1) {
    log('chrome restart limit', name, code);
    toast(`「${dispName(key, name)}」的 Chrome 又${crashed ? '崩溃' : '退出'}了（${code}${hex}），已停止自动重开。可以在左侧再点一次；反复出现请把 commander.log 发过来。`, 'warn');
    return;
  }
  chromeRestarts.set(key, [...recent, Date.now()]);
  const recoveryEpoch = selectionEpoch;
  log('chrome auto restart', name, 'code', code, 'alive ms', aliveMs);
  toast(`「${dispName(key, name)}」的 Chrome ${crashed ? '崩溃了' : '刚打开就退出了'}（${code}${hex}），正在重新打开…`, 'warn');
  setTimeout(() => { if (!quitting && !tabs.some(t => t.key === key) && !pending.some(p => p.key === key)) openChrome(name, { quiet: !wasActive || selectionEpoch !== recoveryEpoch || themeSyncBusy }).catch(e => log('chrome auto restart', e.message)); }, 1500);
}
async function openChrome(name, opts = {}) {
  if (!engines.chrome) return toast('这台电脑没有检测到谷歌 Chrome。', 'warn');
  if (!validName(name)) return toast('名称不能为空，也不能包含 \\ / : * ? " < > | 这些字符。', 'warn');
  const key = 'chrome:' + name.toLowerCase();
  const open = tabs.find(t => t.key === key); if (open) return opts.quiet ? undefined : select(open.id, true);
  const requestEpoch = opts.quiet ? selectionEpoch : ++selectionEpoch;
  const starting = pending.find(p => p.key === key);
  if (starting) {
    if (!opts.quiet) { starting.quiet = false; starting.selectionEpoch = requestEpoch; }
    return;
  }
  const dir = path.join(profilesRoot(), name);
  if (deleting.has(name) || !profileDirs.identify(profilesRoot(), name)) {
    if (!opts.quiet) toast('找不到可用的 Chrome 分身，请检查保存目录。', 'warn');
    return;
  }
  const ordinary = config.ordinaryChrome.includes(key);
  // A Chromium singleton can hand invocation to an unrelated already-running session.
  // Never automatically adopt a window from such a process in ordinary mode.
  if (ordinary && !W) return toast('Windows 窗口接口未就绪，无法接入普通 Chrome。', 'warn');
  if (ordinary && W.FindWindowExW(-3, 0, null, dir)) {
    return toast('这个分身已在其他窗口打开。可用“收进外部窗口”，或关闭该分身后再点这里。', 'warn');
  }
  if (!ordinary) writeChromeScheme(dir);
  const executable = engines.chrome;
  const args = ordinary ? [`--user-data-dir=${dir}`, ...(opts.quiet ? ['--start-minimized'] : [])] : [
    ...(opts.quiet ? ['--start-minimized'] : []),
    `--user-data-dir=${dir}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    // 只要带着 --remote-debugging-pipe，Chromium 就把网页里的 navigator.webdriver 设为 true（实测 122 / 156 都是），
    // 等于告诉所有网站“这是被自动化程序控制的浏览器” —— WhatsApp 扫码关联时因此提示设备不安全。
    // 这个参数让它恢复成普通浏览器的 false；不会出现“不受支持的命令行标记”警告栏（实测）。
    '--disable-blink-features=AutomationControlled',
    '--silent-debugger-extension-api',   // R48：见 SILENT_DEBUGGER
    '--proxy-bypass-list=<-loopback>', '--no-first-run', '--no-default-browser-check',
    '--window-position=-32000,-32000', '--window-size=1280,800',
    '--restore-last-session'   // 不带网址：带了网址 Chrome 就不恢复上次的标签页
  ];
  const child = spawn(executable, args, { stdio: ordinary ? 'ignore' : ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], detached: true, windowsHide: !!opts.quiet });
  const started0 = Date.now();
  const p = { type: 'chrome', name, key, pid: child.pid || 0, ordinary, dir, executable, child, pipe: ordinary ? null : chromePipe(child), deadline: Date.now() + 40000, patchError: '', quiet: !!opts.quiet, selectionEpoch: requestEpoch };
  const windowHandled = ordinary && opts.restoring ? new Promise(resolve => { p.finishRestore = resolve; }) : null;
  pending.push(p); push();
  if (!opts.quiet) toast(`正在启动 Chrome 分身「${name}」…`);
  let exited = false;
  child.once('error', e => { exited = true; drop(p); toast('无法启动 Chrome：' + e.message, 'warn'); });
  child.once('exit', (code, signal) => {
    log('chrome process exit', name, child.pid, 'code', code, 'signal', signal);
    exited = true;
    const t = tabs.find(x => x.child === child);
    if (t) {
      const wasActive = activeId === t.id;
      vanish(t);
      if (!quitting && (!ordinary || code !== 0)) recoverChrome(name, key, code, Date.now() - started0, wasActive);   // 意外退出：提示，必要时自动重开一次
    }
    if (!drop(p)) return;
    if (ordinary) {
      if (!quitting) toast('普通 Chrome 窗口没有接入。请检查这个分身是否已经在别处打开。', 'warn');
      return;
    }
    // 刚启动就退出 = 这个分身已经有一个 Chrome 在跑（多半是上次没打开完整、留在屏幕外的那个）：找到它就直接接回来
    adoptRunningChrome(dir, name, key, p.quiet, p.selectionEpoch).then(ok => { if (!ok) toast(`「${name}」已经在别处打开，请先关掉它再试。`, 'warn'); });
  });
  if (ordinary) return windowHandled ? { windowHandled } : undefined;
  // 窗口接入从启动时立即进行，不等待扩展或页面初始化。
  const started = Date.now();
  await sleep(800);
  if (exited || !pending.includes(p) && !tabs.some(t => t.child === child)) return;
  try {
    await p.pipe.send('Browser.getVersion', {}, 10000);
    log('chrome ready ms', Date.now() - started);
    const { id: extId } = await p.pipe.send('Extensions.loadUnpacked', { path: PATCH_DIR });
    p.patchLoaded = true;
    await p.pipe.send('Extensions.setStorageItems', { id: extId, storageArea: 'local', values: { 'bt:workspace:label': 'Chrome · ' + name } }).catch(() => {});
    const pages = ((await p.pipe.send('Target.getTargets')).targetInfos || []).filter(t => t.type === 'page');
    const restored = pages.filter(t => !isBlankUrl(t.url));
    if (!restored.length) {
      // 复用已有标签，保留已接入的 HWND；不要创建新窗口后关闭旧窗口。
      if (pages.length) {
        const { sessionId } = await p.pipe.send('Target.attachToTarget', { targetId: pages[0].targetId, flatten: true }, 5000);
        try { await p.pipe.send('Page.navigate', { url: HOME_URL }, 10000, sessionId); }
        finally { await p.pipe.send('Target.detachFromTarget', { sessionId }, 3000).catch(() => {}); }
      } else {
        await p.pipe.send('Target.createTarget', { url: HOME_URL, background: true });
      }
    } else {
      // The extension handles existing supported documents; preserve tabs and unsent drafts.
      log('restored tabs', name, restored.length);
      setTimeout(() => { if (!exited) healPages(p.pipe, name, { watchMs: 60000 }); }, 2500);   // R17：刷新后还是没打开成功（网页桥 / 网络还没好）的，等能连上了再刷
    }
  } catch (e) {
    p.patchError = p.patchLoaded ? '' : e.message;
    log('chrome initialization failed', p.patchLoaded ? 'tab setup' : 'extension setup');
    if (!exited && tabs.some(t => t.child === child)) toast(p.patchLoaded ? `「${name}」已加载补丁，恢复页面未完成。` : `「${name}」翻译补丁加载未确认，请检查扩展管理页。`, 'warn');
  }
  log('chrome initialization ms', Date.now() - started, p.patchError ? 'failed' : 'ok');
  // 初始化只绑定网页主题；手动切换由统一事务停放窗口并使用正常后台设置标签。
  if (!exited) followTheme(p.pipe, name, true).catch(e => log('theme', e.message));
}

function drop(p) {
  const i = pending.indexOf(p);
  if (i < 0) return false;
  pending.splice(i, 1);
  p.finishRestore?.();
  p.finishRestore = null;
  push(); return true;
}

function addAdsWorkspace(userId, name, serial = '') {
  userId = String(userId);
  if (config.adsHidden.includes(userId)) { config.adsHidden = config.adsHidden.filter(x => x !== userId); saveConfig(); }
  if (!config.adsWorkspaces.some(a => a.userId === userId)) { config.adsWorkspaces.push({ userId, name: String(name || ''), serial: String(serial || '') }); saveConfig(); }
}
// 在 ADS 环境里打开“工作台”导航页（WhatsApp、Instagram……入口），并切到这个标签。
// 走 AdsPower 给的调试端口：PUT /json/new?网址（浏览器刚启动时端口可能还没好，最多等 10 秒）。
const WORKBENCH_URL = 'chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc/home.html';
async function openWorkbenchTab(port, name) {
  if (!port) return log('workbench tab: no debug port', name);
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?${WORKBENCH_URL}`, { method: 'PUT', signal: AbortSignal.timeout(2000) });
      if (res.ok) { log('workbench tab opened', name); return; }
    } catch {}
    await sleep(500);
  }
  log('workbench tab failed', name);
}
// ADS 环境打开后只留你固定的（和上次留下的）标签：关掉 Chrome 的“新标签页”、AdsPower 的起始页。
// 只关这两种；一个别的网页都没有时一个也不关（关掉最后一个标签，整个浏览器就关了）。
// R33：以前网址暂时是空白（about:blank / 还没有网址）的也算“空白页”关掉。可是 ADS 环境恢复上次的标签时，
// 走代理的页面要好几秒才加载出来，这之前网址就是空白的 —— 开着几个标签退出，重开时被当成空白页关掉，只剩一个。
// 现在网址空白的一律不动；别的页面打开出来的（AdsPower 起始页帮你打开的上次的标签）也不动；看的时间推后到 8 秒、20 秒。
const isAdsStartUrl = u => /^https?:\/\/start\.adspower\.(net|com)(\/|$)/i.test(String(u || ''));
const isNewTabUrl = u => /^chrome:\/\/(newtab|new-tab-page)\/?$/i.test(String(u || '')) || /^chrome-search:\/\/(local-ntp|remote-ntp|most-visited)/i.test(String(u || ''));
const ADS_TIDY_AT = [8000, 20000];
// ADS 环境的浏览器一启动就挪到屏幕外：AdsPower 会按指纹里的屏幕尺寸自己摆窗口，
// 不管启动参数里的屏幕外位置，窗口会先在屏幕中间露一下，等指挥舱找到它（以前要先用 netstat / PowerShell 查进程号，一两秒）。
// 现在连上就直接问浏览器要进程号、把窗口挪走，指挥舱几乎马上就能收进来。
async function stowAdsWindow(cdp, p, label) {
  try {
    const info = await cdp.send('SystemInfo.getProcessInfo', {}, 3000).catch(() => null);
    const bp = (info?.processInfo || []).find(x => x.type === 'browser');
    if (bp && !p.pid && Number.isSafeInteger(Number(bp.id)) && Number(bp.id)>0) { p.pid = Number(bp.id); log('ads pid from browser', label, p.pid); }
    if (!pending.includes(p) || quitting || !p.pid || !W) return;
    const hwnd = win32.mainWindowOf(p.pid, true);
    if (hwnd && !tabs.some(t => t.hwnd === hwnd || t.key === p.key)) { W.ShowWindowAsync(hwnd, SW.HIDE); p.stowed = true; }
  } catch (e) { log('stow ads window', label, e.message); }
}
async function tidyAdsTabs(cdp, label) {
  try {
    const pages = ((await cdp.send('Target.getTargets', {}, 5000)).targetInfos || []).filter(t => t.type === 'page' && !/^(chrome|devtools):\/\/(settings|inspect)/i.test(t.url));
    const extra = pages.filter(t => !t.openerId && (isNewTabUrl(t.url) || isAdsStartUrl(t.url)));
    if (extra.length >= pages.length) return;                          // 关完一个都不剩：一个也不关
    for (const t of extra) await cdp.send('Target.closeTarget', { targetId: t.targetId }, 3000).catch(() => {});
    if (extra.length) log('ads tidy tabs', label, extra.length, extra.map(t => isAdsStartUrl(t.url) ? 'adspower-start' : 'newtab').join(','), 'kept', pages.length - extra.length);
  } catch (e) { log('ads tidy tabs', label, e.message); }
}
const adsOpening = new Map();
function openAds(userId, name, opts = {}) {
  const key = String(userId);
  const epoch = opts.quiet ? selectionEpoch : ++selectionEpoch;
  if (adsOpening.has(key)) {
    const task = adsOpening.get(key);
    if (!opts.quiet) { task.launchIntent.quiet = false; task.launchIntent.epoch = epoch; }
    return task;
  }
  const launchIntent = { quiet: !!opts.quiet, epoch };
  const task = Promise.resolve().then(() => openAdsImpl(key, name, { ...opts, requestEpoch: launchIntent.epoch, launchIntent }));
  task.launchIntent = launchIntent;
  adsOpening.set(key, task);
  task.then(() => adsOpening.delete(key), () => adsOpening.delete(key));
  return task;
}
async function openAdsImpl(userId, name, opts = {}) {
  if (!engines.ads) await ensureAdsReady({ quiet: !!opts.quiet });
  if (!engines.ads) return toast('AdsPower 本地接口不可用，请确认已登录后重试。', 'warn');
  const key = 'ads:' + userId;
  const intent = opts.launchIntent || { quiet: !!opts.quiet, epoch: opts.requestEpoch };
  const open = tabs.find(t => t.key === key); if (open) return intent.quiet || intent.epoch !== selectionEpoch ? undefined : select(open.id, true);
  const starting = pending.find(p => p.key === key);
  if (starting) {
    if (!intent.quiet) { starting.quiet = false; starting.selectionEpoch = intent.epoch; starting.launchIntent = intent; }
    return;
  }
  const r = adsList.find(x => String(x.user_id) === String(userId));
  addAdsWorkspace(userId, name, r?.serial_number ?? '');
  if (!opts.quiet) toast(`正在启动 AdsPower 环境「${name}」…`);
  keepAdsMinimized(20000);   // AdsPower 启动环境时会把自己的主界面弹到前面：这段时间里替你压回去
  try {
    const data = await ads('/api/v1/browser/start', { query: { user_id: userId, headless: '0', ip_tab: '0' /* 不打开 IP 检测页 */, launch_args: [...(opts.quiet ? ['--start-minimized'] : []), `--load-extension=${PATCH_DIR}`, '--silent-debugger-extension-api', '--proxy-bypass-list=<-loopback>', '--window-position=-32000,-32000'] } });
    const port = Number(data?.debug_port) || 0;
    const pend = { type: 'ads', name, key, userId, pid: 0, port, deadline: Date.now() + 60000, nextScan: 0, quiet: !!opts.quiet, selectionEpoch: intent.epoch, launchIntent: intent };
    pending.push(pend); push();
    const wsUrl = data?.ws?.puppeteer;
    if (wsUrl) connectAdsCdp(wsUrl, pend, name);
    if (opts.workbench) openWorkbenchTab(port, name).catch(e => log('workbench tab', e.message));   // 新建的环境：进去就是工作台
  } catch (e) { toast('AdsPower 启动失败：' + e.message, 'warn'); push(); }
}
// 连上 ADS 环境的调试连接（换主题、未读数、收起多余标签页都靠它）。
// R26：浏览器刚启动时偶尔连不上（日志：ads cdp 调试连接失败），以前就再也不连了：这个环境的顶栏不跟主题、未读数只能退回 HTTP。
// 现在隔 1.5 秒、3 秒再试两次（窗口已经关了 / 正在退出就不试）。
function connectAdsCdp(wsUrl, pend, name, attempt = 1) {
  const alive = () => !quitting && (pending.includes(pend) || tabs.some(t => t.launchRecord === pend));
  wsCdp(wsUrl).then(c => {
    if (!alive()) { c.close(); return; }
    pend.cdp = c; stowAdsWindow(c, pend, name); followTheme(c, name, false); const t = tabs.find(x => x.launchRecord === pend); if (t) t.cdp = c;
    for (const ms of ADS_TIDY_AT) setTimeout(() => tidyAdsTabs(c, name), ms);   // 恢复出来的页面可能晚一点出现：看两次
    if (attempt > 1) log('ads cdp connected on attempt', attempt, name);
  }).catch(e => {
    if (attempt < 3 && alive()) { setTimeout(() => { if (alive()) connectAdsCdp(wsUrl, pend, name, attempt + 1); }, 1500 * attempt); return; }
    log('ads cdp', e.message, 'attempt', attempt);
  });
}
const limitPidLookup = createTaskLimiter(2);
function scheduleAdsPid(p) {
  if(p.pidLookup)return;
  p.pidLookup=limitPidLookup(async()=>{
    if(!pending.includes(p)||quitting||p.pid)return;
    const pid=await adsPid(p);
    if(pending.includes(p)&&!quitting&&!p.pid&&Number.isSafeInteger(pid)&&pid>0)p.pid=pid;
  }).catch(()=>log('ads pid lookup failed')).finally(()=>{p.pidLookup=null;p.nextScan=Date.now()+1500;});
}
async function adsPid(p) {
  if (p.port) {
    // R66：先在指挥舱里直接读端口表（不用每 1.5 秒起一次 netstat）；读不了再用 netstat
    let listeners = null; try { listeners = bgNative?.tcpListeners?.() || null; } catch {}
    if (listeners) { const hit = listeners.find(r => r.state === 2 /* LISTEN */ && r.port === Number(p.port) && r.pid > 0); if (hit) return hit.pid; }
    else {
      const out = await run('netstat', ['-ano', '-p', 'TCP'], { timeout: 4000 });
      for (const line of out.split(/\r?\n/)) {
        const m = line.trim().split(/\s+/);
        if (m.length >= 5 && /LISTEN/i.test(m[3]) && m[1].endsWith(':' + p.port)) return Number(m[4]) || 0;
      }
    }
  }
  // 兜底：按命令行找。以前只要命令行里“包含”环境编号就算，第一个就认领，可能认到别的环境的浏览器。
  // 现在要求 --user-data-dir 路径里有一段正好是环境编号（或“编号_后缀”）；找到不止一个进程就不认，宁可等下一轮。
  const id = String(p.userId).replace(/'/g, "''");
  const ps = `$id='${id}'\nGet-CimInstance Win32_Process -Filter "Name='SunBrowser.exe'" | Where-Object { $_.CommandLine -notlike '*--type=*' -and $_.CommandLine -match '--user-data-dir=(?:"([^"]+)"|(\\S+))' -and (($seg = ($Matches[1] + $Matches[2]) -split '[\\\\/]') -contains $id -or ($seg | Where-Object { $_ -like "\${id}_*" })) } | ForEach-Object { $_.ProcessId }`;
  const out = await run('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 4000 });
  const pids = new Set(out.split(/\r?\n/).map(s => s.trim()).filter(s => /^\d+$/.test(s)).map(Number).filter(n => n > 0));
  return pids.size === 1 ? [...pids][0] : 0;
}


// ------------------------------------------------------------ 未读角标
// 聊天网站都会把未读数写进网页标题，例如 “(3) WhatsApp”“(12) Messenger”“(1) Signal”。
// 每 3 秒读一遍每个窗口里所有网页的标题，加起来就是这个窗口的未读数。
// Chrome 分身走启动时的私有管道；ADS 环境走 AdsPower 给的调试端口（只读标题）；读不到就看窗口标题。
function titleCount(title) {
  const m = String(title || '').match(/^\s*[(\[]\s*(\d{1,3})\+?\s*[)\]]/);
  if (m) return Number(m[1]);
  return /^\s*[(\[]\s*[•●]\s*[)\]]/.test(String(title || '')) ? 1 : 0;
}
async function pageTitles(t) {
  try {
    // R26：谷歌分身用启动时的私有管道，ADS / 比特环境用已经连着的调试连接（以前每 3 秒给每个浏览器新开一个 HTTP 请求）
    const conn = (t.type === 'chrome' && t.pipe) || ((t.type === 'ads' || t.type === 'bit') && t.cdp) || null;
    if (conn) {
      try {
        const r = await conn.send('Target.getTargets', {}, 3000);
        return (r.targetInfos || []).filter(x => x.type === 'page').map(x => x.title);
      } catch (e) { if (t.type === 'chrome') throw e; }   // ADS / 比特：调试连接断了，下面退回 HTTP
    }
    if ((t.type === 'ads' || t.type === 'bit') && t.port) {
      const res = await fetch(`http://127.0.0.1:${t.port}/json/list`, { signal: AbortSignal.timeout(2500) });
      const list = await res.json();
      return (Array.isArray(list) ? list : []).filter(x => x.type === 'page').map(x => x.title);
    }
  } catch {}
  return W && W.IsWindow(t.hwnd) ? [win32.title(t.hwnd).replace(/ - (Google Chrome|SunBrowser|BitBrowser|比特浏览器)$/, '')] : [];
}
let unreadTotal = 0, unreadBusy = false;
const unreadShown = [];      // 最近 1 分钟里显示过的未读总数（判断“是不是真来了新消息”用）
async function pollUnread() {
  if (unreadBusy || !mainWin || mainWin.isDestroyed()) return;
  unreadBusy = true;
  try {
    let changed = false;
    // 最多同时问 3 个窗口（以前一个一个排队，开得多时新消息的角标要好几秒才出来）；问的过程中被关掉的窗口，结果不要
    const list = tabs.filter(t => t.type !== 'adsui');
    // R65：冻结着的后台窗口网页不动、标题也不会变，不去问它（省一次连接），沿用原来的数
    const counts = await boundedMap(list, 3, async t => (t.frozen && t !== activeTab()) ? (t.unread || 0) : (await pageTitles(t)).reduce((a, x) => a + titleCount(x), 0));
    // R27：没在看的窗口，未读数突然变成 0 先不当真（最多等 15 秒）。网页自己刷新（POF 那个补丁在后台每 5 分钟刷新一次页面，
    // 刷新那几秒标题里没有数字）、标题在“(2) Inbox”和别的字之间来回闪，都会短暂变成 0、马上又回来：
    // 以前角标跟着跳，数字回来时还当成“来了新消息”闪任务栏。正在看的那个变少了马上算（你刚看完消息）；
    // 15 秒后还是 0，才算真的读完了（比如在手机上看过了）。
    const now = Date.now(), seen = away() ? null : activeTab();
    list.forEach((t, i) => {
      if (!tabs.includes(t)) return;
      let n = counts[i];
      if (n === 0 && (t.unread || 0) > 0 && t !== seen) {
        t.unreadZeroSince ||= now;
        if (now - t.unreadZeroSince < 15000) n = t.unread;
      } else t.unreadZeroSince = 0;
      if (n !== t.unread) { t.unread = n; changed = true; }
    });
    updateUnreadIndicator(now);
    if (changed) push();
  } catch (e) { log('unread', e.message); }
  unreadBusy = false;
}
function updateUnreadIndicator(now, preferenceChanged = false) {
    const total = tabs.reduce((a, t) => a + (config.mutedBrowsers?.includes(t.key) ? 0 : t.unread || 0), 0);
    if (preferenceChanged) unreadShown.length=0;
    if (total !== unreadTotal) {
      // 比最近 1 分钟里显示过的都多，才算“来了新消息”（数字掉下去又回来不算）
      while (unreadShown.length && now - unreadShown[0].at > 60000) unreadShown.shift();
      const grew = total > Math.max(unreadTotal, ...unreadShown.map(x => x.n));
      unreadShown.push({ n: preferenceChanged ? total : unreadTotal, at: now });
      unreadTotal = total;
      mainWin.setTitle(total ? `(${total}) 出海指挥舱` : '出海指挥舱');
      mainWin.webContents.send('unreadTotal', total);          // 界面画任务栏角标图片，再交回 setBadge
      const fg = W ? Number(W.GetForegroundWindow()) : 0;
      const looking = mainWin.isFocused() || (fg && (fg === hostHwnd || tabs.some(t => t.hwnd === fg)));   // 正在用指挥舱里的浏览器打字时不闪任务栏
      if (grew && !looking && !preferenceChanged) mainWin.flashFrame(true);
      if (preferenceChanged && !total) mainWin.flashFrame(false);
    }
}

// AdsPower 客户端自己的界面（代理、指纹都在它里面改）：收进一个标签，关标签时原样放回桌面。
function isAdsClientProcess(pid){
  if(!W?.OpenProcess||!W.QueryFullProcessImageNameW||!W.CloseHandle||!Number.isInteger(pid)||pid<=0)return false;
  const process=W.OpenProcess(0x1000,0,pid);if(!process)return false;
  try{const size=[2048],buffer=Buffer.alloc(4096);return !!W.QueryFullProcessImageNameW(process,0,buffer,size)&&/^adspower.*\.exe$/i.test(path.basename(buffer.subarray(0,size[0]*2).toString('utf16le')));}
  catch{return false;}
  finally{W.CloseHandle(process);}
}
async function adsClientWindow(quiet = false, knownPids = null) {
  if (!W) return 0;
  const pids = new Set(knownPids ? knownPids.filter(isAdsClientProcess) : []);
  if (!knownPids) for (const pid of await adsPids()) pids.add(pid);
  if (!pids.size) return 0;
  // AdsPower 有好几个顶层窗口：主界面，还有隐藏的后台窗口、透明的提示/悬浮窗等。
  // 排除工具窗口、点不中的透明窗口、置顶悬浮窗，再按“够大 > 可见 > 标题带 AdsPower > 不透明 > 面积大”挑主界面
  const BAD = WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOPMOST;
  const cands = [];
  W.EnumWindows((h) => {
    if (pids.has(win32.pid(h)) && !W.GetWindow(h, GW_OWNER) && win32.cls(h).startsWith('Chrome_WidgetWin') && win32.title(h)) {
      const rc = {}; W.GetWindowRect(h, rc);
      const ex = win32.exstyle(h), icon = !!W.IsIconic(h);
      cands.push({ h: Number(h), title: win32.title(h), vis: !!W.IsWindowVisible(h), icon, ex: '0x' + ex.toString(16),
        bad: (ex & BAD) !== 0n, layered: (ex & WS_EX_LAYERED) !== 0n, named: /adspower/i.test(win32.title(h)),
        area: icon ? 1e7 : Math.max(0, rc.right - rc.left) * Math.max(0, rc.bottom - rc.top) });
    }
    return true;
  }, 0);
  const key = c => [c.bad ? 0 : 1, c.area >= 400 * 300 ? 1 : 0, c.vis ? 1 : 0, c.named ? 1 : 0, c.layered ? 0 : 1, c.area];   // 小弹窗再可见也不是主界面
  cands.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; });
  if (!quiet) log('adsui candidates', JSON.stringify(cands));
  return cands[0] ? cands[0].h : 0;
}
let adsWatchUntil = 0;
// 调出 AdsPower 之后再盯 8 秒：它卡死（窗口能拖、里面点不动、标题出现“未响应”）就马上告诉用户，不让人对着它干等
async function watchAdsHung(h) {
  for (let i = 0; i < 16; i++) {
    await sleep(500);
    if (!W || !W.IsWindow(h)) return;
    if (W.IsHungAppWindow(h)) {
      log('adsui hung after show', h);
      return toast('AdsPower 没有响应（窗口能拖、里面点不动）。请在任务管理器里结束所有 AdsPower 进程，重新打开 AdsPower 后再试。', 'warn');
    }
  }
}
// AdsPower 客户端：不再收进指挥舱（收进来会黑屏、点不动，它一卡还会把指挥舱一起拖住），
// 而是把它自己的窗口调到最前面。对它只发“不等回应”的消息；它卡死了就提示重启，绝不硬等。
async function openAdsEditor(forNew = false) {
  if (adsServiceChild) return toast('ADS 正以无界面服务运行，不能同时打开图形客户端。请退出指挥舱后手动打开 ADS 编辑；完成后退出 ADS，再启动指挥舱。', 'warn');
  if (!W) return toast('当前环境不支持这个操作。', 'warn');
  if (!engines.ads) await ensureAdsReady();
  if (adsServiceChild) return toast('ADS 无界面服务已运行；编辑环境需先退出指挥舱，再打开 ADS 客户端。', 'warn');
  adsUserAt = Date.now();
  adsMinUntil = 0; releaseAdsActivationGuards();                            // 你要用 AdsPower：别再把它最小化
  const h = await adsClientWindow();
  if (!h) return toast('没找到 AdsPower 客户端。请先打开 AdsPower（托盘里有图标也可以），再点一次。', 'warn');
  if (W.IsHungAppWindow(h)) {
    log('adsui hung', h);
    return toast('AdsPower 没有响应（卡住了）。请在屏幕右下角托盘里右键 AdsPower → 退出，重新打开后再点一次。', 'warn');
  }
  W.ShowWindowAsync(h, W.IsIconic(h) || !W.IsWindowVisible(h) ? 9 /* SW_RESTORE */ : 5 /* SW_SHOW */);
  await sleep(350);
  W.SetForegroundWindow(h);
  adsWatchUntil = Date.now() + 15 * 60 * 1000;      // 15 分钟内新建的环境，自动加进左侧并打开
  watchNewAds();
  if (!forNew) { watchAdsHung(h); return toast('已打开 AdsPower：在里面改代理、指纹。改完切回指挥舱即可。', 'ok'); }
  toast('正在打开 AdsPower 的新建环境页面…');
  let r = 'no window';
  for (let i = 0; i < 4; i++) {
    await sleep(i ? 800 : 900);
    if (!W.IsWindow(h)) break;
    if (W.IsHungAppWindow(h)) { r = 'hung'; break; }
    r = await adsPressNew({ hwnd: h, loose: true });
    if (r.startsWith('ok')) break;
  }
  log('ads press new', r);
  watchAdsHung(h);
  if (r.startsWith('ok')) toast('已进入新建环境页面：填好指纹和代理点“确定”，新环境会自动加进左侧、直接打开工作台。', 'ok');
  else if (r === 'hung') toast('AdsPower 没有响应（卡住了）。请退出 AdsPower 重新打开后再试。', 'warn');
  else toast('没能自动进入新建页面，请点 AdsPower 左上角的“新建环境”。填好点“确定”，新环境会自动加进左侧、直接打开工作台。', 'warn');
}
// 替你点一下 AdsPower 左上角的蓝色“新建环境”按钮：
// 先在 AdsPower 窗口左侧一条竖线上逐点看颜色，找到那块蓝色按钮，再用真实的一次鼠标单击点它（和手点一样），点完鼠标放回原处。
// 不读 AdsPower 的界面结构、不往它窗口里塞模拟消息（那两种办法会让它卡住、点不动）。
async function adsPressNew(t) {
  if (!W || !W.IsWindow(t.hwnd)) return 'gone';
  if (!t.loose && (overlay || activeTab() !== t || away())) return 'not visible';
  if (!W.IsWindowVisible(t.hwnd)) return 'hidden';
  const k = (W.GetDpiForWindow(t.hwnd) || 96) / 96;
  const o = { x: 0, y: 0 }; W.ClientToScreen(t.hwnd, o);
  const X = 34;                                   // 按钮左段（文字左边的纯蓝色部分），96 DPI 下距窗口左边约 34
  const isBlue = c => c !== 0xFFFFFFFF && (c & 0xff) < 150 && ((c >> 16) & 0xff) > 180 && ((c >> 16) & 0xff) - (c & 0xff) > 80 && ((c >> 8) & 0xff) < 200;
  // R66：这条竖线一次整块拷下来再看（grabScreen）。以前逐点 GetPixel 读 115 个点，每个点都要等系统合成一次整屏，主线程会卡住零点几秒到几秒
  const gx = o.x + Math.round(X * k), gy0 = o.y + Math.round(30 * k), gy1 = o.y + Math.round(260 * k);
  const img = grabScreen(gx, gy0, 1, gy1 - gy0 + 1);
  const dc = img ? 0 : Number(W.GetDC(0));
  const runs = []; let top = -1, last = -1;   // 竖线上连续的蓝色段（允许中间漏 1 个点）
  try {
    for (let y = 30; y <= 260; y += 2) {
      const sy = o.y + Math.round(y * k);
      if (!isBlue(img ? img.px(0, sy - gy0) : W.GetPixel(dc, gx, sy))) continue;
      if (top < 0 || y - last > 4) { if (top >= 0) runs.push([top, last]); top = y; }
      last = y;
    }
  } finally { if (dc) W.ReleaseDC(0, dc); }
  if (top >= 0) runs.push([top, last]);
  const btn = runs.find(([a, b]) => b - a >= 24 && b - a <= 80);   // 一块高 24~80 的蓝色 = 按钮
  const hit = btn ? Math.round((btn[0] + btn[1]) / 2) : 0;
  log('ads press scan', JSON.stringify(runs));
  if (!hit) return 'button not found';
  const p = { x: o.x + Math.round((X + 20) * k), y: o.y + Math.round(hit * k) };
  const old = {}; W.GetCursorPos(old);
  // 先让 AdsPower 成为前台窗口：不在前台时，第一下单击只会“激活窗口”，按钮收不到
  if (Number(W.GetForegroundWindow()) !== t.hwnd) { W.SetForegroundWindow(t.hwnd); await sleep(200); }
  W.SetCursorPos(p.x, p.y);
  await sleep(80);                                   // 鼠标先停在按钮上（让界面认到“悬停”）
  W.mouse_event(0x0002 /* LEFTDOWN */, 0, 0, 0, 0);
  await sleep(60);
  W.mouse_event(0x0004 /* LEFTUP */, 0, 0, 0, 0);
  setTimeout(() => { try { W.SetCursorPos(old.x, old.y); } catch {} }, 150);
  return `ok y=${hit} dpi=${Math.round(k * 96)} at ${p.x},${p.y}`;
}

// AdsPower 界面开着时，盯着它新建的环境，出现了就自动加进列表
let adsWatching = false;
async function watchNewAds() {
  if (adsWatching || !engines.ads) return;
  adsWatching = true;
  try {
    let known = null;
    while (Date.now() < adsWatchUntil && engines.ads) {
      let list;
      try { list = (await ads('/api/v1/user/list', { query: { page: '1', page_size: '100' } }))?.list || []; } catch (e) { log('ads watch', e.message); await sleep(5000); continue; }
      adsList = list; syncAdsWorkspaces();
      if (!known) known = new Set(list.map(r => String(r.user_id)));
      else {
        for (const r of list) {
          const id = String(r.user_id);
          if (known.has(id)) continue;
          known.add(id);
          const nm = String(r.name || '') || ('环境 ' + (r.serial_number ?? ''));
          addAdsWorkspace(id, r.name, r.serial_number ?? '');
          toast(`新建的环境「${nm}」已加进左侧列表，正在打开工作台…`, 'ok');
          push();
          adsWatchUntil = 0;                                  // 等到了，不再盯
          if (mainWin && !mainWin.isDestroyed() && !workspaceTray.hidden()) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }   // 切回指挥舱
          openAds(id, nm, { workbench: true }).catch(e => log('open new ads', e.message));   // 新建好直接打开，窗口就绪后自动切过去
        }
      }
      push();
      await sleep(4000);
    }
  } finally { adsWatching = false; }
}

// Chrome 分身：从电脑上彻底删除（先关窗口，等进程退出，再删资料文件夹）
const waitExit = (child, ms) => new Promise(resolve => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
  const t = setTimeout(resolve, ms);
  child.once('exit', () => { clearTimeout(t); resolve(); });
});
async function deleteChrome(name, expectedRoot) {
  const root = path.resolve(profilesRoot());
  if (typeof expectedRoot !== 'string' || path.relative(root, expectedRoot) !== '') throw Error('保存目录已改变，请重新选择分身。');
  const identity = profileDirs.identify(root, name);
  if (!identity) throw Error('无法确认这是 Chrome 分身，已保留文件夹。');
  const dir = path.resolve(root, name);
  const key = 'chrome:' + name.toLowerCase();
  if (deleting.has(name) || pending.some(p => p.key === key)) throw Error('这个分身正在启动或移除，请稍后再试。');
  const t = tabs.find(x => x.key === key);
  if (t && (!t.launchRecord?.dir || path.relative(dir, t.launchRecord.dir) !== '')) throw Error('打开的同名分身来自其他目录，请先关闭它。');
  deleting.add(name); push();
  try {
    if (t) { await closeTab(t, true); await waitExit(t.child, 15000); }
    const current = profileDirs.identify(root, name);
    if (path.relative(root, profilesRoot()) || !current || current.ino !== identity.ino || current.dev !== identity.dev) throw Error('目录状态已改变，请重新选择分身。');
    try { await shell.trashItem(dir); }
    catch { throw Error('未能移入系统回收站。请检查磁盘和占用该分身的 Chrome 窗口。'); }
    forgetOpen(key);
    config.ordinaryChrome = config.ordinaryChrome.filter(k => k !== key);
    delete config.aliases[key]; delete config.notes[key]; delete config.icons[key]; delete config.groupOf[key];
    delete config.pinnedTabs?.[key]; config.mutedBrowsers=config.mutedBrowsers?.filter(k=>k!==key) || []; if (config.bgModes) delete config.bgModes[key]; if (config.autoLaunch) delete config.autoLaunch[key];
    saveConfig(); toast('分身已移入系统回收站。', 'ok');
  } finally { deleting.delete(name); profileListing = null; push(); }
}
async function removeAds(userId) {
  userId = String(userId);
  const key = 'ads:' + userId;
  if (pending.some(p => p.key === key)) throw new Error('这个环境正在启动，等它打开后再移除。');
  const t = tabs.find(x => x.key === key);
  config.adsWorkspaces = config.adsWorkspaces.filter(a => a.userId !== userId);   // 先从列表拿掉（界面马上更新）
  if (!config.adsHidden.includes(userId)) config.adsHidden.push(userId);
  delete config.notes[key]; delete config.groupOf[key]; delete config.pinnedTabs?.[key]; config.mutedBrowsers=config.mutedBrowsers?.filter(k=>k!==key) || []; if (config.bgModes) delete config.bgModes[key]; if (config.autoLaunch) delete config.autoLaunch[key]; forgetOpen(key); saveConfig(); push();
  if (t) await closeTab(t, true);                                                 // 再在后台关窗口
}

// 自动恢复后台在线窗口，但不改变当前页面或激活前台。
const restoredKeys = new Set();
let restoringSession = false;
let enginesReady = null;   // R65：启动时 ADS / 比特接口检测（refreshEngines）完成的时刻
// R26：分三路同时恢复。谷歌分身不走 AdsPower 的接口（不受它“每秒 1 次”的限速，也不用等 AdsPower 启动），
// 以前排在十几个 ADS 环境后面，要等 15–30 秒才开始开（日志：13 个 ADS 环境恢复完，谷歌分身才开始启动）；现在一启动就开。
// 每一路里，上次最后在看的那个排最前面。
async function restoreSession() {
  // R56b：只要有一个窗口在右键里勾了“随指挥舱启动”，启动时就只开打勾的这些（R56 还会把上次退出时开着的也一起开，不对）。
  // 一个都没勾：照旧按设置里“启动时恢复上次的窗口”。
  const auto = Object.keys(config.autoLaunch || {}).filter(k => config.autoLaunch[k] === true && /^(chrome|ads|bit):/.test(k));
  const useAuto = auto.length > 0;
  const wanted = key => useAuto ? (config.autoLaunch || {})[key] === true : (config.restoreOnStart !== false && config.lastOpen.includes(key));
  const keys = useAuto ? auto : config.restoreOnStart === false ? [] : [...config.lastOpen], first = config.lastActive;
  log('restore', useAuto ? 'auto-launch' : 'last-open', keys.length);
  if (!keys.length) return;
  if (first && keys.includes(first)) { keys.splice(keys.indexOf(first), 1); keys.unshift(first); }
  // R64：谷歌 / ADS / 比特三条线以前各自同时开，最多四五个浏览器一起启动，启动那一阵 CPU、硬盘全满，整台电脑卡。
  // 现在三条线合起来同一时间最多开 2 个；上次最后在看的那个排第一个。
  const RESTORE_PARALLEL = 2;   // 启动恢复时同一时间最多开几个浏览器
  // 上次在看的那个先拿名额：别的线要等它拿到（或者它被跳过）才开始排
  let inflight = 0, firstClaimed = !(first && keys.includes(first));
  const slot = async key => {
    while ((inflight >= RESTORE_PARALLEL || (!firstClaimed && key !== first)) && !quitting) await sleep(key === first ? 30 : 150);
    inflight++; if (key === first) firstClaimed = true;
  };
  const free = () => { inflight = Math.max(0, inflight - 1); };
  const lane = async prefix => {
    if (prefix !== 'chrome:' && typeof enginesReady !== 'undefined' && enginesReady) await enginesReady;   // R65：ADS / 比特先等接口检测做完
    const ordinaryRestores = new Set();
    let chromeNames;
    const profileRoot = config.profilesRoot;
    for (const key of keys.filter(k => k.startsWith(prefix))) {
      if (ordinaryRestores.size >= 2) await Promise.race(ordinaryRestores);
      while (themeCoordinator.busy && !quitting) await sleep(100);
      if (quitting) break;
      if (!wanted(key)) { if (key === first) firstClaimed = true; continue; }
      try {
        if (key.startsWith('chrome:')) {
          if (profileRoot !== config.profilesRoot) break;
          if (!chromeNames) chromeNames = new Map(listProfiles().map(name => ['chrome:' + name.toLowerCase(), name]));
          const name = chromeNames.get(key);
          if (!name) continue;
          await slot(key);
          let launch;
          try { launch = await openChrome(name, { quiet: true, restoring: true }); } catch (e) { free(); throw e; }
          if (launch?.windowHandled) {
            const done = launch.windowHandled;
            ordinaryRestores.add(done);
            done.then(() => ordinaryRestores.delete(done), () => ordinaryRestores.delete(done)).finally(free);
          } else free();
        } else if (key.startsWith('ads:')) {
          const item = config.adsWorkspaces.find(a => 'ads:' + a.userId === key);
          if (item) { await slot(key); try { await openAds(item.userId, item.name, { quiet: true }); } finally { free(); } }
        } else if (key.startsWith('bit:')) {
          const item = config.bitWorkspaces.find(b => 'bit:' + b.id === key);
          if (item) { await slot(key); try { await openBit(item.id, item.name || ('比特环境 ' + item.seq), { quiet: true }); } finally { free(); } }
        }
      } catch (e) { log('restore', key, e.message); }
      finally { if (key === first) firstClaimed = true; }   // 被跳过 / 出错也别让别的一直等
    }
    await Promise.all(ordinaryRestores);
  };
  const t0 = Date.now();
  await Promise.all([lane('chrome:'), lane('ads:'), lane('bit:')]);
  log('restore done', keys.length, 'windows', Date.now() - t0, 'ms');
  if (typeof hyRestorePriority === 'function') hyRestorePriority();
  push();
}

// ------------------------------------------------------------ 去掉浏览器右上角的 最小化 / 最大化 / 关闭
// 这三个按钮是 Chrome 自己画在标签栏里的，没有设置能关掉。以前是在上面盖一个色块小窗口，会错位、慢半拍、盖到 Chrome 的菜单上。
// 现在直接把浏览器窗口右上角这一小块“剪掉”（SetWindowRgn）：那里露出的是指挥舱自己的界面，
// 指挥舱在那个位置画一块和标签栏同色的底。它是窗口的一部分，跟着窗口走，不会错位，也点不到。
// 按钮区多高：第一次剪之前，从右上角往下看像素，标签栏颜色结束的地方就是按钮的下沿（量不到时按 34 算）。
const CAP_W = 46 * 3;                     // 96 DPI 下三个按钮的总宽
let capAt = 0, capFillKey = '';
function sendCapFill(f) {
  if (themeSyncBusy) { themeCaption = f; return; }
  const key = f ? JSON.stringify(f) : '';
  if (key === capFillKey || !mainWin || mainWin.isDestroyed()) return;
  capFillKey = key; mainWin.webContents.send('capFill', f);
}
const clipWanted = t => (t.type === 'chrome' || t.type === 'ads' || t.type === 'bit' || t.type === 'capture') && win32.cls(t.hwnd).startsWith('Chrome_WidgetWin');
function hasRgn(h) { const r = W.CreateRectRgn(0, 0, 0, 0); try { return W.GetWindowRgn(h, r) !== 0; } finally { W.DeleteObject(r); } }
function ownsPoint(t, x, y) { const h = Number(W.WindowFromPoint({ x, y })); return h === t.hwnd || (h && W.IsChild(t.hwnd, h)); }
const colorDist = (a, b) => Math.abs((a & 255) - (b & 255)) + Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) + Math.abs(((a >> 16) & 255) - ((b >> 16) & 255));
// 量浏览器顶部那条标签栏有多高（到地址栏那一行为止），右上角整条都剪掉，Chrome 自己的按钮不管多高都能盖住。
// 以前只看最右边一列、颜色一变就停：常被按钮的图标线条、鼠标悬停的红色/灰色提前打断，量小了，按钮下半截露出来
// （日志里同一台电脑量出过 31、39、62、64 好几种）。现在量三列（按钮最右、中间、最左），
// 颜色要连续 3 个像素都变了才算（图标线条只有 1~2 像素），取三列里最大的。
// 把屏幕上一小块一次性拷出来（BitBlt），返回 { w, h, px(x, y) }。
// 逐点 GetPixel 每读一个点都要等系统把整屏画面合成一次：量一次高度要读一两百个点，主线程会卡住几百毫秒到几秒
// （窗口第一次显示时最明显）。整块拷只等一次。拷不了（缺接口 / 失败）返回 null，调用方退回逐点读取。
function grabScreen(x, y, w, h) {
  if (!W || !W.BitBlt || !W.GetDIBits || w <= 0 || h <= 0 || w * h > 1 << 20) return null;
  const screenDc = Number(W.GetDC(0)); if (!screenDc) return null;
  let memDc = 0, bmp = 0, old = 0;
  try {
    memDc = Number(W.CreateCompatibleDC(screenDc)); bmp = Number(W.CreateCompatibleBitmap(screenDc, w, h));
    if (!memDc || !bmp) return null;
    old = Number(W.SelectObject(memDc, bmp));
    const copied = W.BitBlt(memDc, 0, 0, w, h, screenDc, x, y, 0x00CC0020 /* SRCCOPY */);
    W.SelectObject(memDc, old); old = 0;              // GetDIBits 要求位图不在任何 DC 里
    if (!copied) return null;
    const info = Buffer.alloc(44);                    // BITMAPINFOHEADER：32 位、自上而下
    info.writeUInt32LE(40, 0); info.writeInt32LE(w, 4); info.writeInt32LE(-h, 8); info.writeUInt16LE(1, 12); info.writeUInt16LE(32, 14);
    const bits = Buffer.alloc(w * h * 4);
    if (W.GetDIBits(memDc, bmp, 0, h, bits, info, 0 /* DIB_RGB_COLORS */) !== h) return null;
    // 返回值和 GetPixel 一样是 0x00BBGGRR
    return { w, h, px: (cx, cy) => { const i = (cy * w + cx) * 4; return bits[i + 2] | (bits[i + 1] << 8) | (bits[i] << 16); } };
  } catch (e) { log('screen grab', e.message); return null; }
  finally {
    try { if (old) W.SelectObject(memDc, old); } catch {}
    try { if (bmp) W.DeleteObject(bmp); } catch {}
    try { if (memDc) W.DeleteDC(memDc); } catch {}
    W.ReleaseDC(0, screenDc);
  }
}
// 每一列：从顶上那一行的颜色开始往下看，连续 3 个像素都变了，就是标签栏的下沿
function scanCapH(read, cols, yTop, yMin, yMax) {
  let best = 0;
  for (const x of cols) {
    const top = read(x, yTop); if (top === 0xFFFFFFFF) continue;
    let run = 0;
    for (let y = yMin; y <= yMax; y++) {
      if (colorDist(read(x, y), top) > 24) { if (++run >= 3) { best = Math.max(best, y - 2); break; } }
      else run = 0;
    }
  }
  return best;
}
function measureCapH(t, rc, k) {
  const cw = Math.round(CAP_W * k);
  const cols = [rc.right - Math.max(2, Math.round(3 * k)), rc.right - Math.round(cw / 2), rc.right - cw + Math.round(4 * k)];
  const yTop = Math.round(2 * k), yMin = Math.round(24 * k), yMax = Math.round(72 * k);
  if (!cols.every(x => ownsPoint(t, x, rc.top + yTop) && ownsPoint(t, x, rc.top + yMax))) return 0;   // 被别的窗口挡着，量不准
  let best = 0;
  const left = Math.min(...cols), img = grabScreen(left, rc.top, Math.max(...cols) - left + 1, yMax + 1);
  if (img) best = scanCapH((x, y) => img.px(x - left, y), cols, yTop, yMin, yMax);
  else {
    const dc = Number(W.GetDC(0));
    try { best = scanCapH((x, y) => W.GetPixel(dc, x, rc.top + y), cols, yTop, yMin, yMax); }
    finally { W.ReleaseDC(0, dc); }
  }
  return best >= Math.round(30 * k) ? best : 0;      // 太小说明量偏了：先不剪，过一会儿再量
}
function unclip(t) {
  if (!t || !t.clipKey || !W || !W.IsWindow(t.hwnd) || !responsive(t.hwnd, 30)) return;
  timedNative('unclip', () => W.SetWindowRgn(t.hwnd, 0, true)); t.clipKey = '';
}
// R42：原生顶栏藏起来时：窗口上面那一截（顶栏）整条剪掉，右上角的按钮也就一起剪掉了
function topClip(t, ww, wh, H) {
  const l = t.inL || 0, rr = t.inR || 0, bb = t.inB || 0, key = `top:${ww},${wh},${H},${l},${rr},${bb}`;
  if (key === t.clipKey && hasRgn(t.hwnd)) return true;
  if (!responsive(t.hwnd, 30)) return false;
  const rgn = W.CreateRectRgn(l, H, ww - rr, wh - bb);
  if (timedNative('clip', () => W.SetWindowRgn(t.hwnd, rgn, true))) { t.clipKey = key; return true; }
  W.DeleteObject(rgn); log('clip failed', t.type); return false;
}
function clip(t, rc, k, measure = true) {
  const ww = rc.right - rc.left, wh = rc.bottom - rc.top, l = t.inL || 0, rr = t.inR || 0, bb = t.inB || 0;
  const topH = topInset(t); if (topH) { topClip(t, ww, wh, topH); return null; }
  // R16：拖到另一块缩放不同的屏幕 / 改了系统缩放：标签栏高度跟着缩放变。以前一直按旧高度剪（右上角露一截或多剪一截）；
  // 现在按缩放比例换算（剪着的时候没法重新量：量的位置正好在剪掉的那块里，取消剪裁再量会闪出浏览器自己的按钮）
  if (t.capH && t.capK && Math.abs(t.capK - k) > 0.01) {
    const h = Math.round(t.capH * k / t.capK);
    log('caption rescale dpi', t.type, Math.round(t.capK * 96), Math.round(k * 96), t.capH, h);
    t.capH = h; t.capK = k; t.capColorAt = 0;
  }
  if (!t.capH && measure) {
    const m = measureCapH(t, rc, k);
    if (m) { t.capH = m; t.capK = k; log('caption height', t.type, m, 'dpi', Math.round(k * 96)); }
    else if ((t.capTries = (t.capTries || 0) + 1) > 12) { t.capH = Math.round(42 * k); t.capK = k; log('caption height fallback', t.type); }   // 一直量不出来：按 Chrome 标签栏常见高度
  }
  // 标签栏高度还没量出来：先只剪左边框（R19），右上角等量好了再剪
  const cut = !!t.capH;
  if (!cut && !l && !rr && !bb) return null;
  const cw = cut ? Math.round(CAP_W * k) + 2 : 0, ch = cut ? t.capH : 0;
  const key = `${ww},${wh},${cw},${ch},${l},${rr},${bb}`;
  if (key !== t.clipKey || !hasRgn(t.hwnd)) {           // 浏览器改大小时会把区域重置掉：重新剪
    if (!responsive(t.hwnd, 30)) return null;           // R25：正忙先不剪（剪要等它回应），下一轮再剪
    const full = W.CreateRectRgn(l, 0, ww - rr, wh - bb);
    if (cut) { const c = W.CreateRectRgn(ww - cw, 0, ww, ch); W.CombineRgn(full, full, c, 4 /* RGN_DIFF */); W.DeleteObject(c); }
    if (timedNative('clip', () => W.SetWindowRgn(t.hwnd, full, true))) t.clipKey = key; else { W.DeleteObject(full); log('clip failed', t.type); return null; }
  }
  return cut ? { cw, ch } : null;
}
let capReader;
function captionReader() {
  if (capReader === undefined) { try { capReader = require('./caption-pixel-reader').createCaptionPixelReader({ native: () => W }); } catch (e) { capReader = null; log('caption reader', e.message); } }
  return capReader;
}
function applyCapPixel(t, px, fg, theme) {
  t.capColor = '#' + [px & 255, (px >> 8) & 255, (px >> 16) & 255].map(v => v.toString(16).padStart(2, '0')).join('');
  t.capColorAt = Date.now(); t.capFg = fg; t.capTheme = theme;
  checkShownTheme(t, px);
}
function updateCaption(force = false, duringTheme = false) {
  if (themeSyncBusy && !duringTheme) return;
  if (!W || !mainWin || mainWin.isDestroyed()) return;
  if (!force && Date.now() - capAt < 250) return;
  capAt = Date.now();
  const t = activeTab();
  if (!t || (overlay && !duringTheme) || away() || !W.IsWindow(t.hwnd) || !W.IsWindowVisible(t.hwnd) || W.IsHungAppWindow(t.hwnd) || !clipWanted(t)) return sendCapFill(null);
  const rc = {}; W.GetWindowRect(t.hwnd, rc);
  if (isFullscreen(t.hwnd, rc)) { unclip(t); return sendCapFill(null); }   // 网页全屏：整个窗口都要显示
  const k = (W.GetDpiForWindow(t.hwnd) || 96) / 96;
  const c = clip(t, rc, k); if (!c) return sendCapFill(null);
  // 底色：取剪口左边一点的标签栏颜色。读屏幕像素（GetPixel）很慢，要等系统把整个画面合成好，
  // 以前每 0.25 秒读一次，界面每秒会顿 4 下。标签栏颜色只在这几种时候会变：切换窗口（force）、
  // 浏览器 激活/不激活 切换（Chrome 两种状态颜色不同）、切换主题 —— 只在这些时候读，平时 6 秒确认一次。
  // 拖动、改大小、界面刷新都会走到这里（force），但这些都不会改变标签栏颜色，不再因此读像素；
  // 刚显示出来的头 1.5 秒浏览器可能还没画完，多确认几次；之后 6 秒复查一次兜底。
  const fgNow = Number(W.GetForegroundWindow()) === hostHwnd, now = Date.now();
  const fresh = t.revealedAt && (t.capColorAt || 0) - t.revealedAt < 1500 && now - (t.capColorAt || 0) > 400;
  const needColor = duringTheme || !t.capColor || fresh || t.capFg !== fgNow || t.capTheme !== config.theme || now - (t.capColorAt || 0) > 6000;
  const sx = rc.right - c.cw - Math.round(4 * k), sy = rc.top + Math.round(2 * k);
  if (needColor && ownsPoint(t, sx, sy)) {
    // R66：复查（已经有颜色了）改到后台线程读这一个像素（caption-pixel-reader.js）：读像素要等系统把整屏合成完，
    // 在主线程读的话，切窗口后那一两秒里每次都要多顿十几毫秒。第一次（还没颜色）照旧当场读，免得右上角先露出一块默认色；
    // 换主题时也照旧当场读（主题那套要立刻拿到颜色）。读回来时窗口已经换了就不用了
    const reader = duringTheme || !t.capColor || typeof captionReader !== 'function' ? null : captionReader();
    if (reader && W.GetPixel && typeof W.GetPixel.async === 'function') {
      if (!reader.busy) {
        const tab = t, theme = config.theme, fg = fgNow;
        reader.read(sx, sy).then(res => {
          if (res.code !== 'sampled' || quitting || activeTab() !== tab || themeSyncBusy) return;
          const before = tab.capColor; applyCapPixel(tab, res.pixel, fg, theme);
          if (tab.capColor !== before) updateCaption(true);   // 颜色变了马上补一次底色
        }, () => {});
      }
    } else {
      const dc = Number(W.GetDC(0));
      let px = 0xFFFFFFFF;
      try { px = W.GetPixel(dc, sx, sy); if (px !== 0xFFFFFFFF) { t.capColor = '#' + [px & 255, (px >> 8) & 255, (px >> 16) & 255].map(v => v.toString(16).padStart(2, '0')).join(''); t.capColorAt = Date.now(); t.capFg = fgNow; t.capTheme = config.theme; } }
      finally { W.ReleaseDC(0, dc); }
      if (px !== 0xFFFFFFFF) checkShownTheme(t, px);
    }
  }
  const r = physicalRect(); if (!r) return sendCapFill(null);
  const s = screen.getDisplayMatching(mainWin.getBounds()).scaleFactor * mainWin.webContents.getZoomFactor();
  const o = { x: r.x, y: r.y }; W.ClientToScreen(hostHwnd, o);     // 显示区左上角在屏幕上的位置
  const q = v => Math.round(v * 100) / 100;
  sendCapFill({ x: q((rc.right - c.cw - o.x) / s), y: q((rc.top - o.y) / s), w: q(c.cw / s), h: q(c.ch / s), color: t.capColor || '#dee1e6' });
}

// ------------------------------------------------------------ AdsPower 客户端：随指挥舱启动、随指挥舱退出
// R66：“电脑上有哪些进程”以前每次都起一个 tasklist（打开 ADS / 比特、藏客户端窗口时每 2.5 秒一次，每次一两百毫秒 CPU），
// 现在直接在指挥舱里读（和后台省电用的同一份，1 秒内共用），进程名是 Unicode，中文程序名也认得出。读不了才退回 tasklist。
async function processList() {
  try { const rows = bgSaver?.snapshot?.(1000); if (Array.isArray(rows) && rows.length) return rows.map(r => ({ pid: r.pid, name: String(r.exe || '').toLowerCase() })); } catch {}
  const out = await run('tasklist', ['/FO', 'CSV', '/NH']);
  const rows = [];
  for (const line of String(out).split(/\r?\n/)) { const m = line.match(/^"([^"]+)","(\d+)"/); if (m) rows.push({ pid: Number(m[2]), name: m[1].toLowerCase() }); }
  return rows;
}
async function adsPids() {
  return (await processList()).filter(r => /^adspower/.test(r.name)).map(r => r.pid);
}
// AdsPower 装在哪：记过的路径 → 正在运行的进程 → 卸载信息 → 常见安装位置。找到就记进 config.json
async function findAdsExe() {
  if (config.adsExe && exists(config.adsExe)) return config.adsExe;
  // R62：输出用 UTF-8（和比特浏览器一样）：AdsPower 装在带中文的路径里时，默认编码读回来是乱码，会以为没装
  const ps = `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$p = Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'AdsPower*' -and $_.ExecutablePath } | Select-Object -First 1 -ExpandProperty ExecutablePath
if ($p) { $p; exit }
$keys = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
foreach ($e in (Get-ItemProperty $keys | Where-Object { $_.DisplayName -like '*AdsPower*' })) {
  if ($e.DisplayIcon) { $i = ($e.DisplayIcon -split ',')[0].Trim('"'); if ($i -like '*.exe' -and (Test-Path -LiteralPath $i)) { $i; exit } }
  if ($e.InstallLocation) { $f = Get-ChildItem -LiteralPath $e.InstallLocation -Filter 'AdsPower*.exe' | Where-Object { $_.Name -notmatch 'uninst' } | Select-Object -First 1; if ($f) { $f.FullName; exit } }
}`;
  const out = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')])).trim().split(/\r?\n/)[0] || '';
  const bases = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  const exe = [out, ...bases.flatMap(b => [path.join(b, 'AdsPower Global', 'AdsPower Global.exe'), path.join(b, 'AdsPower', 'AdsPower.exe')])]
    .find(f => f && /\.exe$/i.test(f) && !/uninst/i.test(f) && exists(f)) || '';
  if (exe && exe !== config.adsExe) { config.adsExe = exe; saveConfig(); log('ads exe', exe); }
  return exe;
}
// 指挥舱启动时：AdsPower 没开就替你打开；主界面一出来就最小化，不挡着指挥舱。
// 等本地接口就绪（最多 90 秒）；20 秒还没就绪多半是要登录，把 AdsPower 窗口亮出来让你登录。
let adsBoot = null, adsLaunchedByCommander = false, adsServiceChild = null, adsServiceOwned = false, adsHiddenLaunchPid = 0;
async function ensureAdsReady(options = {}) {
  if (engines.ads) return;
  if (!adsBoot) adsBoot = (async () => {
    await startAdsWithCommander(options);
    engines.ads = await findAds();
    if (engines.ads) await loadAdsList();
    push();
  })().finally(() => { adsBoot = null; });
  await adsBoot;
}
// 把 AdsPower 主界面压成最小化，持续一段时间（它启动时、启动环境时会自己弹出来好几次）。
// 你自己点了“AdsPower 设置 / 新建环境”、或者要登录时，就不再压。
let adsMinUntil = 0, adsMinBusy = false, adsUserAt = 0, adsLoginWait = false;
async function keepAdsMinimized(ms) {
  if (!W || !adsLaunchedByCommander || adsServiceChild) return;
  adsMinUntil = Math.max(adsMinUntil, Date.now() + ms);
  if (adsMinBusy) return; adsMinBusy = true;
  try {
    let h=0,ownerPid=0,nextNativeLookup=0,nextProcessLookup=0;
    while(Date.now()<adsMinUntil){
      if(Date.now()-adsUserAt<60000||adsLoginWait)break;
      if(h&&(!W.IsWindow(h)||win32.pid(h)!==ownerPid))h=0;
      const now=Date.now();
      if(now>=nextNativeLookup){
        const hint=ownerPid||adsHiddenLaunchPid;
        const candidate=hint>0?await adsClientWindow(true,[hint]):0;
        if(candidate){h=candidate;ownerPid=win32.pid(h);}
        // A launcher may hand off to another process. Broad discovery is rare;
        // the 150ms hide loop must never spawn tasklist for every iteration.
        if(!h&&now>=nextProcessLookup){
          nextProcessLookup=now+2500;
          h=await adsClientWindow(true);ownerPid=h?win32.pid(h):0;
        }
        nextNativeLookup=now+(h?1000:150);
      }
      if(h&&W.IsWindow(h)&&win32.pid(h)===ownerPid){
        guardAdsActivation(h);
        if(W.IsWindowVisible(h)&&!W.IsHungAppWindow(h)){W.ShowWindowAsync(h,0);log('ads hidden to tray');}
      }
      await sleep(150);
    }
  } finally { adsMinBusy=false;releaseAdsActivationGuards(); }
}
async function launchAdsHidden(exe) {
  const helper = path.join(__dirname, 'launch-hidden.ps1');
  const output = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', helper, '-Executable', exe], { env: (typeof helperEnv === 'function' ? helperEnv() : undefined) });
  let info; try { info = JSON.parse(output.trim()); } catch {}
  if (!info || !Number.isInteger(info.pid) || info.pid <= 0) throw new Error('AdsPower 隐藏启动失败，请手动打开 AdsPower 后重试。');
  log('ads hidden launch pid', info.pid);
  return info.pid;
}
// Temporarily inhibit automatic activation of the client, never of browser pages.
const adsActivationGuards = new Map();
function guardAdsActivation(hwnd) {
  if (!W || !adsLaunchedByCommander || adsActivationGuards.has(hwnd)) return;
  const saved = setNoActivate(hwnd);                 // R25：AdsPower 正忙（刚启动）时不去改，下一轮再加
  if (saved) adsActivationGuards.set(hwnd, { pid: saved.pid, noactivate: saved.had });
}
function releaseAdsActivationGuards() {
  for (const [hwnd, saved] of adsActivationGuards) {
    if (!W || !W.IsWindow(hwnd) || win32.pid(hwnd) !== saved.pid) continue;
    if (!saved.noactivate) clearNoActivate(hwnd, saved.pid);   // 正忙：稍后再放开
  }
  adsActivationGuards.clear();
}
// Log only handles, process ids and classes for a bounded startup interval.
function traceStartupForeground() {
  if (!W) return;
  let previous = -1;
  const until = Date.now() + 120000;
  const timer = setInterval(() => {
    if (Date.now() >= until || quitting) { clearInterval(timer); return; }
    const hwnd = Number(W.GetForegroundWindow());
    if (hwnd === previous) return;
    previous = hwnd;
    log('startup foreground', hwnd, 'pid', hwnd ? win32.pid(hwnd) : 0, 'class', hwnd ? win32.cls(hwnd) : 'none');
  }, 100);
  timer.unref();
}
function adsServiceLaunchArgs(key, endpoint) {
  const credential = String(key || '').trim();
  if (!credential) throw new Error('无界面服务需要 API Key，请先在指挥舱设置里填写，不要把 Key 发到聊天中。');
  let port = 50325;
  if (endpoint) {
    let u; try { u = new URL(endpoint); } catch { throw new Error('AdsPower API 地址格式无效。'); }
    if (!['127.0.0.1', 'localhost', 'local.adspower.net', '[::1]'].includes(u.hostname) || u.protocol !== 'http:') throw new Error('无界面服务启动需要本机 HTTP API 地址。');
    port = u.port ? Number(u.port) : 80;
  }
  return ['--headless=true', '--api-key=' + credential, '--api-port=' + port];
}
async function launchAdsService(exe) {
  const args = adsServiceLaunchArgs(config.adsKey, config.adsUrl);
  const child = spawn(exe, args, { cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', () => reject(new Error('AdsPower 无界面服务进程启动失败。')));
  });
  adsServiceChild = child; adsServiceOwned = true;
  child.once('exit', (code, signal) => {
    log('ads service exit', child.pid, 'code', code, 'signal', signal);
    if (adsServiceChild === child) { adsServiceChild = null; engines.ads = false; push(); }
  });
  log('ads service launch pid', child.pid); // Never log argv: it contains the API key.
}
async function startAdsWithCommander(options = {}) {
  if (!IS_WIN) return;
  if ((await adsPids()).length) { findAdsExe().catch(() => {}); return; }   // 已经开着：记下路径，主界面压成最小化
  const exe = await findAdsExe();
  if (!exe) { log('ads exe not found'); return options.quiet ? undefined : toast('没找到 AdsPower 程序，没法自动启动。手动打开一次 AdsPower，下次就能自动启动了。', 'warn'); }
  const service = config.adsServiceMode === true;
  try { if (service) await launchAdsService(exe); else adsHiddenLaunchPid = await launchAdsHidden(exe); }
  catch (e) { log('ads hidden launch failed', e.message); toast(e.message, 'warn'); return; }
  adsLaunchedByCommander = true;
  log('ads launch mode', service ? 'service' : 'gui-hidden'); toast(service ? '正在启动 AdsPower 无界面服务…' : '正在启动 AdsPower…');
  if (!service) keepAdsMinimized(90000);                 // 一出来就最小化，启动期间它再弹出来也压回去
  let askedLogin = false;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    if (service && !adsServiceChild) { toast('ADS 无界面服务已退出，请检查 API Key、服务权限及 ADS 版本；不会自动切回图形客户端。', 'warn'); return; }
    if (await findAds()) {
      engines.ads = true; await loadAdsList(); push(); log('ads ready after', i + 1, 's');
      if (!service && askedLogin) { adsLoginWait = false; keepAdsMinimized(15000); }   // 登录完了：再压回去
      else if (!service) adsMinUntil = Date.now() + 15000;                                 // 就绪后再守 15 秒
      return toast('AdsPower 已就绪。', 'ok');
    }
    if (i === 20 && W && !askedLogin && !options.quiet && !service) {
      askedLogin = true; adsLoginWait = true; releaseAdsActivationGuards();
      const h = await adsClientWindow(true);
      if (h) { W.ShowWindowAsync(h, 9 /* SW_RESTORE */); W.SetForegroundWindow(h); }
      toast('AdsPower 还没就绪，可能需要登录：请在 AdsPower 窗口里登录。', 'warn');
    }
  }
  toast('AdsPower 90 秒内没有就绪，ADS 环境暂时打不开。登录 AdsPower 后在设置里点“重新检测”。', 'warn');
}
// 指挥舱退出时：ADS 环境已经通过接口关好了，再把 AdsPower 客户端退出。
// 只结束 AdsPower 自己的进程（不带 /T）：你在 AdsPower 里另外打开的环境浏览器不会被连带强关。
// 关掉的 ADS 环境，AdsPower 还要把 Cookie、登录状态、缓存保存好（开了云同步还要上传），
// “关闭”指令发出后要过一会儿才做完。以前紧接着就强制结束 AdsPower，环境的登录状态可能没存下来。
// 现在先逐个确认这些环境已经是“已关闭”（最多 15 秒），再多给 2 秒收尾，然后才结束 AdsPower。
// R26：先用“列出这台电脑上开着的所有环境”（/api/v1/browser/local-active）一次问全部。
// 以前一个一个问：AdsPower 接口每秒只让问 1 次，12 个环境问一轮就要 13 秒，15 秒的等待里基本只够问一轮，
// 刚关的那几个还没关完就超时了（日志：ads envs still closing 12 个 → ads quit skipped，AdsPower 一直留在后台）。
// 只有这个接口明确返回成功、并且列表里没有它，才算关好；接口不支持或出错，就退回一个一个问。
let adsLocalActiveFails = 0;
async function adsOpenIds() {
  if (adsLocalActiveFails >= 2) return null;               // 连着两次问不了：当作这个版本不支持，不再问
  try {
    const d = await ads('/api/v1/browser/local-active');
    if (!Array.isArray(d?.list)) throw new Error('unexpected local-active reply');
    adsLocalActiveFails = 0;
    return new Set(d.list.map(x => String(x?.user_id ?? '')).filter(Boolean));
  } catch (e) { if (++adsLocalActiveFails >= 2) log('ads local-active unavailable', e.message); return null; }
}
async function waitAdsEnvsClosed(userIds, limitMs = 15000) {
  const left = new Set(userIds.filter(Boolean).map(String));
  if (!left.size || !engines.ads) return true;
  const until = Date.now() + limitMs;
  while (left.size && Date.now() < until) {
    const open = await adsOpenIds();
    if (open) { for (const id of [...left]) if (!open.has(id)) left.delete(id); if (left.size) await sleep(800); continue; }
    for (const id of [...left]) {
      if (Date.now() >= until) break;
      // 只有明确返回“已关闭”才算关好；查询出错不算（以前出错就当关好了，随后强制结束 AdsPower，环境的登录状态可能还没存完）
      try { const d = await ads('/api/v1/browser/active', { query: { user_id: id } }); if (['inactive', 'closed'].includes(String(d?.status || '').toLowerCase())) left.delete(id); }
      catch {}
    }
    if (left.size) await sleep(800);
  }
  if (left.size) log('ads envs still closing', [...left].join(','));
  return !left.size;
}
async function quitAds(stoppedIds = []) {
  if (!adsLaunchedByCommander) return;
  // 先确认刚关掉的环境都已经保存好、关上了，再结束 AdsPower（无界面服务也一样）。确认不了就让它继续开着，下次正常关。
  if (stoppedIds.length) {
    if (!await waitAdsEnvsClosed(stoppedIds)) { log('ads quit skipped: profile close not confirmed'); return; }
    // R33：环境关上以后 AdsPower 还要在后台存一会儿（上次开着的标签、缓存同步）。以前只等 2 秒就结束它，
    // 存到一半被打断，下次打开标签可能就少了。改成 8 秒（指挥舱窗口这时已经收起来了，你感觉不到；
    // 这期间你再打开指挥舱，它会等这次退出完再自己打开）。
    await sleep(8000);
  }
  // R26：你自己在 AdsPower 里另外开着的环境还在运行：不结束 AdsPower（结束了它，那些环境关的时候就没人保存、同步了）。
  // 问不了（旧版本）就照以前的做法。
  const others = engines.ads ? await adsOpenIds() : null;
  if (others && others.size) { log('ads quit skipped: other environments still running', others.size); return; }
  if (adsServiceOwned) { if (adsServiceChild) await run('taskkill', ['/PID', String(adsServiceChild.pid), '/F'], { timeout: 8000 }); return; }
  const pids = await adsPids(); if (!pids.length) return;
  log('ads quit', pids.join(','));
  await run('taskkill', ['/F', ...pids.flatMap(p => ['/PID', String(p)])], { timeout: 8000 });
}

// 50ms 轮询：只看“待吞并白名单”里的进程号
let scanning = false, parkedSweepAt = -Infinity, revealRetryAt = 0, hostRectAskAt = 0, hostRectAskFor = -1, parkSweepAt = 0, findErrLogged = false;
let pollTick = 0;
// R56c：只记录、不动焦点。左上角小框出现时，你按的键是不是落在了指挥舱自己身上（而不是网页里）：
// 指挥舱收到按键、而且指挥舱里没有任何输入框在用 → 记 'ime typing on commander no-field'（ime = 输入法正在拼字）。
// 小框出现时日志里有这行，就是焦点停在指挥舱上；没有这行，就是焦点在网页里、输入法拿不到光标位置。
let hostTypingAt = 0;
function traceHostTyping(input) {
  try {
    if (input.control || input.alt || input.meta || Date.now() - hostTypingAt < 3000) return;
    hostTypingAt = Date.now();
    const ime = input.key === 'Process' || input.keyCode === 229 ? 'ime' : 'key';
    const t = activeTab(), f = W ? Number((W.foregroundFocus || W.GetFocus)()) : 0;
    const where = !f ? 'none' : f === hostHwnd ? 'frame' : 'ui';
    Promise.resolve(mainWin.webContents.executeJavaScript("(() => { const a = document.activeElement; return !!a && a !== document.body && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); })()", true))
      .then(editing => log('ime typing on commander', editing ? 'in-field' : 'no-field', ime, where, t ? 'tab ' + t.type : 'home', t && t.shellEditing ? 'shell-editing' : ''))
      .catch(() => {});
  } catch {}
}
// R55c：诊断“左上角小拼音框”。指挥舱在前台时，键盘焦点每换一次地方就记一行 focus owner：
// 在浏览器里（browser）、指挥舱自己的界面（commander-ui）、指挥舱窗口框（commander-frame）、还是别的窗口（类名）。
// 小框出现时焦点在哪，导出诊断包一看就知道。只记类名和归属，不记窗口标题。
let focusTraceLast = '', focusTraceCount = 0, focusTraceMinute = 0;
const focusHistory = [];   // R58：体检里看最近几次焦点去了哪
function focusWhere(t) {
  const f = Number((W.foregroundFocus || W.GetFocus)());
  if (!f) return 'none';
  if (f === hostHwnd) return 'commander-frame';
  if (t && focusInsideBrowser(t, f)) return 'browser ' + t.type + ' ' + win32.cls(f);
  if (W.IsChild(hostHwnd, f) && win32.pid(f) === process.pid) return 'commander-ui ' + win32.cls(f);
  return 'other ' + win32.cls(f) + (W.IsChild(hostHwnd, f) ? ' child-of-commander' : '');
}
function focusText(where) {
  if (!where) return '指挥舱不在最前面';
  if (where === 'none') return '没有任何地方拿着键盘';
  if (where === 'commander-frame') return '在指挥舱窗口上（不在任何输入框里）';
  if (where.startsWith('browser ')) return '在网页里（' + ({ chrome: '谷歌分身', ads: 'ADS 环境', bit: '比特环境' }[where.split(' ')[1]] || where.split(' ')[1]) + '）';
  if (where.startsWith('commander-ui')) return '在指挥舱的界面里';
  return '在别的窗口里' + (where.includes('child-of-commander') ? '（嵌在指挥舱里的）' : '');
}
function traceFocusOwner() {
  try {
    if (!W || !hostHwnd || typeof mainWin === 'undefined' || !mainWin || mainWin.isDestroyed()) return;
    const t = activeTab(), fgw = Number(W.GetForegroundWindow());
    if (fgw !== hostHwnd && !(t && t.lifted && fgw === t.hwnd)) { focusTraceLast = ''; return; }
    const where = fgw === hostHwnd ? focusWhere(t) : 'browser ' + t.type + ' lifted';
    if (where === focusTraceLast) return;
    focusTraceLast = where;
    focusHistory.push({ at: Date.now(), where, tab: t ? t.type : '' }); if (focusHistory.length > 12) focusHistory.shift();
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== focusTraceMinute) { focusTraceMinute = minute; focusTraceCount = 0; }
    if (++focusTraceCount <= 30) log('focus owner', where, t && t.shellEditing ? 'shell-editing' : '');
  } catch {}
}
setInterval(async () => {
  if (!W || scanning || !hostHwnd) return;
  // R55：省 CPU。这一圈每 0.05 秒跑一次，要调用二三十次系统接口。你在用别的程序、或者指挥舱最小化着，
  // 而且没有窗口正在打开 / 等着显示时，改成 0.25 秒一次（窗口不会在这时候被挪动，没必要盯这么紧）。
  pollTick++;
  if (pollTick % 5 && typeof mainWin !== 'undefined' && mainWin && typeof mainWin.isFocused === 'function' && !mainWin.isDestroyed() && !pending.length && !awaitingHostRect && !activeTab()?.pendingReveal && (away() || !mainWin.isFocused())) return;
  scanning = true;
  try {
    // 这一轮所有在等窗口的启动，一次扫完（includeHidden：后台恢复的 / 已经藏起来的也算）
    const wanted = new Map();
    // R66：只剩后台恢复的窗口在等（没有你亲手点开的）时，找窗口改成 0.2 秒一次（其它照旧每 0.05 秒）：
    // 恢复十几个窗口时，主线程不用一秒把桌面上所有窗口枚举二十遍。你亲手点开的窗口照旧 0.05 秒找一次，出来得一样快
    const quietOnly = pending.length > 0 && pending.every(p => p.quiet);
    if (!quietOnly || pollTick % 4 === 0)
      for (const p of pending) if (p.pid && !quitting && !(p.nextEmbedTry && Date.now() < p.nextEmbedTry)) wanted.set(p.pid, !!wanted.get(p.pid) || !!p.quiet || !!p.stowed);
    let windows;
    try { windows = win32.mainWindowsOf(wanted); }
    catch (e) { windows = new Map(); if (!findErrLogged) { findErrLogged = true; log('find windows', e.message); } }
    for (const p of [...pending]) {
      if (Date.now() > p.deadline) {
        drop(p);
        if (p.ordinary) {
          toast('普通 Chrome 的窗口没有按时出现。可以检查桌面后重新打开。', 'warn');
          continue;
        }
        // 我们自己启动的 Chrome 窗口一直没出现：把它关掉，别让它在屏幕外隐形地占着这个分身（下次就会提示“已经在别处打开”）
        if (p.type === 'chrome' && p.child && p.child.exitCode === null) {
          const c = p.child;
          p.pipe?.send('Browser.close', {}, 3000).catch(() => {});
          setTimeout(() => { if (c.exitCode === null) { try { c.kill(); log('killed stuck chrome', p.name, c.pid); } catch {} } }, 4000);
        }
        if (p.type === 'bit' && p.bitId) bit.close(p.bitId).catch(() => {});   // 比特环境窗口一直没出现：通过接口关掉，别让它在后台占着
        toast(`「${p.name}」的窗口没有出现，已放弃并关掉它，可以再点一次。`, 'warn');
        continue;
      }
      if (p.type === 'ads' && !p.pid && Date.now() >= p.nextScan) { p.nextScan = Date.now() + 1500; scheduleAdsPid(p); }
      if (p.type === 'bit' && !p.pid && p.pidHint && Date.now() - p.started > 3000) p.pid = p.pidHint;   // 调试连接没给进程号：用比特浏览器返回的
      if (!pending.includes(p) || quitting || !p.pid) continue;
      const h = windows.get(p.pid) || 0;
      if (!h || W.IsHungAppWindow(h)) continue;
      if (p.nextEmbedTry && Date.now() < p.nextEmbedTry) continue;
      try { addTab(p, h); drop(p); }
      catch (e) {
        p.nextEmbedTry = Date.now() + 2000;
        log('pending embed failed', p.type, p.pid, h, e.message);
        if (!p.embedWarned) { p.embedWarned = true; toast(e.message, 'warn'); }
      }
    }
    const tickAt = Date.now(), selected = activeTab();
    const sweepParked = tickAt - parkedSweepAt >= 500;
    if (sweepParked) parkedSweepAt = tickAt;
    let removed = false;
    const gone = [];
    for (const t of [...tabs]) {
      if (!sweepParked && t !== selected && t.parked && !t.deferred) continue;
      if (!W.IsWindow(t.hwnd)) {
        vanish(t, false); removed = true;
        // R66：ADS / 比特的浏览器窗口自己没了（不是在指挥舱里关的）：多半是浏览器崩溃或被客户端关掉，告诉你一声，点左边可以重开
        if (!quitting && (t.type === 'ads' || t.type === 'bit')) { log('browser window gone', t.type); gone.push(t.name || t.type); }
      }
      else if (t.deferred && W.IsWindowVisible(t.hwnd)) W.ShowWindowAsync(t.hwnd, SW.HIDE);
    }
    if (removed) { layout(); push(); }
    // 一次没了好几个（比如退出了 AdsPower 客户端）：合成一条提示
    if (gone.length) toast((gone.length === 1 ? `「${gone[0]}」的窗口` : `「${gone.slice(0, 3).join('」「')}」${gone.length > 3 ? '等 ' + gone.length + ' 个' : ''}窗口`) + '关掉了。如果不是你关的，可能是浏览器崩溃了，在左边点它可以重新打开。', 'warn');
    traceFocusOwner();
    if (typeof imeLiftTick === 'function') imeLiftTick();   // R59
    updateCaption();
    clearHoverWhenInBrowser();
    retryNoActivate();
    checkStuckNoActivate();
    const t = activeTab();
    if (t && !overlay && !themeSyncBusy && !away()) {
      const now = Date.now();
      if (awaitingHostRect) {
        // R14：界面迟迟没报显示区位置（那一次状态推送被跳过等）：再推一次状态让界面重报，不用你去点
        if (now - awaitingHostRectAt > 700 && now - hostRectAskAt > 700) {
          hostRectAskAt = now;
          if (hostRectAskFor !== hostLayoutEpoch) { hostRectAskFor = hostLayoutEpoch; log('host rect re-ask'); }
          push();
        }
      } else if (W.IsHungAppWindow(t.hwnd)) {
        // 浏览器正忙（系统判定为无响应）：先不动它，缓过来以后下面会自己补上
      } else if (t.deferred || t.parked || (t.pendingReveal && now - (t.pendingRevealAt || 0) > 700)) {
        // R14：该显示却还没显示（点的时候浏览器正忙被拒绝嵌入、放置请求被作废）：自己再摆一次。
        // 以前这种情况会一直停在“窗口载入中”，要再点一次或改一下窗口大小才出来。R16：忙着的按退避间隔再试
        if (now - revealRetryAt > 250 && now >= (t.busyUntil || 0)) { revealRetryAt = now; layout(); }
      } else if (t.mode === 'dock') keepDocked(t);
      else {
        // 界面层偶尔会盖到嵌入窗口上面（点击落到界面上、网页没反应）：发现不在最上层就提回来
        // R59d：浮起来的（独立窗口）不能这样提：提它会连指挥舱一起提到所有程序最上面——你在任务栏点别的程序，指挥舱又盖回来
        if (!t.lifted && !t.liftBusy && Number(W.GetWindow(hostHwnd, GW_CHILD)) !== t.hwnd) win32.raise(t.hwnd);
        keepEmbedded(t);
      }
    }
    // R16：切走时正忙、没停放成的后台窗口，每 0.5 秒补一次（挂在指挥舱下面会和指挥舱共用输入队列，它卡指挥舱也卡）
    if (!themeSyncBusy && Date.now() - parkSweepAt > 500) {
      parkSweepAt = Date.now();
      const pendingPark = tabs.find(x => x !== t && x.parkPending && !x.parked && !x.deferred && !(x.parkRetryAt > parkSweepAt) && W.IsWindow(x.hwnd));
      if (pendingPark) parkTab(pendingPark);
    }
  } catch (e) { log('poll', e.stack || e.message); }
  scanning = false;
}, 50);

// ------------------------------------------------------------ 捕获外部窗口（用户亲手勾选）
async function captureList() {
  if (!W) return [];
  const names = new Map((await processList()).map(r => [r.pid, r.name]));
  const managed = new Set(tabs.map(t => t.hwnd));
  return win32.topWindows()
    .filter(h => !managed.has(h) && h !== hostHwnd)
    .map(h => ({ hwnd: h, title: win32.title(h), proc: names.get(win32.pid(h)) || '' }))
    .filter(x => x.proc === 'chrome.exe' || x.proc === 'sunbrowser.exe');
}

// ------------------------------------------------------------ 窗口
let browserDragGuard = null, dragGuardRestarts = [];
// 标签栏手势开始时焦点交给了指挥舱（由它移动窗口）：结束 / 取消后还给浏览器，不然接下来打的字进了指挥舱界面
let gestureHwnd = 0;
function refocusAfterGesture() {
  const hwnd = gestureHwnd; gestureHwnd = 0;
  const t = activeTab();
  if (t && t.hwnd === hwnd) setTimeout(() => { if (activeTab() === t) activate(t); }, 0);
}
function returnPageFocus(t, intent, afterToolbar = false) {
  if (!intent || t.pagePointer !== intent || intent.epoch !== selectionEpoch || activeTab() !== t ||
      t.navActive !== intent.target || t.addressEditing || t.shellEditing || t.mode !== 'child' || t.parked || t.deferred ||
      !W?.GetFocus || quitting || overlay || themeSyncBusy || away() ||
      Number(W.GetParent(t.hwnd)) !== hostHwnd || !W.IsWindowVisible(t.hwnd)) return false;
  const fg = Number(W.GetForegroundWindow());
  if (fg !== hostHwnd && fg !== t.hwnd) return false;
  const focused = () => Number((W.foregroundFocus || W.GetFocus)());
  const before = focused();
  if (focusInsideBrowser(t, before)) {
    const target = win32.inputTarget?.(t, before) || before;
    if (target !== before) {
      if (!responsive(t.hwnd, 25) || focused() !== before || Number(W.GetForegroundWindow()) !== fg) return false;
      W.SetFocus(target);
      if (focused() !== target) return false;
    }
    intent.focus = target; return true;
  }
  if (fg !== hostHwnd) return false;
  if (before && before !== hostHwnd && !(W.IsChild(hostHwnd, before) && win32.pid(before) === process.pid)) return false;
  const point = {};
  if (!afterToolbar && (!W.GetCursorPos(point) || !ownsPoint(t, point.x, point.y))) return false;
  if (!responsive(t.hwnd, 25)) return false;
  const remembered = t.editorFocus;
  const saved = intent.focus || (remembered && remembered.target === t.navActive && win32.pid(remembered.hwnd) === remembered.pid ? remembered.hwnd : 0);
  if (saved && saved !== t.hwnd && W.IsWindow(saved) && W.IsWindowVisible(saved) && W.IsChild(t.hwnd, saved)) W.SetFocus(win32.inputTarget?.(t, saved) || saved);
  else win32.focus(t.hwnd);
  const actual = focused();
  if (!focusInsideBrowser(t, actual) || (win32.inputTarget?.(t, actual) || actual) !== actual) { noteInputShortcut(t, 'page-focus-unavailable'); return false; }
  intent.focus = actual;
  return true;
}
function onBrowserPointer(t, point, at, retry = true) {
  if (activeTab() !== t || t.mode !== 'child' || overlay || themeSyncBusy || away() || t.deferred || t.parked ||
      at < (t.shellIntentAt || 0) || at < (t.pagePointer?.at || 0) || at < (t.pickedAt || 0) || Date.now() - at > 1200) return;
  const fg = Number(W.GetForegroundWindow());
  if (fg !== hostHwnd && fg !== t.hwnd) {
    // The physical click can be received before Windows activates the host.
    if (retry) setTimeout(() => onBrowserPointer(t, point, at, false), 40);
    return;
  }
  if (!ownsPoint(t, point.x, point.y)) return;
  t.addressEditing = false; t.shellEditing = false;
  const intent = { epoch:selectionEpoch, target:t.navActive, focus:0, at };
  t.pagePointer = intent;
  clearTimeout(t.inputWakeTimer);
  mainWin.webContents.send('pagePointer', {tabId:t.id, epoch:hostLayoutEpoch, at});
  const settle = again => {
    if (intent !== t.pagePointer || activeTab() !== t || intent.epoch !== selectionEpoch) return;
    const before = Number((W.foregroundFocus || W.GetFocus)());
    if (returnPageFocus(t, intent)) {
      if (intent.focus && W.IsWindow(intent.focus)) t.editorFocus = {target:t.navActive, hwnd:intent.focus, pid:win32.pid(intent.focus)};
      // Native mouse dispatch already established keyboard focus. A second activation
      // here can interrupt text selection, clipboard shortcuts or an IME composition.
      if (!focusInsideBrowser(t, before) && !(W.GetAsyncKeyState(1) & 0x8000) &&
          Number(W.GetForegroundWindow()) === hostHwnd) markActive(t);
    } else if (again) setTimeout(() => settle(false), 120);
  };
  setTimeout(() => settle(true), 30);
}
function startBrowserDragGuard() {
  if (!IS_WIN || !W || !hostHwnd || browserDragGuard) return;
  const helper = path.join(__dirname, 'lock-browser-drag.ps1');
  let ready = false, buffer = '';
  const clearGesture = () => windowGroup?.cancel();
  const handleGesture = line => {
    let match = /^BEGIN (\d+) (2|1[0-7]) (-?\d+) (-?\d+)$/.exec(line);
    if (match) {
      const hwnd = Number(match[1]), tab = activeTab();
      if (!windowGroup || themeSyncBusy || away() || !tab || tab.hwnd !== hwnd || !W.IsWindow(hwnd)) return;
      const rc = {}; W.GetWindowRect(hostHwnd, rc);
      const minimum = mainWin.getMinimumSize(), scale = screen.getDisplayMatching(mainWin.getBounds()).scaleFactor;
      const accepted = windowGroup.begin({ hwnd, pid: win32.pid(hwnd) },
        { x: rc.left, y: rc.top, w: rc.right-rc.left, h: rc.bottom-rc.top },
        { x: Number(match[3]), y: Number(match[4]) }, Number(match[2]),
        { w: Math.round(minimum[0]*scale), h: Math.round(minimum[1]*scale) });
      if (accepted) { try { hostGestureStart('guard'); } catch {} mainWin.focus(); gestureHwnd = hwnd; log('host gesture begin', hwnd, match[2]); }   // R59：拖浏览器标题栏带着指挥舱走时也用截图
      return;
    }
    match = /^(POINT|END) (-?\d+) (-?\d+)$/.exec(line);
    if (match && windowGroup) {
      const point = { x: Number(match[2]), y: Number(match[3]) };
      if (match[1] === 'END') { if (windowGroup.end(point)) log('host gesture end'); try { hostGestureEnd(); } catch {} refocusAfterGesture(); }
      else windowGroup.point(point);
    } else if (line === 'CANCEL') { clearGesture(); try { hostGestureEnd(); } catch {} refocusAfterGesture(); }
  };
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', helper, '-OwnerPid', String(process.pid), '-HostWindow', String(hostHwnd)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: (typeof helperEnv === 'function' ? helperEnv() : undefined) });
  browserDragGuard = child;
  child.stdout.setEncoding?.('utf8');
  const timeout = setTimeout(() => {
    if (!ready && browserDragGuard === child) { log('drag guard not ready'); child.kill(); }
  }, 20000);
  child.stdout.on('data', chunk => {
    buffer += chunk.toString('utf8');
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
      if (line === 'READY') { ready = true; clearTimeout(timeout); log('drag guard ready'); }
      else if (/^(BEGIN|POINT|END|CANCEL)( |$)/.test(line)) { try { handleGesture(line); } catch (e) { clearGesture(); log('host gesture error', e.message); } }
      else if (/^MINPRESS \d+$/.test(line)) {
        const t = activeTab();
        if (t?.hwnd === Number(line.slice(9)) && !overlay && !away()) {
          t.nativeMinEpoch = selectionEpoch; t.nativeMinUntil = Date.now() + 1500;
        }
      }
      else if (line.startsWith('INPUTSTATE ')) observeBrowserInputState(line);
      else if (line.startsWith('INPUTCHORD ')) observeInputShortcut(line);
      else if (line === 'INPUTREADY') log('input shortcut observer ready');
      else if (line.startsWith('FOCUS ')) {
        const hit = /^FOCUS (\d+) (-?\d+) (-?\d+) (\d+)$/.exec(line), t = activeTab();
        if (hit && t && t.hwnd === Number(hit[1])) onBrowserPointer(t, {x:Number(hit[2]), y:Number(hit[3])}, Number(hit[4]));
      }
      else if (line.startsWith('ERROR')) log('drag guard native error', line.slice(5, 205));
    }
    if (buffer.length > 4096) buffer = '';
  });
  child.once('error', e => { clearGesture(); clearTimeout(timeout); if (browserDragGuard === child) browserDragGuard = null; log('drag guard launch error', e.code || 'unknown'); });
  child.once('exit', code => {
    clearGesture(); clearTimeout(timeout);
    const mine = browserDragGuard === child;           // stopBrowserDragGuard() 主动停的不算意外
    if (mine) browserDragGuard = null;
    log('drag guard exit', code);
    if (quitting || !mine) return;
    // R16：意外退出（被杀毒软件拦了一下、PowerShell 崩了）先自己重启，10 分钟内重启 3 次都不行才提示
    const now = Date.now(); dragGuardRestarts = dragGuardRestarts.filter(x => now - x < 600000);
    if (dragGuardRestarts.length < 3) {
      dragGuardRestarts.push(now);
      const delay = 3000 * dragGuardRestarts.length;
      log('drag guard restart in', delay);
      setTimeout(() => { if (!quitting && !browserDragGuard) startBrowserDragGuard(); }, delay).unref?.();
      return;
    }
    toast(ready ? '浏览器拖动/缩放联动已停止，当前仍使用位置恢复。' : '浏览器拖动/缩放联动未启动，当前仍使用位置恢复。请发送日志排查。', 'warn');
  });
}
function stopBrowserDragGuard() {
  const child = browserDragGuard; browserDragGuard = null;
  if (child) { try { child.kill(); } catch {} }
}
function createWindow() {
  // R56：第一次打开的大小按屏幕来定。以前固定 1440×900，在小笔记本上和全屏差不多；现在取屏幕可用区域的 75%（最大 1440×900、最小 960×640），居中
  const wa = (() => { try { return screen.getPrimaryDisplay().workArea; } catch { return { width: 1920, height: 1040 }; } })();
  const startW = Math.max(Math.min(960, wa.width), Math.min(1440, Math.round(wa.width * 0.75)));
  const startH = Math.max(Math.min(640, wa.height), Math.min(900, Math.round(wa.height * 0.75)));
  mainWin = new BrowserWindow({
    width: startW, height: startH, center: true, minWidth: 520, minHeight: 360, frame: false, show: false,
    backgroundColor: config.theme === 'dark' ? '#02050d' : '#e8eef7', title: 'Beyond 出海指挥舱', icon: path.join(__dirname, 'ui', IS_WIN ? 'icon.ico' : 'icon.png'),   // R21：Windows 用多尺寸图标，任务栏、标题栏各取正好的尺寸
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },   // R66：界面里只有搜索框、地址栏，不需要拼写检查（省掉加载 / 下载词典）
  });
  mainWin.loadFile(path.join(__dirname, 'ui', 'index.html'));
  mainWin.once('ready-to-show', () => { if (!workspaceTray.hidden()) mainWin.showInactive(); });
  const hb = mainWin.getNativeWindowHandle();
  mainWin.on('focus', () => mainWin.flashFrame(false));
  hostHwnd = hb.length >= 8 ? Number(hb.readBigUInt64LE(0)) : hb.readUInt32LE(0);
  if (IS_WIN && mainWin.hookWindowMessage && W?.GetFocus) mainWin.hookWindowMessage(0x0051 /* WM_INPUTLANGCHANGE */, (_w, layout) => {
    if (!layout || layout.length < 2 || (layout.readUInt16LE(0) & 0x03ff) !== 4) return;
    const t = activeTab();
    const focus = Number((W.foregroundFocus || W.GetFocus)());
    if (t?.mode === 'child' && focusInsideBrowser(t, focus)) {
      if (layout.length >= 4) t.inputLayoutNotice = { layout: layout.readUInt32LE(0), at: Date.now() };
      queueInputModeWake(t, focus);
    }
  });
  // 拖动、改大小时这些事件一秒几十个：同一轮里只排一次 layout
  let layoutQueued = false;
  const scheduleLayout = () => { if (layoutQueued) return; layoutQueued = true; setTimeout(() => { layoutQueued = false; layout(); }, 0); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'restore', 'minimize', 'show']) mainWin.on(ev, scheduleLayout);
  // R59：拖动 / 缩放指挥舱时用截图代替浏览器（见 hostGestureStart）
  for (const ev of ['will-move', 'will-resize']) mainWin.on(ev, () => { try { if (!hostGesture) hostGestureStart(); } catch (e) { log('ime lift gesture', e.message); } });
  for (const ev of ['moved', 'resized']) mainWin.on(ev, () => { try { hostGestureEnd(); } catch {} });
  // R59e：鼠标一按住标题栏 / 边框（系统开始“移动 / 改大小”）就盖上加载动画，松手才撤掉——不等真的动起来
  try {
    mainWin.hookWindowMessage(0x0231 /* WM_ENTERSIZEMOVE */, () => { try { hostGestureStart('press'); } catch (e) { log('ime lift gesture', e.message); } });
    mainWin.hookWindowMessage(0x0232 /* WM_EXITSIZEMOVE */, () => { try { hostGestureEnd(); } catch {} });
  } catch (e) { log('ime lift hook', e.message); }
  let repaintTimer = 0;   // 改完主窗口大小后，让停靠的窗口整块重画一次
  mainWin.on('resize', () => { clearTimeout(repaintTimer); repaintTimer = setTimeout(() => repaint(activeTab()), 350); });
  screen.on('display-metrics-changed', () => setTimeout(layout, 200));
  mainWin.on('focus', () => {
    const tab = activeTab(), epoch = selectionEpoch;
    setTimeout(() => {
      if (!tab || activeTab() !== tab || epoch !== selectionEpoch || Date.now() - (tab.returnedFocusAt || 0) < 300) return;
      refocus();
    }, 0);
  });
  mainWin.webContents.on('before-input-event', (_e, input) => { if (input && input.type === 'keyDown') { hostKeyAt = Date.now(); traceHostTyping(input); } });   // R36：见 ensureInputWake
  mainWin.webContents.on('did-finish-load', () => {
    const t = activeTab(); if (t) t.addressEditing = false;
    navSent = '';
    try { mainWin.webContents.send('maximized', mainWin.isMaximized()); } catch {} });   // R51：界面按这个决定要不要画外圈玻璃边
  const sendMax = () => { try { mainWin.webContents.send('maximized', mainWin.isMaximized() || mainWin.isFullScreen()); } catch {} };
  for (const ev of ['maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) mainWin.on(ev, sendMax);
  mainWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  // 关窗口（含 Alt+F4、任务栏关闭）先让界面弹确认
  mainWin.on('close', e => { if (!quitting) { e.preventDefault(); if (mainWin.isMinimized()) mainWin.restore(); mainWin.webContents.send('askQuit'); } });
  mainWin.on('session-end', () => shutdown());   // Windows 关机 / 注销：不弹确认，直接收尾
  // R16：界面进程崩了（显卡驱动、内存不够等）：以前左边整块变白，只能重开指挥舱。现在自动重载界面，浏览器不受影响
  let uiCrashes = [];
  mainWin.webContents.on('render-process-gone', (_e, d) => {
    log('ui process gone', d && d.reason, d && d.exitCode);
    if (quitting || mainWin.isDestroyed() || (d && d.reason === 'clean-exit')) return;
    modalOverlay = false; overlay = appLock.locked;  // 崩溃前开着弹窗的话，主进程会一直以为界面盖着浏览器（锁着的仍然锁着）
    const now = Date.now(); uiCrashes = uiCrashes.filter(x => now - x < 300000);
    if (uiCrashes.length >= 3) { log('ui reload gave up'); return; }
    uiCrashes.push(now);
    setTimeout(() => { if (!quitting && !mainWin.isDestroyed()) { log('ui reload'); hostLayoutEpoch++; awaitingHostRect = !!activeTab(); awaitingHostRectAt = Date.now(); mainWin.webContents.reload(); } }, 400 * uiCrashes.length);
  });
  mainWin.webContents.on('unresponsive', () => log('ui unresponsive'));
  mainWin.webContents.on('responsive', () => log('ui responsive again'));
}
// R52c：不做窗口圆角（你说不要了）。窗口保持直角，只在非最大化时画一圈玻璃边（界面里画，见 glass.css）。
let quitting = false;
// 退出：先把窗口藏起来（你这边马上就“关掉了”），关浏览器、关 ADS 环境、关 AdsPower 在后台做。
// 以前是一个一个按顺序关、窗口一直挂着：每个 Chrome 最多等 8 秒，每个 ADS 环境 AdsPower 接口限速 1 秒多，开多了要等很久，看着像卡死。
// 现在 Chrome 分身同时关；ADS 环境接口只让一秒一次，只能排队，但和 Chrome 同时进行；最多 30 秒，到点直接退出。
let relaunchAfterQuit = false, pendingRestore = '';
function finishExit() {
  stopBrowserDragGuard();
  for (const t of tabs) { try { if (t.lifted && !W.IsHungAppWindow(t.hwnd)) lowerNow(t, 'quit'); } catch {} }   // R59；R66：卡死的不等它，免得退出也卡住
  try { bgSaver?.restoreAll(); } catch {}   // R55：浏览器可能比指挥舱活得久：把降下来的优先级都恢复

  try { if (navDirty && !pendingRestore) saveConfig(); } catch {}         // 还没来得及在后台写的“当前窗口 / 打开的窗口”记录；R51：刚从备份恢复的不覆盖
  flushLogSync();
  try { fs.unlinkSync(PID_FILE); } catch {}
  const crmSaved = flushCrm(true);
  if (!crmSaved) dialog.showErrorBox('客户跟进未能保存', '最后一次写入磁盘失败。请检查设备剩余空间和程序目录权限。' + (pendingRestore ? '本次备份恢复已取消。' : ''));
  if (crmSaved && pendingRestore) { try { const r = maint.restoreBackup(ROOT, pendingRestore); log('backup restored', pendingRestore, r.restored, 'saved current as', path.basename(r.before)); } catch (e) { log('backup restore failed', e.message); dialog.showErrorBox('备份恢复失败', e.message); } flushLogSync(); }
  if (relaunchAfterQuit) app.relaunch();             // 收尾时你又点开了指挥舱：收完重新打开
  app.exit(0);
}
async function shutdown() {
  if (quitting) return; quitting = true;
  workspaceTray.dispose();
  for (const p of pending) p.finishRestore?.();
  windowGroup?.setMode('closed'); placementQueue?.clear();
  themeCurtain?.destroy();
  abortThemePreps('quitting'); themePrep.clear(); clearTimeout(themePrepTimer); themePrepTimer = null;   // R25
  stopBrowserDragGuard();
  hyStop();   // R38
  try { if (mainWin && !mainWin.isDestroyed()) mainWin.hide(); } catch {}
  const hardStop = setTimeout(() => { log('shutdown: 45s, exit anyway'); finishExit(); }, 45000);
  const isAds = x => x.type === 'ads', isBit = x => x.type === 'bit';
  const stoppedAds = [...tabs.filter(isAds).map(t => t.userId), ...pending.filter(isAds).map(p => p.userId)];
  const stoppedBit = [...tabs.filter(isBit).map(t => t.bitId), ...pending.filter(isBit).map(p => p.bitId)];
  await Promise.all([
    Promise.all(tabs.filter(t => !isAds(t)).map(t => closeTab(t, false).catch(() => {}))),   // 谷歌分身、比特环境：同时关
    Promise.all(pending.filter(isBit).map(p => bit.close(p.bitId).catch(() => {}))),
    Promise.all(pending.filter(p => p.type === 'chrome').map(async p => {
      if (!p.ordinary) return p.pipe?.send('Browser.close', {}, 5000).catch(() => {});
      for (let attempt = 0; W && p.child?.exitCode === null && attempt < 20; attempt++) {
        const hwnd = win32.mainWindowOf(p.pid, true);
        if (hwnd && win32.pid(hwnd) === p.pid) { win32.close(hwnd); return; }
        await sleep(150);
      }
    })),
    (async () => {                                   // ADS：嵌好的和还在打开的，排一队（接口限速）
      for (const t of tabs.filter(isAds)) await closeTab(t, false).catch(() => {});
      for (const p of pending.filter(isAds)) await ads('/api/v1/browser/stop', { query: { user_id: p.userId } }).catch(() => {});
    })(),
  ]);
  await Promise.all([
    quitAds(stoppedAds).catch(e => log('ads quit', e.message)),
    quitBit(stoppedBit).catch(e => log('bit quit', e.message)),   // 比特浏览器随指挥舱退出（同样先等环境把数据存好）
  ]);     // AdsPower 随指挥舱退出（先等环境把数据存好）
  clearTimeout(hardStop);
  await navSaver.flush().catch(e => log('config idle save', e.message));
  await logWriting?.catch(() => {});
  finishExit();
}

// ------------------------------------------------------------ IPC
// R24：锁着时只认这几件事（界面报位置、未读角标、窗口按钮、解锁）；别的请求一律不做，也不提示
const LOCK_OK = new Set(['state', 'hostRect', 'overlay', 'setBadge', 'themePainted', 'win', 'quit', 'unlock', 'lockNow', 'refresh']);
const h = (name, fn) => ipcMain.handle(name, async (_e, ...a) => { if (appLock.locked && !LOCK_OK.has(name)) return null; try { return await fn(...a); } catch (e) { log(name, e.stack || e.message); toast(e.message || String(e), 'warn'); return null; } });
const setNote = (key, note) => { if (!isWsKey(key)) return; if (note) config.notes[key] = String(note).slice(0, 80); else delete config.notes[key]; saveConfig(); push(); };
h('state', notify => { if (notify === true) { push(); return; } return snapshot(); });
h('refresh', () => refreshEngines());
// 点“添加窗口”时顺手再查一次：指挥舱开着的时候新装了 AdsPower / 比特浏览器，不用重启、也不用去设置里点“重新检测”
h('detectInstalled', async () => {
  const [adsOk, bitOk] = await Promise.all([engines.ads || findAds().catch(() => false), engines.bit || bit.find().catch(() => false)]);
  const newlyAds = !engines.ads && adsOk, newlyBit = !engines.bit && bitOk;
  engines.ads = !!adsOk; engines.bit = !!bitOk;
  if (newlyAds) await loadAdsList();
  if (newlyBit) await loadBitList();
  await detectInstalled();
  push();
  return { ads: engines.ads || engines.adsInstalled, bit: engines.bit || engines.bitInstalled };
});
h('hostRect', r => {
  if (!r || r.epoch !== hostLayoutEpoch || r.activeId !== activeId || ![r.x,r.y,r.w,r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0) return;
  // 界面每重画一次都会报一次显示区位置（来一条新消息就重画一次）。位置没变、窗口也都在该在的状态时，
  // 不再重新摆一遍窗口：以前每次都要给浏览器发一次 SetWindowPos，再强制读一次屏幕像素。
  if (!awaitingHostRect && sameRect(hostRect, r) && layoutSettled()) return;
  const switched = awaitingHostRect;
  hostRect = r; awaitingHostRect = false; layout();
  if (switched) navSoon(0);
});
function sameRect(a, b) { return !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h; }
function layoutSettled() {
  if (!W || themeSyncBusy || overlay || away()) return false;
  const t = activeTab();
  if (tabs.some(x => x !== t && W.IsWindowVisible(x.hwnd))) return false;
  return !t || (!t.pendingReveal && !t.parked && !t.deferred && W.IsWindowVisible(t.hwnd));
}
h('hyInstall', () => { hyInstall(); return hyState(); });
h('hyInstallRuntime', () => { hyInstallRuntime(); return hyState(); });   // R61   // 不等下载完，进度通过状态推送
h('hyCancel', () => hyCancel());
h('hyRemove', () => hyRemove());
// R49：AdsPower、比特浏览器自己的程序图标（从装在这台电脑上的程序里取，不是我们画的），给“新建 / 添加环境”按钮用
const appIconCache = new Map();
async function appIconOf(exe) {
  if (!exe || !exists(exe)) return '';
  if (appIconCache.has(exe)) return appIconCache.get(exe);
  let url = '';
  try { const img = await nativeImage.createThumbnailFromPath(exe, { width: 96, height: 96 }); if (img && !img.isEmpty()) url = img.toDataURL(); } catch {}
  if (!url) try { const img = await app.getFileIcon(exe, { size: 'large' }); if (img && !img.isEmpty()) url = img.toDataURL(); } catch {}
  appIconCache.set(exe, url); return url;
}
h('appIcons', async () => {
  const adsExe = config.adsExe && exists(config.adsExe) ? config.adsExe : await findAdsExe().catch(() => '');
  const bitExe = config.bitExe && exists(config.bitExe) ? config.bitExe : await bit.findExe().catch(() => '');
  const [ads, bitIcon] = await Promise.all([appIconOf(adsExe), appIconOf(bitExe)]);
  return { ads, bit: bitIcon };
});
h('inputOwner', (action, id, epoch, at) => {
  const t = activeTab();
  if (!t || t.id !== id || hostLayoutEpoch !== epoch) return false;
  if (action === 'endEdit') { t.shellEditing = false; return true; }
  if (action === 'shell' || action === 'edit') {
    const received = Date.now();
    const when = Number.isSafeInteger(at) ? Math.min(at, received) : received;
    if (when < (t.pagePointer?.at || 0)) return false;
    t.shellIntentAt = Math.max(when, t.shellIntentAt || 0);
    t.shellEditing = action === 'edit'; t.pagePointer = null; clearTimeout(t.inputWakeTimer); return true;
  }
  if (action === 'toolbar') {
    if (t.addressEditing || t.shellEditing || overlay || away() || t.mode !== 'child') return false;
    const intent = t.pagePointer || {epoch:selectionEpoch, target:t.navActive, focus:0};
    t.pagePointer = intent;
    return returnPageFocus(t, intent, true);
  }
  return action === 'page' && returnPageFocus(t, t.pagePointer);
});
h('repairChatInput', id => {
  const t = activeTab();
  if (!W?.GetFocus || !t || t.id !== id || t.mode !== 'child' || overlay || themeSyncBusy ||
      t.parked || t.deferred || Number(W.GetForegroundWindow()) !== hostHwnd ||
      !W.IsWindowVisible(t.hwnd) || Number(W.GetParent(t.hwnd)) !== hostHwnd) {
    toast('请先回到这个聊天窗口，再恢复输入法。', 'warn'); return false;
  }
  if (!focusInsideBrowser(t, Number((W.foregroundFocus || W.GetFocus)()))) {
    if (!responsive(t.hwnd, 40)) { toast('浏览器正在忙，请稍后再试。', 'warn'); return false; }
    W.SetFocus(t.hwnd);  // Explicit request from this tab's menu only.
  }
  const focus = Number((W.foregroundFocus || W.GetFocus)());
  if (!focusInsideBrowser(t, focus)) { toast('未能连接网页输入框，请点回聊天输入框。', 'warn'); return false; }
  queueInputModeWake(t, focus, false, true); return true;
});
h('nav', (kind, arg) => navAction(String(kind || ''), arg).catch(e => { log('own bar', kind, e.message); toast('操作没成功：' + e.message, 'warn'); return false; }));   // R42
h('overlay', on => { const was = overlay; modalOverlay = !!on; overlay = modalOverlay || appLock.locked; layout(); if (was && !overlay) refocusSoon(); });
h('lockNow', () => appLock.lockNow('manual'));
h('unlock', pin => appLock.unlock(String(pin ?? '')));
h('setLockPin', (pin, current) => { try { appLock.setPin(String(pin ?? ''), String(current ?? '')); } catch (e) { return { ok: false, error: e.message }; } push(); return { ok: true }; });
h('clearLock', current => { try { appLock.clear(String(current ?? '')); } catch (e) { return { ok: false, error: e.message }; } push(); return { ok: true }; });
h('setLockAuto', min => { appLock.setAuto(min); push(); return appLock.info(); });
h('setRoundWindow', on => { config.roundWindow = !!on; saveConfig(); push(); });   // R52c：只管要不要那圈玻璃边
h('setCompatDisplay', on => { config.compatDisplay = !!on; saveConfig(); log('compat display set', !!on); push(); return true; });   // R63：下次启动生效
h('restartCommander', () => { log('restart requested'); setTimeout(() => { relaunchAfterQuit = true; shutdown(); }, 300); return true; });
h('setLockOnSystem', on => { appLock.setOnSystem(on); push(); return appLock.info(); });
h('select', id => select(id, true, sendSelection));
// R64：鼠标在左边某个窗口上停一下（还没点），先把它从后台省电 / 冻结里叫醒：点下去时它已经是全速的，切过去不再顿一下。
// 只是提前做“切过去时本来就要做的那一步”；没点的话，15 秒后照常回到省电。
h('prewarm', id => {
  const t = tabs.find(x => x.id === id);
  if (!t || quitting || t === activeTab() || !['chrome', 'ads', 'bit'].includes(t.type)) return false;
  if (Date.now() - (t.prewarmAt || 0) < 5000) return true;
  t.prewarmAt = Date.now();
  try { bgSaver?.wake(t); } catch {}
  if (t.frozen && typeof setFrozen === 'function') setFrozen(t, false).catch?.(() => {});
  return true;
});
h('closeTab', id => { const t = tabs.find(x => x.id === id); return t && closeTab(t, true); });
h('openWs', key => {
  key = String(key || '');
  if (key.startsWith('chrome:')) { const n = listProfiles().find(x => 'chrome:' + x.toLowerCase() === key); return n ? openChrome(n) : toast('找不到这个分身。', 'warn'); }
  if (key.startsWith('ads:')) { const a = config.adsWorkspaces.find(x => 'ads:' + x.userId === key); return a ? openAds(a.userId, a.name || ('环境 ' + a.serial)) : null; }
  if (key.startsWith('bit:')) { const b = config.bitWorkspaces.find(x => 'bit:' + x.id === key); return b ? openBit(b.id, b.name || ('比特环境 ' + b.seq)) : null; }
});
h('closeWs', key => { const t = tabs.find(x => x.key === String(key)); return t && closeTab(t, true); });
function setOrdinaryChrome(key, on) {
  const before = config.ordinaryChrome;
  config.ordinaryChrome = before.filter(k => k !== key);
  if (on) config.ordinaryChrome.push(key);
  try { saveConfig(); } catch (error) { config.ordinaryChrome = before; throw error; }
  push();
}
h('setOrdinaryChrome', (key, on) => {
  if (typeof on !== 'boolean' || !listProfiles().some(n => 'chrome:' + n.toLowerCase() === key)) throw new Error('找不到这个谷歌分身。');
  if (tabs.some(t => t.key === key) || pending.some(p => p.key === key)) throw new Error('请先关闭这个分身，再切换打开方式。');
  setOrdinaryChrome(key, on); return true;
});
// Both URLs are selected here. The renderer cannot supply a URL, executable or profile path.
async function openOrdinaryPage(t, url) {
  if (!t.ordinary || !W?.IsWindow(t.hwnd) || win32.pid(t.hwnd) !== t.windowPid || t.child?.exitCode !== null) throw new Error('窗口已关闭，请重新打开分身。');
  const { executable, dir } = t.launchRecord;
  const opener = spawn(executable, [`--user-data-dir=${dir}`, url], { stdio: 'ignore', windowsHide: true });
  await new Promise((resolve, reject) => { opener.once('spawn', resolve); opener.once('error', reject); });
}
h('copyPatchFolder', async key => {
  if (!fs.existsSync(path.join(PATCH_DIR, 'manifest.json'))) throw new Error('缺少 Beyond 扩展文件，请重新安装完整包。');
  clipboard.writeText(PATCH_DIR);
  const t = tabs.find(item => item.key === key && item.ordinary);
  if (t && !quitting) {
    select(t.id, true);
    try { await openOrdinaryPage(t, 'chrome://extensions/'); return { copied: true, requested: true }; } catch {}
  }
  return { copied: true, requested: false };
});
h('newChrome', (name, note) => {
  name = String(name || '').trim();
  if (!validName(name)) return toast('名称不能为空，也不能包含 \\ / : * ? " < > | 这些字符。', 'warn');
  if (!engines.chrome) return toast('这台电脑没有检测到谷歌 Chrome。', 'warn');
  profileDirs.create(profilesRoot(), name, DEFAULT_PROFILES);
  profileListing = null;
  // A removed profile can leave an old preference in a restored backup.
  const key = 'chrome:' + name.toLowerCase();
  if (config.ordinaryChrome.includes(key)) setOrdinaryChrome(key, false);
  if (note) setNote('chrome:' + name.toLowerCase(), note);
  return openChrome(name);
});
h('setBrowserNotifications', (key, enabled) => {
  if (!isWsKey(key) || typeof enabled !== 'boolean') throw Error('浏览器无效。');
  const old = config.mutedBrowsers;
  config.mutedBrowsers = old.filter(k=>k!==key);
  if (!enabled) config.mutedBrowsers.push(key);
  try { saveConfig(); } catch(e) { config.mutedBrowsers=old; throw e; }
  updateUnreadIndicator(Date.now(),true); push(); return true;
});
// R55：右键“保持活跃 / 深度静默”，设置里“后台窗口省电”总开关
h('setBgMode', (key, mode) => {
  if (!isWsKey(key) || !['keep', 'deep', 'auto'].includes(mode)) throw Error('设置无效。');
  config.bgModes = { ...(config.bgModes || {}) }; if (mode === 'auto') delete config.bgModes[key]; else config.bgModes[key] = mode;
  saveConfig(); push();
  toast(mode === 'keep' ? '这个窗口切走也保持全速。' : mode === 'deep' ? '这个窗口在后台会深度静默，消息照常收。' : '这个窗口切走 15 秒后自动省电，消息照常收。', 'ok');
  return true;
});
// R56：右键“随指挥舱启动”
h('setAutoLaunch', (key, on) => {
  if (!isWsKey(key)) throw Error('设置无效。');
  config.autoLaunch = { ...(config.autoLaunch || {}) }; if (on) config.autoLaunch[key] = true; else delete config.autoLaunch[key];
  saveConfig(); push();
  const n = Object.keys(config.autoLaunch).length;
  toast(on ? '已设为随指挥舱启动。以后打开指挥舱只自动打开打勾的窗口（现在共 ' + n + ' 个）。' : n ? '这个窗口不再随指挥舱启动（还有 ' + n + ' 个会自动打开）。' : '已取消。没有打勾的窗口了，启动时按设置恢复上次开着的窗口。', 'ok');
  return true;
});
// ---- R58 指挥舱体检：每 5 秒量一次内存、CPU、浏览器窗口有没有响应
const healthCpu = require('./health').cpuSampler();
const healthNow = { mem: null, cpu: null, appCpu: null, hung: [], at: 0 };
let healthCpuHigh = 0, healthAppHigh = 0, healthLevelSent = 'ok';
function healthSample() {
  try {
    const os = require('os'), free = os.freemem(), total = os.totalmem(), pct = total ? free / total : 1;
    healthNow.mem = { free, total, pct };
    if (pct < 0.08) healthMon.add('memory', 'bad', '电脑内存快满了（只剩 ' + (free / 1073741824).toFixed(1) + ' GB）——这时最容易整机卡死，可以关掉几个不用的窗口');
    else if (pct < 0.15) healthMon.add('memory', 'warn', '电脑内存紧张（只剩 ' + (free / 1073741824).toFixed(1) + ' GB）');
    const cpu = healthCpu(); healthNow.cpu = cpu;
    healthCpuHigh = cpu != null && cpu >= 90 ? healthCpuHigh + 1 : 0;
    if (healthCpuHigh === 3) healthMon.add('cpu', 'warn', '电脑 CPU 连续 15 秒以上满载（' + cpu + '%）');
    if (app.isReady()) {
      const appCpu = Math.round(app.getAppMetrics().reduce((a, m) => a + (m.cpu?.percentCPUUsage || 0), 0) / Math.max(1, require('os').cpus().length));
      healthNow.appCpu = appCpu;
      healthAppHigh = appCpu >= 25 ? healthAppHigh + 1 : 0;
      if (healthAppHigh === 3) healthMon.add('app-cpu', 'warn', '指挥舱自己占 CPU 偏高（' + appCpu + '%）');
    }
    healthNow.hung = [];
    if (W) for (const t of tabs) if (W.IsWindow(t.hwnd) && W.IsHungAppWindow(t.hwnd)) { healthNow.hung.push(t.name || t.type); healthMon.add('hung', 'bad', '「' + (t.name || t.type) + '」没响应（卡住了）'); }
    healthNow.at = Date.now();
    const lv = healthMon.level();
    if (lv !== healthLevelSent || healthDirty) { healthLevelSent = lv; healthDirty = false; try { push(); } catch {} }
  } catch (e) { /* 体检本身出错不影响别的 */ }
}
setInterval(healthSample, 5000).unref?.();
// R61：“桌面突然黑一秒”最常见的原因是显卡驱动卡住后被 Windows 重置（系统日志里记为 Display 4101）。
// 每 10 分钟查一次最近 2 天的这类记录（只读时间），体检和诊断包里能看到有没有、什么时候——用来判断黑屏是不是它。
const gpuReset = { at: 0, list: [], busy: false };
function checkGpuResets() {
  if (!IS_WIN || gpuReset.busy || Date.now() - gpuReset.at < 600000) return;
  gpuReset.busy = true;
  const ps = "try { Get-WinEvent -FilterHashtable @{LogName='System'; Id=4101; StartTime=(Get-Date).AddDays(-2)} -MaxEvents 50 -ErrorAction Stop | ForEach-Object { $_.TimeCreated.ToUniversalTime().ToString('o') } } catch { }";
  let out = '';
  const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
  c.stdout.on('data', d => { out += d; }); c.on('error', () => { gpuReset.busy = false; });
  c.on('exit', () => {
    gpuReset.busy = false; gpuReset.at = Date.now();
    const list = out.split(/\r?\n/).map(x => x.trim()).filter(x => /^\d{4}-\d\d-\d\dT/.test(x)).slice(0, 50);
    const fresh = list.filter(x => !gpuReset.list.includes(x));
    gpuReset.list = list;
    for (const x of fresh) if (Date.parse(x) > appStartedAt) { healthMon.add('gpu-reset', 'bad', '显卡驱动被 Windows 重置了一次（屏幕会黑一下）。多半是显卡负担太重或驱动老：可以更新显卡驱动，或在设置里把背景改成静止'); log('gpu reset', x); healthDirty = true; }
  });
}
setTimeout(checkGpuResets, 60000).unref?.(); setInterval(checkGpuResets, 600000).unref?.();
function healthSnapshot() {
  const mb = n => (n / 1073741824).toFixed(1) + ' GB';
  const checks = [];
  const m = healthNow.mem;
  if (m) checks.push({ id: 'mem', name: '电脑内存', level: m.pct < 0.08 ? 'bad' : m.pct < 0.15 ? 'warn' : 'ok', text: '可用 ' + mb(m.free) + ' / 共 ' + mb(m.total) + (m.pct < 0.15 ? '。内存不够时最容易整机卡死，关掉几个不用的窗口或程序' : ''), fix: m.pct < 0.15 ? 'taskmgr' : '' });
  checks.push({ id: 'cpu', name: 'CPU', level: healthNow.cpu >= 90 ? 'warn' : 'ok', text: '整台电脑 ' + (healthNow.cpu ?? '…') + '%，其中指挥舱自己 ' + (healthNow.appCpu ?? '…') + '%（浏览器窗口另算）', fix: healthNow.cpu >= 90 ? 'taskmgr' : '' });
  const open = tabs.filter(t => ['chrome', 'ads', 'bit'].includes(t.type)).length;
  checks.push({ id: 'win', name: '浏览器窗口', level: healthNow.hung.length ? 'bad' : 'ok', text: healthNow.hung.length ? '没响应：' + healthNow.hung.join('、') : '开着 ' + open + ' 个，都有响应' });
  const t = activeTab();
  const fw = W && hostHwnd && Number(W.GetForegroundWindow()) === hostHwnd ? focusWhere(t) : '';
  checks.push({ id: 'focus', name: '键盘焦点', level: 'ok', text: '现在：' + focusText(fw) + '（打开体检时焦点在体检窗口上是正常的，看下面的“最近焦点”）' });
  const bl = bgSaver ? Object.values(Object.fromEntries(tabs.map(x => [x.key, bgSaver.levelOf(x.windowPid)]))) : [];
  checks.push({ id: 'saver', name: '后台省电', level: 'ok', text: !bgSaver ? '这台电脑上用不了' : config.bgSaver === false ? '已关闭' : '开着：' + bl.filter(x => x === 'saving').length + ' 个窗口在省电，' + bl.filter(x => x === 'deep').length + ' 个深度静默', fix: bgSaver && config.bgSaver !== false ? 'saverOff' : '' });
  { const lt = activeTab(); checks.push({ id: 'imelift', name: '输入法兼容', level: 'ok', text: !lt ? '现在在首页' : lt.lifted ? '当前浏览器是独立窗口，输入法按正常浏览器处理' : '当前浏览器还是子窗口（点进网页后会换成独立窗口）' }); }
  { const by = s => tabs.filter(x => ['chrome', 'ads', 'bit'].includes(x.type) && x.patchHealth === s).map(x => x.name || x.type);
    const off = by('offline'), part = by('partial'), unk = by('unknown');
    checks.push({ id: 'patch', name: '补丁状态', level: off.length || part.length ? 'bad' : 'ok',
      text: (off.length ? '没启用：' + off.join('、') + '。' : '') + (part.length ? '页面部分没就绪（刷新那个聊天页）：' + part.join('、') + '。' : '') +
        (unk.length ? '暂时查不到：' + unk.join('、') + '（补丁后台闲着会休眠，点进去用一下就会刷新，一般不用管）。' : '') + (!off.length && !part.length && !unk.length ? '所有浏览器窗口的翻译补丁都正常' : '') }); }
  { const c = k => trHealth.counts.filter(x => x.kind === k && Date.now() - x.at < 1800000).length;
    const leak = c('leak'), site = c('site'), fail = c('fail'), blocked = c('blocked');
    checks.push({ id: 'translate', name: '翻译补丁', level: leak || site ? 'bad' : fail ? 'warn' : 'ok',
      text: (leak ? '中文发出去了 ' + leak + ' 条；' : '') + (site ? '网站改版禁止发送 ' + site + ' 次；' : '') + (fail ? '翻译失败 ' + fail + ' 次；' : '') + (blocked ? '拦下中文 ' + blocked + ' 次；' : '') +
        (leak || site || fail || blocked ? '（最近 30 分钟，具体哪个窗口看下面“最近发生的”）' : '最近 30 分钟没有翻译失败，也没有中文发出去') }); }
  { const top = topMemory(5), sum = [...res.mem.values()].reduce((a, m) => a + m.priv, 0);
    checks.push({ id: 'bmem', name: '浏览器内存', level: res.guardOn ? 'bad' : 'ok',
      text: !res.memAt ? '还没量（每 30 秒量一次）' : (res.guardOn ? '内存快满，已让后台窗口紧急让出内存。' : '') + '浏览器窗口一共占 ' + gb(sum) + (top.length ? '；最多的：' + top.map(t => '「' + (t.name || t.type) + '」' + gb(res.mem.get(t.key).priv)).join('、') : '') });
    const frozen = tabs.filter(t => t.frozen).length; if (frozen) checks.push({ id: 'frozen', name: '冻结的窗口', level: 'ok', text: frozen + ' 个深度静默的窗口已冻结（不占 CPU、不收新消息，切回去马上解冻）' }); }
  checks.push({ id: 'gpu', name: '显卡驱动', level: gpuReset.list.length ? 'warn' : 'ok', text: !IS_WIN ? '—' : !gpuReset.at ? '还没查（打开指挥舱 1 分钟后查）' : gpuReset.list.length ? '最近 2 天被 Windows 重置过 ' + gpuReset.list.length + ' 次（屏幕黑一下就是这个），最近一次 ' + new Date(gpuReset.list[0]).toLocaleString() + '。可以更新显卡驱动，或在设置里把背景改成静止' : '最近 2 天没有被重置过' });
  let hs = null; try { hs = hyState(); } catch {}
  if (hs) checks.push({ id: 'hy', name: '本地混元翻译', level: hs.installed && !hs.running && !hs.starting ? 'warn' : 'ok', text: !hs.installed ? '没下载（用的是在线翻译）' : hs.running ? (hs.busy ? '运行中，正在翻译' : '运行中') : hs.starting ? '正在启动' : '没在运行' + (hs.error ? '：' + hs.error : '') });
  const stalls = healthMon.list().filter(x => x.kind === 'stall' && Date.now() - x.last < 600000).reduce((a, x) => a + x.count, 0);
  checks.push({ id: 'stall', name: '指挥舱卡顿', level: stalls ? 'warn' : 'ok', text: stalls ? '最近 10 分钟卡住过 ' + stalls + ' 次' : '最近 10 分钟没有卡住' });
  return { checks, level: healthMon.level(), issues: healthMon.list().slice(0, 80), focus: focusHistory.slice().reverse().map(f => ({ at: f.at, text: focusText(f.where) })) };
}
// Ctrl+Alt+D：小框出现、输入法不对的那一刻按一下，不用点别处（一点焦点就变了）
function healthMark(how) {
  try {
    const fg = W ? Number(W.GetForegroundWindow()) : 0, t = activeTab();
    const where = W && hostHwnd && fg === hostHwnd ? focusWhere(t) : '';
    const fgText = !fg ? '没有' : fg === hostHwnd ? '指挥舱' : (t && W.IsChild(hostHwnd, fg)) ? '指挥舱里的浏览器' : '别的程序';
    log('user mark', how, where || 'commander-not-foreground', t ? 'tab ' + t.type : 'home');
    healthMon.add('mark', 'info', '你记下了这一刻：最前面的是' + fgText + '；键盘焦点' + focusText(where).replace(/^在/, '在'), focusHistory.slice(-4).map(f => focusText(f.where)).join(' → '));
    healthDirty = true; try { push(); } catch {}
    return true;
  } catch (e) { return false; }
}
// ---- R59 输入法兼容模式：正在看的浏览器“浮起来”
// 诊断包（Ctrl+Alt+D 那次）证实：焦点就在网页里，但浏览器作为指挥舱的子窗口时，Windows 不把它当成正在用的窗口，
// 输入法时好时坏（只能打英文 / 左上角弹小框）。现在：正在看的那个浏览器，在你点进网页后变成一个“归属指挥舱”的独立窗口，
// 严丝合缝盖在显示区上（跟着指挥舱最小化、永远在指挥舱上面、不进任务栏和 Alt+Tab），Windows 把它当正常浏览器，输入法就正常。
// 换成独立窗口 / 换回来的那一下、拖动和缩放指挥舱的时候：显示区先盖上加载动画，浏览器在后面换好再露出来，看不到闪。
const liftWanted = t => !!t && t.mode === 'child' && ['chrome', 'ads', 'bit'].includes(t.type);   // R59f：固定打开，不再有开关
let hostGestureGuard = false, hostGesture = false, hostGestureEndAt = 0, hostGestureTimer = 0, coverSeq = 0, coverWait = null;
// R59b：不用截图了，改成显示区里放“窗口载入中”的动画（你说的加载动画），浏览器在后面换好、摆好再露出来
function grabCover() { return 'loading'; }
// 把加载动画交给界面，等它真的画出来（最多 150 毫秒）
function showCover(url) {
  const id = ++coverSeq;
  try { mainWin.webContents.send('imeCover', url ? { id, url } : null); } catch { return Promise.resolve(false); }
  if (!url) return Promise.resolve(true);
  return new Promise(res => { const tm = setTimeout(() => { coverWait = null; res(false); }, 150); coverWait = { id, done: () => { clearTimeout(tm); coverWait = null; res(true); } }; });
}
function clearCover(ms = 0) { const id = coverSeq; setTimeout(() => { if (coverSeq === id) { try { mainWin.webContents.send('imeCover', null); } catch {} } }, ms); }
// 子窗口 → 独立窗口（同样的位置、大小、剪裁）
function liftNow(t) {
  const rc = {}; if (!W.GetWindowRect(t.hwnd, rc)) return false;
  W.SetWindowLongPtrW(t.hwnd, GWL_STYLE, num((win32.style(t.hwnd) & ~WS_CHILD) | WS_POPUP));
  W.SetParent(t.hwnd, 0);
  W.SetWindowLongPtrW(t.hwnd, GWLP_HWNDPARENT, hostHwnd);
  W.SetWindowLongPtrW(t.hwnd, GWL_EXSTYLE, num(win32.exstyle(t.hwnd) & ~WS_EX_APPWINDOW));
  // 叠放顺序：紧贴在指挥舱上面（和停靠窗口一样），不能放到所有程序最上面——指挥舱在后台时会被一起带到前面
  let prev = Number(W.GetWindow(hostHwnd, GW_HWNDPREV));
  for (let i = 0; prev && i < 64 && (prev === t.hwnd || tabs.some(x => x.hwnd === prev)); i++) prev = Number(W.GetWindow(prev, GW_HWNDPREV));
  const after = prev && !(win32.exstyle(prev) & WS_EX_TOPMOST) ? prev : 0;
  W.SetWindowPos(t.hwnd, after, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, SWP.NOACTIVATE | SWP.FRAMECHANGED);
  t.lifted = true; t.liftedAt = Date.now(); t.clipKey = '';
  return true;
}
// 独立窗口 → 子窗口（关窗口、停放、退出、换主题之前一定先换回来，原来那套处理照旧）
function lowerNow(t, why) {
  if (!t || !t.lifted) return;
  t.lifted = false; t.lowerAt = Date.now(); t.clipKey = '';
  try {
    if (!W.IsWindow(t.hwnd)) return;
    const rc = {}; W.GetWindowRect(t.hwnd, rc);
    const o = { x: 0, y: 0 }; W.ClientToScreen(hostHwnd, o);
    W.SetWindowLongPtrW(t.hwnd, GWLP_HWNDPARENT, 0);
    W.SetWindowLongPtrW(t.hwnd, GWL_STYLE, num((win32.style(t.hwnd) & ~WS_POPUP) | WS_CHILD));
    W.SetParent(t.hwnd, hostHwnd);
    W.SetWindowPos(t.hwnd, 0, rc.left - o.x, rc.top - o.y, rc.right - rc.left, rc.bottom - rc.top, SWP.NOACTIVATE | SWP.FRAMECHANGED);
    log('ime lift', 'lower', t.type, why || '');
  } catch (e) { log('ime lift', 'lower failed', t.type, e.message); }
}
// 带截图的切换：看得见的时候先垫图、藏起来、换好、再露出来
async function liftSwap(t, up, why) {
  if (!t || t.liftBusy || !W.IsWindow(t.hwnd) || (up ? t.lifted : !t.lifted)) return;
  if (!responsive(t.hwnd, 40)) { t.liftFailAt = Date.now(); return; }
  t.liftBusy = true;
  try {
    const visible = W.IsWindowVisible(t.hwnd);
    // R59c：放回（弹窗 / 换主题 / 关掉开关）时才盖加载动画；浮起不盖、不藏，原地换（切窗口时已经在显示前换好了，这里只是补漏）
    const covered = false;   // R59e：只有拖动 / 缩放指挥舱时才显示加载动画，其他时候直接换
    if (covered) { const url = grabCover(); if (url) await showCover(url); }
    if (up && (activeTab() !== t || overlay || themeSyncBusy || hostGesture || away())) return;
    const focusWasIn = focusInsideBrowser(t, Number((W.foregroundFocus || W.GetFocus)()));
    if (covered) W.ShowWindow(t.hwnd, SW.HIDE);
    if (up) { if (!liftNow(t)) { t.liftFailAt = Date.now(); log('ime lift', 'lift failed', t.type); } else log('ime lift', 'lift', t.type, why || ''); }
    else lowerNow(t, why);
    if (visible) {
      if (t.lifted) placeLiftedNow(t);
      if (covered) W.ShowWindow(t.hwnd, SW.SHOWNA);
      if (t.lifted && focusWasIn && Number(W.GetForegroundWindow()) === hostHwnd) W.SetForegroundWindow(t.hwnd);
      if (covered) clearCover(140);
    }
  } catch (e) { t.liftFailAt = Date.now(); log('ime lift', 'swap failed', e.message); clearCover(0); }
  finally { t.liftBusy = false; }
}
// 浮起来的窗口按显示区摆（屏幕坐标），叠放顺序不动
function placeLiftedNow(t, frame) {
  const r = frame || physicalRect(); if (!r) return;
  const f = embedFrame(t, r), o = { x: 0, y: 0 }; W.ClientToScreen(hostHwnd, o);
  if (topInset(t)) topClip(t, f.w, f.h, topInset(t));
  W.SetWindowPos(t.hwnd, 0, f.x + o.x, f.y + o.y, Math.max(50, f.w), Math.max(50, f.h), SWP.NOZORDER | SWP.NOACTIVATE | SWP.ASYNC);
  t.liftExpect = { x: f.x + o.x, y: f.y + o.y, w: Math.max(50, f.w), h: Math.max(50, f.h) };
}
// 维护：浮起来的窗口被拖走 / 被最大化了就拉回；剪裁被浏览器自己清掉了就补上
function keepLifted(t) {
  if (t.liftBusy || awaitingHostRect || t.pendingReveal || t.gestureHidden) return;
  if (!W.IsWindowVisible(t.hwnd)) { if (!overlay && !away() && !themeSyncBusy) { const r = physicalRect(); if (r) placeTab(t, r, true); } return; }   // 该显示却藏着（弹窗关掉后等）：再摆一次、显示
  const rc = {}; if (!W.GetWindowRect(t.hwnd, rc)) return;
  if (isFullscreen(t.hwnd, rc)) return;
  if (W.IsZoomed(t.hwnd) || W.IsIconic(t.hwnd)) { W.ShowWindow(t.hwnd, SW.SHOWNOACTIVATE); placeLiftedNow(t); return; }
  const e = t.liftExpect;
  if (e && (Math.abs(rc.left - e.x) > 2 || Math.abs(rc.top - e.y) > 2 || Math.abs(rc.right - rc.left - e.w) > 2 || Math.abs(rc.bottom - rc.top - e.h) > 2)) { placeLiftedNow(t); return; }
  if ((t.inL || t.inR || t.inB || topInset(t)) && clipWanted(t)) clip(t, rc, (W.GetDpiForWindow(t.hwnd) || 96) / 96, false);
}
// 每一圈（0.05 秒）看一眼：该浮起的浮起，该放回的放回
function imeLiftTick() {
  if (!W || !hostHwnd || !mainWin || mainWin.isDestroyed()) return;
  const now = Date.now(), t = activeTab();
  if (hostGesture && !hostGestureGuard && !(W.GetAsyncKeyState(0x01) & 0x8000)) hostGestureEnd();   // R59h：松手才结束
  // R59g：切走的窗口不再换回子窗口，就以“藏起来的独立窗口”待着；切回来只是摆好、显示，和以前切子窗口一样快（换来换去那一下才是切窗口时看到“载入中”的原因）。
  // 换主题时才全部换回去（换主题那套是按子窗口写的）
  for (const x of tabs) if (x.lifted && !x.liftBusy) {
    // 不该露出来的独立窗口（后台的、弹窗或锁屏时的当前窗口）自己冒出来了（比如网页自己调了“聚焦窗口”）：马上藏回去
    if ((x !== t || overlay) && W.IsWindowVisible(x.hwnd)) {
      if (x.hideAfterSwitch && x !== t && t && !overlay && !away() && now - x.hideAfterSwitchAt < 1000 &&
          !(W.IsWindowVisible(t.hwnd) && !t.pendingReveal && now - (t.revealedAt || 0) >= 180)) continue;   // 新窗口还没露出来 / 刚露出来：旧的再挡一会儿
      W.ShowWindow(x.hwnd, SW.HIDE);
      if (!x.hideAfterSwitch && !x.hideLogged) { x.hideLogged = true; log('ime lift', 'hide stray', x.type); }
    }
    if (x === t || !W.IsWindowVisible(x.hwnd)) x.hideAfterSwitch = false;
  }
  if (!t) return;
  if (t.lifted) {
    if (themeSyncBusy) return;   // R61：换主题时由换主题那边在遮罩盖好以后统一换回（以前这里一看到换主题就当场换，遮罩还没盖上，能看到浏览器跳一下）
    if (Number(W.GetForegroundWindow()) === t.hwnd) t.fgAt = now;   // 记一下：你最近在这个网页里（拖完指挥舱把键盘还给它）
    if (!overlay && !away() && W.IsWindowVisible(t.hwnd)) keepLifted(t);
    return;
  }
  if (!liftWanted(t) || t.liftBusy || overlay || themeSyncBusy || away() || hostGesture || awaitingHostRect || t.pendingReveal || t.parked || t.deferred ||
      t.addressEditing || t.shellEditing || now - hostGestureEndAt < 250 || now - (t.placedAt || 0) < 300 || now - (t.lowerAt || 0) < 600 || now - (t.liftFailAt || 0) < 5000 ||
      !W.IsWindowVisible(t.hwnd) || Number(W.GetForegroundWindow()) !== hostHwnd) return;
  if (!focusInsideBrowser(t, Number((W.foregroundFocus || W.GetFocus)()))) return;   // 你点进网页 / 切过来焦点给到网页之后才浮起
  liftSwap(t, true, 'focus');
}
// 拖动 / 缩放指挥舱：一开始就换成截图（截图跟着指挥舱走，缩放时等比铺满），浏览器先藏起来；松手后摆好再露出来
// how：'press' 系统开始移动 / 改大小（鼠标刚按下），'move' 已经在动，'guard' 拖动助手接管（它会吞掉鼠标按下，所以不看鼠标键，由它报松手）
function hostGestureStart(how = 'move') {
  const t = activeTab();
  if (!hostGesture && how !== 'guard' && W && !(W.GetAsyncKeyState(0x01) & 0x8000)) return;   // 没按着鼠标（键盘移动等）：不盖
  if (!t || !(t.lifted || liftWanted(t)) || mainWin.isMaximized()) { return; }
  if (!hostGesture) {
    hostGesture = true; hostGestureGuard = how === 'guard'; log('ime lift', 'gesture start', how);
    t.gestureRefocus = Date.now() - (t.fgAt || 0) < 1500;
    if (W.IsWindowVisible(t.hwnd) && !t.liftBusy) {
      const url = grabCover();
      if (url) { showCover(url); W.ShowWindow(t.hwnd, SW.HIDE); t.gestureHidden = true; }
      if (t.lifted) lowerNow(t, 'gesture');
    }
  }
  // R59h：不再用“0.4 秒没动就算结束”（拖着不动、或者系统没报按下时会提前撤掉——你看到的“只闪一下”）。只认松手：鼠标左键放开、系统报移动结束
}
function hostGestureEnd() {
  clearTimeout(hostGestureTimer);
  if (!hostGesture) return;
  hostGesture = false; hostGestureEndAt = Date.now(); log('ime lift', 'gesture end');
  const t = activeTab();
  setTimeout(() => {
    if (t && t.gestureHidden) {
      t.gestureHidden = false;
      if (activeTab() === t && !overlay && !away()) { try { const r = physicalRect(); if (r) placeTab(t, r, true); } catch {} }   // R59c：按新位置摆好、换成独立窗口后再露出来
      // 拖之前你在网页里打字：松手后把键盘还给网页（拖标题栏时系统把前台给了指挥舱）
      if (t.gestureRefocus) setTimeout(() => { if (activeTab() === t && t.lifted && W.IsWindowVisible(t.hwnd) && Number(W.GetForegroundWindow()) === hostHwnd) W.SetForegroundWindow(t.hwnd); }, 150);
    }
    clearCover(150);   // 松手就撤：给浏览器一点时间按新位置露出来，免得中间露空
  }, 0);
}
// ---- R60 资源优化（防止窗口太多卡死整台电脑）
// ① 后台窗口定时“让出内存”：切走 10 分钟以上的，每 10 分钟告诉它的浏览器一次“内存紧张”，浏览器自己回收缓存和垃圾内存，网页照常运行、照常收消息。
// ② 内存快满了自动减负：剩余内存不到 10%，所有后台窗口立刻“紧急让出内存”，并提醒你哪几个窗口最占内存；剩余回到 18% 以上解除。
// ③ 每个浏览器窗口占多少内存（体检里看）。
// ⑤ 右键设成“深度静默”的窗口：切走 1 分钟后冻结网页（几乎不占 CPU；不收新消息，切回来马上解冻、更新）。
const res = { lastPressure: new Map(), guardOn: false, guardToastAt: 0, mem: new Map(), memAt: 0, busy: false };
const isBrowserTab = t => !!t && ['chrome', 'ads', 'bit'].includes(t.type);
async function resPages(t) {
  const conn = navConn(t); if (!conn) return [null, []];
  const list = ((await conn.send('Target.getTargets', {}, 3000)).targetInfos || []).filter(navPage);
  return [conn, list];
}
async function memoryPressure(t, level) {
  try {
    const [conn, pages] = await resPages(t); if (!pages.length) return false;
    await navCall(conn, pages[0].targetId, 'Memory.simulatePressureNotification', { level }, 4000);
    res.lastPressure.set(t.key, Date.now()); log('resource', 'pressure', level, t.type);
    return true;
  } catch (e) { res.lastPressure.set(t.key, Date.now()); log('resource', 'pressure failed', t.type); return false; }
}
async function setFrozen(t, on) {
  t.frozenBusy = true;
  try {
    const [conn, pages] = await resPages(t);
    if (!conn) return;
    for (const p of pages) await navCall(conn, p.targetId, 'Page.setWebLifecycleState', { state: on ? 'frozen' : 'active' }, 4000).catch(() => {});
    const was = t.frozen; t.frozen = on; if (on || pages.length) log('resource', on ? 'freeze' : 'unfreeze', t.type, pages.length);
    if (!!was !== on && typeof push === 'function') { try { push(); } catch {} }
  } catch (e) { log('resource', 'freeze failed', t.type); }
  finally { t.frozenBusy = false; }
}
function measureMemory() {
  if (!bgSaver || !bgSaver.memoryOf) return;
  let rows; try { rows = bgSaver.snapshot(); } catch { return; }
  for (const t of tabs) if (isBrowserTab(t) && t.windowPid) { const m = bgSaver.memoryOf(t.windowPid, rows); if (m) res.mem.set(t.key, m); }
  for (const k of [...res.mem.keys()]) if (!tabs.some(t => t.key === k)) res.mem.delete(k);
  res.memAt = Date.now();
}
const gb = n => n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : Math.round(n / 1048576) + ' MB';
function topMemory(n = 3) { return tabs.filter(t => res.mem.has(t.key)).sort((a, b) => res.mem.get(b.key).priv - res.mem.get(a.key).priv).slice(0, n); }
async function resourceTick() {
  if (res.busy || quitting || !W) return;
  res.busy = true;
  try {
    measureMemory();
    const now = Date.now(), act = away() ? null : activeTab(), os = require('os'), pct = os.freemem() / os.totalmem();
    const bg = tabs.filter(t => isBrowserTab(t) && t !== act && t.hiddenSince != null).sort((a, b) => a.hiddenSince - b.hiddenSince);
    // ② 内存快满：紧急让出
    if (pct < 0.10) {
      if (!res.guardOn) { res.guardOn = true; log('resource', 'memory guard on', Math.round(pct * 100)); }
      for (const t of bg) if (now - (res.lastPressure.get(t.key) || 0) >= 120000) await memoryPressure(t, 'critical');
      if (now - res.guardToastAt > 300000) {
        res.guardToastAt = now;
        const top = topMemory().map(t => '「' + (t.name || t.type) + '」' + gb(res.mem.get(t.key).priv)).join('、');
        const text = '电脑内存快满了（只剩 ' + gb(os.freemem()) + '），已让后台窗口让出内存。' + (top ? '最占内存的：' + top + '，不用的可以关掉。' : '');
        toast(text, 'warn'); healthMon.add('memory-guard', 'bad', text); healthDirty = true;
      }
    } else if (res.guardOn && pct > 0.18) { res.guardOn = false; log('resource', 'memory guard off', Math.round(pct * 100)); }
    // ① 平时：切走 10 分钟以上的，每 10 分钟让出一次
    else for (const t of bg) if (now - t.hiddenSince >= 600000 && now - (res.lastPressure.get(t.key) || 0) >= 600000) await memoryPressure(t, 'moderate');
    // ⑤ 深度静默：冻结 / 解冻（启动后第一次见到的窗口先确保是解冻的——指挥舱上次退出前可能冻着它）
    for (const t of tabs) {
      if (!isBrowserTab(t) || t.frozenBusy) continue;
      const want = config.bgSaver !== false && !themeSyncBusy && (config.bgModes || {})[t.key] === 'deep' && t !== act && t.hiddenSince != null && now - t.hiddenSince >= 60000;
      if (want && !t.frozen) await setFrozen(t, true);
      else if (!want && t.frozen !== false) await setFrozen(t, false);
    }
  } catch (e) { log('resource', e.message); }
  finally { res.busy = false; }
}
// ---- R59 体检：翻译补丁的情况（每 20 秒到每个浏览器的翻译补丁后台读一次：中文发出去了 / 拦下中文 / 网站改版禁止发送 / 翻译失败）
// 只读次数和时间，不读聊天内容。补丁后台闲着时会自己停，读不到就下一轮。
const trHealth = { busy: false, since: new Map(), counts: [] };   // counts：{ at, key, kind }
const TR_KIND = {
  leak: ['bad', n => '「' + n + '」有一条中文发出去了（自己发的消息里出现中文，而且没在“放中文”里确认过）'],
  site: ['bad', n => '「' + n + '」翻译找不到输入框 / 发送按钮，已禁止发送（网站可能改版了）'],
  fail: ['warn', n => '「' + n + '」翻译失败'],
  blocked: ['info', n => '「' + n + '」拦下了一条要发出去的中文'],
};
const trHealthJs = since => `(async()=>{const s=chrome.storage.local;const keys=s.getKeys?await s.getKeys():Object.keys(await s.get(null));const want=keys.filter(k=>k.startsWith('bt:health:')||k.startsWith('bt:fail:'));if(!want.length)return [];const all=await s.get(want);const out=[];for(const [k,v] of Object.entries(all)){if(!Array.isArray(v))continue;if(k.startsWith('bt:health:')){for(const e of v)if(e&&e.t>${since})out.push({k:String(e.k).slice(0,12),t:e.t});}else for(const e of v)if(e&&e.t>${since}&&e.outcome==='失败')out.push({k:'fail',t:e.t,lane:String(e.lane||'').slice(0,10)});}return out})()`;
async function trHealthTick() {
  if (trHealth.busy || quitting) return;
  trHealth.busy = true;
  try {
    for (const t of tabs.filter(x => ['chrome', 'ads', 'bit'].includes(x.type) && x.key)) {
      const conn = navConn(t); if (!conn) continue;
      try {
        const list = ((await conn.send('Target.getTargets', {}, 3000)).targetInfos || []).filter(x => x.type === 'service_worker' && /^chrome-extension:\/\/[a-p]{32}\/background\/worker\.js$/.test(x.url || ''));
        const since = trHealth.since.get(t.key) ?? appStartedAt;
        for (const w of list) {
          const r = await workerEval(conn, w.targetId, trHealthJs(since), 4000).catch(() => null);
          const ev = r?.result?.value; if (!Array.isArray(ev)) continue;
          let last = since;
          for (const e of ev) {
            last = Math.max(last, Number(e.t) || 0);
            const k = TR_KIND[e.k]; if (!k) continue;
            healthMon.add('tr-' + e.k, k[0], k[1](t.name || t.type)); trHealth.counts.push({ at: Number(e.t) || Date.now(), key: t.key, kind: e.k });
            if (k[0] !== 'info') { healthDirty = true; log('translate health', e.k, t.type); }
          }
          trHealth.since.set(t.key, last);
          break;
        }
      } catch {}
    }
    const cut = Date.now() - 3600000; trHealth.counts = trHealth.counts.filter(x => x.at > cut);
  } finally { trHealth.busy = false; }
}
const appStartedAt = Date.now();
setInterval(() => { trHealthTick().catch(() => {}); }, 20000).unref?.();
// R58 体检
h('healthSnapshot', () => healthSnapshot());
h('coverShown', id => { if (coverWait && coverWait.id === id) coverWait.done(); return true; });   // R59
h('healthClear', () => { healthMon.clear(); push(); return true; });
h('healthMark', () => healthMark('button'));
h('healthFix', id => {
  if (id === 'taskmgr') { try { require('child_process').spawn('taskmgr.exe', [], { detached: true, stdio: 'ignore' }).unref(); } catch {} return true; }
  if (id === 'saverOff') { config.bgSaver = false; saveConfig(); try { bgSaver?.setEnabled(false, tabs); } catch {} push(); toast('后台省电已关闭（设置里可以再打开）。', 'ok'); return true; }
  return false;
});
h('setBgSaver', on => { config.bgSaver = !!on; saveConfig(); try { bgSaver?.setEnabled(!!on, tabs); } catch {} push(); return true; });
h('setNote', (key, note) => setNote(String(key), note));
// ---- 自定义分组
const groupName = n => String(n || '').trim().slice(0, 30);
h('addGroup', name => {
  name = groupName(name); if (!name) throw new Error('请填写分组名称。');
  if (config.groups.some(g => g.name === name)) throw new Error(`已经有叫「${name}」的分组了。`);
  const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  config.groups.push({ id, name }); saveConfig(); push(); return id;
});
h('renameGroup', (id, name) => {
  const g = config.groups.find(x => x.id === String(id)); name = groupName(name);
  if (!g || !name) return; if (config.groups.some(x => x !== g && x.name === name)) throw new Error(`已经有叫「${name}」的分组了。`);
  g.name = name; saveConfig(); push();
});
h('delGroup', id => {   // 删掉分组：里面的窗口回到默认的“谷歌 / ADS”分组，窗口本身不动
  id = String(id); config.groups = config.groups.filter(g => g.id !== id);
  for (const [k, v] of Object.entries(config.groupOf)) if (v === id) delete config.groupOf[k];
  saveConfig(); push();
});
h('moveGroup', (id, dir) => {
  const i = config.groups.findIndex(g => g.id === String(id)), j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= config.groups.length) return;
  [config.groups[i], config.groups[j]] = [config.groups[j], config.groups[i]]; saveConfig(); push();
});
h('moveSidebar', (bucket, source, anchor, edge) => {
  const result = SidebarOrder.move(snapshot(), bucket, source, anchor, edge);
  if (!result) throw new Error('列表已变化，请重新选择位置。');
  const previousOrder = config.sidebarOrder, previousGroups = config.groupOf;
  config.sidebarOrder = result.order;
  if (result.newGroup !== undefined) {
    config.groupOf = { ...previousGroups };
    if (result.newGroup) config.groupOf[source] = result.newGroup;
    else delete config.groupOf[source];
  }
  try { saveConfig(); }
  catch (error) { config.sidebarOrder = previousOrder; config.groupOf = previousGroups; throw error; }
  push();
});
h('setGroup', (key, id) => {
  key = String(key); if (!isWsKey(key)) return;
  if (id && config.groups.some(g => g.id === String(id))) config.groupOf[key] = String(id); else delete config.groupOf[key];
  saveConfig(); push();
});
// 自定义图标：颜色 + 1~2 个字 / 表情，或者一张小图片（界面已缩成 96×96 PNG）
h('setIcon', (key, icon) => {
  key = String(key); if (!isWsKey(key)) throw new Error('工作区无效，图标未保存。');
  let next = null;
  if (icon) {
    const bg = /^#[0-9a-f]{6}$/i.test(icon.bg || '') ? icon.bg : '';
    const text = Array.from(String(icon.text || '')).slice(0, 2).join('');
    const img = typeof icon.img === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(icon.img) && icon.img.length < 120000 ? icon.img : '';
    if (icon.img && !img) throw new Error('图标图片必须为有效的小尺寸 PNG，图标未保存。');
    if (!bg && !text && !img) throw new Error('图标内容无效，图标未保存。');
    next = { bg, text, img };
  }
  const previous = config.icons[key];
  if (next) config.icons[key] = next; else delete config.icons[key];
  try { saveConfig(); }
  catch (error) { if (previous === undefined) delete config.icons[key]; else config.icons[key] = previous; throw error; }
  push(); return { ok: true, icon: next };
});
h('openAds', (id, name) => openAds(String(id), String(name)));
h('reloadAds', async () => { await ensureAdsReady(); await loadAdsList(); push(); });
h('deleteChrome', (name, root) => deleteChrome(String(name), root));
h('removeAds', id => removeAds(String(id)));
h('addAds', list => { for (const a of Array.isArray(list) ? list.slice(0, 200) : []) if (a && a.id) addAdsWorkspace(String(a.id), String(a.name || ''), String(a.serial || '')); push(); });
h('adsEditor', forNew => openAdsEditor(!!forNew));
// 比特浏览器
h('reloadBit', async () => { await ensureBitReady(); await loadBitList(); push(); });
h('addBit', list => { for (const b of Array.isArray(list) ? list.slice(0, 500) : []) if (b && b.id) addBitWorkspace(String(b.id), String(b.name || ''), String(b.seq || ''), String(b.remark || '')); push(); });
h('removeBit', id => removeBit(String(id)));
h('createBit', opts => createBitProfile(opts && typeof opts === 'object' ? opts : {}));
h('bitEditor', () => openBitClient());
h('setBitConfig', async (opts = {}) => {
  if (typeof opts.url === 'string') config.bitUrl = normalizeBitUrl(opts.url);
  if (typeof opts.key === 'string') config.bitKey = opts.key.trim();
  saveConfig();
  engines.bit = await bit.find(); await loadBitList(); push();
  toast(engines.bit ? '比特浏览器已连上。' : '比特浏览器还没连上：请确认客户端已打开并登录、“本地 API”已开启，地址和 Key 填写正确。', engines.bit ? 'ok' : 'warn');
  return { ok: engines.bit };
});
h('captureList', () => captureList());
h('capture', list => {
  for (const x of list || []) {
    const hwnd = Number(x.hwnd);
    if (!W || !W.IsWindow(hwnd) || tabs.some(t => t.hwnd === hwnd)) continue;
    addTab({ type: 'capture', name: String(x.title || '外部窗口').slice(0, 30), key: 'capture:' + hwnd }, hwnd);
  }
});
h('pickPath', async () => {
  const r = await dialog.showOpenDialog(mainWin, { title: '选择 Chrome 分身的保存目录', defaultPath: profilesRoot(), properties: ['openDirectory', 'createDirectory'] });
  if (!r.canceled && r.filePaths[0]) { config.profilesRoot = r.filePaths[0]; saveConfig(); toast('分身保存目录已改为 ' + r.filePaths[0], 'ok'); push(); }
});
h('setAdsServiceMode', on => {
  if (on) adsServiceLaunchArgs(config.adsKey, config.adsUrl);
  config.adsServiceMode = !!on; saveConfig(); push();
  toast(on ? '已开启 ADS 无界面服务：先正常退出 ADS 客户端，再重启指挥舱生效。现有窗口不会自动关闭。' : '已关闭 ADS 无界面服务，下次启动生效。', 'ok');
});
h('setKey', key => { config.adsKey = String(key || '').trim(); if (!config.adsKey) config.adsServiceMode = false; saveConfig(); toast(config.adsKey ? 'Key 已保存在本机 config.json。' : '已清除 Key。', 'ok'); push(); });
h('setBadge', (dataUrl, total) => {
  if (!mainWin || mainWin.isDestroyed() || !IS_WIN) return;
  try {
    const { nativeImage } = require('electron');
    mainWin.setOverlayIcon(total && dataUrl ? nativeImage.createFromDataURL(String(dataUrl)) : null, total ? `${total} 条未读` : '');
  } catch (e) { log('badge', e.message); }
});
h('setRestore', on => { config.restoreOnStart = !!on; saveConfig(); push(); });
// 主题：存进 config.json，重启不会变回去；系统菜单（右键菜单）跟着变

// ------------------------------------------------------------ 改名字
// Chrome 分身的名字就是它在硬盘上的文件夹名，直接改文件夹容易出事：只改指挥舱里显示的名字。
// ADS 环境可以顺便把 AdsPower 里的环境名一起改掉（syncAds）。
const dispName = (key, fallback) => (config.aliases && config.aliases[key]) || fallback;
h('rename', async (key, name, syncAds) => {
  key = String(key); name = String(name || '').trim().slice(0, 60);
  if (!name) { delete config.aliases[key]; saveConfig(); push(); return; }
  if (key.startsWith('ads:') && syncAds && engines.ads) {
    const userId = key.slice(4);
    await ads('/api/v1/user/update', { body: { user_id: userId, name } });
    const a = config.adsWorkspaces.find(x => x.userId === userId); if (a) a.name = name;
    const r = adsList.find(x => String(x.user_id) === userId); if (r) r.name = name;
    delete config.aliases[key];
    toast(`已改名为「${name}」，AdsPower 里也同步改了。`, 'ok');
  } else {
    config.aliases[key] = name;
    toast(`已改名为「${name}」。`, 'ok');
  }
  for (const t of tabs) if (t.key === key) t.name = name;
  saveConfig(); push();
});

// ------------------------------------------------------------ 主题跟浏览器一起变
// 网页：让每个网页以为系统是浅色 / 深色（prefers-color-scheme），WhatsApp、Instagram、Messenger 这类“跟随系统”的网站立刻切换。
//       Chrome 分身走启动时的私有管道，ADS 环境走 AdsPower 给的调试连接；新开的标签页自动跟上。
// 浏览器自己的边框、标签栏：用 setBrowserScheme 改“外观 → 模式”，马上生效；Chrome 分身启动前还会先写进它的偏好设置，打开时就是对的颜色。
const themeValue = () => (config.theme === 'dark' ? 'dark' : 'light');
function writeChromeScheme(dir) {      // 分身还没启动时写进它的偏好：0 跟随系统 / 1 浅色 / 2 深色。写好了返回 true
  const f = path.join(dir, 'Default', 'Preferences');
  try {
    if (!exists(f)) {                      // 新分身还没有偏好文件：先建一个只含主题的，Chrome 第一次启动会读它、再补全其余内容
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const v0 = themeValue() === 'dark' ? 2 : 1;
      fs.writeFileSync(f, JSON.stringify({ browser: { theme: { color_scheme2: v0, color_scheme: v0 } } }));
      return true;
    }
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.browser = j.browser || {}; j.browser.theme = j.browser.theme || {};
    const v = themeValue() === 'dark' ? 2 : 1;
    if (j.browser.theme.color_scheme2 === v && j.browser.theme.color_scheme === v) return true;
    j.browser.theme.color_scheme2 = v; j.browser.theme.color_scheme = v;
    fs.writeFileSync(f, JSON.stringify(j));
    return true;
  } catch (e) { log('chrome scheme', e.message); return false; }
}
const SCHEME_JS = "matchMedia('(prefers-color-scheme: dark)').matches";
async function assertScheme(cdp, sid) {
  const r = await cdp.send('Runtime.evaluate', { expression: SCHEME_JS, returnByValue: true }, 3000, sid).catch(() => null);
  const v = r?.result?.value;
  if (typeof v === 'boolean' && v !== (themeValue() === 'dark')) { emulate(cdp, sid); if (!cdp.schemeFixLogged) { cdp.schemeFixLogged = true; log('scheme re-asserted', themeValue()); } }
}
const emulate = (cdp, sessionId) => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: themeValue() }] }, 5000, sessionId).catch(() => {});
// 跟着一个浏览器的所有网页：现有的和以后新开的
// R66：网页的渲染进程崩溃了（内存不够时最常见，页面变成“喔唷，崩溃啦”）：1.5 秒后自动刷新，消息能接着收。
// 同一个网页 10 分钟里最多自动刷 3 次（反复崩就不硬刷了，体检里能看到）。
const crashReloads = new Map();   // targetId → [时间]
function pageCrashed(cdp, sid, label) {
  const target = cdp.pageTarget.get(sid) || sid, now = Date.now();
  const recent = (crashReloads.get(target) || []).filter(at => now - at < 600000);
  if (recent.length >= 3) { log('page crashed', label, 'gave up'); return; }
  crashReloads.set(target, [...recent, now]);
  if (crashReloads.size > 200) crashReloads.delete(crashReloads.keys().next().value);
  log('page crashed', label, 'reload', recent.length + 1);
  setTimeout(() => { if (!quitting && cdp.pages.has(sid)) cdp.send('Page.reload', {}, 8000, sid).catch(e => log('page crash reload failed', label, e.message)); }, 1500);
}
async function followTheme(cdp, label, schemeReady = false) {
  if (!cdp || cdp.themeFollowing) return;
  cdp.themeFollowing = true; cdp.pages = new Set(); cdp.pageTarget = new Map();
  cdp.on(m => {
    if (m.method === 'Target.attachedToTarget' && m.params?.targetInfo?.type === 'page') {
      const sid = m.params.sessionId; cdp.pages.add(sid); cdp.pageTarget.set(sid, m.params.targetInfo.targetId); emulate(cdp, sid);
      cdp.send('Inspector.enable', {}, 4000, sid).catch(() => {});   // R66：网页崩溃（“喔唷，崩溃啦”）时能收到通知
    }
    else if (m.method === 'Inspector.targetCrashed' && m.sessionId && cdp.pages.has(m.sessionId)) pageCrashed(cdp, m.sessionId, label);
    else if (m.method === 'Target.detachedFromTarget') {
      // R50：网页里的深浅色是靠调试连接“模拟”出来的；同一个网页上任何一个调试会话一断开，浏览器就把模拟清掉，网页变回浅色。
      // 断开一个，就让还连着的会话马上再设一次。
      const sid = m.params?.sessionId, target = cdp.pageTarget.get(sid) || m.params?.targetId;
      cdp.pages.delete(sid); cdp.pageTarget.delete(sid);
      if (target) setTimeout(() => { for (const [s2, t2] of cdp.pageTarget) if (t2 === target && cdp.pages.has(s2)) emulate(cdp, s2); }, 30);
    }
  });
  // R66：只挂网页（以前不限类型，补丁后台的 service worker 也会被挂上，挂着的后台不会休眠，一直占内存）。旧内核不认 filter 就按老办法
  try { await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'page' }] }, 8000); }
  catch (e) {
    try { await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, 8000); }
    catch (e2) { log('theme follow', label, e2.message); }
  }
  if (!schemeReady) queueThemePrep(cdp, label, 'ads');     // 启动前已经写好的（Chrome 分身）就不用再开设置页了
}
// ---- 新开 / 恢复的浏览器：在后台把顶栏主题对上（R14 重写）
// 以前：新连上的浏览器攒成一批一起做，整批做完才放出来；正在做的窗口点了不出来，还会弹全屏“正在同步主题…”（最长 25 秒）。
// 现在：每个浏览器单独排队，最多同时做 2 个，做完一个算一个，不弹全屏遮罩（全屏遮罩只留给手动切换主题）：
// - 只在它不是当前显示的窗口时做：藏着做，看不到临时打开的设置标签页；
// - 点开一个还在排队 / 正在做的窗口：立刻显示，正在做的马上停下（临时设置页随即关掉），切走后再在后台补上；
// - 显示出来后看一眼标签栏颜色：和指挥舱主题明显相反（比如它关着的时候切过主题），就当场换掉，不用等切走；
// - 手动切换主题后没确认成功的浏览器，在后台再补一次。
const themePrep = new Map();                 // 连接 → { label, type, run, runVisible, visible, tries }
const nativeThemePreparing = new Set();      // 正在做的连接（新嵌入的窗口要先加上“不抢焦点”保护）
let themePrepTimer = null, themePrepAt = 0, themePrepQuietUntil = 0;
const THEME_PREP_PARALLEL = 2;
const themeConn = t => (t && (t.cdp || t.pipe)) || null;
function queueThemePrep(connection, label, type = 'ads') {
  if (!connection || quitting) return;
  const job = themePrep.get(connection);
  if (job) job.label = label || job.label;
  else themePrep.set(connection, { label, type, run: null, runVisible: false, visible: false, tries: 0 });
  kickThemePrep(400);
}
function kickThemePrep(delay = 0) {
  const at = Date.now() + delay;
  if (themePrepTimer && themePrepAt <= at) return;
  clearTimeout(themePrepTimer);
  themePrepAt = at; themePrepTimer = setTimeout(runThemePrep, delay);
}
function runThemePrep() {
  themePrepTimer = null;
  if (quitting || !mainWin || mainWin.isDestroyed()) { themePrep.clear(); return; }
  if (!themePrep.size) return;
  if (themeSyncBusy || themeCoordinator.busy) { kickThemePrep(500); return; }   // 手动切换进行中：等它结束
  if (Date.now() < themePrepQuietUntil) { kickThemePrep(themePrepQuietUntil - Date.now()); return; }
  const shown = themeConn(activeTab()), owners = new Set([...tabs, ...pending].map(themeConn)), now = Date.now();
  let running = 0, waiting = false, retryAt = Infinity;
  for (const job of themePrep.values()) if (job.run && !job.runVisible) running++;
  for (const [connection, job] of themePrep) {
    if (job.run) continue;
    if (!owners.has(connection)) { themePrep.delete(connection); continue; }       // 浏览器已经关了
    if (job.visible && connection !== shown) job.visible = false;                   // 还没开始就被切走了：按藏着的做
    if (job.visible) { startThemePrep(connection, job, true); continue; }           // 正显示着、颜色明显不对：当场换
    if (connection === shown) continue;                                             // 正在看的窗口：切走后再做
    if (job.notBefore > now) { retryAt = Math.min(retryAt, job.notBefore); continue; }   // 刚失败过：过一会儿再试
    // 启动时恢复窗口那一阵先不做（十几个浏览器同时启动已经很忙）；同时最多做 2 个
    if (restoringSession || running >= THEME_PREP_PARALLEL) { waiting = true; continue; }
    startThemePrep(connection, job, false); running++;
  }
  if (waiting) kickThemePrep(800);
  else if (retryAt < Infinity) kickThemePrep(retryAt - now);
}
function startThemePrep(connection, job, visible) {
  const controller = new AbortController();
  job.run = controller; job.runVisible = visible; job.visible = false;
  nativeThemePreparing.add(connection);
  if (visible) log('theme prep visible', job.type);
  else { for (const t of tabs) if (themeConn(t) === connection) guardThemeActivation(t); }
  const finished = result => {
    if (job.run !== controller) return;
    job.run = null; job.runVisible = false;
    nativeThemePreparing.delete(connection);
    releaseThemeActivationFor(connection);
    if (themePrep.get(connection) !== job || quitting) return;
    if (controller.signal.aborted) { kickThemePrep(1000); return; }      // 让给了用户 / 手动切换：还在队里，稍后再做
    const code = result?.code || '';
    if (result?.verified || code === 'superseded' || code === 'policy-controlled' || ++job.tries > 1) themePrep.delete(connection);
    else job.notBefore = Date.now() + 3000;                               // 失败：3 秒后再试一次（不耽误排在后面的窗口）
    if (visible) {                                                        // 顶栏颜色变了：马上重新取一次，右上角那块底色跟上
      for (const t of tabs) if (themeConn(t) === connection) t.capColorAt = 0;
      setTimeout(() => updateCaption(true), 150);
    }
    kickThemePrep(0);
  };
  setBrowserScheme(connection, job.label, { signal: controller.signal, nativeWindowCheck: job.type === 'chrome', priority: visible })
    .then(finished, () => finished({ verified: false, code: 'failed' }));
}
// 点开 / 切回一个窗口时：它要是正在后台换主题（还没显示），让它停下，窗口马上显示
function yieldThemePrep(t) {
  const connection = themeConn(t), job = connection && themePrep.get(connection);
  if (!job?.run || job.runVisible) return;
  job.run.abort(Error('theme-prep-yield'));
  releaseThemeActivationFor(connection);
  log('theme prep yield', job.type);
}
function abortThemePreps(reason) { for (const job of themePrep.values()) job.run?.abort(Error(reason)); }
// 窗口显示出来后取到了标签栏颜色：和指挥舱主题明显相反，说明它的主题还没换——当场换
function checkShownTheme(t, px) {
  const connection = themeConn(t), job = connection && themePrep.get(connection);
  if (!job || job.run || job.visible || themeSyncBusy || !t.revealedAt || Date.now() - t.revealedAt < 600) return;
  const light = ((px & 255) * 299 + ((px >> 8) & 255) * 587 + ((px >> 16) & 255) * 114) / 1000;   // GetPixel：0x00BBGGRR
  const wrong = themeValue() === 'dark' ? light > 170 : light < 90, now = Date.now();
  if (t.themeCheckFor !== t.revealedAt) { t.themeCheckFor = t.revealedAt; t.themeWrongAt = 0; }
  if (!wrong) { t.themeWrongAt = 0; return; }
  // 隔 0.3 秒以上连续两次都明显不对才算：刚显示时浏览器偶尔还没画完（一片黑），不因此误判
  if (!t.themeWrongAt) { t.themeWrongAt = now; return; }
  if (now - t.themeWrongAt >= 300) { job.visible = true; kickThemePrep(0); }
}
// 手动切换主题结束后：没确认成功的浏览器（设置页没打开、超时）在后台再补一次，每个主题只补一次
function queueThemeRetries() {
  const scheme = themeValue(), seen = new Set();
  for (const t of [...tabs, ...pending]) {
    const connection = themeConn(t);
    if (!connection || seen.has(connection) || !['chrome', 'ads', 'bit'].includes(t.type)) continue;
    seen.add(connection);
    const r = connection.browserSchemeResult;
    if ((r?.verified && r.scheme === scheme) || r?.code === 'policy-controlled' || connection.themeRetryScheme === scheme) continue;
    connection.themeRetryScheme = scheme;
    queueThemePrep(connection, t.name, t.type);
  }
}
const limitNativeTheme = createTaskLimiter(2);
// 浏览器自己的顶栏（标签栏、地址栏）：就是 Chrome 设置里“外观 → 模式”。在后台开一下这个分身的外观设置页，
// 用设置页自己的接口把模式改成浅色 / 深色，马上关掉 —— 和你手动去设置里点一下一样，立刻生效，不用重开窗口。
async function applyNativeColorScheme(value, loadModule = url => import(url)) {
  // Chromium's settings page uses a dedicated Mojo ThemeService handler. The raw
  // color_scheme preferences are not generally allowlisted by settingsPrivate.
  const findAppearance = () => {
    if (typeof document === 'undefined') return null;
    const roots = [document];
    for (let i = 0; i < roots.length; i++) {
      const appearance = roots[i].querySelector('settings-appearance-page');
      if (appearance) return appearance;
      for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
    }
    return null;
  };
  const page = findAppearance();
  const policy = page?.themePolicyColorPref_ || page?.prefs?.autogenerated?.theme?.policy?.color;
  if (page?.isForcedTheme_ || policy?.enforcement === 'ENFORCED') return {verified:false,code:'policy-controlled',backend:'theme-service'};
  const validProxy = proxy => proxy?.handler?.setColorSchemeMode && proxy.handler.initializeColorSchemeMode && proxy.callbackRouter?.setColorSchemeMode?.addListener && proxy.callbackRouter.removeListener;
  let proxy = page?.colorSchemeModeBrowserProxy_;
  // 有的内核（如 Chromium 122）设置页不叫 colorSchemeModeBrowserProxy_，而是把它拆成两个字段：
  // colorSchemeModeHandler_（发请求）和 colorSchemeModeCallbackRouter_（收回报）。直接用设置页自己的这一对，
  // 回报才对得上；另外加载一份接口模块会自建一条新通道，请求发出去了却收不到确认。
  if (!validProxy(proxy) && page?.colorSchemeModeHandler_ && page?.colorSchemeModeCallbackRouter_) {
    proxy = { handler: page.colorSchemeModeHandler_, callbackRouter: page.colorSchemeModeCallbackRouter_ };
  }
  if (!validProxy(proxy)) {
    // Both module layouts are shipped by Chromium: generated factory in newer
    // releases and the BrowserProxy singleton in older SunBrowser kernels.
    for (const url of [
      'chrome://resources/cr_components/customize_color_scheme_mode/customize_color_scheme_mode.mojom-webui.js',
      'chrome://resources/cr_components/customize_color_scheme_mode/browser_proxy.js',
    ]) {
      try {
        let timer;
        const module = await Promise.race([loadModule(url),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('module-timeout')),1500);})]).finally(()=>clearTimeout(timer));
        proxy = module.browserProxyFactory?.getInstance?.() || module.CustomizeColorSchemeModeBrowserProxy?.getInstance?.();
        if (validProxy(proxy)) break;
      } catch {}
    }
  }
  if (validProxy(proxy)) {
    return new Promise(resolve => {
      let finished = false, listener;
      const finish = result => {
        if (finished) return;
        finished = true; clearTimeout(deadline);
        if (listener != null) { try { proxy.callbackRouter.removeListener(listener); } catch {} }
        resolve({...result,backend:'theme-service'});
      };
      const deadline = setTimeout(()=>finish({verified:false,code:'theme-service-unconfirmed'}),2500);
      try {
        listener = proxy.callbackRouter.setColorSchemeMode.addListener(mode => {
          if (mode === value) finish({verified:true,code:'theme-service-confirmed'});
        });
        proxy.handler.setColorSchemeMode(value);
        // This callback is supplied by the browser process and reads ThemeService;
        // a DOM select value or a locally changed property is never confirmation.
        proxy.handler.initializeColorSchemeMode();
      } catch { finish({verified:false,code:'theme-service-disconnected'}); }
    });
  }
  // Compatibility only for vendor kernels which expose these preferences.
  return new Promise(resolve => {
    let finished = false;
    const finish = result => { if(finished)return;finished=true;clearTimeout(deadline);resolve({...result,backend:'settings-private'}); };
    const deadline = setTimeout(()=>finish({verified:false,code:'theme-api-unavailable'}),1200);
    const api = typeof window === 'undefined' ? null : window.chrome?.settingsPrivate;
    if (!api?.getPref || !api?.setPref) return finish({verified:false,code:'theme-api-unavailable'});
    const keys = ['browser.theme.color_scheme2','browser.theme.color_scheme'];
    const next = index => {
      if (finished) return;
      if (index >= keys.length) return finish({verified:false,code:'theme-api-unavailable'});
      const key = keys[index];
      try { api.getPref(key,pref => {
        if (finished) return;
        if (chrome.runtime?.lastError || typeof pref?.value !== 'number') return next(index+1);
        if (pref.enforcement === 'ENFORCED' || pref.userControlDisabled) return finish({verified:false,code:'policy-controlled'});
        try { api.setPref(key,value,'',accepted => {
          if (finished) return;
          if (chrome.runtime?.lastError || accepted === false) return finish({verified:false,code:'preference-rejected'});
          try { api.getPref(key,actual => {
            if (finished) return;
            finish(!chrome.runtime?.lastError && actual?.value === value ? {verified:true,code:'preference-confirmed'} : {verified:false,code:'readback-mismatch'});
          }); } catch { finish({verified:false,code:'readback-unavailable'}); }
        }); } catch { finish({verified:false,code:'preference-rejected'}); }
      }); } catch { next(index+1); }
    };
    next(0);
  });
}
function setBrowserScheme(cdp, label, options = {}) {
  if (!cdp) return Promise.resolve({verified:false,code:'no-connection'});
  const scheme=themeValue();
  // priority：正显示着的窗口当场换主题，不排在后台那些窗口后面（只多占一个名额）
  const run=()=>options.priority?updateBrowserScheme(cdp,label,scheme,options):limitNativeTheme(()=>updateBrowserScheme(cdp,label,scheme,options),options.signal);
  const task=(cdp.schemeTask||Promise.resolve()).catch(()=>{}).then(run)
    .catch(()=>({verified:false,code:options.signal?.aborted?'cancelled':'protocol-unavailable'}));
  cdp.schemeTask=task;return task;
}
async function updateBrowserScheme(cdp, label, scheme, options = {}) {
  if (options.signal?.aborted || scheme !== themeValue()) return {verified:false,code:'superseded'};
  if(!options.serial && cdp.browserSchemeResult?.verified && cdp.browserSchemeResult.scheme===scheme)return cdp.browserSchemeResult;
  const deadline=Math.min(options.deadline || Infinity,Date.now()+15000);
  const call=(method,params={},timeout=3000,sessionId)=>{
    if(options.signal?.aborted || scheme!==themeValue())throw Error('theme-cancelled');
    const remaining=deadline-Date.now();
    if(remaining<=0)throw Error('theme-deadline');
    return cdp.send(method,params,Math.min(timeout,remaining),sessionId);
  };
  const value=scheme==='dark'?2:1;
  let targetId='',stage='create-settings',product='unknown',cleanup=null;
  const closeOwned=()=>targetId?(cleanup ||= cdp.send('Target.closeTarget',{targetId},3000).catch(()=>{})):Promise.resolve();
  const abortOwned=()=>{void closeOwned();};
  options.signal?.addEventListener('abort',abortOwned,{once:true});
  const remember=result=>{
    const status={...result,stage,product};
    if(!options.signal?.aborted)cdp.browserSchemeResult={scheme,...status};
    log('browser scheme',scheme,status.backend||'-',status.code,stage,product);return status;
  };
  try {
    const version=await call('Browser.getVersion').catch(()=>null);
    if(/^[A-Za-z .-]+\/[0-9.]+$/.test(version?.product||''))product=version.product;
    // 直接在“正常的后台标签页”里打开设置页：
    // - 不用隐藏页面：没有归属窗口的隐藏页面加载设置页，会让 Chrome 156 崩溃（在 Chromium 156 上复现过）；
    // - 不先开空白页再跳转：跳过去时设置页要换进程，紧接着的询问会撞上“页面环境已销毁”，
    //   R10 在 ADS（SunBrowser）上大多失败在这一步（日志：protocol-unavailable load-settings）。
    const created=await call('Target.createTarget',{url:'chrome://settings/appearance',background:true},5000);
    targetId=created.targetId;
    if(options.nativeWindowCheck){
      stage='check-window-context';
      const owner=await call('Browser.getWindowForTarget',{targetId},3000);
      if(!Number.isInteger(owner?.windowId))return remember({verified:false,code:'no-window-context'});
    }
    stage='attach-settings';
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true},5000);
    stage='load-settings';
    let ready=false;
    for(let attempt=0;attempt<60 && Date.now()<deadline && !options.signal?.aborted && scheme===themeValue();attempt++){
      // 页面还在加载、刚换过进程时，询问会临时报错：等一下再问，不算失败
      const state=await call('Runtime.evaluate',{expression:"location.protocol === 'chrome:' && location.hostname === 'settings' && document.readyState !== 'loading'",returnByValue:true},1500,sessionId).catch(()=>null);
      if(state?.result?.value===true){ready=true;break;}
      await sleep(Math.min(120,Math.max(0,deadline-Date.now())));
    }
    if(options.signal?.aborted || scheme!==themeValue())return {verified:false,code:'cancelled'};
    if(!ready)return remember({verified:false,code:'settings-not-ready'});
    stage='apply-theme';
    const expression='('+applyNativeColorScheme.toString()+')('+value+')';
    const out=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},10000,sessionId);
    const result=!out?.exceptionDetails&&out?.result?.value;
    return remember(result&&typeof result.verified==='boolean'?result:{verified:false,code:'runtime-error'});
  } catch { return remember({verified:false,code:options.signal?.aborted?'cancelled':Date.now()>=deadline?'theme-timeout':'protocol-unavailable'}); }
  finally { options.signal?.removeEventListener('abort',abortOwned); await closeOwned(); }
}
// R25：手动切换主题：遮罩下面只换正在看的那个浏览器（最多等 6 秒）；其它浏览器本来就藏着，掀开遮罩以后在后台换（同时最多 2 个）。
// 以前要等所有浏览器都换完才掀开：开着 13 个 ADS 环境时，整个窗口要盖 10–25 秒，超过 25 秒还报“主题同步未完成”（R23 日志）。
// 藏着的浏览器晚几秒换看不出来；还没换好就点开它：照常马上显示，看到颜色不对当场换（checkShownTheme）。
// 网页的浅色 / 深色（prefers-color-scheme）很快：所有浏览器都马上发，不用等。
const THEME_FRONT_WAIT = 6000;
async function applyThemeEverywhere(options = {}) {
  const front = activeTab(), frontConn = front && ['chrome','ads','bit'].includes(front.type) ? themeConn(front) : null;
  const seen = new Set();
  let background = 0, frontTab = null;
  for (const t of [...tabs, ...pending]) {
    if (!['chrome','ads','bit'].includes(t.type)) continue;
    const cdp = themeConn(t);
    if (!cdp || seen.has(cdp)) continue;
    seen.add(cdp);
    if (cdp === frontConn) { frontTab = t; continue; }
    for (const sid of cdp.pages || []) emulate(cdp, sid);
    queueThemePrep(cdp, t.name, t.type); background++;
  }
  const done = (details, failures = 0, pageFailures = 0) => ({ total: details.length, failures, pageFailures, background, nextOpen: 0, details });
  if (!frontTab) return done([]);
  const browser = frontTab.type === 'ads' ? 'ADS' : frontTab.type === 'bit' ? 'Bit' : 'Chrome', cdp = frontConn;
  const pages = cdp.pages ? [...cdp.pages] : [];
  const run = new AbortController(), stop = () => run.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', stop, { once: true });
  let timer, result;
  try {
    result = await Promise.race([
      setBrowserScheme(cdp, frontTab.name, { ...options, signal: run.signal, nativeWindowCheck: frontTab.type === 'chrome', priority: true }),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), THEME_FRONT_WAIT); }),
    ]);
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', stop); }
  if (options.signal?.aborted) return done([{ browser, verified: false, code: 'cancelled' }]);
  if (!result) {
    // 正在看的这个浏览器回应慢：先掀开遮罩，它显示着接着换（和“显示出来颜色不对当场换”走同一条路）
    run.abort(Error('theme-front-slow'));
    queueThemePrep(cdp, frontTab.name, frontTab.type);
    const job = themePrep.get(cdp); if (job) job.visible = true;
    log('theme front slow', frontTab.type);
    result = { verified: false, code: 'deferred' };
  }
  // Read media state back without waiting on animation frames of hidden tabs.
  let pageFailures = 0;
  await Promise.all(pages.filter(sid => cdp.pages?.has(sid)).map(async sid => {
    try {
      const remaining = () => Math.max(1, Math.min(1200, (options.deadline || Date.now() + 1200) - Date.now()));
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: themeValue() }] }, remaining(), sid);
      if (options.signal?.aborted) throw Error('theme-cancelled');
      const read = await cdp.send('Runtime.evaluate', { expression: "matchMedia('(prefers-color-scheme: " + themeValue() + ")').matches", returnByValue: true }, remaining(), sid);
      if (read?.result?.value !== true) pageFailures++;
    } catch { pageFailures++; }
  }));
  const failed = !result.verified && !['superseded', 'deferred', 'cancelled'].includes(result.code);
  return done([{ browser, ...result, pageFailures }], failed ? 1 : 0, pageFailures);
}
function themeDiagnostic() {
  const seen = new Set(), browsers = [];
  for (const t of [...tabs,...pending]) {
    if (!['chrome','ads','bit'].includes(t.type)) continue;
    const cdp = t.pipe || t.cdp, key = cdp || t.key || t;
    if (seen.has(key)) continue; seen.add(key);
    const result = cdp?.browserSchemeResult;
    const safeCode = value => /^[a-z0-9-]{1,60}$/.test(value || '') ? value : 'unknown';
    browsers.push({browser:t.type === 'ads' ? 'ADS' : t.type === 'bit' ? 'Bit' : 'Chrome',
      scheme:['dark','light'].includes(result?.scheme) ? result.scheme : null,
      verified:result?.verified === true, code:safeCode(t.ordinary ? 'browser-managed' : result?.code || (cdp ? 'not-checked' : 'no-connection')),
      stage:safeCode(result?.stage || 'connect'), backend:safeCode(result?.backend),
      product:/^[A-Za-z .-]+\/[0-9.]+$/.test(result?.product || '') ? result.product : 'unknown'});
  }
  return {app:'Beyond',build:'R12',theme:themeValue(),transition:{mode:'coordinated',...lastThemeTransition},browsers};
}
// ADS 环境：用 AdsPower 返回的浏览器调试地址（ws://…/devtools/browser/…）连上去，只用来设主题
function wsCdp(url) {
  return new Promise((resolve, reject) => {
    let ws; try { ws = new WebSocket(url); } catch (e) { return reject(e); }
    const api = cdpTransport(raw => ws.send(raw));
    const failed = error => { clearTimeout(timer); api.fail(error); reject(error); try { ws.close(); } catch {} };
    const timer = setTimeout(() => failed(new Error('调试连接超时')), 8000);
    ws.onmessage = ev => api.receive(String(ev.data));
    ws.onopen = () => { clearTimeout(timer); resolve(api); };
    ws.onerror = () => failed(new Error('调试连接失败'));
    ws.onclose = () => { clearTimeout(timer); const e = new Error('调试连接已断开'); api.fail(e); reject(e); };
    api.close = () => { api.fail(new Error('调试连接已关闭')); ws.close(); };
  });
}

// Theme acknowledgements belong only to the commander renderer and a live token.
function validThemeWindow(t){return !!W&&!!t&&t.windowPid>0&&W.IsWindow(t.hwnd)&&win32.pid(t.hwnd)===t.windowPid;}
function guardThemeActivation(t){
  if(!validThemeWindow(t)||!['chrome','ads','bit'].includes(t.type)||themeActivationGuards.has(t.hwnd))return;
  const saved=setNoActivate(t.hwnd);                 // R25：正忙的不去改（改样式要等它回应）
  if(saved)themeActivationGuards.set(t.hwnd,{pid:saved.pid,hadNoActivate:saved.had});
}
function releaseThemeGuard(hwnd,saved){
  try{if(W&&W.IsWindow(hwnd)&&win32.pid(hwnd)===saved.pid&&!saved.hadNoActivate)clearNoActivate(hwnd,saved.pid);}catch{log('theme activation restore failed');}
}
function releaseThemeActivation(){
  for(const [hwnd,saved] of themeActivationGuards)releaseThemeGuard(hwnd,saved);
  themeActivationGuards.clear();
}
// 只放开某一个浏览器的窗口（后台单独换主题做完 / 让给用户时）；手动切换进行中时由切换结束统一放开
function releaseThemeActivationFor(connection){
  if(themeSyncBusy||!connection)return;
  for(const t of tabs){
    if(themeConn(t)!==connection)continue;
    const saved=themeActivationGuards.get(t.hwnd);
    if(saved){releaseThemeGuard(t.hwnd,saved);themeActivationGuards.delete(t.hwnd);}
  }
}
let themePaintSerial=0;
const themePaintWaiters=new Map();
ipcMain.handle('themePainted', (event,token)=>{if(event.sender!==mainWin?.webContents||!Number.isSafeInteger(token))return false;const done=themePaintWaiters.get(token);if(done){themePaintWaiters.delete(token);done(true);}return true;});
async function commitThemePaint(mode, state, caption){
  if(!mainWin||mainWin.isDestroyed())return false;
  const token=++themePaintSerial;
  let timer;
  const painted=new Promise(resolve=>{
    themePaintWaiters.set(token,value=>{clearTimeout(timer);resolve(value);});
    timer=setTimeout(()=>{themePaintWaiters.delete(token);resolve(false);},1500);
  });
  mainWin.webContents.send('themeCommit',{token,theme:mode,state,caption});
  return painted;
}
async function presentTheme(mode,result,options){
  options.check();
  result.paintConfirmed=await commitThemePaint(mode,snapshot(),null);
  options.check();
  themeCaption=null;
  const t=activeTab();
  const current=()=>!options.signal.aborted&&activeTab()===t&&validThemeWindow(t)&&!quitting&&!away()&&!awaitingHostRect;
  if(current()&&!t.loose&&!W.IsHungAppWindow(t.hwnd)){
    unparkTab(t);
    const r=targetRect(t);
    if(r&&!t.deferred&&!t.parked){
      if(t.lifted)lowerNow(t,'theme');const f=embedFrame(t,r);if(topInset(t))topClip(t,f.w,f.h,topInset(t));win32.place(t.hwnd,f);showTab(t,true);nudgeVisibility(t);   // R45：换主题后显示时也先剪好，原生顶栏不闪
      await sleep(120);
      if(current()&&clipWanted(t)){
        const k=(W.GetDpiForWindow(t.hwnd)||96)/96;
        if(!t.capH){t.capH=Math.round(42*k);t.capK=k;}
        const rc={};W.GetWindowRect(t.hwnd,rc);
        const point={x:rc.right-(Math.round(CAP_W*k)+2)-Math.round(4*k),y:rc.top+Math.round(2*k)};
        let previousColor=null,stableSamples=0;
        for(let attempt=0;attempt<8;attempt++){
          if(!current())break;
          await themeCurtain.sample(point,()=>updateCaption(true,true),options);
          if(!current())break;
          if(themeCaption&&t.capTheme===mode){stableSamples=themeCaption.color===previousColor?stableSamples+1:1;previousColor=themeCaption.color;if(stableSamples>=2)break;}
          await sleep(40);
        }
        result.captionConfirmed=!!themeCaption&&t.capTheme===mode&&stableSamples>=2;
      }
      options.check();
      if(validThemeWindow(t)&&(overlay||!current()))showTab(t,false);
    }
  }
  options.check();
  result.paintConfirmed=(await commitThemePaint(mode,null,themeCaption))&&result.paintConfirmed;
  options.check();
  lastThemeTransition={scheme:mode,stage:'complete',nativeFailures:result.failures,pageFailures:result.pageFailures,paintConfirmed:result.paintConfirmed,captionConfirmed:result.captionConfirmed!==false};
  capFillKey=themeCaption?JSON.stringify(themeCaption):'';
}
const themeCoordinator=createThemeCoordinator({
  begin:async options=>{
    options.check();
    if(quitting||!mainWin||mainWin.isDestroyed())throw Error('theme-owner-closed');
    abortThemePreps('theme-manual-transition');
    themeSyncBusy=true;themeCaption=null;windowGroup?.cancel();placementQueue?.clear();
    if(typeof setFrozen==='function')for(const t of tabs)if(t.frozen)await setFrozen(t,false);   // R60：冻着的网页换不了主题：先解冻
    themeCurtain ||= createThemeCurtain({BrowserWindow,owner:mainWin,file:path.join(__dirname,'ui','theme-transition.html'),sleep,native:()=>W});
    await themeCurtain.begin(themeValue(),options);
    options.check();
    for(const t of tabs)if(t.lifted&&!t.liftBusy&&!W.IsHungAppWindow(t.hwnd)){if(W.IsWindowVisible(t.hwnd))W.ShowWindow(t.hwnd,SW.HIDE);lowerNow(t,'theme');}   // R61：遮罩盖好了再把独立窗口藏好、换回子窗口（换主题那套按子窗口写的）
    // R25：只有正在看的那个浏览器在遮罩下面换主题，只给它加“不抢焦点”保护；其它的本来就藏着，掀开以后在后台换
    const front=activeTab();
    if(W)for(const t of tabs){if(['chrome','ads','bit'].includes(t.type)&&validThemeWindow(t)){if(t===front)guardThemeActivation(t);showTab(t,false);parkTab(t);}}
  },
  apply:async(mode,options)=>{
    options.check();
    config.theme=mode;saveConfig();nativeTheme.themeSource=mode;
    mainWin.setBackgroundColor(mode==='dark'?'#02050d':'#e8eef7');
    return {ok:true,...await applyThemeEverywhere(options)};
  },
  present:presentTheme,
  end:error=>{
    // Hide the cover before any cross-process window call can delay cleanup.
    try { themeCurtain?.end(); }
    finally {
      themeSyncBusy=false;
      try{releaseThemeActivation();}finally{layout();push();}
      // 切主题期间不给浏览器焦点（activate 会直接返回）：切完了还给你正在用的那个，不然要先点一下才能打字
      setTimeout(()=>{const t=activeTab();if(t&&!overlay&&mainWin&&!mainWin.isDestroyed()&&mainWin.isFocused()&&(cursorInHost()))activate(t);},60);
    }
    if(error){const code=/^[a-z-]{1,60}$/.test(error.message||'')?error.message:'unknown';lastThemeTransition={scheme:themeValue(),stage:'failed',code};log('theme transition failed',code);}
    // R14：这次没确认成功的浏览器，后台再补一次（藏着的窗口藏着做；正在看的那个颜色不对就当场换）
    try{queueThemeRetries();}catch(e){log('theme retry queue',e.message);}
    themePrepQuietUntil=Date.now()+1200;               // R25：刚掀开遮罩、正在显示：后台的等 1.2 秒再开始，不和显示抢
    kickThemePrep(1200);
  },
});
h('setTheme', th=>themeCoordinator.request(th));
// ---- R51：维护（一键更新 / 撤销、导出诊断、每天自动备份）
let pendingUpdate = null;
h('updatePick', async () => {
  const r = await dialog.showOpenDialog(mainWin, { title: '选择出海指挥舱更新包', properties: ['openFile'], filters: [{ name: '更新包', extensions: ['zip'] }] });
  if (r.canceled || !r.filePaths?.[0]) return { cancelled: true };
  try {
    const plan = maint.planUpdate(r.filePaths[0], ROOT); pendingUpdate = plan;
    log('update plan', path.basename(plan.zipFile), plan.count, 'files', plan.from, '->', plan.to);
    return { ok: true, zip: path.basename(plan.zipFile), count: plan.count, from: plan.from, to: plan.to, signal: plan.signal, kept: plan.skipped.length,
      older: !!(plan.from && plan.to && plan.to.localeCompare(plan.from, 'en', { numeric: true }) < 0) };
  } catch (e) { log('update plan failed', e.message); return { ok: false, error: e.message }; }
});
h('updateApply', async () => {
  const plan = pendingUpdate; pendingUpdate = null;
  if (!plan) return { ok: false, error: '请重新选择更新包' };
  try {
    const res = maint.applyUpdate(plan, ROOT);
    try { maint.pruneUpdates(ROOT); } catch {}
    fs.writeFileSync(path.join(ROOT, 'backups', 'last-update.json'), JSON.stringify({ at: Date.now(), from: res.from, to: res.to, signal: res.signal, readme: res.readme, shown: false }));
    log('update applied', res.replaced, 'replaced', res.added, 'added', res.from, '->', res.to, res.dir);
    setTimeout(() => { relaunchAfterQuit = true; shutdown(); }, 600);   // 关掉浏览器、重新打开指挥舱
    return { ok: true, ...res };
  } catch (e) { log('update failed', e.message); return { ok: false, error: e.message }; }
});
// R67：设置里显示版本号。来源和导出诊断包里的“版本.json”一样：主程序版本取自本文件里的 log('build', …) 那一行
// （导入更新包时也是按这一行判断新旧），翻译补丁取 patch/manifest.json，Signal 网页桥取随指挥舱附带的安装包
function versionLabel(build) {
  const m = /^commander-r(\d+)([a-z]?)(?:-(.*))?$/.exec(String(build || ''));
  if (!m) return String(build || '') || '未知';
  const fix = /(?:^|-)fix(\d+)$/.exec(m[3] || '');
  return 'R' + m[1] + m[2] + (fix ? '.' + fix[1] : '');
}
let ownBuild = null;
function versionInfo() {
  if (ownBuild === null) { try { ownBuild = maint.buildOf(fs.readFileSync(__filename, 'utf8')); } catch { ownBuild = ''; } }
  let patch = ''; try { patch = String(JSON.parse(fs.readFileSync(path.join(PATCH_DIR, 'manifest.json'), 'utf8')).version || ''); } catch {}
  const bridge = bridgeVersionOf(path.join(ROOT, 'Signal-web', 'signalwebapp-main.zip'));
  let lu = null; try { lu = maint.lastUpdate(ROOT); } catch {}
  return {
    build: ownBuild, label: versionLabel(ownBuild), patch, bridge: bridge ? 'media.' + bridge : '',
    lastUpdate: lu && lu.at ? { at: lu.at, from: lu.from || '', to: lu.to || '', fromLabel: lu.from ? versionLabel(lu.from) : '', toLabel: lu.to ? versionLabel(lu.to) : '' } : null,
    electron: process.versions.electron || '', chromium: process.versions.chrome || '', os: (IS_WIN ? 'Windows ' : process.platform + ' ') + require('os').release(),
  };
}
h('versionInfo', () => versionInfo());
h('copyText', text => { clipboard.writeText(String(text || '').slice(0, 4000)); return true; });
h('updateLast', () => { const u = maint.lastUpdate(ROOT); return u ? { at: u.at, zip: u.zip, from: u.from, to: u.to, count: (u.replaced || []).length + (u.added || []).length } : null; });
h('updateRollback', async () => {
  const u = maint.lastUpdate(ROOT); if (!u) return { ok: false, error: '没有可以撤销的更新' };
  try { maint.rollback(u.dir, ROOT); log('update rolled back', u.zip, u.to, '->', u.from); setTimeout(() => { relaunchAfterQuit = true; shutdown(); }, 600); return { ok: true, from: u.to, to: u.from }; }
  catch (e) { log('rollback failed', e.message); return { ok: false, error: e.message }; }
});
// 更新后重启：提示一下装好了；网页桥也有新版本的，问要不要现在更新
h('updateNotice', () => {
  const f = path.join(ROOT, 'backups', 'last-update.json');
  try { const n = JSON.parse(fs.readFileSync(f, 'utf8')); if (n.shown || Date.now() - n.at > 30 * 60000) return null; n.shown = true; fs.writeFileSync(f, JSON.stringify(n)); return n; } catch { return null; }
});
h('signalUpdateRun', async () => {
  const bat = path.join(ROOT, 'Signal-web', '更新并检查.bat');
  if (!fs.existsSync(bat)) return { ok: false, error: '找不到 Signal 更新脚本。' };
  const error = await shell.openPath(bat);
  return error ? { ok: false, error } : { ok: true };
});
function diagState() {
  return { at: new Date().toISOString(), versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, os: require('os').release(), dpi: (() => { try { return screen.getPrimaryDisplay().scaleFactor; } catch { return 0; } })() },
    theme: config.theme, engines: { ...engines }, hy: (() => { try { return hyState(); } catch { return null; } })(),
    tabs: tabs.map(t => ({ id: t.id, type: t.type, name: t.name, mode: t.mode, parked: !!t.parked, deferred: !!t.deferred, topH: t.topH ?? null, nativeBar: !!t.nativeBar, inL: t.inL || 0, conn: !!(t.pipe || t.cdp), themePages: (t.cdp || t.pipe)?.pages?.size ?? null })),
    workspaces: (config.adsWorkspaces || []).length + ' ADS / ' + (config.bitWorkspaces || []).length + ' 比特', activeId, crmSync: (() => { try { const h = crmHub(); return { contacts: Object.keys(h.contacts || {}).length, browsers: Object.keys(h.bases || {}).length, rev: h.rev }; } catch { return null; } })() };
}
h('diagExport', async () => {
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  const r = await dialog.showSaveDialog(mainWin, { title: '导出诊断包', defaultPath: path.join(app.getPath('desktop'), `出海指挥舱-诊断-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.zip`), filters: [{ name: '诊断包', extensions: ['zip'] }] });
  if (r.canceled || !r.filePath) return { cancelled: true };
  flushLogSync();
  let extra = {}; try { extra = { state: diagState(), health: healthMon.exportSafe(), gpuResets: gpuReset.list.slice(), gpuChecked: gpuReset.at, versions: { bridge: bridgeVersionOf(path.join(ROOT, 'Signal-web', 'signalwebapp-main.zip')), panel: panelBuildOf(path.join(ROOT, 'Signal-web', 'SignalPanel.ps1')) } }; } catch (e) { extra = { state: { error: e.message } }; }
  await fs.promises.writeFile(r.filePath, maint.diagnosticZip(ROOT, extra));
  log('diagnostic exported', r.filePath);
  return { ok: true, file: r.filePath };
});
// 每天自动备份（启动时一次，之后每 6 小时看一次日期）
function autoBackup() { try { if (!flushCrm()) return; const r = maint.dailyBackup(ROOT); if (!r.skipped) log('daily backup', r.dir, r.files); } catch (e) { log('daily backup failed', e.message); } }
h('backupNow', () => { if (!flushCrm(true)) return { ok: false, error: '客户跟进仍未写入磁盘，未创建备份。' }; saveConfig(); const r = maint.dailyBackup(ROOT, { manual: true }); log('manual backup', r.dir); return { ok: true, name: path.basename(r.dir) }; });
h('backupList', () => maint.listBackups(ROOT).map(b => ({ name: b.name, files: b.files, at: b.at })));
h('backupRestore', name => {
  // 设置还在内存里、退出过程中还会写：等指挥舱收完、最后一刻再把备份放回去，然后重新打开
  name = String(name || '');
  if (!maint.listBackups(ROOT).some(b => b.name === name && b.files.length)) return { ok: false, error: '没找到可恢复的备份文件' };
  pendingRestore = name; setTimeout(() => { relaunchAfterQuit = true; shutdown(); }, 600); return { ok: true };
});
h('backupOpen', () => { const d = path.join(ROOT, 'backups', 'daily'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); return true; });
h('exportThemeDiagnostic', async () => {
  const r = await dialog.showSaveDialog(mainWin,{title:'导出主题诊断',defaultPath:path.join(app.getPath('documents'),'Beyond-theme-diagnostic.json'),filters:[{name:'主题诊断',extensions:['json']}]});
  if (r.canceled || !r.filePath) return {ok:false,cancelled:true};
  await fs.promises.writeFile(r.filePath,JSON.stringify(themeDiagnostic(),null,2),'utf8');
  return {ok:true};
});
// 右键菜单：用系统菜单，它显示在嵌入的浏览器上面，不用先把浏览器藏起来。返回点了哪一项（没点就是 null）
h('ctxMenu', items => new Promise(resolve => {
  let done = false; const finish = v => { if (!done) { done = true; resolve(v); } };
  const build = list => (Array.isArray(list) ? list : []).slice(0, 40).map(it => it && it.sep ? { type: 'separator' }
    : Array.isArray(it?.sub) ? { label: String(it.label || ''), enabled: it.enabled !== false, submenu: build(it.sub) }
    : { label: String(it?.label || ''), enabled: it?.enabled !== false, type: it?.checked ? 'checkbox' : 'normal', checked: !!it?.checked, click: () => finish(String(it.id)) });
  const tpl = build(items);
  if (!tpl.length || !mainWin) return finish(null);
  Menu.buildFromTemplate(tpl).popup({ window: mainWin, callback: () => setTimeout(() => finish(null), 0) });
}));
// ---- 资料与备份
// 指挥舱自己的设置：ADS 环境列表、备注、主题等。不含 API Key 和本机路径（换电脑不适用）
const BACKUP_KEYS = ['mutedBrowsers', 'autoLaunch', 'bgModes', 'bgSaver', 'pinnedTabs', 'ordinaryChrome', 'notes', 'aliases', 'icons', 'groups', 'groupOf', 'sidebarOrder', 'adsWorkspaces', 'adsHidden', 'bitWorkspaces', 'restoreOnStart', 'theme'];
h('exportConfig', async () => {
  const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const r = await dialog.showSaveDialog(mainWin, { title: '导出指挥舱设置', defaultPath: path.join(app.getPath('documents'), `出海指挥舱-设置备份-${stamp}.json`), filters: [{ name: '指挥舱设置备份', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return;
  const data = { app: '出海指挥舱', kind: 'settings-backup', version: 1, exportedAt: d.toISOString(), config: Object.fromEntries(BACKUP_KEYS.map(k => [k, config[k]])) };
  await fs.promises.writeFile(r.filePath, JSON.stringify(data, null, 2), 'utf8');
  toast(`已导出：${path.basename(r.filePath)}（ADS 环境 ${config.adsWorkspaces.length} 个，备注 ${Object.keys(config.notes).length} 条）`, 'ok');
});
h('importConfig', async () => {
  const r = await dialog.showOpenDialog(mainWin, { title: '导入指挥舱设置', properties: ['openFile'], filters: [{ name: '指挥舱设置备份', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return;
  let data; try { if ((await fs.promises.stat(r.filePaths[0])).size > 10 * 1024 * 1024) throw new Error('备份文件过大'); data = JSON.parse(await fs.promises.readFile(r.filePaths[0], 'utf8')); } catch { throw new Error('这个文件打不开，或者不是指挥舱的设置备份。'); }
  if (!data || data.kind !== 'settings-backup' || !data.config || typeof data.config !== 'object') throw new Error('这个文件不是指挥舱的设置备份。');
  const c = data.config;
  if (Array.isArray(c)) throw new Error('备份配置格式无效。');
  if (c.aliases && typeof c.aliases === 'object' && !Array.isArray(c.aliases)) {
    for (const [k, v] of Object.entries(c.aliases)) if (isWsKey(k) && typeof v === 'string') config.aliases[k] = v.trim().slice(0, 60);
  }
  // 合并，不覆盖：已有的保留，备份里多出来的加进来；同一条备注以备份为准
  let addedAds = 0, notes = 0;
  if (c.notes && typeof c.notes === 'object') for (const [k, v] of Object.entries(c.notes)) if (isWsKey(k) && typeof v === 'string' && v) { config.notes[k] = v.slice(0, 80); notes++; }
  if (Array.isArray(c.adsWorkspaces)) for (const a of c.adsWorkspaces) if (a && a.userId && !config.adsWorkspaces.some(x => x.userId === String(a.userId))) {
    config.adsWorkspaces.push({ userId: String(a.userId), name: String(a.name || ''), serial: String(a.serial ?? '') }); addedAds++;
  }
  if (Array.isArray(c.bitWorkspaces)) for (const b of c.bitWorkspaces) if (b && b.id && !config.bitWorkspaces.some(x => x.id === String(b.id))) config.bitWorkspaces.push({ id: String(b.id), name: String(b.name || ''), seq: String(b.seq ?? ''), remark: String(b.remark || '') });
  if (Array.isArray(c.adsHidden)) config.adsHidden = [...new Set([...config.adsHidden, ...c.adsHidden.map(String)])].filter(id => !config.adsWorkspaces.some(a => a.userId === id));
  if (c.icons && typeof c.icons === 'object') for (const [k, v] of Object.entries(c.icons)) if (isWsKey(k) && v && typeof v === 'object') config.icons[k] = { bg: /^#[0-9a-f]{6}$/i.test(v.bg || '') ? v.bg : '', text: Array.from(String(v.text || '')).slice(0, 2).join(''), img: typeof v.img === 'string' && v.img.length < 120000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v.img) ? v.img : '' };
  if (Array.isArray(c.groups)) for (const g of c.groups) if (g && g.id && !config.groups.some(x => x.id === String(g.id))) config.groups.push({ id: String(g.id), name: groupName(g.name) || '未命名分组' });
  if (c.groupOf && typeof c.groupOf === 'object') for (const [k, v] of Object.entries(c.groupOf)) if (isWsKey(k) && config.groups.some(g => g.id === String(v))) config.groupOf[k] = String(v);
  if (Array.isArray(c.mutedBrowsers)) config.mutedBrowsers=cleanMuted(c.mutedBrowsers);
  if (c.pinnedTabs && typeof c.pinnedTabs === 'object') Object.assign(config.pinnedTabs,PinnedTabs.cleanGroups(c.pinnedTabs));
  if (c.sidebarOrder && typeof c.sidebarOrder === 'object') config.sidebarOrder = { ...config.sidebarOrder, ...SidebarOrder.clean(c.sidebarOrder, config.groups) };
  if (Array.isArray(c.ordinaryChrome)) {
    const known = new Set(listProfiles().map(n => 'chrome:' + n.toLowerCase()));
    config.ordinaryChrome = [...new Set(c.ordinaryChrome.filter(k => known.has(k)))];
  }
  if (c.autoLaunch && typeof c.autoLaunch === 'object') config.autoLaunch = { ...(config.autoLaunch || {}), ...Object.fromEntries(Object.entries(c.autoLaunch).filter(([k, v]) => v === true && isWsKey(k))) };
  if (typeof c.restoreOnStart === 'boolean') config.restoreOnStart = c.restoreOnStart;
  if (c.theme === 'dark' || c.theme === 'light') { config.theme = c.theme; nativeTheme.themeSource = config.theme; }
  saveConfig(); syncAdsWorkspaces(); updateUnreadIndicator(Date.now(),true); push();
  toast(`已导入：新加 ADS 环境 ${addedAds} 个，备注 ${notes} 条。`, 'ok');
});
// 翻译器的“资料与备份”页：翻译设置、话术、客户资料存在每个浏览器自己的扩展里，所以在当前窗口里打开那一页
h('openDataPage', async () => {
  const t = activeTab() || tabs.find(x => x.type === 'chrome' || x.type === 'ads' || x.type === 'bit');
  if (!t || (t.type !== 'chrome' && t.type !== 'ads' && t.type !== 'bit')) return toast('先打开一个 Chrome 分身、ADS 或比特环境：资料存在每个窗口自己里面，在哪个窗口打开就是哪个窗口的资料。', 'warn');
  if (activeId !== t.id) select(t.id, true);
  if (t.ordinary) {
    await openOrdinaryPage(t, DATA_URL);
    return toast('已请求打开这个分身的资料页。若 Chrome 提示找不到，请先启用 Beyond 扩展。');
  }
  if (t.type === 'chrome' && t.pipe) await t.pipe.send('Target.createTarget', { url: DATA_URL }, 8000);
  else if ((t.type === 'ads' || t.type === 'bit') && t.port) { const res = await fetch(`http://127.0.0.1:${t.port}/json/new?${DATA_URL}`, { method: 'PUT', signal: AbortSignal.timeout(4000) }); if (!res.ok) throw new Error('没能在这个环境里打开资料页。'); }
  else throw new Error('这个窗口打不开资料页（不是指挥舱启动的）。');
  toast(`已在「${t.name}」里打开“资料与备份”页。`, 'ok');
});
h('setEmbedMode', mode => { config.embedMode = mode === 'child' ? 'child' : 'dock'; saveConfig(); push(); toast(config.embedMode === 'child' ? '已切到兼容模式，之后打开的窗口生效。' : '已切回默认的停靠模式，之后打开的窗口生效。', 'ok'); });
h('win', action => { if (action === 'tray') return workspaceTray.hide(); if (action === 'min') { log('host minimize from window control'); mainWin.minimize(); } else if (action === 'max') mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize(); });
// ------------------------------------------------------------ 右键菜单：单独的小窗口
// 以前菜单画在界面里，被嵌进来的浏览器挡住，只好在菜单开着时把浏览器藏起来（看起来就是“载入中”）。
// 现在菜单是一个归属指挥舱的透明小窗口，永远浮在浏览器上面，浏览器不用动。
let menuWin = null, menuDone = null, menuAt = null, menuWatch = 0, menuSend = null;
function finishMenu(v) {
  clearTimeout(menuWatch);
  if (menuSend && menuWin && !menuWin.isDestroyed()) menuWin.webContents.off('did-finish-load', menuSend);
  menuSend = null;
  if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) menuWin.hide();
  const r = menuDone; menuDone = null; r?.(v ?? null);
}
// R16：小窗口没在规定时间里报上大小（卡住 / 崩了）：这次用界面里的菜单，小窗口扔掉，下次重建
function menuFallback(why) {
  log('menu window fallback', why);
  const w = menuWin; menuWin = null;
  finishMenu({ fallback: true });
  try { if (w && !w.isDestroyed()) w.destroy(); } catch {}
}
function ensureMenuWin() {
  if (menuWin && !menuWin.isDestroyed()) return menuWin;
  menuWin = new BrowserWindow({ parent: mainWin, frame: false, transparent: true, show: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, width: 280, height: 320,
    webPreferences: { preload: path.join(__dirname, 'menu-preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false } });   // 藏着时也不降速，下次打开马上就能出来
  menuWin.setMenu?.(null);
  menuWin.loadFile(path.join(__dirname, 'ui', 'menu.html'));
  menuWin.on('blur', () => finishMenu(null));               // 点到别处就关
  const self = menuWin;
  menuWin.on('closed', () => { if (menuWin === self) { menuWin = null; finishMenu(null); } });
  menuWin.webContents.on('render-process-gone', (_e, d) => { if (menuWin === self) menuFallback('gone ' + (d && d.reason)); });
  return menuWin;
}
ipcMain.on('menu:size', (_e, sz) => {
  if (!menuWin || menuWin.isDestroyed() || !menuAt || !sz) return;
  const w = Math.max(60, Math.min(600, Math.round(sz.w))), hgt = Math.max(30, Math.min(1200, Math.round(sz.h)));
  const wa = screen.getDisplayNearestPoint(menuAt).workArea, PAD = 10;     // 菜单在小窗口里左上留了 10 的阴影边
  let x = menuAt.x - PAD + 2, y = menuAt.y - PAD + 2;
  if (x + w > wa.x + wa.width) x = Math.max(wa.x, menuAt.x - w + PAD);     // 右边放不下：往左翻
  if (y + hgt > wa.y + wa.height) y = Math.max(wa.y, wa.y + wa.height - hgt);   // 下面放不下：往上挪
  menuWin.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: hgt });
  clearTimeout(menuWatch);
  if (!menuWin.isVisible()) { menuWin.show(); menuWin.focus(); }
});
ipcMain.on('menu:pick', (_e, id) => finishMenu(id));
h('popupMenu', (items, x, y, theme) => new Promise(resolve => {
  finishMenu(null);
  if (!mainWin || mainWin.isDestroyed()) return resolve(null);
  const w = ensureMenuWin();
  const b = mainWin.getContentBounds();
  menuAt = { x: Math.round(b.x + (Number(x) || 0)), y: Math.round(b.y + (Number(y) || 0)) };
  menuDone = resolve;
  const watch = ms => { clearTimeout(menuWatch); menuWatch = setTimeout(() => { if (menuDone === resolve && menuWin === w) menuFallback(`no answer in ${ms}ms`); }, ms); };
  const send = () => { if (menuSend === send) menuSend = null; if (!w.isDestroyed() && menuDone === resolve) { w.webContents.send('menu', { items, theme }); watch(1500); } };
  if (w.webContents.isLoading()) { menuSend = send; w.webContents.once('did-finish-load', send); watch(6000); } else send();
}));
h('quit', () => shutdown());

// Defer automatic ADS wake until after the first usable UI, without requiring
// a click. Session restoration may already start ADS; ensureAdsReady coalesces it.
// ------------------------------------------------------------ 比特浏览器（BitBrowser）
// 和 AdsPower 同一套：环境固定在左侧；打开时在屏幕外启动、收进指挥舱，不弹窗、不抢焦点；未读、主题、翻译补丁；
// 随指挥舱启动客户端（藏到托盘），退出时先确认环境已经关好、数据存好，才结束客户端。接口细节在 bit-browser.js。
let bitList = [], bitBoot = null, bitLaunchedByCommander = false, bitHiddenLaunchPid = 0, bitLoginWait = false, bitUserAt = 0, bitHideUntil = 0, bitHideBusy = false;
const bitOpening = new Map();
async function loadBitList() {
  bitList = [];
  if (!engines.bit) return;
  try { bitList = (await bit.listAll()).map(bit.profileOf).filter(b => b.id); } catch (e) { log('bit list', e.message); }
  syncBitWorkspaces();
}
function syncBitWorkspaces() {
  if (!bitList.length) return;
  let changed = false;
  const ids = new Set(bitList.map(b => b.id));
  const keep = config.bitWorkspaces.filter(b => ids.has(b.id) || tabs.some(t => t.key === 'bit:' + b.id));   // 比特浏览器里删掉的环境，这里也去掉（开着的除外）
  if (keep.length !== config.bitWorkspaces.length) { config.bitWorkspaces = keep; changed = true; }
  for (const w of config.bitWorkspaces) {
    const r = bitList.find(x => x.id === w.id);
    if (r && (r.name !== w.name || r.seq !== w.seq || r.remark !== w.remark)) { Object.assign(w, { name: r.name, seq: r.seq, remark: r.remark }); changed = true; }
  }
  if (changed) saveConfig();
}
function addBitWorkspace(id, name, seq = '', remark = '') {
  id = String(id);
  if (!config.bitWorkspaces.some(b => b.id === id)) { config.bitWorkspaces.push({ id, name: String(name || ''), seq: String(seq || ''), remark: String(remark || '') }); saveConfig(); }
}
function openBit(id, name, opts = {}) {
  const key = String(id);
  const epoch = opts.quiet ? selectionEpoch : ++selectionEpoch;
  if (bitOpening.has(key)) {
    const task = bitOpening.get(key);
    if (!opts.quiet) { task.launchIntent.quiet = false; task.launchIntent.epoch = epoch; }
    return task;
  }
  const launchIntent = { quiet: !!opts.quiet, epoch };
  const task = Promise.resolve().then(() => openBitImpl(key, name, { ...opts, launchIntent }));
  task.launchIntent = launchIntent;
  bitOpening.set(key, task);
  task.then(() => bitOpening.delete(key), () => bitOpening.delete(key));
  return task;
}
async function openBitImpl(id, name, opts = {}) {
  if (!engines.bit) await ensureBitReady({ quiet: !!opts.quiet });
  if (!engines.bit) return toast('比特浏览器本地接口不可用：请确认客户端已打开并登录、“本地 API”已开启（接口地址和 API Key 可在设置里改）。', 'warn');
  const key = 'bit:' + id, intent = opts.launchIntent;
  const open = tabs.find(t => t.key === key); if (open) return intent.quiet || intent.epoch !== selectionEpoch ? undefined : select(open.id, true);
  const starting = pending.find(p => p.key === key);
  if (starting) { if (!intent.quiet) { starting.quiet = false; starting.selectionEpoch = intent.epoch; starting.launchIntent = intent; } return; }
  const r = bitList.find(x => x.id === id);
  addBitWorkspace(id, name, r?.seq ?? '', r?.remark ?? '');
  if (!opts.quiet) toast(`正在启动比特浏览器环境「${name}」…`);
  keepBitHidden(20000);   // 比特浏览器启动环境时可能把自己的主界面弹出来：这段时间里替你藏回托盘
  try {
    // 有的比特浏览器版本会拒绝附加的启动参数（整个环境就打不开）：被明确拒绝时依次少带一些再试 ——
    // 逐步去掉可选参数，最后只请求完整补丁。窗口停放仍由已有连接处理。
    const quietArgs = opts.quiet ? ['--start-minimized'] : [];
    const tries = [[...quietArgs, `--load-extension=${PATCH_DIR}`, '--silent-debugger-extension-api', '--proxy-bypass-list=<-loopback>', '--window-position=-32000,-32000'], [...quietArgs, `--load-extension=${PATCH_DIR}`, '--proxy-bypass-list=<-loopback>', '--window-position=-32000,-32000'], [`--load-extension=${PATCH_DIR}`]];
    let data = null, level = 0;
    for (; level < tries.length; level++) {
      try { data = await bit.open(id, tries[level]); break; }
      catch (e) { if (!e.bitMsg) throw e; log('bit open rejected', level); if(level===tries.length-1) throw new Error('比特启动失败：'+e.message+'。请检查内核和扩展策略。'); }   // 只有比特浏览器明确拒绝才降级；连不上之类的直接报错
    }
    if (!data) throw new Error('内核未接受包含翻译补丁的启动请求。请检查客户端扩展策略或更新内核后再启动。');
    if (level > 0) log('bit open fell back', level);
    const portMatch = String(data?.http || '').match(/:(\d{2,5})(?:\/|$)/);   // “127.0.0.1:端口” 或 “http://127.0.0.1:端口/”
    const port = portMatch ? Number(portMatch[1]) : 0;
    // 进程号先从调试连接问浏览器要（最准）；3 秒内没拿到，再用比特浏览器返回的进程号
    const pend = { type: 'bit', name, key, bitId: id, pid: 0, pidHint: Number(data?.pid) || 0, started: Date.now(), port, deadline: Date.now() + 60000, nextScan: 0, quiet: !!opts.quiet, selectionEpoch: intent.epoch, launchIntent: intent };
    pending.push(pend); push();
    const wsUrl = typeof data?.ws === 'string' ? data.ws : '';
    if (wsUrl) wsCdp(wsUrl).then(c => {
      const owned = tabs.find(t => t.launchRecord === pend);
      if (quitting || (!pending.includes(pend) && !owned)) { c.close(); return; }
      pend.cdp = c; stowAdsWindow(c, pend, name); followTheme(c, name, false); const t = tabs.find(x => x.launchRecord === pend); if (t) t.cdp = c;
      for (const ms of ADS_TIDY_AT) setTimeout(() => tidyAdsTabs(c, name), ms);
    }).catch(e => log('bit cdp', e.message));
    if (opts.workbench) openWorkbenchTab(port, name).catch(e => log('workbench tab', e.message));   // 新建的环境：进去就是工作台
  } catch (e) { toast('比特浏览器启动环境失败：' + e.message, 'warn'); push(); }
}
async function removeBit(id) {
  id = String(id);
  const key = 'bit:' + id;
  if (pending.some(p => p.key === key)) throw new Error('这个环境正在启动，等它打开后再移除。');
  const t = tabs.find(x => x.key === key);
  config.bitWorkspaces = config.bitWorkspaces.filter(b => b.id !== id);   // 只是不在左侧显示，比特浏览器里的环境和数据不动
  delete config.notes[key]; delete config.groupOf[key]; delete config.pinnedTabs?.[key]; config.mutedBrowsers=config.mutedBrowsers?.filter(k=>k!==key) || []; if (config.bgModes) delete config.bgModes[key]; if (config.autoLaunch) delete config.autoLaunch[key]; forgetOpen(key); saveConfig(); push();
  if (t) await closeTab(t, true);
}
// 新建环境：直接用比特浏览器的接口建（不用去它的界面里点），建好后加进左侧并打开，进去就是工作台
async function createBitProfile(opts = {}) {
  await ensureBitReady();
  if (!engines.bit) throw new Error('比特浏览器本地接口不可用，没法新建环境。');
  const created = await bit.create({ name: opts.name, remark: opts.remark, proxy: opts.proxy || null });
  addBitWorkspace(created.id, created.name, created.seq, created.remark);
  log('bit profile created', created.id);
  toast(`已在比特浏览器里新建环境「${created.name}」，正在打开…`, 'ok');
  push();
  loadBitList().then(push).catch(() => {});
  openBit(created.id, created.name, { workbench: true });
  return { id: created.id };
}
// 客户端主界面（只认标题带“比特浏览器 / BitBrowser”的窗口，绝不碰正在收进指挥舱的环境窗口）
function bitClientWindows(pids) {
  if (!W || !pids.length) return [];
  const set = new Set(pids.map(Number)), out = [];
  const ours = new Set([...tabs, ...pending].map(x => Number(x.windowPid || x.pid || x.pidHint) || 0));
  W.EnumWindows(h => {
    const pid = win32.pid(h);
    if (set.has(pid) && !ours.has(pid) && /比特浏览器|BitBrowser/i.test(win32.title(h)) && (win32.exstyle(h) & WS_EX_TOOLWINDOW) === 0n) out.push(Number(h));
    return true;
  }, 0);
  return out;
}
async function keepBitHidden(ms) {
  if (!W || !bitLaunchedByCommander) return;   // 你自己打开的比特浏览器：不去动它
  bitHideUntil = Math.max(bitHideUntil, Date.now() + ms);
  if (bitHideBusy) return; bitHideBusy = true;
  try {
    let pids = [], next = 0;
    while (Date.now() < bitHideUntil && !quitting) {
      if (Date.now() - bitUserAt < 60000 || bitLoginWait) break;   // 你刚主动打开过 / 正在等你登录：不藏
      if (Date.now() >= next) { next = Date.now() + 2500; pids = await bit.clientPids().catch(() => []); }
      for (const h of bitClientWindows(pids)) if (W.IsWindowVisible(h) && !W.IsHungAppWindow(h)) { W.ShowWindowAsync(h, SW.HIDE); log('bit client hidden to tray'); }
      await sleep(150);
    }
  } finally { bitHideBusy = false; }
}
async function launchHiddenExe(exe, label) {
  const helper = path.join(__dirname, 'launch-hidden.ps1');
  const output = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', helper, '-Executable', exe], { env: (typeof helperEnv === 'function' ? helperEnv() : undefined) });
  let info; try { info = JSON.parse(String(output).trim()); } catch {}
  if (!info || !Number.isInteger(info.pid) || info.pid <= 0) throw new Error(`${label}隐藏启动失败，请手动打开${label}后重试。`);
  return info.pid;
}
async function startBitWithCommander(options = {}) {
  if (!IS_WIN) return;
  if ((await bit.clientPids()).length) return;   // 已经开着（你自己打开的）：不动它，退出时也不结束它
  const exe = await bit.findExe();
  if (!exe) { log('bit exe not found'); return options.quiet ? undefined : toast('没找到比特浏览器程序，没法自动启动。手动打开一次比特浏览器，下次就能自动启动了。', 'warn'); }
  if (exe !== config.bitExe) { config.bitExe = exe; saveConfig(); log('bit exe', exe); }
  try { bitHiddenLaunchPid = await launchHiddenExe(exe, '比特浏览器'); } catch (e) { log('bit hidden launch failed', e.message); toast(e.message, 'warn'); return; }
  bitLaunchedByCommander = true; log('bit hidden launch pid', bitHiddenLaunchPid);
  if (!options.quiet) toast('正在启动比特浏览器…');
  keepBitHidden(90000);
  let askedLogin = false;
  for (let i = 0; i < 90 && !quitting; i++) {
    await sleep(1000);
    if (await bit.find()) {
      engines.bit = true; await loadBitList(); push(); log('bit ready after', i + 1, 's');
      bitLoginWait = false; keepBitHidden(15000);
      return options.quiet ? undefined : toast('比特浏览器已就绪。', 'ok');
    }
    if (i === 20 && W && !askedLogin) {
      askedLogin = true; bitLoginWait = true;
      const h = bitClientWindows(await bit.clientPids().catch(() => []))[0];
      if (h) { W.ShowWindowAsync(h, SW.RESTORE); W.SetForegroundWindow(h); }
      toast('比特浏览器还没就绪，可能需要登录：请在比特浏览器窗口里登录，并确认“本地 API”已开启。', 'warn');
    }
  }
  if (!quitting) toast('比特浏览器 90 秒内没有就绪，比特环境暂时打不开。登录后在设置里点“重新检测”。', 'warn');
}
async function ensureBitReady(options = {}) {
  if (engines.bit) return;
  if (!bitBoot) bitBoot = (async () => {
    engines.bit = await bit.find();
    if (!engines.bit) { await startBitWithCommander(options); engines.bit = await bit.find(); }
    if (engines.bit) await loadBitList();
    push();
  })().finally(() => { bitBoot = null; });
  await bitBoot;
}
// 退出：只结束指挥舱自己启动的比特浏览器；先确认关掉的环境都已关好、而且比特浏览器里没有任何环境还在运行
// （包括你自己在比特浏览器里打开的），确认不了就让它继续开着 —— 宁可多开着，也不冒丢数据的风险。
async function quitBit(stoppedIds = []) {
  if (!bitLaunchedByCommander || !IS_WIN) return;
  if (stoppedIds.length) {
    if (!(await bit.waitClosed(stoppedIds))) { log('bit quit skipped', 'environments not confirmed closed'); return; }
    await sleep(2000);
  }
  let running;
  try { running = await bit.request('/browser/pids/all', {}, 8000); } catch (e) { log('bit quit skipped', 'running state unknown', e.message); return; }
  if (running && typeof running === 'object' && Object.keys(running).length) { log('bit quit skipped', 'other environments still running', Object.keys(running).length); return; }
  const pids = await bit.clientPids(); if (!pids.length) return;
  log('bit quit', pids.join(','));
  await run('taskkill', ['/F', ...pids.flatMap(p => ['/PID', String(p)])], { timeout: 8000 });
}
// 打开比特浏览器客户端（改代理、指纹）：没开就正常启动，开着就把主界面拿到前面
async function openBitClient() {
  bitUserAt = Date.now();
  const pids = await bit.clientPids().catch(() => []);
  if (pids.length) {
    const h = bitClientWindows(pids)[0];
    if (h && W) { W.ShowWindowAsync(h, SW.RESTORE); W.SetForegroundWindow(h); return; }
    return toast('比特浏览器已经在运行：请从右下角托盘打开它的窗口。');
  }
  const exe = await bit.findExe();
  if (!exe) return toast('没找到比特浏览器程序：请手动打开比特浏览器。', 'warn');
  spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  toast('正在打开比特浏览器…');
}
// 有比特环境时：指挥舱启动后在后台把客户端准备好（点开时不用等）
function scheduleBitStartup(restoring) {
  if (!config.bitWorkspaces.length) return;
  let started = false;
  const wake = () => { if (started) return; started = true; if (quitting || engines.bit) return; ensureBitReady({ quiet: true }).catch(e => log('bit startup', e.message)); };
  const t = setTimeout(wake, 8000); t.unref?.();
  Promise.resolve(restoring).then(() => { const t2 = setTimeout(wake, 1500); t2.unref?.(); }, () => { const t2 = setTimeout(wake, 1500); t2.unref?.(); });
}

// 这台电脑装了哪些指纹浏览器（找程序路径；找到会记进设置，下次更快）。
// 用户群体里有的只用谷歌、有的用 ADS、有的用比特：界面只显示和这个用户相关的（连上了 / 装了 / 列表里有它的环境）。
async function detectInstalled() {
  const adsExe = engines.ads ? 'running' : (config.adsExe && exists(config.adsExe) ? config.adsExe : await findAdsExe().catch(() => ''));
  let bitExe = engines.bit ? 'running' : (config.bitExe && exists(config.bitExe) ? config.bitExe : await bit.findExe().catch(() => ''));
  if (bitExe && bitExe !== 'running' && bitExe !== config.bitExe) { config.bitExe = bitExe; saveConfig(); }
  const changed = engines.adsInstalled !== !!adsExe || engines.bitInstalled !== !!bitExe;
  engines.adsInstalled = !!adsExe; engines.bitInstalled = !!bitExe;
  if (changed) { log('installed', 'ads', engines.adsInstalled, 'bit', engines.bitInstalled); push(); }
}
function scheduleAdsStartup(restoring){
  // 只给列表里有 ADS 环境的用户在后台准备 AdsPower：只用谷歌 / 只用比特的用户不去启动它，也不会弹“没找到 AdsPower”
  if(!config.adsWorkspaces.length&&!(config.lastOpen||[]).some(k=>String(k).startsWith('ads:')))return;
  let started=false;const timers=[];
  const wake=()=>{
    if(started)return;started=true;for(const timer of timers)clearTimeout(timer);
    if(quitting||engines.ads)return;
    ensureAdsReady({quiet:true}).catch(e=>log('ads startup',e.message));
  };
  const later=ms=>{const timer=setTimeout(wake,ms);timer.unref?.();timers.push(timer);};
  later(8000);
  Promise.resolve(restoring).then(()=>{if(!started)later(1500);},()=>{if(!started)later(1500);});
}

// The tray is created only when requested, before the host is hidden.
const { createWorkspaceTray } = require('./workspace-tray');
const workspaceTray = createWorkspaceTray({
  window: () => mainWin, stopping: () => quitting,
  create: () => new Tray(path.join(__dirname, 'ui', 'icon.ico')),
  buildMenu: items => Menu.buildFromTemplate(items), quit: shutdown,
  hideMembers() {
    windowGroup?.cancel(); placementQueue?.clear(); pendingActivationId = null;
    finishMenu(null);
    if (!W) return;
    for (const t of tabs) {
      if (!t.hwnd || !W.IsWindow(t.hwnd)) continue;
      t.wantShown = false;
      W.ShowWindowAsync(t.hwnd, SW.HIDE);
    }
  },
  layout, warn: () => toast('系统托盘暂不可用，指挥舱保持打开。', 'warn'),
});
// ------------------------------------------------------------ 启动
// R63 兼容显示模式：有的电脑（显卡驱动 / 显示器）在指挥舱显示着时整个屏幕会黑一下，最小化就不黑、也没有显卡重置记录。
// 打开后指挥舱自己的界面不用显卡画（嵌在里面的浏览器是别的程序，不受影响）。只能在启动前定，所以改了要重启指挥舱。
const COMPAT_DISPLAY = config.compatDisplay === true;
if (COMPAT_DISPLAY) { try { app.disableHardwareAcceleration(); } catch {} }
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (quitting) { relaunchAfterQuit = true; return; } workspaceTray.restore(); });
  app.whenReady().then(async () => {
    try { fs.mkdirSync(path.dirname(PID_FILE), { recursive: true }); fs.writeFileSync(PID_FILE, String(process.pid)); } catch {}
    nativeTheme.themeSource = config.theme;
    log('build', 'commander-r67-version'); log('display', COMPAT_DISPLAY ? 'compat (no gpu)' : 'gpu'); log('path check', 'root ' + (NON_ASCII.test(ROOT) ? 'cn' : 'ascii'), 'temp ' + (NON_ASCII.test(process.env.TEMP || '') ? 'cn' : 'ascii'));
    // R58：Ctrl+Alt+D 记下此刻（小框出现、输入法不对时按，不用点别处）
    try { const ok = globalShortcut.register('Control+Alt+D', () => healthMark('hotkey')); log('health hotkey', ok ? 'ok' : 'taken'); } catch {}
    app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch {} });
    // R24：离开电脑一会儿、电脑锁屏或睡眠时自动锁上（在锁屏设置里开关）
    const { powerMonitor } = require('electron');
    powerMonitor.on('lock-screen', () => appLock.system('system lock'));
    powerMonitor.on('suspend', () => { log('power suspend'); appLock.system('suspend'); });
    powerMonitor.on('resume', () => { log('power resume'); stallTick = Date.now(); });
    // R25：主线程卡住检测（只记日志）：每秒醒一次，醒晚了 2 秒以上记一笔（电脑睡眠醒来也会晚，旁边会有 power suspend / resume）
    setInterval(() => {
      const now = Date.now(), late = now - stallTick - 1000; stallTick = now;
      if (late >= 2000 && !quitting) log('main thread stall', late, 'ms', 'longest measured native', lastNative || '-', longestNativeMs, 'ms', 'windows', tabs.length, 'pending', pending.length);
      lastNative = ''; longestNativeMs = 0;
    }, 1000);
    setInterval(() => { try { appLock.idle(powerMonitor.getSystemIdleTime()); } catch {} }, 15000);
    traceStartupForeground();
    createWindow();
    initWindowGroup();
    startBrowserDragGuard();
    if (!W && IS_WIN) toast('窗口嵌入组件加载失败，详情见 commander.log', 'warn');
    setInterval(() => { if (!quitting) refreshSignalHealth().catch(() => {}); }, 10000);
    setInterval(pollUnread, 3000);
    setInterval(navTick, 1000);   // R42：自己的顶栏（只读当前显示的那个浏览器）
    // Read extension-level evidence over the connection already owned by this session.
    const { createPatchMonitor } = require('./patch-health');
    const patchMonitor = createPatchMonitor({
      extensionId: new URL(HOME_URL).hostname,
      connection: navConn,
      isCurrent: t => !quitting && tabs.includes(t),
      // R64：没在看的窗口，冻结 / 深度静默的先不查（查一次会把补丁后台叫醒）；确认正常过的、在后台的 5 分钟查一次（原来每分钟）
      shown: t => !away() && activeTab() === t,
      sleeping: t => !!t.frozen || (bgSaver ? bgSaver.levelOf(t.windowPid) === 'deep' : false),
      changed(t, status, alert) {
        t.patchHealth = status;
        push();
        if (alert) toast(`「${t.name}」${alert}`, status === 'ready' ? 'ok' : 'warn');
      }
    });
    // R64：启动恢复那一阵先不查补丁、不同步客户跟进（每个都要连进浏览器），等窗口都开好了再查
    setInterval(() => { if (!quitting && !restoringSession) void patchMonitor.tick(tabs); }, 4000).unref();
    setTimeout(crmSyncTick, 8000); setInterval(() => { if (!restoringSession) crmSyncTick(); }, 15000);   // R48：客户跟进跨浏览器同步
    // R55：每 10 秒看一次哪些浏览器窗口在后台：切走 15 秒后降低优先级（常用的不降；深度静默的再低一档并让出内存）
    setInterval(() => { if (!bgSaver || quitting) return; try { bgSaver.setEnabled(config.bgSaver !== false, tabs); bgSaver.tick(tabs, away() ? null : activeTab(), config.bgModes || {}); } catch (e) { log('background saver', e.message); } }, 10000);
    setTimeout(() => resourceTick().catch(() => {}), 15000); setInterval(() => resourceTick().catch(() => {}), 30000);   // R60：资源优化
    setTimeout(autoBackup, 20000); setInterval(autoBackup, 6 * 3600000);   // R51：每天自动备份
    // AdsPower 仅在用户点击环境或设置时启动，避免重启时弹出登录窗口。
    // R65：谷歌分身只要找到 Chrome 就开始恢复，不再等 ADS / 比特的接口检测和环境列表（没开客户端时要等它们超时）；
    // ADS / 比特那两条线在 restoreSession 里自己等检测做完。
    enginesReady = refreshEngines().catch(e => log('refresh', e.stack || e.message));
    try { if (!engines.chrome) engines.chrome = await findChrome(); } catch (e) { log('find chrome', e.message); }
    // 等界面把显示区域的位置报上来，再恢复上次的窗口
    for (let i = 0; i < 50 && !hostRect; i++) await sleep(100);
    restoringSession = true;
    const restoring = restoreSession().catch(e => log('restore', e.stack || e.message)).finally(() => { restoringSession = false; hyRestorePriority(); kickThemePrep(400); });
    scheduleAdsStartup(restoring);
    scheduleBitStartup(restoring);
  });
  app.on('window-all-closed', () => shutdown());
  // 显卡、网络等子进程崩了：Electron 会自己重启它们，这里只记下来，出问题时日志里能看到
  app.on('child-process-gone', (_e, d) => log('child process gone', d.type, d.reason, d.exitCode, d.name || ''));
}
mainLoaded = true;   // 到这里 main.js 加载完了：之后漏掉的错误只记日志
