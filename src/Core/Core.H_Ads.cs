using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 2641~3122 行：ADS 环境、未读角标、AdsPower 客户端 / 编辑器、删除分身 / 环境、启动恢复
internal static partial class Core
{
    static void addAdsWorkspace(string userId, string name, string serial = "")
    {
        if (config.adsHidden.Contains(userId)) { config.adsHidden = config.adsHidden.Where(x => x != userId).ToList(); saveConfig(); }
        if (!config.adsWorkspaces.Any(a => a.userId == userId)) { config.adsWorkspaces.Add(new AdsWs { userId = userId, name = name ?? "", serial = serial ?? "" }); saveConfig(); }
    }

    // 在 ADS 环境里打开“工作台”导航页，并切到这个标签（PUT /json/new?网址，最多等 10 秒）
    const string WORKBENCH_URL = Paths.HOME_URL;
    static async Task openWorkbenchTab(int port, string name)
    {
        if (port == 0) { log("workbench tab: no debug port", name); return; }
        for (int i = 0; i < 20; i++)
        {
            try { var res = await fetch($"http://127.0.0.1:{port}/json/new?{WORKBENCH_URL}", "PUT", 2000); if (res.ok) { log("workbench tab opened", name); return; } } catch { }
            await sleep(500);
        }
        log("workbench tab failed", name);
    }

    // ADS 环境打开后只留你固定的标签：关掉 Chrome 的“新标签页”、AdsPower 的起始页（一个别的网页都没有时一个也不关）
    static bool isAdsStartUrl(string u) => Regex.IsMatch(u ?? "", @"^https?://start\.adspower\.(net|com)(/|$)", RegexOptions.IgnoreCase);
    static bool isNewTabUrl(string u) => Regex.IsMatch(u ?? "", @"^chrome://(newtab|new-tab-page)/?$", RegexOptions.IgnoreCase) || Regex.IsMatch(u ?? "", "^chrome-search://(local-ntp|remote-ntp|most-visited)", RegexOptions.IgnoreCase);
    static readonly int[] ADS_TIDY_AT = { 8000, 20000 };

    // ADS 环境的浏览器一启动就挪到屏幕外（藏起来）：连上就直接问浏览器要进程号
    static async Task stowAdsWindow(Cdp cdp, Tab p, string label)
    {
        try
        {
            JsonNode info = null; try { info = await cdp.Send("SystemInfo.getProcessInfo", new { }, 3000); } catch { }
            var bp = J.Items(J.Get(info, "processInfo")).FirstOrDefault(x => J.Str(J.Get(x, "type")) == "browser");
            double bid = J.Num(J.Get(bp, "id"));
            if (bp != null && p.pid == 0 && double.IsFinite(bid) && bid == Math.Floor(bid) && bid > 0) { p.pid = (uint)bid; log("ads pid from browser", label, p.pid); }
            if (!pending.Contains(p) || quitting || p.pid == 0) return;
            nint hwnd = win32.mainWindowOf(p.pid, true);
            if (hwnd != 0 && !tabs.Any(t => t.hwnd == hwnd || t.key == p.key)) { W.ShowWindowAsync(hwnd, W.SW.HIDE); p.stowed = true; }
        }
        catch (Exception e) { log("stow ads window", label, e.Message); }
    }

    static async Task tidyAdsTabs(Cdp cdp, string label)
    {
        try
        {
            var pages = J.Items(J.Get(await cdp.Send("Target.getTargets", new { }, 5000), "targetInfos")).Where(t => J.Str(J.Get(t, "type")) == "page" && !Regex.IsMatch(J.S(t, "url"), "^(chrome|devtools)://(settings|inspect)", RegexOptions.IgnoreCase)).ToList();
            var extra = pages.Where(t => !J.Truthy(J.Get(t, "openerId")) && (isNewTabUrl(J.S(t, "url")) || isAdsStartUrl(J.S(t, "url")))).ToList();
            if (extra.Count >= pages.Count) return;                          // 关完一个都不剩：一个也不关
            foreach (var t in extra) await Js.Catch(cdp.Send("Target.closeTarget", new { targetId = J.S(t, "targetId") }, 3000));
            if (extra.Count > 0) log("ads tidy tabs", label, extra.Count, string.Join(",", extra.Select(t => isAdsStartUrl(J.S(t, "url")) ? "adspower-start" : "newtab")), "kept", pages.Count - extra.Count);
        }
        catch (Exception e) { log("ads tidy tabs", label, e.Message); }
    }

    sealed class AdsTask { public Task task; public LaunchIntent launchIntent; }
    static readonly Dictionary<string, AdsTask> adsOpening = new();
    sealed class AdsOpenOpts { public bool quiet, workbench; }

    static Task openAds(string userId, string name, AdsOpenOpts opts = null)
    {
        if (quitting) return Task.CompletedTask;
        opts ??= new AdsOpenOpts();
        string key = userId;
        long epoch = opts.quiet ? selectionEpoch : ++selectionEpoch;
        if (adsOpening.TryGetValue(key, out var running))
        {
            if (!opts.quiet) { running.launchIntent.quiet = false; running.launchIntent.epoch = epoch; }
            return running.task;
        }
        var launchIntent = new LaunchIntent { quiet = opts.quiet, epoch = epoch };
        var entry = new AdsTask { launchIntent = launchIntent };
        adsOpening[key] = entry;
        entry.task = Run();
        return entry.task;
        async Task Run()
        {
            await Task.Yield();
            try { await openAdsImpl(key, name, opts, launchIntent); }
            finally { adsOpening.Remove(key); }
        }
    }

