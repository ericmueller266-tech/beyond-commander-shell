using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 补丁不再作为浏览器扩展加载，改由指挥舱通过调试连接直接放进每个网页（R80）。
//
// 每个网页（ADS / 比特 / 谷歌分身里自动跟着的网页会话）：
//   1. 先在隔离环境注册输入保护，完整补丁无法读取时使用随宿主编译的同一份保护。
//      Page.enable 后，把 inject/bundle-isolated.js 放进名为 bt_patch 的隔离环境（网页自己的脚本看不到），
//      inject/bundle-main.js 放进网页环境（原扩展里 world: MAIN 的脚本）。以后每次打开 / 刷新都会自动先放进去。
//   2. 和隔离环境通信：不打开 Runtime 调试域（网页能检测到）。用一个一直挂着的 Runtime.evaluate(__btPump()) 取请求，
//      用 Runtime.evaluate(__btReply(...)) 回复。请求有：存储读写、跨站请求、在网页环境运行函数、模拟键盘输入、打开网页。
//   3. 指挥舱自己的页面（工作台首页、翻译数据页）用一个不存在的地址 https://beyond-commander.invalid/…，
//      浏览器请求时由指挥舱直接从补丁文件夹回内容（Fetch 拦截，不走网络、不走代理）。
//
// 旧扩展里的数据：一个环境第一次用新版打开时，先按旧方式带上扩展，读出它存的全部数据搬到指挥舱（PatchStore），
// 然后停用扩展、刷新网页。以后再打开就不带扩展了。
internal static partial class Core
{
    public const string EXT_ID = "cpkfemlfalbifibiffapobllbcekbgmc";
    public const string PAGE_HOST = "https://beyond-commander.invalid";
    const string WORLD = "bt_patch";
    static string injectIsolated, injectMain;
    static bool injectLoadLogged;
    // Only this fixed embedded resource is exposed. Never accept a path or
    // send the user's text when requesting the optional glyph fallback.
    internal static readonly Lazy<string> ComposerFont = new(() =>
    {
        using var font = typeof(Core).Assembly.GetManifestResourceStream("Beyond.ComposerFont")
            ?? throw new InvalidDataException("missing composer font");
        var bytes = new byte[checked((int)font.Length)];
        font.ReadExactly(bytes);
        return Convert.ToBase64String(bytes);
    });

    sealed class PatchPage { public long settingsRevision; public Cdp cdp; public string sid, label;
        int context;
        public bool greenDirty, greenUncertain;
        public int signalEditorContext;
        public string editorReader;
        CancellationTokenSource lifetime;
        public CancellationToken Lifetime => (lifetime ??= new()).Token;
        public int ctx
        {
            get => context;
            set
            {
                if (context == value) return;
                if (editorReader != null) ReleaseEditorReader(this, editorReader);
                context = value;
                signalEditorContext = 0;
                chat = false;
                helloAt = composingUntil = 0;
                origin = "";
                var old = lifetime;
                lifetime = null;
                old?.Cancel();
                old?.Dispose();
            }
        }
        public int[] signalWorlds=Array.Empty<int>(); public bool chat, fetchReady; public long helloAt, composingUntil; public string origin = ""; public bool green; public string isoId, mainId; public Task earlyCleanup; public int retryMainContext; }

    // ---------------------------------------------------------------- 绿色模式（只多开）
    // 打开后，这个浏览器的网页里不放任何指挥舱脚本：没有翻译、发送前检查、客户跟进、转写、指挥舱通知，只保留多开和窗口管理。
    // 指挥舱自己的页面（工作台，PAGE_HOST）照常能用：脚本先看地址，只在工作台里运行，聊天网站里什么都不做。
    // 设置存在 config.extra：greenMode（全局开关）、greenOverrides（单个窗口例外：key → true / false）。
    static bool greenGlobal => J.IsTrue(J.Get(config.extra, "greenMode"));
    static bool? greenOverride(string key)
    {
        var v = key == null ? null : J.Get(J.Get(config.extra, "greenOverrides"), key);
        return J.IsTrue(v) ? true : J.IsFalse(v) ? false : null;
    }
    static bool greenFor(string key) => greenOverride(key) ?? greenGlobal;
    static string greenIsolated, greenMain;
    static string onlyOnOwnPages(string src) =>
        "if(location.origin===" + System.Text.Json.JsonSerializer.Serialize(PAGE_HOST) + ")(0,eval)(" + System.Text.Json.JsonSerializer.Serialize(src) + ");";
    static (string iso, string main) injectSources(bool green)
    {
        if (!green) return (injectIsolated, injectMain);
        greenIsolated ??= onlyOnOwnPages(injectIsolated); greenMain ??= onlyOnOwnPages(injectMain);
        return (greenIsolated, greenMain);
    }
    // 切换可能跨越下一次用户确认。按顺序处理，保留原会话集合，不能刷新后来打开的标签。
    static readonly SemaphoreSlim greenSwitch = new(1,1);
    static async Task applyGreen(string message,string scope=null)
    {
        // 信号桌面端：换脚本要重新接管窗口（不关 Signal、不影响网页端）
        foreach (var (sdKey, link) in sdLinks.ToList())
            if ((scope==null || scope==sdKey) && greenFor(sdKey) != link.green) { log("green mode", sdKey, greenFor(sdKey) ? "on" : "off"); Js.Fire(Js.Catch(SdAction(sdKey, "reload"), e => log("green mode", sdKey, e.Message))); }
        var pages=patchPages.Where(p=>scope==null || envKeyFor(p.cdp)==scope).ToArray();
        await greenSwitch.WaitAsync();
        try { await applyGreenPages(message,pages,scope); }
        finally { greenSwitch.Release(); }
    }

    static async Task applyGreenPages(string message,PatchPage[] pages,string scope)
    {
        bool failed=false;
        foreach(var (conn,locks) in inputLocks.ToArray())
        {
            var env=envKeyFor(conn);
            if(env==null || scope!=null && env!=scope || !greenFor(env))continue;
            foreach(string sid in locks.Keys.ToArray())
                try { await removeInputLock(conn,sid,true); }
                catch(Exception e){failed=true;log("green input lock",e.Message);}
        }
        foreach (var p in pages)
        {
            if (!sessionAlive(p)) continue;
            string key = envKeyFor(p.cdp); if (key == null) continue;
            bool want = greenFor(key); if (want == p.green && !p.greenDirty) continue;
            if (p.greenUncertain) { failed=true; continue; }
            try
            {
                if (!want && !patchMigrated(key) && !injectBeforeMigration.Contains(key))
                {
                    // Keep the existing registration until migration has finished.
                    await migratePatchData(p.cdp,key,p.label);
                    if (!sessionAlive(p) || greenFor(key)!=want) continue;
                    if (!patchMigrated(key) && !injectBeforeMigration.Contains(key)) { failed=true; continue; }
                }
                if (p.earlyCleanup!=null) await p.earlyCleanup;
                if (!sessionAlive(p) || greenFor(key)!=want) continue;
                if (!p.greenDirty && (p.isoId == null || p.mainId == null)) { failed=true; continue; }
                p.greenDirty=true;
                if (p.isoId != null) {
                    await p.cdp.Send("Page.removeScriptToEvaluateOnNewDocument", new { identifier = p.isoId }, 8000, p.sid);
                    p.isoId=null;
                }
                if (p.mainId != null) {
                    await p.cdp.Send("Page.removeScriptToEvaluateOnNewDocument", new { identifier = p.mainId }, 8000, p.sid);
                    p.mainId=null;
                }
                var (iso, main) = injectSources(want);
                p.isoId = J.Str(J.Get(await p.cdp.Send("Page.addScriptToEvaluateOnNewDocument", new { source = iso, worldName = WORLD }, 20000, p.sid), "identifier"));
                p.mainId = J.Str(J.Get(await p.cdp.Send("Page.addScriptToEvaluateOnNewDocument", new { source = main }, 20000, p.sid), "identifier"));
                if (string.IsNullOrEmpty(p.isoId) || string.IsNullOrEmpty(p.mainId)) { p.greenUncertain=failed=true; continue; }
                await p.cdp.Send("Fetch.enable", FetchPatterns(want), 8000, p.sid);
                p.green = want;
                if (!sessionAlive(p) || greenFor(key)!=want) { message=null; continue; }
                await p.cdp.Send("Page.reload", new { }, 8000, p.sid);
                p.greenDirty=false;
                if (greenFor(key)!=want) message=null;
                log("green mode", p.label, want ? "on" : "off");
            }
            catch (Exception e) {
                // 注册命令超时可能已生效但没有返回标识，不能盲目重复注册。
                if (e is TimeoutException && p.greenDirty) p.greenUncertain=true;
                failed=true; log("green mode", p.label, e.Message);
            }
        }
        if(failed) toast("部分网页未能切换，请重新打开对应窗口后再发送。","warn");
        else if(message!=null) toast(message);
    }
    static readonly List<PatchPage> patchPages = new();

    static bool LoadInjectBundle()
    {
        if (!string.IsNullOrEmpty(injectIsolated) && !string.IsNullOrEmpty(injectMain)) return GuardClient.Current();
        try
        {
            injectIsolated = GuardClient.ReadAsset(PATCH_DIR, 1);
            injectMain = GuardClient.ReadAsset(PATCH_DIR, 2);
            if (string.IsNullOrWhiteSpace(injectIsolated) || string.IsNullOrWhiteSpace(injectMain)) throw new InvalidDataException("empty patch bundle");
            log("patch inject bundle", injectIsolated.Length / 1024, "KB +", injectMain.Length / 1024, "KB");
        }
        catch (Exception e) { injectIsolated = ""; injectMain = ""; if (!injectLoadLogged) { injectLoadLogged = true; log("patch inject bundle missing", e.Message); } }
        return injectIsolated != "";
    }

    // 这个调试连接属于哪个环境（ADS / 比特 / 谷歌分身），用它的 key 分开存数据
    static string envKeyFor(Cdp c)
    {
        if (c == null) return null;
        foreach(var pair in sdLinks)if(pair.Value.cdp==c)return pair.Key;
        var t = tabs.FirstOrDefault(x => x.cdp == c || x.pipe == c) ?? pending.FirstOrDefault(x => x.cdp == c || x.pipe == c);
        return string.IsNullOrEmpty(t?.key) ? null : t.key;
    }
    static async Task<string> waitEnvKey(Cdp c)
    {
        for (int i = 0; i < 50; i++) { var k = envKeyFor(c); if (k != null) return k; await sleep(200); }
        return null;
    }

    // 某个环境的旧扩展数据搬完了没有（没搬完的，启动时还要按旧方式带上扩展）
    static bool patchMigrated(string envKey) => !string.IsNullOrEmpty(envKey) && PatchStore.Exists(envKey) && PatchStore.For(envKey).Migrated;

    // The local WebView2 shell rejects external navigation. Managed chat
    // documents are loaded by the attached Chromium targets instead.
    // Embed the same registry used for both worlds. A profile or a migrated
    // extension must never be able to expand the host's document scope.
    static readonly (string[] Documents, string Check) ChatSites = LoadChatSites();
    static readonly string[] ChatDocuments = ChatSites.Documents;

    const string RegionalHostPrefix = @"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+";
    static (string[], string) LoadChatSites()
    {
        using var stream = typeof(Core).Assembly.GetManifestResourceStream("Beyond.ChatAdapters")
            ?? throw new InvalidDataException("Missing chat adapter registry");
        var documents = new List<string>();
        var routes = new List<string>();
        foreach (var site in JsonNode.Parse(stream)!.AsArray())
        {
            if (site!["desktop"]?.GetValue<bool>() == true) continue;
            foreach (var pattern in site["matches"]!.AsArray())
                documents.Add(pattern!.GetValue<string>()["https://".Length..]);
            foreach (var pattern in (site["translationMatches"] ?? site["matches"])!.AsArray())
            {
                // Chat health checks can have a narrower scope than document injection.
                var route = pattern!.GetValue<string>()["https://".Length..^1];
                int slash = route.IndexOf('/');
                string host = route[..slash];
                string domain = host.StartsWith("*.", StringComparison.Ordinal)
                    ? RegionalHostPrefix + Regex.Escape(host[2..])
                    : Regex.Escape(host);
                routes.Add(domain + (site["healthPath"]?.GetValue<string>() ?? Regex.Escape(route[slash..])));
            }
        }
        return (documents.ToArray(), "^https://(?:" + string.Join("|", routes) + ")");
    }

