using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace BeyondShell;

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
