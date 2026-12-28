using System.Drawing;

namespace BeyondShell;

// 授权关卡：启动时（确认只开一个之后、正式初始化之前）查一下 license.key。
// 有有效授权就直接过；没有就弹一个独立的小窗口让你激活。独立窗口，和主界面、锁屏那套完全分开，拦不住也拖不垮正在跑的东西。
internal static class LicenseGate
{
    internal static string KeyPath => Path.Combine(Paths.ROOT, "license.key");

    // true = 已授权（或没启用授权）可以继续；false = 用户没激活就关掉了窗口，应当退出
    public static bool Ensure()
    {
#if !BEYOND_NATIVE_GUARD
        if (!License.Active) return true;
#endif
        string existing = null;
        try { if (File.Exists(KeyPath)) existing = File.ReadAllText(KeyPath); } catch { }
        string why = "";
        if (!string.IsNullOrWhiteSpace(existing) && GuardClient.Verify(existing, out why)) return true;
        // 授权文件坏了（断电留下的空文件等）：试上一次保存前的那份，有效就写回，不用客户重新输激活码
        try
        {
            string bak = File.Exists(KeyPath + ".bak") ? File.ReadAllText(KeyPath + ".bak") : null;
            if (!string.IsNullOrWhiteSpace(bak) && GuardClient.Verify(bak, out _))
            {
                Log.Write("license key restored from bak");
                if (!Save(bak.Trim())) throw new IOException("授权备份未能恢复");
                return true;
            }
        }
        catch { }

        // 激活窗口放到单独的 STA 线程上跑。直接在主线程上 ShowDialog 会动到主线程的 COM 单元状态，
        // 之后 WebView2 初始化就报 RPC_E_CHANGED_MODE(0x80010106)、整个卡死——第一次装、激活后那一次必崩。
        // 放到自己的线程上弹，主线程的 COM 状态不受影响，WebView2 照常初始化。
        bool ok = false;
        var th = new Thread(() =>
        {
            try { using var form = new ActivationForm(why); ok = form.ShowDialog() == DialogResult.OK; }
            catch (Exception e) { Log.Write("activation form", e.Message); }
        }) { IsBackground = false, Name = "activation" };
        th.SetApartmentState(ApartmentState.STA);
        th.Start();
        th.Join();
        return ok;
    }

    public static bool Save(string code)
    {
        try
        {
            DurableFile.WriteText(KeyPath, code.Trim(), keepBak: true);   // 真正落盘后再替换，上一份留成 .bak
            return true;
        }
        catch (Exception e) { Log.Write("license save", e.Message); return false; }
    }
}

internal sealed class ActivationForm : Form
{
    // 和现在的指挥舱界面同一套：平的浅色（或深色）底、白色圆角卡片、细灰边、深色主按钮。跟着 Windows 的深浅色。
    static readonly bool D = BrandTheme.Dark;
    static Color C(int rgb) => Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
    internal static readonly Color Bg = D ? C(0x0f141f) : C(0xf4f6fb), Card = D ? C(0x182031) : C(0xffffff), Edge = D ? C(0x2a3448) : C(0xdfe5ee),
        Ink = D ? C(0xe8eefa) : C(0x0f172a), Sub = D ? C(0x9aa8c0) : C(0x5b6780), Faint = D ? C(0x6f7d96) : C(0x8a94a6),
        Mono = D ? C(0x7cc4ff) : C(0x0a4fd6), Bad = C(0xe11d48), Ok = C(0x059669), Badge = D ? C(0x243049) : C(0xeef2f8);

    readonly TextBox codeBox;
    readonly Label errLabel;
    readonly FlatBtn copyBtn;

    public ActivationForm(string priorReason) : this(priorReason, License.MachineId()) { }

    internal ActivationForm(string priorReason, string mid)
    {
        // 整棵控件树用 96 DPI 设计尺寸，一次性随窗口缩放，避免只放大文字和行高。
        SuspendLayout();
        Text = "激活 · 出海指挥舱";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false; MinimizeBox = false;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.ResizeRedraw, true);
        BackColor = Bg; ForeColor = Ink;
        Font = BrandTheme.UiFont(9.5f);
        ClientSize = new Size(480, 470);
        try { string ico = Path.Combine(Paths.UI_DIR, "icon.ico"); if (File.Exists(ico)) Icon = new Icon(ico); } catch { }

