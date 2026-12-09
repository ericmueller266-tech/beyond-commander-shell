using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace BeyondShell;

// 指挥舱自己的右下角通知（替代 Chrome 弹的 Windows 通知）：白色圆角卡片，和指挥舱同一套平面配色，跟着 Windows 深浅色。
// 不抢焦点；最多叠 3 条，新的在最下面；7 秒后淡出，鼠标停在上面时不消失；同一个窗口同一个会话（tag）的新通知替换旧的。
// 点卡片：执行 OnClick（切到对应窗口和聊天）；点右上角 ×：只关掉。
internal static class DesktopNotice
{
    internal sealed class Item
    {
        public string Source = "", Title = "", Body = "", Group = "";
        public Action OnClick;
    }

    const int MAX = 3;
    static readonly List<Card> open = new();

    public static void Show(Item item)
    {
        var same = open.FirstOrDefault(c => c.Item.Group == item.Group && !c.Closing);
        if (same != null) { same.Replace(item); return; }
        while (open.Count(c => !c.Closing) >= MAX) open.First(c => !c.Closing).Dismiss();
        var card = new Card(item);
        open.Add(card);
        card.FormClosed += (_, _) => { open.Remove(card); Reflow(); };
        Reflow(card);
        card.ShowNoActivate();
    }

    // 从屏幕右下角往上排：最新的在最下面
    static void Reflow(Card fresh = null)
    {
        var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
        try { if (Core.mainWin != null && !Core.mainWin.IsDestroyed && Core.mainWin.Visible) screen = Screen.FromControl(Core.mainWin).WorkingArea; } catch { }
        var list = open.Where(c => !c.Closing).ToList();
        int y = screen.Bottom;
        for (int i = list.Count - 1; i >= 0; i--)
        {
            var c = list[i];
            int gap = c.Px(12);
            y -= c.Height + gap;
            var target = new Point(screen.Right - c.Width - gap, y);
            if (c == fresh || !c.Visible) c.Location = target; else c.MoveTo(target);
        }
    }

    sealed class Card : Form
    {
        public Item Item { get; private set; }
        public bool Closing { get; private set; }
        readonly System.Windows.Forms.Timer life = new() { Interval = 7000 }, anim = new() { Interval = 15 };
        bool hover, hoverClose, pressed;
        Point moveFrom, moveTo; int moveStep = -1;
        Image logo;

        static readonly bool D = BrandTheme.Dark;
        static Color C(int rgb) => Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
        static readonly Color Bg = D ? C(0x182031) : C(0xffffff), Edge = D ? C(0x2a3448) : C(0xdfe5ee), Hover = D ? C(0x1d273a) : C(0xf6f8fc),
            Ink = D ? C(0xe8eefa) : C(0x0f172a), Sub = D ? C(0x9aa8c0) : C(0x5b6780), Faint = D ? C(0x6f7d96) : C(0x8a94a6), Accent = D ? C(0x7aa2ff) : C(0x2f63d8);

        public Card(Item item)
        {
            Item = item;
            FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None; BackColor = Bg; Cursor = Cursors.Hand; Opacity = 0;
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true);
            Font = BrandTheme.UiFont(9.5f);
            try { string png = Path.Combine(Paths.UI_DIR, D ? "brand-dark.png" : "brand-light.png"); if (File.Exists(png)) { using var fs = File.OpenRead(png); logo = Image.FromStream(fs); } } catch { }
            Size = new Size(Px(360), Measure());
            life.Tick += (_, _) => { if (!hover) Dismiss(); };
            anim.Tick += (_, _) => Step();
            AccessibleName = "指挥舱通知：" + item.Source + " " + item.Title;
        }

