using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace BeyondShell;

// 指挥舱自己的颜色（和界面里 glass.css 的两套一样）：深色「深空」、浅色「实验室白」。
// 系统弹窗（BrandDialog）沿用指挥舱里的配色。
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
