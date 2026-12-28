using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace BeyondShell;

// 指挥舱自己的颜色（和界面里 glass.css 的两套一样）：深色「深空」、浅色「实验室白」。
// 系统弹窗（BrandDialog）、激活窗口都用这一份，看起来和指挥舱里的弹窗是同一套。
internal static class BrandTheme
{
    public static string Mode = "";                 // "dark" / "light"；空 = 跟着 Windows 的深浅色
    public static Func<string> ModeSource;          // 指挥舱运行时：跟着指挥舱自己的主题（设置里的浅色 / 深色）
    public static Icon AppIcon;                     // 窗口图标（指挥舱启动时设好）
    public static Action<string> Logger;            // 出错时记日志（指挥舱启动时设好）
    public static bool Dark
    {
        get
        {
            string m = Mode;
            try { if (string.IsNullOrEmpty(m) && ModeSource != null) m = ModeSource() ?? ""; } catch { }
            return m == "dark" || (m != "light" && SystemDark());
        }
    }
    static bool SystemDark()
    {
        try
        {
            using var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            return k?.GetValue("AppsUseLightTheme") is int v && v == 0;
        }
        catch { return false; }
    }

    internal sealed class Palette
    {
        public Color Top, Bottom, Glow, Edge, Title, Text, Dim, Field, FieldEdge, FieldText, Accent, Accent2, Hot, Hot2, Warn, Warn2, SecondaryBg, SecondaryEdge, SecondaryText, Ring;
    }
    static Color C(int rgb, int a = 255) => Color.FromArgb(a, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
    static readonly Palette DarkP = new()
    {
        Top = C(0x0c1430), Bottom = C(0x140d33), Glow = C(0x00b4e6, 38), Edge = C(0x78d2ff, 52),
        Title = C(0xeaf6ff), Text = C(0xb9cbe6), Dim = C(0x7d93b8),
        Field = C(0x080f22), FieldEdge = C(0x78d2ff, 46), FieldText = C(0xdbe8ff),
        Accent = C(0x0068ff), Accent2 = C(0x00b4e6), Hot = C(0xf0145a), Hot2 = C(0xc41eff), Warn = C(0xf59e0b), Warn2 = C(0xf97316),
        SecondaryBg = C(0x78d2ff, 22), SecondaryEdge = C(0x78d2ff, 70), SecondaryText = C(0xdbe8ff), Ring = C(0x63f0ff),
    };
    static readonly Palette LightP = new()
    {
        Top = C(0xf8fbff), Bottom = C(0xe8eef9), Glow = C(0x4cc2ff, 46), Edge = C(0x14468c, 40),
        Title = C(0x0a1630), Text = C(0x3d5378), Dim = C(0x7d8daa),
        Field = C(0xffffff), FieldEdge = C(0xcfd9ea), FieldText = C(0x0a1630),
        Accent = C(0x0a64ff), Accent2 = C(0x00b4e6), Hot = C(0xf0145a), Hot2 = C(0xc41eff), Warn = C(0xf59e0b), Warn2 = C(0xf97316),
        SecondaryBg = C(0xffffff), SecondaryEdge = C(0xcfd9ea), SecondaryText = C(0x0a1630), Ring = C(0x0a64ff),
    };
    public static Palette P => Dark ? DarkP : LightP;

    public static Font UiFont(float pt, FontStyle style = FontStyle.Regular)
    {
        foreach (var name in new[] { "Microsoft YaHei UI", "Segoe UI" })
        {
            try { var f = new Font(name, pt, style); if (string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)) return f; f.Dispose(); } catch { }
        }
        return new Font(FontFamily.GenericSansSerif, pt, style);
    }

