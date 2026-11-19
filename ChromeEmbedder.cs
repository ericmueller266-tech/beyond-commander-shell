using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace BeyondShell;

// 这一片要验证的核心：能不能把一个真实的 Chrome 窗口，用 Win32 的 SetParent 嵌进我们自己的窗口里，
// 去掉它的标题栏/边框，并且跟着主窗口一起缩放。现在的 Electron 版就是这么嵌的，这里用 C# 重做一遍。
internal sealed class ChromeEmbedder
{
    private IntPtr _child = IntPtr.Zero;
    private Panel? _host;
    private Process? _proc;

    public void LaunchAndEmbed(Panel host, Action<string> status)
    {
        _host = host;
        string? chrome = FindChrome();
        if (chrome is null)
        {
            status("没找到 Chrome。请先安装谷歌浏览器，或把它装在默认位置。");
            return;
        }

        // 用一个全新的、纯英文的临时资料目录，强制开一个独立的新 Chrome 进程，这样它的主窗口好认
        string profile = Path.Combine(Path.GetTempPath(), "beyond-shell-probe-" + Guid.NewGuid().ToString("N"));
        var psi = new ProcessStartInfo { FileName = chrome, UseShellExecute = false };
        psi.ArgumentList.Add("--new-window");
        psi.ArgumentList.Add("--no-first-run");
        psi.ArgumentList.Add("--no-default-browser-check");
        psi.ArgumentList.Add("--user-data-dir=" + profile);
        psi.ArgumentList.Add("https://web.whatsapp.com");

        _proc = Process.Start(psi);
        if (_proc is null)
        {
            status("Chrome 启动失败。");
            return;
        }

        status("Chrome 启动中，等待窗口出现…");
        Process proc = _proc;
        Task.Run(() =>
        {
            IntPtr hwnd = WaitForMainWindow(proc, TimeSpan.FromSeconds(20));
            if (hwnd == IntPtr.Zero)
            {
                status("20 秒内没等到 Chrome 窗口。");
                return;
            }
            if (host.IsHandleCreated)
                host.BeginInvoke(() => Embed(hwnd, status));
        });
    }

    private void Embed(IntPtr hwnd, Action<string> status)
    {
        if (_host is null) return;
        _child = hwnd;

        // 去掉标题栏、可调边框、弹出样式，改成子窗口
        uint style = unchecked((uint)Native.GetWindowLong(hwnd, Native.GWL_STYLE));
        style &= ~(Native.WS_CAPTION | Native.WS_THICKFRAME | Native.WS_BORDER | Native.WS_DLGFRAME | Native.WS_POPUP);
        style |= Native.WS_CHILD;
        Native.SetWindowLong(hwnd, Native.GWL_STYLE, unchecked((int)style));

        Native.SetParent(hwnd, _host.Handle);
        Resize(_host.ClientSize);
        Native.ShowWindow(hwnd, Native.SW_SHOW);

        status("已嵌入 Chrome 窗口 (hwnd=" + hwnd.ToInt64() + ")。\n拖动主窗口边缘，看它是否跟着一起缩放。");
    }

    public void Resize(Size size)
    {
        if (_child != IntPtr.Zero && Native.IsWindow(_child))
            Native.MoveWindow(_child, 0, 0, size.Width, size.Height, true);
    }

    public void Release()
    {
        try
        {
            if (_proc is not null && !_proc.HasExited)
                _proc.Kill(entireProcessTree: true);
        }
        catch { /* 关就关了，忽略 */ }
    }

    private static IntPtr WaitForMainWindow(Process proc, TimeSpan timeout)
    {
        var sw = Stopwatch.StartNew();
        while (sw.Elapsed < timeout)
        {
            try
            {
                proc.Refresh();
                if (proc.HasExited) return IntPtr.Zero;
                IntPtr h = proc.MainWindowHandle;
                if (h != IntPtr.Zero) return h;
            }
            catch { /* 进程刚起来时可能短暂取不到，继续等 */ }
            Thread.Sleep(200);
        }
        return IntPtr.Zero;
    }

    private static string? FindChrome()
    {
        try
        {
            using RegistryKey? k = Registry.LocalMachine.OpenSubKey(
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe");
            if (k?.GetValue(null) is string p && File.Exists(p)) return p;
        }
        catch { /* 读不到注册表就走下面的常见路径 */ }

        string[] candidates =
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe"),
        };
        foreach (string c in candidates)
            if (File.Exists(c)) return c;
        return null;
    }
}
