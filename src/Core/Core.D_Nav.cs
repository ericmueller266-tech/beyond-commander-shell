using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// Embedded browser navigation and the active tab's viewport measurements.
internal static partial class Core
{
    static readonly HashSet<string> NAV_TYPES = new() { "chrome", "ads", "bit" };
    static Cdp navConn(Tab t) => t == null ? null : (t.type == "chrome" && t.pipe != null) ? t.pipe : ((t.type == "ads" || t.type == "bit") && t.cdp != null) ? t.cdp : null;
    static bool navWanted(Tab t) => t != null && !t.ordinary && NAV_TYPES.Contains(t.type) && config.ownBar != false;

    static bool navVisible(Tab t) => navWanted(t) && t.navReady;

    // 界面上要不要留出指挥舱自己的顶栏：接上了，或者还在等接上（浏览器自己的顶栏已经按记住的高度裁掉）。
    // 以前只在接上以后才留：之前那段时间顶栏整条消失，浏览器铺满整块（刚显示、还没画出来时就是一整块白，录屏 / 截图），
    // 接上后顶栏出现、浏览器往下挪一次。现在一开始就留着位置，先显示空的顶栏（按钮灰着），接上后填内容
    static bool navShown(Tab t) => navVisible(t) || (navWanted(t) && (t.nativeBar || topInset(t) > 0));

    static void navAvailability(Tab t, bool ready)
    {
        if (t.navReady == ready) return;
        // 顶栏接上 / 断开记进日志（以前不记：窗口白屏、顶栏消失时看不出是不是这里）
        log("own bar", ready ? "attached" : "lost", t.type, t.name, t.revealedAt == 0 ? "not shown yet" : (Now - t.revealedAt) + " ms after shown");
        t.navReady = ready;
        t.clipKey = "";
        if (activeTab() == t) { scheduleLayout(); push(); }
    }

    static async Task retryNavConnection(Tab t)
    {
        var record = t.launchRecord;
        if (record == null || string.IsNullOrEmpty(record.navRetryUrl) || Now < t.navRetryAt || !t.OwnsWindow) return;
        var previous = navConn(t);
        if (previous != null && !previous.Closed) return;
        var endpoint = record.navRetryUrl;
        // 顶栏和发送保护状态检查共享连接。握手可能比最短退避时间长。
        t.navRetryAt = long.MaxValue;
        try
        {
            var restored = await wsCdp(endpoint);
            if (quitting || !tabs.Contains(t) || !t.OwnsWindow || navConn(t) != previous || t.launchRecord != record || record.navRetryUrl != endpoint) { restored.Close(); return; }
            t.navFailures = 0; t.unreadRevision++; t.pendingDecrease = null;
            t.cdp = record.cdp = restored;
            t.navSig = null; t.navCheckAt = 0;
            Js.Fire(Js.Catch(followTheme(restored, t.name, false)));
        }
        catch (Exception e)
        {
            if (navConn(t) != previous || t.launchRecord != record || record.navRetryUrl != endpoint) return;
            t.navFailures = Math.Min(4, t.navFailures + 1);
            t.navRetryAt = Now + Math.Min(30000, 5000 << (t.navFailures - 1));
            if (t.navFailures == 1) log("navigation reconnect", t.type, e.GetType().Name);
        }
        finally { if (t.navRetryAt == long.MaxValue) t.navRetryAt = 0; }
    }

    // R45：量到的顶栏高度存进设置（按环境，另外每种浏览器存一个最近的值）
    static int EstimateBrowserBand(uint dpi) => (int)Math.Round(86 * (dpi>0?dpi:96) / 96d);
    static int? savedTopH(Tab t)
    {
        var m = config.navTopH;
        string scale="@"+W.GetDpiForWindow(t.hwnd);
        if ((m.TryGetValue(t.key+scale,out int h)||m.TryGetValue("type:"+t.type+scale,out h)) && h>0 && h<=EstimateBrowserBand(W.GetDpiForWindow(t.hwnd))*3)return h;
        // Legacy measurements lack a DPI. A value from a different screen can hide page controls.
        return null;
    }