    public static GraphicsPath Round(RectangleF r, float radius)
    {
        var p = new GraphicsPath();
        float d = Math.Max(1f, Math.Min(radius * 2, Math.Min(r.Width, r.Height)));
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    // 窗口底色：斜向渐变 + 右上角一团淡淡的光（和指挥舱的极光背景呼应）
    public static void PaintBackground(Graphics g, Rectangle r)
    {
        if (r.Width <= 0 || r.Height <= 0) return;
        var p = P;
        using (var bg = new LinearGradientBrush(r, p.Top, p.Bottom, 60f)) g.FillRectangle(bg, r);
        var old = g.SmoothingMode; g.SmoothingMode = SmoothingMode.AntiAlias;
        var glow = new RectangleF(r.Width * 0.45f, -r.Height * 0.55f, r.Width * 0.9f, r.Height * 1.1f);
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(glow);
            using var gb = new PathGradientBrush(path) { CenterColor = p.Glow, SurroundColors = new[] { Color.FromArgb(0, p.Glow) } };
            g.FillPath(gb, path);
        }
        g.SmoothingMode = old;
    }

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    // Win11：系统画圆角和阴影；Win10 不支持就自己把窗口裁成圆角
    public static void RoundWindow(Form f, int radiusPx)
    {
        int pref = 2;   // DWMWCP_ROUND
        bool ok = false;
        try { ok = DwmSetWindowAttribute(f.Handle, 33, ref pref, sizeof(int)) == 0; } catch { }
        if (!ok)
        {
            using var path = Round(new RectangleF(0, 0, f.Width, f.Height), radiusPx);
            f.Region = new Region(path);
        }
    }
    [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] static extern int SetWindowTheme(IntPtr hwnd, string app, string idList);
    // 深色主题：滚动条也用 Windows 的深色样式（系统不支持就保持原样）
    public static void DarkScrollbars(Control c)
    {
        if (!Dark) return;
        try { SetWindowTheme(c.Handle, "DarkMode_Explorer", null); } catch { }
    }
    // 有标题栏的窗口（激活窗口）：深色主题时把标题栏也变深
    public static void DarkTitleBar(Form f)
    {
        if (!Dark) return;
        int on = 1;
        try { if (DwmSetWindowAttribute(f.Handle, 20, ref on, sizeof(int)) != 0) DwmSetWindowAttribute(f.Handle, 19, ref on, sizeof(int)); } catch { }
    }
}

// 渐变、半透明窗口和离屏贴图会一起缩放，不能把针对物理屏幕排列的子像素彩边带入贴图。
internal static class BrandText
{
    internal const TextRenderingHint Hint = TextRenderingHint.AntiAliasGridFit;

    internal static void Line(Graphics g, string text, Font font, RectangleF box, Color color,
        StringAlignment align = StringAlignment.Center, HotkeyPrefix prefix = HotkeyPrefix.None, bool rtl = false)
    {
        using var format = new StringFormat(StringFormatFlags.NoWrap) {
            Alignment = align, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter,
            HotkeyPrefix = prefix
        };
        if (rtl) format.FormatFlags |= StringFormatFlags.DirectionRightToLeft;
        using var brush = new SolidBrush(color);
        var prior = g.TextRenderingHint;
        g.TextRenderingHint = Hint;
        try { g.DrawString(text, font, brush, box, format); }
        finally { g.TextRenderingHint = prior; }
    }
}

// 保留 Label 的自动布局、辅助功能和省略号，测量和实际绘制均使用 GDI+。
internal sealed class BrandLabel : Label
{
    public BrandLabel() { UseCompatibleTextRendering = true; UseMnemonic = false; }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.TextRenderingHint = BrandText.Hint;
        base.OnPaint(e);
    }
}

