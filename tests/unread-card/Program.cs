using System.Text.Json.Nodes;

namespace BeyondShell;

internal static class Log { public static void Write(string message) => Console.WriteLine(message); }

// Run the production cards on an STA thread with an isolated workspace.
internal static partial class Core
{
    const string SdType = "desktop";
    sealed class Tab
    {
        public nint hwnd=1;
        public bool OwnsWindow=>hwnd!=0;
        public int id, unread, signalWebPort;
        public long unreadRevision;
        public string key, name, type;
        public bool unreadInitialized;
        public UnreadSources unreadSources;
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
            if (request.Method != HttpMethod.Get || request.RequestUri.AbsoluteUri != "http://127.0.0.1:8123/api/conversations?notePreviews=1")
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
    class Host : Form
    {
        public Host() { Icon=SystemIcons.Information; }
        public string DisplayName = "工作台";
        public bool IsDestroyed => IsDisposed;
        public bool IsMinimized => WindowState==FormWindowState.Minimized;
        public void Send(string channel,object data) => throw new NotSupportedException(channel);
    }
    static bool modalOverlay => false;
    static bool overlay => appLock.Locked;
    static void log(params object[] args) { }
    // Use the production ReplyCard and Stack. No real page or CDP calls in this test.
    static nint hostHwnd;
    static long selectionEpoch;
    static readonly Dictionary<string,PatchPage> sdLinks = new();
    sealed class PatchPage {
        public int ctx => 1;
        public bool green => false;
        public string sid => null;
        public int[] signalWorlds => [];
        public PatchPage cdp => this;
        public bool Closed => false;
        public Task<JsonNode> Send(string method,object args,int timeout,string sid=null) => throw new NotSupportedException();
    }
    static class Js
    {
        public static SynchronizationContext Ui => SynchronizationContext.Current;
        public static void Post(Action action) => mainWin.BeginInvoke(action);
        public static void Fire(Task task) => task.GetAwaiter().GetResult();
    }
    static class J {
        public static string Str(JsonNode n) => n?.ToString();
        public static JsonNode At(JsonNode n,string key,string field) => n?[key]?[field];
        public static bool IsTrue(JsonNode n) => n?.ToString()=="true";
        public static JsonNode Get(JsonNode n,string key) => n?[key];
        public static string S(JsonNode n,string key) => Str(n?[key]);
    }
    static bool sessionAlive(PatchPage page) => true;
    static readonly HashSet<string> sdChanging=new();
    static bool SdAlive(string key,PatchPage page) => sdLinks.GetValueOrDefault(key)==page&&!page.Closed;
    static int previewReads;
    static Task<JsonNode> desktopResponse;
    static Task<JsonNode> patchEval(PatchPage page,string expr,int timeout){
        if(desktopResponse==null)return Task.FromResult<JsonNode>(null);
        previewReads++;
        return timeout==1200&&expr.Contains("__unread-indicator")?desktopResponse:Task.FromResult<JsonNode>(null);
    }
    static void toast(string message,string kind) => throw new InvalidOperationException(message);
    static class workspaceTray { public static void Restore() => hidden = false; }
    static void sendSelection() {}
    static void select(int id, bool user, Action publish)
    {
        selectionEpoch++;
        current = tabs.Single(t => t.id == id);
        UnreadCard.Dismiss(current);
    }