    static void rememberTopH(Tab t, int h)
    {
        var m = config.navTopH;
        bool changed = false;
        string scale="@"+W.GetDpiForWindow(t.hwnd);
        foreach (var k in new[] { t.key+scale,"type:"+t.type+scale })
            if (!string.IsNullOrEmpty(k) && Math.Abs((m.TryGetValue(k, out int cur) ? cur : 0) - h) > 1) { m[k] = h; changed = true; }
        var keys = m.Keys.ToList();
        if (keys.Count > 400) foreach (var k in keys.Take(keys.Count - 400)) m.Remove(k);
        if (changed) saveNav();   // 空闲时写盘，不卡界面
    }

    static int measureTopH(Tab t)
    {
        if (!W.IsWindow(t.hwnd)) return 0;
        if (!W.GetWindowRect(t.hwnd, out var wr)) return 0;
        int? bestTop = null; long bestArea = 0; nint h = 0;
        for (int i = 0; i < 32; i++)
        {
            h = W.FindWindowExW(t.hwnd, h, "Chrome_RenderWidgetHostHWND", null); if (h == 0) break;
            if ((win32.style(h) & WS_VISIBLE) == 0) continue;   // R45：看它自己的“可见”标志
            if (!W.GetWindowRect(h, out var r)) continue;
            long area = (long)(r.right - r.left) * (r.bottom - r.top);
            if (area > 0 && (bestTop == null || area > bestArea)) { bestTop = r.top - wr.top; bestArea = area; }
        }
        if (bestTop == null) return 0;
        double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
        return bestTop >= 20 * k && bestTop <= 260 * k ? bestTop.Value : 0;
    }

    // 浏览器刚显示时若等调试连接就绪才裁剪，原生顶栏会先闪一下。
    // 启用裁剪时优先沿用实测或保存的高度。连接超时不能自动切回原生顶栏。
    static int topInset(Tab t)
    {
        if (t?.type == SdType) return t.topH ?? 0;
        if (!navWanted(t) || t.nativeBar || t.mode == "dock" || !clipWanted(t)) return 0;
        // Never unclip on a transport timeout. Use a DPI-scaled estimate only until we can measure.
        return t.topH ?? savedTopH(t) ?? EstimateBrowserBand(W.GetDpiForWindow(t.hwnd));
    }

    // R43：找不到内容区子窗口时，用浏览器窗口的客户区高度减去网页可见高度
    static int clientH(nint h) => W.GetClientRect(h, out var cr) ? cr.bottom : 0;
    const int VP_SETTLE_MS = 600;
    sealed class VpInfo { public double ih, dpr; public bool fs; public int ch; public long at, asked; }
    static VpInfo vpOf(Tab t) => t.vpInfo == null ? null : J.To<VpInfo>(t.vpInfo);

    static int topFromViewport(Tab t)
    {
        var v = vpOf(t); if (v == null || Now - v.at > 5000) return 0;
        if (t.placedAt != 0 && (v.asked != 0 ? v.asked : v.at) < t.placedAt + VP_SETTLE_MS) return 0;
        var p = new W.POINT();
        if (!W.GetWindowRect(t.hwnd, out var wr) || !W.GetClientRect(t.hwnd, out var cr) || !W.ClientToScreen(t.hwnd, ref p)) return 0;
        if (Math.Abs(cr.bottom - v.ch) > 1) return 0;   // 量完以后窗口改过大小：等下一次量
        double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
        int top = (p.y - wr.top) + cr.bottom - (int)Math.Round(v.ih * v.dpr, MidpointRounding.AwayFromZero);
        return !v.fs && top >= 20 * k && top <= 260 * k ? top : 0;
    }

    static string childClasses(nint h)
    {
        var output = new List<string>(); nint c = 0;
        try { for (int i = 0; i < 16; i++) { c = W.FindWindowExW(h, c, null, null); if (c == 0) break; output.Add(win32.cls(c) + (W.IsWindowVisible(c) ? "" : "(hidden)")); } } catch { }
        return string.Join(",", output);
    }