// Windows 编辑框自行处理选区、滚动和输入法。只调整它实际收到的字体质量，保留 DPI 和等宽字体度量。
internal sealed class BrandTextBox : TextBox
{
    const int WM_SETFONT = 0x0030;
    const byte ANTIALIASED_QUALITY = 4;
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct LogFont
    {
        public int Height, Width, Escapement, Orientation, Weight;
        public byte Italic, Underline, StrikeOut, Charset, OutPrecision, ClipPrecision, Quality, PitchAndFamily;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Face;
    }
    [DllImport("gdi32.dll")] static extern int GetObjectW(nint font, int size, out LogFont data);
    [DllImport("gdi32.dll")] static extern nint CreateFontIndirectW(in LogFont data);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint font);
    nint ownedFont;

    protected override void WndProc(ref Message m)
    {
        if (m.Msg != WM_SETFONT || m.WParam == ownedFont) { base.WndProc(ref m); return; }
        var prior = ownedFont;
        ownedFont = 0;
        int size = Marshal.SizeOf<LogFont>();
        if (m.WParam != 0 && GetObjectW(m.WParam, size, out var data) == size)
        {
            data.Quality = ANTIALIASED_QUALITY;
            ownedFont = CreateFontIndirectW(in data);
            if (ownedFont != 0) m.WParam = ownedFont;
        }
        // 原生控件在换字体前仍引用上一份。只回收本控件创建的副本。
        base.WndProc(ref m);
        if (prior != 0) DeleteObject(prior);
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (ownedFont != 0) { DeleteObject(ownedFont); ownedFont = 0; }
        base.OnHandleDestroyed(e);
    }
}

// 指挥舱风格的按钮：主按钮是渐变（和界面里的主按钮一样），次按钮是描边
internal sealed class BrandButton : Button
{
    public enum Kind { Primary, Secondary, Danger }
    public Kind Look;
    bool hover, press;

    public BrandButton(string text, Kind look)
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true);
        Text = text; Look = look;
        FlatStyle = FlatStyle.Flat; FlatAppearance.BorderSize = 0;
        BackColor = Color.Transparent; Cursor = Cursors.Hand; UseVisualStyleBackColor = false;
        Font = BrandTheme.UiFont(9.5f, look == Kind.Secondary ? FontStyle.Regular : FontStyle.Bold);
    }

    protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { hover = false; press = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnMouseDown(MouseEventArgs e) { if (e.Button == MouseButtons.Left) { press = true; Invalidate(); } base.OnMouseDown(e); }
    protected override void OnMouseUp(MouseEventArgs e) { press = false; Invalidate(); base.OnMouseUp(e); }
    protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
    protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics; var p = BrandTheme.P;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float s = DeviceDpi / 96f;
        var r = new RectangleF(1.5f * s, 1.5f * s, Width - 3f * s, Height - 3f * s);
        using var path = BrandTheme.Round(r, Math.Min(9f * s, r.Height / 2));
        Color text;
        if (Look == Kind.Secondary)
        {
            using var fill = new SolidBrush(hover ? Blend(p.SecondaryBg, p.Ring, press ? 0.22f : 0.12f) : p.SecondaryBg);
            g.FillPath(fill, path);
            using var edge = new Pen(p.SecondaryEdge, Math.Max(1f, s));
            g.DrawPath(edge, path);
            text = p.SecondaryText;
        }
        else
        {
            Color a = Look == Kind.Danger ? p.Hot : p.Accent, b = Look == Kind.Danger ? p.Hot2 : p.Accent2;
            if (hover) { a = Blend(a, Color.White, press ? 0f : 0.10f); b = Blend(b, Color.White, press ? 0f : 0.10f); }
            if (press) { a = Blend(a, Color.Black, 0.10f); b = Blend(b, Color.Black, 0.10f); }
            using var fill = new LinearGradientBrush(new RectangleF(r.X, r.Y, r.Width + 1, r.Height + 1), a, b, LinearGradientMode.Horizontal);
            g.FillPath(fill, path);
            text = Color.White;
        }
        if (!Enabled) text = Color.FromArgb(150, text);
        BrandText.Line(g, Text, Font, r, text, prefix: ShowKeyboardCues ? HotkeyPrefix.Show : HotkeyPrefix.Hide);
        if (Focused && ShowFocusCues)
        {
            var rr = RectangleF.Inflate(r, 0.5f * s, 0.5f * s);
            using var ringPath = BrandTheme.Round(rr, Math.Min(10f * s, rr.Height / 2));
            using var ring = new Pen(Color.FromArgb(200, p.Ring), 1.6f * s);
            g.DrawPath(ring, ringPath);
        }
    }

    static Color Blend(Color x, Color y, float t) =>
        Color.FromArgb(x.A, (int)(x.R + (y.R - x.R) * t), (int)(x.G + (y.G - x.G) * t), (int)(x.B + (y.B - x.B) * t));
}

