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
        // 缓存只接收同一次完整校验过的两个脚本，不混用不同批次的内容。
        if (!string.IsNullOrEmpty(injectIsolated) && !string.IsNullOrEmpty(injectMain)) return true;
        try
        {
            var isolated = GuardClient.ReadAsset(PATCH_DIR, 1);
            var main = GuardClient.ReadAsset(PATCH_DIR, 2);
            if (string.IsNullOrWhiteSpace(isolated) || string.IsNullOrWhiteSpace(main)) throw new InvalidDataException("empty patch bundle");
            injectIsolated = isolated;
            injectMain = main;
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
    static readonly Regex CHAT_URL = new(ChatSites.Check, RegexOptions.IgnoreCase);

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

    // 在某个环境里一个已注入补丁的网页的隔离环境里运行一段脚本（原来是问扩展后台）
    static PatchPage patchPageFor(Cdp conn, bool needChat = true) =>
        patchPages.Where(p => p.cdp == conn && p.ctx > 0 && (!needChat || p.chat)).OrderByDescending(p => p.helloAt).FirstOrDefault();
    static async Task<JsonNode> patchEval(PatchPage p, string expression, int timeout = 8000) =>
        await p.cdp.Send("Runtime.evaluate", new { contextId = p.ctx, expression, awaitPromise = true, returnByValue = true }, timeout, p.sid);

    // ---------------------------------------------------------------- 补丁的跨站请求：从本机发（不走环境代理）
}