    static bool refreshTopH(Tab t)
    {
        if (!navWanted(t) || t.nativeBar) return false;
        long now = Now; if (now - t.topHAt < 400) return false; t.topHAt = now;
        int h = measureTopH(t); string via = "window";
        if (h == 0) { h = topFromViewport(t); via = "page"; }
        if (h == 0)
        {
            if (t.topH == null || t.topH == 0)
                if (!t.topHLogged && ++t.topHTries > 25) { t.topHLogged = true; log("own bar: content area not found", t.type, win32.cls(t.hwnd), "children", childClasses(t.hwnd), "page", t.vpInfo != null ? t.vpInfo.ToJsonString() : "-"); }
            return false;
        }
        if (via != t.topVia) { t.topVia = via; log("own bar measure", t.type, via); }
        if (t.topH != null && Math.Abs(h - t.topH.Value) <= 1) { t.topCand = null; t.topCandAt = 0; return false; }
        if (via == "page" && t.topH != null)
        {   // R48：问网页量出来的新高度：连着两次（不同的两次读数）一样才换
            long at = vpOf(t)?.at ?? 0;
            if (t.topCand == null || Math.Abs(t.topCand.Value - h) > 1) { t.topCand = h; t.topCandAt = at; return false; }
            if (t.topCandAt == at) return false;
            t.topCand = null;
        }
        log("own bar top", t.type, t.topH?.ToString() ?? "-", "->", h); t.topH = h; rememberTopH(t, h); t.clipKey = ""; return true;
    }

    // R48：带上这个启动参数，翻译插件借调试接口打字时不弹“已开始调试此浏览器”那条
    const string SILENT_DEBUGGER = "--silent-debugger-extension-api";

    // ---- 标签页、地址
    static Dictionary<string, Task<string>> sessionsOf(Cdp conn) => conn.navSess ??= new Dictionary<string, Task<string>>();

    static Task<string> navSession(Cdp conn, string targetId)
    {
        var m = sessionsOf(conn);
        if (!m.TryGetValue(targetId, out var p))
        {
            p = Attach();
            m[targetId] = p;
            p.ContinueWith(_ => { if (m.TryGetValue(targetId, out var cur) && cur == p) m.Remove(targetId); }, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, Js.UiSched);
        }
        return p;
        async Task<string> Attach() => J.Str(J.Get(await conn.Send("Target.attachToTarget", new { targetId, flatten = true }, 4000), "sessionId"));
    }

    static async Task<JsonNode> navCall(Cdp conn, string targetId, string method, object prms = null, int timeout = 4000)
    {
        for (int i = 0; ; i++)
        {
            var session = navSession(conn, targetId); string sid = await session;
            try { return await conn.Send(method, prms ?? new { }, timeout, sid); }
            catch (Exception e)
            {
                if (i > 0 || !Regex.IsMatch(e.Message ?? "", "session", RegexOptions.IgnoreCase)) throw;
                var sessions = conn.navSess;
                if (sessions != null && sessions.TryGetValue(targetId, out var cur) && cur == session) sessions.Remove(targetId);
            }
        }
    }

    // Only an explicit rejection permits a second refresh. A timeout may mean
    // the first one already started, and focus can change during attachment.
    static async Task<bool> ReloadSelected(Cdp conn,string target,bool ignoreCache,Func<bool> selected)
    {
        for(int attempt=0;attempt<2 && selected();attempt++){
            var session=navSession(conn,target);
            string sid=await session;
            if(!selected())return false;
            try{
                await conn.Send("Page.reload",new {ignoreCache},5000,sid);
                return true;
            }catch(Cdp.ProtocolError error) when(error.Message is "Not attached to an active page" or "Session with given id not found"){
                if(conn.navSess.TryGetValue(target,out var current) && current==session)conn.navSess.Remove(target);
                if(attempt!=0)throw new InvalidOperationException("当前标签页连接已断开，请重新打开该标签页。");
            }
        }
        return false;
    }

