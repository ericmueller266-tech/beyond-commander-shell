using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

// 切换主题时盖住整个显示区的那层“正在同步主题…”（照 theme-curtain.js：归属指挥舱、不抢焦点、不置顶的窗口，能盖住嵌进来的浏览器）
internal sealed class ThemeCurtain
{
    readonly MainForm owner;
    CurtainForm window; Task ready; bool active; long generation;

    sealed class CurtainForm : Form
    {
        public WebView2 Web;
        public CurtainForm(Color bg)
        {
            FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; BackColor = bg;
            Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = bg };
            Controls.Add(Web);
        }
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= (int)(W.WS_EX_NOACTIVATE | W.WS_EX_TOOLWINDOW); return cp; } }
        const int WM_MOUSEACTIVATE = 0x21, MA_NOACTIVATE = 3;
        protected override void WndProc(ref Message m) { if (m.Msg == WM_MOUSEACTIVATE) { m.Result = MA_NOACTIVATE; return; } base.WndProc(ref m); }
    }

    public ThemeCurtain(MainForm owner)
    {
        this.owner = owner;
        owner.Move += (_, _) => sync(); owner.Resize += (_, _) => sync(); owner.VisibleChanged += (_, _) => sync();
    }

    bool live => window != null && !window.IsDisposed;

    Rectangle contentBounds()
    {
        W.GetClientRect(owner.Handle, out var c); var p = new W.POINT(); W.ClientToScreen(owner.Handle, ref p);
        return new Rectangle(p.x, p.y, c.right, c.bottom);
    }

    void sync()
    {
        if (!live || !active) return;
        if (owner.IsDestroyed || !owner.Visible || owner.IsMinimized) { window.Hide(); return; }
        var b = contentBounds();
        // 放在同一个主人名下所有窗口的最上面（抬起来的浏览器也是归属指挥舱的弹出窗口）
        W.SetWindowPos(window.Handle, 0 /* HWND_TOP */, b.X, b.Y, b.Width, b.Height, W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER);
        if (!window.Visible) { W.ShowWindow(window.Handle, W.SW.SHOWNOACTIVATE); window.Visible = true; }
    }

    static async Task<T> bounded<T>(Task<T> t, int ms, string code) { var w = await Task.WhenAny(t, Task.Delay(ms)); if (w != t) throw new Exception(code); return await t; }
    static async Task bounded(Task t, int ms, string code) { var w = await Task.WhenAny(t, Task.Delay(ms)); if (w != t) throw new Exception(code); await t; }

    public async Task begin(string theme, ThemeOpts options)
    {
        long ticket = ++generation;
        void check() { options?.check(); if (ticket != generation) throw new Exception("theme-curtain-cancelled"); }
        check();
        var bg = theme == "dark" ? Color.FromArgb(2, 5, 13) : Color.FromArgb(232, 238, 247);
        if (!live)
        {
            window = new CurtainForm(bg) { Owner = owner };
            var b = contentBounds(); window.Bounds = b;
            var win = window;
            ready = Init();
            async Task Init()
            {
                _ = win.Handle; _ = win.Web.Handle;           // 藏着也先把窗口建好，WebView2 才能初始化
                await win.Web.EnsureCoreWebView2Async(owner.Env);
                win.Web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                win.Web.CoreWebView2.Settings.AreDevToolsEnabled = false;
                win.Web.CoreWebView2.Settings.AreHostObjectsAllowed = false;
                win.Web.CoreWebView2.Settings.IsWebMessageEnabled = false;
                win.Web.CoreWebView2.SetVirtualHostNameToFolderMapping("beyond.ui", Paths.UI_DIR, CoreWebView2HostResourceAccessKind.Deny);
                var loaded = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                win.Web.CoreWebView2.NavigationCompleted += (_, _) => loaded.TrySetResult();
                win.Web.CoreWebView2.NavigationStarting += (_, e) => { if (!TrustedUi.IsPage(e.Uri,"theme-transition.html")) e.Cancel = true; };
                win.Web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
                win.Web.CoreWebView2.Navigate("https://beyond.ui/theme-transition.html");
                await loaded.Task;
            }
        }
        try
        {
            await bounded(ready, 4000, "theme-curtain-timeout"); check();
            if (owner.IsDestroyed || !live) throw new Exception("theme-owner-closed");
            window.BackColor = bg; try { window.Web.DefaultBackgroundColor = bg; } catch { }
            await bounded(window.Web.CoreWebView2.ExecuteScriptAsync("document.documentElement.dataset.theme=" + (theme == "dark" ? "\"dark\"" : "\"light\"")), 1000, "theme-curtain-unresponsive");
        }
        catch
        {
            if (ticket == generation) { try { if (live) window.Dispose(); } catch { } window = null; ready = null; }
            throw;
        }
        check(); active = true; sync();
        // 让合成器先把遮罩画出来，再去停放浏览器
        await Task.Delay(40); check();
    }

    public async Task sample(W.POINT point, Func<Task> read, ThemeOpts options)
    {
        long ticket = generation;
        void check() { options?.check(); if (ticket != generation) throw new Exception("theme-curtain-cancelled"); }
        check();
        if (!live || !window.Visible) { await read(); return; }
        W.GetWindowRect(window.Handle, out var rc);
        int x = point.x - rc.left, y = point.y - rc.top;
        if (x < 0 || y < 0 || x >= rc.right - rc.left || y >= rc.bottom - rc.top) { await read(); return; }
        // 只露出读颜色要用的那一个像素
        nint full = W.CreateRectRgn(0, 0, rc.right - rc.left, rc.bottom - rc.top), cut = W.CreateRectRgn(x, y, x + 1, y + 1);
        W.CombineRgn(full, full, cut, 4); W.DeleteObject(cut);
        if (W.SetWindowRgn(window.Handle, full, true) == 0) W.DeleteObject(full);
        try { await Task.Delay(40); check(); await read(); check(); }
        finally { if (ticket == generation) clearRegion(); }
    }

    void clearRegion() { if (live) W.SetWindowRgn(window.Handle, 0, true); }

    public void end() { generation++; active = false; try { clearRegion(); } finally { if (live) window.Hide(); } }
    public void destroy() { generation++; active = false; try { if (live) window.Dispose(); } catch { } window = null; ready = null; }
}
