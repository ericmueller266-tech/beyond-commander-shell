'use strict';
// R55 后台省电：窗口多了会卡。没在看的浏览器窗口，切走一会儿后降低它整套进程的优先级（照常联网、收消息、更新未读和通知，
// 只是 CPU 让给你正在用的窗口）；切回来立刻恢复。右键可以把常用的窗口设成“保持活跃”（切走也不降），
// 或者设成“深度静默”（再低一档，并且把占着的内存让出来给别的窗口，切回来第一下会慢一点）。
// 只动这些浏览器自己的进程（从窗口所属的进程往下找它的子进程），不碰指挥舱、不碰别的程序；网站看不出任何区别。
//
// native：{ snapshot() -> [{pid, ppid, exe}], setPriority(pid, cls) -> bool, setEco(pid, on) -> bool, trim(pid) -> bool }
const PRIORITY = { normal: 0x20, below: 0x4000, idle: 0x40 };
const BROWSER_TYPES = new Set(['chrome', 'ads', 'bit']);

function createBackgroundSaver({ native, log = () => {}, onChange = () => {}, now = () => Date.now(), selfPid = process.pid,
  delayMs = 15000, deepTrimAfterMs = 60000, retrimMs = 300000 } = {}) {
  const state = new Map();   // root pid -> { level, since, trimmedAt, pids:Set }
  let enabled = true;

  function tree(rootPid, rows) {
    const kids = new Map();
    for (const r of rows) { if (!kids.has(r.ppid)) kids.set(r.ppid, []); kids.get(r.ppid).push(r.pid); }
    const alive = new Set(rows.map(r => r.pid));
    if (!alive.has(rootPid)) return [];
    const out = [rootPid], seen = new Set(out);
    for (let i = 0; i < out.length; i++) for (const c of kids.get(out[i]) || []) {
      if (!seen.has(c) && c !== selfPid && c !== out[i]) { seen.add(c); out.push(c); }
    }
    return out.filter(p => p !== selfPid);
  }

  function apply(rootPid, level, rows, why) {
    const pids = tree(rootPid, rows);
    if (!pids.length) { state.delete(rootPid); return 0; }
    const cls = level === 'deep' ? PRIORITY.idle : level === 'saving' ? PRIORITY.below : PRIORITY.normal;
    let ok = 0;
    for (const pid of pids) {
      try { if (native.setPriority(pid, cls)) ok++; } catch {}
      try { native.setEco?.(pid, level !== 'normal'); } catch {}
    }
    const prev = state.get(rootPid);
    if (!prev || prev.level !== level) { log('background saver', level, 'processes', pids.length, 'set', ok, why || ''); try { onChange(); } catch {} }
    state.set(rootPid, { level, since: prev && prev.level === level ? prev.since : now(), trimmedAt: prev && prev.level === level ? prev.trimmedAt : 0, count: pids.length });
    return ok;
  }

  // tabs: [{ type, windowPid, key, hiddenSince }], active: the tab on screen (or null), modes: { key: 'keep' | 'deep' }
  function tick(tabs, active, modes = {}, rows = null) {
    const list = tabs.filter(t => t && BROWSER_TYPES.has(t.type) && Number.isInteger(t.windowPid) && t.windowPid > 0 && t.windowPid !== selfPid);
    if (!list.length) return;
    rows = rows || snapshot();
    const t0 = now();
    for (const t of list) {
      const mode = modes[t.key];
      const shown = active === t;
      if (shown) t.hiddenSince = null; else if (t.hiddenSince == null) t.hiddenSince = t0;
      let level = 'normal';
      if (enabled && !shown && mode !== 'keep' && t0 - t.hiddenSince >= delayMs) level = mode === 'deep' ? 'deep' : 'saving';
      const cur = state.get(t.windowPid);
      // 浏览器自己有时会把新开的子进程设回普通优先级：省电状态下每次都重设一遍（便宜）
      // 普通状态的窗口我们从不去碰（浏览器自己会给各个子进程定优先级）；只在省电 / 恢复时设置
      if (level !== 'normal' || (cur && cur.level !== 'normal')) apply(t.windowPid, level, rows, t.type);
      const st = state.get(t.windowPid);
      if (st && level === 'deep' && t0 - st.since >= deepTrimAfterMs && (!st.trimmedAt || t0 - st.trimmedAt >= retrimMs)) {
        let n = 0; for (const pid of tree(t.windowPid, rows)) { try { if (native.trim(pid)) n++; } catch {} }
        st.trimmedAt = t0; log('background saver trim', t.type, 'processes', n);
      }
    }
    // 已关掉的窗口：忘掉
    const live = new Set(list.map(t => t.windowPid));
    for (const pid of state.keys()) if (!live.has(pid)) state.delete(pid);
  }

  // 切到这个窗口：马上恢复（不等下一轮）
  function wake(t) {
    if (!t || !BROWSER_TYPES.has(t.type) || !t.windowPid) return;
    t.hiddenSince = null;
    const cur = state.get(t.windowPid);
    if (cur && cur.level !== 'normal') { try { apply(t.windowPid, 'normal', native.snapshot(), 'wake'); state.delete(t.windowPid); } catch (e) { log('background saver wake', e.message); } }
  }

  function setEnabled(on, tabs = []) {
    enabled = !!on;
    if (!enabled) { let rows = null; for (const t of tabs) if (t && state.get(t.windowPid)?.level !== 'normal' && t.windowPid) { rows = rows || native.snapshot(); apply(t.windowPid, 'normal', rows, 'off'); } }
  }

  // 退出时：全部恢复成普通（浏览器可能比指挥舱活得久）
  function restoreAll() {
    if (!state.size) return;
    let rows; try { rows = native.snapshot(); } catch { return; }
    for (const [pid, st] of [...state]) if (st.level !== 'normal') apply(pid, 'normal', rows, 'quit');
    state.clear();
  }

  const levelOf = pid => state.get(pid)?.level || 'normal';
  // R60：一个浏览器窗口（整组进程）占多少内存：私有内存（真正占着、别人用不了的）+ 工作集（现在在物理内存里的）
  function memoryOf(rootPid, rows) {
    if (!native.memory) return null;
    rows = rows || native.snapshot();
    let priv = 0, ws = 0, n = 0;
    for (const pid of tree(rootPid, rows)) { try { const m = native.memory(pid); if (m) { priv += m.priv; ws += m.ws; n++; } } catch {} }
    return n ? { priv, ws, processes: n } : null;
  }
  // R65：定时的两处（省电每 10 秒、资源优化每 30 秒）2 秒内共用一份进程列表；切回窗口（wake）始终现拍——
  // 后台降了优先级时新开的子进程会继承低优先级，用旧列表会漏掉它们
  let cached = null;
  const snapshot = (maxAge = 2000) => { const t = now(); if (cached && t - cached.at <= maxAge) return cached.rows; const rows = native.snapshot(); cached = { at: t, rows }; return rows; };
  return { tick, wake, setEnabled, restoreAll, levelOf, memoryOf, snapshot, _state: state };
}