        public int Px(int px) => (int)Math.Round(px * DeviceDpi / 96.0);
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams
        {
            get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 /* NOACTIVATE */ | 0x00000080 /* TOOLWINDOW */ | 0x00000008 /* TOPMOST */; return cp; }
        }

        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
        public void ShowNoActivate()
        {
            ShowWindow(Handle, 4 /* SW_SHOWNOACTIVATE */);
            BrandTheme.RoundWindow(this, Px(12));
            moveStep = -1; anim.Start(); life.Start();
        }

        public void Replace(Item item)
        {
            Item = item; Size = new Size(Width, Measure()); Invalidate();
            life.Stop(); life.Start(); Reflow();
        }

        public void Dismiss()
        {
            if (Closing) return;
            Closing = true; life.Stop(); anim.Start();
        }

        public void MoveTo(Point p) { moveFrom = Location; moveTo = p; moveStep = 0; anim.Start(); }

        void Step()
        {
            bool busy = false;
            if (Closing) { Opacity = Math.Max(0, Opacity - 0.12); if (Opacity <= 0) { anim.Stop(); Close(); return; } busy = true; }
            else if (Opacity < 1) { Opacity = Math.Min(1, Opacity + 0.15); busy = true; }
            if (moveStep >= 0)
            {
                moveStep++;
                double k = Math.Min(1, moveStep / 10.0); k = 1 - (1 - k) * (1 - k);
                Location = new Point(moveFrom.X + (int)((moveTo.X - moveFrom.X) * k), moveFrom.Y + (int)((moveTo.Y - moveFrom.Y) * k));
                if (moveStep >= 10) moveStep = -1; else busy = true;
            }
            if (!busy) anim.Stop();
        }

        // 布局（逻辑像素）：左边 32 的标志，右边文字；第一行来源（网站 · 窗口名）+ 关闭；第二行标题（粗）；正文最多两行
        Rectangle CloseBox => new(Width - Px(34), Px(8), Px(24), Px(24));
        int Measure()
        {
            int w = Px(360) - Px(16 + 32 + 12 + 16);
            using var bold = BrandTheme.UiFont(10.5f, FontStyle.Bold);
            using var small = BrandTheme.UiFont(8.5f);
            int h = Px(14) + TextRenderer.MeasureText("A", small).Height + Px(4) + TextRenderer.MeasureText("A", bold).Height;
            if (!string.IsNullOrEmpty(Item.Body))
            {
                int line = TextRenderer.MeasureText("A", Font).Height;
                int need = TextRenderer.MeasureText(Item.Body, Font, new Size(w, int.MaxValue), TextFormatFlags.WordBreak).Height;
                h += Px(2) + Math.Min(need, line * 2);
            }
            return Math.Max(Px(76), h + Px(14));
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            g.Clear(hover ? Hover : Bg);
            using (var pen = new Pen(Edge, 1f)) using (var path = BrandTheme.Round(new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f), Px(12))) g.DrawPath(pen, path);
            int x = Px(16), y = Px(14), right = Width - Px(16);
            var lg = new Rectangle(x, y, Px(32), Px(32));
            if (logo != null) g.DrawImage(logo, lg);
            else using (var b = new SolidBrush(Accent)) g.FillEllipse(b, lg);
            int tx = x + Px(32 + 12), tw = right - tx;
            using var small = BrandTheme.UiFont(8.5f);
            using var bold = BrandTheme.UiFont(10.5f, FontStyle.Bold);
            int lh = TextRenderer.MeasureText("A", small).Height;
            var flags = TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine;
            TextRenderer.DrawText(g, Item.Source, small, new Rectangle(tx, y, tw - Px(28), lh), Accent, flags);
            y += lh + Px(4);
            int bh = TextRenderer.MeasureText("A", bold).Height;
            TextRenderer.DrawText(g, Item.Title, bold, new Rectangle(tx, y, tw, bh), Ink, flags);
            y += bh + Px(2);
            if (!string.IsNullOrEmpty(Item.Body))
            {
                int line = TextRenderer.MeasureText("A", Font).Height;
                TextRenderer.DrawText(g, Item.Body, Font, new Rectangle(tx, y, tw, line * 2), Sub, TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.TextBoxControl);
            }
            // 关闭 ×：鼠标移到卡片上才显示
            if (hover)
            {
                var cb = CloseBox;
                if (hoverClose) using (var b = new SolidBrush(D ? C(0x27324a) : C(0xe9eef6))) g.FillEllipse(b, cb);
                using var pen = new Pen(hoverClose ? Ink : Faint, Px(1) * 1.4f);
                int m = Px(8);
                g.DrawLine(pen, cb.Left + m, cb.Top + m, cb.Right - m, cb.Bottom - m);
                g.DrawLine(pen, cb.Right - m, cb.Top + m, cb.Left + m, cb.Bottom - m);
            }
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = hoverClose = false; Invalidate(); life.Stop(); if (!Closing) life.Start(); base.OnMouseLeave(e); }
        protected override void OnMouseMove(MouseEventArgs e) { bool c = CloseBox.Contains(e.Location); if (c != hoverClose) { hoverClose = c; Invalidate(); } base.OnMouseMove(e); }
        protected override void OnMouseDown(MouseEventArgs e) { pressed = e.Button == MouseButtons.Left; base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!pressed || e.Button != MouseButtons.Left || Closing) return;
            pressed = false;
            if (!CloseBox.Contains(e.Location)) { var act = Item.OnClick; try { act?.Invoke(); } catch { } }
            Dismiss();
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing) { life.Dispose(); anim.Dispose(); logo?.Dispose(); }
            base.Dispose(disposing);
        }
    }
}
