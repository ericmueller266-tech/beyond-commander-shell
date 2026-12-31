using Accessibility;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System;

namespace BeyondShell.SignalPanel;

internal static class BtSignalPark {
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLong(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    internal static bool RestoreLogin(int pid, long started, string dataDir, string image)
    {
        if (pid <= 0 || started <= 0 || AccountRunner.StartTicks(pid) != started) return false;
        var matches = SignalProcessMatch.MainProcessesFor(dataDir);
        if (matches.Count != 1 || matches[0].Pid != pid ||
            !string.Equals(matches[0].Exe, image, StringComparison.OrdinalIgnoreCase)) return false;
        bool shown = false;
        EnumWindows((window, _) => {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != pid || GetWindow(window, 4) != IntPtr.Zero) return true;
            var name = new StringBuilder(256);
            GetClassName(window, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            if (AccountRunner.StartTicks(pid) != started) return false;
            shown = ShowWindowAsync(window, IsIconic(window) ? 9 : 5);
            if (shown) SetForegroundWindow(window);
            return !shown;
        }, IntPtr.Zero);
        return shown;
    }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    const int GWL_EXSTYLE = -20;
    const long WS_EX_APPWINDOW = 0x00040000L, WS_EX_TOOLWINDOW = 0x00000080L;
    const uint NOSIZE = 0x0001, NOZORDER = 0x0004, NOACTIVATE = 0x0010, FRAMECHANGED = 0x0020, SHOWWINDOW = 0x0040;

    public static IntPtr[] MainWindows(int[] pids) {
        var set = new HashSet<int>(pids);
        var list = new List<IntPtr>();
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!set.Contains((int)pid) || GetWindow(h, 4) != IntPtr.Zero) return true;
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            if (!c.ToString().StartsWith("Chrome_WidgetWin")) return true;
            var t = new StringBuilder(256); GetWindowText(h, t, 256);
            if (t.ToString().IndexOf("Signal", StringComparison.OrdinalIgnoreCase) < 0) return true;
            list.Add(h); return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
    public static bool IsForeground(IntPtr h) { return GetForegroundWindow() == h; }
    public static bool IsMinimized(IntPtr h) { return IsIconic(h); }
    // Show off-screen, behind everything, without activating it or giving it a taskbar button.
    public static long Park(IntPtr h, long knownEx) {
        long ex = knownEx != 0 ? knownEx : GetLong(h, GWL_EXSTYLE).ToInt64();
        SetLong(h, GWL_EXSTYLE, new IntPtr((ex & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW));
        SetWindowPos(h, new IntPtr(1), -32000, -32000, 0, 0, NOSIZE | NOACTIVATE | FRAMECHANGED | SHOWWINDOW);
        return ex;
    }
    // Back on screen as a normal window (the user opened it from the tray).
    public static void Unpark(IntPtr h, long ex, int x, int y) {
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | FRAMECHANGED | SHOWWINDOW);
    }
    // Panel exiting: hand the window back to Signal exactly as a hidden tray window.
    public static void Restore(IntPtr h, long ex, int x, int y) {
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
    }
    public static int[] Size(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[] { r.Right - r.Left, r.Bottom - r.Top }; }
    // A window an older panel parked: visible, not minimized, far off-screen, with the tool-window
    // style the park added. Hand it back as a hidden tray window, centered for the next open.
    public static bool ReleaseIfParked(IntPtr h, int x, int y) {
        if (!IsWindowVisible(h) || IsIconic(h)) return false;
        RECT r; if (!GetWindowRect(h, out r) || r.Left > -30000 || r.Top > -30000) return false;
        long ex = GetLong(h, GWL_EXSTYLE).ToInt64();
        if ((ex & WS_EX_TOOLWINDOW) == 0) return false;
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex & ~WS_EX_TOOLWINDOW));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
        return true;
    }
}

// Loaded by the Windows PowerShell 5.1 panel as a precompiled .NET Framework DLL.
// Only classifies the existing read-only update snapshot. Never opens a process.

internal sealed class BeyondUpdateIndex
{
    private static readonly Regex Bridge = new Regex(
        @"(?:^|\s)--signal-panel-account=(Account[0-9]+)(?=\s|$)", RegexOptions.IgnoreCase);
    private static readonly Regex Flag = new Regex("--user-data-dir", RegexOptions.IgnoreCase);
    private static readonly Regex DirectoryArg = new Regex(
        @"(?:^|\s)(?:""--user-data-dir=([^""]+)""|--user-data-dir(?:=|\s+)(?:""([^""]+)""|([^\s""]+)))(?=\s|$)",
        RegexOptions.IgnoreCase);
    private readonly HashSet<string> bridges = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> folders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private readonly List<string> unquoted = new List<string>();

    public void AddBridge(string command)
    {
        if (String.IsNullOrEmpty(command)) return;
        foreach (Match m in Bridge.Matches(command)) bridges.Add(m.Groups[1].Value);
    }

    public void AddMain(string command)
    {
        if (String.IsNullOrEmpty(command) || Flag.Matches(command).Count != 1) return;
        Match m = DirectoryArg.Match(command);
        if (!m.Success) return;
        if (m.Groups[3].Success)
        {
            // Preserve the original panel's handling of old, unquoted paths with spaces.
            unquoted.Add(command);
            folders.Add(m.Groups[3].Value);
        }
        else folders.Add(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value);
    }

    public bool HasBridge(string account) { return bridges.Contains(account); }

    public bool HasMain(string folder)
    {
        if (String.IsNullOrEmpty(folder)) return false;
        if (folders.Contains(folder)) return true;
        if (unquoted.Count == 0 || !Regex.IsMatch(folder, @"\s")) return false;
        string pattern = @"(?:^|\s)--user-data-dir(?:=|\s+)" + Regex.Escape(folder) + @"(?=\s|$)";
        foreach (string command in unquoted)
            if (Regex.IsMatch(command, pattern, RegexOptions.IgnoreCase)) return true;
        return false;
    }
}