// 代替 Windows 灰色的 MessageBox：和指挥舱里的弹窗一样的颜色、圆角、主按钮。
// 用法和 MessageBox.Show 一样；Enter = 默认按钮，Esc = 取消 / 否，Ctrl+C 复制内容。
// 画不出来（极少见）时退回系统弹窗：提示一定不能丢。
internal sealed class BrandDialog : Form
{
    public static DialogResult Show(string text, string caption = "出海指挥舱", MessageBoxButtons buttons = MessageBoxButtons.OK, MessageBoxIcon icon = MessageBoxIcon.None, MessageBoxDefaultButton def = MessageBoxDefaultButton.Button1, string[] labels = null) =>
        Show(null, text, caption, buttons, icon, def, labels);

    public static DialogResult Show(IWin32Window owner, string text, string caption = "出海指挥舱", MessageBoxButtons buttons = MessageBoxButtons.OK, MessageBoxIcon icon = MessageBoxIcon.None, MessageBoxDefaultButton def = MessageBoxDefaultButton.Button1, string[] labels = null)
    {
        try
        {
            if (Thread.CurrentThread.GetApartmentState() != ApartmentState.STA)
            {
                // 后台线程上：另开一个界面线程来弹（窗体要在 STA 线程上）
                DialogResult r = DialogResult.None; Exception err = null;
                var t = new Thread(() => { try { r = ShowCore(null, text, caption, buttons, icon, def, labels); } catch (Exception e) { err = e; } }) { IsBackground = false, Name = "brand-dialog" };
                t.SetApartmentState(ApartmentState.STA); t.Start(); t.Join();
                if (err != null) throw err;
                return r;
            }
            return ShowCore(owner, text, caption, buttons, icon, def, labels);
        }
        catch (Exception e)
        {
            try { BrandTheme.Logger?.Invoke("brand dialog failed: " + e.Message); } catch { }
            return MessageBox.Show(text, caption, buttons, icon, def);
        }
    }

    static DialogResult ShowCore(IWin32Window owner, string text, string caption, MessageBoxButtons buttons, MessageBoxIcon icon, MessageBoxDefaultButton def, string[] labels)
    {
        if (owner is Control c && (c.IsDisposed || !c.IsHandleCreated || !c.Visible)) owner = null;
        using var f = new BrandDialog(text, caption, buttons, icon, def, labels);
        if (owner == null) { f.StartPosition = FormStartPosition.CenterScreen; f.ShowInTaskbar = true; f.TopMost = true; }
        else f.StartPosition = FormStartPosition.CenterParent;
        return owner != null ? f.ShowDialog(owner) : f.ShowDialog();
    }


    readonly string message, caption;
    readonly MessageBoxIcon kind;
    readonly List<(string text, DialogResult result)> choices = new();
    readonly int defaultIndex;
    readonly List<BrandButton> buttonsUi = new();
    Control body;                 // 正文：短的是 Label；长的是带内边距的框（fieldRect）里一个能滚动、能复制的 TextBox
    TextBox bodyBox;
    Rectangle iconRect, titleRect, fieldRect;
    string titleText;
    Font titleFont, bodyFont;
    bool laidOut;

    public BrandDialog(string text, string caption, MessageBoxButtons buttons, MessageBoxIcon icon, MessageBoxDefaultButton def, string[] labels = null)
    {
        message = (text ?? "").Replace("\r\n", "\n").Replace("\n", "\r\n");
        this.caption = string.IsNullOrWhiteSpace(caption) ? "出海指挥舱" : caption;
        kind = icon;
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        MaximizeBox = false; MinimizeBox = false; ShowInTaskbar = false; KeyPreview = true;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true);
        if (BrandTheme.AppIcon != null) Icon = BrandTheme.AppIcon;

