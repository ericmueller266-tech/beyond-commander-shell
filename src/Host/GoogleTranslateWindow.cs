using System.Drawing.Drawing2D;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

// 官网不使用工作台的 WebView、用户目录、消息桥或文件映射。关闭时释放整张页面。
internal sealed class GoogleTranslateWindow : Form
{
    internal const string StartUrl = "https://translate.google.com/?hl=zh-CN&sl=auto&tl=en&op=translate";
    // 仅在识别到文字翻译区时精简官网。语言选择、输入、复制和滚动仍由官网处理。
    internal const string CompactCss = """
        body:has([role=main] textarea) :is(
            header[role=banner], #gb,
            c-wiz > div > div:empty:has(+ div > c-wiz [role=main]),
            div:has(> nav):has(+ div > [role=main]),
            div:has(> [role=main]) + nav,
            [role=main] > div > div:has(textarea) + div:last-child
        ) { display: none !important; }
        """;

    sealed class StatusButton : Button
    {
        public StatusButton() { UseCompatibleTextRendering = true; }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.TextRenderingHint = BrandText.Hint;
            base.OnPaint(e);
        }
    }
    readonly StatusButton status = new() { Dock = DockStyle.Fill, Text = "正在打开谷歌翻译…", FlatStyle = FlatStyle.Flat, Enabled = false };
    readonly Button close = new() { FlatStyle = FlatStyle.Flat, AccessibleName = "关闭谷歌翻译", TabStop = true, BackColor = Color.Transparent };
    readonly Button minimize = new() { FlatStyle = FlatStyle.Flat, AccessibleName = "最小化谷歌翻译", TabStop = true, BackColor = Color.Transparent };
    readonly Form workspace;
    WebView2 view;

    internal GoogleTranslateWindow(Form owner)
    {
        Text = "谷歌翻译";
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        DoubleBuffered = ResizeRedraw = true;
        StartPosition = FormStartPosition.Manual;
        // 独立任务栏窗口不随工作台最小化。只共享主题、应用锁和退出生命周期。
        ShowInTaskbar = MinimizeBox = true;
        MaximizeBox = false;
        workspace = owner;
        var work = Screen.FromControl(owner).WorkingArea;
        int ScalePx(int n) => (int)Math.Round(n * owner.DeviceDpi / 96.0);
        ClientSize = new Size(ScalePx(414), Math.Min(ScalePx(391),work.Height));
        Padding = new Padding(ScalePx(1),ScalePx(40),ScalePx(1),ScalePx(1));
        var bounds = owner.RectangleToScreen(owner.ClientRectangle);
        Location = new Point(
            Math.Clamp(bounds.Right - Width - ScalePx(86), work.Left, Math.Max(work.Left, work.Right - Width)),
            Math.Clamp(bounds.Top + ScalePx(94), work.Top, Math.Max(work.Top, work.Bottom - Height)));
        status.FlatAppearance.BorderSize = close.FlatAppearance.BorderSize = minimize.FlatAppearance.BorderSize = 0;
        minimize.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        minimize.Bounds = new Rectangle(Width - ScalePx(68), ScalePx(6), ScalePx(28), ScalePx(28));
        minimize.Click += (_, _) => WindowState = FormWindowState.Minimized;
        minimize.Paint += (_, e) => {
            float c = minimize.Width / 2f;
            using var pen = new Pen(minimize.ForeColor, c / 9f);
            e.Graphics.DrawLine(pen, c * .6f, c, c * 1.4f, c);
        };
        close.Anchor = AnchorStyles.Top | AnchorStyles.Right;
        close.Bounds = new Rectangle(Width - ScalePx(36), ScalePx(6), ScalePx(28), ScalePx(28));
        close.Click += (_, _) => Close();
        close.Paint += (_, e) => {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var c = close.Width / 2f;
            float d = c / 3.2f;
            using var pen = new Pen(close.ForeColor, c / 9f) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            e.Graphics.DrawLine(pen,c-d,c-d,c+d,c+d);
            e.Graphics.DrawLine(pen,c+d,c-d,c-d,c+d);
        };
        status.Click += (_, _) => LoadPage();
        Controls.Add(close);
        Controls.Add(minimize);
        Controls.Add(status);
        ApplyTheme(null, EventArgs.Empty);
        owner.BackColorChanged += ApplyTheme;
        owner.FormClosed += CloseWithWorkspace;
        owner.Disposed += CloseWithWorkspace;
    }

    void ApplyTheme(object sender, EventArgs e)
    {
        var p = BrandTheme.P;
        BackColor = p.Top;
        close.ForeColor = minimize.ForeColor = status.ForeColor = p.Text;
        close.FlatAppearance.MouseOverBackColor = minimize.FlatAppearance.MouseOverBackColor = p.SecondaryBg;
        close.FlatAppearance.MouseDownBackColor = minimize.FlatAppearance.MouseDownBackColor = p.Edge;
        Invalidate(true);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        var p = BrandTheme.P;
        float k = Padding.Top / 40f;
        BrandTheme.PaintBackground(g, new Rectangle(0,0,Width,Padding.Top));
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using var icon = new Pen(BrandTheme.Dark ? p.Ring : p.Accent, 1.6f*k) { StartCap = LineCap.Round, EndCap = LineCap.Round };
        g.DrawArc(icon, 16*k, 12.5f*k, 15*k, 15*k, 0, 315);
        g.DrawLine(icon, 31*k, 20*k, 24*k, 20*k);
        using var font = BrandTheme.UiFont(10,FontStyle.Bold);
        BrandText.Line(g, Text, font, new Rectangle((int)(39*k),0,Width/3,Padding.Top), p.Title, StringAlignment.Near);
        using var grip = new SolidBrush(p.Dim);
        for (int x = -2; x <= 2; x++)
            for (int y = 16; y <= 22; y += 6)
                g.FillEllipse(grip, Width/2f + (6*x-1)*k, y*k, 2*k, 2*k);
        using var border = new Pen(p.Edge,k);
        using var outline = BrandTheme.Round(new RectangleF(.5f,.5f,Width-1,Height-1),14*k);
        g.DrawPath(border,outline);
        g.DrawLine(border,0,Padding.Top-1,Width,Padding.Top-1);
    }

    protected override void WndProc(ref Message m)
    {
        // 交给系统移动顶层窗口，允许拖出工作台。屏幕坐标可能为负。
        if (m.Msg == 0x0084 && close != null) // WM_NCHITTEST
        {
            var p = PointToClient(new Point(unchecked((short)(long)m.LParam), unchecked((short)((long)m.LParam >> 16))));
            if (p.Y >= 0 && p.Y < Padding.Top && !close.Bounds.Contains(p) && !minimize.Bounds.Contains(p))
            {
                m.Result = W.HTCAPTION;
                return;
            }
        }
        base.WndProc(ref m);
    }

    void CloseWithWorkspace(object sender, EventArgs e)
    {
        if (!IsDisposed && !Disposing) Close();
    }

    internal void Suspend(bool value)
    {
        if (!IsDisposed && !Disposing && !workspace.IsDisposed) Visible = !value;
    }

    // 恢复工作台或解锁时不能把正在打字的焦点切到翻译页。
    protected override bool ShowWithoutActivation => true;

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        BrandTheme.RoundWindow(this,(int)Math.Round(14 * DeviceDpi / 96f));
        LoadPage();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && workspace != null)
        {
            workspace.FormClosed -= CloseWithWorkspace;
            workspace.Disposed -= CloseWithWorkspace;
            workspace.BackColorChanged -= ApplyTheme;
        }
        base.Dispose(disposing);
    }

    internal static bool Allowed(string address, bool consent) =>
        Uri.TryCreate(address, UriKind.Absolute, out var url) && url.Scheme == Uri.UriSchemeHttps &&
        url.IsDefaultPort && url.UserInfo.Length == 0 &&
        (url.Host == "translate.google.com" || (consent && url.Host == "consent.google.com"));

    void Failed(WebView2 current)
    {
        if (current != view || IsDisposed || Disposing) return;
        status.Text = "暂时无法加载谷歌翻译，点击重试";
        status.Enabled = true;
        status.BringToFront();
    }

    async void LoadPage()
    {
        if (IsDisposed || Disposing) return;
        status.Enabled = false;
        status.Text = "正在打开谷歌翻译…";
        var current = new WebView2 { Dock = DockStyle.Fill };
        var previous = view;
        view = current;
        previous?.Dispose();
        try
        {
            current.CreationProperties = new CoreWebView2CreationProperties {
                UserDataFolder = Paths.WebViewData + "-GoogleTranslate", IsInPrivateModeEnabled = true
            };
            Controls.Add(current);
            await current.EnsureCoreWebView2Async().WaitAsync(TimeSpan.FromSeconds(30));
            if (current != view || current.IsDisposed) return;
            var core = current.CoreWebView2;
            var settings = core.Settings;
            settings.AreHostObjectsAllowed = settings.IsWebMessageEnabled = false;
            settings.IsGeneralAutofillEnabled = settings.IsPasswordAutosaveEnabled = false;
            settings.AreDevToolsEnabled = settings.IsStatusBarEnabled = false;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.DownloadStarting += (_, e) => e.Cancel = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            ulong navigation = 0;
            bool rendered = false;
            core.NavigationStarting += (_, e) => {
                e.Cancel = !Allowed(e.Uri, true);
                if (!e.Cancel) navigation = e.NavigationId;
            };
            core.ProcessFailed += (_, e) => {
                if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Failed(current);
            };
            core.NavigationCompleted += async (_, e) => {
                if (current != view || current.IsDisposed || e.NavigationId != navigation) return;
                if (!e.IsSuccess)
                {
                    // 已有页面可以继续使用。首次跳转被取消时没有旧页面可退回，必须提供重试。
                    if (!rendered || e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) Failed(current);
                    return;
                }
                if (Allowed(core.Source, false))
                {
                    try
                    {
                        await core.ExecuteScriptAsync("if(location.origin==='https://translate.google.com'){const s=document.createElement('style');s.textContent=`" + CompactCss + "`;document.head.append(s)}");
                    }
                    catch (Exception) { /* 官网改版或禁用样式时保留原页面。 */ }
                }
                if (current != view || current.IsDisposed || e.NavigationId != navigation || status.Enabled) return;
                rendered = true;
                current.BringToFront();
            };
            core.Navigate(StartUrl);
        }
        catch (Exception) { Failed(current); }
    }
}
