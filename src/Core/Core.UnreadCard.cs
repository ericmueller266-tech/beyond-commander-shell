namespace BeyondShell;

internal static partial class Core
{
    readonly record struct UnreadPreview
    {
        public string Sender { get; }
        public string Snippet { get; }
        public UnreadPreview(string sender, string snippet)
        {
            Sender = Clean(sender, 24);
            Snippet = Clean(snippet, 120);
        }

        static string Clean(string text, int limit)
        {
            var value = System.Text.RegularExpressions.Regex.Replace(text ?? "", @"[\s\p{Cc}\u202A-\u202E\u2066-\u2069]+", " ").Trim();
            if (value.Length <= limit) return value;
            if (char.IsHighSurrogate(value[limit-1])) limit--;
            return value[..limit].TrimEnd();
        }

        public string Detail => string.IsNullOrEmpty(Sender) ? Snippet :
            string.IsNullOrEmpty(Snippet) ? $"{Sender} 发来新消息 · 点击切换" : $"{Sender}：{Snippet}";
    }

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
    static void ConfirmUnread(Tab t, int count, Dictionary<int,int> signals, Func<Task<UnreadPreview>> read = null)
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
        if (config != null && tabs.Contains(t)) UnreadCard.Update(t, delta, port, read);
    }

    sealed class UnreadCard : NotificationCard
    {
        public static readonly List<UnreadCard> Open = new();
        readonly Tab tab;
        const int Lifetime = 5000;
        readonly System.Diagnostics.Stopwatch elapsed = new();
        readonly System.Windows.Forms.Timer expiry = new() { Interval = 40 };
        protected override float Remaining => Math.Max(0, 1f - elapsed.ElapsedMilliseconds / (float)Lifetime);

        protected override void HoverChanged()
        {
            if (Hovered) {
                elapsed.Stop();
                expiry.Stop();
            } else {
                elapsed.Start();
                expiry.Start();
            }
            base.HoverChanged();
        }
        int added, signalPort, generation;
        string preview;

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

        public static void Update(Tab t, int delta, int port, Func<Task<UnreadPreview>> read)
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
            card.elapsed.Reset();
            card.HoverChanged();
            int version = ++card.generation;
            if (read != null && t.type != SdType) _ = card.LoadPreview(read, version);
        }

        async Task LoadPreview(Func<Task<UnreadPreview>> read, int version)
        {
            UnreadPreview result;
            try { result = await read().WaitAsync(TimeSpan.FromMilliseconds(1200)); }
            catch { return; }
            if (IsDisposed || generation != version || string.IsNullOrEmpty(result.Detail)) return;
            preview = result.Detail;
            Detail = preview;
            RefreshAppearance();
        }

        void Render(int delta, int total)
        {
            added = Math.Min(total, added + delta);
            UnreadTotal = total;
            Detail = preview ?? $"有 {added} 条新消息（共 {total} 条未读）· 点击切换";
            RefreshAppearance();
        }

        UnreadCard(Tab t) : base(reply: false)
        {
            tab = t;
            Heading = dispName(t.key, t.name);
            expiry.Tick += (_, _) => {
                if (elapsed.ElapsedMilliseconds >= Lifetime) Dispose();
                else Invalidate(new Rectangle(0, Height-S(4), Width, S(4)));
            };
        }

        protected override void OpenTarget()
        {
            Dispose();
            if (quitting || appLock?.Locked == true || !tabs.Contains(tab)) return;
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
