using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // ------------------------------------------------------------ 未读角标
    // 聊天网站都会把未读数写进网页标题，例如 “(3) WhatsApp”。每 3 秒读一遍每个窗口里所有网页的标题
    static int titleCount(string title)
    {
        if (Regex.IsMatch(title ?? "", @"^\s*\(\d{3}\)\s*\d{3}[-.\s]?\d{4}\b")) return 0;
        var m = Regex.Match(title ?? "", @"^\s*[(\[]\s*(\d{1,3})\+?\s*[)\]]");
        if (m.Success) return BadgeDigits(m.Groups[1].ValueSpan);
        return Regex.IsMatch(title ?? "", @"^\s*[(\[]\s*[•●]\s*[)\]]") ? 1 : 0;
    }

    // 两条标题规则都以 \d 限定十进制数字和长度，int.Parse 不接受其中的全角或阿拉伯数字。
    static int BadgeDigits(ReadOnlySpan<char> digits)
    {
        int count = 0;
        foreach (char digit in digits)
            count = count * 10 + System.Globalization.CharUnicodeInfo.GetDecimalDigitValue(digit);
        return count;
    }

    // Only the Messages navigation badge. Never visit threads or count voicemail.
    const string VoiceUnread = """
        (() => {
          if(location.hostname!=='voice.google.com')return null;
          let count=null;
          for(const a of document.querySelectorAll('mat-nav-list a.navListItem,mat-nav-list button.navListItem,nav a[href],gv-navigation a[href],gv-navigation [aria-label]')){
            const path=(a.getAttribute('href')||'').split(/[?#]/)[0];
            const label=a.querySelector('.navItemLabel')?.textContent.trim()||a.getAttribute('aria-label')?.trim()||'';
            if(!/(?:^|\/)messages\/?$/.test(path)&&!(/^(messages|短信|消息|信息|簡訊|訊息|mensajes)$/i.test(label)))continue;
            const wrapper=a.closest('.navListItemWrapper')||a;
            const badge=[...wrapper.querySelectorAll('.mat-badge-content,.navItemBadge:not(:has(.mat-badge-content))')].find(n=>!n.closest('.mat-badge-hidden,[hidden]')&&n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden');
            const val=badge?.textContent.trim()||'';
            if(/^\d{1,5}\+?$/.test(val))count=Math.max(count||0,parseInt(val,10));
            else if(!val)count=count??0;
          }
          return count;
        })()
        """;

    const string SignalUnread = """
        (() => {
          const value = document.documentElement.dataset.signalUnread;
          return value != null && /^\d+$/.test(value) ? Number(value) : null;
        })()
        """;
    const string WhatsAppUnread = """
        (() => {
          const icon = document.querySelector('[data-icon="chat-selected"], [data-icon="chat-outline"], [data-icon="chats-filled"], [data-icon="chats-outline"]');
          const button = icon?.closest('button,[role="button"],[role="tab"]') ??
            document.querySelector('button[aria-label^="Chats"],button[aria-label^="聊天"],[role="tab"][aria-label^="Chats"]');
          if (!button && !document.querySelector('#pane-side')) return null;
          for (const text of [button?.getAttribute('aria-label'), button?.innerText]) {
            const match = (text || '').match(/(?:^|[^\d])([0-9]{1,6})(?:\+)?(?:$|[^\d])/);
            if (match) return Number(match[1]);
          }
          // 不遍历或点击会话，未提供汇总数时沿用标题计数。
          return null;
        })()
        """;

    // Read only the first unread row already present in the conversation list.
    const string PreviewProbe = """
        (() => {
          const {origin,pathname}=location;
          let rows, names, snippets, allowBold=false, secondary;
          if(origin==='https://voice.google.com'){
            rows='gv-thread-item,gv-text-thread-item,[gv-test-id="item"],gv-thread-list-item,gv-conversation-list-item,gv-thread-list [role="listitem"]';
            names='.thread-name,.thread-title,.contact-name,.name,[data-sender]';
            snippets='.thread-snippet,.message-preview,.snippet,.last-message,[data-snippet]';
            allowBold=true;
          }else if(origin==='https://web.whatsapp.com'){
            rows='#pane-side [role="row"],#pane-side [role="listitem"],#pane-side [data-testid="cell-frame-container"]';
            names='span[title][dir],[data-testid="cell-frame-title"]';
            secondary='[data-testid="cell-frame-secondary"]';
            snippets='[data-testid="last-msg-status"] ~ span,span[dir="ltr"],span[dir="auto"]';
          }else if(origin==='https://www.messenger.com' ||
              (origin==='https://www.facebook.com' && pathname.startsWith('/messages/'))){
            rows='[role="navigation"] [role="row"],[role="grid"] a[href*="/t/"],[role="grid"] a[href*="/messages/"]';
            names=snippets='span[dir="auto"]';
            allowBold=true;
          }else if(/^https:\/\/(www\.)?instagram\.com$/.test(origin) && pathname.startsWith('/direct/')){
            rows='a[href*="/direct/t/"],[role="navigation"] [role="button"],[aria-label="Chats"] [role="button"]';
            names=snippets='span[dir="auto"]';
            allowBold=true;
          }else return null;
          const unread=el=>/\bunread\b|未读|未讀|mark as read|标为已读|標為已讀/i.test(el.getAttribute('aria-label')||'');
          const noise=/^(?:\d+\+?|\d{1,2}:\d{2}(?:\s*[ap]m)?|昨天|昨日|yesterday|·+|unread|未读|未讀)$/i;
          const visible=el=>!el.closest('[hidden],[aria-hidden="true"],script,style,time') &&
            el.getClientRects().length && getComputedStyle(el).visibility==='visible';
          function* parts(root){
            const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
            for(let node;node=walker.nextNode();){
              const text=node.data.replace(/[\u200e\u200f]/g,'').replace(/\s+/g,' ').trim();
              if(text && !noise.test(text) && visible(node.parentElement))yield {node,text};
            }
          }
          for(const row of document.querySelectorAll(rows)){
            if(!visible(row))continue;
            const marker='.unread,.is-unread,[data-unread="true"],.unread-count,[data-icon="unread-count"]';
            if(!row.matches(marker) && !row.querySelector(marker) && !unread(row) &&
               !Array.from(row.querySelectorAll('[aria-label]')).some(unread) &&
               !(allowBold && Array.from(parts(row)).some(p=>
                 Number(getComputedStyle(p.node.parentElement).fontWeight)>=600)))continue;
            const texts=Array.from(parts(row));
            const match=(part,selector)=>selector && part.node.parentElement.closest(selector);
            const name=texts.find(p=>match(p,names) && !match(p,secondary));
            const other=p=>!name || !match(name,names).contains(p.node);
            let sender=name, message=texts.find(p=>match(p,secondary)) ||
              texts.find(p=>other(p) && match(p,snippets));
            if(names===snippets && (!sender || !message)){
              [sender,message]=texts;
            }else{
              sender ??= texts.find(p=>p!==message);
              message ??= texts.find(p=>p!==sender && other(p));
            }
            return {sender:sender?.text.slice(0,26)||'',snippet:message?.text.slice(0,122)||''};
          }
          return null;
        })()
        """;

    static async Task<UnreadPreview> ReadPreview(Tab tab, Cdp conn, string id, long revision)
    {
        var sid = await navSession(conn, id).WaitAsync(TimeSpan.FromMilliseconds(1200));
        bool Current() => tab.unreadRevision == revision && navConn(tab) == conn && tabs.Contains(tab)
            && !quitting && appLock?.Locked != true && !config.mutedBrowsers.Contains(tab.key)
            && (tab != activeTab() || away());
        if (!Current()) return default;
        var response = await conn.Send("Runtime.evaluate",
            new { expression = PreviewProbe, returnByValue = true, silent = true, timeout = 1200 }, 1200, sid);
        if (!Current()) return default;
        var value = J.At(response, "result", "value");
        return new UnreadPreview(J.S(value,"sender"), J.S(value,"snippet"));
    }

    static int SdTitleCount(string title)
    {
        var match=Regex.Match(title??"", @"^\s*Signal\s*\(\s*(\d{1,7})\+?\s*\)\s*$", RegexOptions.IgnoreCase);
        return match.Success ? BadgeDigits(match.Groups[1].ValueSpan) : titleCount(title);
    }

    // Keep individual badges. Count a local Signal bridge just once across views.
    static async Task<int?> targetUnread(JsonNode inventory, Cdp connection = null, Dictionary<int,int> signals=null, UnreadSources sources=null)
    {
        if (inventory is not JsonArray pages) return null;
        var targets = pages.Where(p => J.S(p, "type") == "page").ToList();
        if (targets.Count == 0) return null;
        int total = 0;
        foreach (var page in targets)
        {
            int count = titleCount(J.S(page, "title"));
            if (connection != null && Uri.TryCreate(J.S(page, "url"), UriKind.Absolute, out var url))
            {
                string probe = url.Scheme == "https" && url.Host == "voice.google.com" ? VoiceUnread :
                    url.Scheme == "https" && url.Host == "web.whatsapp.com" ? WhatsAppUnread :
                    url.Scheme == "http" && url.Host == "127.0.0.1" && url.AbsolutePath == "/" ? SignalUnread : null;
                if (probe != null && (probe == SignalUnread || probe == VoiceUnread || count == 0))
                {
                    try { var response = await navCall(connection, J.S(page, "targetId"), "Runtime.evaluate",
                        new { expression = probe, returnByValue = true }, 1200);
                    if (J.At(response, "result", "value") is JsonValue v && v.TryGetValue<int>(out int n) && n >= 0)
                    {
                        count = n;
                        if(probe==SignalUnread && signals!=null && ValidSignalPreviewPort(url.Port)){
                            count=Math.Max(n,signals.GetValueOrDefault(url.Port));
                            total-=signals.GetValueOrDefault(url.Port);
                            signals[url.Port]=count;
                        }
                    } }
                    catch { /* A closing page must not discard counts from other tabs. */ }
                }
                if (count > 0) sources?.Record(J.S(page, "targetId"), count, url);
            }
            total += count;
        }
        return total;
    }

    static async Task<int?> readUnread(Tab t,Dictionary<int,int> signals, UnreadSources sources)
    {
        if(t.type==SdType)return t.OwnsWindow && W.IsWindow(t.hwnd) ? SdTitleCount(win32.title(t.hwnd)) : null;
        var conn = navConn(t);
        if (conn != null && !conn.Closed)
        {
            try { return await targetUnread(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"), conn, signals, sources); }
            catch { }
        }
        if ((t.type is "ads" or "bit") && t.port != 0)
        {
            var res = await fetch($"http://127.0.0.1:{t.port}/json/list", timeoutMs: 2500);
            return await targetUnread(J.Parse(res.body));
        }
        if (!t.OwnsWindow || !W.IsWindow(t.hwnd)) return null;
        if (isBrowserTab(t) && !t.ordinary && titleCount(win32.title(t.hwnd)) == 0) return null;
        return titleCount(win32.title(t.hwnd));
    }

    static int unreadTotal;
    static bool unreadBusy;
    static readonly List<(int n, long at)> unreadShown = new();

    static void queueUnread(Tab t)
    {
        if (t.unreadQueued) return;
        t.unreadQueued = true;
        setTimeout(() => {
            if (!t.unreadQueued) return;
            t.unreadQueued = false;
            Js.Fire(refreshUnread(t));
        }, 120);
    }

    static void unreadTargetChanged(Cdp conn)
    {
        var t = tabs.FirstOrDefault(tab => navConn(tab) == conn);
        if (t == null) return;
        t.unreadRevision++;
        queueUnread(t);
    }

    static JsTimer unreadPushTimer;
    static void publishUnread()
    {
        if (unreadPushTimer != null) return;
        unreadPushTimer = setTimeout(() => {
            unreadPushTimer = null;
            if (mainWin == null || mainWin.IsDestroyed) return;
            updateUnreadIndicator(Now);
            push();
        }, 60);
    }

    static async Task refreshUnread(Tab t)
    {
        if (!tabs.Contains(t) || t.unreadReading || quitting) return;
        if (t.frozen && t != activeTab()) return;
        t.unreadReading = true;
        // A regular poll starting after an event already covers its queued sample.
        t.unreadQueued = false;
        var revision = t.unreadRevision;
        var connection = navConn(t);
        try
        {
            var signals=new Dictionary<int,int>();
            var sources = connection == null ? null : (t.unreadSources ??= new UnreadSources());
            sources?.Begin();
            var count = await readUnread(t,signals,sources);
            if (quitting || revision != t.unreadRevision || !tabs.Contains(t) || !count.HasValue || connection != navConn(t))
            { t.pendingDecrease = null; return; }
            var at = Now;
            Func<Task<UnreadPreview>> read = null;
            if (count.Value > t.unread && sources?.Candidate is { Length: > 0 } id)
                read = () => ReadPreview(t, connection, id, revision);
            if (ApplyUnreadSample(t, count.Value, signals, at, sources, read)) publishUnread();
            else if (t.pendingDecrease is {} sample && sample.at == at)
                setTimeout(() => {
                    if (t.pendingDecrease?.at == at && tabs.Contains(t) && !quitting) Js.Fire(refreshUnread(t));
                }, 1050);
        }
        catch { t.pendingDecrease = null; } // Keep the last confirmed count while reconnecting.
        finally
        {
            t.unreadReading = false;
            if (revision != t.unreadRevision && tabs.Contains(t)) queueUnread(t);
        }
    }

    static async Task pollUnread()
    {
        if (unreadBusy || mainWin == null || mainWin.IsDestroyed) return;
        unreadBusy = true;
        try
        {
            var active = activeTab();
            await Bounded.Map(tabs.Where(t => t.type != "adsui" && !t.unreadReading &&
                (!t.frozen || t == active)).OrderByDescending(t => t == active).ToList(), 3, async (t, _) => {
                await refreshUnread(t);
                return true;
            });
            updateUnreadIndicator(Now);
        }
        finally { unreadBusy = false; }
    }

    static void updateUnreadIndicator(long now, bool preferenceChanged = false)
    {
        int total = NotificationUnread();
        UnreadCard.Prune();
        if (preferenceChanged) unreadShown.Clear();
        if (total == unreadTotal) return;
        // 比最近 1 分钟里显示过的都多，才算“来了新消息”
        while (unreadShown.Count > 0 && now - unreadShown[0].at > 60000) unreadShown.RemoveAt(0);
        bool grew = total > Math.Max(unreadTotal, unreadShown.Count > 0 ? unreadShown.Max(x => x.n) : int.MinValue);
        unreadShown.Add((preferenceChanged ? total : unreadTotal, now));
        unreadTotal = total;
        mainWin.SetTitleUnread(total);
        nint fg = W.GetForegroundWindow();
        bool looking = mainWin.IsFocused || (fg != 0 && (fg == hostHwnd || tabs.Any(t => t.hwnd == fg)));   // 正在用指挥舱里的浏览器打字时不闪任务栏
        if (grew && !looking && !preferenceChanged) mainWin.FlashFrame(true);
        if (preferenceChanged && total == 0) mainWin.FlashFrame(false);
    }
}
