using System.Collections.Concurrent;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace BeyondShell;

// R67 C#：守护小进程。和指挥舱是同一个 exe，带 "--guard <指挥舱进程号> <指挥舱窗口>" 启动（Program.Main 里分流）。
//  1) 全局鼠标 / 键盘钩子（浏览器标题栏拖动联动、输入法观察，DragGuard.cs）在这里跑，结果一行一行写到 stdout 交给指挥舱。
//     整台电脑的鼠标都要经过这个钩子：放在单独的小进程里，指挥舱自己忙、做内存回收时都拖不慢鼠标（Electron 版也是单独的进程）。
//  2) 指挥舱每半秒把“嵌进来的浏览器窗口原来是什么样”发过来（stdin）。指挥舱不是正常退出的（崩溃、被结束、卡死后被关掉）：
//     这里把还在的窗口恢复成普通的、带标题栏的窗口（正在看的那个照常显示，其余的最小化到任务栏），
//     不再留下没有顶栏、拖不动、关不掉的浏览器窗口，也不会有藏在屏幕外看不见的。
// 指挥舱 → 守护（每行一条）：
//   SET <窗口;窗口...>   每个窗口：hwnd,进程号,原样式,原扩展样式,原位置x,y,w,h,标记,类型（标记：a 正在显示 l 浮起 p 停放 h 没嵌过 d 停靠）
//   HOOKS OFF           开始退出：先停钩子，继续守着
//   BYE                 正常退出，窗口都收拾好了：什么也不用做
//   EXIT                退出时还有窗口没关掉：等指挥舱退出后按最后一份清单恢复
internal static class Guard
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(nint value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(nint handle, uint ms);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(nint handle, uint code);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int MessageBoxW(nint hwnd, string text, string caption, uint type);
    const uint PROCESS_TERMINATE = 0x0001;
    const uint SYNCHRONIZE = 0x00100000, INFINITE = 0xFFFFFFFF;

    static readonly BlockingCollection<string> outQ = new(new ConcurrentQueue<string>(), 4096);
    static volatile string registry = "";
    static volatile bool bye, exiting, hooksWanted = true;

    public const string MutexPrefix = @"Local\BeyondCommanderGuard-";

    static void Emit(string line) { try { outQ.TryAdd(line); } catch { } }

    public static int Run(string[] args)
    {
        if (args.Length < 3 || !uint.TryParse(args[1], out uint mainPid) || !long.TryParse(args[2], out long host)) return 2;
        // 和指挥舱一样按“每个显示器各自缩放”取坐标，不然钩子里的鼠标位置、窗口位置都是缩放过的假坐标
        try { if (!SetProcessDpiAwarenessContext(-4 /* PER_MONITOR_AWARE_V2 */)) SetProcessDPIAware(); } catch { }
        using var marker = new Mutex(false, MutexPrefix + Environment.ProcessId);   // 让指挥舱认出“这是守护进程，不是另一个指挥舱”
        nint proc = W.OpenProcess(SYNCHRONIZE | W.PROCESS_QUERY_LIMITED_INFORMATION, false, mainPid);
        if (proc == 0) return 0;
        try { System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.AboveNormal; } catch { }

        var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
        new Thread(() =>
        {
            try { foreach (var line in outQ.GetConsumingEnumerable()) stdout.WriteLine(line); }
            catch { }   // 指挥舱没了：不再写
        }) { IsBackground = true, Name = "guard-out" }.Start();
        CommanderCaptionGuard.Emit = Emit;
        var reader = new Thread(ReadCommands) { IsBackground = true, Name = "guard-in" };
        reader.Start();
        StartHooks(mainPid, host);
        Emit("GUARD READY");

        WaitForSingleObject(proc, INFINITE);
        uint code = 0; try { W.GetExitCodeProcess(proc, out code); } catch { }
        W.CloseHandle(proc);
        hooksWanted = false;
        try { CommanderCaptionGuard.Stop(); } catch { }
        reader.Join(2000);
        if (bye) return 0;
        string snap = registry;
        var entries = Parse(snap);
        if (entries.Count == 0) { if (!exiting) AppendLog($"guard: commander exited unexpectedly (exit code {Code(code)}), no browser windows to restore"); return 0; }
        // R81：指挥舱异常退出后，网页和指挥舱断开，刷新 / 新开的聊天页没有中文拦截。为防止中文误发，
        // ADS / 比特 / 谷歌分身的浏览器直接关掉（普通 Chrome 没有补丁，照旧恢复成普通窗口）
        bool crash = !exiting;
        var close = crash ? entries.Where(e => e.type is "ads" or "bit" or "chrome" && !e.flags.Contains('o')).ToList() : new List<Entry>();
        string restoreSnap = crash ? string.Join(";", snap.Split(';', StringSplitOptions.RemoveEmptyEntries).Where(item => !close.Any(c => item.StartsWith(((long)c.hwnd).ToString(CultureInfo.InvariantCulture) + ",", StringComparison.Ordinal)))) : snap;
        AppendLog(exiting ? $"guard: commander quit with {entries.Count} window(s) still open, restoring them"
                          : $"guard: commander exited unexpectedly (exit code {Code(code)}), closing {close.Count} patched browser(s), restoring {entries.Count - close.Count} window(s)");
        Thread notice = null;
        if (close.Count > 0)
        {
            var closer = new Thread(() =>
            {
                foreach (var e in close) { try { if (W.IsWindow(e.hwnd) && W.Pid(e.hwnd) == e.pid) W.PostMessageW(e.hwnd, W.WM_CLOSE, 0, 0); } catch { } }
                Thread.Sleep(6000);
                // 没关掉的（卡住 / 弹了“确定离开吗”）：直接结束这个浏览器
                foreach (var e in close)
                {
                    try
                    {
                        if (!W.IsWindow(e.hwnd) || W.Pid(e.hwnd) != e.pid) { AppendLog($"guard: closed {e.type} {e.hwnd}"); continue; }
                        nint p = W.OpenProcess(PROCESS_TERMINATE, false, e.pid);
                        if (p != 0) { TerminateProcess(p, 1); W.CloseHandle(p); AppendLog($"guard: ended {e.type} {e.hwnd} (did not close in time)"); }
                    }
                    catch (Exception ex) { AppendLog("guard: close failed " + ex.Message); }
                }
            }) { IsBackground = true, Name = "guard-close" };
            closer.Start();
            // 指挥舱风格的弹窗（画不出来时自动退回系统弹窗）；窗口图标用指挥舱自己的
            notice = new Thread(() =>
            {
                try { BrandTheme.AppIcon ??= Icon.ExtractAssociatedIcon(Environment.ProcessPath ?? ""); } catch { }
                try { BrandDialog.Show("指挥舱意外退出了。为防止中文误发，已经关掉了 ADS、比特和谷歌分身的浏览器。\n\n请重新打开出海指挥舱，再从指挥舱里打开浏览器。", "指挥舱意外退出", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
                catch { try { MessageBoxW(0, "指挥舱意外退出了。为防止中文误发，已关闭 ADS / 比特 / 谷歌分身的浏览器。\n\n请重新打开出海指挥舱，再从里面打开浏览器。", "出海指挥舱", 0x30 | 0x40000); } catch { } }
            }) { IsBackground = false, Name = "guard-notice" };
            notice.SetApartmentState(ApartmentState.STA);   // 窗体要在 STA 线程上
            notice.Start();
            closer.Join(15000);
        }
        List<string> notes = null;
        var work = new Thread(() => { try { notes = Rescue(restoreSnap, 3000); } catch (Exception e) { notes = new() { "rescue failed " + e.Message }; } }) { IsBackground = true, Name = "guard-rescue" };
        work.Start();
        if (!work.Join(20000)) AppendLog("guard: rescue still running after 20s, giving up (a browser window is not responding)");
        if (notes != null) foreach (var n in notes) AppendLog("guard: " + n);
        notice?.Join();
        return 0;
    }

    static string Code(uint code) => "0x" + code.ToString("X8") + (code == 1 ? " (ended by task manager / Windows)" : code == 0xE0434352 ? " (.NET exception)" : code == 0xC0000005 ? " (access violation)" : code == 0xC00000FD ? " (stack overflow)" : code == 0xC0000409 ? " (fail fast)" : "");

    static void ReadCommands()
    {
        try
        {
            using var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string line;
            while ((line = stdin.ReadLine()) != null)
            {
                if (line.StartsWith("SET", StringComparison.Ordinal)) registry = line.Length > 4 ? line[4..] : "";
                else if (line == "HOOKS OFF") { hooksWanted = false; try { CommanderCaptionGuard.Stop(); } catch { } }
                else if (line == "BYE") bye = true;
                else if (line == "EXIT") exiting = true;
            }
        }
        catch { }
        // stdin 断了只说明指挥舱不会再发清单了；是不是退出了以进程本身为准
    }

    // 钩子线程：出错了自己再试（3 秒、6 秒、9 秒后），都不行就告诉指挥舱
    static void StartHooks(uint mainPid, long host)
    {
        new Thread(() =>
        {
            for (int attempt = 0; hooksWanted && attempt < 4; attempt++)
            {
                if (attempt > 0) { Thread.Sleep(3000 * attempt); if (!hooksWanted) return; }
                string err = null;
                try { CommanderCaptionGuard.Run((int)mainPid, host); }
                catch (Exception e) { err = e.Message; }
                if (!hooksWanted || !W.IsWindow((nint)host)) return;   // 正常停止 / 指挥舱窗口没了
                Emit("ERROR drag guard stopped: " + (err ?? "exit") + (attempt < 3 ? ", retrying" : ""));
            }
            if (hooksWanted) Emit("HOOKS GAVE UP");
        }) { IsBackground = true, Name = "guard-hooks", Priority = ThreadPriority.Highest }.Start();
    }

    // 直接写 commander.log（这时指挥舱已经退出了，不会两边一起写）
    static void AppendLog(string line)
    {
        try
        {
            var bytes = Encoding.UTF8.GetBytes(DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) + " " + line + "\n");
            using var f = new FileStream(Paths.LOG_PATH, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
            f.Write(bytes);
        }
        catch { }
    }

    // ------------------------------------------------------------ 把窗口恢复成普通窗口（守护进程用；指挥舱自己崩溃前也用它先救一次）
    internal sealed class Entry { public nint hwnd; public uint pid; public long style, ex; public int x, y, w, h; public string flags = "", type = ""; }

    public static List<Entry> Parse(string snap)
    {
        var list = new List<Entry>();
        if (string.IsNullOrWhiteSpace(snap)) return list;
        foreach (var item in snap.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var f = item.Split(',');
            if (f.Length < 10) continue;
            var inv = CultureInfo.InvariantCulture;
            if (!long.TryParse(f[0], NumberStyles.Integer, inv, out long h) || h == 0 || !uint.TryParse(f[1], NumberStyles.Integer, inv, out uint pid) ||
                !long.TryParse(f[2], NumberStyles.Integer, inv, out long st) || !long.TryParse(f[3], NumberStyles.Integer, inv, out long ex) ||
                !int.TryParse(f[4], NumberStyles.Integer, inv, out int x) || !int.TryParse(f[5], NumberStyles.Integer, inv, out int y) ||
                !int.TryParse(f[6], NumberStyles.Integer, inv, out int w) || !int.TryParse(f[7], NumberStyles.Integer, inv, out int hh)) continue;
            list.Add(new Entry { hwnd = (nint)h, pid = pid, style = st, ex = ex, x = x, y = y, w = w, h = hh, flags = f[8], type = f[9] });
        }
        return list;
    }

    // msgTimeout：问窗口“还能回应吗”最多等多久（窗口卡死就不碰它，免得自己也卡住）
    public static List<string> Rescue(string snap, uint msgTimeout)
    {
        var notes = new List<string>();
        var entries = Parse(snap);
        // 正在显示的那个最后恢复：最后一个露出来，在最上面
        foreach (var e in entries.OrderBy(x => x.flags.Contains('a') ? 1 : 0))
        {
            string r;
            try { r = RescueOne(e, msgTimeout); }
            catch (Exception ex) { r = "error " + ex.Message; }
            notes.Add($"{e.type} {e.hwnd} {r}");
        }
        return notes;
    }

    static string RescueOne(Entry e, uint msgTimeout)
    {
        nint h = e.hwnd;
        if (!W.IsWindow(h)) return "gone";
        if (W.Pid(h) != e.pid) return "skipped (window now belongs to another program)";
        if (W.IsHungAppWindow(h)) return "skipped (not responding)";
        if (W.SendMessageTimeoutW(h, W.WM_NULL, 0, 0, W.SMTO_ABORTIFHUNG, msgTimeout, out _) == 0) return "skipped (busy)";
        bool active = e.flags.Contains('a');
        long st = W.Style(h), ex = W.ExStyle(h);
        const long STATE = W.WS_VISIBLE | W.WS_MINIMIZE | W.WS_MAXIMIZE | W.WS_CHILD;
        long want = (e.style & ~STATE) | (st & W.WS_VISIBLE);
        W.GetWindowRect(h, out var cur);
        bool rgn = HasRegion(h);
        bool normal = (st & W.WS_CHILD) == 0 && W.GetWindow(h, W.GW_OWNER) == 0 && !rgn && (st & ~STATE) == (want & ~STATE) && ex == e.ex && OnScreen(cur);
        if (normal && W.IsWindowVisible(h)) return "already normal";
        if (rgn) W.SetWindowRgn(h, 0, false);
        if ((st & W.WS_CHILD) != 0) W.SetParent(h, 0);
        W.SetOwner(h, 0);
        W.SetStyle(h, want);
        W.SetExStyle(h, e.ex);
        var r = PickRect(e, cur, active);
        W.SetWindowPos(h, 0, r.left, r.top, r.right - r.left, r.bottom - r.top, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED);
        if (active) { W.ShowWindow(h, W.SW.SHOWNORMAL); W.SetForegroundWindow(h); return "restored, shown"; }
        W.ShowWindow(h, W.SW.SHOWMINNOACTIVE);
        return "restored, minimized to taskbar";
    }

    static bool HasRegion(nint h)
    {
        nint r = W.CreateRectRgn(0, 0, 0, 0);
        try { return W.GetWindowRgn(h, r) != 0; }
        finally { W.DeleteObject(r); }
    }

    static bool OnScreen(W.RECT r)
    {
        int w = r.right - r.left, h = r.bottom - r.top;
        if (w < 200 || h < 150 || r.left < -10000 || r.top < -10000) return false;
        return W.MonitorFromPoint(new W.POINT { x = r.left + w / 2, y = r.top + Math.Min(h / 2, 40) }, 0 /* MONITOR_DEFAULTTONULL */) != 0;
    }

    // 正在显示的那个：原地（就是你刚才看到它的位置）；其余的：嵌进来之前在桌面上的位置；都不在屏幕上就放到主显示器中间
    static W.RECT PickRect(Entry e, W.RECT cur, bool active)
    {
        if (active && OnScreen(cur)) return cur;
        var home = new W.RECT { left = e.x, top = e.y, right = e.x + e.w, bottom = e.y + e.h };
        if (OnScreen(home)) return home;
        var mi = new W.MONITORINFO { cbSize = (uint)Marshal.SizeOf<W.MONITORINFO>() };
        var wa = new W.RECT { left = 0, top = 0, right = 1920, bottom = 1040 };
        if (W.GetMonitorInfoW(W.MonitorFromPoint(new W.POINT(), 1 /* MONITOR_DEFAULTTOPRIMARY */), ref mi)) wa = mi.rcWork;
        int ww = Math.Min(1280, (wa.right - wa.left) * 9 / 10), hh = Math.Min(800, (wa.bottom - wa.top) * 9 / 10);
        int x = wa.left + (wa.right - wa.left - ww) / 2, y = wa.top + (wa.bottom - wa.top - hh) / 2;
        return new W.RECT { left = x, top = y, right = x + ww, bottom = y + hh };
    }
}
