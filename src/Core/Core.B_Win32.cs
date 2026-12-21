using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace BeyondShell;

// The handle lives with the launching process. Never assign the shell,
// Guard, Signal Desktop or browser processes: their windows must survive it.
internal sealed class BackgroundJob : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    struct Limits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public nuint MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcesses;
        public nuint Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public nuint ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll", EntryPoint="CreateJobObjectW", ExactSpelling=true)]
    static extern SafeFileHandle CreateJobObject(nint attributes, nint name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(SafeFileHandle job, int infoClass, ref Limits limits, uint size);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(SafeFileHandle job, SafeProcessHandle child);

    readonly SafeFileHandle handle;
    static readonly Lazy<BackgroundJob> owner = new(() => new BackgroundJob());
    internal BackgroundJob()
    {
        const uint KillOnJobClose = 0x2000;
        const int ExtendedLimitInformation = 9;
        var limits = new Limits { Flags = KillOnJobClose };
        handle = CreateJobObject(0, 0);
        if (!handle.IsInvalid && !SetInformationJobObject(handle, ExtendedLimitInformation, ref limits, (uint)Marshal.SizeOf<Limits>()))
            handle.Dispose();
    }

    internal bool Attach(Process child)
    {
        try
        {
            return child != null && child.StartInfo.CreateNoWindow && !child.StartInfo.UseShellExecute &&
                !handle.IsClosed && !handle.IsInvalid && AssignProcessToJobObject(handle, child.SafeHandle);
        }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { return false; }
    }

    internal static void Manage(Process child)
    {
        // Existing job restrictions can deny nesting. Keep the normal
        // per-process cancellation and shutdown paths in that case.
        if (OperatingSystem.IsWindows()) owner.Value.Attach(child);
    }

    public void Dispose() => handle.Dispose();
}

#if !BACKGROUND_JOB_ONLY
internal static partial class Core
{
    const long WS_CHILD = W.WS_CHILD, WS_POPUP = W.WS_POPUP, WS_CAPTION = W.WS_CAPTION, WS_THICKFRAME = W.WS_THICKFRAME,
        WS_SYSMENU = W.WS_SYSMENU, WS_MINIMIZEBOX = W.WS_MINIMIZEBOX, WS_MAXIMIZEBOX = W.WS_MAXIMIZEBOX,
        WS_VISIBLE = W.WS_VISIBLE, WS_MINIMIZE = W.WS_MINIMIZE, WS_MAXIMIZE = W.WS_MAXIMIZE;
    const long WS_EX_APPWINDOW = W.WS_EX_APPWINDOW, WS_EX_TOOLWINDOW = W.WS_EX_TOOLWINDOW, WS_EX_TOPMOST = W.WS_EX_TOPMOST,
        WS_EX_LAYERED = W.WS_EX_LAYERED, WS_EX_TRANSPARENT = W.WS_EX_TRANSPARENT, WS_EX_NOACTIVATE = W.WS_EX_NOACTIVATE;
    const int GWL_STYLE = W.GWL_STYLE, GWL_EXSTYLE = W.GWL_EXSTYLE, GWLP_HWNDPARENT = W.GWLP_HWNDPARENT;
    const uint GW_HWNDPREV = W.GW_HWNDPREV, GW_OWNER = W.GW_OWNER, GW_CHILD = W.GW_CHILD;

    internal static class win32
    {
        public static int lastInL;

        public static string title(nint h) => W.Text(h);
        public static string cls(nint h) => W.Cls(h);