        var root = new TableLayoutPanel { Dock = DockStyle.Fill, AutoScroll = true, Padding = new Padding(24, 22, 24, 20), ColumnCount = 1, BackColor = Bg, AutoSize = false };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        Controls.Add(root);
        const int W = 432;

        Label L(string text, float size, Color color, FontStyle style = FontStyle.Regular, int bottom = 0) =>
            new BrandLabel { Text = text, AutoSize = true, MaximumSize = new Size(W, 0), Margin = new Padding(0, 0, 0, bottom), BackColor = Color.Transparent, ForeColor = color, Font = BrandTheme.UiFont(size, style) };

        // 顶部：标志 + 标题 + 一句说明
        var head = new TableLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 2, RowCount = 2, Margin = new Padding(0, 0, 0, 16), BackColor = Color.Transparent };
        var logo = new PictureBox { Size = new Size(40, 40), SizeMode = PictureBoxSizeMode.Zoom, Margin = new Padding(0, 2, 12, 0), BackColor = Color.Transparent };
        try { string png = Path.Combine(Paths.UI_DIR, D ? "brand-dark.png" : "brand-light.png"); if (File.Exists(png)) { using var fs = File.OpenRead(png); logo.Image = Image.FromStream(fs); } } catch { }
        head.Controls.Add(logo, 0, 0); head.SetRowSpan(logo, 2);
        head.Controls.Add(L("激活出海指挥舱", 14f, Ink, FontStyle.Bold), 1, 0);
        head.Controls.Add(L("这台电脑还没有授权。按下面两步操作，一分钟就好。", 9f, Sub), 1, 1);
        root.Controls.Add(head);

        if (!string.IsNullOrWhiteSpace(priorReason))
        {
            var why = L("原来的授权已失效：" + priorReason, 9f, Bad, FontStyle.Regular, 12);
            root.Controls.Add(why);
        }

        // 第 1 步：机器码
        var step1 = new CardPanel { Width = W, Height = 104, Margin = new Padding(0, 0, 0, 12) };
        step1.Controls.Add(Step("1", "把这台电脑的机器码发给卖家", 14));
        var midLabel = new BrandLabel { Text = mid, AutoSize = false, Location = new Point(16, 48), Size = new Size(W - 150, 36), TextAlign = ContentAlignment.MiddleLeft, Font = new Font("Consolas", 14f, FontStyle.Bold), ForeColor = Mono, BackColor = Card, AutoEllipsis = true };
        step1.Controls.Add(midLabel);
        copyBtn = new FlatBtn("复制机器码", false) { Location = new Point(W - 126, 50), Size = new Size(110, 32) };
        copyBtn.Click += (_, _) => { try { Clipboard.SetText(mid); Flash(); } catch { } };
        step1.Controls.Add(copyBtn);
        root.Controls.Add(step1);

        // 第 2 步：授权码
        var step2 = new CardPanel { Width = W, Height = 168, Margin = new Padding(0, 0, 0, 10) };
        step2.Controls.Add(Step("2", "把卖家给你的授权码粘贴到这里", 14));
        var field = new CardPanel { Location = new Point(16, 46), Size = new Size(W - 32, 104), Fill = Bg, Radius = 8, Padding = new Padding(10, 8, 6, 8) };
        codeBox = new BrandTextBox
        {
            Multiline = true, Dock = DockStyle.Fill, Font = new Font("Consolas", 9.5f), BorderStyle = BorderStyle.None,
            BackColor = Bg, ForeColor = Ink, ScrollBars = ScrollBars.Vertical,
        };
        codeBox.TextChanged += (_, _) => { if (errLabel != null) errLabel.Text = ""; };
        field.Controls.Add(codeBox);
        step2.Controls.Add(field);
        root.Controls.Add(step2);

        errLabel = new BrandLabel { Text = "", AutoSize = true, MaximumSize = new Size(W, 0), BackColor = Color.Transparent, ForeColor = Bad, Margin = new Padding(2, 0, 0, 10), Font = BrandTheme.UiFont(9f) };
        root.Controls.Add(errLabel);

        // 和指挥舱的弹窗一样：次按钮在左、主按钮在右，靠右
        var activate = new FlatBtn("激活", true) { Size = new Size(96, 34), Margin = new Padding(8, 0, 0, 0) };
        activate.Click += (_, _) => TryActivate();
        var quit = new FlatBtn("退出", false) { Size = new Size(84, 34), Margin = new Padding(0) };
        quit.Click += (_, _) => { DialogResult = DialogResult.Cancel; Close(); };
        var btnRow = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Anchor = AnchorStyles.Right, Margin = new Padding(0), BackColor = Color.Transparent };
        btnRow.Controls.Add(quit); btnRow.Controls.Add(activate);
        root.Controls.Add(btnRow);
        AcceptButton = null;   // 授权码框是多行的，回车换行，不直接提交
        void FitCards()
        {
            int gap = Math.Max(6, DeviceDpi / 12);
            var area=Screen.FromControl(this).WorkingArea;
            int maxW=Math.Max(260,area.Width-(Width-ClientSize.Width)-gap*2);
            int maxH=Math.Max(200,area.Height-(Height-ClientSize.Height)-gap*2);
            ClientSize=new Size(Math.Min(ClientSize.Width,maxW),Math.Min(ClientSize.Height,maxH));
            int usable=Math.Max(210,root.ClientSize.Width-root.Padding.Horizontal-SystemInformation.VerticalScrollBarWidth);
            step1.Width=step2.Width=usable;
            errLabel.MaximumSize=new Size(usable,0);
            field.Width=Math.Max(150,usable-field.Left*2);
            copyBtn.Left=Math.Max(gap,usable-copyBtn.Width-field.Left);
            midLabel.Width=Math.Max(1,copyBtn.Left-gap-midLabel.Left);
            int top = step1.Controls[0].Bottom + gap;
            midLabel.Top = copyBtn.Top = top;
            if(midLabel.GetPreferredSize(Size.Empty).Width>midLabel.Width){
                midLabel.Width=usable-midLabel.Left*2;
                midLabel.Height=Math.Max(midLabel.Height,midLabel.GetPreferredSize(new Size(midLabel.Width,0)).Height);
                copyBtn.Top=midLabel.Bottom+gap;
            }
            step1.Height = Math.Max(midLabel.Bottom, copyBtn.Bottom) + 2 * gap;
            field.Top = step2.Controls[0].Bottom + gap;
            step2.Height = field.Bottom + 2 * gap;
            root.PerformLayout();
            if(!area.Contains(Bounds))Location=new Point(Math.Clamp(Left,area.Left,Math.Max(area.Left,area.Right-Width)),Math.Clamp(Top,area.Top,Math.Max(area.Top,area.Bottom-Height)));
        }
        DpiChanged += (_, _) => BeginInvoke((Action)FitCards);
        Shown += (_, _) => { FitCards(); codeBox.Focus(); };
        ResumeLayout(true);
    }

    // 卡片左上角：圆形步骤编号 + 标题
    Control Step(string n, string title, int top)
    {
        var row = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, FlowDirection = FlowDirection.LeftToRight, Location = new Point(14, top), BackColor = Card, Margin = new Padding(0), WrapContents = false };
        row.Controls.Add(new StepBadge(n) { Margin = new Padding(0, 1, 8, 0) });
        row.Controls.Add(new BrandLabel { Text = title, AutoSize = true, Margin = new Padding(0, 2, 0, 0), BackColor = Card, ForeColor = Ink, Font = BrandTheme.UiFont(10f, FontStyle.Bold) });
        return row;
    }

    System.Windows.Forms.Timer flashTimer;
    protected override void Dispose(bool disposing)
    {
        if (disposing) flashTimer?.Dispose();
        base.Dispose(disposing);
    }

    void Flash()
    {
        copyBtn.Text = "已复制 ✓"; copyBtn.Invalidate();
        flashTimer?.Dispose();
        var t = flashTimer = new System.Windows.Forms.Timer { Interval = 1400 };
        t.Tick += (_, _) => { t.Dispose(); flashTimer = null; copyBtn.Text = "复制机器码"; copyBtn.Invalidate(); };
        t.Start();
    }

    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); BrandTheme.DarkTitleBar(this); }

    // 屏幕缩放调大（150%、200%）时字跟着变大，内容可能比窗口高、最下面的按钮被挡住：把窗口加高到放得下（不超过屏幕）
    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        try
        {
            var root = Controls.OfType<TableLayoutPanel>().FirstOrDefault();
            if (root == null) return;
            int need = root.GetPreferredSize(new Size(ClientSize.Width, 0)).Height;
            if (need <= ClientSize.Height) return;
            int maxClient = Screen.FromControl(this).WorkingArea.Height - (Height - ClientSize.Height);
            ClientSize = new Size(ClientSize.Width, Math.Min(need, maxClient));
            CenterToScreen();
        }
        catch (Exception ex) { Log.Write("activation layout", ex.Message); }
    }

    void TryActivate()
    {
        string code = codeBox.Text?.Trim() ?? "";
        if (code == "") { errLabel.Text = "请先粘贴授权码。"; codeBox.Focus(); return; }
        if (!GuardClient.Verify(code, out string why)) { errLabel.Text = string.IsNullOrEmpty(why) ? "授权码无效，请确认复制完整。" : why; return; }
        if (!LicenseGate.Save(code)) { errLabel.Text = "授权保存失败，请用管理员身份运行，或检查程序目录是否可写。"; return; }
        DialogResult = DialogResult.OK;
        Close();
    }

    // 圆角卡片（白底细灰边）
    internal sealed class CardPanel : Panel
    {
        public Color Fill = Card; public int Radius = 12;
        public CardPanel() { SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true); BackColor = Bg; }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            float sc = DeviceDpi / 96f;
            using var path = BrandTheme.Round(new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f), Radius * sc);
            using (var b = new SolidBrush(Fill)) g.FillPath(b, path);
            using (var pen = new Pen(Edge, 1f)) g.DrawPath(pen, path);
        }
        protected override void OnParentBackColorChanged(EventArgs e) { base.OnParentBackColorChanged(e); Invalidate(); }
    }

    // 步骤编号小圆
    sealed class StepBadge : Control
    {
        public StepBadge(string n) { Text = n; Size = new Size(22, 22); SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor, true); BackColor = Card; Font = BrandTheme.UiFont(8.5f, FontStyle.Bold); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using (var b = new SolidBrush(Badge)) g.FillEllipse(b, 0, 0, Width - 1, Height - 1);
            BrandText.Line(g, Text, Font, ClientRectangle, Ink);
        }
    }

    // 平的按钮：主按钮深色实底，次按钮白底细灰边（和指挥舱弹窗的「保存 / 取消」一样）
    internal sealed class FlatBtn : Button
    {
        readonly bool primary; bool hover, press;
        public FlatBtn(string text, bool primary)
        {
            this.primary = primary; Text = text; Cursor = Cursors.Hand; TabStop = true;
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            FlatStyle = FlatStyle.Flat; FlatAppearance.BorderSize = 0; Font = BrandTheme.UiFont(9.5f, primary ? FontStyle.Bold : FontStyle.Regular);
        }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = press = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { press = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { press = false; Invalidate(); base.OnMouseUp(e); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            // 按钮行透明，直接清成透明色会在圆角留下黑边。
            g.Clear(Parent is CardPanel card ? card.Fill : Bg);
            float sc = DeviceDpi / 96f;
            Color fill = primary ? (D ? C(0xe8eefa) : C(0x111827)) : Card, text = primary ? (D ? C(0x0f141f) : Color.White) : Ink;
            if (hover) fill = primary ? (D ? C(0xffffff) : C(0x1f2937)) : (D ? C(0x202a3e) : C(0xf3f6fb));
            if (press) fill = primary ? (D ? C(0xcfd8ea) : C(0x000000)) : (D ? C(0x27324a) : C(0xe9eef6));
            using var path = BrandTheme.Round(new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f), 8 * sc);
            using (var b = new SolidBrush(fill)) g.FillPath(b, path);
            if (!primary) using (var pen = new Pen(Edge, 1f)) g.DrawPath(pen, path);
            if (Focused && ShowFocusCues) using (var pen = new Pen(Mono, 1.5f)) g.DrawPath(pen, path);
            BrandText.Line(g, Text, Font, ClientRectangle, Enabled ? text : Faint);
        }
    }
}