        // 按 MessageBox 的标准顺序列出按钮（Button1 = 第一个）；只有一个“确定”时写“知道了”
        (string, DialogResult)[] std = buttons switch
        {
            MessageBoxButtons.OKCancel => new[] { ("确定", DialogResult.OK), ("取消", DialogResult.Cancel) },
            MessageBoxButtons.YesNo => new[] { ("是", DialogResult.Yes), ("否", DialogResult.No) },
            MessageBoxButtons.YesNoCancel => new[] { ("是", DialogResult.Yes), ("否", DialogResult.No), ("取消", DialogResult.Cancel) },
            MessageBoxButtons.RetryCancel => new[] { ("重试", DialogResult.Retry), ("取消", DialogResult.Cancel) },
            MessageBoxButtons.AbortRetryIgnore => new[] { ("中止", DialogResult.Abort), ("重试", DialogResult.Retry), ("忽略", DialogResult.Ignore) },
            _ => new[] { ("知道了", DialogResult.OK) },
        };
        for (int i = 0; i < std.Length; i++) choices.Add((labels != null && i < labels.Length && !string.IsNullOrWhiteSpace(labels[i]) ? labels[i] : std[i].Item1, std[i].Item2));
        defaultIndex = Math.Clamp(def switch { MessageBoxDefaultButton.Button2 => 1, MessageBoxDefaultButton.Button3 => 2, _ => 0 }, 0, choices.Count - 1);

