using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace BeyondShell;

// 一块承载区里管多个嵌进来的浏览器：开新窗口、点一下切换、关闭；每个都藏掉自带顶栏、跟着缩放。
// 这就是指挥舱的核心形态（左边一列，右边当前这个铺满）。翻译/Signal/主题那些后面再叠。
internal sealed class BrowserHost
{
    public sealed class Item
    {
        public string Name = "";
        public string Url = "";
        public Process? Proc;
        public IntPtr Child = IntPtr.Zero;
        public int TopInset;
        public string State = "启动中";   // 启动中 / 已就绪 / 打不开
    }

    private readonly Panel _host;
    private readonly List<Item> _items = new();
    private Item? _active;
    private int _seq;

    public BrowserHost(Panel host)
    {
        _host = host;
        _host.Resize += (_, _) => LayoutActive();
    }

    public IReadOnlyList<Item> Items => _items;
    public Item? Active => _active;

    // 列表或状态变了，通知界面重建侧栏
    public event Action? Changed;

    private void Raise()
    {
        if (_host.IsHandleCreated)
            _host.BeginInvoke(() => Changed?.Invoke());
    }

    public void OpenNew(string url)
    {
        string? chrome = FindChrome();
        var item = new Item { Name = "窗口 " + (++_seq), Url = url };
        _items.Add(item);
        Select(item);
        Raise();

        if (chrome is null)
        {
            item.State = "打不开";
            item.Name += "（没找到 Chrome）";
            Raise();
            return;
        }

        // 全新的纯英文临时资料目录 → 强制一个独立新进程，窗口好认，也不碰现有登录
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
        Task.Run(() =>
        {
            IntPtr hwnd = WaitForMainWindow(proc, TimeSpan.FromSeconds(20));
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

        // 去掉标题栏/边框/弹出样式，改成子窗口，挂到承载区
        uint style = unchecked((uint)Native.GetWindowLong(hwnd, Native.GWL_STYLE));
        style &= ~(Native.WS_CAPTION | Native.WS_THICKFRAME | Native.WS_BORDER | Native.WS_DLGFRAME | Native.WS_POPUP);
        style |= Native.WS_CHILD;
        Native.SetWindowLong(hwnd, Native.GWL_STYLE, unchecked((int)style));
        Native.SetParent(hwnd, _host.Handle);

        item.State = "已就绪";
        LayoutItem(item);
        ApplyVisibility();
        Changed?.Invoke();

        // 网页内容区可能要一会儿才建好；量到自带顶栏高度就把窗口上移把顶栏藏到可视区外
        Task.Run(async () =>
        {
            for (int i = 0; i < 20; i++)
            {
                int inset = MeasureTopInset(hwnd);
                if (inset > 0)
                {
                    if (_host.IsHandleCreated)
                        _host.BeginInvoke(() => { item.TopInset = inset; LayoutItem(item); });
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
        LayoutActive();
        Raise();
    }

    public void Close(Item item)
    {
        try { if (item.Proc is not null && !item.Proc.HasExited) item.Proc.Kill(entireProcessTree: true); }
        catch { /* 关就关了 */ }
        _items.Remove(item);
        if (_active == item) _active = _items.Count > 0 ? _items[_items.Count - 1] : null;
        ApplyVisibility();
        LayoutActive();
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

    // 只显示当前这个，其它藏起来
    private void ApplyVisibility()
    {
        foreach (Item it in _items)
        {
            if (it.Child == IntPtr.Zero || !Native.IsWindow(it.Child)) continue;
            Native.ShowWindow(it.Child, it == _active ? Native.SW_SHOW : Native.SW_HIDE);
        }
    }

    private void LayoutActive()
    {
        if (_active is not null) LayoutItem(_active);
    }

    private void LayoutItem(Item item)
    {
        if (item.Child == IntPtr.Zero || !Native.IsWindow(item.Child)) return;
        if (item != _active) return;
        Size s = _host.ClientSize;
        // 上移 TopInset：自带顶栏推到可视区上方被父窗口裁掉，只露网页
        Native.MoveWindow(item.Child, 0, -item.TopInset, s.Width, s.Height + item.TopInset, true);
    }

    // ---- 量浏览器自带顶栏高度 ----
    private static int MeasureTopInset(IntPtr chrome)
    {
        if (!Native.GetWindowRect(chrome, out Native.RECT cr)) return 0;
        IntPtr content = FindContent(chrome);
        if (content == IntPtr.Zero || !Native.GetWindowRect(content, out Native.RECT rr)) return 0;
        int inset = rr.Top - cr.Top;
        return inset > 0 && inset < 400 ? inset : 0;
    }

    private static IntPtr FindContent(IntPtr chrome)
    {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        Native.EnumChildWindows(chrome, (h, _) =>
        {
            var sb = new StringBuilder(64);
            Native.GetClassName(h, sb, sb.Capacity);
            if (sb.ToString() == "Chrome_RenderWidgetHostHWND" && Native.GetWindowRect(h, out Native.RECT r))
            {
                long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
                if (area > bestArea) { bestArea = area; best = h; }
            }
            return true;
        }, IntPtr.Zero);
        return best;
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
