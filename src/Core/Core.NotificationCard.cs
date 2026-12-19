namespace BeyondShell;

internal static partial class Core
{
    abstract class NotificationCard : Form
    {
        readonly string kind;
        protected string Heading, Detail;
        protected abstract void OpenTarget();
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams {
            get { var cp = base.CreateParams; cp.ExStyle |= 0x08000080; return cp; }
        }

        protected NotificationCard(string kind)
        {
            this.kind = kind;
            DoubleBuffered = true;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            Cursor = Cursors.Hand;
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(S(360), S(114));
        }

        int S(int px) => (int)Math.Round(px * DeviceDpi / 96d);
        Rectangle CloseBox => new(ClientSize.Width - S(36), 0, S(36), S(36));
        protected override void OnMouseClick(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right || CloseBox.Contains(e.Location)) Dispose();
            else if (e.Button == MouseButtons.Left) OpenTarget();
        }

        public virtual void RefreshAppearance()
        {
            Text = mainWin.DisplayName + " · " + kind;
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
            using var border = new Pen(p.Edge);
            g.DrawRectangle(border, 0, 0, Width - 1, Height - 1);
            var icon = mainWin.Icon ?? BrandTheme.AppIcon;
            if (icon != null) g.DrawIcon(icon, new Rectangle(S(15), S(10), S(18), S(18)));
            using var small = BrandTheme.UiFont(9);
            using var title = BrandTheme.UiFont(11, FontStyle.Bold);
            using var body = BrandTheme.UiFont(10);
            const TextFormatFlags flags = TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine |
                TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis;
            TextRenderer.DrawText(g, Text, small, new Rectangle(S(39), S(1), Width-S(76), S(36)), p.Text, flags);
            TextRenderer.DrawText(g, "×", title, CloseBox, p.Title, flags | TextFormatFlags.HorizontalCenter);
            TextRenderer.DrawText(g, Heading, title, new Rectangle(S(13), S(37), Width-S(26), S(32)), p.Title, flags);
            TextRenderer.DrawText(g, Detail, body, new Rectangle(S(13), S(70), Width-S(26), S(32)), p.Text, flags);
        }
    }

    internal static void RefreshNotificationCards()
    {
        foreach (var card in UnreadCard.Open) card.RefreshAppearance();
        foreach (var card in ReplyCard.Open) card.RefreshAppearance();
    }
}