        titleText = this.caption != "出海指挥舱" ? this.caption : icon switch
        {
            MessageBoxIcon.Error => "出错了",
            MessageBoxIcon.Warning => "请注意",
            MessageBoxIcon.Question => "请确认",
            _ => "提示",
        };
        // 任务栏上显示的名字。不能正好叫“出海指挥舱”：安装包升级时按这个名字找指挥舱主窗口
        Text = titleText.Contains("出海指挥舱") ? titleText : titleText + " · 出海指挥舱";
    }

    // 尺寸按当前屏幕的缩放算（在 Load 里做；截图测试时直接调用）
    internal void LayoutNow()
    {
        if (laidOut) return; laidOut = true;
        var p = BrandTheme.P;
        float s = DeviceDpi / 96f;
        int S(float v) => (int)Math.Round(v * s);
        titleFont = BrandTheme.UiFont(12f, FontStyle.Bold);
        bodyFont = BrandTheme.UiFont(10f);
        int pad = S(24), iconSize = S(30), gap = S(14), width = S(460);
        int textLeft = pad + iconSize + gap, textWidth = width - textLeft - pad;
        using var g = CreateGraphics();
        g.TextRenderingHint = BrandText.Hint;
        var titleSize = Size.Ceiling(g.MeasureString(titleText, titleFont, textWidth));
        iconRect = new Rectangle(pad, pad, iconSize, iconSize);
        int titleTop = pad + Math.Max(0, (iconSize - titleSize.Height) / 2);
        titleRect = new Rectangle(textLeft, titleTop, textWidth, titleSize.Height);
        int y = Math.Max(iconRect.Bottom, titleRect.Bottom) + S(10);

        var bodyLabel = new BrandLabel { Text = message, Font = bodyFont, ForeColor = p.Text, BackColor = Color.Transparent, AutoSize = false };
        // 高度用 Label 自己的量法算：和它画字时的换行、留边完全一样。自己另外量的话，宽度差几个像素就会多折一行，最后一行被截掉看不见
        int need = bodyLabel.GetPreferredSize(new Size(textWidth, 0)).Height;
        int maxBody = S(320);
        if (need <= maxBody)
        {
            bodyLabel.Bounds = new Rectangle(textLeft, y, textWidth, need + S(2));
            body = bodyLabel;
            y += bodyLabel.Height;
        }
        else
        {
            // 内容很长（比如出错详情）：放进带内边距的深色框里，能滚动、能选中复制
            bodyLabel.Dispose();
            var field = new Panel { BackColor = p.Field, Bounds = new Rectangle(textLeft, y, textWidth, maxBody), Padding = new Padding(S(10), S(8), S(4), S(8)) };
            bodyBox = new BrandTextBox { Text = message, Font = bodyFont, ForeColor = p.FieldText, BackColor = p.Field, BorderStyle = BorderStyle.None, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, WordWrap = true, Dock = DockStyle.Fill, TabStop = false };
            var box = bodyBox;
            box.HandleCreated += (_, _) => BrandTheme.DarkScrollbars(box);
            field.Controls.Add(box);
            using (var rp = BrandTheme.Round(new RectangleF(0, 0, field.Width, field.Height), S(8))) field.Region = new Region(rp);
            fieldRect = field.Bounds;
            body = field;
            y += maxBody;
        }
        Controls.Add(body);
        y += S(22);

        // 按钮：从右往左摆，标准顺序的第一个（是 / 确定 / 重试）在最右边；默认按钮画成主按钮
        int bh = S(34), bgap = S(8), x = width - pad;
        for (int i = 0; i < choices.Count; i++)
        {
            var (label, result) = choices[i];
            var look = i == defaultIndex ? BrandButton.Kind.Primary : BrandButton.Kind.Secondary;
            var b = new BrandButton(label, look) { DialogResult = result, TabIndex = choices.Count - i };
            int bw = Math.Max(S(88), (int)Math.Ceiling(g.MeasureString(label, b.Font).Width) + S(36));
            x -= bw;
            b.Bounds = new Rectangle(x, y, bw, bh);
            x -= bgap;
            Controls.Add(b);
            buttonsUi.Add(b);
        }
        AcceptButton = buttonsUi[defaultIndex];
        int cancel = choices.FindIndex(c => c.result is DialogResult.Cancel or DialogResult.No);
        CancelButton = buttonsUi[cancel >= 0 ? cancel : (choices.Count == 1 ? 0 : choices.Count - 1)];
        ClientSize = new Size(width, y + bh + pad);
    }

    // 截图测试用：看排版有没有挤出边、字有没有被截掉
    internal Control BodyControl => body;
    internal TextBox BodyBox => bodyBox;
    internal IReadOnlyList<BrandButton> ButtonsUi => buttonsUi;
    internal Rectangle TitleRect => titleRect;
    internal string FontName => bodyFont?.Name ?? "";

    protected override CreateParams CreateParams
    {
        get { var cp = base.CreateParams; cp.ClassStyle |= 0x20000; return cp; }   // CS_DROPSHADOW：没有边框的窗口也有阴影
    }

    protected override void OnLoad(EventArgs e)
    {
        LayoutNow();
        base.OnLoad(e);
        // 尺寸是在这里才算出来的：重新居中（窗口建好时按旧尺寸居中过一次）
        try { if (Owner != null && Owner.Visible) CenterToParent(); else CenterToScreen(); } catch { }
        BrandTheme.RoundWindow(this, (int)Math.Round(14 * DeviceDpi / 96f));
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try { buttonsUi[defaultIndex].Focus(); Activate(); } catch { }
    }

    protected override void OnPaintBackground(PaintEventArgs e) => BrandTheme.PaintBackground(e.Graphics, ClientRectangle);

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var p = BrandTheme.P; var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float s = DeviceDpi / 96f;
        // 图标：圆形渐变底 + 白色符号（提示 i、确认 ?、注意 !、出错 ×）
        (Color a, Color b, string glyph) = kind switch
        {
            MessageBoxIcon.Error => (p.Hot, p.Hot2, "×"),
            MessageBoxIcon.Warning => (p.Warn, p.Warn2, "!"),
            MessageBoxIcon.Question => (p.Accent, p.Accent2, "?"),
            _ => (p.Accent, p.Accent2, "i"),
        };
        if (iconRect.Width > 0)
        {
            using var ib = new LinearGradientBrush(iconRect, a, b, 45f);
            g.FillEllipse(ib, iconRect);
            using var gf = BrandTheme.UiFont(glyph == "×" ? 14f : 12.5f, FontStyle.Bold);
            BrandText.Line(g, glyph, gf, iconRect, Color.White);
        }
        if (titleFont != null)
        {
            g.TextRenderingHint = BrandText.Hint;
            using var ink = new SolidBrush(p.Title);
            g.DrawString(titleText, titleFont, ink, titleRect);
        }
        if (fieldRect.Width > 0)
        {   // 长内容框的细边
            using var fe = new Pen(p.FieldEdge, Math.Max(1f, s));
            using var fp = BrandTheme.Round(RectangleF.Inflate(fieldRect, 0.5f * s, 0.5f * s), 8.5f * s);
            g.DrawPath(fe, fp);
        }
        // 边框：一圈细细的亮边（Win11 上系统再画圆角）
        using var edge = new Pen(p.Edge, Math.Max(1f, s));
        using var border = BrandTheme.Round(new RectangleF(0.5f, 0.5f, ClientSize.Width - 1f, ClientSize.Height - 1f), 14f * s);
        g.DrawPath(edge, border);
    }

    // 没有标题栏：按住空白处可以拖动窗口
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        try { ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); } catch { }   // WM_NCLBUTTONDOWN, HTCAPTION
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Control && e.KeyCode == Keys.C && !(bodyBox != null && bodyBox.SelectionLength > 0))
        {
            try { Clipboard.SetText(caption + "\r\n\r\n" + message); e.Handled = true; } catch { }
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { titleFont?.Dispose(); bodyFont?.Dispose(); }
        base.Dispose(disposing);
    }
}