    static async Task openAdsImpl(string userId, string name, AdsOpenOpts opts, LaunchIntent intent)
    {
        if (quitting) return;
        if (!engines.ads) await ensureAdsReady(opts.quiet);
        if (quitting) return;
        if (!engines.ads) { toast("AdsPower 本地接口不可用，请确认已登录后重试。", "warn"); return; }
        string key = "ads:" + userId;
        var open = tabs.FirstOrDefault(t => t.key == key);
        if (open != null) { if (!(intent.quiet || intent.epoch != selectionEpoch)) select(open.id, true); return; }
        var starting = pending.FirstOrDefault(p => p.key == key);
        if (starting != null)
        {
            if (!intent.quiet) { starting.quiet = false; starting.selectionEpoch = intent.epoch; starting.launchIntent = intent; }
            return;
        }
        var r = adsList.FirstOrDefault(x => adsUserId(x) == userId);
        addAdsWorkspace(userId, name, r != null ? adsSerial(r) : "");
        if (!opts.quiet) toast($"正在启动 AdsPower 环境「{name}」…");
        keepAdsMinimized(20000);   // AdsPower 启动环境时会把自己的主界面弹到前面：这段时间里替你压回去
        try
        {
            var launchArgs = new JsonArray();
            if (opts.quiet) launchArgs.Add("--start-minimized");
            // R80：补丁由指挥舱直接注入网页。只有旧扩展里的数据还没搬过来的环境，这一次还带上扩展（搬完就不再带）
            // 绿色模式（只多开）的环境一律不带扩展：否则从没用补丁模式打开过的环境，每次启动都会带上旧扩展，聊天网页里照样有脚本
            if (!patchMigrated(key) && !greenFor(key)) foreach (var a in new[] { $"--load-extension={Path.Combine(Paths.APP_DIR, "send-guard")},{PATCH_DIR}", "--silent-debugger-extension-api" }) launchArgs.Add(a);
            foreach (var a in QuietBrowserOptions(key)) launchArgs.Add(a);
            foreach (var a in new[] { "--proxy-bypass-list=<-loopback>", "--window-position=-32000,-32000" }) launchArgs.Add(a);
            Task<JsonNode> StartBrowser() => ads("/api/v1/browser/start", Q(("user_id", userId), ("headless", "0"), ("ip_tab", "0" /* 不打开 IP 检测页 */), ("launch_args", launchArgs)));
            JsonNode data;
            try { data = await StartBrowser(); }
            catch (AdsRejected) when (!quitting && launchArgs.Any(a => a.ToString() == ParallelDownloadFlag))
            {
                launchArgs.Remove(launchArgs.First(a => a.ToString() == ParallelDownloadFlag));
                data = await StartBrowser();
            }
            if (quitting) { await ads("/api/v1/browser/stop", Q(("user_id", userId))); return; }
            int port = (int)J.N0(data, "debug_port");
            var pend = new Tab { type = "ads", name = name, key = key, userId = userId, pid = 0, port = port, deadline = Now + 60000, nextScan = 0, quiet = opts.quiet, selectionEpoch = intent.epoch, launchIntent = intent };
            pend.freshWorkbench = opts.workbench;
            pending.Add(pend); push();
            string wsUrl = J.Str(J.At(data, "ws", "puppeteer"));
            if (!string.IsNullOrEmpty(wsUrl)) connectBrowserCdp(wsUrl, pend, name);
            if (opts.workbench) Js.Fire(Js.Catch(openWorkbenchTab(port, name), e => log("workbench tab", e.Message)));   // 新建的环境：进去就是工作台
        }
        catch (Exception e) { toast("AdsPower 环境没能打开：" + Friendly.Why(e), "warn"); push(); }
    }

    // R26：浏览器刚启动时偶尔连不上：隔 1.5 秒、3 秒再试两次
    static void connectBrowserCdp(string wsUrl, Tab pend, string name, int attempt = 1)
    {
        bool alive() => !quitting && (pending.Contains(pend) || tabs.Any(t => t.launchRecord == pend));
        Js.Fire(Run());
        async Task Run()
        {
            Cdp c;
            try { c = await wsCdp(wsUrl); }
            catch (Exception e)
            {
                if (attempt < 3 && alive()) { setTimeout(() => { if (alive()) connectBrowserCdp(wsUrl, pend, name, attempt + 1); }, 1500 * attempt); return; }
                pend.navRetryUrl = wsUrl; log(pend.type+" cdp", e.Message, "attempt", attempt);
                return;
            }
            if (!alive()) { c.Close(); return; }
            pend.navRetryUrl = wsUrl; pend.cdp = c; Js.Fire(stowAdsWindow(c, pend, name)); Js.Fire(Js.Catch(followTheme(c, name, false))); var t = tabs.FirstOrDefault(x => x.launchRecord == pend); if (t != null) t.cdp = c;
            foreach (var ms in ADS_TIDY_AT) setTimeout(() => Js.Fire(tidyAdsTabs(c, name)), ms);   // 恢复出来的页面可能晚一点出现：看两次
            if (attempt > 1) log(pend.type+" cdp connected on attempt", attempt, name);
        }
    }

