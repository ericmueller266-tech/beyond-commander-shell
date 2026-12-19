namespace BeyondShell;

// Run the production cards on an STA thread with an isolated workspace.
internal static partial class Core
{
    const string SdType = "desktop";
    sealed class Tab
    {
        public int id, unread, signalWebPort;
        public string key, name, type;
        public bool unreadInitialized;
        public Dictionary<int,int> signalCounts = new();
    }
    static readonly List<Tab> tabs = new();
    static readonly HashSet<string> muted = new();
    static readonly TestConfig config = new();
    class TestConfig { public HashSet<string> mutedBrowsers => muted; }
    static readonly LockState appLock = new();
    class LockState { public bool Locked; }
    static bool hidden, quitting = false;
    static Tab current;
    static Tab activeTab() => current;
    static bool away() => hidden;
    static string dispName(string key, string name) => name;
    static Bitmap cardWallpaper;
    static readonly Host mainWin = new();
    class Host { public string DisplayName = "工作台"; public Icon Icon = SystemIcons.Information; }
    static class ReplyCard {
        public static readonly List<NotificationCard> Open = new();
        public static void Stack()
        {
            // Keep the real cursor outside the test window during timed assertions.
            foreach (var card in UnreadCard.Open)
                card.Location = new Point(Cursor.Position.X + 30, Cursor.Position.Y + 30);
        }
    }
    static class workspaceTray { public static void Restore() => hidden = false; }
    static void sendSelection() {}
    static void select(int id, bool user, Action publish)
    {
        current = tabs.Single(t => t.id == id);
        UnreadCard.Dismiss(current);
    }

    sealed class PreviewCard : NotificationCard
    {
        protected override float Remaining => Text.EndsWith("新消息") ? 0.68f : 0;
        public PreviewCard(bool reply, string heading, string detail) : base(reply)
        {
            Heading = heading;
            Detail = detail;
            RefreshAppearance();
        }
        protected override void OpenTarget() {}
    }