    static bool navPage(JsonNode x) => x != null && J.Str(J.Get(x, "type")) == "page" && !Regex.IsMatch(J.S(x, "url"), "^devtools:", RegexOptions.IgnoreCase);
    static string navTitle(JsonNode x)
    {
        string title = J.S(x, "title").Trim();
        if (title != "") return title;
        string url = J.S(x, "url");
        return Regex.IsMatch(url, "^chrome://newtab|^chrome-search:|^about:blank", RegexOptions.IgnoreCase) ? "新标签页" : url;
    }

    static string navUrl(string text)
    {
        string s = (text ?? "").Trim(); if (s == "") return "";
        if (Regex.IsMatch(s, "^[a-z][a-z0-9+.-]*:", RegexOptions.IgnoreCase) && !Regex.IsMatch(s, @"^[^\s:/]+:\d+([/?#]|$)", RegexOptions.IgnoreCase))
            return Regex.IsMatch(s, "^(https?|file|ftp|chrome|chrome-extension|about|edge|view-source):", RegexOptions.IgnoreCase) ? s : "";
        if (!Regex.IsMatch(s, @"\s") && Regex.IsMatch(s, @"^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(/.*)?$", RegexOptions.IgnoreCase | RegexOptions.Singleline)) return "http://" + s;
        if (!Regex.IsMatch(s, @"\s") && Regex.IsMatch(s, @"^[^\s/?#]+\.[a-z\u00a1-\uffff]{2,}(:\d+)?([/?#].*)?$", RegexOptions.IgnoreCase | RegexOptions.Singleline)) return "https://" + s;
        return "https://www.google.com/search?q=" + Uri.EscapeDataString(s);
    }

    static string navSent = "";
    static JsTimer navTimer;
    // 轮询和第一次显示前的测量共用同一次读取
    static Task<JsonObject> readOwnBar(Tab t)
    {
        if (t.navReading == null)
        {
            var p = navRead(t);
            t.navReading = p;
            p.ContinueWith(_ => { if (t.navReading == p) t.navReading = null; }, Js.UiSched);
        }
        return t.navReading;
    }

    static string strOf(JsonNode v) => J.Str(v) ?? "";

