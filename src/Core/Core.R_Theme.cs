using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

// main.js 第 4650~5180 行：主题跟浏览器一起变
// 网页：让每个网页以为系统是浅色 / 深色（prefers-color-scheme）。浏览器自己的边框、标签栏：用设置页改“外观 → 模式”。
internal static partial class Core
{
    static string themeValue() => config.theme == "dark" ? "dark" : "light";

    // 分身还没启动时写进它的偏好：1 浅色 / 2 深色。写好了返回 true
    static bool writeChromeScheme(string dir)
    {
        string f = Path.Combine(dir, "Default", "Preferences");
        try
        {
            int v = themeValue() == "dark" ? 2 : 1;
            if (!exists(f))
            {   // 新分身还没有偏好文件：先建一个只含主题的
                Directory.CreateDirectory(Path.GetDirectoryName(f));
                File.WriteAllText(f, new JsonObject { ["browser"] = new JsonObject { ["theme"] = new JsonObject { ["color_scheme2"] = v, ["color_scheme"] = v } } }.ToJsonString(J.Opts), new UTF8Encoding(false));
                return true;
            }
            var j = JsonNode.Parse(File.ReadAllText(f, Encoding.UTF8)) as JsonObject ?? throw new Exception("Preferences 格式不对");
            if (j["browser"] is not JsonObject browser) j["browser"] = browser = new JsonObject();
            if (browser["theme"] is not JsonObject theme) browser["theme"] = theme = new JsonObject();
            if (J.IsNum(theme["color_scheme2"]) && J.Num(theme["color_scheme2"]) == v && J.IsNum(theme["color_scheme"]) && J.Num(theme["color_scheme"]) == v) return true;
            theme["color_scheme2"] = v; theme["color_scheme"] = v;
            File.WriteAllText(f, j.ToJsonString(J.Opts), new UTF8Encoding(false));
            return true;
        }
        catch (Exception e) { log("chrome scheme", e.Message); return false; }
    }