    sealed class PreviewCard : NotificationCard
    {
        protected override float Remaining => Text.EndsWith("新消息") ? 0.68f : 0;
        public PreviewCard(bool reply, string heading, string detail) : base(reply)
        {
            if(!reply)UnreadTotal=12;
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
        using var message = new PreviewCard(false, "新加坡 · 客服 02", "Sam · I just dropped off the documents and will reply after the meeting this afternoon. Could you check the last page?");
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

    static void CheckMutedMirrors()
    {
        foreach(bool desktopFirst in new[]{true,false})
        foreach(int muteMask in new[]{1,2,3,0}) {
            var desktop=new Tab{key="signal:test",type=SdType,signalWebPort=8123};
            var web=new Tab{key="chrome:test",type="browser"};
            tabs.Add(desktop);tabs.Add(web);
            if((muteMask&1)!=0)muted.Add(desktop.key);
            if((muteMask&2)!=0)muted.Add(web.key);
            int before=bridge.Calls;
            void Sample(Tab t,int count) => ApplyUnreadSample(t,count,
                t==web ? new(){[8123]=count} : new(),Environment.TickCount64,null);
            Sample(desktop,0);Sample(web,0);
            Sample(desktopFirst?desktop:web,1);
            Sample(desktopFirst?web:desktop,1);
            int expected=muteMask==3?0:1;
            if(UnreadCard.Open.Count!=expected || bridge.Calls-before!=expected ||
                NotificationUnread()!=expected || UniqueUnread(tabs)!=1)
                throw new Exception($"Signal mirror notification mismatch desktopFirst={desktopFirst}, muteMask={muteMask}");
            UnreadCard.Dismiss();
            muted.Clear();
            Sample(desktop,1);Sample(web,1);
            if(UnreadCard.Open.Count!=0 || bridge.Calls-before!=expected)throw new Exception("unmute replayed old unread");
            tabs.Clear();
        }
        bridge.Calls=0;
        Console.WriteLine("PASS Signal mute and mirrored sample ordering");
    }

    static void CheckBalancedSources()
    {
        var tab = new Tab();
        var pages = new UnreadSources();
        var site = new Uri("https://voice.google.com/");
        bool Sample(int a, int b, long at) {
            pages.Begin();
            if (a > 0) pages.Record("A", a, site);
            if (b > 0) pages.Record("B", b, site);
            return ApplyUnreadSample(tab, a + b, new(), at, pages);
        }
        if (!Sample(1, 0, 100) || Sample(0, 1, 200) ||
            !Sample(1, 1, 300) || pages.Candidate != "A")
            throw new Exception("Wrong page after an unchanged unread total");
        if (Sample(1, 0, 400) || tab.pendingDecrease == null || Sample(0, 2, 500) ||
            tab.pendingDecrease != null || !Sample(1, 2, 600) || pages.Candidate != "A")
            throw new Exception("Wrong page after a rejected unread decrease");
        Console.WriteLine("PASS unread preview follows per-page changes at a stable total");
    }

    static void CheckPreviewSource()
    {
        var pages = new UnreadSources();
        var tab = new Tab { key = "source", name = "source", unreadSources = pages };
        var site = new Uri("https://voice.google.com/");
        void Sample(int a, int b, Func<Task<UnreadPreview>> read = null)
        {
            pages.Begin();
            pages.Record("A", a, site);
            pages.Record("B", b, site);
            ApplyUnreadSample(tab, a + b, new(), 100, pages, read);
        }
        tabs.Add(tab);
        try
        {
            Sample(0, 0);
            Sample(1, 0, () => Task.FromResult(new UnreadPreview("甲", "第一页")));
            var card = UnreadCard.Open.Single();
            if (!card.AccessibleName.EndsWith("甲：第一页")) throw new Exception("未取得首个页面摘要");
            Sample(1, 1, () => throw new TimeoutException());
            if (!card.AccessibleName.EndsWith("共 2 条未读）· 点击切换")) throw new Exception("新页面读取失败沿用了旧页面的消息摘要");
            Sample(1, 2, () => Task.FromResult(new UnreadPreview("乙", "第二页")));
            Sample(1, 3, () => throw new TimeoutException());
            if (!card.AccessibleName.EndsWith("乙：第二页")) throw new Exception("同一页面读取失败丢失已知摘要");
            Sample(2, 4);
            if (!card.AccessibleName.EndsWith("共 6 条未读）· 点击切换")) throw new Exception("多个页面同时增加未读时误用旧摘要");
            Console.WriteLine("PASS unread cards retain previews only for the same source page");
        }
        finally { UnreadCard.Dismiss(tab); tabs.Remove(tab); }
    }

    sealed class PositionProbe : NativeWindow, IDisposable
    {
        public int Requests;
        public PositionProbe(Form window) => AssignHandle(window.Handle);
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0046) Requests++; // WM_WINDOWPOSCHANGING
            base.WndProc(ref m);
        }
        public void Dispose() => ReleaseHandle();
    }

