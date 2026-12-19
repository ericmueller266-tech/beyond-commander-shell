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
    static class ReplyCard { public static void Stack() {} }
    static class workspaceTray { public static void Restore() => hidden = false; }
    static void sendSelection() {}
    static void select(int id, bool user, Action publish)
    {
        current = tabs.Single(t => t.id == id);
        UnreadCard.Dismiss(current);
    }

    [STAThread]
    static void Main()
    {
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
        Check(cards.Single() == first && first.Controls.Cast<Control>().Any(c => c.Text.Contains("3 条新消息")), "merge");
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
        Pump(1900);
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
