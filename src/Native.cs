using System.Runtime.InteropServices;
using System.Text;

namespace BeyondShell;

// main.js 里 koffi 载入的 W 对象，原样搬成 P/Invoke。只编 win-x64，所以用 ...Ptr 版。
internal static class W
{
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO { public uint cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
    [StructLayout(LayoutKind.Sequential)]
    public struct GUITHREADINFO
    {
        public uint cbSize, flags;
        public nint active, focus, capture, menuOwner, moveSize, caret;
        public RECT caretRect;
    }

    public delegate bool EnumProc(nint hwnd, nint lparam);

    const string U = "user32.dll", G = "gdi32.dll", K = "kernel32.dll";

    // gdi32
    [DllImport(G)] public static extern uint GetPixel(nint dc, int x, int y);
    [DllImport(G)] public static extern nint CreateRectRgn(int l, int t, int r, int b);
    [DllImport(G)] public static extern int CombineRgn(nint dst, nint a, nint b, int mode);
    [DllImport(G)] public static extern bool DeleteObject(nint h);
    [DllImport(G)] public static extern nint CreateCompatibleDC(nint dc);
    [DllImport(G)] public static extern nint CreateCompatibleBitmap(nint dc, int cx, int cy);
    [DllImport(G)] public static extern nint SelectObject(nint dc, nint obj);
    [DllImport(G)] public static extern bool BitBlt(nint dst, int x, int y, int cx, int cy, nint src, int x1, int y1, uint rop);
    [DllImport(G)] public static extern int GetDIBits(nint dc, nint bmp, uint start, uint lines, byte[] bits, byte[] info, uint usage);
    [DllImport(G)] public static extern bool DeleteDC(nint dc);

    // user32
    [DllImport(U)] public static extern int SetWindowRgn(nint hwnd, nint rgn, bool redraw);
    [DllImport(U)] public static extern int GetWindowRgn(nint hwnd, nint rgn);
    [DllImport(U)] public static extern nint WindowFromPoint(POINT pt);
    [DllImport(U)] public static extern bool IsChild(nint parent, nint hwnd);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern nint FindWindowExW(nint parent, nint after, string cls, string title);
    [DllImport(U)] public static extern nint GetDC(nint hwnd);
    [DllImport(U)] public static extern int ReleaseDC(nint hwnd, nint dc);
    [DllImport(U)] public static extern bool SetForegroundWindow(nint hwnd);
    [DllImport(U)] public static extern nint GetForegroundWindow();
    [DllImport(U)] public static extern bool LockSetForegroundWindow(uint code);
    [DllImport(U)] public static extern bool AllowSetForegroundWindow(int pid);
    [DllImport(U)] public static extern short GetAsyncKeyState(int vk);
    [DllImport(U)] public static extern nint MonitorFromWindow(nint hwnd, uint flags);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(nint monitor, int type, out uint x, out uint y);
    [DllImport(U)] public static extern nint MonitorFromPoint(POINT pt, uint flags);
    [DllImport(U)] public static extern bool GetMonitorInfoW(nint mon, ref MONITORINFO mi);
    [DllImport(U)] public static extern bool ClientToScreen(nint hwnd, ref POINT p);
    [DllImport(U)] public static extern bool ScreenToClient(nint hwnd, ref POINT p);
    [DllImport(U)] public static extern bool GetCursorPos(out POINT p);
    [DllImport(U)] public static extern bool SetCursorPos(int x, int y);
    [DllImport(U)] public static extern void mouse_event(uint flags, int dx, int dy, uint data, nuint extra);
    [DllImport(U)] public static extern uint GetDpiForWindow(nint hwnd);
    [DllImport(U)] public static extern bool GetWindowRect(nint hwnd, out RECT r);
    [DllImport(U)] public static extern bool GetClientRect(nint hwnd, out RECT r);
    [DllImport(U)] public static extern bool EnumWindows(EnumProc cb, nint lparam);
    [DllImport(U)] public static extern bool EnumChildWindows(nint parent, EnumProc cb, nint lparam);
    [DllImport(U)] public static extern uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    [DllImport(U)] public static extern bool IsWindowVisible(nint hwnd);
    [DllImport(U)] public static extern bool IsWindow(nint hwnd);
    [DllImport(U)] public static extern bool IsWindowEnabled(nint hwnd);
    [DllImport(U)] public static extern bool IsZoomed(nint hwnd);
    [DllImport(U)] public static extern bool IsIconic(nint hwnd);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(nint hwnd, StringBuilder buf, int n);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern int GetClassNameW(nint hwnd, StringBuilder buf, int n);
    [DllImport(U)] public static extern nint GetWindow(nint hwnd, uint cmd);
    [DllImport(U)] public static extern nint GetAncestor(nint hwnd, uint flags);
    [DllImport(U, EntryPoint = "GetWindowLongPtrW")] public static extern nint GetWindowLongPtrW(nint hwnd, int index);
    [DllImport(U, EntryPoint = "SetWindowLongPtrW")] public static extern nint SetWindowLongPtrW(nint hwnd, int index, nint value);
    [DllImport(U)] public static extern nint GetParent(nint hwnd);
    [DllImport(U, SetLastError = true)] public static extern nint SetParent(nint child, nint parent);
    [DllImport(U, SetLastError = true)] public static extern bool SetWindowPos(nint hwnd, nint after, int x, int y, int cx, int cy, uint flags);
    [DllImport(U)] public static extern bool ShowWindow(nint hwnd, int cmd);
    [DllImport(U)] public static extern bool ShowWindowAsync(nint hwnd, int cmd);   // 不等对方程序回应
    [DllImport(U)] public static extern bool IsHungAppWindow(nint hwnd);           // 对方程序卡死了（5 秒不处理消息）
    [DllImport(U)] public static extern bool PostMessageW(nint hwnd, uint msg, nuint w, nint l);
    [DllImport(U)] public static extern nint SendMessageW(nint hwnd, uint msg, nint w, nint l);
    [DllImport(U)] public static extern nint SetFocus(nint hwnd);
    [DllImport(U)] public static extern nint GetKeyboardLayout(uint thread);
    [DllImport(U)] public static extern void NotifyWinEvent(uint ev, nint hwnd, int idObject, int idChild);
    [DllImport(U)] public static extern nint SendMessageTimeoutW(nint hwnd, uint msg, nuint w, nint l, uint flags, uint timeout, out nuint result);
    [DllImport(U)] public static extern nint GetFocus();
    [DllImport(U)] public static extern nint GetActiveWindow();
    [DllImport(U)] public static extern bool GetGUIThreadInfo(uint tid, ref GUITHREADINFO info);
    [DllImport(U)] public static extern bool ReleaseCapture();
    [DllImport(U)] public static extern bool FlashWindow(nint hwnd, bool invert);
    [DllImport(U)] public static extern bool BringWindowToTop(nint hwnd);
    [DllImport(U)] public static extern bool InvalidateRect(nint hwnd, nint rect, bool erase);
    [DllImport(U)] public static extern bool RedrawWindow(nint hwnd, nint rect, nint rgn, uint flags);
    [DllImport(U)] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport(U)] public static extern bool PrintWindow(nint hwnd, nint dc, uint flags);
    [DllImport(U)] public static extern int GetSystemMetrics(int index);
    [DllImport(U)] public static extern int GetSystemMetricsForDpi(int index, uint dpi);