    static void Preview(string path)
    {
        mainWin.DisplayName = "远航工作台";
        using var icon = new Icon("app.ico");
        mainWin.Icon = icon;
        using var message = new PreviewCard(false, "新加坡 · 客服 02", "有 3 条新消息（共 12 条未读）· 点击切换");
        using var reply = new PreviewCard(true, "Signal · 陈先生", "点击回到会话");
        int w = message.Width, h = message.Height;
        using var output = new Bitmap((w+48)*2, 2*h+60);
        using var g = Graphics.FromImage(output);
        for (int i = 0; i < 2; i++) {
            BrandTheme.Mode = i == 0 ? "light" : "dark";
            using var bg = new SolidBrush(i == 0 ? Color.FromArgb(221,230,244) : Color.FromArgb(5,10,23));
            g.FillRectangle(bg, i*(w+48), 0, w+48, output.Height);
            int y = 24;
            foreach (var card in new[] {message,reply}) {
                using var bitmap = new Bitmap(w,h);
                card.DrawToBitmap(bitmap, card.ClientRectangle);
                g.DrawImageUnscaled(bitmap, i*(w+48)+24, y);
                y += h+12;
            }
        }
        output.Save(path, System.Drawing.Imaging.ImageFormat.Png);
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length > 0) { Preview(args[0]); return; }
        BrandTheme.ModeSource = () => "light";
        BrandTheme.AppIcon = SystemIcons.Application;
        BrandTheme.Logger = Console.WriteLine;
        var cards = UnreadCard.Open;
        Tab Add(string key) {
            var t = new Tab { id = tabs.Count, key = key, name = key, type = "browser" };
            tabs.Add(t);
            return t;
        }
        void Check(bool ok, string test) {
            if (!ok) throw new Exception(test);
            Console.WriteLine("PASS " + test);
        }
        var a = Add("A");
        ConfirmUnread(a, 7, new());
        Check(cards.Count == 0, "first nonzero sample");
        current = a;
        ConfirmUnread(a, 8, new());
        Check(cards.Count == 0, "visible current account");
        hidden = true;
        ConfirmUnread(a, 9, new());
        var first = cards.Single();
        Check(first.Visible && !first.ShowInTaskbar && first.TopMost, "tray/minimized");
        ConfirmUnread(a, 11, new());
        Check(cards.Single() == first && first.AccessibleName.Contains("3 条新消息"), "merge");
        using var preview = new Bitmap(first.Width, first.Height);
        int Background() {
            RefreshNotificationCards();
            first.DrawToBitmap(preview, first.ClientRectangle);
            return preview.GetPixel(12, 6).ToArgb();
        }
        BrandTheme.Mode = "light";
        int gradient = Background();
        mainWin.DisplayName = "一线客服";
        mainWin.Icon = SystemIcons.Warning;
        cardWallpaper = new Bitmap(8, 8);
        using (var g = Graphics.FromImage(cardWallpaper)) g.Clear(Color.Red);
        int light = Background();
        Check(first.Text == "一线客服 · 新消息" && light != gradient, "brand and wallpaper refresh");
        BrandTheme.Mode = "dark";
        Check(Color.FromArgb(Background()).GetBrightness() < Color.FromArgb(light).GetBrightness(), "dark overlay");
        cardWallpaper.Dispose();
        cardWallpaper = null;
        BrandTheme.Mode = "light";
        Check(Background() == gradient, "clear wallpaper restores gradient");
        select(a.id, true, sendSelection);
        Check(first.IsDisposed && cards.Count == 0, "selection");
        muted.Add(a.key);
        ConfirmUnread(a, 12, new());
        Check(cards.Count == 0, "mute");
        muted.Clear();
        ConfirmUnread(a, 13, new());
        appLock.Locked = true;
        UnreadCard.Dismiss();
        ConfirmUnread(a, 14, new());
        Check(cards.Count == 0, "lock hides and suppresses");
        appLock.Locked = false;
        var desktop = Add("Signal");
        desktop.type = SdType;
        desktop.signalWebPort = 8123;
        var web = Add("web");
        ConfirmUnread(desktop, 0, new());
        ConfirmUnread(web, 0, new() { [8123] = 0 });
        ConfirmUnread(web, 1, new() { [8123] = 1 });
        Check(cards.Count == 1, "first increase after zero baseline");
        cards.Single().Dispose();
        ConfirmUnread(desktop, 1, new());
        Check(cards.Count == 0, "mirror after dismissal");
        ConfirmUnread(desktop, 2, new());
        ConfirmUnread(desktop, 0, new());
        Check(cards.Count == 0, "zero unread");
        current = desktop;
        hidden = false;
        ConfirmUnread(web, 2, new() { [8123] = 1 });
        Check(cards.Count == 1, "unrelated browser message while desktop visible");
        void Pump(int ms) {
            long end = Environment.TickCount64 + ms;
            while (Environment.TickCount64 < end) {
                Application.DoEvents();
                Thread.Sleep(10);
            }
        }
        Pump(2000);
        ConfirmUnread(web, 3, new() { [8123] = 1 });
        Pump(3400);
        Check(cards.Count == 1, "expiry reset");
        var timed = cards.Single();
        void Mouse(string method) => typeof(NotificationCard)
            .GetMethod(method, System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
            .Invoke(timed, new object[] { EventArgs.Empty });
        Mouse("OnMouseEnter");
        Pump(2000);
        Check(cards.Count == 1, "hover pauses countdown");
        Mouse("OnMouseLeave");
        Pump(2000);
        Check(cards.Count == 0, "auto close");
        for (int i = 0; i < 5; i++) {
            var t = Add(i.ToString());
            ConfirmUnread(t, 0, new());
            ConfirmUnread(t, 1, new());
        }
        Check(cards.Count == 4, "limit");
        UnreadCard.Dismiss();
    }
}