    // Fetch URL patterns also match text outside the host. Recheck the
    // registered host and path separately before applying the chat policy.
    static bool MatchesChatDocument(Uri uri, string pattern)
    {
        int slash = pattern.IndexOf('/');
        if (uri.Scheme != Uri.UriSchemeHttps || slash < 1 || !pattern.EndsWith('*') ||
            !uri.AbsolutePath.AsSpan().StartsWith(pattern.AsSpan(slash, pattern.Length-slash-1), StringComparison.Ordinal))
            return false;
        var host = pattern.AsSpan(0,slash);
        if (!host.StartsWith("*.", StringComparison.Ordinal))
            return uri.Host.AsSpan().Equals(host, StringComparison.OrdinalIgnoreCase);
        var domain = host[2..];
        if (domain.IsEmpty || uri.Host.Length <= domain.Length ||
            !uri.Host.AsSpan().EndsWith(domain, StringComparison.OrdinalIgnoreCase)) return false;
        return Regex.IsMatch(uri.Host[..^domain.Length], "^" + RegionalHostPrefix + "$");
    }

    static object FetchPatterns(bool green)
    {
        var patterns = new List<object> { new { urlPattern = PAGE_HOST + "/*", requestStage = "Request" } };
        if (!green)
            foreach (string site in ChatDocuments)
                patterns.Add(new { urlPattern = "https://" + site, resourceType = "Document", requestStage = "Response" });
        return new { patterns };
    }

    static JsonArray ChatPolicy(JsonArray headers)
    {
        var result = new JsonArray();
        var keep = new List<string>();
        foreach (var h in headers)
        {
            if (!J.S(h,"name").Equals("Permissions-Policy",StringComparison.OrdinalIgnoreCase))
                result.Add(h.DeepClone());
            else
                foreach (string part in Regex.Split(J.S(h,"value"), @",(?=\s*[a-zA-Z][\w-]*\s*=)"))
                    if (!string.IsNullOrWhiteSpace(part) && !Regex.IsMatch(part, @"^\s*publickey-credentials-(get|create)\s*=",RegexOptions.IgnoreCase))
                        keep.Add(part.Trim());
        }
        keep.Add("publickey-credentials-get=()");
        keep.Add("publickey-credentials-create=()");
        result.Add(new JsonObject { ["name"]="Permissions-Policy", ["value"]=string.Join(", ",keep) });
        return result;
    }

    // ---------------------------------------------------------------- 每个网页会话
    // 只在正常补丁不可用时保留独立注册。重试期间刷新仍有保护，恢复时先让完整脚本接手。
    static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Cdp, Dictionary<string, Task<string>>> inputLocks = new();
    static readonly Lazy<string> inputLockSource = new(() => {
        using var stream=typeof(Core).Assembly.GetManifestResourceStream("Beyond.ChatInputLock")
            ?? throw new InvalidDataException("Missing chat input lock");
        using var reader=new StreamReader(stream,Encoding.UTF8);
        return reader.ReadToEnd();
    });
    static async Task registerInputLock(Cdp conn,string sid,string key)
    {
        bool active()=>!quitting && !conn.Closed && conn.pages.Contains(sid) && key!=null && envKeyFor(conn)==key && !greenFor(key);
        if(!active())return;
        var locks=inputLocks.GetOrCreateValue(conn);
        async Task<string> install()
        {
            try {
                // Page.enable is required to keep the listener across navigation.
                await conn.Send("Page.enable",new {},3000,sid);
                if(!active())return "";
                var reg=await conn.Send("Page.addScriptToEvaluateOnNewDocument",
                    new {source=inputLockSource.Value,worldName=WORLD,runImmediately=true},3000,sid);
                var id=J.Str(J.Get(reg,"identifier"));
                return !string.IsNullOrEmpty(id)?id:throw new InvalidDataException("Missing input lock registration");
            } catch(Exception e){
                log("chat input lock",e.Message);
                // Still cover this document. Keep it tracked for a green-mode reload,
                // and allow the next injection attempt to retry registration.
                return "";
            }
        }
        if(!locks.TryGetValue(sid,out var pendingLock) || pendingLock.IsCompletedSuccessfully && pendingLock.Result=="")
            locks[sid]=pendingLock=install();
        await pendingLock;
        bool current()=>active() && locks.GetValueOrDefault(sid)==pendingLock;
        if(!current())return;
        // Older engines accept the registration but ignore runImmediately. The
        // standalone script is idempotent in the same isolated world as the pump.
        try {
            var tree=await conn.Send("Page.getFrameTree",new {},3000,sid);
            var frameId=J.Str(J.At(tree,"frameTree","frame","id"));
            if(!current() || string.IsNullOrEmpty(frameId) || !CHAT_URL.IsMatch(J.Str(J.At(tree,"frameTree","frame","url"))??""))return;
            var world=await conn.Send("Page.createIsolatedWorld",new {frameId,worldName=WORLD},3000,sid);
            int contextId=(int)J.N0(world,"executionContextId");
            if(!current() || contextId<=0)return;
            var result=await conn.Send("Runtime.evaluate",new {contextId,expression=inputLockSource.Value},3000,sid);
            if(J.Get(result,"exceptionDetails")!=null)log("chat input lock","current document failed");
        } catch(Exception e){log("chat input lock",e.Message);}
    }
    static async Task removeInputLock(Cdp conn,string sid,bool green)
    {
        if(!inputLocks.TryGetValue(conn,out var locks) || !locks.TryGetValue(sid,out var task))return;
        var id=await task;
        if(locks.GetValueOrDefault(sid)!=task || conn.Closed || !conn.pages.Contains(sid))return;
        if(id!="")await conn.Send("Page.removeScriptToEvaluateOnNewDocument",new {identifier=id},3000,sid);
        if(locks.GetValueOrDefault(sid)!=task)return;
        locks.Remove(sid);
        if(green && envKeyFor(conn) is string key && greenFor(key) && conn.pages.Contains(sid))
            await conn.Send("Page.reload",new {},8000,sid);
    }
    static void retryInjection(Cdp cdp, string sid, string label)
    {
        int tries = injectRetries.TryGetValue((cdp,sid), out var n) ? n + 1 : 1;
        if (quitting || cdp.Closed || cdp.pages?.Contains(sid) != true || tries > 6) { injectRetries.Remove((cdp,sid)); return; }
        injectRetries[(cdp,sid)] = tries;
        Js.SetTimeout(() => {
            if (!injectRetries.TryGetValue((cdp,sid),out int current) || current != tries) return;
            if (quitting || cdp.Closed || cdp.pages?.Contains(sid) != true) { injectRetries.Remove((cdp,sid)); return; }
            Js.Fire(Js.Catch(injectPage(cdp, sid, label)));
        }, 4000 * tries);
    }
    static async Task injectPage(Cdp cdp, string sid, string label, bool reloadOwn = true)
    {
        bool loaded=LoadInjectBundle();
        string key = await waitEnvKey(cdp);
        if (key == null) { log("patch inject", label, "no environment"); retryInjection(cdp,sid,label); return; }
        if (quitting || cdp.Closed || cdp.pages?.Contains(sid) != true) return;
        if(!loaded){
            await registerInputLock(cdp,sid,key);
            retryInjection(cdp,sid,label);
            return;
        }
        bool green = greenFor(key);
        if (!green && !patchMigrated(key) && !injectBeforeMigration.Contains(key)) { Js.Fire(Js.Catch(migratePatchData(cdp, key, label), e => log("patch migrate", label, e.Message))); return; }   // 搬完后会回来重新注入
        if (patchPages.Any(p => p.cdp == cdp && p.sid == sid)) return;
        var page = new PatchPage { cdp = cdp, sid = sid, label = label, green = green };
        var (srcIso, srcMain) = injectSources(green);
        patchPages.Add(page);
        string earlyId=null;
        try
        {
            // The small listener is independent of translator initialization,
            // Fetch interception and MAIN. Older engines ignore runImmediately.
            int end = green ? -1 : srcIso.IndexOf("/* end of early send lock */", StringComparison.Ordinal);
            if (end > 0)
            {
                try {
                    var early = await cdp.Send("Page.addScriptToEvaluateOnNewDocument",
                        new { source = srcIso[..end], worldName = WORLD, runImmediately = true }, 3000, sid);
                    earlyId = J.Str(J.Get(early, "identifier"));
                } catch { /* continue installing both complete bundles */ }
            }
            await cdp.Send("Page.enable", new { }, 8000, sid);
            await cdp.Send("Fetch.enable", FetchPatterns(green), 8000, sid);
            page.fetchReady = true;   // 指挥舱自己的页面（工作台）从这里开始能打开
            // 不用 runImmediately：后台被冻结的网页会让这一步一直等到超时。当前页面由取请求的循环自己放进去（会等网页解冻）
            page.isoId = J.Str(J.Get(await cdp.Send("Page.addScriptToEvaluateOnNewDocument", new { source = srcIso, worldName = WORLD }, 20000, sid), "identifier"));
            page.mainId = J.Str(J.Get(await cdp.Send("Page.addScriptToEvaluateOnNewDocument", new { source = srcMain }, 20000, sid), "identifier"));
        }
        catch (Exception e)
        {
            log("patch inject", label, e.Message); patchPages.Remove(page);
            await registerInputLock(cdp,sid,key);
            // 网页忙 / 被冻结：过一会儿再试（最多 6 次），不能就这样没有保护
            retryInjection(cdp,sid,label);
            // 第二段脚本注册失败时回收已经注册的第一段，避免下一次导航运行两次。
            if (page.isoId != null) await Js.Catch(cdp.Send("Page.removeScriptToEvaluateOnNewDocument", new { identifier = page.isoId }, 3000, sid));
            return;
        }
        finally
        {
            if (!string.IsNullOrEmpty(earlyId))
            {
                page.earlyCleanup=cdp.Send("Page.removeScriptToEvaluateOnNewDocument",new { identifier=earlyId },3000,sid);
                Js.Fire(Js.Catch(page.earlyCleanup));
            }
        }
        injectRetries.Remove((cdp,sid));
        Js.Fire(Js.Catch(removeInputLock(cdp,sid,false)));
        Js.Fire(Js.Catch(pumpPage(page), e => log("patch pump", label, e.Message)));
        if (!reloadOwn) return;
        // 打开时就是指挥舱自己的页面（当时还没拦截，显示的是“打不开”）：现在刷新一次
        try
        {
            var hist = await cdp.Send("Page.getNavigationHistory", new { }, 4000, sid);
            int idx = (int)J.N0(hist, "currentIndex");
            string url = J.Str(J.At(hist, "entries", idx, "url")) ?? "";
            if (url.StartsWith(PAGE_HOST + "/", StringComparison.Ordinal)) await cdp.Send("Page.reload", new { }, 4000, sid);
        }
        catch { }
    }

    static bool sessionAlive(PatchPage p) => patchPages.Contains(p) && !quitting && !p.cdp.Closed && p.cdp.pages?.Contains(p.sid) == true;

    static async Task EnsureDocumentScripts(PatchPage page, int ctx, bool chat)
    {
        var (iso, main) = injectSources(page.green);
        async Task<JsonNode> Evaluate(object args, int timeout)
        {
            var result = await page.cdp.Send("Runtime.evaluate", args, timeout, page.sid);
            if (J.Get(result, "exceptionDetails") != null) throw new InvalidOperationException("Document script failed");
            return J.At(result, "result", "value");
        }
        var pump = await Evaluate(new { contextId = ctx, expression = "typeof __btPump", returnByValue = true }, 5000);
        bool missing = J.Str(pump) != "function";
        if (missing) await Evaluate(new { contextId = ctx, expression = iso }, 15000);
        // The isolated pump can survive a main-world timeout. Probe the guard independently.
        bool needMain = chat
            ? !J.IsTrue(await Evaluate(new { expression = GUARD_PING_JS, returnByValue = true }, 5000))
            : missing || page.retryMainContext == ctx;
        if (needMain)
        {
            page.retryMainContext = ctx;
            await Evaluate(new { expression = main }, 15000);
        }
        page.retryMainContext = 0;
    }

