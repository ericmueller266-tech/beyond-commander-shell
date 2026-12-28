using System.Text.Json;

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
            // A preview may end inside a skin tone, a flag or a family sequence.
            int end = 0;
            while (end < limit)
            {
                int next = end + System.Globalization.StringInfo.GetNextTextElementLength(value.AsSpan(end));
                if (next > limit) break;
                end = next;
            }
            return value[..end].TrimEnd();
        }

        public string Detail => string.IsNullOrEmpty(Sender) ? Snippet :
            string.IsNullOrEmpty(Snippet) ? $"{Sender} 发来新消息 · 点击切换" : $"{Sender}：{Snippet}";
    }

    static bool ValidSignalPreviewPort(int port) => port is > 1024 and <= 65535 and not 7790;

    static UnreadPreview SignalPreviewFromList(JsonElement root, CancellationToken token = default)
    {
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("conversations", out var rows) ||
            rows.ValueKind != JsonValueKind.Array) return default;

        static long Number(JsonElement row, string key) =>
            row.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.Number &&
            value.TryGetInt64(out var number) ? number : 0;
        static bool Flag(JsonElement row, string key) =>
            row.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.True;
        static string Text(JsonElement row, params string[] keys)
        {
            foreach (var key in keys)
                if (row.TryGetProperty(key, out var field) && field.ValueKind == JsonValueKind.String &&
                    !string.IsNullOrWhiteSpace(field.GetString())) return field.GetString();
            return "";
        }

        JsonElement latest = default;
        long newest = -1;
        foreach (var row in rows.EnumerateArray()) {
            token.ThrowIfCancellationRequested();
            if (row.ValueKind != JsonValueKind.Object || Number(row, "unreadCount") <= 0 ||
                Flag(row, "isArchived") || Flag(row, "archived") || Flag(row, "isBlocked") || Flag(row, "blocked")) continue;
            long at = Number(row, "timestamp");
            if (at <= 0) at = Number(row, "activeAt");
            if (at <= newest) continue; // Preserve list order on ties, including missing timestamps.
            newest = at;
            latest = row;
        }
        if (latest.ValueKind == JsonValueKind.Undefined) return default;
        // A bridge note may be a long private memo. Only short, single-line aliases belong in a card.
        string sender = Text(latest, "nickname", "remark", "note").Trim();
        if (sender.Length is 0 or > 24 || sender.Contains('\n') || sender.Contains('\r'))
            sender = Text(latest, "displayName", "title", "name", "profileName", "phone", "e164", "username");
        string snippet = Flag(latest, "lastMessageDeleted") ? "" :
            Text(latest, "lastMessageText", "lastMessage", "snippet", "preview");
        return new UnreadPreview(sender, snippet);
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

    // 静音窗口仍更新自身基线，但不能先于同账号的未静音窗口消耗通知增量。
    static int NotificationUnread() => UniqueUnread(tabs.Where(t=>config?.mutedBrowsers.Contains(t.key)!=true));

    static void ConfirmUnread(Tab t, int count, Dictionary<int,int> signals, Func<Task<UnreadPreview>> read = null)
    {
        int delta = t.unreadInitialized ? count - t.unread : 0;
        t.unreadInitialized = true;
        int before = delta > 0 ? NotificationUnread() : 0;
        int port = t.type == SdType ? t.signalWebPort : 0;
        if (delta > 0 && port == 0 && count - signals.Values.Sum() == t.unread - t.signalCounts.Values.Sum())
            port = signals.FirstOrDefault(p => p.Value - t.signalCounts.GetValueOrDefault(p.Key) == delta).Key;
        t.signalCounts = signals;
        t.unread = count;
        if (delta > 0) delta = Math.Min(delta, NotificationUnread() - before);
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
        string preview, previewSource;

        static bool ShowsSignal(Tab t, int port) => port > 1024 && t != null &&
            (t.type == SdType ? t.signalWebPort == port : t.signalCounts.ContainsKey(port));
        // Only inspect text Signal has already rendered. Never select a row or open a conversation.
        const string DesktopPreviewScript = """
            (()=>{
                const base='.module-conversation-list__item--contact-or-conversation';
                const visible=n=>n && !n.closest('[hidden],[aria-hidden=true]') && n.getClientRects().length &&
                    n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
                let row=null,latest=-1;
                for(const n of document.querySelectorAll(base+'[data-id]')){
                    if(!visible(n)||!visible(n.querySelector(base+'__unread-indicator'))||
                       n.querySelector(base+'__content__header__name__mute-icon,'+base+'__content__message__text__blocked'))continue;
                    const time=n.querySelector('time');
                    const at=Date.parse(time?.dateTime)||Number(time?.dataset.timestamp)||0;
                    if(at>latest){row=n;latest=at;}
                }
                if(!row)return null;
                const name=row.querySelector(base+'__content__header__name__contact-name')||row.querySelector(base+'__content__header__name');
                const body=row.querySelector(base+'__content__message__text');
                const privateRow=row.querySelector('[data-view-once],[data-expires-at],[data-expire-timer],[class*="draft-prefix"],[class*="message-request"],[class*="view-once" i],[class*="deleted" i]');
                return {sender:visible(name)?name.innerText.slice(0,128):'',
                    snippet:!privateRow&&visible(body)?body.innerText.slice(0,512):''};
            })()
            """;

        static async Task<UnreadPreview> ReadSignalPreview(Tab tab, int port, long revision)
        {
            bool Current() => !quitting && appLock?.Locked != true && config != null &&
                tabs.Contains(tab) && tab.unreadRevision == revision && tab.unread > 0 &&
                (tab.type == SdType ? tab.signalWebPort == port : tab.signalCounts.GetValueOrDefault(port) > 0) &&
                !config.mutedBrowsers.Contains(tab.key) &&
                (away() || (tab != activeTab() && !ShowsSignal(activeTab(), port)));
            if (!Current()) return default;
            using var timeout = new CancellationTokenSource(1200);
            if(tab.type==SdType && tab.OwnsWindow && !sdChanging.Contains(tab.key) &&
               sdLinks.TryGetValue(tab.key,out var page) && page.ctx>0 && SdAlive(tab.key,page)){
                var hwnd=tab.hwnd;
                var context=page.ctx;
                bool SameWindow()=>Current() && tab.OwnsWindow && hwnd==tab.hwnd && page.ctx==context &&
                    !sdChanging.Contains(tab.key) && SdAlive(tab.key,page);
                try{
                    var response=await patchEval(page,DesktopPreviewScript,1200).WaitAsync(timeout.Token);
                    if(!SameWindow()||timeout.IsCancellationRequested)return default;
                    var value=J.At(response,"result","value");
                    if(value!=null){
                        var preview=new UnreadPreview(J.S(value,"sender"),J.S(value,"snippet"));
                        if(preview.Detail.Length>0)return preview;
                    }
                }catch(Exception){if(!SameWindow())return default;}
            }
            if(!ValidSignalPreviewPort(port)||timeout.IsCancellationRequested||!Current())return default;
            try {
                var bytes = await httpLocal.GetByteArrayAsync($"http://127.0.0.1:{port}/api/conversations?notePreviews=1", timeout.Token);
                var preview = await Task.Run(() => {
                    using var json = JsonDocument.Parse(bytes);
                    return SignalPreviewFromList(json.RootElement, timeout.Token);
                }, timeout.Token);
                return !timeout.IsCancellationRequested && Current() ? preview : default;
            }
            catch (Exception e) when (e is HttpRequestException or OperationCanceledException or JsonException or IOException) {
                return default;
            }
        }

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

        static long nextChime;
        internal static bool TakeChime(long now)
        {
            if(now < nextChime)return false;
            nextChime=now+2000;
            return true;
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
            // 一张窗口卡片可汇总多个网页。上一条摘要只能留给同一页，避免切换来源或多页同时增加时显示错误联系人。
            var source = t.unreadSources?.Candidate;
            if (t.type == SdType || ValidSignalPreviewPort(port) || card.previewSource != source ||
                (t.unreadSources != null && string.IsNullOrEmpty(source)))
                card.preview = null;
            card.previewSource = source;
            card.signalPort = port;
            card.Render(delta, t.unread);
            if (!card.IsShown) card.ShowNoActivate();
            if (card.IsShown && TakeChime(Environment.TickCount64)) {
                try { System.Media.SystemSounds.Asterisk.Play(); }
                catch (Exception e) { log("notification sound",e.GetType().Name); }
            }
            card.elapsed.Reset();
            card.HoverChanged();
            int version = ++card.generation;
            // Both desktop and web use the confirmed port after mirror deduplication.
            if (t.type==SdType || ValidSignalPreviewPort(port)) {
                long revision = t.unreadRevision;
                read = () => ReadSignalPreview(t, port, revision);
            }
            if (read != null) _ = card.LoadPreview(read, version);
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
