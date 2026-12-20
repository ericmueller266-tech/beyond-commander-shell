namespace BeyondShell;

// 托盘图标：指挥舱一启动就常驻在右下角托盘里（用户反馈：以前只有点了“收到托盘”才有，找不到）。
// 收到托盘时先把浏览器窗口都藏好再藏指挥舱。
internal sealed class WorkspaceTray
{
    readonly Func<MainForm> window; readonly Func<bool> stopping;
    readonly Action hideMembers, layout, quit, warn;
    NotifyIcon tray; bool hidden;

    public WorkspaceTray(Func<MainForm> window, Func<bool> stopping, Action hideMembers, Action layout, Action quit, Action warn)
    { this.window = window; this.stopping = stopping; this.hideMembers = hideMembers; this.layout = layout; this.quit = quit; this.warn = warn; }

    public bool Restore()
    {
        var win = window();
        if (stopping() || win == null || win.IsDestroyed) return false;
        hidden = false;
        if (win.IsMinimized) win.RestoreWin();
        if (!win.Visible) win.Show();
        win.Activate();
        layout();
        return true;
    }

    public void Dispose()
    {
        var t = tray; tray = null;
        if (t != null) { try { t.Visible = false; t.ContextMenuStrip?.Dispose(); t.Dispose(); } catch { } }
    }

    static string TrayName(string name) => name.Length <= 63 ? name : name[..(char.IsHighSurrogate(name[62]) ? 62 : 63)];

    internal void RefreshAppearance()
    {
        var win = window();
        if (tray == null || win == null) return;
        tray.Icon = win.Icon ?? SystemIcons.Application;
        tray.Text = TrayName(win.DisplayName);
    }

    // 建好托盘图标（已经有了就只刷新图标和名字）。启动时调一次，之后一直在
    public bool Show()
    {
        var win = window();
        if (stopping() || win == null || win.IsDestroyed) return false;
        try
        {
            if (tray == null)
            {
                var menu = new ContextMenuStrip();
                menu.Items.Add("打开指挥舱", null, (_, _) => Restore());
                var toTray = menu.Items.Add("收到托盘", null, (_, _) => Hide());
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("退出指挥舱", null, (_, _) => { if (!stopping()) quit(); });
                menu.Opening += (_, _) => toTray.Visible = !hidden;
                tray = new NotifyIcon { Text = TrayName(win.DisplayName), Icon = win.Icon ?? SystemIcons.Application, ContextMenuStrip = menu, Visible = true };
                tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Restore(); };
            }
            win.RefreshWindowIcon();
            RefreshAppearance();
            return true;
        }
        catch { Dispose(); return false; }
    }

    public bool Hide()
    {
        var win = window();
        if (stopping() || win == null || win.IsDestroyed) return false;
        try
        {
            if (!Show()) throw new Exception("tray-unavailable");
            if (hidden) return true;
            hidden = true;
            hideMembers();
            win.Hide();
            if (win.Visible) throw new Exception("workspace-still-visible");
            return true;
        }
        catch
        {
            hidden = false;
            if (!win.Visible) win.Show();
            layout();
            warn();
            return false;
        }
    }

    public bool Hidden() => hidden;
}