    [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [DllImport(U)] public static extern bool GetLastInputInfo(ref LASTINPUTINFO info);

    // kernel32
    [DllImport(K)] public static extern nint OpenProcess(uint access, bool inherit, uint pid);
    [DllImport(K, CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageNameW(nint process, uint flags, StringBuilder buffer, ref uint size);
    [DllImport(K)] public static extern bool CloseHandle(nint h);
    [DllImport(K)] public static extern uint GetCurrentThreadId();
    [DllImport(K)] public static extern uint GetTickCount();
    [DllImport(K)] public static extern bool GetExitCodeProcess(nint h, out uint code);

    // ---- 常量
    public const int GWL_STYLE = -16, GWL_EXSTYLE = -20, GWLP_HWNDPARENT = -8;
    public const uint GW_HWNDNEXT = 2, GW_HWNDPREV = 3, GW_OWNER = 4, GW_CHILD = 5;
    public const long WS_CHILD = 0x40000000, WS_POPUP = 0x80000000, WS_CAPTION = 0x00C00000, WS_THICKFRAME = 0x00040000,
        WS_SYSMENU = 0x00080000, WS_MINIMIZEBOX = 0x00020000, WS_MAXIMIZEBOX = 0x00010000,
        WS_VISIBLE = 0x10000000, WS_MINIMIZE = 0x20000000, WS_MAXIMIZE = 0x01000000, WS_CLIPSIBLINGS = 0x04000000;
    public const long WS_EX_APPWINDOW = 0x00040000, WS_EX_TOOLWINDOW = 0x00000080, WS_EX_TOPMOST = 0x00000008,
        WS_EX_LAYERED = 0x00080000, WS_EX_TRANSPARENT = 0x00000020, WS_EX_NOACTIVATE = 0x08000000;
    public static class SW { public const int HIDE = 0, SHOWNORMAL = 1, SHOWMINIMIZED = 2, MAXIMIZE = 3, SHOWNOACTIVATE = 4, SHOW = 5, MINIMIZE = 6, SHOWMINNOACTIVE = 7, SHOWNA = 8, RESTORE = 9; }
    public static class SWP { public const uint NOSIZE = 1, NOMOVE = 2, NOZORDER = 4, NOREDRAW = 8, NOACTIVATE = 0x10, FRAMECHANGED = 0x20, SHOWWINDOW = 0x40, HIDEWINDOW = 0x80, NOOWNERZORDER = 0x200, NOSENDCHANGING = 0x400, ASYNC = 0x4000; }
    public const uint WM_CLOSE = 0x0010, WM_NULL = 0x0000, WM_ACTIVATE = 0x0006, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008,
        WM_INPUTLANGCHANGE = 0x0051, WM_INPUTLANGCHANGEREQUEST = 0x0050, WM_ENTERSIZEMOVE = 0x0231, WM_EXITSIZEMOVE = 0x0232,
        WM_NCLBUTTONDOWN = 0x00A1, WM_SYSCOMMAND = 0x0112, WM_NCACTIVATE = 0x0086, WM_MOUSEACTIVATE = 0x0021;
    public const uint SMTO_ABORTIFHUNG = 0x2, SMTO_BLOCK = 0x1, SMTO_NORMAL = 0;
    public const int HTCAPTION = 2;
    public const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, PROCESS_SET_INFORMATION = 0x0200, PROCESS_QUERY_INFORMATION = 0x0400, PROCESS_SET_QUOTA = 0x0100, PROCESS_VM_READ = 0x0010;
    public const uint MONITOR_DEFAULTTONEAREST = 2;
    public const uint GA_ROOT = 2;

    // ---- 小工具（照 win32.text / pid / style）
    public static string Text(nint h)
    {
        if (h == 0) return "";
        var sb = new StringBuilder(512);
        int n = GetWindowTextW(h, sb, 512);
        return n > 0 ? sb.ToString() : "";
    }
    public static string Cls(nint h)
    {
        if (h == 0) return "";
        var sb = new StringBuilder(256);
        int n = GetClassNameW(h, sb, 256);
        return n > 0 ? sb.ToString() : "";
    }
    public static uint Pid(nint h) { if (h == 0) return 0; GetWindowThreadProcessId(h, out uint pid); return pid; }
    public static uint Tid(nint h) { if (h == 0) return 0; return GetWindowThreadProcessId(h, out _); }
    public static long Style(nint h) => (long)GetWindowLongPtrW(h, GWL_STYLE);
    public static long ExStyle(nint h) => (long)GetWindowLongPtrW(h, GWL_EXSTYLE);
    // 窗口样式在 32 位以内（照 num()）
    public static void SetStyle(nint h, long v) => SetWindowLongPtrW(h, GWL_STYLE, (nint)v);
    public static void SetExStyle(nint h, long v) => SetWindowLongPtrW(h, GWL_EXSTYLE, (nint)v);
    public static void SetOwner(nint h, nint owner) => SetWindowLongPtrW(h, GWLP_HWNDPARENT, owner);

    // R31：查键盘焦点在谁身上：GetGUIThreadInfo(0) 读前台线程的焦点；取不到退回 GetFocus
    static bool guiFallback;
    public static nint ForegroundFocus()
    {
        if (!guiFallback)
        {
            try
            {
                var info = new GUITHREADINFO { cbSize = (uint)Marshal.SizeOf<GUITHREADINFO>() };
                if (GetGUIThreadInfo(0, ref info)) return info.focus;
            }
            catch { guiFallback = true; Log.Write("foreground focus probe fallback"); }
        }
        return GetFocus();
    }

    public static string ProcessImage(uint pid)
    {
        nint h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == 0) return "";
        try
        {
            var sb = new StringBuilder(1024); uint size = 1024;
            return QueryFullProcessImageNameW(h, 0, sb, ref size) ? sb.ToString() : "";
        }
        finally { CloseHandle(h); }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CommandLineToArgvW(string cmd, out int argc);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr mem);

    // 目录可含空格，判断进程归属前必须保留参数边界。
    public static string[] SplitCommandLine(string cmd)
    {
        if (string.IsNullOrWhiteSpace(cmd)) return Array.Empty<string>();
        IntPtr p = CommandLineToArgvW(cmd, out int argc);
        if (p == IntPtr.Zero) return Array.Empty<string>();
        try
        {
            var r = new string[argc];
            for (int i = 0; i < argc; i++) r[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, i * IntPtr.Size));
            return r;
        }
        finally { LocalFree(p); }
    }

    // 读另一个进程的启动命令行（以前要开 PowerShell 跑 Get-CimInstance Win32_Process，杀毒软件看着像在侦察电脑）。
    // 只要「查询有限信息」权限，Windows 8.1 起支持。读不到返回 null
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(nint process, int infoClass, nint info, int length, out int returned);
    [StructLayout(LayoutKind.Sequential)] struct UNICODE_STRING { public ushort Length, MaximumLength; public nint Buffer; }
    public static string CommandLineOf(uint pid)
    {
        nint h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == 0) return null;
        try
        {
            NtQueryInformationProcess(h, 60 /* ProcessCommandLineInformation */, 0, 0, out int need);
            if (need <= 0 || need > (1 << 20)) return null;
            nint buf = Marshal.AllocHGlobal(need);
            try
            {
                if (NtQueryInformationProcess(h, 60, buf, need, out _) != 0) return null;
                var us = Marshal.PtrToStructure<UNICODE_STRING>(buf);
                return us.Buffer == 0 ? "" : Marshal.PtrToStringUni(us.Buffer, us.Length / 2);
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        catch { return null; }
        finally { CloseHandle(h); }
    }
    // 按程序名列出正在运行的进程和它们的命令行（读不到命令行的跳过）
    public static List<(uint pid, string cmd)> CommandLines(string exeName)
    {
        var list = new List<(uint, string)>();
        foreach (var p in System.Diagnostics.Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exeName)))
            using (p)
            {
                string cmd = CommandLineOf((uint)p.Id);
                if (!string.IsNullOrEmpty(cmd)) list.Add(((uint)p.Id, cmd));
            }
        return list;
    }

    // 系统空闲了多少秒（powerMonitor.getSystemIdleTime）
    public static double IdleSeconds()
    {
        var li = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref li)) return 0;
        return unchecked(GetTickCount() - li.dwTime) / 1000.0;
    }
}