    const string SCHEME_JS = "matchMedia('(prefers-color-scheme: dark)').matches";
    static async Task assertScheme(Cdp cdp, string sid)
    {
        JsonNode r = null; try { r = await cdp.Send("Runtime.evaluate", new { expression = SCHEME_JS, returnByValue = true }, 3000, sid); } catch { }
        var v = J.At(r, "result", "value");
        if ((J.IsTrue(v) || J.IsFalse(v)) && J.IsTrue(v) != (themeValue() == "dark")) { Js.Fire(emulate(cdp, sid)); if (!cdp.schemeFixLogged) { cdp.schemeFixLogged = true; log("scheme re-asserted", themeValue()); } }
    }
    static Task emulate(Cdp cdp, string sessionId) => Js.Catch(cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = themeValue() } } }, 5000, sessionId));

    // R66：网页的渲染进程崩溃了：1.5 秒后自动刷新；同一个网页 10 分钟里最多自动刷 3 次
    static readonly Dictionary<string, List<long>> crashReloads = new();
    static readonly List<string> crashOrder = new();
    static void pageCrashed(Cdp cdp, string sid, string label)
    {
        string target = cdp.pageTarget.TryGetValue(sid, out var tg) ? tg : sid; long now = Now;
        var recent = (crashReloads.TryGetValue(target, out var l) ? l : new List<long>()).Where(at => now - at < 600000).ToList();
        if (recent.Count >= 3) { log("page crashed", label, "gave up"); return; }
        if (!crashReloads.ContainsKey(target)) crashOrder.Add(target);
        crashReloads[target] = recent.Append(now).ToList();
        if (crashReloads.Count > 200) { crashReloads.Remove(crashOrder[0]); crashOrder.RemoveAt(0); }
        log("page crashed", label, "reload", recent.Count + 1);
        setTimeout(() => { if (!quitting && cdp.pages.Contains(sid)) Js.Fire(Js.Catch(cdp.Send("Page.reload", new { }, 8000, sid), e => log("page crash reload failed", label, e.Message))); }, 1500);
    }

    // 补丁兜底锁：由指挥舱通过调试连接直接放进每个网页（不依赖扩展有没有装上）。
    // 扩展的发送保护和翻译都在时它什么都不做；任何一个不在，聊天页的输入和发送一律锁住。
    // 放在单独的隔离环境里，网页自己的脚本看不到它。
    static string guardLockJs;
    static string GuardLockJs()
    {
        if (guardLockJs != null) return guardLockJs;
        try
        {
            string src = File.ReadAllText(Path.Combine(PATCH_DIR, "contentscript", "wbx-input-lock.js"));
            src = src.Replace("'发送保护尚未就绪，聊天操作已锁住。请等待加载或刷新此页。'",
                "'这个窗口的翻译补丁（发送保护）没装上或没就绪，聊天已锁住，防止中文误发。请刷新此页；仍不行就在指挥舱里关掉这个窗口再重新打开。'");
            // 和扩展自带的那份分开：用自己的提示条 id，两份同时在时只显示一个
            src = src.Replace("if (!document.body || document.getElementById('bt-input-lock-status')) return;",
                "if (!document.body || document.getElementById('bt-input-lock-status') || document.getElementById('bt-commander-lock-status')) return;");
            src = src.Replace("document.getElementById('bt-input-lock-status')?.remove();", "document.getElementById('bt-commander-lock-status')?.remove();");
            src = src.Replace("note.id = 'bt-input-lock-status';", "note.id = 'bt-commander-lock-status';");
            guardLockJs = src;
        }
        catch (Exception e) { log("guard lock source", e.Message); guardLockJs = ""; }
        return guardLockJs;
    }
    static async Task logKernel(Cdp c, string type)
    {
        var v = await c.Send("Browser.getVersion", new { }, 3000);
        log("patch status kernel", type, J.Str(J.Get(v, "product")) ?? "?");
    }
    // 比特 / ADS 的新内核（例如 Chrome 156）会在启动十几秒后把用 --load-extension 带进去的补丁停用（日志：enabled:false）。
    // 修法：在这个浏览器里后台开一个扩展管理页，读出停用原因写日志；打开“开发者模式”（新内核只在开发者模式下允许解压的扩展），
    // 再把补丁和发送保护重新启用。每个窗口最多试 2 次。
    const string EXT_FIX_JS = @"(async () => {
  const out = {};
  const dp = chrome.developerPrivate, mg = chrome.management;
  try { const all = await dp.getExtensionsInfo({ includeDisabled: true, includeTerminated: true });
        out.ext = all.filter(e => /Beyond|指挥舱/.test(e.name)).map(e => ({ name: e.name, state: e.state, location: e.location, reasons: e.disableReasons }));
        out.ids = all.filter(e => /Beyond|指挥舱/.test(e.name)).map(e => e.id); } catch (e) { out.infoErr = String(e && e.message || e); }
  try { const pc = await dp.getProfileConfiguration(); out.dev = pc.inDeveloperMode; out.devControlled = pc.isDeveloperModeControlledByPolicy;
        if (!pc.inDeveloperMode && !pc.isDeveloperModeControlledByPolicy) { await dp.updateProfileConfiguration({ inDeveloperMode: true }); out.devSet = true; } } catch (e) { out.devErr = String(e && e.message || e); }
  for (const id of out.ids || []) { try { await mg.setEnabled(id, true); } catch (e) { out.enErr = String(e && e.message || e); } }
  try { out.after = (await Promise.all((out.ids || []).map(id => mg.get(id)))).map(i => ({ name: i.name, enabled: i.enabled, reason: i.disabledReason })); } catch (e) { out.afterErr = String(e && e.message || e); }
  return JSON.stringify(out);
})()";
    static async Task repairPatch(Tab t, Cdp c)
    {
        if (t.type is not ("ads" or "bit") || t.patchRepairs >= 2) return;
        t.patchRepairs++;
        string targetId = null;
        try
        {
            targetId = J.Str(J.Get(await c.Send("Target.createTarget", new { url = "chrome://extensions/", background = true }, 8000), "targetId"));
            string sid = J.Str(J.Get(await c.Send("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            JsonNode r = null;
            for (int i = 0; i < 10; i++)   // 等扩展管理页加载好（chrome.developerPrivate 出现）
            {
                await sleep(500);
                var ready = await c.Send("Runtime.evaluate", new { expression = "!!(globalThis.chrome && chrome.developerPrivate && chrome.management)", returnByValue = true }, 3000, sid);
                if (J.IsTrue(J.At(ready, "result", "value"))) { r = await c.Send("Runtime.evaluate", new { expression = EXT_FIX_JS, awaitPromise = true, returnByValue = true }, 10000, sid); break; }
            }
            log("patch repair", t.type, "try", t.patchRepairs, r == null ? "extensions page not ready" : J.Str(J.At(r, "result", "value")) ?? J.At(r, "exceptionDetails")?.ToJsonString() ?? "?");
            patchMonitor.RecheckSoon(t, 3000);
        }
        catch (Exception e) { log("patch repair", t.type, "failed", e.Message, "try", t.patchRepairs); }
        finally { if (targetId != null) await Js.Catch(c.Send("Target.closeTarget", new { targetId }, 4000)); }
    }
    static async Task installGuardLock(Cdp cdp, string sid, string label)
    {
        string js = GuardLockJs(); if (js == "") return;
        try
        {
            // 以后打开 / 刷新的网页：一开始就装上（新内核顺便装进当前页面）
            int attempt = 1;
            for (; ; attempt++)
            {
                try { await cdp.Send("Page.addScriptToEvaluateOnNewDocument", new { source = js, worldName = "bt_commander_lock", runImmediately = true }, attempt == 1 ? 8000 : 15000, sid); break; }
                catch when (attempt < 4 && !quitting && cdp.pages?.Contains(sid) == true) { await sleep(3000 * attempt); }
            }
            if (attempt > 1) log("guard lock", label, "installed on attempt", attempt);
        }
        catch (Exception e)
        {
            if (!cdp.guardLockLogged) { cdp.guardLockLogged = true; log("guard lock", label, e.Message); }
            return;
        }
        try
        {
            // 旧内核不认 runImmediately：已经打开的页面手动装一次（脚本开头有防重复）
            var tree = await cdp.Send("Page.getFrameTree", new { }, 3000, sid);
            string frameId = J.Str(J.At(tree, "frameTree", "frame", "id"));
            if (string.IsNullOrEmpty(frameId)) return;
            var world = await cdp.Send("Page.createIsolatedWorld", new { frameId, worldName = "bt_commander_lock" }, 3000, sid);
            double ctx = J.N0(world, "executionContextId");
            if (ctx > 0) await cdp.Send("Runtime.evaluate", new { expression = js, contextId = (int)ctx }, 3000, sid);
        }
        catch { }
    }

    // 跟着一个浏览器的所有网页：现有的和以后新开的
    static async Task followTheme(Cdp cdp, string label, bool schemeReady = false)
    {
        if (cdp == null || cdp.themeFollowing) return;
        cdp.themeFollowing = true; cdp.pages = new HashSet<string>(); cdp.pageTarget = new Dictionary<string, string>();
        cdp.On(m =>
        {
            string method = J.Str(J.Get(m, "method"));
            var p = J.Get(m, "params");
            if (((method is "Target.targetInfoChanged" or "Target.targetCreated") && J.S(J.Get(p, "targetInfo"), "type") == "page") ||
                method == "Target.targetDestroyed") unreadTargetChanged(cdp);
            if (method == "Target.attachedToTarget" && J.Str(J.At(p, "targetInfo", "type")) == "page")
            {
                string sid = J.Str(J.Get(p, "sessionId")); cdp.pages.Add(sid); cdp.pageTarget[sid] = J.Str(J.At(p, "targetInfo", "targetId")); Js.Fire(emulate(cdp, sid));
                Js.Fire(Js.Catch(cdp.Send("Inspector.enable", new { }, 4000, sid)));   // R66：网页崩溃时能收到通知
                Js.Fire(installGuardLock(cdp, sid, label));   // 补丁没装进这个浏览器时，聊天页也要锁住，防止中文误发
            }
            else if (method == "Inspector.targetCrashed" && J.Truthy(J.Get(m, "sessionId")) && cdp.pages.Contains(J.Str(J.Get(m, "sessionId")))) pageCrashed(cdp, J.Str(J.Get(m, "sessionId")), label);
            else if (method == "Target.detachedFromTarget")
            {
                // R50：同一个网页上任何一个调试会话一断开，浏览器就把深浅色模拟清掉：让还连着的会话马上再设一次
                string sid = J.Str(J.Get(p, "sessionId")) ?? "";
                string target = cdp.pageTarget.TryGetValue(sid, out var tg) ? tg : J.Str(J.Get(p, "targetId"));
                cdp.pages.Remove(sid); cdp.pageTarget.Remove(sid);
                if (!string.IsNullOrEmpty(target)) setTimeout(() => { foreach (var (s2, t2) in cdp.pageTarget.ToList()) if (t2 == target && cdp.pages.Contains(s2)) Js.Fire(emulate(cdp, s2)); }, 30);
            }
        });
        Js.Fire(Js.Catch(cdp.Send("Target.setDiscoverTargets", new { discover = true, filter = new[] { new { type = "page" } } }, 4000)));
        // R66：只挂网页。旧内核不认 filter 就按老办法
        try { await cdp.Send("Target.setAutoAttach", new { autoAttach = true, waitForDebuggerOnStart = false, flatten = true, filter = new[] { new { type = "page" } } }, 8000); }
        catch
        {
            try { await cdp.Send("Target.setAutoAttach", new { autoAttach = true, waitForDebuggerOnStart = false, flatten = true }, 8000); }
            catch (Exception e2) { log("theme follow", label, e2.Message); }
        }
        if (!schemeReady) queueThemePrep(cdp, label, "ads");     // 启动前已经写好的（Chrome 分身）就不用再开设置页了
    }

    // ---- 新开 / 恢复的浏览器：在后台把顶栏主题对上（R14）
    sealed class ThemeJob { public string label, type; public AbortCtl run; public bool runVisible, visible; public int tries; public long notBefore; }
    static readonly Dictionary<Cdp, ThemeJob> themePrep = new();
    static readonly List<Cdp> themePrepOrder = new();
    static readonly HashSet<Cdp> nativeThemePreparing = new();
    static JsTimer themePrepTimer; static long themePrepAt, themePrepQuietUntil;
    const int THEME_PREP_PARALLEL = 2;
    static Cdp themeConn(Tab t) => t == null ? null : (t.cdp ?? t.pipe);

    static void themePrepSet(Cdp c, ThemeJob j) { if (!themePrep.ContainsKey(c)) themePrepOrder.Add(c); themePrep[c] = j; }
    static void themePrepDel(Cdp c) { themePrep.Remove(c); themePrepOrder.Remove(c); }

    static void queueThemePrep(Cdp connection, string label, string type = "ads")
    {
        if (connection == null || quitting) return;
        if (themePrep.TryGetValue(connection, out var job)) job.label = !string.IsNullOrEmpty(label) ? label : job.label;
        else themePrepSet(connection, new ThemeJob { label = label, type = type });
        kickThemePrep(400);
    }

    static void kickThemePrep(long delay = 0)
    {
        long at = Now + delay;
        if (themePrepTimer != null && !themePrepTimer.Cancelled && themePrepAt <= at) return;
        clearTimeout(themePrepTimer);
        themePrepAt = at; themePrepTimer = setTimeout(runThemePrep, delay);
    }

    static void runThemePrep()
    {
        themePrepTimer = null;
        if (quitting || mainWin == null || mainWin.IsDestroyed) { themePrep.Clear(); themePrepOrder.Clear(); return; }
        if (themePrep.Count == 0) return;
        if (themeSyncBusy || themeCoordinator.busy) { kickThemePrep(500); return; }   // 手动切换进行中：等它结束
        if (Now < themePrepQuietUntil) { kickThemePrep(themePrepQuietUntil - Now); return; }
        var shown = themeConn(activeTab()); var owners = new HashSet<Cdp>(tabs.Concat(pending).Select(themeConn).Where(c => c != null)); long now = Now;
        int running = 0; bool waiting = false; long retryAt = long.MaxValue;
        foreach (var job in themePrep.Values) if (job.run != null && !job.runVisible) running++;
        foreach (var connection in themePrepOrder.ToList())
        {
            if (!themePrep.TryGetValue(connection, out var job)) continue;
            if (job.run != null) continue;
            if (!owners.Contains(connection)) { themePrepDel(connection); continue; }       // 浏览器已经关了
            if (job.visible && connection != shown) job.visible = false;                    // 还没开始就被切走了：按藏着的做
            if (job.visible) { startThemePrep(connection, job, true); continue; }           // 正显示着、颜色明显不对：当场换
            if (connection == shown) continue;                                              // 正在看的窗口：切走后再做
            if (job.notBefore > now) { retryAt = Math.Min(retryAt, job.notBefore); continue; }   // 刚失败过：过一会儿再试
            // 启动时恢复窗口那一阵先不做；同时最多做 2 个
            if (restoringSession || running >= THEME_PREP_PARALLEL) { waiting = true; continue; }
            startThemePrep(connection, job, false); running++;
        }
        if (waiting) kickThemePrep(800);
        else if (retryAt < long.MaxValue) kickThemePrep(retryAt - now);
    }

    static void startThemePrep(Cdp connection, ThemeJob job, bool visible)
    {
        var controller = new AbortCtl();
        job.run = controller; job.runVisible = visible; job.visible = false;
        nativeThemePreparing.Add(connection);
        if (visible) log("theme prep visible", job.type);
        else { foreach (var t in tabs) if (themeConn(t) == connection) guardThemeActivation(t); }
        void finished(JsonNode result)
        {
            if (job.run != controller) return;
            job.run = null; job.runVisible = false;
            nativeThemePreparing.Remove(connection);
            releaseThemeActivationFor(connection);
            if (!themePrep.TryGetValue(connection, out var cur) || cur != job || quitting) return;
            if (controller.Aborted) { kickThemePrep(1000); return; }      // 让给了用户 / 手动切换：还在队里，稍后再做
            string code = J.S(result, "code");
            if (J.IsTrue(J.Get(result, "verified")) || code == "superseded" || code == "policy-controlled" || ++job.tries > 1) themePrepDel(connection);
            else job.notBefore = Now + 3000;                               // 失败：3 秒后再试一次
            if (visible)
            {                                                              // 顶栏颜色变了：马上重新取一次
                foreach (var t in tabs) if (themeConn(t) == connection) t.capColorAt = 0;
                setTimeout(() => updateCaption(true), 150);
            }
            kickThemePrep(0);
        }
        Js.Fire(Run());
        async Task Run()
        {
            JsonNode r;
            try { r = await setBrowserScheme(connection, job.label, controller, job.type == "chrome", visible); }
            catch { r = new JsonObject { ["verified"] = false, ["code"] = "failed" }; }
            finished(r);
        }
    }

    // 点开 / 切回一个窗口时：它要是正在后台换主题（还没显示），让它停下，窗口马上显示
    static void yieldThemePrep(Tab t)
    {
        var connection = themeConn(t);
        if (connection == null || !themePrep.TryGetValue(connection, out var job) || job.run == null || job.runVisible) return;
        job.run.Abort(new Exception("theme-prep-yield"));
        releaseThemeActivationFor(connection);
        log("theme prep yield", job.type);
    }

    static void abortThemePreps(string reason) { foreach (var job in themePrep.Values.ToList()) job.run?.Abort(new Exception(reason)); }

    // 窗口显示出来后取到了标签栏颜色：和指挥舱主题明显相反——当场换
    static void checkShownTheme(Tab t, uint px)
    {
        var connection = themeConn(t);
        if (connection == null || !themePrep.TryGetValue(connection, out var job) || job.run != null || job.visible || themeSyncBusy || t.revealedAt == 0 || Now - t.revealedAt < 600) return;
        double light = ((px & 255) * 299 + ((px >> 8) & 255) * 587 + ((px >> 16) & 255) * 114) / 1000.0;   // GetPixel：0x00BBGGRR
        bool wrong = themeValue() == "dark" ? light > 170 : light < 90; long now = Now;
        if (t.themeCheckFor != t.revealedAt) { t.themeCheckFor = t.revealedAt; t.themeWrongAt = 0; }
        if (!wrong) { t.themeWrongAt = 0; return; }
        // 隔 0.3 秒以上连续两次都明显不对才算
        if (t.themeWrongAt == 0) { t.themeWrongAt = now; return; }
        if (now - t.themeWrongAt >= 300) { job.visible = true; kickThemePrep(0); }
    }

    // 手动切换主题结束后：没确认成功的浏览器在后台再补一次，每个主题只补一次
    static void queueThemeRetries()
    {
        string scheme = themeValue(); var seen = new HashSet<Cdp>();
        foreach (var t in tabs.Concat(pending).ToList())
        {
            var connection = themeConn(t);
            if (connection == null || seen.Contains(connection) || !(t.type is "chrome" or "ads" or "bit")) continue;
            seen.Add(connection);
            var r = connection.browserSchemeResult;
            if ((J.IsTrue(J.Get(r, "verified")) && J.Str(J.Get(r, "scheme")) == scheme) || J.Str(J.Get(r, "code")) == "policy-controlled" || connection.themeRetryScheme == scheme) continue;
            connection.themeRetryScheme = scheme;
            queueThemePrep(connection, t.name, t.type);
        }
    }

    static readonly TaskLimiter limitNativeTheme = new(2);

    static Task<JsonNode> setBrowserScheme(Cdp cdp, string label, AbortCtl signal = null, bool nativeWindowCheck = false, bool priority = false, long deadline = 0)
    {
        if (cdp == null) return Task.FromResult<JsonNode>(new JsonObject { ["verified"] = false, ["code"] = "no-connection" });
        string scheme = themeValue();
        // priority：正显示着的窗口当场换主题，不排在后台那些窗口后面
        Task<JsonNode> run() => priority ? updateBrowserScheme(cdp, label, scheme, signal, nativeWindowCheck, deadline) : limitNativeTheme.Run(() => updateBrowserScheme(cdp, label, scheme, signal, nativeWindowCheck, deadline), signal);
        var prev = cdp.schemeTask ?? Task.CompletedTask;
        var task = Chain();
        cdp.schemeTask = task;
        return task;
        async Task<JsonNode> Chain()
        {
            try { await prev; } catch { }
            try { return await run(); }
            catch { return new JsonObject { ["verified"] = false, ["code"] = signal?.Aborted == true ? "cancelled" : "protocol-unavailable" }; }
        }
    }

    static async Task<JsonNode> updateBrowserScheme(Cdp cdp, string label, string scheme, AbortCtl signal, bool nativeWindowCheck, long deadlineIn = 0)
    {
        if (signal?.Aborted == true || scheme != themeValue()) return new JsonObject { ["verified"] = false, ["code"] = "superseded" };
        var bsr = cdp.browserSchemeResult;
        if (J.IsTrue(J.Get(bsr, "verified")) && J.Str(J.Get(bsr, "scheme")) == scheme) return bsr;
        long deadline = Math.Min(deadlineIn > 0 ? deadlineIn : long.MaxValue, Now + 15000);
        Task<JsonNode> call(string method, object prms = null, int timeout = 3000, string sessionId = null)
        {
            if (signal?.Aborted == true || scheme != themeValue()) throw new Exception("theme-cancelled");
            long remaining = deadline - Now;
            if (remaining <= 0) throw new Exception("theme-deadline");
            return cdp.Send(method, prms ?? new { }, (int)Math.Min(timeout, remaining), sessionId);
        }
        int value = scheme == "dark" ? 2 : 1;
        string targetId = "", stage = "create-settings", product = "unknown"; Task cleanup = null;
        Task closeOwned() => targetId != "" ? (cleanup ??= Js.Catch(cdp.Send("Target.closeTarget", new { targetId }, 3000))) : Task.CompletedTask;
        Action abortOwned = () => Js.Fire(closeOwned());
        signal?.OnAbort(abortOwned);
        JsonNode remember(JsonObject result)
        {
            result["stage"] = stage; result["product"] = product;
            if (signal?.Aborted != true) { var stored = (JsonObject)result.DeepClone(); stored["scheme"] = scheme; cdp.browserSchemeResult = stored; }
            log("browser scheme", scheme, J.Truthy(result["backend"]) ? J.Str(result["backend"]) : "-", J.Str(result["code"]), stage, product); return result;
        }
        try
        {
            JsonNode version = null; try { version = await call("Browser.getVersion"); } catch { }
            if (Regex.IsMatch(J.S(version, "product"), @"^[A-Za-z .-]+/[0-9.]+$")) product = J.S(version, "product");
            // 直接在“正常的后台标签页”里打开设置页（不用隐藏页面、不先开空白页再跳转）
            var created = await call("Target.createTarget", new { url = "chrome://settings/appearance", background = true }, 5000);
            targetId = J.S(created, "targetId");
            if (nativeWindowCheck)
            {
                stage = "check-window-context";
                var owner = await call("Browser.getWindowForTarget", new { targetId }, 3000);
                var wid = J.Get(owner, "windowId");
                if (!J.IsNum(wid) || J.Num(wid) != Math.Floor(J.Num(wid))) return remember(new JsonObject { ["verified"] = false, ["code"] = "no-window-context" });
            }
            stage = "attach-settings";
            string sessionId = J.Str(J.Get(await call("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            stage = "load-settings";
            bool ready = false;
            for (int attempt = 0; attempt < 60 && Now < deadline && signal?.Aborted != true && scheme == themeValue(); attempt++)
            {
                // 页面还在加载、刚换过进程时，询问会临时报错：等一下再问，不算失败
                JsonNode state = null;
                try { state = await call("Runtime.evaluate", new { expression = "location.protocol === 'chrome:' && location.hostname === 'settings' && document.readyState !== 'loading'", returnByValue = true }, 1500, sessionId); } catch { }
                if (J.IsTrue(J.At(state, "result", "value"))) { ready = true; break; }
                await sleep(Math.Min(120, Math.Max(0, deadline - Now)));
            }
            if (signal?.Aborted == true || scheme != themeValue()) return new JsonObject { ["verified"] = false, ["code"] = "cancelled" };
            if (!ready) return remember(new JsonObject { ["verified"] = false, ["code"] = "settings-not-ready" });
            stage = "apply-theme";
            string expression = "(" + ThemeJs.ApplyNativeColorScheme + ")(" + value + ")";
            var output = await call("Runtime.evaluate", new { expression, awaitPromise = true, returnByValue = true }, 10000, sessionId);
            var result = J.Get(output, "exceptionDetails") == null ? J.At(output, "result", "value") as JsonObject : null;
            return remember(result != null && (J.IsTrue(result["verified"]) || J.IsFalse(result["verified"])) ? (JsonObject)result.DeepClone() : new JsonObject { ["verified"] = false, ["code"] = "runtime-error" });
        }
        catch { return remember(new JsonObject { ["verified"] = false, ["code"] = signal?.Aborted == true ? "cancelled" : Now >= deadline ? "theme-timeout" : "protocol-unavailable" }); }
        finally { signal?.Off(abortOwned); await closeOwned(); }
    }

    // R25：手动切换主题：遮罩下面只换正在看的那个浏览器（最多等 6 秒）；其它浏览器掀开遮罩以后在后台换
    const int THEME_FRONT_WAIT = 6000;
    static async Task<JsonObject> applyThemeEverywhere(ThemeOpts options)
    {
        var front = activeTab(); var frontConn = front != null && (front.type is "chrome" or "ads" or "bit") ? themeConn(front) : null;
        var seen = new HashSet<Cdp>();
        int background = 0; Tab frontTab = null;
        foreach (var t in tabs.Concat(pending).ToList())
        {
            if (!(t.type is "chrome" or "ads" or "bit")) continue;
            var cdp0 = themeConn(t);
            if (cdp0 == null || seen.Contains(cdp0)) continue;
            seen.Add(cdp0);
            if (cdp0 == frontConn) { frontTab = t; continue; }
            foreach (var sid in cdp0.pages?.ToList() ?? new List<string>()) Js.Fire(emulate(cdp0, sid));
            queueThemePrep(cdp0, t.name, t.type); background++;
        }
        JsonObject done(JsonArray details, int failures = 0, int pageFailures = 0) => new JsonObject { ["total"] = details.Count, ["failures"] = failures, ["pageFailures"] = pageFailures, ["background"] = background, ["nextOpen"] = 0, ["details"] = details };
        if (frontTab == null) return done(new JsonArray());
        string browser = frontTab.type == "ads" ? "ADS" : frontTab.type == "bit" ? "Bit" : "Chrome"; var cdp = frontConn;
        var pages = cdp.pages?.ToList() ?? new List<string>();
        var runCtl = new AbortCtl(); Action stop = () => runCtl.Abort(options.signal?.Reason);
        options.signal?.OnAbort(stop);
        JsonNode result;
        try
        {
            var sch = setBrowserScheme(cdp, frontTab.name, runCtl, frontTab.type == "chrome", true, options.deadline);
            var w = await Task.WhenAny(sch, sleep(THEME_FRONT_WAIT));
            result = w == sch ? await sch : null;
        }
        finally { options.signal?.Off(stop); }
        if (options.signal?.Aborted == true) return done(new JsonArray(new JsonObject { ["browser"] = browser, ["verified"] = false, ["code"] = "cancelled" }));
        if (result == null)
        {
            // 正在看的这个浏览器回应慢：先掀开遮罩，它显示着接着换
            runCtl.Abort(new Exception("theme-front-slow"));
            queueThemePrep(cdp, frontTab.name, frontTab.type);
            if (themePrep.TryGetValue(cdp, out var job)) job.visible = true;
            log("theme front slow", frontTab.type);
            result = new JsonObject { ["verified"] = false, ["code"] = "deferred" };
        }
        int pageFailures = 0;
        await Task.WhenAll(pages.Where(sid => cdp.pages?.Contains(sid) == true).Select(async sid =>
        {
            try
            {
                int remaining() => (int)Math.Max(1, Math.Min(1200, (options.deadline > 0 ? options.deadline : Now + 1200) - Now));
                await cdp.Send("Emulation.setEmulatedMedia", new { features = new[] { new { name = "prefers-color-scheme", value = themeValue() } } }, remaining(), sid);
                if (options.signal?.Aborted == true) throw new Exception("theme-cancelled");
                var read = await cdp.Send("Runtime.evaluate", new { expression = "matchMedia('(prefers-color-scheme: " + themeValue() + ")').matches", returnByValue = true }, remaining(), sid);
                if (!J.IsTrue(J.At(read, "result", "value"))) pageFailures++;
            }
            catch { pageFailures++; }
        }));
        string code = J.S(result, "code");
        bool failed = !J.IsTrue(J.Get(result, "verified")) && !(code is "superseded" or "deferred" or "cancelled");
        var detail = new JsonObject { ["browser"] = browser };
        if (result is JsonObject ro) foreach (var (k, v) in ro) detail[k] = v?.DeepClone();
        detail["pageFailures"] = pageFailures;
        return done(new JsonArray(detail), failed ? 1 : 0, pageFailures);
    }

    static JsonObject lastThemeTransition = new() { ["scheme"] = "light", ["stage"] = "idle" };

    static object themeDiagnostic()
    {
        var seen = new HashSet<object>(); var browsers = new List<object>();
        static string safeCode(string value) => Regex.IsMatch(value ?? "", "^[a-z0-9-]{1,60}$") ? value : "unknown";
        foreach (var t in tabs.Concat(pending).ToList())
        {
            if (!(t.type is "chrome" or "ads" or "bit")) continue;
            var cdp = t.pipe ?? t.cdp; object key = (object)cdp ?? (object)t.key ?? t;
            if (seen.Contains(key)) continue; seen.Add(key);
            var result = cdp?.browserSchemeResult;
            string sch = J.Str(J.Get(result, "scheme"));
            browsers.Add(new
            {
                browser = t.type == "ads" ? "ADS" : t.type == "bit" ? "Bit" : "Chrome",
                scheme = sch is "dark" or "light" ? sch : null,
                verified = J.IsTrue(J.Get(result, "verified")),
                code = safeCode(t.ordinary ? "browser-managed" : (J.Truthy(J.Get(result, "code")) ? J.Str(J.Get(result, "code")) : (cdp != null ? "not-checked" : "no-connection"))),
                stage = safeCode(J.Truthy(J.Get(result, "stage")) ? J.Str(J.Get(result, "stage")) : "connect"), backend = safeCode(J.Str(J.Get(result, "backend"))),
                product = Regex.IsMatch(J.S(result, "product"), @"^[A-Za-z .-]+/[0-9.]+$") ? J.S(result, "product") : "unknown",
            });
        }
        var transition = new JsonObject { ["mode"] = "coordinated" };
        foreach (var (k, v) in lastThemeTransition) transition[k] = v?.DeepClone();
        return new { app = "Beyond", build = "R12", theme = themeValue(), transition, browsers };
    }

    // ADS 环境：用 AdsPower 返回的浏览器调试地址（ws://…/devtools/browser/…）连上去
    static Task<Cdp> wsCdp(string url) => Cdp.ForWebSocket(url, 8000);

    // 主题切换时给浏览器窗口加“不抢焦点”保护
    static readonly Dictionary<nint, (uint pid, bool hadNoActivate)> themeActivationGuards = new();
    static bool validThemeWindow(Tab t) => t != null && t.windowPid > 0 && W.IsWindow(t.hwnd) && win32.pid(t.hwnd) == t.windowPid;
    static void guardThemeActivation(Tab t)
    {
        if (!validThemeWindow(t) || !(t.type is "chrome" or "ads" or "bit") || themeActivationGuards.ContainsKey(t.hwnd)) return;
        var saved = setNoActivate(t.hwnd);                 // R25：正忙的不去改
        if (saved != null) themeActivationGuards[t.hwnd] = (saved.Value.pid, saved.Value.had);
    }
    static void releaseThemeGuard(nint hwnd, (uint pid, bool hadNoActivate) saved)
    {
        try { if (W.IsWindow(hwnd) && win32.pid(hwnd) == saved.pid && !saved.hadNoActivate) clearNoActivate(hwnd, saved.pid); } catch { log("theme activation restore failed"); }
    }
    static void releaseThemeActivation()
    {
        foreach (var (hwnd, saved) in themeActivationGuards.ToList()) releaseThemeGuard(hwnd, saved);
        themeActivationGuards.Clear();
    }
    // 只放开某一个浏览器的窗口；手动切换进行中时由切换结束统一放开
    static void releaseThemeActivationFor(Cdp connection)
    {
        if (themeSyncBusy || connection == null) return;
        foreach (var t in tabs)
        {
            if (themeConn(t) != connection) continue;
            if (themeActivationGuards.TryGetValue(t.hwnd, out var saved)) { releaseThemeGuard(t.hwnd, saved); themeActivationGuards.Remove(t.hwnd); }
        }
    }

    static long themePaintSerial;
    static readonly Dictionary<long, Action<bool>> themePaintWaiters = new();

    static Task<bool> commitThemePaint(string mode, JsonObject state)
    {
        if (mainWin == null || mainWin.IsDestroyed) return Task.FromResult(false);
        long token = ++themePaintSerial;
        var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        JsTimer timer = null;
        themePaintWaiters[token] = value => { clearTimeout(timer); tcs.TrySetResult(value); };
        timer = setTimeout(() => { themePaintWaiters.Remove(token); tcs.TrySetResult(false); }, 1500);
        mainWin.Send("themeCommit", new JsonObject { ["token"] = token, ["theme"] = mode, ["state"] = state });
        return tcs.Task;
    }

    static async Task presentTheme(string mode, JsonObject result, ThemeOpts options)
    {
        options.check();
        result["paintConfirmed"] = await commitThemePaint(mode, snapshot());
        options.check();
        sampledThemeColor = null;
        var t = activeTab();
        bool current() => !options.signal.Aborted && activeTab() == t && validThemeWindow(t) && !quitting && !away() && !awaitingHostRect;
        if (current() && !t.loose && !W.IsHungAppWindow(t.hwnd))
        {
            unparkTab(t);
            var r = targetRect(t);
            if (r != null && !t.deferred && !t.parked)
            {
                if (t.lifted && !lowerNow(t, "theme")) placeLiftedNow(t, r);
                else
                {
                    var f = embedFrame(t, r);
                    if (topInset(t) != 0) topClip(t, f.w, f.h, topInset(t));
                    win32.place(t.hwnd, f);
                }
                showTab(t, true); nudgeVisibility(t);
                await sleep(120);
                if (current() && clipWanted(t) && topInset(t) == 0)
                {
                    double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
                    W.GetWindowRect(t.hwnd, out var rc);
                    var point = new W.POINT { x = rc.right - R(144 * k), y = rc.top + R(2 * k) };
                    string previousColor = null; int stableSamples = 0;
                    for (int attempt = 0; attempt < 8; attempt++)
                    {
                        if (!current()) break;
                        sampledThemeColor = null;
                        await themeCurtain.sample(point, () => updateCaptionAsync(true, true), options);
                        if (!current()) break;
                        if (sampledThemeColor != null && t.capTheme == mode) { string col = sampledThemeColor; stableSamples = col == previousColor ? stableSamples + 1 : 1; previousColor = col; if (stableSamples >= 2) break; }
                        await sleep(40);
                    }
                    result["captionConfirmed"] = sampledThemeColor != null && t.capTheme == mode && stableSamples >= 2;
                }
                options.check();
                if (validThemeWindow(t) && (overlay || !current())) showTab(t, false);
            }
        }
        options.check();
        result["paintConfirmed"] = (await commitThemePaint(mode, null)) && J.IsTrue(result["paintConfirmed"]);
        options.check();
        lastThemeTransition = new JsonObject { ["scheme"] = mode, ["stage"] = "complete", ["nativeFailures"] = result["failures"]?.DeepClone(), ["pageFailures"] = result["pageFailures"]?.DeepClone(), ["paintConfirmed"] = result["paintConfirmed"]?.DeepClone(), ["captionConfirmed"] = !J.IsFalse(result["captionConfirmed"]) };
    }

    static ThemeCurtain themeCurtain;
    static ThemeCoordinator _themeCoordinator;
    static ThemeCoordinator themeCoordinator => _themeCoordinator ??= new ThemeCoordinator(
        begin: async options =>
        {
            options.check();
            if (quitting || mainWin == null || mainWin.IsDestroyed) throw new Exception("theme-owner-closed");
            abortThemePreps("theme-manual-transition");
            themeSyncBusy = true; sampledThemeColor = null; windowGroup?.Cancel(); placementQueue?.Clear();
            foreach (var t in tabs.ToList()) if (t.frozen) await setFrozen(t, false);   // R60：冻着的网页换不了主题：先解冻
            themeCurtain ??= new ThemeCurtain(mainWin);
            await themeCurtain.begin(themeValue(), options);
            options.check();
            foreach (var t in tabs) if (t.lifted && !t.liftBusy && !W.IsHungAppWindow(t.hwnd)) { if (W.IsWindowVisible(t.hwnd)) W.ShowWindow(t.hwnd, W.SW.HIDE); lowerNow(t, "theme"); }   // R61
            // R25：只有正在看的那个浏览器在遮罩下面换主题，只给它加“不抢焦点”保护
            var front = activeTab();
            foreach (var t in tabs.ToList()) { if ((t.type is "chrome" or "ads" or "bit") && validThemeWindow(t)) { if (t == front) guardThemeActivation(t); showTab(t, false); parkTab(t); } }
        },
        apply: async (mode, options) =>
        {
            options.check();
            config.theme = mode; saveConfig();
            mainWin.BackColor = mode == "dark" ? Color.FromArgb(2, 5, 13) : Color.FromArgb(232, 238, 247);
            try { mainWin.Web.DefaultBackgroundColor = mainWin.BackColor; } catch { }
            var r = await applyThemeEverywhere(options);
            var o = new JsonObject { ["ok"] = true };
            foreach (var (k, v) in r) o[k] = v?.DeepClone();
            return o;
        },
        present: presentTheme,
        end: async error =>
        {
            // 先把遮罩收掉，再做任何跨进程的窗口操作
            try { themeCurtain?.end(); }
            finally
            {
                themeSyncBusy = false;
                try { releaseThemeActivation(); } finally { layout(); push(); }
                // 切完了把焦点还给你正在用的那个，不然要先点一下才能打字
                setTimeout(() => { var t = activeTab(); if (t != null && !overlay && mainWin != null && !mainWin.IsDestroyed && mainWin.IsFocused && cursorInHost()) activate(t); }, 60);
            }
            if (error != null) { string code = Regex.IsMatch(error.Message ?? "", "^[a-z-]{1,60}$") ? error.Message : "unknown"; lastThemeTransition = new JsonObject { ["scheme"] = themeValue(), ["stage"] = "failed", ["code"] = code }; log("theme transition failed", code); }
            // R14：这次没确认成功的浏览器，后台再补一次
            try { queueThemeRetries(); } catch (Exception e) { log("theme retry queue", e.Message); }
            themePrepQuietUntil = Now + 1200;               // R25：刚掀开遮罩：后台的等 1.2 秒再开始
            kickThemePrep(1200);
        });

    static void registerIpcTheme()
    {
        h("setTheme", a => themeCoordinator.request(a.S(0)));
        h("themePainted", a =>
        {
            if (!a.IsInt(0)) return false;
            long token = (long)a.N(0);
            if (themePaintWaiters.TryGetValue(token, out var done)) { themePaintWaiters.Remove(token); done(true); }
            return true;
        });
    }
}

// 切换主题时盖住整个显示区的那层“正在同步主题…”（照 theme-curtain.js：归属指挥舱、不抢焦点、不置顶的窗口，能盖住嵌进来的浏览器）
internal sealed class ThemeCurtain
{
    readonly MainForm owner;
    CurtainForm window; Task ready; bool active; long generation;

    sealed class CurtainForm : Form
    {
        public WebView2 Web;
        public CurtainForm(Color bg)
        {
            FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; BackColor = bg;
            Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = bg };
            Controls.Add(Web);
        }
        protected override bool ShowWithoutActivation => true;
        protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= (int)(W.WS_EX_NOACTIVATE | W.WS_EX_TOOLWINDOW); return cp; } }
        const int WM_MOUSEACTIVATE = 0x21, MA_NOACTIVATE = 3;
        protected override void WndProc(ref Message m) { if (m.Msg == WM_MOUSEACTIVATE) { m.Result = MA_NOACTIVATE; return; } base.WndProc(ref m); }
    }

    public ThemeCurtain(MainForm owner)
    {
        this.owner = owner;
        owner.Move += (_, _) => sync(); owner.Resize += (_, _) => sync(); owner.VisibleChanged += (_, _) => sync();
    }

    bool live => window != null && !window.IsDisposed;

    Rectangle contentBounds()
    {
        W.GetClientRect(owner.Handle, out var c); var p = new W.POINT(); W.ClientToScreen(owner.Handle, ref p);
        return new Rectangle(p.x, p.y, c.right, c.bottom);
    }

    void sync()
    {
        if (!live || !active) return;
        if (owner.IsDestroyed || !owner.Visible || owner.IsMinimized) { window.Hide(); return; }
        var b = contentBounds();
        // 放在同一个主人名下所有窗口的最上面（抬起来的浏览器也是归属指挥舱的弹出窗口）
        W.SetWindowPos(window.Handle, 0 /* HWND_TOP */, b.X, b.Y, b.Width, b.Height, W.SWP.NOACTIVATE);
        if (!window.Visible) { W.ShowWindow(window.Handle, W.SW.SHOWNOACTIVATE); window.Visible = true; }
    }

    static async Task<T> bounded<T>(Task<T> t, int ms, string code) { var w = await Task.WhenAny(t, Task.Delay(ms)); if (w != t) throw new Exception(code); return await t; }
    static async Task bounded(Task t, int ms, string code) { var w = await Task.WhenAny(t, Task.Delay(ms)); if (w != t) throw new Exception(code); await t; }

    public async Task begin(string theme, ThemeOpts options)
    {
        long ticket = ++generation;
        void check() { options?.check(); if (ticket != generation) throw new Exception("theme-curtain-cancelled"); }
        check();
        var bg = theme == "dark" ? Color.FromArgb(2, 5, 13) : Color.FromArgb(232, 238, 247);
        if (!live)
        {
            window = new CurtainForm(bg) { Owner = owner };
            var b = contentBounds(); window.Bounds = b;
            var win = window;
            ready = Init();
            async Task Init()
            {
                _ = win.Handle; _ = win.Web.Handle;           // 藏着也先把窗口建好，WebView2 才能初始化
                await win.Web.EnsureCoreWebView2Async(owner.Env);
                win.Web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                win.Web.CoreWebView2.Settings.AreDevToolsEnabled = false;
                win.Web.CoreWebView2.SetVirtualHostNameToFolderMapping("beyond.ui", Paths.UI_DIR, CoreWebView2HostResourceAccessKind.Allow);
                var loaded = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                win.Web.CoreWebView2.NavigationCompleted += (_, _) => loaded.TrySetResult();
                win.Web.CoreWebView2.NavigationStarting += (_, e) => { if (!e.Uri.StartsWith("https://beyond.ui/theme-transition.html", StringComparison.OrdinalIgnoreCase)) e.Cancel = true; };
                win.Web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
                win.Web.CoreWebView2.Navigate("https://beyond.ui/theme-transition.html");
                await loaded.Task;
            }
        }
        try
        {
            await bounded(ready, 4000, "theme-curtain-timeout"); check();
            if (owner.IsDestroyed || !live) throw new Exception("theme-owner-closed");
            window.BackColor = bg; try { window.Web.DefaultBackgroundColor = bg; } catch { }
            await bounded(window.Web.CoreWebView2.ExecuteScriptAsync("document.documentElement.dataset.theme=" + (theme == "dark" ? "\"dark\"" : "\"light\"")), 1000, "theme-curtain-unresponsive");
        }
        catch
        {
            if (ticket == generation) { try { if (live) window.Dispose(); } catch { } window = null; ready = null; }
            throw;
        }
        check(); active = true; sync();
        // 让合成器先把遮罩画出来，再去停放浏览器
        await Task.Delay(40); check();
    }

    public async Task sample(W.POINT point, Func<Task> read, ThemeOpts options)
    {
        long ticket = generation;
        void check() { options?.check(); if (ticket != generation) throw new Exception("theme-curtain-cancelled"); }
        check();
        if (!live || !window.Visible) { await read(); return; }
        W.GetWindowRect(window.Handle, out var rc);
        int x = point.x - rc.left, y = point.y - rc.top;
        if (x < 0 || y < 0 || x >= rc.right - rc.left || y >= rc.bottom - rc.top) { await read(); return; }
        // 只露出读颜色要用的那一个像素
        nint full = W.CreateRectRgn(0, 0, rc.right - rc.left, rc.bottom - rc.top), cut = W.CreateRectRgn(x, y, x + 1, y + 1);
        W.CombineRgn(full, full, cut, 4); W.DeleteObject(cut);
        if (W.SetWindowRgn(window.Handle, full, true) == 0) W.DeleteObject(full);
        try { await Task.Delay(40); check(); await read(); check(); }
        finally { if (ticket == generation) clearRegion(); }
    }

    void clearRegion() { if (live) W.SetWindowRgn(window.Handle, 0, true); }

    public void end() { generation++; active = false; try { clearRegion(); } finally { if (live) window.Hide(); } }
    public void destroy() { generation++; active = false; try { if (live) window.Dispose(); } catch { } window = null; ready = null; }
}