    // 一直挂着取网页的请求；网页刷新 / 跳转后隔离环境会换一个，重新拿
    static async Task pumpPage(PatchPage page)
    {
        int failures = 0;
        while (sessionAlive(page))
        {
            int ctx;
            try
            {
                var tree = await page.cdp.Send("Page.getFrameTree", new { }, 5000, page.sid);
                string frameId = J.Str(J.At(tree, "frameTree", "frame", "id"));
                // 绿色模式：只有指挥舱自己的页面（工作台）有脚本；别的网页不建隔离环境、不取请求，过一会儿再看是不是到了工作台
                if (page.green && !(J.Str(J.At(tree, "frameTree", "frame", "url")) ?? "").StartsWith(PAGE_HOST, StringComparison.Ordinal)) { await sleep(2000); continue; }
                var w = await page.cdp.Send("Page.createIsolatedWorld", new { frameId, worldName = WORLD }, 5000, page.sid);
                ctx = (int)J.N0(w, "executionContextId");
                if (ctx <= 0) throw new Exception("no context");
                // 老内核不认 runImmediately：当前页面还没有运行时，就手动放一次（脚本自己防重复）
                string url = J.Str(J.At(tree, "frameTree", "frame", "url")) ?? "";
                await EnsureDocumentScripts(page, ctx, !page.green && CHAT_URL.IsMatch(url));
            }
            catch
            {
                // 冻结的后台网页会一直超时：不放弃，慢慢重试，网页解冻后马上接上
                if (++failures == 40) log("patch pump slow", page.label);
                await sleep(Math.Min(5000, 250 * failures)); continue;
            }
            if (!sessionAlive(page)) break;
            page.ctx = ctx;
            bool reconnect = !page.green;
            while (sessionAlive(page))
            {
                JsonNode r;
                try { r = await page.cdp.Send("Runtime.evaluate", new { contextId = ctx, expression = reconnect ? "__btPump(true)" : "__btPump()", awaitPromise = true, returnByValue = true }, 35000, page.sid); }
                catch { break; }
                if (!sessionAlive(page) || J.Get(r, "exceptionDetails") != null) break;
                reconnect = false;
                failures = 0;
                if (J.At(r, "result", "value") is JsonArray msgs)
                    foreach (var m in msgs) Js.Fire(Js.Catch(handlePatchMessage(page, ctx, m), e => log("patch op", page.label, e.Message)));
            }
            if (page.ctx == ctx) page.ctx = 0;
            await sleep(200);
        }
        patchPages.Remove(page);
    }

    static bool composingInPage(Tab t)
    {
        if (t == null || t.mode != "child") return false;
        if(t.type==SdType)return sdLinks.TryGetValue(t.key,out var sd)&&sd.ctx>0&&sd.composingUntil>Now;
        var conn = navConn(t);
        if (conn == null) return false;
        long now = Now;
        return patchPages.Any(p => p.cdp == conn && p.ctx != 0 && p.composingUntil > now &&
            (string.IsNullOrEmpty(t.navActive) || !conn.pageTarget.TryGetValue(p.sid, out var target) || target == t.navActive));
    }

    static Task patchReply(PatchPage page, int ctx, double id, bool ok, JsonNode value)
    {
        if (id <= 0 || page.ctx != ctx || page.cdp.Closed) return Task.CompletedTask;
        string expr = "__btReply(" + J.Num(id) + "," + (ok ? "true" : "false") + "," + (value?.ToJsonString() ?? "null") + ")";
        return Js.Catch(page.cdp.Send("Runtime.evaluate", new { contextId = ctx, expression = expr }, 15000, page.sid));
    }

    static readonly HashSet<string> DBG_ALLOWED = new() { "Input.dispatchKeyEvent", "Input.insertText" };

    // Check only the candidate for this composer. No global keyboard hook.
    // Never log, store or forward the body.
    internal static string DraftDecision(string text, string language)
    {
        if (string.IsNullOrWhiteSpace(text) || text.Length > 12000 || string.IsNullOrWhiteSpace(language)) return "block";
        if (SignalBridge.BridgeSendApi.ChineseProblem(text) == null) return language == "zh-CN" ? "review" : "ok";
        if (language is "zh-CN" or "yue" || language == "ja" && Regex.IsMatch(text, @"[ぁ-ヿ]")) return "review";
        return "block";
    }

    internal static string FinalDraftDecision(string text, string language, string stage)
    {
        // 替换前可核对空稿和待翻译原文。match 不授予写入或发送许可。
        if (stage == "inspect") return text != null && text.Length <= 12000 ? "match" : "block";
        // Empty captions are only valid for the model-checked media path.
        if (stage == "media") return text == "" ? "ok" : "block";
        if (stage == "voice") return DraftDecision(text, "en") == "ok" ? "ok" : "block";
        if (string.IsNullOrWhiteSpace(text) || text.Length > 12000) return "block";
        if (stage == "write") return DraftDecision(text, language);
        bool han = SignalBridge.BridgeSendApi.ChineseProblem(text) != null;
        if (stage == "confirmed") return han && language == "zh-CN" ? DraftDecision(text, language) : "block";
        if (stage != "send" || (han && language is not ("yue" or "ja"))) return "block";
        return DraftDecision(text, language);
    }