    static async Task<JsonObject> navRead(Tab t)
    {
        long revision = t.navRevision;
        long layout = hostLayoutEpoch;
        var conn = navConn(t);
        bool current() => revision == t.navRevision && layout == hostLayoutEpoch && conn == navConn(t);
        if (conn == null) return new JsonObject { ["tabId"] = t.id, ["supported"] = false, ["nativeBar"] = t.nativeBar, ["hidden"] = topInset(t) > 0, ["tabs"] = new JsonArray() };
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos")).Where(navPage).ToList();
        if (!current()) return null;
        // 顺序：已有的保持原位，新开的排在后面（浏览器不告诉我们它自己的标签顺序）
        var order = t.navOrder ?? new List<string>(); var known = new HashSet<string>(order);
        var ids = new HashSet<string>(pages.Select(x => J.S(x, "targetId")));
        t.navOrder = order.Where(ids.Contains).Concat(pages.Select(x => J.S(x, "targetId")).Where(id => !known.Contains(id))).ToList();
        var byId = new Dictionary<string, JsonNode>();
        foreach (var x in pages) byId.TryAdd(J.S(x, "targetId"), x);
        string windowTitle = W.IsWindow(t.hwnd) ? win32.title(t.hwnd) : "";
        string sig = string.Join(",", t.navOrder) + "|" + windowTitle;
        string active = t.navActive != null && byId.ContainsKey(t.navActive) ? t.navActive : null;
        string initialActive = t.navActive;
        if (sig != t.navSig || active == null || Now - t.navCheckAt > 3000)
        {
            string title = Regex.Replace(windowTitle, " - (Google Chrome|SunBrowser|BitBrowser|比特浏览器|Chromium)$", "");
            var matches = pages.Where(x => J.Str(J.Get(x, "title")) == title).ToList();
            string preferred = (matches.Count == 1 && J.S(matches[0], "targetId") != "" ? J.S(matches[0], "targetId") : null) ?? active ?? t.navOrder.FirstOrDefault();
            active = preferred;
            if (pages.Count > 1)
            {
                async Task<bool> probe(string id)
                {
                    try { var r = await navCall(conn, id, "Runtime.evaluate", new { expression = "document.visibilityState", returnByValue = true }, 1500); return J.Str(J.At(r, "result", "value")) == "visible"; }
                    catch { return false; }
                }
                bool cached = conn.navSess != null && preferred != null && conn.navSess.ContainsKey(preferred);
                var first = preferred != null ? probe(preferred) : Task.FromResult(false);
                // 优先的那个可见就用它；卡死的网页不能让别的候选等一整个超时
                if (cached && !first.IsCompleted) await Task.WhenAny(first, Task.Delay(75));
                if ((!first.IsCompletedSuccessfully || !first.Result) && current())
                {
                    // 冷启动并发探测。首选页已经确认可见时，后台冻结页的超时不影响顶栏和显示。
                    var probes = pages.Select(x => J.S(x, "targetId") == preferred ? first : probe(J.S(x, "targetId"))).ToArray();
                    if (!await first)
                    {
                        var seen = await Task.WhenAll(probes);
                        var visible = pages.Where((_, i) => seen[i]).ToList();
                        if (visible.Count == 1) active = J.S(visible[0], "targetId");
                    }
                }
            }
            if (!current()) return null;
            t.navSig = sig; t.navCheckAt = Now;
        }
        // 探测期间用户点了别的标签：保留更新的选择
        if (t.navActive != initialActive) { if (t.navActive != null && byId.ContainsKey(t.navActive)) active = t.navActive; }
        else t.navActive = active;
        const string viewport = "[innerHeight,devicePixelRatio,document.fullscreenElement?1:0]";
        // R43 / R48：当前网页的可见高度（量原生顶栏用）；问之前、问完各量一次窗口高度，两次一样才算数
        if (active != null)
        {
            try
            {
                int ch0 = clientH(t.hwnd); long asked = Now;
                var r = await navCall(conn, active, "Runtime.evaluate", new { expression = viewport, returnByValue = true }, 1500);
                if (!current()) return null;
                var arr = J.At(r, "result", "value") as JsonArray;
                double ih = arr != null && arr.Count > 0 ? J.Num(arr[0]) : 0, dpr = arr != null && arr.Count > 1 ? J.Num(arr[1]) : 0;
                bool fs = arr != null && arr.Count > 2 && J.Truthy(arr[2]);
                int ch = clientH(t.hwnd);
                if (ih > 0 && dpr > 0 && ch > 0 && ch == ch0) t.vpInfo = J.Node(new VpInfo { ih = ih, dpr = dpr, fs = fs, ch = ch, at = Now, asked = asked });
            }
            catch { }
        }
        // 旧页测量即使超时也不应继续占用顶栏读取，切回后按新的布局再取。
        if (!current()) return null;
        bool canBack = false, canFwd = false;
        if (active != null)
        {
            try
            {
                var h = await navCall(conn, active, "Page.getNavigationHistory", new { }, 2000);
                if (!current()) return null;
                double ci = J.Num(J.Get(h, "currentIndex"));
                canBack = ci > 0; canFwd = ci < J.Arr(h, "entries").Count - 1; t.navHistory = h;
            }
            catch { if (current()) t.navHistory = null; }
        }
        // 图标：每次最多取 2 个网站（不拖慢顶栏），先取当前标签的
        if (!current()) return null;
        var want = pages.Where(x => navIcons.NeedsIcon(NavIconCache.Host(J.S(x, "url")), Now))
            .OrderByDescending(x => J.S(x, "targetId") == active ? 1 : 0).Take(2).ToList();
        if (activeTab() == t) loadNavIcons(conn, want);
        byId.TryGetValue(active ?? "", out var cur);
        var rows = t.navOrder.Select(id => byId[id]).Select(x =>
        {
            string url = J.S(x, "url");
            return new JsonObject { ["id"] = J.S(x, "targetId"), ["title"] = Js.Slice(navTitle(x), 0, 200), ["url"] = url.Length <= 16000 ? url : "", ["icon"] = navIcons.ForUrl(url) };
        }).ToList();
        if (!current()) return null;
        t.navPages = rows;
        config.pinnedTabs.TryGetValue(t.key ?? "", out var pins);
        var displayTabs = pins != null && pins.Count > 0 ? PinnedTabs.Compose(pins, rows, saveNav, t.PinBindings(conn)) : rows;
        if(active!=null && activeTab()==t && cur!=null && J.S(cur,"url") is "https://gemini.google.com/app" or "https://gemini.google.com/app/" &&
            displayTabs.Any(row=>J.S(row,"id")==active && J.S(row,"pinId")!="") && conn.checkedGeminiPins.Add(active))
            Js.Fire(CheckRestoredGemini(t,conn,active));
        return new JsonObject
        {
            ["tabId"] = t.id, ["supported"] = true, ["nativeBar"] = t.nativeBar, ["hidden"] = topInset(t) > 0, ["active"] = active,
            ["url"] = cur != null ? J.S(cur, "url") : "", ["canBack"] = canBack, ["canFwd"] = canFwd,
            ["downloadStatus"] = conn.downloads.Count>0 ? "busy" : conn.newDownload ? "new" : "",
            ["tabs"] = new JsonArray(displayTabs.Select(x => (JsonNode)x.DeepClone()).ToArray()),
        };
    }

