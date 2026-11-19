using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace BeyondShell;

// 一块承载区里管多个停靠进来的浏览器：开新窗口、点一下切换、关闭。
// 用 WindowOps 的停靠模型（owned popup）——输入法能用的那套。翻译/Signal/主题后面再叠。
internal sealed class BrowserHost
{
    public sealed class Item
    {
        public string Name = "";
        public string Url = "";
        public Process? Proc;
        public IntPtr Child = IntPtr.Zero;
        public int TopInset;
        public long SavedStyle, SavedEx;
        public string State = "启动中";   // 启动中 / 已就绪 / 打不开
    }

    private readonly Panel _host;
    private readonly List<Item> _items = new();
    private Item? _active;
    private int _seq;

    public BrowserHost(Panel host)
    {
        _host = host;
        _host.Resize += (_, _) => Reposition();
        Form? form = host.FindForm();
        if (form is not null)
        {
            form.Move += (_, _) => Reposition();
            form.Resize += (_, _) => Reposition();
        }
    }

    public IReadOnlyList<Item> Items => _items;
    public Item? Active => _active;
    public event Action? Changed;

    private void Raise()
    {
        if (_host.IsHandleCreated) _host.BeginInvoke(() => Changed?.Invoke());
        else Changed?.Invoke();
    }

    public void OpenNew(string url)
    {
        string? chrome = FindChrome();
        var item = new Item { Name = "窗口 " + (++_seq), Url = url };
        _items.Add(item);
        _active = item;
        Raise();

        if (chrome is null)
        {
            item.State = "打不开（没找到 Chrome）";
            Raise();
            return;
        }

        string profile = Path.Combine(Path.GetTempPath(), "beyond-shell-" + Guid.NewGuid().ToString("N"));
        var psi = new ProcessStartInfo { FileName = chrome, UseShellExecute = false };
        psi.ArgumentList.Add("--new-window");
        psi.ArgumentList.Add("--no-first-run");
        psi.ArgumentList.Add("--no-default-browser-check");
        psi.ArgumentList.Add("--user-data-dir=" + profile);
        psi.ArgumentList.Add(url);

        try { item.Proc = Process.Start(psi); }
        catch { item.State = "打不开"; Raise(); return; }
        if (item.Proc is null) { item.State = "打不开"; Raise(); return; }

        Process proc = item.Proc;
        uint pid = (uint)proc.Id;
        Task.Run(() =>
        {
            IntPtr hwnd = WaitForWindow(proc, pid, TimeSpan.FromSeconds(20));
            if (!_host.IsHandleCreated) return;
            if (hwnd == IntPtr.Zero)
            {
                _host.BeginInvoke(() => { item.State = "打不开"; Changed?.Invoke(); });
                return;
            }
            _host.BeginInvoke(() => Embed(item, hwnd));
        });
    }

    private void Embed(Item item, IntPtr hwnd)
    {
        item.Child = hwnd;
        (item.SavedStyle, item.SavedEx) = WindowOps.Dock(hwnd, _host.Handle);
        item.State = "已就绪";

        ApplyVisibility();
        Reposition();
        FocusActive();
        Changed?.Invoke();

        // 网页内容区可能要一会儿才建好；量到顶栏高度就重新贴一次把顶栏裁掉
        Task.Run(async () =>
        {
            for (int i = 0; i < 25; i++)
            {
                int inset = WindowOps.MeasureTopInset(hwnd);
                if (inset > 0)
                {
                    if (_host.IsHandleCreated)
                        _host.BeginInvoke(() => { item.TopInset = inset; if (item == _active) Reposition(); });
                    return;
                }
                await Task.Delay(200);
            }
        });
    }

    public void Select(Item item)
    {
        _active = item;
        ApplyVisibility();
        Reposition();
        FocusActive();
        Raise();
    }

    public void Close(Item item)
    {
        if (item.Child != IntPtr.Zero)
            try { WindowOps.Undock(item.Child, item.SavedStyle, item.SavedEx); } catch { }
        try { if (item.Proc is not null && !item.Proc.HasExited) item.Proc.Kill(entireProcessTree: true); }
        catch { }

        _items.Remove(item);
        if (_active == item) _active = _items.Count > 0 ? _items[_items.Count - 1] : null;
        ApplyVisibility();
        Reposition();
        FocusActive();
        Raise();
    }

    public void CloseAll()
    {
        foreach (Item it in _items)
        {
            try { if (it.Proc is not null && !it.Proc.HasExited) it.Proc.Kill(entireProcessTree: true); }
            catch { }
        }
        _items.Clear();
        _active = null;
    }

    private void ApplyVisibility()
    {
        foreach (Item it in _items)
        {
            if (it.Child == IntPtr.Zero || !Native.IsWindow(it.Child)) continue;
            WindowOps.Show(it.Child, it == _active);
        }
    }

    private void Reposition()
    {
        if (_active is null || _active.Child == IntPtr.Zero || !Native.IsWindow(_active.Child)) return;
        if (!_host.IsHandleCreated) return;
        Native.RECT r = WindowOps.HostScreenRect(_host.Handle);
        WindowOps.PlaceAndClip(_active.Child, r, _active.TopInset);
    }

    // 嵌进来的窗口变成子/属窗口后收不到“被激活”，粘贴、快捷键、输入法会失灵：给它焦点，顺手告诉它“你是激活的”
    private void FocusActive()
    {
        if (_active is null || _active.Child == IntPtr.Zero || !Native.IsWindow(_active.Child)) return;
        try { Native.SetFocus(_active.Child); } catch { }
    }

    private static IntPtr WaitForWindow(Process proc, uint pid, TimeSpan timeout)
    {
        var sw = Stopwatch.StartNew();
        while (sw.Elapsed < timeout)
        {
            try
            {
                proc.Refresh();
                if (proc.HasExited) return IntPtr.Zero;
                IntPtr h = WindowOps.FindTopWindow(pid);
                if (h != IntPtr.Zero) return h;
                if (proc.MainWindowHandle != IntPtr.Zero) return proc.MainWindowHandle;
            }
            catch { }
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
        catch { }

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