    static readonly TaskLimiter limitPidLookup = new(2);
    static void scheduleAdsPid(Tab p)
    {
        if (p.pidLookup != null) return;
        p.pidLookup = Run();
        async Task Run()
        {
            try
            {
                await limitPidLookup.Run<bool>(async () =>
                {
                    if (!pending.Contains(p) || quitting || p.pid != 0) return true;
                    uint pid = await adsPid(p);
                    if (pending.Contains(p) && !quitting && p.pid == 0 && pid > 0) p.pid = pid;
                    return true;
                });
            }
            catch { log("ads pid lookup failed"); }
            finally { p.pidLookup = null; p.nextScan = Now + 1500; }
        }
    }

    static async Task<uint> adsPid(Tab p)
    {
        if (p.port != 0)
        {
            // R66：先在指挥舱里直接读端口表（不用每 1.5 秒起一次 netstat）；读不了再用 netstat
            List<(int state, int port, uint pid)> listeners = null; try { listeners = ProcNative.TcpListeners(); } catch { }
            if (listeners != null) { var hit = listeners.FirstOrDefault(r => r.state == 2 && r.port == p.port && r.pid > 0); if (hit.pid > 0) return hit.pid; }
            else
            {
                string output = await run("netstat", new[] { "-ano", "-p", "TCP" }, 4000);
                foreach (var line in Regex.Split(output, "\r?\n"))
                {
                    var m = Regex.Split(line.Trim(), @"\s+");
                    if (m.Length >= 5 && Regex.IsMatch(m[3], "LISTEN", RegexOptions.IgnoreCase) && m[1].EndsWith(":" + p.port, StringComparison.Ordinal)) return uint.TryParse(m[4], out var v) ? v : 0;
                }
            }
        }
        // 兜底：按命令行找：--user-data-dir 路径里有一段正好是环境编号（或“编号_后缀”）；找到不止一个进程就不认
        // 直接读进程命令行，不再开 PowerShell（规则和以前一样）
        string id = p.userId ?? "";
        var pids = new HashSet<uint>();
        if (id != "")
            await Task.Run(() =>
            {
                var dirArg = new Regex("--user-data-dir=(?:\"([^\"]+)\"|(\\S+))", RegexOptions.IgnoreCase);
                foreach (var (pid, cmd) in W.CommandLines("SunBrowser.exe"))
                {
                    if (cmd.Contains("--type=", StringComparison.OrdinalIgnoreCase)) continue;
                    var m = dirArg.Match(cmd); if (!m.Success) continue;
                    var seg = (m.Groups[1].Value + m.Groups[2].Value).Split('\\', '/');
                    if (seg.Any(x => x.Equals(id, StringComparison.OrdinalIgnoreCase) || x.StartsWith(id + "_", StringComparison.OrdinalIgnoreCase))) pids.Add(pid);
                }
            });
        return pids.Count == 1 ? pids.First() : 0;
    }