    static void navSend(JsonNode v)
    {
        string key = v != null ? v.ToJsonString(J.Opts) : "";
        if (key == navSent || mainWin == null || mainWin.IsDestroyed) return;
        navSent = key; mainWin.Send("navbar", v);
    }

    static long themeAssertAt;
    static async Task navTick()
    {
        var t = activeTab();
        // R50 / R53：正在看的那个浏览器，每 2 秒先问网页“现在是深色吗”，只有不对时才重设
        if (t != null && t.type is "chrome" or "ads" or "bit" && !away() && Now - themeAssertAt > 2000)
        {
            themeAssertAt = Now; var c = themeConn(t);
            if (c != null && c.themeFollowing && c.pages.Count>0)
            {
                // Check the foreground tab and one rotating background tab, even in very large workspaces.
                var pages=c.pages.ToArray();
                var active=pages.FirstOrDefault(sid=>t.navActive!=null&&c.pageTarget.GetValueOrDefault(sid)==t.navActive);
                if(active!=null)Js.Fire(assertScheme(c,active));
                t.themeCursor%=pages.Length;
                var next=pages[t.themeCursor++];
                if(next!=active)Js.Fire(assertScheme(c,next));
            }
        }
        if (!navWanted(t) || away() || appLock.Locked) {
            if (t!=null && !away() && !appLock.Locked && pageBrand!=null) Js.Fire(SyncNativePageBrand(t));
            navSend(null); return;
        }
        if (t.navPolling) return;
        t.navPolling = true;
        long layout = hostLayoutEpoch;
        bool current() => layout == hostLayoutEpoch && activeTab() == t && navWanted(t) && !away() && !appLock.Locked;
        try
        {
            var existing = navConn(t);
            if (existing == null || existing.Closed) await retryNavConnection(t);
            if (!current()) return;
            var view = await readOwnBar(t);
            if (current())
            {
                if (view == null || (J.IsTrue(J.Get(view, "supported")) && J.Str(J.Get(view, "active")) != t.navActive)) navSoon(0);
                else if (J.IsTrue(J.Get(view, "supported")) && !string.IsNullOrEmpty(J.S(view, "active")))
                {
                    t.navMisses = 0; t.navMissSince = 0; t.navErrLogged = false;
                    t.navView = view; navAvailability(t, true); navSend(view);
                    Js.Fire(SyncPageBrand(t, view));
                }
                else unavailable();
            }
        }
        catch (Exception e)
        {
            if (!t.navErrLogged) { t.navErrLogged = true; log("own bar read", t.type, e.Message); }
            if (current()) unavailable();
        }
        finally { t.navPolling = false; }
        void unavailable()
        {
            // 偶尔读不到（电脑满载、网页卡一下）：已经接上的顶栏先按上次的内容留着，连续 6 秒都读不到才收起
            if (t.navMissSince == 0) t.navMissSince = Now;
            if (++t.navMisses < 2 && t.navReady) return;
            if (t.navReady && Now - t.navMissSince < 6000) return;
            navAvailability(t, false);
            t.navView = null;
            navSend(null);
        }
    }

