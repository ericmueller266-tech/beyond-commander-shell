using System.Runtime.InteropServices;

namespace BeyondShell;

// R55 后台省电（照 background-saver.js）：没在看的浏览器窗口，切走一会儿后降低它整套进程的优先级（照常联网、收消息），切回来立刻恢复。
// 只动这些浏览器自己的进程（从窗口所属的进程往下找它的子进程），不碰指挥舱、不碰别的程序。
internal sealed class ProcRow { public uint pid, ppid; public string exe = ""; }

internal static class SaverNative
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PROCESSENTRY32W
    {
        public uint dwSize, cntUsage, th32ProcessID; public nint th32DefaultHeapID; public uint th32ModuleID, cntThreads, th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
    }
    [DllImport("kernel32.dll", SetLastError = true)] static extern nint CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(nint snap, ref PROCESSENTRY32W e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(nint snap, ref PROCESSENTRY32W e);
    [DllImport("kernel32.dll")] static extern bool SetPriorityClass(nint h, uint cls);
    [StructLayout(LayoutKind.Sequential)] struct POWER_THROTTLING { public uint Version, ControlMask, StateMask; }
    [DllImport("kernel32.dll")] static extern bool SetProcessInformation(nint h, int cls, ref POWER_THROTTLING info, uint size);
    [DllImport("kernel32.dll")] static extern bool K32EmptyWorkingSet(nint h);
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_MEMORY_COUNTERS_EX { public uint cb, PageFaultCount; public nuint PeakWorkingSetSize, WorkingSetSize, QuotaPeakPagedPoolUsage, QuotaPagedPoolUsage, QuotaPeakNonPagedPoolUsage, QuotaNonPagedPoolUsage, PagefileUsage, PeakPagefileUsage, PrivateUsage; }
    [DllImport("kernel32.dll")] static extern bool K32GetProcessMemoryInfo(nint h, out PROCESS_MEMORY_COUNTERS_EX c, uint size);

    static bool withProcess(uint pid, uint access, Func<nint, bool> fn)
    {
        nint h = W.OpenProcess(access, false, pid); if (h == 0) return false;
        try { return fn(h); } finally { W.CloseHandle(h); }
    }

    public static List<ProcRow> snapshot()
    {
        nint snap = CreateToolhelp32Snapshot(0x2, 0); if (snap == 0 || snap == -1) return new List<ProcRow>();
        var rows = new List<ProcRow>();
        try
        {
            var e = new PROCESSENTRY32W { dwSize = (uint)Marshal.SizeOf<PROCESSENTRY32W>() };
            for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e))
            {
                rows.Add(new ProcRow { pid = e.th32ProcessID, ppid = e.th32ParentProcessID, exe = e.szExeFile ?? "" });
                e.dwSize = (uint)Marshal.SizeOf<PROCESSENTRY32W>();
            }
        }
        finally { W.CloseHandle(snap); }
        return rows;
    }

    public static bool setPriority(uint pid, uint cls) => withProcess(pid, 0x0200 /* PROCESS_SET_INFORMATION */, h => SetPriorityClass(h, cls));
    // Windows 的“效率模式”（EcoQoS）：Windows 11 上效果明显，Windows 10 上基本只是提示，失败也不要紧
    public static bool setEco(uint pid, bool on) => withProcess(pid, 0x0200, h => { var pt = new POWER_THROTTLING { Version = 1, ControlMask = 1, StateMask = on ? 1u : 0u }; return SetProcessInformation(h, 4, ref pt, (uint)Marshal.SizeOf<POWER_THROTTLING>()); });
    public static bool trim(uint pid) => withProcess(pid, 0x0100 | 0x0400, h => K32EmptyWorkingSet(h));
    public static (double priv, double ws)? memory(uint pid)
    {
        nint h = W.OpenProcess(0x1000, false, pid); if (h == 0) return null;
        try { return K32GetProcessMemoryInfo(h, out var c, (uint)Marshal.SizeOf<PROCESS_MEMORY_COUNTERS_EX>()) ? ((double)c.PrivateUsage, (double)c.WorkingSetSize) : null; }
        finally { W.CloseHandle(h); }
    }
}

