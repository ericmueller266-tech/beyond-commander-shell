namespace BeyondShell;

internal static partial class Core
{
    static int UniqueUnread(IEnumerable<Tab> visible)
    {
        var shared=new Dictionary<int,int>();
        int total=0;
        foreach(var t in visible){
            if(t.type==SdType && t.signalWebPort>1024){
                shared[t.signalWebPort]=Math.Max(shared.GetValueOrDefault(t.signalWebPort),t.unread);
                continue;
            }
            total+=t.unread;
            foreach(var pair in t.signalCounts){
                total-=pair.Value;
                shared[pair.Key]=Math.Max(shared.GetValueOrDefault(pair.Key),pair.Value);
            }
        }
        return total+shared.Values.Sum();
    }

    // Compare the same set before and after a confirmed sample. A mirrored
    // Signal count can increase locally without increasing the account total.
    static void ConfirmUnread(Tab t, int count, Dictionary<int,int> signals)
    {
        int delta = t.unreadInitialized ? count - t.unread : 0;
        t.unreadInitialized = true;
        int before = delta > 0 ? UniqueUnread(tabs) : 0;
        int port = t.type == SdType ? t.signalWebPort : 0;
        if (delta > 0 && port == 0 && count - signals.Values.Sum() == t.unread - t.signalCounts.Values.Sum())
            port = signals.FirstOrDefault(p => p.Value - t.signalCounts.GetValueOrDefault(p.Key) == delta).Key;
        t.signalCounts = signals;
        t.unread = count;
        if (delta > 0) delta = Math.Min(delta, UniqueUnread(tabs) - before);
        UnreadCard.Update(t, delta, port);
    }

    sealed class UnreadCard : Form
    {
        public static readonly List<UnreadCard> Open = new();
        readonly Tab tab;
        readonly Label message;
        readonly System.Windows.Forms.Timer expiry = new() { Interval = 5000 };
        int added, signalPort;

        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams {
            get { var cp = base.CreateParams; cp.ExStyle |= 0x08000080; return cp; }
        }

        static bool ShowsSignal(Tab t, int port) => port > 1024 && t != null &&
            (t.type == SdType ? t.signalWebPort == port : t.signalCounts.ContainsKey(port));
        public static void Dismiss(Tab selected = null)
        {
            foreach (var card in Open.ToArray())
                if (selected == null || card.tab == selected || ShowsSignal(selected, card.signalPort)) card.Dispose();
        }

        public static void Prune()
        {
            foreach (var card in Open.ToArray())
                if (!tabs.Contains(card.tab) || config.mutedBrowsers.Contains(card.tab.key))
                    card.Dispose();
        }

        public static void Update(Tab t, int delta, int port)
        {
            if (quitting || appLock?.Locked == true) { Dismiss(); return; }
            if (t.unread == 0 || (t == activeTab() && !away())) { Dismiss(t); return; }
            if (ShowsSignal(activeTab(), port) && !away()) return;
            if (config.mutedBrowsers.Contains(t.key)) return;
            var card = Open.FirstOrDefault(c => c.tab == t || (port > 1024 && c.signalPort == port));
            if (delta <= 0) {
                if (card?.tab == t) card.Render(0, t.unread);
                return;
            }
            if (card == null) {
                if (Open.Count >= 4) Open[0].Dispose();
                card = new UnreadCard(t);
                Open.Add(card);
                ReplyCard.Stack();
            }
            card.signalPort = port;
            card.Render(delta, t.unread);
            if (!card.Visible) card.Show();
            card.expiry.Stop();
            card.expiry.Start();
        }

        void Render(int delta, int total)
        {
            added = Math.Min(total, added + delta);
            message.Text = $"有 {added} 条新消息（共 {total} 条未读）· 点击切换";
        }

        UnreadCard(Tab t)
        {
            tab = t;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            BackColor = Color.FromArgb(36,104,222);
            ClientSize = new Size(332,88);
            Padding = new Padding(2);
            Cursor = Cursors.Hand;
            Label Line(string text) => new Label {
                Text = text, AutoEllipsis = true, UseMnemonic = false,
                Dock = DockStyle.Top, Height = 42, Padding = new Padding(12,0,6,0),
                TextAlign = ContentAlignment.MiddleLeft, BackColor = Color.FromArgb(242,247,255),
                ForeColor = Color.FromArgb(20,47,95)
            };
            message = Line("");
            Controls.Add(message);
            Controls.Add(Line(dispName(t.key,t.name)));
            MouseClick += ClickCard;
            foreach (Control control in Controls) control.MouseClick += ClickCard;
            expiry.Tick += (_,_) => Dispose();
        }

        void ClickCard(object sender, MouseEventArgs e)
        {
            Dispose();
            if (e.Button != MouseButtons.Left || quitting || appLock?.Locked == true || !tabs.Contains(tab)) return;
            if (away()) workspaceTray.Restore();
            select(tab.id, true, sendSelection);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && Open.Remove(this)) {
                expiry.Dispose();
                ReplyCard.Stack();
            }
            base.Dispose(disposing);
        }
    }
}
