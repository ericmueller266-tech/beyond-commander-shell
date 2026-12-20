namespace BeyondShell;

// Run the production cards on an STA thread with an isolated workspace.
internal static partial class Core
{
    const string SdType = "desktop";
    sealed class Tab
    {
        public int id, unread, signalWebPort;
        public long unreadRevision;
        public string key, name, type;
        public bool unreadInitialized;
        public (int count, Dictionary<int,int> signals, long at)? pendingDecrease;
        public Dictionary<int,int> signalCounts = new();
    }
    sealed class BridgeHandler : HttpMessageHandler
    {
        public int Calls;
        public bool Cancelled;
        public string Response;
        public TaskCompletionSource<bool> Gate;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++;
            if (request.Method != HttpMethod.Get || request.RequestUri.AbsoluteUri != "http://127.0.0.1:8123/api/conversations")
                throw new InvalidOperationException("unexpected Signal request");
            if (Response == null) throw new HttpRequestException("offline");
            if (Gate != null) {
                try { await Gate.Task.WaitAsync(token); }
                catch (OperationCanceledException) { Cancelled = true; throw; }
            }
            return new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(Response) };
        }
    }
    static readonly BridgeHandler bridge = new();
    static readonly HttpClient httpLocal = new(bridge);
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
        var browser = Add("baseline");
        var sources = new UnreadSources();
        var site = new Uri("https://voice.google.com/");
        bool Sample(int aCount, int bCount, long at) {
            sources.Begin();
            if (aCount > 0) sources.Record("A", aCount, site);
            sources.Record("B", bCount, site);
            return ApplyUnreadSample(browser, aCount + bCount, new(), at, sources);
        }
        Check(Sample(4, 1, 100) && !Sample(0, 1, 200) && browser.pendingDecrease != null &&
            Sample(4, 2, 300) && sources.Candidate == "B", "deferred decrease preserves single preview candidate");
        UnreadCard.Dismiss();

        int reads = 0;
        Task<UnreadPreview> Read() {
            reads++;
            return Task.FromResult(new UnreadPreview("  小\t李 ", "你好\r\n  世界"));
        }
        var clean = new UnreadPreview(new string('李',23)+"😊", new string('文',150));
        Check(clean.Sender.Length == 23 && clean.Snippet.Length == 120, "bounded text and intact surrogate pairs");
        var sample = Add("客服");
        ConfirmUnread(sample, 0, new(), Read);
        ConfirmUnread(sample, 1, new(), () => Task.FromResult(new UnreadPreview(" ", "\n")));
        var live = cards.Single();
        Check(live.Text == "工作台 · 新消息" && live.AccessibleName.EndsWith("有 1 条新消息（共 1 条未读）· 点击切换"), "blank fallback");
        ConfirmUnread(sample, 2, new(), Read);
        Check(reads == 1 && live.AccessibleName.EndsWith("，客服，小 李：你好 世界"), "sender and snippet");
        ConfirmUnread(sample, 3, new(), () => Task.FromResult(new UnreadPreview(null, "最新正文")));
        Check(cards.Single() == live && live.Text.EndsWith("（共 3 条未读）") && live.AccessibleName.EndsWith("，最新正文"), "snippet update");
        ConfirmUnread(sample, 4, new(), () => Task.FromResult(new UnreadPreview("陈", "")));
        ConfirmUnread(sample, 5, new(), () => throw new TimeoutException());
        ConfirmUnread(sample, 5, new(), Read);
        Check(reads == 1 && live.AccessibleName.EndsWith("陈 发来新消息 · 点击切换") && live.Text.Contains("共 5 条"), "sender retained on failure and stable count");
        var slow = new TaskCompletionSource<UnreadPreview>();
        ConfirmUnread(sample, 6, new(), () => slow.Task);
        int compact = live.Height;
        ConfirmUnread(sample, 7, new(), () => Task.FromResult(clean));
        slow.SetResult(new UnreadPreview("过期", "消息"));
        Application.DoEvents();
        Check(live.Height > compact && live.AccessibleName.EndsWith(clean.Detail), "two lines and stale result ignored");
        ConfirmUnread(sample, 0, new(), Read);
        var a = Add("A");
        ConfirmUnread(a, 7, new());
        Check(cards.Count == 0, "first nonzero sample");
        current = a;
        ConfirmUnread(a, 8, new(), Read);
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
        Check(first.Text == "一线客服 · 新消息（共 11 条未读）" && light != gradient, "brand and wallpaper refresh");
        BrandTheme.Mode = "dark";
        Check(Color.FromArgb(Background()).GetBrightness() < Color.FromArgb(light).GetBrightness(), "dark overlay");
        cardWallpaper.Dispose();
        cardWallpaper = null;
        BrandTheme.Mode = "light";
        Check(Background() == gradient, "clear wallpaper restores gradient");
        select(a.id, true, sendSelection);
        Check(first.IsDisposed && cards.Count == 0, "selection");
        muted.Add(a.key);
        ConfirmUnread(a, 12, new(), Read);
        Check(cards.Count == 0, "mute");
        muted.Clear();
        ConfirmUnread(a, 13, new());
        appLock.Locked = true;
        UnreadCard.Dismiss();
        ConfirmUnread(a, 14, new(), Read);
        Check(cards.Count == 0, "lock hides and suppresses");
        appLock.Locked = false;
        const string conversations = """
            {"conversations":[
              {"title":"置顶","unreadCount":3,"timestamp":100,"lastMessageText":"旧消息"},
              {"title":"已读","unreadCount":0,"timestamp":999},
              {"title":"归档","unreadCount":2,"timestamp":999,"isArchived":true},
              {"title":"屏蔽","unreadCount":1,"timestamp":999,"isBlocked":true},
              {"title":"李先生","unreadCount":1,"timestamp":300,"lastMessageText":"今晚见"},
              {"title":"上一个","unreadCount":1,"activeAt":200,"lastMessageText":"下午好"}
            ]}
            """;
        UnreadPreview Parse(string rows) {
            using var doc=System.Text.Json.JsonDocument.Parse("{\"conversations\":["+rows+"]}");
            return SignalPreviewFromList(doc.RootElement);
        }
        Check(Parse("""{"unreadCount":1,"note":"小周","title":"周","preview":"好"},{"unreadCount":1,"name":"后者"}""").Detail=="小周：好",
            "missing timestamps preserve list order and alias");
        Check(Parse("""{"unreadCount":1,"phone":"100","snippet":"旧"},{"unreadCount":1,"activeAt":20,"profileName":"小吴","lastMessage":"收到"}""").Detail=="小吴：收到",
            "activeAt and alternative fields");
        Check(Parse("""{"unreadCount":1,"title":"陈","lastMessageDeleted":true,"lastMessageText":"撤回"}""").Snippet=="",
            "deleted content not displayed");
        Check(Parse("")==default && !ValidSignalPreviewPort(1024) && !ValidSignalPreviewPort(7790) &&
            ValidSignalPreviewPort(65535) && !ValidSignalPreviewPort(65536),"empty list and port boundaries");
        var desktop = Add("Signal");
        desktop.type = SdType;
        desktop.signalWebPort = 8123;
        var web = Add("web");
        ConfirmUnread(desktop, 0, new());
        ConfirmUnread(web, 0, new() { [8123] = 0 });
        bridge.Response = conversations;
        void WaitForPreview() {
            long end = Environment.TickCount64 + 1100;
            while (!cards.Single().AccessibleName.EndsWith("李先生：今晚见") && Environment.TickCount64 < end) Pump(10);
        }
        ConfirmUnread(web, 1, new() { [8123] = 1 }, Read);
        WaitForPreview();
        Check(cards.Single().AccessibleName.EndsWith("李先生：今晚见") && bridge.Calls==1 && reads==1, "web uses bridge instead of DOM");
        cards.Single().Dispose();
        ConfirmUnread(desktop, 1, new());
        Check(cards.Count == 0 && bridge.Calls==1, "mirror after dismissal");
        ConfirmUnread(desktop, 2, new());
        ConfirmUnread(web, 2, new() { [8123] = 2 }, Read);
        WaitForPreview();
        Check(cards.Single().AccessibleName.EndsWith("，Signal，李先生：今晚见") && bridge.Calls==2 && reads==1,
            "desktop newest unread and mirror single fetch");
        cards.Single().Dispose();
        bridge.Response = null;
        ConfirmUnread(desktop, 3, new());
        Check(bridge.Calls==3 && cards.Single().AccessibleName.EndsWith("有 1 条新消息（共 3 条未读）· 点击切换"),"offline fallback");
        bridge.Response = "malformed";
        ConfirmUnread(desktop, 4, new());
        Pump(100);
        Check(cards.Single().AccessibleName.Contains("共 4 条未读）· 点击切换"),"invalid data fallback");
        bridge.Response = conversations;
        bridge.Gate = new();
        ConfirmUnread(desktop, 5, new());
        desktop.unreadRevision++;
        bridge.Gate.SetResult(true);
        Pump(150);
        Check(cards.Single().AccessibleName.Contains("共 5 条未读）· 点击切换"), "stale revision rejected");
        bridge.Gate = new();
        ConfirmUnread(desktop, 6, new());
        Check(!bridge.Cancelled && cards.Single().Visible, "card visible while bridge is pending");
        Pump(1500);
        Check(bridge.Cancelled && cards.Single().AccessibleName.Contains("共 6 条未读）· 点击切换") && desktop.unread==6,
            "timeout cancels request without losing count");
        bridge.Gate = new();
        ConfirmUnread(desktop, 7, new());
        desktop.signalWebPort = 8124;
        bridge.Gate.SetResult(true);
        Pump(150);
        Check(cards.Single().AccessibleName.EndsWith("共 7 条未读）· 点击切换"), "port change rejects old bridge result");
        bridge.Gate = null;
        desktop.signalWebPort = 8123;
        ConfirmUnread(web, 1, new() { [8123] = 1 });
        ConfirmUnread(desktop, 0, new());
        Check(cards.Count == 0, "zero unread");
        current = desktop;
        hidden = false;
        int beforeVisible = bridge.Calls;
        ConfirmUnread(web, 2, new() { [8123] = 2 });
        Check(cards.Count == 0 && bridge.Calls == beforeVisible, "visible desktop suppresses mirror fetch");
        ConfirmUnread(web, 1, new() { [8123] = 1 });
        ConfirmUnread(web, 2, new() { [8123] = 1 });
        Check(cards.Count == 1 && bridge.Calls == beforeVisible, "unrelated browser message while desktop visible");
        void Pump(int ms) {
            long end = Environment.TickCount64 + ms;
            while (Environment.TickCount64 < end) {
                Application.DoEvents();
                Thread.Sleep(10);
            }
        }
        Pump(3000);
        ConfirmUnread(web, 3, new() { [8123] = 1 });
        Pump(2400);
        Check(cards.Count == 1, "expiry reset");
        var timed = cards.Single();
        void Mouse(string method) => typeof(NotificationCard)
            .GetMethod(method, System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
            .Invoke(timed, new object[] { EventArgs.Empty });
        Mouse("OnMouseEnter");
        Pump(2000);
        Check(cards.Count == 1, "hover pauses countdown");
        Mouse("OnMouseLeave");
        Pump(3200);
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