    static void CheckStackMoves()
    {
        var tab = new Tab { key = "layout", name = "layout" };
        tabs.Add(tab);
        try {
            ConfirmUnread(tab, 0, new());
            ConfirmUnread(tab, 1, new());
            ReplyCard.Update(new PatchPage(), tab, "layout", "fixture", false);
            var reply = ReplyCard.Open.Single();
            var previous = reply.Bounds;
            using var fixedWindow = new PositionProbe(UnreadCard.Open.Single());
            using var movedWindow = new PositionProbe(reply);
            ReplyCard.Stack();
            if (fixedWindow.Requests != 0 || movedWindow.Requests != 0)
                throw new Exception("Repeated SetWindowPos for stationary cards");
            reply.SetBoundsNoActivate(reply.Left - 5, reply.Top - 5, reply.Width, reply.Height);
            if (reply.Bounds == previous) throw new Exception("Failed to offset the reply");
            movedWindow.Requests = 0;
            ReplyCard.Stack();
            if (reply.Bounds != previous || movedWindow.Requests == 0 || fixedWindow.Requests != 0)
                throw new Exception("Stack must move only the misplaced card");
            Console.WriteLine("PASS only displaced cards receive native positioning requests");
        }
        finally {
            foreach (var card in ReplyCard.Open.ToList()) card.Dispose();
            UnreadCard.Dismiss(tab);
            tabs.Remove(tab);
        }
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length > 0) { Preview(args[0]); return; }
        RunOnUi(CheckCards);
    }

    static void RunOnUi(Action verify)
    {
        // 单独调用 DoEvents 会在退出最外层消息循环时卸载 WinForms 同步上下文，
        // 让异步预览在线程池修改窗口。与宿主一样保留外层循环，测试失败也要传回入口。
        Control.CheckForIllegalCrossThreadCalls = true;
        var result = new TaskCompletionSource();
        _ = mainWin.Handle;
        mainWin.BeginInvoke(() => {
            try { verify(); result.SetResult(); }
            catch (Exception error) { result.SetException(error); }
            finally { Application.ExitThread(); }
        });
        Application.Run();
        if (!result.Task.IsCompleted) throw new Exception("Notification message loop exited early");
        result.Task.GetAwaiter().GetResult();
    }