// Windows：用 kernel32 实现 native（加载失败就返回 null，整个功能安静地不启用）
function windowsNative(koffi, log = () => {}) {
  try {
    const k = koffi.load('kernel32.dll');
    const PE = koffi.struct('BtProcessEntry32W', {
      dwSize: 'uint32', cntUsage: 'uint32', th32ProcessID: 'uint32', th32DefaultHeapID: 'uintptr_t', th32ModuleID: 'uint32',
      cntThreads: 'uint32', th32ParentProcessID: 'uint32', pcPriClassBase: 'int32', dwFlags: 'uint32', szExeFile: koffi.array('uint16', 260),
    });
    const Snap = k.func('intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t flags, uint32_t pid)');
    const First = k.func('int __stdcall Process32FirstW(intptr_t snap, _Inout_ BtProcessEntry32W *e)');
    const Next = k.func('int __stdcall Process32NextW(intptr_t snap, _Inout_ BtProcessEntry32W *e)');
    const Open = k.func('intptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)');
    const Close = k.func('int __stdcall CloseHandle(intptr_t h)');
    const SetPri = k.func('int __stdcall SetPriorityClass(intptr_t h, uint32_t cls)');
    const PT = koffi.struct('BtPowerThrottling', { Version: 'uint32', ControlMask: 'uint32', StateMask: 'uint32' });
    let SetInfo = null; try { SetInfo = k.func('int __stdcall SetProcessInformation(intptr_t h, int cls, _In_ BtPowerThrottling *info, uint32_t size)'); } catch {}
    let Trim = null; try { Trim = k.func('int __stdcall K32EmptyWorkingSet(intptr_t h)'); } catch {}
    const PMC = koffi.struct('BtProcessMemoryCountersEx', { cb: 'uint32', PageFaultCount: 'uint32', PeakWorkingSetSize: 'uintptr_t', WorkingSetSize: 'uintptr_t',
      QuotaPeakPagedPoolUsage: 'uintptr_t', QuotaPagedPoolUsage: 'uintptr_t', QuotaPeakNonPagedPoolUsage: 'uintptr_t', QuotaNonPagedPoolUsage: 'uintptr_t',
      PagefileUsage: 'uintptr_t', PeakPagefileUsage: 'uintptr_t', PrivateUsage: 'uintptr_t' });
    let MemInfo = null; try { MemInfo = k.func('int __stdcall K32GetProcessMemoryInfo(intptr_t h, _Out_ BtProcessMemoryCountersEx *c, uint32_t size)'); } catch {}
    const pmcSize = koffi.sizeof(PMC);
    const size = koffi.sizeof(PE), ptSize = koffi.sizeof(PT);
    // R66：哪个进程在监听哪个端口（代替每 1.5 秒起一次 netstat）。拿不到就返回 null，调用方退回 netstat
    let TcpTable = null;
    try { TcpTable = koffi.load('iphlpapi.dll').func('uint32 __stdcall GetExtendedTcpTable(void *table, _Inout_ uint32_t *size, int order, uint32_t af, int cls, uint32_t reserved)'); } catch {}
    const withProcess = (pid, access, fn) => { const h = Open(access, 0, pid); if (!h) return false; try { return !!fn(h); } finally { Close(h); } };
    return {
      snapshot() {
        const snap = Snap(0x2, 0); if (!snap || snap === -1) return [];
        const rows = [];
        try {
          const e = { dwSize: size, cntUsage: 0, th32ProcessID: 0, th32DefaultHeapID: 0, th32ModuleID: 0, cntThreads: 0, th32ParentProcessID: 0, pcPriClassBase: 0, dwFlags: 0, szExeFile: new Array(260).fill(0) };
          for (let ok = First(snap, e); ok; ok = Next(snap, e)) {
            // 进程名只是记着看的，真正用的是进程号和父进程号；koffi 不同版本可能把这个数组交回成字符串或数组，两种都接住
            let exe = '';
            // R65：koffi 默认交回 Uint16Array，直接截到第一个 0 再转字符串（以前每个进程要复制两遍 260 个数，几百个进程每 10 秒一次）
            try { const f = e.szExeFile; if (typeof f === 'string') exe = f.split('\0')[0]; else if (f && typeof f.subarray === 'function') { const z = f.indexOf(0); exe = String.fromCharCode.apply(null, f.subarray(0, z < 0 ? f.length : z)); } else exe = String.fromCharCode(...Array.from(f || []).slice(0, Math.max(0, Array.from(f || []).indexOf(0)) || 260)); } catch {}
            rows.push({ pid: e.th32ProcessID, ppid: e.th32ParentProcessID, exe });
            e.dwSize = size;
          }
        } finally { Close(snap); }
        return rows;
      },
      tcpListeners() {
        if (!TcpTable) return null;
        try {
          for (let cap = 64 * 1024, i = 0; i < 4; i++) {
            const buf = Buffer.alloc(cap), sz = [cap];
            const r = TcpTable(buf, sz, 0, 2 /* AF_INET */, 3 /* TCP_TABLE_OWNER_PID_LISTENER */, 0);
            if (r === 0) return parseTcpTable(buf);
            if (r !== 122 /* ERROR_INSUFFICIENT_BUFFER */) return null;
            cap = Math.max(cap * 2, Number(sz[0]) + 4096);
          }
        } catch {}
        return null;
      },
      setPriority: (pid, cls) => withProcess(pid, 0x0200 /* PROCESS_SET_INFORMATION */, h => SetPri(h, cls)),
      // Windows 的“效率模式”（EcoQoS）：Windows 11 上效果明显，Windows 10 上基本只是提示，失败也不要紧
      setEco: (pid, on) => !!SetInfo && withProcess(pid, 0x0200, h => SetInfo(h, 4, { Version: 1, ControlMask: 1, StateMask: on ? 1 : 0 }, ptSize)),
      trim: pid => !!Trim && withProcess(pid, 0x0100 | 0x0400 /* SET_QUOTA | QUERY_INFORMATION */, h => Trim(h)),
      memory(pid) {
        if (!MemInfo) return null;
        const h = Open(0x1000 /* QUERY_LIMITED_INFORMATION */, 0, pid); if (!h) return null;
        try { const c = {}; if (!MemInfo(h, c, pmcSize)) return null; return { priv: Number(c.PrivateUsage) || 0, ws: Number(c.WorkingSetSize) || 0 }; }
        finally { Close(h); }
      },
    };
  } catch (e) { log('background saver unavailable', e.message); return null; }
}

// MIB_TCPTABLE_OWNER_PID：前 4 字节条数，后面每条 24 字节：state, localAddr, localPort(网络字节序，低 2 字节), remoteAddr, remotePort, pid
function parseTcpTable(buf) {
  const n = buf.readUInt32LE(0), out = [];
  for (let i = 0; i < n; i++) {
    const o = 4 + i * 24; if (o + 24 > buf.length) break;
    out.push({ state: buf.readUInt32LE(o), port: (buf[o + 8] << 8) | buf[o + 9], pid: buf.readUInt32LE(o + 20) });
  }
  return out;
}

module.exports = { createBackgroundSaver, windowsNative, parseTcpTable, PRIORITY };