    // Evaluate in the page world. Editor instances are invisible to the
    // isolated world. Only a random, short-lived locator crosses into the page.
    const string ReadSendEditor = """
    function readSendEditor(tag, mode, control) {
      // Only CDP asks for diagnostics. Never return a caught error, node,
      // or draft fragment as the failure reason.
      let reason='read-error';
      const rejected=Symbol();
      function invalid(code='node-type') { reason=code; throw rejected; }
      // Only optional framework probes may fail open to the checked DOM.
      // A detected conflict or unsupported embed is always a hard failure.
      function probe(read) {
        try { return read(); }
        catch (e) { if (e===rejected) throw e; }
      }
      try {
        const nodes = typeof tag === 'string' ? document.querySelectorAll('[data-bt-read="' + tag + '"]') : [tag];
        const el = nodes[0];
        if (nodes.length !== 1 || !el?.isConnected || document.hidden) invalid('unavailable');
        if (typeof tag==='string') {
          const controls=document.querySelectorAll('[data-bt-submit-read="'+tag+'"]');
          if (controls.length>1) invalid('ambiguous');
          control=controls[0];
        }
        // A hidden message field mirrors the editor, it is not a second composer.
        // Inspect successful controls by form ownership, including external buttons
        // and inputs. Constructing FormData here would invoke page listeners.
        function bodyField(name) {
          const parts=name.replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z0-9\p{Script=Han}]+/u).filter(Boolean);
          if (parts.some(p=>/^(?:csrf|xsrf|token|id|ids|uuid|nonce|key|hash|signature|timestamp|type|url|metadata)$/.test(p))) return false;
          return parts.some(p=>/^(?:message|msg|caption|body|text|content|description|messagebody|messagetext|messagecontent|正文|消息|訊息|配文|说明|說明)$/.test(p));
        }
        function checked(text) {
          if (control===undefined && mode!=='form') return text;
          const forms=new Set([el,control].filter(Boolean).map(n=>n.form || n.closest('form')));
          for (const form of forms) {
            if (!form) continue;
            for (const n of form.elements) {
              if (!n.matches('input[type=hidden]:not(:disabled)') || !bodyField(n.name || n.id)) continue;
              const value=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').get.call(n);
              if (value!==n.value || value && value.replace(/\r\n?/g,'\n')!==text.replace(/\r\n?/g,'\n')) invalid('mismatch');
            }
          }
          return text;
        }
        if (mode==='form') return checked('');
        if (!el.getClientRects().length) invalid('unavailable');
        // Recheck the committed model in the dispatch task. An inspection without a submitter needs no event listeners.
        const commitProof=mode==='committed';
        if (typeof tag === 'string' && (mode==='media' || (commitProof && control) || location.protocol === 'file:' ||
            location.hostname==='web.snapchat.com' ||
            location.hostname==='www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))) {
          const expected = readSendEditor(el,mode,control);
          if (typeof expected !== 'string') return expected;
          // Signal has no MAIN guard. Re-read after final acknowledgement as well
          // as before dispatch, with a separate one-use check for the form submit.
          const suffixes=mode==='media' || commitProof ? ['', '-click', '-submit', '-enter'] : [''];
          for (const suffix of suffixes) {
            const event = 'bt-recheck-' + tag + suffix;
            const check = e => { if (readSendEditor(el,mode,control) === expected) e.preventDefault(); };
            el.addEventListener(event,check,{once:true});
            setTimeout(()=>el.removeEventListener(event,check),2200);
          }
          return expected;
        }
        // A preview without a caption control is distinct from an unreadable editor.
        // The host must still recheck the same surface if a control mounts during verification.
        if (mode==='media' && el.matches('dialog,[role=dialog],[aria-modal=true],.module-Modal,[class*="ForwardMessage"],.CompositionArea,footer,form,[class*="composer" i],[data-testid*="media-preview"],[data-testid="ptt-recording"],[data-testid="ptt-preview"]') && !el.matches('input,textarea,[contenteditable]')) {
          const fields='[contenteditable],[role=textbox],textarea,input:not([type]),input[type=text],.ql-editor,.ql-container,[data-lexical-editor],[data-slate-editor],.ProseMirror';
          const preview='video,canvas,audio,img,[role=img],[class*="Attachment" i],[data-testid*="attachment-preview" i],[data-testid*="media-preview" i],[data-testid*="ptt-"],[aria-label="Pause recording"],[aria-label="Stop recording"]';
          const description=control?.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ');
          const forward=control && el.contains(control) && el.matches('dialog,[role=dialog],[aria-modal=true],.module-Modal,[class*="ForwardMessage"]') &&
            [control.ariaLabel,description,control.title,control.value,control.textContent].some(s=>/^(?:forward(?: messages?)?|转发|轉發)$/i.test(s?.trim()));
          const draft=[...el.querySelectorAll(fields)].some(n=>!n.matches('input') ||
            !/search|搜索|搜尋|recipient|收件人/i.test([n.ariaLabel,n.placeholder].join(' ')));
          if (el.matches(fields) || draft || !(forward || el.matches(preview) || el.querySelector(preview) || [...el.querySelectorAll('input[type=file]')].some(n=>n.files?.length)) ||
              !el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})) invalid('unavailable');
          return checked('');
        }
        const reactProps = () => {
          const key=Object.getOwnPropertyNames(el).find(k=>k.startsWith('__reactProps$'));
          return key && el[key];
        };
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const value = Object.getOwnPropertyDescriptor(proto,'value').get.call(el);
          if (mode==='raw' || mode==='visible') return checked(value);
          if (value!==el.value) invalid('mismatch');
          const controlled=probe(()=>reactProps()?.value);
          if (controlled!=null && String(controlled)!==value) invalid('mismatch');
          // A DOM value or a tracker alone does not prove a framework commit.
          if (commitProof && typeof controlled!=='string') invalid('unavailable');
          const tracked=probe(()=>el._valueTracker?.getValue());
          if (tracked!==undefined && tracked!==value) invalid('mismatch');
          return checked(value);
        }
        if (!el.isContentEditable || el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false) invalid('unavailable');
        // Keep internal line breaks and emoji joiners. Only normalize browser
        // space substitutions and padding at the end of the draft.
        const normalize = s => s.replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ').replace(/[ \t\n]+$/,'');
        function emoji(value) {
          if (typeof value !== 'string' || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(value) ||
              /[\p{Letter}\p{Script=Han}\s]/u.test(value)) invalid();
          return value;
        }
        function dom(n) {
          if (n.nodeType === 3) return n.data;
          if (n.nodeType !== 1) return '';
          const style = getComputedStyle(n);
          if (n.hidden || style.display === 'none' || style.visibility !== 'visible' ||
              style.contentVisibility === 'hidden' || style.opacity === '0') {
            // An empty caret spacer is not a paragraph or a message. Never
            // discard hidden text, embedded images or custom editor nodes.
            if (n!==el && n.matches('span,div,br') && /^[ \t\r\n\u00a0\uFEFF\u200B]*$/.test(n.textContent) &&
                !n.querySelector(':not(br)') && !n.matches('[data-lexical-decorator],[data-slate-void]')) return null;
            invalid('hidden-node');
          }
          if (n.tagName === 'IMG') return emoji(n.alt);
          if (n.matches('object,embed,iframe,svg,canvas,video,audio,input,textarea,select,script,style')) invalid();
          if (n.matches('[data-slate-zero-width]') && /^[\uFEFF\u200B]*$/.test(n.textContent)) return '';
          if (n.tagName === 'BR') return n.parentNode.childNodes.length === 1 ? '' : '\n';
          let text = '', seen = false;
          for (const child of n.childNodes) {
            const part=dom(child);
            if (part==null) continue;
            if (seen && child.matches?.('p,div,li,[data-block=true]')) text += '\n';
            text += part;
            seen = true;
          }
          if (n!==el && n.matches('[contenteditable=false],[data-lexical-decorator],[data-slate-void]'))
            return emoji(text);
          return text;
        }
        const display = dom(el);
        if (mode === 'raw') return display;
        const visible = normalize(display);
        if (mode === 'visible') return checked(visible);
        // A readable model is independent evidence. Never discard a
        // mismatch because a different binding is absent or throws.
        const props=probe(reactProps);
        const direct=probe(()=>el.__lexicalEditor);
        let matched=false;
        const add = text => {
          if (typeof text !== 'string') invalid();
          if (normalize(text)!==visible) invalid('mismatch');
          matched=true;
        };
        const lexical = el.hasAttribute('data-lexical-editor') || el.querySelector('[data-lexical-text]') || direct;
        const quill = el.matches('.ql-editor');
        const draft = el.matches('[data-contents],[data-block],[data-offset-key]') || el.querySelector('[data-block],[data-offset-key],[data-contents]') || probe(()=>props?.editorState?.getCurrentContent);
        const slate = el.matches('[data-slate-editor]');
        const prose = el.matches('.ProseMirror');
        function leaf(n) {
          if (n.type === 'linebreak' || n.type === 'hard_break' || n.type === 'hardBreak') {
            if (n.text && n.text!=='\n') invalid();
            return '\n';
          }
          if (/emoji/i.test(n.type)) {
            const values = [n.text,n.emoji,n.alt,n.unicode,n.attrs?.emoji,n.attrs?.alt].filter(v=>typeof v==='string' && v);
            if (new Set(values).size !== 1) invalid();
            return emoji(values[0]);
          }
          if (typeof n.text !== 'string') invalid();
          return n.text;
        }
        function tree(n) {
          const children = n.children ?? n.content;
          if (Array.isArray(children) && !/emoji/i.test(n.type)) {
            if (n.text || (!children.length && n.type && n.type!=='paragraph')) invalid();
            return children.map(tree).join('');
          }
          if (n.type === 'paragraph' && !children && prose) return '';
          return leaf(n);
        }
        const blocks = children => children.map(tree).join('\n');
        const editors = new Set();
        function bind(editor) {
          if (!editor) return;
          if (lexical && typeof editor.getEditorState==='function' &&
              typeof editor.getRootElement==='function' && editor.getRootElement()===el) editors.add(editor);
          if (quill && editor.root===el && (probe(()=>typeof editor.getText==='function') ||
              probe(()=>typeof editor.getContents==='function'))) editors.add(editor);
          if (slate && Array.isArray(editor.children)) editors.add(editor);
          if (prose && editor.dom === el && editor.state?.doc) editors.add(editor);
        }
        // A DOM expando can still point at the previous commit. Walk back
        // down from HostRoot.current, including shared (bailed-out) subtrees.
        function committedPath(fiber) {
          const path=[], visited=new Set();
          for (; fiber; fiber=fiber.return) {
            if (path.length>=4096) return 'depth';
            if (visited.has(fiber)) return 'cycle';
            visited.add(fiber);
            path.push(fiber);
          }
          let parent=path.at(-1)?.stateNode?.current;
          if (!parent) {
            if (path.some(f=>f.alternate)) return 'fiber';
            return path;
          }
          // Bound total work across all sibling lists, not the position of
          // the composer in a long conversation. Detect cycles independently.
          visited.clear();
          for (let i=path.length-1; i>=0; i--) {
            const expected=path[i];
            let node=i===path.length-1 ? parent : parent.child;
            while (node && node!==expected && node!==expected.alternate) {
              if (visited.has(node)) return 'cycle';
              if (visited.size>=65536) return 'siblings';
              visited.add(node);
              node=node.sibling;
            }
            if (!node) return 'fiber';
            path[i]=parent=node;
          }
          return path;
        }
        function react(p) {
          if (!p) return;
          probe(()=>bind(p.editor));
          probe(()=>bind(p.editorRef?.current));
          probe(()=>bind(p.view));
          probe(()=>bind(p.quill));
          probe(()=>{
            const value=p.value;
            if (Array.isArray(value)) bind(value[0]);
            else if (lexical || quill || slate) bind(value);
            if (slate && Array.isArray(value) && value.every(n=>n?.children)) add(blocks(value));
          });
          if (draft) probe(()=>{
            const state=p.editorState;
            if (typeof state?.getCurrentContent==='function') editors.add(state);
          });
        }
        if (direct) probe(()=>{
          if (typeof direct.getEditorState!=='function') return;
          if (typeof direct.getRootElement==='function' && direct.getRootElement()!==el) invalid('wrong-root');
          editors.add(direct);
        });
        if (quill) {
          const container=el.closest('.ql-container');
          probe(()=>bind(el.__quill));
          probe(()=>bind(container?.__quill));
          // A cached binding can outlive a remount. Compare every instance for this root.
          if (container) probe(()=>bind(window.Quill?.find?.(container)));
        }
        if (prose) {
          probe(()=>bind(el.pmViewDesc?.view));
          probe(()=>{
            const doc=el.pmViewDesc?.node;
            if (doc?.type?.name==='doc') add(blocks(doc.toJSON().content ?? []));
          });
        }
        if (lexical || quill || draft || slate || prose) {
          react(props);
          for (const key of probe(()=>Object.getOwnPropertyNames(el)) || []) {
            if (key.startsWith('__lexicalEditor')) probe(()=>bind(el[key]));
          }
          // Quill manages its own DOM. Its React owner can be on the
          // container above the editable root, with only a local ref.
          const owner=quill ? el.closest('.ql-container') : null;
          const roots=owner ? [el,owner,owner.parentElement].filter(Boolean) : [el];
          for (const root of roots) {
            const path=probe(()=>{
              const key=Object.getOwnPropertyNames(root).find(k=>k.startsWith('__reactFiber$'));
              return key && committedPath(root[key]);
            });
            if (!Array.isArray(path)) continue;
            for (let i=0;i<path.length;i++) {
              if (i>=32 && (editors.size || matched)) break;
              const fiber=path[i];
              react(probe(()=>fiber.memoizedProps));
              if (lexical || quill) {
                probe(()=>bind(fiber.stateNode?.editor));
                probe(()=>bind(fiber.ref?.current));
                let hook=probe(()=>fiber.memoizedState);
                for (let j=0; hook && j<32; j++,hook=probe(()=>hook.next)) {
                  const value=probe(()=>hook.memoizedState);
                  probe(()=>bind(value?.current));
                  probe(()=>bind(value));
                }
              }
              let dep=probe(()=>fiber.dependencies?.firstContext);
              for (let j=0; dep && j<16; j++,dep=probe(()=>dep.next)) {
                const ctx=probe(()=>dep.memoizedValue);
                probe(()=>bind(Array.isArray(ctx) ? ctx[0] : ctx));
                if (slate) probe(()=>bind(ctx?.editor));
              }
            }
          }
          let readable=0;
          for (const editor of editors) probe(()=>{
            if (lexical) {
              const state = editor.getEditorState();
              // Custom emoji nodes can reject JSON export. Only use the
              // committed root inside its own read scope, never DOM text.
              const json = probe(()=>state.toJSON());
              if (json) add(blocks(json.root.children));
              else add(state.read(()=>{
                const root=state._nodeMap.get('root'), text=root.getTextContent();
                const nodes=root.getChildren?.();
                // Lexical separates blocks with two newlines. A custom block
                // counts as a paragraph only when the editor binds its key
                // to the corresponding direct <p>. Keep breaks inside it.
                if (!Array.isArray(nodes) || nodes.length<2 ||
                    !nodes.every((n,i)=>n.isInline?.()===false && (n.getType?.()==='paragraph' ||
                      el.childNodes.length===nodes.length && el.childNodes[i].nodeName==='P' &&
                      probe(()=>editor.getElementByKey(n.getKey()))===el.childNodes[i]))) return text;
                const lines=nodes.map(n=>n.getTextContent());
                if (lines.some(s=>typeof s!=='string') || lines.join('\n\n')!==text) invalid('mismatch');
                return lines.join('\n');
              }));
            } else if (quill) {
              // Quill getText omits embeds. Delta retains their positions.
              const text=probe(()=>editor.getText());
              const delta=probe(()=>{
                const ops=editor.getContents?.().ops;
                if (!ops) return;
                const plain=ops.map(o=>typeof o.insert==='string'?o.insert:'').join('');
                if (typeof text==='string' && normalize(text)!==normalize(plain)) invalid('mismatch');
                return ops.map(({insert})=>{
                  if (typeof insert === 'string') return insert;
                  if (Object.keys(insert).length !== 1 || !insert.emoji) invalid();
                  return emoji(insert.emoji.value ?? insert.emoji);
                }).join('');
              });
              if (typeof delta==='string') add(delta);
              else if (typeof text==='string') add(text);
              else return;
            } else if (draft) add(editor.getCurrentContent().getPlainText('\n'));
            else if (slate) add(blocks(editor.children));
            else if (prose) add(blocks(editor.state.doc.toJSON().content ?? []));
            readable++;
          });
          if (readable>1) invalid('ambiguous');
          if ((mode==='media' || commitProof) && !matched) invalid('unavailable');
        } else {
          const children=probe(()=>props?.children);
          if (typeof children==='string') add(children);
        }
        const value=probe(()=>props?.value);
        if (typeof value==='string') add(value);
        if (commitProof && !matched) invalid('unavailable');
        return checked(visible);
      } catch { return mode==='host' || mode==='media' || mode==='committed' ? {reason} : null; }
    }
    """;

    // Only a checked string can match expected. A visible-only read is
    // restricted to discarding an old draft, never proof of a sendable body.
    // Only allow fixed reason codes into the log. Neither a page-supplied
    // value nor a CDP exception is safe to print, even on failed reads.
    static async Task<string> SendEditorFailure(PatchPage page, string tag, string expected, bool requireModel, bool visibleOnly = false, bool commitProof = false)
    {
        try
        {
            string mode = visibleOnly ? "visible" : commitProof ? "committed" : requireModel ? "media" : "host";
            var check = await ReadCurrentEditor(page, tag, mode);
            if (J.Get(check,"exceptionDetails") != null) return "read-error";
            var value = J.At(check,"result","value");
            if (J.IsStr(value)) return J.Str(value) == expected ? null : "mismatch";
            var code = J.Get(value,"reason");
            if (!J.IsStr(code)) return "read-error";
            var reason = J.Str(code);
            return reason switch {
                "unavailable" or "hidden-node" or "node-type" or "wrong-root" or "ambiguous" or "mismatch" => reason,
                _ => "read-error"
            };
        }
        catch (TimeoutException) { return "timeout"; }
        catch (Exception) { return "cdp-error"; }
    }

    static bool DraftSessionReady(PatchPage page, int ctx, string key) =>
        ctx > 0 && page.ctx == ctx && page.chat && !page.green && !page.greenDirty && !string.IsNullOrEmpty(key) &&
        (sessionAlive(page) || SdAlive(key,page)) && envKeyFor(page.cdp) == key && !greenFor(key);

