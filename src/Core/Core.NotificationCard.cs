using System.Drawing.Drawing2D;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    abstract class NotificationCard : Form
    {
        readonly bool reply;
        bool overClose;
        protected bool Hovered { get; private set; }
        protected virtual float Remaining => 0;

        NotificationText headingText = new("");
        protected NotificationText detailText = new("");
        protected string Heading { get => headingText.Original; set { if (Heading != value) { headingText.Dispose(); headingText = new(value); } } }
        protected string Detail { get => detailText.Original; set { if (Detail != value) { detailText.Dispose(); detailText = new(value); } } }
        protected int UnreadTotal;
        protected bool wrap;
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
            ClientSize = new Size(S(376), S(108));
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
            if (disposing) {
                HideNoActivate();
                headingText.Dispose();
                detailText.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            BrandTheme.RoundWindow(this, S(14));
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
            if (press is Point start && Moved(start,e)) dragged=true;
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
        protected const System.Drawing.Text.TextRenderingHint CardHint = BrandText.Hint;
        protected static StringFormat BodyFormat() => new(StringFormatFlags.LineLimit) { Trimming=StringTrimming.EllipsisCharacter };
        protected int DetailWidth(int width) => width - S(28);
        Rectangle CloseBox => new(ClientSize.Width - S(36), 0, S(36), S(36));
        Point? press;
        bool dragged;
        bool Moved(Point start, MouseEventArgs e) => Math.Abs(e.X-start.X)>S(8) || Math.Abs(e.Y-start.Y)>S(8);
        protected override void OnMouseDown(MouseEventArgs e)
        {
            press = e.Button == MouseButtons.Left ? e.Location : null;
            dragged = false;
            base.OnMouseDown(e);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (press is Point start && e.Button == MouseButtons.Left) {
                press = null;
                int dx = e.X-start.X;
                if (!IsDisposed && dx >= S(64) && dx > 2*Math.Abs(e.Y-start.Y)) Dispose();
            }
            base.OnMouseUp(e);
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            // WinForms raises Click before MouseUp, and skips Click for an outside release.
            if (press is Point start && (dragged || Moved(start,e))) return;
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
                using var g = CreateGraphics();
                g.TextRenderingHint = CardHint;
                bool needsWrap = g.MeasureString(detailText.Layout, body).Width > DetailWidth(ClientSize.Width);
                if (wrap != needsWrap) {
                    wrap = needsWrap;
                    SetBoundsNoActivate(Left, Top, Width, S(wrap ? 132 : 108));
                    BrandTheme.RoundWindow(this, S(14));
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

        bool awaitingIcons;
        async void RepaintWithIcons()
        {
            awaitingIcons=true;
            try {
                if(await NotificationText.Icons.Font != null && !IsDisposed && IsHandleCreated) Invalidate();
            } finally { awaitingIcons=false; }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            var p = BrandTheme.P;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var accent = reply ? p.Warn : p.Accent;
            using var edge = BrandTheme.Round(new RectangleF(.5f, .5f, Width-1, Height-1), S(14));
            using var border = new Pen(Hovered ? Color.FromArgb(155, accent) : p.Edge);
            if (Hovered) {
                using var tint = new SolidBrush(Color.FromArgb(15, accent));
                g.FillPath(tint, edge);
            }
            using var gradient = new LinearGradientBrush(ClientRectangle, accent, reply ? p.Warn2 : p.Accent2, 0f);
            if (Remaining > 0)
                g.FillRectangle(gradient, S(18), Height-S(4), (Width-S(36))*Remaining, S(2));
            if (overClose) {
                using var hot = new SolidBrush(Color.FromArgb(36, p.Hot));
                g.FillEllipse(hot, Rectangle.Inflate(CloseBox, -S(5), -S(5)));
            }
            g.DrawPath(border, edge);
            var icon = mainWin?.Icon ?? BrandTheme.AppIcon;
            if (icon != null) g.DrawIcon(icon, new Rectangle(S(16), S(10), S(20), S(20)));
            g.TextRenderingHint = CardHint;
            using var small = BrandTheme.UiFont(9);
            using var title = BrandTheme.UiFont(11, FontStyle.Bold);
            using var body = BrandTheme.UiFont(10);
            using var line = new StringFormat(StringFormatFlags.NoWrap) {
                Trimming=StringTrimming.EllipsisCharacter, LineAlignment=StringAlignment.Center
            };
            using var centered = new StringFormat(line) { Alignment=StringAlignment.Center };
            using var textInk = new SolidBrush(p.Text);
            using var titleInk = new SolidBrush(p.Title);
            var suffix = Text.LastIndexOf("（共 ", StringComparison.Ordinal);
            var label = UnreadTotal > 1 && suffix > 0 ? Text[..suffix] : Text;
            int badge = 0;
            if(UnreadTotal > 1) {
                string count = UnreadTotal > 99 ? "99+" : UnreadTotal.ToString();
                badge = S(40);
                var box = new Rectangle(Width-S(74), S(10), S(34), S(20));
                using var pill = BrandTheme.Round(box, S(10));
                using var ink = new SolidBrush(accent);
                g.FillPath(ink,pill);
                g.DrawString(count,small,Brushes.White,box,centered);
            }
            g.DrawString(label, small, textInk, new Rectangle(S(41), S(2), Width-S(80)-badge, S(36)), line);
            using var closeInk = new SolidBrush(overClose ? p.Hot : p.Title);
            g.DrawString("×", title, closeInk, CloseBox, centered);
            if(!awaitingIcons && (headingText.Loading || detailText.Loading)) RepaintWithIcons();
            headingText.Draw(g, title, titleInk, new Rectangle(S(13), S(37), Width-S(26), S(32)), line);
            var detailBox = new Rectangle(S(14), S(69), DetailWidth(Width), Height-S(80));
            using var multiline = wrap ? BodyFormat() : null;
            detailText.Draw(g, body, textInk, detailBox, multiline ?? line);
        }
    }

    enum NoticeRoute { Silent, Status, Warning, Action }
    static NoticeRoute RouteNotice(string kind,bool action,bool quiet,bool exiting,bool locked,bool available,bool modal)
    {
        if(quiet||exiting||locked)return NoticeRoute.Silent;
        if(action&&available)return NoticeRoute.Action;
        return kind=="warn"&&available&&!modal ? NoticeRoute.Warning : NoticeRoute.Status;
    }

    static bool showingAction;
    static string lastAction;
    static long actionUntil;
    static void alertAction(string title,string msg,bool quiet=false)
    {
        log(title,msg);
        if(quiet||quitting||mainWin==null||Js.Ui==null)return;
        // Always leave the caller (including save/recovery locks) before entering a modal loop.
        Js.Post(()=>DeliverNotice(msg,"warn",title));
    }

    static void DeliverNotice(string text,string kind,string title=null)
    {
        var owner=mainWin;
        if(owner==null||owner.IsDestroyed||owner.Disposing)return;
        void Status()=>owner.Send("toast",new JsonObject { ["text"]=text,["kind"]=kind });
        var route=RouteNotice(kind,title!=null,false,quitting,appLock?.Locked==true,
            owner.Visible&&!owner.IsMinimized&&owner.IsHandleCreated,modalOverlay||showingAction);
        switch(route){
            case NoticeRoute.Action:
                if(showingAction || lastAction==title && Environment.TickCount64<actionUntil)return;
                showingAction=true;
                try{
                    WarnCard.Dismiss();
                    BrandDialog.Show(owner,text,title,MessageBoxButtons.OK,MessageBoxIcon.Warning,labels:new[]{"知道了"});
                }catch(Exception e){log("action dialog",e.GetType().Name);Status();}
                finally{showingAction=false;lastAction=title;actionUntil=Environment.TickCount64+1500;}
                break;
            case NoticeRoute.Warning:
                try{WarnCard.Display(owner,text);}
                catch(Exception e){WarnCard.Dismiss();log("warning card",e.GetType().Name);Status();}
                break;
            case NoticeRoute.Status: Status(); break;
        }
    }

    sealed partial class WarnCard : NotificationCard
    {
        static WarnCard current;
        readonly System.Windows.Forms.Timer timer=new(){Interval=150};
        long remaining=7000,lastTick;
        protected override float Remaining => remaining/7000f;
        protected override void OpenTarget() { }
        public static void Dismiss()=>current?.Dispose();
        public static void RefreshTheme()=>current?.Invalidate();

        WarnCard():base(reply:true)
        {
            wrap=true;
            Heading="请注意";
            Cursor=Cursors.Default;
            timer.Tick+=(_,_)=>{
                if(quitting||overlay||appLock?.Locked==true||mainWin==null||mainWin.IsDestroyed||mainWin.IsMinimized||!mainWin.Visible){
                    Dispose();return;
                }
                Advance(Environment.TickCount64);
            };
        }

        void Advance(long now)
        {
            if(!Hovered)remaining-=Math.Max(0,now-lastTick);
            lastTick=now;
            if(remaining<=0)Dispose();
            else if(!Hovered)Invalidate();
        }

        public static void Display(Form owner,string text)
        {
            var card=current??=new WarnCard();
            card.Detail=text;
            card.Text=owner.Text+" · 操作提示";
            card.AccessibleName=card.Text+"，"+text;
            var work=Screen.FromHandle(owner.Handle).WorkingArea;
            var area=Rectangle.Intersect(work,owner.RectangleToScreen(owner.ClientRectangle));
            if(area.Width<320||area.Height<180)area=work;
            int w=Math.Min(card.S(440),area.Width-20);
            using var font=BrandTheme.UiFont(10);
            using var g=card.CreateGraphics();
            g.TextRenderingHint=CardHint;
            using var format=BodyFormat();
            int lines=(int)Math.Ceiling(g.MeasureString(card.detailText.Layout,font,card.DetailWidth(w),format).Height);
            int h=Math.Min(area.Height-20,Math.Clamp(lines+card.S(88),card.S(118),card.S(300)));
            card.SetBoundsNoActivate(area.Left+(area.Width-w)/2,area.Top+Math.Min(card.S(54),area.Height-h-10),w,h);
            BrandTheme.RoundWindow(card,card.S(14));
            card.remaining=7000;
            card.lastTick=Environment.TickCount64;
            card.ShowNoActivate();
            card.Invalidate();
            card.timer.Start();
        }

        protected override void Dispose(bool disposing)
        {
            if(disposing){
                if(current==this)current=null;
                timer.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    internal static void RefreshNotificationCards()
    {
        WarnCard.RefreshTheme();
        foreach (var card in UnreadCard.Open) card.RefreshAppearance();
        foreach (var card in ReplyCard.Open) card.RefreshAppearance();
    }
}