        // Chromium 的 Chrome_RenderWidgetHostHWND 只是无障碍 / 点击测试的代理。只在确认过的浏览器框架里换算；真正的子编辑框保留
        public static nint inputTarget(Tab tab, nint hwnd)
        {
            if (hwnd == 0 || !(tab.type is "chrome" or "ads" or "bit") || !cls(tab.hwnd).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal)) return 0;
            if (hwnd == tab.hwnd) return hwnd;
            if (!W.IsChild(tab.hwnd, hwnd)) return 0;
            if (cls(hwnd) != "Chrome_RenderWidgetHostHWND") return hwnd;
            nint parent = W.GetParent(hwnd);
            if (parent == tab.hwnd) return parent;
            return parent != 0 && W.IsChild(tab.hwnd, parent) && cls(parent).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) ? parent : tab.hwnd;
        }

        // R19：Chrome 的窗口左、右、下各带一圈系统边框。嵌进指挥舱以后，左边这一圈夹在左侧栏和网页中间。量出它有多宽：窗口外框左边到网页区左边
        public static int leftInset(nint h)
        {
            if (!cls(h).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal)) return 0;
            var p = new W.POINT();
            if (!W.GetWindowRect(h, out var wr) || !W.GetClientRect(h, out var cr) || !W.ClientToScreen(h, ref p)) return 0;
            int l = p.x - wr.left;
            return l > 0 && l <= 48 && cr.right > 0 ? l : 0;   // 量出怪数（最小化着、没取到）就当没有
        }

        // R51：右边、下边那两圈边框也量出来
        public static (int r, int b) edgeInsets(nint h)
        {
            if (!cls(h).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal)) return (0, 0);
            var p = new W.POINT();
            if (!W.GetWindowRect(h, out var wr) || !W.GetClientRect(h, out var cr) || !W.ClientToScreen(h, ref p) || cr.right <= 0) return (0, 0);
            static int ok(int v) => v > 0 && v <= 48 ? v : 0;
            return (ok(wr.right - (p.x + cr.right)), ok(wr.bottom - (p.y + cr.bottom)));
        }

        public static uint pid(nint h) => W.Pid(h);
        public static long style(nint h) => W.Style(h);
        public static long exstyle(nint h) => W.ExStyle(h);

        public static List<nint> topWindows()
        {
            var list = new List<nint>();
            W.EnumWindows((h, _) => { if (W.IsWindowVisible(h) && W.GetWindow(h, GW_OWNER) == 0 && title(h) != "") list.Add(h); return true; }, 0);
            return list;
        }

        // 一次扫完所有顶层窗口，找齐所有“在等窗口出现”的进程（wanted：进程号 → 是否也要隐藏的窗口）
        public static Dictionary<uint, nint> mainWindowsOf(Dictionary<uint, bool> wanted)
        {
            var found = new Dictionary<uint, nint>();
            if (wanted.Count == 0) return found;
            W.EnumWindows((h, _) =>
            {
                uint p = pid(h);
                if (wanted.TryGetValue(p, out bool hid) && !found.ContainsKey(p) && (hid || W.IsWindowVisible(h)) && W.GetWindow(h, GW_OWNER) == 0 && cls(h).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) && title(h) != "") found[p] = h;
                return found.Count < wanted.Count;
            }, 0);
            return found;
        }

        public static nint mainWindowOf(uint p, bool includeHidden = false)
        {
            nint found = 0;
            W.EnumWindows((h, _) =>
            {
                if (pid(h) == p && (includeHidden || W.IsWindowVisible(h)) && W.GetWindow(h, GW_OWNER) == 0 && cls(h).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) && title(h) != "") { found = h; return false; }
                return true;
            }, 0);
            return found;
        }

        // 还原保存的样式时去掉“最小化/最大化/可见/子窗口”这些状态位，状态交给 ShowWindow 处理
        public static long savedStyle(long st, nint child) => (st & ~(WS_VISIBLE | WS_MINIMIZE | WS_MAXIMIZE | WS_CHILD)) | (style(child) & WS_VISIBLE);

        static long nativeButtonsToRemove(nint child) => cls(child).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) ? 0 : WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;

        // ---- 停靠
        public static void dock(nint child, nint host)
        {
            handoffForegroundToHost(child);
            W.ShowWindow(child, W.SW.HIDE);
            if (W.IsZoomed(child) || W.IsIconic(child)) { W.ShowWindow(child, W.SW.SHOWNOACTIVATE); W.ShowWindow(child, W.SW.HIDE); }   // 最小化/最大化的先还原
            long originalStyle = style(child), originalExStyle = exstyle(child);
            long st = (originalStyle & ~(WS_CHILD | WS_CAPTION | WS_THICKFRAME | nativeButtonsToRemove(child))) | WS_POPUP;
            W.SetStyle(child, st);
            W.SetExStyle(child, exstyle(child) & ~WS_EX_APPWINDOW);   // 归属指挥舱后不进任务栏 / Alt+Tab
            W.SetOwner(child, host);
            if (W.GetWindow(child, 4 /* GW_OWNER */) != host)
            {
                W.SetStyle(child, originalStyle);
                W.SetExStyle(child, originalExStyle);
                W.ShowWindow(child, W.SW.SHOWNOACTIVATE);
                throw new Exception("窗口未能停靠到指挥舱。");
            }                                  // 归属：跟着指挥舱最小化、永远在指挥舱上面
            W.SetWindowPos(child, 0, 0, 0, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED | W.SWP.NOMOVE | W.SWP.NOSIZE);
        }

        // 摆到显示区（屏幕坐标），叠放顺序紧贴在指挥舱上面
        public static void placeDock(nint child, Rc r)
        {
            var fg=W.GetForegroundWindow();
            nint after=WindowIntent.InFront(hostHwnd,child,fg) ? desktopPet?.WorkspaceAnchor(hostHwnd) ?? 0 : 0;
            W.SetWindowPos(child, after, r.x, r.y, Math.Max(50, r.w), Math.Max(50, r.h), WindowIntent.DockFlags(hostHwnd, child, W.GetForegroundWindow()));
        }

        // 解除停靠。back：放回桌面并显示；否则藏到屏幕外（随后关闭）
        public static void undock(nint child, long st, long ex, Rc back)
        {
            handoffForegroundToHost(child);
            W.ShowWindow(child, W.SW.HIDE);
            W.SetOwner(child, 0);
            W.SetStyle(child, savedStyle(st, child));
            W.SetExStyle(child, ex);
            if (back != null) W.SetWindowPos(child, 0, back.x, back.y, back.w, back.h, W.SWP.NOZORDER | W.SWP.FRAMECHANGED | W.SWP.SHOWWINDOW);
            else W.SetWindowPos(child, 0, -32000, -32000, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED | W.SWP.NOSIZE);
        }

        // ---- 跨进程子窗口（浏览器固定用这个）
        public static void embed(nint child, nint host, int top = 0)
        {
            handoffForegroundToHost(child);
            W.ShowWindow(child, 0);
            if (W.IsZoomed(child) || W.IsIconic(child)) { W.ShowWindow(child, W.SW.SHOWNOACTIVATE); W.ShowWindow(child, W.SW.HIDE); }   // 最大化 / 最小化着的窗口先还原，否则嵌进来是空白
            var r = physicalRect();   // 还是顶层窗口时先调成显示区的大小（原地改大小，不挪到屏幕外）
            // R19 / R20：连左边那圈边框一起算好；在屏幕外打开、还没显示过的浏览器量不到边框，先按上一个浏览器量到的宽度算
            int inL = leftInset(child);
            if (inL == 0 && lastInL != 0 && cls(child).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal)) inL = lastInL;
            // R48：藏原生顶栏时连顶栏那截一起算上
            var eg = edgeInsets(child);
            int inR = eg.r != 0 ? eg.r : inL, inB = eg.b != 0 ? eg.b : inL;
            if (r != null) W.SetWindowPos(child, 0, 0, 0, Math.Max(50, r.w + inL + inR), Math.Max(50, r.h + top + inB), W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.NOMOVE);
            long st = style(child);
            st = (st & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | nativeButtonsToRemove(child))) | WS_CHILD;
            W.SetStyle(child, st);
            long ex = (exstyle(child) & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW;      // 不进任务栏 / Alt+Tab
            W.SetExStyle(child, ex);
            timedNative("embed SetParent", () => W.SetParent(child, host));
            if (W.GetParent(child) != host || (style(child) & WS_CHILD) == 0) throw new Exception("浏览器未能固定嵌入，请检查指挥舱和浏览器是否以相同权限运行。");
            // R20：先把（还藏着的）窗口挪进显示区，再让它按新样式重算边框
            if (r != null) W.SetWindowPos(child, 0, r.x - inL, r.y - top, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.NOSIZE);
            W.SetWindowPos(child, 0, 0, 0, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED | W.SWP.NOMOVE | W.SWP.NOSIZE);
        }

        public static void place(nint child, Rc r) => W.SetWindowPos(child, 0 /* HWND_TOP：盖在界面渲染层之上 */, r.x, r.y, Math.Max(50, r.w), Math.Max(50, r.h), W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER | W.SWP.ASYNC);
        public static void raise(nint child) => W.SetWindowPos(child, 0, 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER | W.SWP.ASYNC);
        public static void show(nint child, bool on) => W.ShowWindowAsync(child, on ? W.SW.SHOWNA : W.SW.HIDE);

        // 嵌进来的浏览器变成子窗口后收不到“窗口被激活”的消息：给焦点时顺手告诉它“你是激活的”（握手在 activate() 里做）
        public static void focus(nint child)
        {
            nint current = W.ForegroundFocus();
            if (current == child || (current != 0 && W.IsChild(child, current))) return;
            W.SetFocus(child);
        }

        // 关闭前先解除父子关系：子窗口会随父窗口一起被销毁，浏览器来不及保存
        public static void detach(nint child, long st, long ex)
        {
            handoffForegroundToHost(child);
            W.ShowWindow(child, 0);
            W.SetParent(child, 0);
            W.SetStyle(child, savedStyle(st, child));
            W.SetExStyle(child, ex);
            W.SetWindowPos(child, 0, -32000, -32000, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED | W.SWP.NOSIZE);
        }

        // 捕获来的外部窗口 / AdsPower 客户端：原样放回桌面
        public static void release(nint child, long st, long ex, Rc back, bool show=true)
        {
            handoffForegroundToHost(child);
            W.ShowWindow(child, 0);
            W.SetParent(child, 0);
            W.SetStyle(child, savedStyle(st, child));
            W.SetExStyle(child, ex);
            W.SetWindowPos(child, 0, back.x, back.y, back.w, back.h, W.SWP.NOZORDER | W.SWP.FRAMECHANGED | (show?W.SWP.SHOWWINDOW:W.SWP.NOACTIVATE));
        }

        public static void close(nint h) => W.PostMessageW(h, W.WM_CLOSE, 0, 0);

        // 停放：后台的浏览器不挂在指挥舱下面，变成隐藏的独立窗口（不进任务栏）
        public static void park(nint child)
        {
            handoffForegroundToHost(child);
            W.ShowWindowAsync(child, 0);
            timedNative("park SetParent", () => W.SetParent(child, 0));
            long st = (style(child) & ~WS_CHILD) | WS_POPUP;
            W.SetStyle(child, st);
            // R20：先在原地按新样式重算边框，再挪到屏幕外
            W.SetWindowPos(child, 0, 0, 0, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED | W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.ASYNC);
            W.SetWindowPos(child, 0, -32000, -32000, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.NOSIZE | W.SWP.ASYNC);
        }
    }
}
#endif