// 托盘、网页桥和备用菜单使用同一套深浅色，保留系统键盘导航和辅助功能。
internal sealed class CommanderMenu : ContextMenuStrip
{
    sealed class MenuPainter : ToolStripProfessionalRenderer
    {
        public MenuPainter(){RoundedEdges=false;}
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)=>e.Graphics.Clear(BrandTheme.P.Top);
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)=>ControlPaint.DrawBorder(e.Graphics,e.AffectedBounds,BrandTheme.P.Edge,ButtonBorderStyle.Solid);
        protected override void OnRenderImageMargin(ToolStripRenderEventArgs e){}
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e){
            if(!e.Item.Selected || !e.Item.Enabled)return;
            using var brush=new SolidBrush(BrandTheme.P.Accent);
            e.Graphics.FillRectangle(brush,1,1,e.Item.Width-2,e.Item.Height-2);
        }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e){
            e.TextColor=!e.Item.Enabled?BrandTheme.P.Dim:e.Item.Selected?Color.White:BrandTheme.P.Title;
            if (e.TextDirection != ToolStripTextDirection.Horizontal) { base.OnRenderItemText(e); return; }
            var flags = e.TextFormat;
            bool rtl = flags.HasFlag(TextFormatFlags.RightToLeft);
            var align = flags.HasFlag(TextFormatFlags.HorizontalCenter) ? StringAlignment.Center :
                flags.HasFlag(TextFormatFlags.Right) != rtl ? StringAlignment.Far : StringAlignment.Near;
            var prefix = flags.HasFlag(TextFormatFlags.NoPrefix) ? HotkeyPrefix.None :
                flags.HasFlag(TextFormatFlags.HidePrefix) ? HotkeyPrefix.Hide : HotkeyPrefix.Show;
            BrandText.Line(e.Graphics, e.Text, e.TextFont, e.TextRectangle, e.TextColor, align, prefix, rtl);
        }
        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e){
            e.ArrowColor=e.Item.Selected?Color.White:BrandTheme.P.Text;
            base.OnRenderArrow(e);
        }
        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e){
            using var pen=new Pen(BrandTheme.P.Edge);
            int y=e.Item.Height/2;
            e.Graphics.DrawLine(pen,6,y,e.Item.Width-6,y);
        }
    }
    public CommanderMenu(){base.Renderer=new MenuPainter();}
}