internal sealed class MemInfo { public double priv, ws; public int processes; }

internal sealed class BackgroundSaver
{
    const uint NORMAL = 0x20, BELOW = 0x4000, IDLE = 0x40;
    static readonly HashSet<string> BROWSER_TYPES = new() { "chrome", "ads", "bit", "signal" };
    sealed class St { public string level; public long since, trimmedAt; public int count; }
    readonly Dictionary<uint, St> state = new();
    bool enabled = true;
    readonly Action<object[]> log; readonly Action onChange;
    readonly uint selfPid = (uint)Environment.ProcessId;
    readonly long delayMs, deepTrimAfterMs, retrimMs;

    public BackgroundSaver(Action<object[]> log, Action onChange, long delayMs = 15000, long deepTrimAfterMs = 60000, long retrimMs = 300000)
    { this.log = log; this.onChange = onChange; this.delayMs = delayMs; this.deepTrimAfterMs = deepTrimAfterMs; this.retrimMs = retrimMs; }

    // A snapshot is immutable. Index it once, even when multiple tabs share a root.
    readonly System.Runtime.CompilerServices.ConditionalWeakTable<List<ProcRow>,ProcessIndex> indexes = new();
    sealed class ProcessIndex
    {
        internal readonly Dictionary<uint,List<uint>> kids = new();
        internal readonly HashSet<uint> alive = new();
        internal ProcessIndex(List<ProcRow> rows)
        {
            foreach (var row in rows)
            {
                alive.Add(row.pid);
                if (!kids.TryGetValue(row.ppid, out var list)) kids[row.ppid] = list = new();
                list.Add(row.pid);
            }
        }
    }

    internal List<uint> tree(uint rootPid, List<ProcRow> rows)
    {
        var index = indexes.GetValue(rows, static r => new ProcessIndex(r));
        if (!index.alive.Contains(rootPid)) return new();
        var output = new List<uint> { rootPid };
        var seen = new HashSet<uint> { rootPid, selfPid };
        for (int i = 0; i < output.Count; i++)
            if (index.kids.TryGetValue(output[i], out var children))
                foreach (var child in children) if (seen.Add(child)) output.Add(child);
        if (rootPid == selfPid) output.RemoveAt(0);
        return output;
    }

    int apply(uint rootPid, string level, List<ProcRow> rows, string why)
    {
        var pids = tree(rootPid, rows);
        if (pids.Count == 0) { state.Remove(rootPid); return 0; }
        uint cls = level == "deep" ? IDLE : level == "saving" ? BELOW : NORMAL;
        int ok = 0;
        foreach (var pid in pids)
        {
            try { if (SaverNative.setPriority(pid, cls)) ok++; } catch { }
            try { SaverNative.setEco(pid, level != "normal"); } catch { }
        }
        state.TryGetValue(rootPid, out var prev);
        if (prev == null || prev.level != level) { log(new object[] { "background saver", level, "processes", pids.Count, "set", ok, why ?? "" }); try { onChange(); } catch { } }
        state[rootPid] = new St { level = level, since = prev != null && prev.level == level ? prev.since : Js.Now, trimmedAt = prev != null && prev.level == level ? prev.trimmedAt : 0, count = pids.Count };
        return ok;
    }