    // ------------------------------------------------------------ 未读角标
    // 聊天网站都会把未读数写进网页标题，例如 “(3) WhatsApp”。每 3 秒读一遍每个窗口里所有网页的标题
    static int titleCount(string title)
    {
        if (Regex.IsMatch(title ?? "", @"^\s*\(\d{3}\)\s*\d{3}[-.\s]?\d{4}\b")) return 0;
        var m = Regex.Match(title ?? "", @"^\s*[(\[]\s*(\d{1,3})\+?\s*[)\]]");
        if (m.Success) return int.Parse(m.Groups[1].Value);
        return Regex.IsMatch(title ?? "", @"^\s*[(\[]\s*[•●]\s*[)\]]") ? 1 : 0;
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
          let rows, names, snippets;
          if(origin==='https://voice.google.com'){
            rows='gv-thread-list-item,gv-conversation-list-item,gv-thread-list [role="listitem"]';
            names='.thread-name,.thread-title,.contact-name,.name,[data-sender]';
            snippets='.thread-snippet,.message-preview,.snippet,.last-message,[data-snippet]';
          }else if(origin==='https://web.whatsapp.com'){
            rows='#pane-side [role="row"],#pane-side [role="listitem"],#pane-side [data-testid="cell-frame-container"]';
            names='span[title][dir],[data-testid="cell-frame-title"]';
            snippets='[data-testid="last-msg-status"] ~ span,[data-testid="cell-frame-secondary"] span[dir],span[dir="ltr"],span[dir="auto"]';
          }else if(origin==='https://www.messenger.com' ||
              (origin==='https://www.facebook.com' && pathname.startsWith('/messages/'))){
            rows='[role="navigation"] [role="row"],[role="grid"] a[href*="/t/"],[role="grid"] a[href*="/messages/"]';
            names=snippets='span[dir="auto"]';
          }else if(/^https:\/\/(www\.)?instagram\.com$/.test(origin) && pathname.startsWith('/direct/')){
            rows='a[href*="/direct/t/"],[role="navigation"] [role="button"],[aria-label="Chats"] [role="button"]';
            names=snippets='span[dir="auto"]';
          }else if(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && pathname==='/' && document.documentElement.dataset.signalUnread!=null){
            rows='.module-conversation-list-item,.conversation-list-item,[data-conversation-id]';
            names='.module-conversation-list-item__header__name,.module-contact-name,.conversation-name,[data-sender]';
            snippets='.module-conversation-list-item__message__text,.last-message,[data-snippet]';
          }else return null;
          const clean=(el,n)=>(el?.textContent||'').replace(/\s+/g,' ').trim().slice(0,n+2);
          const unread=el=>/\bunread\b|未读|未讀/i.test(el.getAttribute('aria-label')||'');
          for(const row of document.querySelectorAll(rows)){
            if(row.closest('[hidden],[aria-hidden="true"]'))continue;
            const marker='.unread,.is-unread,[data-unread="true"],.unread-count,.module-conversation-list-item--unread,[data-icon="unread-count"]';
            if(!row.matches(marker) && !row.querySelector(marker) && !unread(row) &&
               !Array.from(row.querySelectorAll('[aria-label]')).some(unread))continue;
            const name=row.querySelector(names);
            const message=Array.from(row.querySelectorAll(snippets)).find(el=>
              !el.contains(name) && !name?.contains(el) && !unread(el) && clean(el,120));
            return {sender:clean(name,24),snippet:clean(message,120)};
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

    static bool PreviewSite(Uri url) => url.Scheme == "https" && (url.Host switch {
        "voice.google.com" or "web.whatsapp.com" or "www.messenger.com" => true,
        "www.facebook.com" => url.AbsolutePath.StartsWith("/messages/"),
        "instagram.com" or "www.instagram.com" => url.AbsolutePath.StartsWith("/direct/"),
        _ => false
    }) || url.Scheme == "http" && url.Host == "127.0.0.1" && url.Port > 1024 &&
        url.Port != 7790 && url.AbsolutePath == "/";

    // Reuse both buffers. A discarded poll must not advance the per-page baseline.
    internal sealed class UnreadSources
    {
        Dictionary<string,int> previous = new(), sample = new();
        public string Candidate { get; private set; }

        public void Begin()
        {
            sample.Clear();
            Candidate = null;
        }

        public void Record(string id, int count, Uri url)
        {
            sample[id] = count;
            if (count > previous.GetValueOrDefault(id))
                Candidate = Candidate == null && PreviewSite(url) ? id : "";
        }

        public void Commit() => (previous, sample) = (sample, previous);
    }

    static int SdTitleCount(string title)
    {
        var match=Regex.Match(title??"", @"^\s*Signal\s*\(\s*([0-9]{1,7})\+?\s*\)\s*$", RegexOptions.IgnoreCase);
        return match.Success ? int.Parse(match.Groups[1].Value) : titleCount(title);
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
                        if(probe==SignalUnread && signals!=null && url.Port>1024 && url.Port!=7790){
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

    // A loading page can briefly report zero. Confirm decreases as one
    // snapshot, including per-account counts used for desktop/web deduplication.
    static bool AcceptUnread(Tab t, int count, Dictionary<int,int> signals, long now, Func<Task<UnreadPreview>> read = null)
    {
        static bool Same(Dictionary<int,int> a, Dictionary<int,int> b) =>
            a.Count == b.Count && a.All(x => b.TryGetValue(x.Key, out var n) && n == x.Value);
        var prior = t.pendingDecrease;
        t.pendingDecrease = null;
        if (count == t.unread && Same(t.signalCounts, signals))
        {
            t.unreadInitialized = true;
            return false;
        }
        if (count < t.unread || (count == t.unread && t.signalCounts.Any(x => signals.GetValueOrDefault(x.Key) < x.Value)))
        {
            if (prior is not {} sample || sample.count != count || !Same(sample.signals, signals) ||
                now < sample.at || now - sample.at > 15000)
            {
                t.pendingDecrease = (count, signals, now);
                return false;
            }
            if (now - sample.at < 900) { t.pendingDecrease = sample; return false; }
        }
        ConfirmUnread(t, count, signals, read);
        return true;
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
            if (sources != null) {
                sources.Commit();
                if (count.Value > t.unread && sources.Candidate is { Length: > 0 } id)
                    read = () => ReadPreview(t, connection, id, revision);
            }
            if (AcceptUnread(t, count.Value, signals, at, read)) publishUnread();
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
        int total = UniqueUnread(tabs.Where(t=>!config.mutedBrowsers.Contains(t.key)));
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

    // AdsPower 客户端自己的界面
    static bool isAdsClientProcess(uint pid)
    {
        if (pid == 0) return false;
        string img = W.ProcessImage(pid);
        return img != "" && Regex.IsMatch(Path.GetFileName(img), @"^adspower.*\.exe$", RegexOptions.IgnoreCase);
    }

    sealed class AdsCand { public nint h; public string title; public bool vis, icon, bad, layered, named; public string ex; public double area; }

    static async Task<nint> adsClientWindow(bool quiet = false, List<uint> knownPids = null)
    {
        var pids = new HashSet<uint>(knownPids != null ? knownPids.Where(isAdsClientProcess) : Enumerable.Empty<uint>());
        if (knownPids == null) foreach (var pid in await adsPids()) pids.Add(pid);
        if (pids.Count == 0) return 0;
        // AdsPower 有好几个顶层窗口：排除工具窗口、透明窗口、置顶悬浮窗，再按“够大 > 可见 > 标题带 AdsPower > 不透明 > 面积大”挑主界面
        long BAD = WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOPMOST;
        var cands = new List<AdsCand>();
        W.EnumWindows((h, _) =>
        {
            if (pids.Contains(win32.pid(h)) && W.GetWindow(h, GW_OWNER) == 0 && win32.cls(h).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) && win32.title(h) != "")
            {
                W.GetWindowRect(h, out var rc);
                long ex = win32.exstyle(h); bool icon = W.IsIconic(h);
                cands.Add(new AdsCand
                {
                    h = h, title = win32.title(h), vis = W.IsWindowVisible(h), icon = icon, ex = "0x" + ex.ToString("x"),
                    bad = (ex & BAD) != 0, layered = (ex & WS_EX_LAYERED) != 0, named = Regex.IsMatch(win32.title(h), "adspower", RegexOptions.IgnoreCase),
                    area = icon ? 1e7 : Math.Max(0, rc.right - rc.left) * (double)Math.Max(0, rc.bottom - rc.top),
                });
            }
            return true;
        }, 0);
        double[] key(AdsCand c) => new double[] { c.bad ? 0 : 1, c.area >= 400 * 300 ? 1 : 0, c.vis ? 1 : 0, c.named ? 1 : 0, c.layered ? 0 : 1, c.area };
        // R67 C#：稳定排序（照 JS 的 sort）：条件完全一样的几个窗口保持原来的前后顺序（叠放顺序靠前的优先）。List.Sort 不稳定，会随机挑一个
        int cmp(AdsCand a, AdsCand b) { var x = key(a); var y = key(b); for (int i = 0; i < x.Length; i++) if (x[i] != y[i]) return y[i].CompareTo(x[i]); return 0; }
        cands = cands.OrderBy(c => c, Comparer<AdsCand>.Create(cmp)).ToList();
        if (!quiet) log("adsui candidates", J.Stringify(cands.Select(c => new { h = (long)c.h, c.title, c.vis, c.icon, c.ex, c.bad, c.layered, c.named, c.area })));
        return cands.Count > 0 ? cands[0].h : 0;
    }

    static long adsWatchUntil;
    // 调出 AdsPower 之后再盯 8 秒：它卡死就马上告诉用户
    static async Task watchAdsHung(nint h)
    {
        for (int i = 0; i < 16; i++)
        {
            await sleep(500);
            if (!W.IsWindow(h)) return;
            if (W.IsHungAppWindow(h))
            {
                log("adsui hung after show", h);
                toast("AdsPower 没有响应（窗口能拖、里面点不动）。请在任务管理器里结束所有 AdsPower 进程，重新打开 AdsPower 后再试。", "warn");
                return;
            }
        }
    }

    // AdsPower 客户端：不收进指挥舱，把它自己的窗口调到最前面。对它只发“不等回应”的消息
    static async Task openAdsEditor(bool forNew = false, bool settingsOnly = false)
    {
        if (adsServiceChild != null) { toast("ADS 正以无界面服务运行，不能同时打开图形客户端。请退出指挥舱后手动打开 ADS 编辑；完成后退出 ADS，再启动指挥舱。", "warn"); return; }
        adsUserAt = Now; adsMinUntil = 0; releaseAdsActivationGuards();
        if (!engines.ads) await ensureAdsReady();
        if (adsServiceChild != null) { toast("ADS 无界面服务已运行；编辑环境需先退出指挥舱，再打开 ADS 客户端。", "warn"); return; }
        adsUserAt = Now;
        adsMinUntil = 0; releaseAdsActivationGuards();                            // 你要用 AdsPower：别再把它最小化
        nint h = await adsClientWindow();
        if (h == 0) { toast("没找到 AdsPower 客户端。请先打开 AdsPower（托盘里有图标也可以），再点一次。", "warn"); return; }
        if (W.IsHungAppWindow(h)) { log("adsui hung", h); toast("AdsPower 没有响应（卡住了）。请在屏幕右下角托盘里右键 AdsPower → 退出，重新打开后再点一次。", "warn"); return; }
        W.ShowWindowAsync(h, W.IsIconic(h) || !W.IsWindowVisible(h) ? W.SW.RESTORE : W.SW.SHOW);
        await sleep(350);
        W.SetForegroundWindow(h);
        if (settingsOnly) return;
        adsWatchUntil = Now + 15 * 60 * 1000;      // 15 分钟内新建的环境，自动加进左侧并打开
        Js.Fire(watchNewAds());
        if (!forNew) { Js.Fire(watchAdsHung(h)); toast("已打开 AdsPower：在里面改代理、指纹。改完切回指挥舱即可。", "ok"); return; }
        toast("正在打开 AdsPower 的新建环境页面…");
        string r = "no window";
        for (int i = 0; i < 4; i++)
        {
            await sleep(i != 0 ? 800 : 900);
            if (!W.IsWindow(h)) break;
            if (W.IsHungAppWindow(h)) { r = "hung"; break; }
            r = await adsPressNew(new Tab { hwnd = h, loose = true });
            if (r.StartsWith("ok", StringComparison.Ordinal) || r is "background" or "cancelled") break;
        }
        log("ads press new", r);
        Js.Fire(watchAdsHung(h));
        if (r.StartsWith("ok", StringComparison.Ordinal)) toast("已进入新建环境页面：填好指纹和代理点“确定”，新环境会自动加进左侧、直接打开工作台。", "ok");
        else if (r == "hung") toast("AdsPower 没有响应（卡住了）。请退出 AdsPower 重新打开后再试。", "warn");
        else toast("没能自动进入新建页面，请点 AdsPower 左上角的“新建环境”。填好点“确定”，新环境会自动加进左侧、直接打开工作台。", "warn");
    }

    // 替你点一下 AdsPower 左上角的蓝色“新建环境”按钮：在窗口左侧一条竖线上看颜色找到按钮，用真实的一次鼠标单击点它
    static async Task<string> adsPressNew(Tab t)
    {
        if (!W.IsWindow(t.hwnd)) return "gone";
        if (!t.loose && (overlay || activeTab() != t || away())) return "not visible";
        if (!W.IsWindowVisible(t.hwnd)) return "hidden";
        double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
        var o = new W.POINT(); W.ClientToScreen(t.hwnd, ref o);
        const int X = 34;                                   // 按钮左段（文字左边的纯蓝色部分）
        static bool isBlue(uint c) => c != 0xFFFFFFFF && (c & 0xff) < 150 && ((c >> 16) & 0xff) > 180 && ((c >> 16) & 0xff) - (c & 0xff) > 80 && ((c >> 8) & 0xff) < 200;
        // R66：这条竖线一次整块拷下来再看
        int gx = o.x + R(X * k), gy0 = o.y + R(30 * k), gy1 = o.y + R(260 * k);
        var img = grabScreen(gx, gy0, 1, gy1 - gy0 + 1);
        nint dc = img != null ? 0 : W.GetDC(0);
        var runs = new List<(int a, int b)>(); int top = -1, last = -1;
        try
        {
            for (int y = 30; y <= 260; y += 2)
            {
                int sy = o.y + R(y * k);
                if (!isBlue(img != null ? img.px(0, sy - gy0) : W.GetPixel(dc, gx, sy))) continue;
                if (top < 0 || y - last > 4) { if (top >= 0) runs.Add((top, last)); top = y; }
                last = y;
            }
        }
        finally { if (dc != 0) W.ReleaseDC(0, dc); }
        if (top >= 0) runs.Add((top, last));
        var btn = runs.FirstOrDefault(x => x.b - x.a >= 24 && x.b - x.a <= 80);   // 一块高 24~80 的蓝色 = 按钮
        int hit = btn != default ? R((btn.a + btn.b) / 2.0) : 0;
        log("ads press scan", "[" + string.Join(",", runs.Select(x => $"[{x.a},{x.b}]")) + "]");
        if (hit == 0) return "button not found";
        var p = new W.POINT { x = o.x + R((X + 20) * k), y = o.y + R(hit * k) };
        W.GetCursorPos(out var old);
        // 先让 AdsPower 成为前台窗口：不在前台时，第一下单击只会“激活窗口”
        if (W.GetForegroundWindow() == hostHwnd && !t.loose) { W.SetForegroundWindow(t.hwnd); await sleep(200); }
        if (W.GetForegroundWindow() != t.hwnd) return "background";
        W.SetCursorPos(p.x, p.y);
        await sleep(80);
        if (W.GetForegroundWindow() != t.hwnd || !W.GetCursorPos(out var nowPoint) || nowPoint.x != p.x || nowPoint.y != p.y) return "cancelled";
        W.mouse_event(0x0002 /* LEFTDOWN */, 0, 0, 0, 0);
        await sleep(60);
        W.mouse_event(0x0004 /* LEFTUP */, 0, 0, 0, 0);
        setTimeout(() => { try { W.SetCursorPos(old.x, old.y); } catch { } }, 150);
        return $"ok y={hit} dpi={R(k * 96)} at {p.x},{p.y}";
    }

    // AdsPower 界面开着时，盯着它新建的环境，出现了就自动加进列表
    static bool adsWatching;
    static async Task watchNewAds()
    {
        if (adsWatching || !engines.ads) return;
        adsWatching = true;
        try
        {
            HashSet<string> known = null;
            while (Now < adsWatchUntil && engines.ads)
            {
                List<JsonObject> list;
                try { list = J.Items(J.Get(await ads("/api/v1/user/list", Q(("page", "1"), ("page_size", "100"))), "list")).OfType<JsonObject>().ToList(); }
                catch (Exception e) { log("ads watch", e.Message); await sleep(5000); continue; }
                adsList = list; syncAdsWorkspaces();
                if (known == null) known = new HashSet<string>(list.Select(adsUserId));
                else
                {
                    foreach (var r in list)
                    {
                        string id = adsUserId(r);
                        if (known.Contains(id)) continue;
                        known.Add(id);
                        string nm = J.S(r, "name") != "" ? J.S(r, "name") : ("环境 " + adsSerial(r));
                        addAdsWorkspace(id, J.S(r, "name"), adsSerial(r));
                        toast($"新建的环境「{nm}」已加进左侧列表，正在打开工作台…", "ok");
                        push();
                        adsWatchUntil = 0;                                  // 等到了，不再盯
                        // 后台发现新环境时不抢占其他应用的前台或还原已最小化的指挥舱。
                        Js.Fire(Js.Catch(openAds(id, nm, new AdsOpenOpts { workbench = true }), e => log("open new ads", e.Message)));
                    }
                }
                push();
                await sleep(4000);
            }
        }
        finally { adsWatching = false; }
    }

    // Chrome 分身：从电脑上永久删除（先关窗口，等进程退出，再删文件夹和它的补丁数据；不进回收站）
    static async Task waitExit(ChromeProc child, int ms)
    {
        if (child == null || child.HasExited) return;
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        child.Exited += (_, _) => tcs.TrySetResult();
        await Task.WhenAny(tcs.Task, sleep(ms));
    }

    static async Task deleteChrome(string name, string expectedRoot)
    {
        string root = Path.GetFullPath(profilesRoot());
        if (expectedRoot == null || !string.Equals(Path.GetFullPath(expectedRoot).TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) throw new Exception("保存目录已改变，请重新选择分身。");
        string identity = ChromeProfiles.Identify(root, name) ? ChromeProfiles.DirId(Path.Combine(root, name)) : null;
        if (identity == null) throw new Exception("无法确认这是 Chrome 分身，已保留文件夹。");
        string dir = Path.GetFullPath(Path.Combine(root, name));
        string key = "chrome:" + name.ToLowerInvariant();
        if (deleting.Contains(name) || pending.Any(p => p.key == key)) throw new Exception("这个分身正在启动或移除，请稍后再试。");
        var t = tabs.FirstOrDefault(x => x.key == key);
        if (t != null && (string.IsNullOrEmpty(t.launchRecord?.dir) || !string.Equals(Path.GetFullPath(t.launchRecord.dir).TrimEnd('\\'), dir.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))) throw new Exception("打开的同名分身来自其他目录，请先关闭它。");
        deleting.Add(name); push();
        try
        {
            if (t != null) { await closeTab(t, true); await waitExit(t.child, 15000); }
            string current = ChromeProfiles.Identify(root, name) ? ChromeProfiles.DirId(dir) : null;
            if (!string.Equals(Path.GetFullPath(profilesRoot()).TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase) || current == null || current != identity) throw new Exception("目录状态已改变，请重新选择分身。");
            if (!await deleteFolder(dir)) throw new Exception("未能删除分身文件夹。请关闭占用它的 Chrome 窗口后重试。");
            PatchStore.Delete(key);   // 补丁数据（翻译设置、API Key、客户资料）一起永久删除
            forgetOpen(key);
            config.ordinaryChrome = config.ordinaryChrome.Where(k => k != key).ToList();
            config.aliases.Remove(key); config.notes.Remove(key); config.icons.Remove(key); config.groupOf.Remove(key);
            config.pinnedTabs.Remove(key); config.mutedBrowsers = config.mutedBrowsers.Where(k => k != key).ToList(); config.bgModes?.Remove(key); config.autoLaunch.Remove(key);
            saveConfig(); toast("分身已永久删除。", "ok");
        }
        finally { deleting.Remove(name); profileListing = null; push(); }
    }

    // 永久删除文件夹：Chrome 刚退出时个别文件可能还占着，重试几次；只读文件先去掉只读
    // 在后台线程删（分身文件夹可能有几百 MB，不能卡界面）
    static Task<bool> deleteFolder(string dir) => Task.Run(() =>
    {
        for (int i = 0; i < 6; i++)
        {
            try
            {
                if (!Directory.Exists(dir)) return true;
                foreach (var f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
                    try { var a = File.GetAttributes(f); if ((a & FileAttributes.ReadOnly) != 0) File.SetAttributes(f, a & ~FileAttributes.ReadOnly); } catch { }
                Directory.Delete(dir, true);
                return true;
            }
            catch (Exception e) { if (i == 5) Log.Write("delete chrome folder failed", e.Message); Thread.Sleep(500); }
        }
        return !Directory.Exists(dir);
    });

    static async Task removeAds(string userId)
    {
        string key = "ads:" + userId;
        if (pending.Any(p => p.key == key)) throw new Exception("这个环境正在启动，等它打开后再移除。");
        var t = tabs.FirstOrDefault(x => x.key == key);
        config.adsWorkspaces = config.adsWorkspaces.Where(a => a.userId != userId).ToList();   // 先从列表拿掉（界面马上更新）
        if (!config.adsHidden.Contains(userId)) config.adsHidden.Add(userId);
        config.notes.Remove(key); config.groupOf.Remove(key); config.pinnedTabs.Remove(key); config.mutedBrowsers = config.mutedBrowsers.Where(k => k != key).ToList(); config.bgModes?.Remove(key); config.autoLaunch.Remove(key); forgetOpen(key); saveConfig(); push();
        if (t != null) await closeTab(t, true);                                                 // 再在后台关窗口
    }

    // 自动恢复后台在线窗口，但不改变当前页面或激活前台
    static readonly HashSet<string> restoredKeys = new();
    static bool restoringSession;
    static Task enginesReady;   // R65：启动时 ADS / 比特接口检测（refreshEngines）完成

    static async Task restoreSession()
    {
        // R56b：只要有一个窗口勾了“随指挥舱启动”，启动时就只开打勾的这些；一个都没勾：照旧按“启动时恢复上次的窗口”
        var auto = config.autoLaunch.Where(kv => kv.Value && Regex.IsMatch(kv.Key, "^(chrome|ads|bit):")).Select(kv => kv.Key).ToList();
        bool useAuto = auto.Count > 0;
        bool wanted(string key) => useAuto ? (config.autoLaunch.TryGetValue(key, out var v) && v) : (config.restoreOnStart != false && config.lastOpen.Contains(key));
        var keys = useAuto ? auto : config.restoreOnStart == false ? new List<string>() : config.lastOpen.ToList();
        keys=keys.Where(k=>!string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        string first = config.lastActive;
        if(first!=null&&!Regex.IsMatch(first,"^(chrome|ads|bit):"))first=null;
        log("restore", useAuto ? "auto-launch" : "last-open", keys.Count);
        if (keys.Count == 0) return;
        // 设了锁屏 PIN：等解锁以后再开。以前边输 PIN 边在后台开浏览器，新开的浏览器窗口会抢走键盘，
        // 输的数字一部分跑到别的窗口里（甚至聊天网页里），PIN 一直输不对
        if (appLock.Locked)
        {
            log("restore", "waiting for unlock");
            while (appLock.Locked && !quitting) await sleep(300);
            if (quitting) return;
            await sleep(600);   // 让锁屏先收起来
        }
        if (first != null && keys.Contains(first)) { keys.Remove(first); keys.Insert(0, first); }
        // R64：三条线合起来同一时间最多开 2 个；上次最后在看的那个排第一个
        int parallel=comfortMode=="eco"||Environment.ProcessorCount<=4?1:2;
        long earliest=0,firstDeadline=Now+4000;
        int inflight = 0; bool firstClaimed = !(first != null && keys.Contains(first));
        async Task slot(string key)
        {
            while (!quitting && (inflight>=parallel || Now<earliest || (!firstClaimed && key!=first && Now<firstDeadline))) await sleep(key==first?40:120);
            if(quitting||!wanted(key))throw new OperationCanceledException();
            earliest=Now+(parallel==1?700:240);
            inflight++; if (key == first) firstClaimed = true;
        }
        void free() => inflight = Math.Max(0, inflight - 1);
        async Task lane(string prefix)
        {
            if (prefix != "chrome:" && enginesReady != null) await Js.Catch(enginesReady);   // R65：ADS / 比特先等接口检测做完
            var ordinaryRestores = new HashSet<Task>();
            Dictionary<string, string> chromeNames = null;
            string profileRoot = config.profilesRoot;
            foreach (var key in keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).ToList())
            {
                if (ordinaryRestores.Count >= 2) await Task.WhenAny(ordinaryRestores);
                while (themeCoordinator.busy && !quitting) await sleep(100);
                if (quitting) break;
                if (!wanted(key)) { if (key == first) firstClaimed = true; continue; }
                try
                {
                    if (key.StartsWith("chrome:", StringComparison.Ordinal))
                    {
                        if (profileRoot != config.profilesRoot) break;
                        chromeNames ??= listProfiles().GroupBy(n => "chrome:" + n.ToLowerInvariant()).ToDictionary(g => g.Key, g => g.Last());
                        if (!chromeNames.TryGetValue(key, out var name)) continue;
                        await slot(key);
                        Task launch;
                        try { launch = await openChrome(name, new OpenOpts { quiet = true, restoring = true }); } catch { free(); throw; }
                        if (launch != null)
                        {
                            var done = launch;
                            ordinaryRestores.Add(done);
                            _ = done.ContinueWith(_ => { ordinaryRestores.Remove(done); free(); }, Js.UiSched);
                        }
                        else free();
                    }
                    else if (key.StartsWith("ads:", StringComparison.Ordinal))
                    {
                        var item = config.adsWorkspaces.FirstOrDefault(a => "ads:" + a.userId == key);
                        if (item != null) { await slot(key); try { await openAds(item.userId, item.name, new AdsOpenOpts { quiet = true }); } finally { free(); } }
                    }
                    else if (key.StartsWith("bit:", StringComparison.Ordinal))
                    {
                        var item = config.bitWorkspaces.FirstOrDefault(b => "bit:" + b.id == key);
                        if (item != null) { await slot(key); try { await openBit(item.id, item.name != "" ? item.name : ("比特环境 " + item.seq), true); } finally { free(); } }
                    }
                }
                catch (Exception e) { log("restore", key, e.Message); }
                finally { if (key == first) firstClaimed = true; }   // 被跳过 / 出错也别让别的一直等
            }
            await Task.WhenAll(ordinaryRestores.ToList());
        }
        long t0 = Now;
        await Task.WhenAll(lane("chrome:"), lane("ads:"), lane("bit:"));
        log("restore done", keys.Count, "windows", Now - t0, "ms");
        hyRestorePriority();
        push();
    }
}

// 回收站、文件 ID
internal static class Shell
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct SHFILEOPSTRUCT { public nint hwnd; public uint wFunc; public string pFrom; public string pTo; public ushort fFlags; public int fAnyOperationsAborted; public nint hNameMappings; public string lpszProgressTitle; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperationW(ref SHFILEOPSTRUCT op);
    const uint FO_DELETE = 3; const ushort FOF_SILENT = 0x4, FOF_NOCONFIRMATION = 0x10, FOF_ALLOWUNDO = 0x40, FOF_NOERRORUI = 0x400;

    // shell.trashItem：移入回收站
    public static bool Trash(string path)
    {
        var op = new SHFILEOPSTRUCT { wFunc = FO_DELETE, pFrom = path + "\0\0", fFlags = (ushort)(FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) };
        int r = SHFileOperationW(ref op);
        return r == 0 && op.fAnyOperationsAborted == 0 && !Directory.Exists(path) && !File.Exists(path);
    }
}