    static void CheckCards()
    {
        BrandTheme.ModeSource = () => "light";
        BrandTheme.AppIcon = SystemIcons.Application;
        BrandTheme.Logger = Console.WriteLine;
        Check(UnreadCard.TakeChime(100) && !UnreadCard.TakeChime(2099) && UnreadCard.TakeChime(2100), "burst chime");
        CheckMutedMirrors();
        CheckBalancedSources();
        CheckPreviewSource();
        CheckStackMoves();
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
        using var host = new Form { Text="Notification focus test", ShowInTaskbar=false, Size=new Size(320,100) };
        var editor = new TextBox { Dock=DockStyle.Top };
        host.Controls.Add(editor);
        host.Show();
        hostHwnd=host.Handle;
        // Wait for initial foreground negotiation before starting the assertions.
        // Never reactivate the host once a notification has been created.
        for(int i=0;i<10 && (W.GetForegroundWindow()!=hostHwnd || !editor.Focused);i++) {
            W.SetForegroundWindow(hostHwnd);
            host.Activate();
            editor.Focus();
            Pump(50);
        }
        bool lostFocus=false;
        editor.LostFocus+=(_,_)=>lostFocus=true;
        void AssertFocus(string stage) {
            Application.DoEvents();
            Check(!lostFocus && W.GetForegroundWindow()==hostHwnd && W.GetFocus()==editor.Handle && editor.Focused, stage);
        }
        AssertFocus("host has foreground and editor focus");
        Check(SynchronizationContext.Current is WindowsFormsSynchronizationContext,
            "UI context survives foreground negotiation");
        var target = Add("focus");
        ConfirmUnread(target,0,new());
        var delayed = new TaskCompletionSource<UnreadPreview>(TaskCreationOptions.RunContinuationsAsynchronously);
        ConfirmUnread(target,1,new(),()=>delayed.Task);
        var notice = cards.Single();
        int initialHeight=notice.Height;
        void PassiveWindow(NotificationCard card) {
            const int mask=0x08000088;
            var cp=(CreateParams)typeof(NotificationCard).GetProperty("CreateParams",
                System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic).GetValue(card);
            Check(card.IsShown && (cp.ExStyle & mask)==mask && (W.ExStyle(card.Handle)&mask)==mask &&
                W.SendMessageW(card.Handle,W.WM_MOUSEACTIVATE,hostHwnd,0)==3,"native non-activating topmost window");
        }
        PassiveWindow(notice);
        AssertFocus("popup preserves typing");
        var page = new PatchPage();
        ReplyCard.Update(page,target,"reply","陈",false);
        var reply = ReplyCard.Open.Single();
        PassiveWindow(reply);
        int firstTop=reply.Top;
        ReplyCard.Stack();
        AssertFocus("reply stack preserves typing");
        delayed.SetResult(new UnreadPreview("陈",new string('新',100)));
        for(int i=0;i<50 && notice.Height==initialHeight;i++)Pump(10);
        Check(notice.Height>initialHeight && reply.Top<firstTop && reply.Bottom<notice.Top,"async two-line resize restacks reply");
        Check(firstTop-reply.Top==notice.Height-initialHeight && notice.Top-reply.Bottom==10,
            "reply follows full preview height change without a stale gap");
        AssertFocus("resize preserves typing");
        ConfirmUnread(target,2,new(),()=>Task.FromResult(new UnreadPreview("陈","收到")));
        Check(notice.Height==initialHeight && reply.Top==firstTop, "single-line preview restores stack");
        AssertFocus("shrink preserves typing");
        appLock.Locked=true;
        ReplyCard.HideForLock();
        Check(!reply.IsShown,"lock hides reminder");
        AssertFocus("hide preserves typing");
        appLock.Locked=false;
        reply.ShowNoActivate();
        Check(reply.IsShown,"unlock restores reminder");
        AssertFocus("reshow preserves typing");
        reply.Dispose();
        AssertFocus("reply disposal preserves typing");
        void ClickCard(NotificationCard card, MouseButtons button,int x,int move=0) {
            // WinForms hit-tests the screen point on mouse-up. Avoid the notification
            // area, where an unrelated system toast can cover the test window.
            var area=Screen.FromHandle(hostHwnd).WorkingArea;
            card.SetBoundsNoActivate(area.Left+(area.Width-card.Width)/2,area.Top+40,card.Width,card.Height);
            uint down=button==MouseButtons.Left ? 0x0201u : 0x0204u;
            nint point=(12 << 16) | x;
            W.SendMessageW(card.Handle,down,button==MouseButtons.Left ? 1 : 2,point);
            AssertFocus("mouse down preserves typing");
            if(move!=0)W.SendMessageW(card.Handle,0x0200,1,point+move);
            W.SendMessageW(card.Handle,down+1,0,point+move);
        }
        ClickCard(notice,MouseButtons.Left,notice.Width-12);
        Check(notice.IsDisposed && current==null,"close button does not select a tab");
        AssertFocus("close preserves typing");
        ConfirmUnread(target,3,new());
        ClickCard(cards.Single(),MouseButtons.Right,50);
        Check(cards.Count==0 && current==null,"right click only dismisses");
        AssertFocus("right click preserves typing");
        ConfirmUnread(target,4,new());
        ClickCard(cards.Single(),MouseButtons.Left,50,32);
        Check(cards.Count==1 && current==null,"short drag does not select");
        ClickCard(cards.Single(),MouseButtons.Left,50,cards.Single().Width/2);
        Check(cards.Count==0 && current==null,"swipe dismisses without opening");
        AssertFocus("swipe preserves typing");
        ConfirmUnread(target,5,new());
        ClickCard(cards.Single(),MouseButtons.Left,50);
        Check(cards.Count==0 && current==target && selectionEpoch==1,"left body click opens target");
        current=null;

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
        foreach (var glyph in new[]{"🥹","👍🏽","👨‍👩‍👧‍👦","🇩🇪","1️⃣","❤️"})
        {
            var cut = new UnreadPreview(new string('a',25-glyph.Length)+glyph,new string('b',121-glyph.Length)+glyph);
            Check(cut.Sender == new string('a',25-glyph.Length) && cut.Snippet == new string('b',121-glyph.Length), "no partial emoji in truncated preview");
            var fit = new UnreadPreview("",new string('x',120-glyph.Length)+glyph+"!");
            Check(fit.Snippet.EndsWith(glyph,StringComparison.Ordinal),"keep complete final emoji");
        }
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
        Check(first.IsShown && !first.ShowInTaskbar && (W.ExStyle(first.Handle) & 8) != 0, "tray/minimized");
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
        Check(!bridge.Cancelled && cards.Single().IsShown, "card visible while bridge is pending");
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
        sdLinks[desktop.key]=new PatchPage();
        bridge.Response=null;
        int beforeDesktop=bridge.Calls;
        desktopResponse=Task.FromResult<JsonNode>(new JsonObject{["result"]=new JsonObject{["value"]=new JsonObject{
            ["sender"]=" 李\u202e先生 ",["snippet"]=" 今晚\n  见 "}}});
        ConfirmUnread(desktop,2,new());
        Check(bridge.Calls==beforeDesktop&&previewReads==1&&cards.Single().AccessibleName.EndsWith("李 先生：今晚 见"),"desktop CDP offline bridge and sanitization");
        UnreadCard.Dismiss();
        muted.Add(desktop.key);
        ConfirmUnread(desktop,3,new());
        muted.Remove(desktop.key);
        appLock.Locked=true;
        ConfirmUnread(desktop,4,new());
        appLock.Locked=false;
        Check(cards.Count==0&&previewReads==1,"desktop CDP muted and locked");
        var late=new TaskCompletionSource<JsonNode>();
        var previous=desktopResponse.Result;
        desktopResponse=late.Task;
        ConfirmUnread(desktop,5,new());
        sdLinks.Remove(desktop.key);
        late.SetResult(previous);
        Pump(50);
        Check(previewReads==2&&!cards.Single().AccessibleName.Contains("今晚"),"desktop CDP stale link discarded");
        desktopResponse=null;
        ConfirmUnread(desktop,0,new());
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
        // Keep the real cursor away during the synthetic hover/expiry sequence.
        void MoveAwayFromCursor(NotificationCard card) =>
            card.SetBoundsNoActivate(Cursor.Position.X + 30, Cursor.Position.Y + 30,card.Width,card.Height);
        MoveAwayFromCursor(cards.Single());
        Pump(3000);
        ConfirmUnread(web, 3, new() { [8123] = 1 });
        MoveAwayFromCursor(cards.Single());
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
        // Compare the actual timer dispatch, not unrelated desktop activity during the wait.
        long deadline = Environment.TickCount64 + 3200;
        while (!timed.IsDisposed && Environment.TickCount64 < deadline) {
            Thread.Sleep(10);
            var foreground = W.GetForegroundWindow();
            var focus = W.GetFocus();
            Application.DoEvents();
            if (timed.IsDisposed)
                Check(foreground == W.GetForegroundWindow() && focus == W.GetFocus(), "expiry preserves focus");
        }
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