    // tabs：浏览器窗口；active：正在显示的那个（或 null）；modes：{ key: 'keep' | 'deep' }
    public void tick(List<Tab> tabs, Tab active, Dictionary<string, string> modes, List<ProcRow> rows = null)
    {
        var list = tabs.Where(t => t != null && BROWSER_TYPES.Contains(t.type) && t.windowPid > 0 && t.windowPid != selfPid).ToList();
        if (list.Count == 0) return;
        rows ??= snapshot();
        long t0 = Js.Now;
        string Level(Tab t)
        {
            modes.TryGetValue(t.key ?? "", out var mode);
            // In auto mode leave WhatsApp's connection and media workers at normal priority.
            if (mode is null or "auto" && t.navPages?.Any(p=>J.S(p,"url").StartsWith("https://web.whatsapp.com/",StringComparison.OrdinalIgnoreCase))==true)
                mode="keep";
            bool shown = active == t;
            if (shown) t.hiddenSince = null; else if (t.hiddenSince == null) t.hiddenSince = t0;
            string level = "normal";
            if (enabled && !shown && mode != "keep" && t0 - t.hiddenSince >= delayMs) level = mode == "deep" ? "deep" : "saving";
            return level;
        }
        foreach (var group in list.GroupBy(tab => tab.windowPid))
        {
            var t = group.First();
            var levels = group.Select(Level).ToArray();
            string level = levels.Contains("normal") ? "normal" : levels.Contains("saving") ? "saving" : "deep";
            state.TryGetValue(t.windowPid, out var cur);
            // 浏览器自己有时会把新开的子进程设回普通优先级：省电状态下每次都重设一遍（便宜）
            if (level != "normal" || (cur != null && cur.level != "normal")) apply(t.windowPid, level, rows, t.type);
            state.TryGetValue(t.windowPid, out var st);
            if (st != null && level == "deep" && t0 - st.since >= deepTrimAfterMs && (st.trimmedAt == 0 || t0 - st.trimmedAt >= retrimMs))
            {
                int n = 0; foreach (var pid in tree(t.windowPid, rows)) { try { if (SaverNative.trim(pid)) n++; } catch { } }
                st.trimmedAt = t0; log(new object[] { "background saver trim", t.type, "processes", n });
            }
        }
        // 已关掉的窗口：忘掉
        var live = new HashSet<uint>(list.Select(t => t.windowPid));
        foreach (var pid in state.Keys.ToList()) if (!live.Contains(pid)) state.Remove(pid);
    }

    // 切到这个窗口：马上恢复（不等下一轮）
    public void wake(Tab t)
    {
        if (t == null || !BROWSER_TYPES.Contains(t.type) || t.windowPid == 0) return;
        t.hiddenSince = null;
        if (state.TryGetValue(t.windowPid, out var cur) && cur.level != "normal")
        {
            try { apply(t.windowPid, "normal", SaverNative.snapshot(), "wake"); state.Remove(t.windowPid); }
            catch (Exception e) { log(new object[] { "background saver wake", e.Message }); }
        }
    }

    public void setEnabled(bool on, IEnumerable<Tab> tabs = null)
    {
        enabled = on;
        if (!enabled)
        {
            List<ProcRow> rows = null;
            foreach (var t in tabs ?? Enumerable.Empty<Tab>())
                if (t != null && t.windowPid != 0 && (!state.TryGetValue(t.windowPid, out var s) || s.level != "normal") && state.ContainsKey(t.windowPid)) { rows ??= SaverNative.snapshot(); apply(t.windowPid, "normal", rows, "off"); }
        }
    }

    // 退出时：全部恢复成普通（浏览器可能比指挥舱活得久）
    public void restoreAll()
    {
        if (state.Count == 0) return;
        List<ProcRow> rows; try { rows = SaverNative.snapshot(); } catch { return; }
        foreach (var (pid, st) in state.ToList()) if (st.level != "normal") apply(pid, "normal", rows, "quit");
        state.Clear();
    }

    public string levelOf(uint pid) => state.TryGetValue(pid, out var s) ? s.level : "normal";

    // R60：一个浏览器窗口（整组进程）占多少内存：私有内存 + 工作集
    public MemInfo memoryOf(uint rootPid, List<ProcRow> rows = null)
    {
        rows ??= SaverNative.snapshot();
        double priv = 0, ws = 0; int n = 0;
        foreach (var pid in tree(rootPid, rows)) { try { var m = SaverNative.memory(pid); if (m != null) { priv += m.Value.priv; ws += m.Value.ws; n++; } } catch { } }
        return n > 0 ? new MemInfo { priv = priv, ws = ws, processes = n } : null;
    }

    // R65：2 秒内共用一份进程列表；切回窗口（wake）始终现拍
    (long at, List<ProcRow> rows)? cached;
    public List<ProcRow> snapshot(long maxAge = 2000)
    {
        long t = Js.Now;
        if (cached != null && t - cached.Value.at <= maxAge) return cached.Value.rows;
        var rows = SaverNative.snapshot(); cached = (t, rows); return rows;
    }
}