    // R45：第一次点开一个浏览器时，显示之前先量顶栏
    static bool topGate(Tab t)
    {
        if (!navWanted(t) || t.nativeBar || t.mode == "dock" || t.topH != null || !clipWanted(t)) return false;
        int h = measureTopH(t);
        if (h != 0) { log("own bar top", t.type, "- ->", h, "before show"); t.topH = h; rememberTopH(t, h); t.clipKey = ""; return false; }
        // 量不到（浏览器还没把内容区建出来）：不再先按原样露出来等 0.8 秒——那样会先看到浏览器自己的顶栏、量完再剪掉，跳一下。
        // 改由第一次显示时在“看不见”的状态下量（topMeasureInPlace），显示区这段时间一直是加载动画
        return false;
    }

    // 第一次显示这个浏览器、还没量过它自己的顶栏：先把窗口整个剪成看不见再显示（浏览器照常排版、建出内容区），
    // 测量超时后仍按 topInset 决定裁剪，缺少实测和保存值时可按 DPI 估算，避免顶栏闪现。
    static bool topMeasureWanted(Tab t) =>
        !t.topMeasuring && Now >= t.topRetryAfter && t.topH == null && navWanted(t) && !t.nativeBar && t.mode == "child" && !t.lifted && clipWanted(t);

    static void topMeasureInPlace(Tab t)
    {
        var measuringWindow = t.hwnd;
        nint empty = W.CreateRectRgn(0, 0, 0, 0);
        if (empty == 0 || timedNative("measure hide", () => W.SetWindowRgn(t.hwnd, empty, false)) == 0) { if (empty != 0) W.DeleteObject(empty); t.topRetryAfter = Now + 3000; t.pendingReveal = true; scheduleLayout(); return; }
        t.topMeasuring = true;
        t.clipKey = "measuring";
        timedNative("measure show", () => showTab(t, true));
        long start = Now;
        setTimeout(poll, 30);
        void poll()
        {
            if (quitting || !tabs.Contains(t)) return;
            if (t.hwnd != measuringWindow || !t.OwnsWindow) { t.topMeasuring = false; t.topRetryAfter = 0; if (activeTab() == t && t.OwnsWindow) scheduleLayout(); return; }
            if (activeTab() != t)
            {
                // 切走不算测量完成。保留空裁剪，重新选中再量，避免后台窗口闪现。
                t.topMeasuring = false;
                t.topRetryAfter = 0;
                if (!navWanted(t)||t.nativeBar) unclip(t);
                t.pendingReveal = true;
                log("own bar measure paused", t.type);
                return;
            }
            int h = t.topH ?? measureTopH(t);
            if (h == 0 && Now - start >= 400) h = topFromViewport(t);
            if (h == 0 && Now - start < 2500 && activeTab() == t) { setTimeout(poll, 50); return; }
            t.topMeasuring = false;
            if (h != 0)
            {
                log("own bar top", t.type, "- ->", h, "measured hidden", Now - start, "ms");
                t.topH = h; rememberTopH(t, h);
                // 窗口保持看不见；接下来的摆放按量到的高度挪好位置、换成最终的剪裁（topClip）再显示，中间不露出原生顶栏
                t.clipKey = "";
                // 测量期间若关闭自定义顶栏或切回原生顶栏，后续布局不会再裁剪，必须先撤掉空区域。
                if (!navWanted(t)||t.nativeBar) timedNative("unclip", () => W.SetWindowRgn(t.hwnd, 0, true));
            }
            else
            {
                // 先放行本次显示，正常轮询会继续量；下次重新选中可重试隐藏测量。
                t.topRetryAfter = Now + 3000;
                log("own bar measure timeout", t.type);
                if (t.clipKey == "measuring" && topInset(t) == 0) { timedNative("unclip", () => W.SetWindowRgn(t.hwnd, 0, true)); t.clipKey = ""; }
            }
            t.pendingReveal = true;
            if (activeTab() == t) scheduleLayout();
        }
    }

}
