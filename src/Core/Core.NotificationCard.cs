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
        protected string Heading, Detail;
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
            int lines=TextRenderer.MeasureText(text,font,new Size(w-card.S(26),int.MaxValue),
                TextFormatFlags.NoPrefix|TextFormatFlags.WordBreak).Height;
            int h=Math.Min(area.Height-20,Math.Clamp(lines+card.S(88),card.S(118),card.S(300)));
            card.SetBoundsNoActivate(area.Left+(area.Width-w)/2,area.Top+Math.Min(card.S(54),area.Height-h-10),w,h);
            BrandTheme.RoundWindow(card,card.S(9));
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