    static async Task handlePatchMessage(PatchPage page, int ctx, JsonNode m)
    {
        double id = J.N0(m, "id");
        string op = J.Str(J.Get(m, "op")) ?? "";
        var d = J.Get(m, "data");
        string key = envKeyFor(page.cdp);
        try
        {
            JsonNode v = null;
            switch (op)
            {
                case "composerFont":
                    v = ComposerFont.Value;
                    break;
                case "verifyDraft":
                case "checkDraft":
                    if (!DraftSessionReady(page,ctx,key))
                        throw new Exception("当前窗口发送保护未就绪");
                    var decision = op == "verifyDraft"
                        ? FinalDraftDecision(J.S(d,"text"), J.S(d,"language"), J.S(d,"stage"))
                        : DraftDecision(J.S(d,"text"), J.S(d,"language"));
                    if (op == "verifyDraft") {
                        string tag = J.S(d,"tag");
                        if (!Regex.IsMatch(tag ?? "", @"\A[0-9a-f-]{36}\z")) throw new Exception("无法定位输入框");
                        var lifetime = page.Lifetime;
                        string stage = J.S(d, "stage");
                        bool requireModel = J.IsTrue(J.Get(d,"requireModel")) || stage is "media" or "voice" || (stage != "write" && SdAlive(key,page));
                        bool commitProof = requireModel && J.IsTrue(J.Get(d,"commitProof")) && stage is "inspect" or "send" or "confirmed";
                        var failure = await SendEditorFailure(page,tag,J.S(d,"text"),requireModel,commitProof:commitProof);
                        // A legacy "match" only means the visible draft was readable.
                        if (commitProof && stage == "inspect" && decision == "match" && failure == null)
                            decision = "committed";
                        // A stale model can prevent deletion of the very draft
                        // that caused a mismatch. A second exact visible read
                        // can authorize disposal only, never a body or a send.
                        if (failure == "mismatch" && stage == "inspect" && decision == "match" &&
                            !requireModel && J.IsTrue(J.Get(d,"allowClear")) && !string.IsNullOrEmpty(J.S(d,"text")) &&
                            !lifetime.IsCancellationRequested && DraftSessionReady(page,ctx,key)) {
                            failure = await SendEditorFailure(page,tag,J.S(d,"text"),false,visibleOnly:true);
                            decision = "clear-only";
                        }
                        if (failure != null) log("ReadSendEditor",failure);
                        if (failure != null || lifetime.IsCancellationRequested || !DraftSessionReady(page,ctx,key))
                            decision = "block";
                    }
                    v = JsonValue.Create(decision);
                    break;
                case "imeState":
                    if (page.ctx == ctx && !page.green)
                        page.composingUntil = J.IsTrue(J.Get(d,"active")) ? Now + 15000 : 0;
                    return;
                case "sdTyping":
                    v=await SignalTyping(page,ctx,key,d);
                    break;
                case "googleTranslate":
                    if (!DraftSessionReady(page,ctx,key) || quitting || away() || appLock?.Locked == true ||
                        activeTab() is not Tab tab || tab.key != key || !tab.OwnsWindow ||
                        !WindowIntent.InFront(hostHwnd, tab.hwnd, W.GetForegroundWindow()))
                        throw new Exception("请在当前聊天窗口打开谷歌翻译");
                    v = JsonValue.Create(ToggleGoogleTranslate(mainWin));
                    break;
                case "replyRead":
                case "replyDue":
                    if(page.ctx==ctx&&!page.green&&tabs.FirstOrDefault(t=>t.key==key) is Tab reminder &&
                       Guid.TryParseExact(J.S(d,"token"),"D",out var token)){
                        var label=new string(J.S(d,"name").Where(c=>!char.IsControl(c)).Take(50).ToArray());
                        ReplyCard.Update(page,reminder,token.ToString(),label.Length>0?label:"当前会话",op=="replyRead");
                    }
                    break;
                case "petTyping":
                    if(page.chat && !page.green && page.ctx==ctx)desktopPet?.AddTyping((int)J.N0(d,"count"));
                    return;
                case "hello":
                    if (ctx <= 0 || page.ctx != ctx || page.cdp.Closed || quitting) return;
                    page.chat = true; page.helloAt = Now; page.origin = J.Str(J.Get(d, "url")) ?? "";
                    if (!page.green && !string.IsNullOrEmpty(page.sid) && page.editorReader == null)
                        Js.Fire(PrepareEditorReader(page));
                    if (googleWindow != null) PaintGoogleButton(page);
                    return;
                case "sharedReplies":
                    if(page.ctx!=ctx||!page.chat||page.green||string.IsNullOrEmpty(key))throw new Exception("聊天窗口未就绪");
                    v=ExchangeReplies("patch:"+key+"\n"+page.origin,d);
                    break;
                case "workspaceProfile":
                    {
                        bool Current() => page.ctx == ctx && !page.cdp.Closed && envKeyFor(page.cdp) == key && !quitting;
                        if (!Current()) throw new Exception("页面已切换，请重新操作。");
                        var envStore = store(key);
                        var profile = envStore.GetOrCreateProfile();
                        if (!await envStore.ConfirmSaved() || !Current() ||
                            J.S(envStore.Get(false, [PatchStore.ProfileKey]), PatchStore.ProfileKey) != profile)
                            throw new Exception("无法确认分身标识，请重试。");
                        v = JsonValue.Create(profile);
                        break;
                    }
                case "storage.get":
                    {
                        var envStore = store(key);
                        var requestedKeys = J.Items(J.Get(d, "keys")).Select(x => J.Str(x)).ToArray();
                        var readAll = J.IsTrue(J.Get(d, "all"));
                        v = withSharedKeys(envStore.Get(readAll, requestedKeys), requestedKeys);
                        if (J.IsTrue(J.Get(d, "withCrmRevision")))
                        {
                            string version = readAll ? envStore.PackRevision : requestedKeys is [PatchStore.AliasKey]
                                ? envStore.AliasRevision : envStore.CrmRevision;
                            v = new JsonObject { ["crmRevision"] = version, ["snapshot"] = v };
                        }
                        break;
                    }
                case "storage.set":
                    {
                        // 指挥舱统一的 AI 密钥是读的时候叠加上去的：存的时候去掉，不往环境自己的设置里写一份
                        var items = J.Get(d, "items") as JsonObject ?? new JsonObject();
                        var envStore = store(key);
                        foreach (var (itemKey, incoming) in items.ToList())
                            if (itemKey.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal))
                                items[itemKey] = AiKeys.Strip(incoming, J.Get(envStore.Get(false, new[] { itemKey }), itemKey))?.DeepClone();
                        if(page.ctx!=ctx||page.cdp.Closed)throw new Exception("页面已切换，请重新操作。");
                        var revision = J.Has(d, "crmRevision") ? J.S(d, "crmRevision") : null;
                        var remove = J.Get(d, "remove");
                        if (remove != null && remove is not JsonArray) throw new InvalidDataException("撤销请求格式无效");
                        broadcastStorage(key,envStore.Set(items, revision, (remove as JsonArray)?.Select(J.Str).ToArray()));
                        break;
                    }
                case "railLayoutAll":
                    {
                        // 侧栏布局「用到所有浏览器」：把顺序、大小、固定的按钮写进每个环境，打开着的网页马上换
                        var layout = J.Get(d, "layout") as JsonObject; var pins = J.Get(d, "pins") as JsonArray;
                        if (layout == null || pins == null || layout.ToJsonString().Length > 4000 || pins.Count > 40) throw new Exception("布局无效");
                        int envs = 0;
                        foreach (var env in PatchStore.EnvKeys())
                        {
                            var items = new JsonObject { ["bt:rail:layout:v1"] = layout.DeepClone(), ["bt:rail:pins:v1"] = pins.DeepClone() };
                            broadcastStorage(env, PatchStore.For(env).Set(items)); envs++;
                        }
                        v = new JsonObject { ["envs"] = envs };
                        break;
                    }
                case "storage.remove":
                    broadcastStorage(key, store(key).Remove(J.Items(J.Get(d, "keys")).Select(x => J.Str(x)).ToList()));
                    break;
                case "storage.clear":
                    broadcastStorage(key, store(key).Clear());
                    break;
                case "storage.keys":
                    v = new JsonArray(store(key).Keys().Select(k => (JsonNode)k).ToArray());
                    break;
                case "storage.bytes":
                    v = store(key).Bytes(J.Get(d, "keys") is JsonArray ks ? ks.Select(x => J.Str(x)).ToList() : null);
                    break;
                case "fetch":
                    try{v = await RunPatchFetch(page,ctx,d);}
                    catch(OperationCanceledException){throw new Exception("翻译请求超时，请稍后重试。");}
                    catch(HttpRequestException e){throw new Exception(PatchNetworkError(e.HttpRequestError));}
                    break;
                case "bubble":
                    {
                        // 翻译气泡历史（原来在扩展的 IndexedDB 里）：按环境另存一个文件
                        var bs = PatchStore.For(key + "#bubbles");
                        string origin = J.Str(J.Get(d, "origin")) ?? "", mode = J.Str(J.Get(d, "mode")) ?? "";
                        string bk = origin + "\n" + (J.Str(J.Get(d, "key")) ?? "");
                        if (mode == "read") v = J.Get(bs.Get(false, new[] { bk }), bk)?.DeepClone();
                        else if (mode == "save") { bs.Set(new JsonObject { [bk] = J.Str(J.Get(d, "value")) }); if (!bs.migrated) bs.MarkMigrated(); }
                        else if (mode == "clear") bs.Remove(bs.Keys().Where(k => k.StartsWith(origin + "\n", StringComparison.Ordinal)).ToList());
                        break;
                    }
                case "execMain":
                    {
                        string src = J.Str(J.Get(d, "src")) ?? "";
                        string args = J.Get(d, "args")?.ToJsonString() ?? "[]";
                        var r = await page.cdp.Send("Runtime.evaluate", new { expression = "(" + src + ").apply(null," + args + ")", awaitPromise = true, returnByValue = true }, 30000, page.sid);
                        if (J.Get(r, "exceptionDetails") != null) throw new Exception("页面脚本出错");
                        v = J.At(r, "result", "value")?.DeepClone();
                        break;
                    }
                case "dbg":
                    {
                        string method = J.Str(J.Get(d, "method")) ?? "";
                        if (!DBG_ALLOWED.Contains(method)) throw new Exception("不支持的操作");
                        v = (await page.cdp.Send(method, J.Get(d, "params")?.DeepClone() ?? new JsonObject(), 10000, page.sid))?.DeepClone() ?? new JsonObject();
                        break;
                    }
                case "openUrl":
                    {
                        string url = J.Str(J.Get(d, "url")) ?? "";
                        if (!Regex.IsMatch(url, "^(https?://|" + Regex.Escape(PAGE_HOST) + ")")) throw new Exception("地址无效");
                        await page.cdp.Send("Target.createTarget", new { url }, 8000);
                        break;
                    }
                case "dataInfo":
                    {
                        // 资料与备份页：这个窗口的补丁资料保存在哪（指挥舱按窗口加密保存）
                        var fi = new FileInfo(PatchStore.FileFor(key));
                        v = new JsonObject { ["dir"] = PatchStore.Dir, ["bytes"] = fi.Exists ? fi.Length : 0, ["modified"] = fi.Exists ? fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm") : "" };
                        break;
                    }
                case "listenStart": case "listenStop": case "listenStatus": case "listenCancel": case "listenInstall":
                    // 聊天页翻译侧栏的「录音转写」（Core.W6_Listen.cs）
                    v = await listenOp(op);
                    break;
                case "openFolder":
                    {
                        // 资料与备份页的“打开文件夹”：只开已存在的本机文件夹，用资源管理器打开
                        string path = J.Str(J.Get(d, "path")) ?? "";
                        if (!Regex.IsMatch(path, @"^[A-Za-z]:\\") || path.Contains("..") || path.IndexOfAny(new[] { '"', '<', '>', '|', '*', '?' }) >= 0 || !Directory.Exists(path)) throw new Exception("这个文件夹不存在");
                        path = Path.GetFullPath(path);
                        string relative = Path.GetRelativePath(ROOT, path);
                        if (Path.IsPathRooted(relative) || relative == ".." || relative.StartsWith(@"..\", StringComparison.Ordinal))
                            throw new Exception("只能打开应用目录内的文件夹");
                        for (var dir = new DirectoryInfo(path); dir != null && !dir.FullName.Equals(ROOT, StringComparison.OrdinalIgnoreCase); dir = dir.Parent)
                            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) throw new Exception("不能打开链接目录");
                        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe") { ArgumentList = { path }, UseShellExecute = false })?.Dispose();
                        break;
                    }
                default: throw new Exception("unknown op " + op);
            }
            await patchReply(page, ctx, id, true, v);
        }
        catch (Exception e) { await patchReply(page, ctx, id, false, e.Message); }
    }

    // 在某个环境里一个已注入补丁的网页的隔离环境里运行一段脚本（原来是问扩展后台）
    static PatchPage patchPageFor(Cdp conn, bool needChat = true) =>
        patchPages.Where(p => p.cdp == conn && p.ctx > 0 && (!needChat || p.chat)).OrderByDescending(p => p.helloAt).FirstOrDefault();
    static async Task<JsonNode> patchEval(PatchPage p, string expression, int timeout = 8000) =>
        await p.cdp.Send("Runtime.evaluate", new { contextId = p.ctx, expression, awaitPromise = true, returnByValue = true }, timeout, p.sid);

    static PatchStore store(string key)
    {
        if (string.IsNullOrEmpty(key)) throw new Exception("还不知道这个网页属于哪个环境，请稍后再试");
        return PatchStore.For(key);
    }

    // 同一个环境里所有打开的补丁网页都收到存储变化（chrome.storage.onChanged）
    // 全局翻译通道的来源（微软 / 谷歌 / 本机混元，或者首页 AI 密钥里的一把）→ 翻译设置里的通道名；密钥删了返回 null
    static string globalChannelProvider(string source) => source switch
    {
        "" => null,
        "edge" or "google" or "hymt" => source,
        _ => AiKeys.All().FirstOrDefault(r => J.S(r, "id") == source) is JsonObject g ? AiKeys.ProfileId(g) : null,
    };
    // 全局翻译设置：界面传来的选择 → 要写进翻译设置的值（顶层），以及每个聊天单独存的那几项（perChat）。
    // 只认白名单里的字段和取值；空字符串 = 这一项不统一。
    static readonly HashSet<string> GT_LANGS = new(StringComparer.Ordinal) { "en", "zh-CN", "ja", "ko", "yue", "es", "fr", "de", "pt", "ru", "it", "nl", "pl", "tr", "ar", "id", "vi", "th", "ms", "hi", "tl", "da","sv","fi","el","ga","cs","sk","hu","ro","bg","hr","sl","et","lv","lt","mt","uk","be","no","se","is","sr","bs","cnr","mk","sq","lb","rm","ca","la","cy","eu","gl","gd","fo","hy","ka","az","kk" };
    static Dictionary<string, JsonNode> globalTranslationValues(JsonObject o, out Dictionary<string, JsonNode> perChat, bool restore = false)
    {
        var top = new Dictionary<string, JsonNode>();
        perChat = new Dictionary<string, JsonNode>();
        string str(string f) => J.Str(J.Get(o, f)) ?? "";
        var selected = new Dictionary<string,string>();
        foreach (var l in new[] { "draft", "bubble", "reverse" })
        {
            if (str(l) == "") continue;
            string p = globalChannelProvider(str(l));
            if (p==null) {
                if (restore) continue;
                throw new Exception("选的通道已经不在了（密钥可能被删了），请重新选择。");
            }
            if (!restore && selected.TryGetValue(p,out string other) && other!=str(l))
                throw new Exception("同一服务商的输入、消息和回翻共用一份配置，请选择同一把密钥。");
            selected[p]=str(l);
            top[l] = p; perChat[l] = p;
        }
        if (str("lang") != "") { if (!GT_LANGS.Contains(str("lang"))) throw new Exception("对方语言无效"); top["lang"] = str("lang"); perChat["lang"] = str("lang"); }
        if (str("tone") != "") { if (str("tone") is not ("custom" or "natural" or "formal" or "faithful")) throw new Exception("语气无效"); top["tone"] = str("tone"); perChat["tone"] = str("tone"); }
        if (str("translationContext") != "") { if (!int.TryParse(str("translationContext"), out var n) || n < 0 || n > 12) throw new Exception("上下文条数无效"); top["translationContext"] = n; perChat["translationContext"] = n; }
        if (str("context") != "") { if (!int.TryParse(str("context"), out var n) || n < 0 || n > 8) throw new Exception("智能回复参考条数无效"); top["context"] = n; }
        if (str("sendMode") != "") { if (str("sendMode") is not ("shortcut" or "quick" or "direct" or "strict")) throw new Exception("发送方式无效"); top["sendMode"] = str("sendMode"); }
        if (str("livePreview") != "") top["livePreview"] = str("livePreview") == "on";
        if (str("groupTranslate") != "") top["groupTranslate"] = str("groupTranslate") == "on";
        if (str("previewPaid") != "") top["previewPaid"] = str("previewPaid") == "on";
        if (str("fontSize") != "") { if (!int.TryParse(str("fontSize"), out var n) || n < 11 || n > 20) throw new Exception("译文字号无效"); top["fontSize"] = n; }
        return top;
    }
    static JsonObject withSharedKeys(JsonObject items, IEnumerable<string> requested)
    {
        foreach (var name in requested)
            if (name != null && name.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal) && !items.ContainsKey(name))
            {
                var first = new JsonObject();
                // 设过全局翻译设置：新环境第一次打开就用它（聊天里的默认值从这些顶层设置来）
                bool lanesSet = false;
                if (config?.extra != null && J.Get(config.extra, "globalChannel") is JsonObject gc)
                    try { foreach (var (f, val) in globalTranslationValues(gc, out _, true)) { first[f] = val.DeepClone(); lanesSet = true; } } catch { }
                if (lanesSet || AiKeys.All().Count>0) items[name] = first;
            }
        foreach (var (k, value) in items.ToList())
            if (k.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal)) items[k] = AiKeys.Overlay(value)?.DeepClone();
        return items;
    }

    // 统一的 AI 密钥改了：所有打开着的补丁网页马上拿到叠加后的新设置
    static void refreshSharedKeys()
    {
        foreach (var env in patchPages.Concat(sdLinks.Values).Select(p => envKeyFor(p.cdp)).Where(k => !string.IsNullOrEmpty(k)).Distinct().ToList())
        {
            // 仅通知。每页只读取自己的设置，新网页尚无持久化条目时也能刷新。
            broadcastStorage(env, new JsonObject { ["commander:keys"] = new JsonObject { ["newValue"] = Now } });
        }
    }

    static async Task<bool> DeliverSettings(string key, JsonObject changes)
    {
        if(changes.Count==0)return true;
        var expr=StorageEvent(changes);
        var pages=patchPages.Concat(sdLinks.Values).Distinct().Where(p=>p.ctx>0&&!p.green&&envKeyFor(p.cdp)==key).ToArray();
        async Task<bool> Deliver(PatchPage p)
        {
            int ctx=p.ctx;var connection=p.cdp;var session=p.sid;
            long revision=++p.settingsRevision;
            bool Current()=>!quitting&&!connection.Closed&&p.cdp==connection&&p.sid==session&&p.ctx==ctx&&
                !p.green&&(patchPages.Contains(p)||sdLinks.ContainsValue(p))&&envKeyFor(connection)==key&&
                p.settingsRevision==revision;
            for(int attempt=0;attempt<3;attempt++){
                if(attempt>0)await Task.Delay(250*attempt);
                if(!Current())return false;
                try{
                    var reply=await patchEval(p,expr,1800);
                    if(J.IsTrue(J.At(reply,"result","value"))&&Current())return true;
                }catch(Exception){ }
            }
            log("settings page did not acknowledge");
            return false;
        }
        return (await Task.WhenAll(pages.Select(Deliver))).All(ok=>ok);
    }

    static string StorageEvent(JsonObject changes)
    {
        foreach (var (k, change) in changes.ToList())
            if (k.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal) && change is JsonObject c)
                foreach (var side in new[] { "newValue", "oldValue" })
                    if (c[side] != null) c[side] = AiKeys.Overlay(c[side])?.DeepClone();
        return "__btEvent('storage'," + changes.ToJsonString() + ")";
    }

    static void broadcastStorage(string key, JsonObject changes)
    {
        if (changes == null || changes.Count == 0) return;
        bool settings=changes.Any(x=>x.Key.StartsWith(AiKeys.TranslateConfigPrefix,StringComparison.Ordinal));
        string expr=StorageEvent(changes);
        foreach (var p in patchPages.Concat(sdLinks.Values).ToList())
            if (p.ctx > 0 && envKeyFor(p.cdp) == key)
            {
                if(settings)p.settingsRevision++;
                Js.Fire(Js.Catch(p.cdp.Send("Runtime.evaluate", new { contextId = p.ctx, expression = expr }, 15000, p.sid)));
            }
    }

    // ---------------------------------------------------------------- 补丁体检：聊天网页都注入好了、中文发送保护在
    static readonly Regex CHAT_URL = new(ChatSites.Check, RegexOptions.IgnoreCase);
    const string GUARD_PING_JS = "!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true}))";
    const string SEND_READY_JS = GUARD_PING_JS +
        " && !document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true}))";
    static readonly Dictionary<string, long> injectRepairs = new();

    static readonly Dictionary<string, int> guardMisses = new();
    static async Task<string> inspectPatch(Tab t)
    {
        if (string.IsNullOrEmpty(t.key)) return "unknown";
        var conn = navConn(t);
        if ((conn==null || conn.Closed) && t.type is "ads" or "bit" && !t.ordinary && !quitting &&
            appLock?.Locked!=true && tabs.Contains(t)) {
            await retryNavConnection(t);
            conn=navConn(t);
        }
        if (conn==null || conn.Closed) return "unknown";
        if (patchPages.Any(p=>p.cdp==conn && p.greenDirty && sessionAlive(p))) return "partial";
        if (greenFor(t.key)) return "enabled";   // 绿色模式：本来就不放补丁，不算缺失、不去修
        if (!patchMigrated(t.key) && !injectBeforeMigration.Contains(t.key)) return "unknown";
        var chats = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
            .Where(x => J.Str(J.Get(x, "type")) == "page" && CHAT_URL.IsMatch(J.S(x, "url"))).ToList();
        if (chats.Count == 0) return "enabled";
        bool allOk = true;
        foreach (var x in chats)
        {
            string tid = J.S(x, "targetId");
            string sid = conn.pageTarget.FirstOrDefault(kv => kv.Value == tid).Key;
            if (sid == null) { allOk = false; continue; }   // 还没接上，不能报告补丁正常
            // The MAIN listener alone cannot translate or verify a draft.
            bool ok = false, answered = false;
            try {
                var r = await conn.Send("Runtime.evaluate", new { expression = SEND_READY_JS, returnByValue = true }, 3000, sid);
                ok = J.IsTrue(J.At(r, "result", "value")) &&
                    patchPages.Any(p => p.cdp == conn && p.sid == sid && !p.green && p.chat && p.ctx > 0 && sessionAlive(p));
                answered = true;
            } catch { }
            if (ok) { guardMisses.Remove(tid); continue; }
            if (!answered) { allOk = false; continue; } // No response is not proof of protection.
            allOk = false;
            // 只补缺失的脚本，不刷新或操作聊天内容。
            int n = guardMisses[tid] = guardMisses.TryGetValue(tid, out var m) ? m + 1 : 1;
            if (n >= 2) Js.Fire(Js.Catch(repairInjection(conn, tid, t.name), e => log("patch repair", t.type, e.Message)));
        }
        return allOk ? "ready" : "partial";
    }

    static readonly HashSet<(Cdp,string)> reloadingPatch = new();
    static async Task<bool> reloadPatchPage(Cdp conn,string sid,string target,string label,Tab owner)
    {
        string key=envKeyFor(conn);
        if (owner==null || sid==null || key==null || greenFor(key) || !reloadingPatch.Add((conn,sid))) return false;
        try
        {
            if (!patchMigrated(key) && !injectBeforeMigration.Contains(key)) return false;
            // 脚本按会话注册，刷新会重建文档。复用健康注册，避免重复挂载、重复取消息。
            await injectPage(conn,sid,label,false);
            var p=patchPages.FirstOrDefault(x=>x.cdp==conn && x.sid==sid);
            if (p==null || p.green || !sessionAlive(p) || string.IsNullOrEmpty(p.isoId) || string.IsNullOrEmpty(p.mainId)
                || !conn.pageTarget.TryGetValue(sid,out var tid) || tid!=target || greenFor(key)) return false;
            if (owner!=null && (activeTab()!=owner || navConn(owner)!=conn || owner.navActive!=target)) return false;
            await conn.Send("Page.reload",new {},5000,sid);
            injectRepairs[target] = Now;
            guardMisses.Remove(target);
            return true;
        }
        finally { reloadingPatch.Remove((conn,sid)); }
    }

    // 恢复缺失的会话或当前文档脚本，不自动刷新网页。
    static async Task repairInjection(Cdp conn, string targetId, string label)
    {
        if (injectRepairs.TryGetValue(targetId, out var at) && Now - at < 120000) return;
        string sid = conn.pageTarget.FirstOrDefault(kv => kv.Value == targetId).Key;
        if (sid == null || !conn.pages.Contains(sid)) return;
        var key=envKeyFor(conn);
        if(key==null || greenFor(key))return;
        var page=patchPages.FirstOrDefault(p=>p.cdp==conn && p.sid==sid);
        if (page != null)
        {
            if (page.green || page.ctx<=0 || !sessionAlive(page) || !reloadingPatch.Add((conn,sid))) return;
            try
            {
                int ctx=page.ctx;
                await EnsureDocumentScripts(page,ctx,true);
                if (!sessionAlive(page) || page.ctx!=ctx || page.green) return;
                var check=await conn.Send("Runtime.evaluate",new { expression=SEND_READY_JS, returnByValue=true },3000,sid);
                if (!J.IsTrue(J.At(check,"result","value"))) return;
            }
            finally { reloadingPatch.Remove((conn,sid)); }
        }
        else
        {
            await injectPage(conn,sid,label,false);
            if (!patchPages.Any(p=>p.cdp==conn && p.sid==sid && p.mainId!=null && p.isoId!=null)) return;
        }
        injectRepairs[targetId] = Now;
        log("patch repair","registration checked without page reload");
    }

    // ---------------------------------------------------------------- 补丁的跨站请求：从本机发（不走环境代理）
    static HttpClient PatchNetworkClient() => new(new SocketsHttpHandler {
        Proxy = CurrentSystemProxy.Create(), UseProxy = true, AllowAutoRedirect = false,
        UseCookies = false, AutomaticDecompression = System.Net.DecompressionMethods.All,
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(45)
    }) { Timeout = Timeout.InfiniteTimeSpan };
    static readonly HttpClient patchHttpNet = PatchNetworkClient();
    static readonly HttpClient patchHttpLocal = new(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = Timeout.InfiniteTimeSpan };
    const long PATCH_FETCH_MAX = 40L * 1024 * 1024;

    internal static string PatchNetworkError(HttpRequestError error)=>error switch{
        HttpRequestError.ProxyTunnelError=>"代理连接失败，请检查该通道的代理设置。",
        HttpRequestError.NameResolutionError=>"翻译服务地址解析失败，请检查网络。",
        HttpRequestError.SecureConnectionError=>"安全连接失败，请检查网络和系统时间。",
        _=>"网络连接中断，请稍后重试。"
    };

    // Keep the existing per-conversation translation cache. Never share bodies or keys across pages.
    static readonly SemaphoreSlim translationSlots = new(3, 3);
    static readonly SignalBridge.TranslationQueue translationQueue = new(translationSlots);
    static string TranslationBucket(JsonNode d, Uri uri)
    {
        string key = "";
        if (J.Get(d,"headers") is JsonObject headers)
            foreach (var (name, value) in headers)
            {
                if (name.ToLowerInvariant() is not ("authorization" or "x-api-key" or "x-goog-api-key" or "api-key")) continue;
                key = (J.Str(value) ?? "").Trim();
                if (name.Equals("authorization", StringComparison.OrdinalIgnoreCase)) key = key[(key.IndexOf(' ') + 1)..].Trim();
                if (key.Length > 0) break;
            }
        if (key.Length == 0)
            foreach (string pair in uri.Query.TrimStart('?').Split('&'))
                if (pair.StartsWith("key=", StringComparison.OrdinalIgnoreCase))
                { key = Uri.UnescapeDataString(pair[4..]); break; }
        return SignalBridge.TranslationQueue.Bucket(uri, key);
    }
    static bool TranslationRequest(string url) =>
        Uri.TryCreate(url,UriKind.Absolute,out var uri) &&
        (uri.AbsolutePath is "/v2/translate" or "/translate_a/single" or "/translate" or "/v1/messages" or "/v1/responses"
         || uri.AbsolutePath.EndsWith("/messages",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith("/responses",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith("/v2/translate",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith("/chat/completions",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith(":generateContent",StringComparison.Ordinal));

    static async Task<JsonNode> RunPatchFetch(PatchPage page,int ctx,JsonNode d)
    {
        bool queued = TranslationRequest(J.Str(J.Get(d,"url")));
        if (page.ctx != ctx || page.cdp.Closed || quitting) throw new OperationCanceledException();
        using var budget = queued ? CancellationTokenSource.CreateLinkedTokenSource(page.Lifetime) : new CancellationTokenSource();
        budget.CancelAfter(TimeSpan.FromSeconds(125));
        var ct = budget.Token;
        return await patchFetch(d, ct, () => page.ctx == ctx && !page.cdp.Closed && !quitting);
    }

    static readonly SignalBridge.BridgeTranslation.OptionCache patchOptions=new();

    static JsonNode ReducedTranslation(JsonNode original,Uri uri,bool? tokens,out string model)
    {
        model="";
        string path=uri.AbsolutePath;
        if(!J.S(original,"method").Equals("POST",StringComparison.OrdinalIgnoreCase) ||
           path is "/translate" or "/translate_a/single")return null;
        bool encoded=J.IsTrue(original["bodyB64"]);
        string body=J.S(original,"body");
        if(encoded)body=Encoding.UTF8.GetString(Convert.FromBase64String(body));
        string updated;
        bool deepl=path.EndsWith("/v2/translate",StringComparison.Ordinal);
        if(deepl&&!body.TrimStart().StartsWith('{')){
            if(tokens==null && patchOptions.Get(uri,model)==null)return null;
            var parts=body.Split('&');
            var keep=parts.Where(p=>Uri.UnescapeDataString(p.Split('=')[0]) is not ("context" or "model_type" or "source_lang" or "formality")).ToArray();
            if(keep.Length==parts.Length)return null;
            updated=string.Join('&',keep);
        }else{
            JsonObject data;
            try{data=JsonNode.Parse(body) as JsonObject;}catch(System.Text.Json.JsonException){return null;}
            if(data==null)return null;
            model=J.S(data,"model");
            tokens??=patchOptions.Get(uri,model);
            if(tokens==null)return null;
            bool changed=false;
            void Drop(JsonObject obj,params string[] names){
                foreach(var name in names)changed|=obj.Remove(name);
            }
            if(deepl)Drop(data,"model_type","context","source_lang","formality");
            else if(path.EndsWith(":generateContent",StringComparison.Ordinal)){
                if(data["generationConfig"] is not JsonObject config)return null;
                Drop(config,"thinkingConfig","temperature","topP");
                if(config.Count==0)Drop(data,"generationConfig");
            }else if(path.EndsWith("/messages",StringComparison.Ordinal))
                Drop(data,"temperature","top_p","thinking");
            else{
                Drop(data,"temperature","top_p","reasoning_effort","reasoning","thinking","include_reasoning","store");
                if(tokens==true)Drop(data,"max_tokens");
            }
            if(!changed)return null;
            updated=data.ToJsonString();
        }
        var copy=original.DeepClone();
        copy["body"]=encoded?Convert.ToBase64String(Encoding.UTF8.GetBytes(updated)):updated;
        if(copy["headers"] is JsonObject headers)
            foreach(var name in headers.Select(x=>x.Key).Where(k=>k.Equals("content-length",StringComparison.OrdinalIgnoreCase)).ToArray())
                headers.Remove(name);
        return copy;
    }

    static async Task<JsonNode> patchFetch(JsonNode d, CancellationToken ct, Func<bool> current, HttpClient testClient = null)
    {
        string url = J.S(d, "url");
        string bucket = TranslationRequest(url) ? TranslationBucket(d, new Uri(url)) : null;
        var endpoint=bucket==null?null:new Uri(url);
        JsonNode original=d;
        string model="";
        bool retryOptions=false,tokens=false;
        if(endpoint!=null)d=ReducedTranslation(d,endpoint,null,out model)??d;
        bool retried = false, retryConnect = true;
        while (true)
        {
            using var turn = bucket == null ? null : await translationQueue.Enter(bucket, false, ct);
            ct.ThrowIfCancellationRequested();
            if (!current()) throw new OperationCanceledException();
            if (bucket != null && turn == null)
            {
                long left = translationQueue.Remaining(bucket).ms;
                return new JsonObject { ["status"]=429, ["statusText"]="Too Many Requests", ["url"]=url,
                    ["headers"]=new JsonObject { ["retry-after"]=((left+999)/1000).ToString() }, ["body"]="" };
            }
            try
            {
                var result = await PatchAttempt(d, ct, bucket, testClient);
                var status=J.N0(result,"status");
                if(endpoint!=null && !retryOptions && status is 400 or 422){
                    var detail=Encoding.UTF8.GetString(Convert.FromBase64String(J.S(result,"body")));
                    tokens|=detail.Contains("max_tokens",StringComparison.OrdinalIgnoreCase);
                    if(SignalBridge.BridgeTranslation.Rejected(detail) &&
                       ReducedTranslation(original,endpoint,tokens,out model) is {} reduced &&
                       J.S(reduced,"body")!=J.S(d,"body")){
                        d=reduced;
                        retryOptions=true;
                        continue;
                    }
                }
                if(retryOptions && status is >=200 and <300)patchOptions.Remember(endpoint,model,tokens);
                if (bucket == null || status != 429) return result;
                long left = translationQueue.Remaining(bucket).ms;
                if (retried || left > 15000)
                {
                    result["headers"]["retry-after"] = ((left+999)/1000).ToString();
                    return result;
                }
                retried = true;
            }
            catch (HttpRequestException e) when (retryConnect && J.S(d,"method").Equals("POST", StringComparison.OrdinalIgnoreCase)
                && new Uri(url) is { Scheme: "https", Host: "api.deepl.com" or "api-free.deepl.com", AbsolutePath: "/v2/translate" }
                && e.InnerException is System.Net.Sockets.SocketException socket
                && socket.SocketErrorCode is System.Net.Sockets.SocketError.HostNotFound or System.Net.Sockets.SocketError.TryAgain or System.Net.Sockets.SocketError.ConnectionRefused)
            {
                retryConnect = false;
                await Task.Delay(600, ct);
            }
        }
    }

    static async Task<JsonNode> PatchAttempt(JsonNode d, CancellationToken ct, string bucket, HttpClient testClient)
    {
        string url = J.Str(J.Get(d, "url")) ?? "";
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "https" && uri.Scheme != "http") || !string.IsNullOrEmpty(uri.UserInfo)) throw new Exception("请求地址无效");
        bool loopback = uri.IsLoopback;
        if (uri.Scheme == "http" && !loopback) throw new Exception("只允许 https 请求");
        string method = (J.Str(J.Get(d, "method")) ?? "GET").ToUpperInvariant();
        if (method is not ("GET" or "POST" or "PUT" or "DELETE" or "HEAD" or "PATCH")) throw new Exception("请求方式无效");
        bool stripSecrets = false;
        for (int hops = 0; ; hops++)
        {
        using var req = new HttpRequestMessage(new HttpMethod(method), uri);
        var contentHeaders = new List<(string, string)>();
        if (J.Get(d, "headers") is JsonObject hs)
            foreach (var (k, hv) in hs)
            {
                string val = J.Str(hv) ?? ""; if (val.Contains('\r') || val.Contains('\n')) continue;
                if (k.StartsWith("content-", StringComparison.OrdinalIgnoreCase)) contentHeaders.Add((k, val));
                else if (!k.Equals("host", StringComparison.OrdinalIgnoreCase) && !k.Equals("cookie", StringComparison.OrdinalIgnoreCase)) req.Headers.TryAddWithoutValidation(k, val);
            }
        if (stripSecrets)
            foreach (var key in new[] { "Authorization", "Proxy-Authorization", "x-api-key", "x-goog-api-key", "api-key", "x-auth-token", "x-access-token", "x-goog-authuser", "Origin" })
                req.Headers.Remove(key);
        // 本机 Signal 面板只认原扩展的来源：照旧带上
        if (loopback && uri.Port == 7790) { req.Headers.Remove("Origin"); req.Headers.TryAddWithoutValidation("Origin", "chrome-extension://" + EXT_ID); }
        var body = J.Get(d, "body");
        if (body != null && method != "GET" && method != "HEAD")
        {
            byte[] bytes = J.IsTrue(J.Get(d, "bodyB64")) ? Convert.FromBase64String(J.Str(body) ?? "") : Encoding.UTF8.GetBytes(J.Str(body) ?? "");
            req.Content = new ByteArrayContent(bytes);
            foreach (var (k, val) in contentHeaders) req.Content.Headers.TryAddWithoutValidation(k, val);
        }
        bool follow = (J.Str(J.Get(d, "redirect")) ?? "follow") == "follow";
        if(!loopback&&req.Headers.UserAgent.Count==0)req.Headers.UserAgent.ParseAdd("BeyondCommander/67");
        using var proxyClient = testClient == null ? AiKeys.ProxyFor(req) : null;
        var client = proxyClient ?? (loopback ? patchHttpLocal : patchHttpNet);
        // 走系统代理的请求：查代理设置可能卡几秒，放到后台线程
        using var res = await Task.Run(() => (testClient ?? client).SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct), ct);
        int code = (int)res.StatusCode;
        if (follow && code is 301 or 302 or 303 or 307 or 308 && res.Headers.Location is Uri location)
        {
            if (hops >= 10 || !Uri.TryCreate(uri, location, out var next) || (next.Scheme != "https" && !(loopback && next.Scheme == "http")) ||
                next.UserInfo.Length != 0 || next.IsLoopback != loopback)
                throw new Exception("重定向地址无效或次数过多");
            stripSecrets |= uri.Scheme != next.Scheme || uri.IdnHost != next.IdnHost || uri.Port != next.Port;
            if (code == 303 && method != "HEAD" || code is 301 or 302 && method == "POST") method = "GET";
            uri = next;
            continue;
        }
        if (bucket != null)
        {
            if ((int)res.StatusCode == 429) translationQueue.Block(bucket, res, "");
            else if (res.IsSuccessStatusCode) translationQueue.Success(bucket);
        }
        int status = (int)res.StatusCode;
        if (!follow && status >= 300 && status < 400) throw new Exception("请求被重定向");
        if (res.Content.Headers.ContentLength > PATCH_FETCH_MAX) throw new Exception("返回内容过大");
        ArraySegment<byte> data;
        using (var ms = new MemoryStream((int)Math.Clamp(res.Content.Headers.ContentLength ?? 0,0L,1048576L)))
        {
            await using var s = await res.Content.ReadAsStreamAsync(ct);
            var buf = System.Buffers.ArrayPool<byte>.Shared.Rent(8192);
            try
            {
                int n;
                while ((n = await s.ReadAsync(buf, ct)) > 0)
                {
                    if (ms.Length + n > PATCH_FETCH_MAX) throw new Exception("返回内容过大");
                    ms.Write(buf, 0, n);
                }
            }
            finally { System.Buffers.ArrayPool<byte>.Shared.Return(buf,clearArray:true); }
            // This stream owns an exposable array, never the rented transfer
            // buffer. Encode only its logical range, excluding spare capacity.
            if (!ms.TryGetBuffer(out data)) throw new InvalidOperationException("Response buffer unavailable");
        }
        var headers = new JsonObject();
        foreach (var h in res.Headers.Concat(res.Content.Headers))
            if (!headers.ContainsKey(h.Key.ToLowerInvariant())) headers[h.Key.ToLowerInvariant()] = string.Join(", ", h.Value);
        return new JsonObject
        {
            ["status"] = status, ["statusText"] = res.ReasonPhrase ?? "", ["headers"] = headers,
            ["url"] = res.RequestMessage?.RequestUri?.ToString() ?? uri.ToString(), ["body"] = Convert.ToBase64String(data.Array, data.Offset, data.Count)
        };
        }
    }

    // ---------------------------------------------------------------- 指挥舱自己的页面（工作台、翻译数据页）
    static readonly Dictionary<string, string> PAGE_TYPES = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8", [".js"] = "text/javascript; charset=utf-8", [".css"] = "text/css; charset=utf-8",
        [".json"] = "application/json; charset=utf-8", [".png"] = "image/png", [".svg"] = "image/svg+xml", [".ico"] = "image/x-icon",
        [".woff2"] = "font/woff2", [".webp"] = "image/webp", [".jpg"] = "image/jpeg",
    };
    static string PatchPagePath(string directory, string rel)
    {
        string root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory)) + Path.DirectorySeparatorChar;
        string bgRoot = Path.Combine(root, "background") + Path.DirectorySeparatorChar;
        string full = Path.GetFullPath(Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar)));
        return full.StartsWith(root, StringComparison.OrdinalIgnoreCase) &&
            !full.StartsWith(bgRoot, StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    // Never fulfill a remote document with the local workspace response.
    static void patchPageRequest(Cdp cdp, string sid, JsonNode p)
    {
        string requestId = J.Str(J.Get(p, "requestId"));
        string url = J.Str(J.At(p, "request", "url")) ?? "";
        Js.Fire(Js.Catch(Run()));
        async Task Run()
        {
            if (!url.StartsWith(PAGE_HOST + "/", StringComparison.Ordinal))
            {
                // All remote documents pause at Response. Preserve redirects
                // and errors verbatim, including the original Location header.
                try
                {
                    if (J.Get(p,"responseHeaders") is JsonArray headers && J.N0(p,"responseStatusCode") is >= 200 and < 300 &&
                        patchPages.Any(page=>page.sid==sid && page.cdp==cdp && !page.green) &&
                        Uri.TryCreate(url,UriKind.Absolute,out var uri) &&
                        ChatDocuments.Any(pattern=>MatchesChatDocument(uri,pattern)))
                    {
                        // Chromium rejects an explicit empty reason phrase even for a successful response.
                        var response=new JsonObject {
                            ["requestId"]=requestId, ["responseCode"]=(int)J.N0(p,"responseStatusCode"),
                            ["responseHeaders"]=ChatPolicy(headers)
                        };
                        string phrase=J.S(p,"responseStatusText");
                        if(!string.IsNullOrWhiteSpace(phrase))response["responsePhrase"]=phrase;
                        await cdp.Send("Fetch.continueResponse",response,3000,sid);
                    }
                    else await cdp.Send("Fetch.continueResponse", new { requestId }, 3000, sid);
                }
                catch (Exception ex)
                {
                    var code = (ex as Cdp.ProtocolError)?.Code;
                    log("patch response", ex.GetType().Name, code, J.N0(p, "responseStatusCode"));
                    if (code == -32601)
                    {
                        try { await cdp.Send("Fetch.continueRequest", new { requestId }, 3000, sid); return; }
                        catch (Exception fallback) { log("patch legacy resume", fallback.GetType().Name); }
                    }
                    try { await cdp.Send("Fetch.failRequest", new { requestId, errorReason = "Failed" }, 3000, sid); }
                    catch (Exception abort) { log("patch abort", abort.GetType().Name); }
                }
                return;
            }
            int status = 404; byte[] body = Encoding.UTF8.GetBytes("Not found"); string type = "text/plain; charset=utf-8";
            try
            {
                if (url.StartsWith(PAGE_HOST + "/", StringComparison.Ordinal))
                {
                    string rel = Uri.UnescapeDataString(new Uri(url).AbsolutePath.TrimStart('/'));
                    if (rel == "") rel = "home.html";
                    string full = PatchPagePath(PATCH_DIR, rel);
                    if (full != null && PAGE_TYPES.TryGetValue(Path.GetExtension(full), out var t) && File.Exists(full))
                    { body = await File.ReadAllBytesAsync(full); type = t; status = 200; }
                }
            }
            catch { }
            await cdp.Send("Fetch.fulfillRequest", new
            {
                requestId, responseCode = status,
                responseHeaders = new[] { new { name = "Content-Type", value = type }, new { name = "Cache-Control", value = "no-store" } },
                body = Convert.ToBase64String(body)
            }, 8000, sid);
        }
    }

    // ---------------------------------------------------------------- 旧扩展数据搬家
    static readonly HashSet<string> migrating = new();
    static readonly Dictionary<(Cdp, string), int> injectRetries = new();
    // 这次没读到旧扩展（例如环境是从 ADS / 比特客户端直接打开的、没带扩展）：先注入保护，数据下次由指挥舱启动时再搬
    static readonly HashSet<string> injectBeforeMigration = new();
    const string EXT_DISABLE_JS = @"(async () => {
  const all = await chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true });
  const ours = all.filter(e => /^(?:Beyond|出海指挥舱)\s*翻译补丁$/i.test(e.name));
  for (const e of ours) { try { await chrome.management.setEnabled(e.id, false); } catch {} }
  return ours.length;
})()";
    const string EXT_ENABLE_JS = @"(async () => {
  const dp = chrome.developerPrivate;
  try { const pc = await dp.getProfileConfiguration(); if (!pc.inDeveloperMode && !pc.isDeveloperModeControlledByPolicy) await dp.updateProfileConfiguration({ inDeveloperMode: true }); } catch {}
  const all = await dp.getExtensionsInfo({ includeDisabled: true, includeTerminated: true });
  const ours = all.filter(e => /^(?:Beyond|出海指挥舱)\s*翻译补丁$/i.test(e.name));
  for (const e of ours) { try { await chrome.management.setEnabled(e.id, true); } catch {} }
  return ours.length;
})()";

    // 在这个浏览器里后台开一个扩展管理页，跑一段脚本，再关掉
    static async Task<JsonNode> extensionsPage(Cdp c, string js)
    {
        string targetId = null;
        try
        {
            targetId = J.Str(J.Get(await c.Send("Target.createTarget", new { url = "chrome://extensions/", background = true }, 8000), "targetId"));
            string sid = J.Str(J.Get(await c.Send("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            for (int i = 0; i < 12; i++)
            {
                await sleep(500);
                var ready = await c.Send("Runtime.evaluate", new { expression = "!!(globalThis.chrome && chrome.developerPrivate && chrome.management)", returnByValue = true }, 3000, sid);
                if (J.IsTrue(J.At(ready, "result", "value")))
                    return J.At(await c.Send("Runtime.evaluate", new { expression = js, awaitPromise = true, returnByValue = true }, 10000, sid), "result", "value");
            }
            return null;
        }
        finally { if (targetId != null) await Js.Catch(c.Send("Target.closeTarget", new { targetId }, 4000)); }
    }

    // 用扩展自己的页面读它的存储：扩展后台睡着了也能读（不依赖后台在不在）
    static async Task<(bool loaded, JsonObject items)> readExtensionStorage(Cdp c)
    {
        string targetId = null;
        try
        {
            targetId = J.Str(J.Get(await c.Send("Target.createTarget", new { url = "chrome-extension://" + EXT_ID + "/home.html", background = true }, 8000), "targetId"));
            string sid = J.Str(J.Get(await c.Send("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            for (int i = 0; i < 16; i++)
            {
                await sleep(500);
                JsonNode ready = null;
                try { ready = await c.Send("Runtime.evaluate", new { expression = "location.protocol==='chrome-extension:'&&!!(globalThis.chrome&&chrome.storage&&chrome.storage.local)", returnByValue = true }, 3000, sid); } catch { continue; }
                if (!J.IsTrue(J.At(ready, "result", "value"))) continue;
                var r = await c.Send("Runtime.evaluate", new { expression = "chrome.storage.local.get(null)", awaitPromise = true, returnByValue = true }, 30000, sid);
                return (true, J.At(r, "result", "value") as JsonObject);
            }
            return (false, null);   // 扩展页面打不开 = 扩展没装上 / 被停用
        }
        catch { return (false, null); }
        finally { if (targetId != null) await Js.Catch(c.Send("Target.closeTarget", new { targetId }, 4000)); }
    }

    static async Task migratePatchData(Cdp cdp, string key, string label)
    {
        if (!migrating.Add(key)) return;
        try
        {
            var st = PatchStore.For(key);
            if (st.Migrated) return;
            await sleep(1500);   // 浏览器刚启动：等扩展装好
            var (loaded, items) = await readExtensionStorage(cdp);
            if (!loaded)
            {
                // 新内核可能把扩展停用了：开发者模式 + 重新启用一次，再读
                log("patch migrate", label, "extension page not available, enabling once");
                await Js.Catch(extensionsPage(cdp, EXT_ENABLE_JS));
                await sleep(1500);
                (loaded, items) = await readExtensionStorage(cdp);
            }
            if (loaded && items == null)
            {
                // 扩展在，但这次没读出来：不标记“已搬完”。扩展照旧在保护这个环境，下次打开再搬
                log("patch migrate", label, "extension present but storage unreadable; will retry next launch");
                return;
            }
            if (!loaded && ++st.migrateTries < 3)
            {
                // 读不到旧扩展：先注入保护（中文拦截不能等），不标记“已搬完”，下次由指挥舱启动这个环境时再搬
                st.Touch(); st.Save();
                injectBeforeMigration.Add(key);
                log("patch migrate", label, "old extension not available, injecting now; will retry migration next launch (try " + st.migrateTries + ")");
                toast($"「{label}」暂时没读到旧版补丁里的设置，中文拦截照常工作。下次从指挥舱打开这个环境时会再搬一次。", "warn");
            }
            else
            {
                try { if (items != null) st.MergeLegacy(items, CRM_DATA_KEY); }
                catch (InvalidDataException)
                {
                    // 与扩展已加载但未能读取的分支一致，原扩展继续工作，不能停用或标记成已搬完。
                    log("patch migrate", label, "invalid customer data; original storage retained");
                    toast($"「{label}」客户资料格式异常，已停止迁移并保留原资料。请核对备份。", "warn");
                    return;
                }
                st.MarkMigrated(); st.Save();
                injectBeforeMigration.Remove(key);
                log("patch migrate", label, items != null ? "moved " + items.Count + " keys" : "no extension found (gave up after " + st.migrateTries + " tries)");
                if (!loaded) toast($"「{label}」旧版补丁里的设置读不出来，已改用新版。翻译设置如有缺失请重新填写。", "warn");
            }
            // 只在成功读取旧数据后停用对应补丁，重试期间保留原有保护。
            if (loaded && items != null) await Js.Catch(extensionsPage(cdp, EXT_DISABLE_JS));
            foreach (var sid in cdp.pages?.ToList() ?? new List<string>())
            {
                await injectPage(cdp, sid, label, false);
            }
        }
        finally { migrating.Remove(key); }
    }
}
