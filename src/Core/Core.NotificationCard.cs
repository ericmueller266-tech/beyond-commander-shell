using System.Drawing.Drawing2D;

namespace BeyondShell;

internal static partial class Core
{
    abstract class NotificationCard : Form
    {
        readonly bool reply;
        bool overClose;
        protected bool Hovered { get; private set; }
        protected virtual float Remaining => 0;
        protected string Heading, Detail;
        protected int UnreadTotal;
        bool wrap;
        protected abstract void OpenTarget();
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams {
            get {
                var cp = base.CreateParams;
                cp.ExStyle |= 0x08000088; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST
                cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
                return cp;
            }
        }

        protected NotificationCard(bool reply)
        {
            this.reply = reply;
            DoubleBuffered = true;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            SetStyle(ControlStyles.Selectable, false);
            Cursor = Cursors.Hand;
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(S(360), S(114));
        }

        const uint Passive = W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER;
        // Native show/hide does not keep Form.Visible and Form.TopMost in sync.
        public bool IsShown => IsHandleCreated && W.IsWindowVisible(Handle);

        public void SetBoundsNoActivate(int x, int y, int w, int h) =>
            W.SetWindowPos(Handle, 0, x, y, w, h, Passive | W.SWP.NOZORDER);

        public void ShowNoActivate()
        {
            // Stack has already positioned the hidden window.
            W.SetWindowPos(Handle, (nint)(-1) /* HWND_TOPMOST */, Left, Top, Width, Height,
                Passive | W.SWP.SHOWWINDOW);
        }

        public void HideNoActivate()
        {
            if (IsShown)
                W.SetWindowPos(Handle, 0, 0, 0, 0, 0, Passive | W.SWP.NOZORDER |
                    W.SWP.HIDEWINDOW | W.SWP.NOMOVE | W.SWP.NOSIZE);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == W.WM_MOUSEACTIVATE) {
                m.Result = (nint)3; // MA_NOACTIVATE, still deliver the click.
                return;
            }
            base.WndProc(ref m);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) HideNoActivate();
            base.Dispose(disposing);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            BrandTheme.RoundWindow(this, S(9));
        }

        protected virtual void HoverChanged() => Invalidate();
        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);
            Hovered = true;
            HoverChanged();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            bool close = CloseBox.Contains(e.Location);
            if (overClose == close) return;
            overClose = close;
            Invalidate(CloseBox);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            Hovered = overClose = false;
            HoverChanged();
        }

        protected int S(int px) => (int)Math.Round(px * DeviceDpi / 96d);
        Rectangle CloseBox => new(ClientSize.Width - S(36), 0, S(36), S(36));
        protected override void OnMouseClick(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right || CloseBox.Contains(e.Location)) Dispose();
            else if (e.Button == MouseButtons.Left) OpenTarget();
        }

        public void RefreshAppearance()
        {
            string kind = reply ? "回复时间到了" : "新消息";
            if (!reply && UnreadTotal > 1) kind += $"（共 {UnreadTotal} 条未读）";
            string brand = mainWin?.DisplayName;
            if (!reply && string.IsNullOrEmpty(brand)) brand = "出海指挥舱";
            Text = string.IsNullOrEmpty(brand) ? kind : brand + " · " + kind;
            if (!reply) {
                using var body = BrandTheme.UiFont(10);
                bool needsWrap = TextRenderer.MeasureText(Detail, body, Size.Empty,
                    TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine).Width > ClientSize.Width-S(26);
                if (wrap != needsWrap) {
                    wrap = needsWrap;
                    SetBoundsNoActivate(Left, Top, Width, S(wrap ? 128 : 114));
                    BrandTheme.RoundWindow(this, S(9));
                    ReplyCard.Stack();
                }
            }
            AccessibleName = $"{Text}，{Heading}，{Detail}";
            Invalidate();
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            var g = e.Graphics;
            var rect = ClientRectangle;
            BrandTheme.PaintBackground(g, rect);
            if (cardWallpaper != null) {
                g.DrawImage(cardWallpaper, rect);
                using var frost = new SolidBrush(BrandTheme.Dark
                    ? Color.FromArgb(203, 9, 17, 36) : Color.FromArgb(211, 247, 250, 255));
                g.FillRectangle(frost, rect);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            var p = BrandTheme.P;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var accent = reply ? p.Warn : p.Accent;
            using var edge = BrandTheme.Round(new RectangleF(.5f, .5f, Width-1, Height-1), S(9));
            using var border = new Pen(Hovered ? Color.FromArgb(155, accent) : p.Edge);
            if (Hovered) {
                using var tint = new SolidBrush(Color.FromArgb(15, accent));
                g.FillPath(tint, edge);
            }
            using var stripe = BrandTheme.Round(new RectangleF(S(1), S(10), S(4), Height-S(20)), S(2));
            using var gradient = new LinearGradientBrush(ClientRectangle, accent, reply ? p.Warn2 : p.Accent2, 90f);
            g.FillPath(gradient, stripe);
            if (Remaining > 0)
                g.FillRectangle(gradient, S(10), Height-S(3), (Width-S(20))*Remaining, S(2));
            if (overClose) {
                using var hot = new SolidBrush(Color.FromArgb(36, p.Hot));
                g.FillEllipse(hot, Rectangle.Inflate(CloseBox, -S(5), -S(5)));
            }
            g.DrawPath(border, edge);
            var icon = mainWin?.Icon ?? BrandTheme.AppIcon;
            if (icon != null) g.DrawIcon(icon, new Rectangle(S(15), S(10), S(18), S(18)));
            using var small = BrandTheme.UiFont(9);
            using var title = BrandTheme.UiFont(11, FontStyle.Bold);
            using var body = BrandTheme.UiFont(10);
            const TextFormatFlags flags = TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine |
                TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis;
            TextRenderer.DrawText(g, Text, small, new Rectangle(S(39), S(1), Width-S(76), S(36)), p.Text, flags);
            TextRenderer.DrawText(g, "×", title, CloseBox, overClose ? p.Hot : p.Title, flags | TextFormatFlags.HorizontalCenter);
            TextRenderer.DrawText(g, Heading, title, new Rectangle(S(13), S(37), Width-S(26), S(32)), p.Title, flags);
            var detailBox = new Rectangle(S(13), S(70), Width-S(26), wrap ? Math.Max(S(36), Height - S(82)) : S(32));
            TextRenderer.DrawText(g, Detail, body, detailBox, p.Text, wrap
                ? TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis
                : flags);
        }
    }

    internal static void RefreshNotificationCards()
    {
        foreach (var card in UnreadCard.Open) card.RefreshAppearance();
        foreach (var card in ReplyCard.Open) card.RefreshAppearance();
    }
}
