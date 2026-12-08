namespace BeyondShell;

// 照 workspace-tray.js：只有点了“收到托盘”才建托盘图标；藏指挥舱之前先把浏览器窗口都藏好。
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

    internal void RefreshAppearance()
    {
        var win = window();
        if (tray == null || win == null) return;
        tray.Icon = win.Icon ?? SystemIcons.Application;
        tray.Text = win.DisplayName;
    }

    public bool Hide()
    {
        var win = window();
        if (stopping() || win == null || win.IsDestroyed) return false;
        try
        {
            if (tray == null)
            {
                var menu = new ContextMenuStrip();
                menu.Items.Add("打开指挥舱", null, (_, _) => Restore());
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("退出指挥舱", null, (_, _) => { if (!stopping()) quit(); });
                tray = new NotifyIcon { Text = win.DisplayName, Icon = win.Icon ?? SystemIcons.Application, ContextMenuStrip = menu, Visible = true };
                tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Restore(); };
            }
            win.RefreshWindowIcon();
            RefreshAppearance();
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
            Dispose();
            layout();
            warn();
            return false;
        }
    }

    public bool Hidden() => hidden;
}
