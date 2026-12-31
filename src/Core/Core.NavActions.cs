using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    static void navSoon(int ms = 150) { clearTimeout(navTimer); navTimer = setTimeout(() => { navTimer = null; Js.Fire(navTick()); }, ms); }

    // 点完顶栏上的按钮：键盘焦点还给网页（并重新接输入法）
    static void navBack2Page(Tab t)
    {
        var pointer = t.pagePointer; string target = t.navActive; long shellAt = t.shellIntentAt;
        setTimeout(() =>
        {
            if (activeTab() == t && t.navActive == target && t.shellIntentAt == shellAt && t.pagePointer == pointer &&
                !overlay && !t.shellEditing && !t.addressEditing && mainWin != null && !mainWin.IsDestroyed && mainWin.IsFocused)
            {
                nint focused = W.ForegroundFocus();
                if (focused == 0 || !focusInsideBrowser(t, focused)) activate(t);
            }
            navSoon();
        }, 60);
    }

    // CheckRestoredGemini and CapturePinnedUrls both rely on the bound target ID.
    // On shutdown never match tabs by URL or let a transient blank page replace the last useful URL.
    // Only on the first foreground visit to a restored Gemini landing page. Never read cookies.
    static async Task CheckRestoredGemini(Tab t,Cdp conn,string id)
    {
        var intent=t.navIntent;
        var pointer=t.pagePointer;
        await Task.Delay(3000);
        if(quitting||away()||activeTab()!=t||navConn(t)!=conn||t.navActive!=id||t.navIntent!=intent||pointer!=t.pagePointer||
           !config.pinnedTabs.TryGetValue(t.key,out var pins)||!pins.Any(pin=>pin.target==id))return;
        try{
            await navCall(conn,id,"Runtime.evaluate",new {expression="""
                (()=>{
                    if(location.origin!=='https://gemini.google.com'||!['/app','/app/'].includes(location.pathname)||
                       location.search||location.hash||document.hidden||document.readyState!=='complete'||navigator.userActivation.hasBeenActive)return;
                    if(![...document.querySelectorAll('a[href^="https://accounts.google.com/"]')].some(a=>a.getClientRects().length&&/^(登录|登入|sign in)$/i.test(a.innerText.trim())))return;
                    if([...document.querySelectorAll('textarea,input:not([type=hidden]),[contenteditable=true]')].some(e=>e.value||e.textContent.trim()))return;
                    location.reload();
                })()
                """},2500);
        }catch{ /* navigation or a closed target needs no retry */ }
    }

    static async Task CapturePinnedUrls(Tab t)
    {
        if (string.IsNullOrEmpty(t?.key) || !config.pinnedTabs.TryGetValue(t.key,out var pins) || pins.Count==0) return;
        var conn=navConn(t);
        if (conn==null || conn.Closed) return;
        try {
            var pages=J.Get(await conn.Send("Target.getTargets",new {},850),"targetInfos");
            if (conn!=navConn(t) || !config.pinnedTabs.TryGetValue(t.key,out var current)) return;
            foreach (var page in J.Items(pages).Where(navPage)) {
                string target=J.S(page,"targetId"), url=PinnedTabs.RestoreUrl(J.S(page,"url"));
                if (string.IsNullOrEmpty(target) || url is "" or "about:blank") continue;
                var pin=current.FirstOrDefault(x=>x.target==target);
                if (pin==null || pin.lastUrl==url || PinnedTabs.TransientLogin(pin.url,url)) continue;
                pin.lastUrl=url;saveNav();
            }
        } catch { /* keep last live snapshot */ }
    }

    static Task<object> openPinnedTab(Tab t, Cdp conn, string id)
    {
        config.pinnedTabs.TryGetValue(t.key, out var list0);
        var pin = list0?.FirstOrDefault(p => p.id == id);
        if (pin == null) throw new Exception("标签已取消固定。");
        t.openingPins ??= new Dictionary<string, Task<object>>();
        t.openingPins.TryGetValue(id, out var running);
        long epoch = selectionEpoch, intent = ++t.navIntent;
        t.navRevision++;
        bool chosen() => intent == t.navIntent && conn == navConn(t) && activeTab() == t && selectionEpoch == epoch && config.pinnedTabs.TryGetValue(t.key, out var l) && l.Any(p => p.id == id);
        var job = Run();
        t.openingPins[id] = job;
        job.ContinueWith(_ => {
            if (t.openingPins.TryGetValue(id, out var pending) && pending == job) t.openingPins.Remove(id);
        }, Js.UiSched);
        return job;
        async Task<object> Run()
        {
            // Reuse the target created by an earlier click, even after switching away and back.
            if (running != null) {
                try { await running; } catch { if (!chosen()) return false; throw; }
                if (!chosen()) return false;
            }
            string target = null;
            // 启动时浏览器可能比顶栏晚恢复页面。只在未绑定的固定页首次点击时短暂复查。
            for (int attempt = 0; attempt < 2; attempt++)
            {
                if (attempt > 0) await Task.Delay(350);
                if (!chosen()) return false;
                var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos")).Where(navPage).ToList();
                if (!chosen()) return false;
                var bindings = t.PinBindings(conn);
                var rows = pages.Select(p => new JsonObject { ["id"] = J.S(p, "targetId"), ["url"] = J.S(p, "url"), ["title"] = J.S(p, "title") }).ToList();
                var composed = PinnedTabs.Compose(config.pinnedTabs[t.key], rows, saveNav, bindings);
                var m = composed.FirstOrDefault(p => J.Str(J.Get(p, "pinId")) == id);
                target = m == null ? null : J.Str(J.Get(m, "id"));
                if (!string.IsNullOrEmpty(target) || bindings.Contains(id)) break;
            }
            if (string.IsNullOrEmpty(target))
            {
                var opened = await conn.Send("Target.createTarget", new { url = PinnedTabs.StartUrl(pin), background = true }, 6000);
                target = J.Str(J.Get(opened, "targetId"));
                if (string.IsNullOrEmpty(target)) throw new Exception("浏览器未能打开固定页。");
                if (config.pinnedTabs.TryGetValue(t.key, out var l2) && l2.FirstOrDefault(p => p.id == id) is Pin stored) { stored.target = target; saveNav(); }
            }
            if (!chosen()) return false;
            await conn.Send("Target.activateTarget", new { targetId = target }, 4000);
            if (chosen()) { t.navRevision++; t.navActive = target; t.navCheckAt = Now; navBack2Page(t); }
            return true;
        }
    }

    static bool forgetNavTarget(Tab t, Cdp conn, string id)
    {
        t.navRevision++;
        t.navOrder = (t.navOrder ?? new List<string>()).Where(v => v != id).ToList();
        t.navPages = (t.navPages ?? new List<JsonObject>()).Where(v => J.Str(J.Get(v, "id")) != id).ToList();
        conn?.navSess?.Remove(id);
        if (t.navActive == id) t.navActive = null;
        if (t.navView is JsonObject nv && J.IsTrue(J.Get(nv, "supported")))
        {
            bool currentGone = J.Str(J.Get(nv, "active")) == id;
            var tabsList = new JsonArray();
            foreach (var v in J.Items(J.Get(nv, "tabs")))
            {
                if (J.Str(J.Get(v, "id")) != id) tabsList.Add(v.DeepClone());
                else if (J.Truthy(J.Get(v, "pinId"))) { var c = v.DeepClone().AsObject(); c["id"] = null; tabsList.Add(c); }
            }
            var next = nv.DeepClone().AsObject();
            next["tabs"] = tabsList;
            if (currentGone) { next["active"] = null; next["url"] = ""; next["canBack"] = false; next["canFwd"] = false; }
            t.navView = next;
            if (activeTab() == t && navWanted(t) && !away() && !appLock.Locked) navSend(t.navView);
        }
        navSoon(0);
        return false;
    }

    static async Task<object> navAction(string kind, JsonNode arg)
    {
        var t = activeTab(); if (!navWanted(t)) return false;
        bool scoped = arg is JsonObject;
        if (scoped && (J.Num(J.Get(arg, "tabId")) != t.id || (J.Get(arg, "epoch") != null && J.Num(J.Get(arg, "epoch")) != hostLayoutEpoch))) return false;
        if (kind == "downloads") return scoped && await ShowDownloads(t,arg);
        if (kind == "addressFocus")
        {
            if (!scoped || mainWin == null || mainWin.IsDestroyed) return false;
            bool editing = J.Truthy(J.Get(arg, "editing"));
            if (editing && (overlay || away())) return false;
            if (editing) { nint fg = W.GetForegroundWindow(); if (fg != hostHwnd && fg != t.hwnd) return false; }
            t.addressEditing = editing;
            if (t.addressEditing)
            {
                hostKeyAt = Now;
                clearTimeout(t.inputWakeTimer);
                clearTimeout(t.modeWakeTimer);
                mainWin.FocusWeb();
            }
            return true;
        }
        var conn = navConn(t); if (conn == null && kind != "native" && kind != "movePin") return false;
        if (kind is "pin" or "unpin" or "pinName" or "pinIcon" or "movePin" or "openPin")
        {
            if (arg == null || J.Num(J.Get(arg, "tabId")) != t.id || !isWsKey(t.key)) throw new Exception("已切换浏览器，请在当前标签上重新操作。");
            if (kind == "openPin") return await openPinnedTab(t, conn, J.Str(J.Get(arg, "pinId")));
            var livePages = t.navPages ?? new List<JsonObject>();
            if (kind == "pin")
            {
                var pagesAll = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos")).ToList();
                if (activeTab() != t) throw new Exception("浏览器已切换。");
                livePages = pagesAll.Where(navPage).Select(x => { string url = J.S(x, "url"); return new JsonObject { ["id"] = J.S(x, "targetId"), ["url"] = url, ["title"] = Js.Slice(navTitle(x), 0, 200), ["icon"] = navIcons.ForUrl(url) }; }).ToList();
            }
            config.pinnedTabs.TryGetValue(t.key, out var old);
            var next = PinnedTabs.Edit(old ?? new List<Pin>(), kind, arg, livePages);
            if (next.Count > 0) config.pinnedTabs[t.key] = next; else config.pinnedTabs.Remove(t.key);
            try { saveConfig(); } catch { if (old != null) config.pinnedTabs[t.key] = old; else config.pinnedTabs.Remove(t.key); throw; }
            if (kind == "unpin") t.PinBindings(conn).Remove(J.Str(J.Get(arg, "pinId")));
            if (kind == "pin") { var np = next.FirstOrDefault(p => p.target == J.Str(J.Get(arg, "target"))); if (np != null) (t.PinBindings(conn)).Add(np.id); }
            if (kind == "movePin" && t.navView is JsonObject nv && J.IsTrue(J.Get(nv, "supported")))
            {
                var composed = PinnedTabs.Compose(next, livePages, saveNav, t.PinBindings(conn));
                var view = nv.DeepClone().AsObject();
                view["tabs"] = new JsonArray(composed.Select(x => (JsonNode)x.DeepClone()).ToArray());
                t.navView = view;
                navSend(t.navView);
            }
            navSoon(); return new { ok = true };
        }
        if (kind == "extensions")
            return (await navExtensions(t, conn)).Select(e => new { e.id, e.name, e.popup, e.off }).ToList();
        long layoutAtClick = hostLayoutEpoch;
        long intent = t.navIntent;
        if (kind is "new" or "tab" or "extManage") { intent = ++t.navIntent; t.navRevision++; }
        bool stillSelected() => layoutAtClick == hostLayoutEpoch && activeTab() == t && t.navIntent == intent && navConn(t) == conn;
        if (kind == "extManage")
        {
            // 打开 chrome://extensions（开 / 关扩展都在这里）
            var r = await conn.Send("Target.createTarget", new { url = "chrome://extensions/" }, 6000);
            string tid = J.Str(J.Get(r, "targetId"));
            if (!stillSelected() || string.IsNullOrEmpty(tid)) return false;
            await conn.Send("Target.activateTarget", new { targetId = tid }, 4000);
            if (!stillSelected()) return false;
            t.navRevision++; t.navActive = tid; t.navCheckAt = Now;
            navBack2Page(t); return true;
        }
        if (kind == "extOpen")
            return await navExtensionOpen(t, conn, J.Str(J.Get(arg, "id")), J.Str(J.Get(arg, "popup")));
        string target = t.navActive;
        JsonNode value = arg;
        if (scoped)
        {
            if (kind is "back" or "fwd" or "go" or "reload" && (!J.Truthy(J.Get(arg, "target")) || J.Str(J.Get(arg, "target")) != target)) return false;
            value = J.Get(arg, "value");
        }
        switch (kind)
        {
            case "reloadPatch":
            {
                if (!scoped || string.IsNullOrEmpty(target) || J.S(arg,"target")!=target) return false;
                if (greenFor(t.key)) { toast("绿色模式已停用补丁，请先关闭绿色模式。","warn"); return false; }
                string session=conn.pageTarget.FirstOrDefault(x=>x.Value==target).Key;
                return await reloadPatchPage(conn,session,target,t.name,t);
            }
            case "repairWa":
            {
                // 同一 target 可在诊断或清理期间换站。绑定主文档，清理范围不含 Cookie 和 IndexedDB。
                if (!scoped || string.IsNullOrEmpty(target) || J.S(arg,"target")!=target) return false;
                string session=conn.pageTarget.FirstOrDefault(x=>x.Value==target).Key;
                if (session==null) return false;
                const string origin="https://web.whatsapp.com";
                bool currentPage()=>stillSelected() && t.navActive==target && conn.pageTarget.GetValueOrDefault(session)==target;
                async Task<string> documentLoader(){
                    if(!currentPage())return null;
                    var frame=J.At(await conn.Send("Page.getFrameTree",new{},4000,session),"frameTree","frame");
                    return currentPage() && J.S(frame,"securityOrigin")==origin && J.S(frame,"url").StartsWith(origin+"/",StringComparison.Ordinal)
                        ? J.Str(frame,"loaderId") : null;
                }
                string loaderId=await documentLoader();
                if(string.IsNullOrEmpty(loaderId))return false;
                const string diag="(async()=>{let s='';try{const e=await navigator.storage.estimate();s+='网页数据 '+Math.round((e.usage||0)/1048576)+' MB';}catch{}try{const r=await navigator.serviceWorker.getRegistrations();s+='，后台服务 '+r.length+' 个';}catch{}return s})()";
                string before="";
                try{before=J.Str(J.Get(J.Get(await conn.Send("Runtime.evaluate",new{expression=diag,awaitPromise=true,returnByValue=true},6000,session),"result"),"value"))??"";}catch{}
                if(await documentLoader()!=loaderId)return false;
                await conn.Send("Storage.clearDataForOrigin",new{origin,storageTypes="service_workers,cache_storage"},15000,session);
                if(await documentLoader()!=loaderId)return false;
                await conn.Send("Page.reload",new{ignoreCache=true,loaderId},4000,session);
                log("whatsapp repair",t.name,before);
                toast("已清理「"+t.name+"」WhatsApp 的网页缓存并刷新，登录不受影响"+(before!=""?"（清理前："+before+"）":"")+"。如果还是转圈，等 1 分钟让它重新同步。","info");
                return true;
            }
            case "structure":
            {
                if (!scoped || string.IsNullOrEmpty(target) || J.S(arg,"target") != target) return false;
                // 仅收集节点关系和语义属性。禁止正文、链接、表单值、账号标识和任意脚本。
                const string expression = """
                    (()=>{
                      const nodes=[],seen=new Set();
                      function walk(el,parent,depth){
                        if(!el||depth>65||nodes.length>=9000||seen.has(el))return;
                        seen.add(el);
                        const tag=el.localName;
                        if(['script','style','noscript','link','meta','template'].includes(tag))return;
                        const item={tag,parent},i=nodes.push(item)-1;
                        for(const k of ['role','type','contenteditable','dir']){
                          const v=el.getAttribute(k);
                          if(v && /^[a-z-]{1,30}$/.test(v))item[k]=v;
                        }
                        if(el.getAttribute('aria-hidden')==='true')item.ariaHidden=true;
                        if(el.hasAttribute('hidden'))item.hidden=true;
                        item.classes=Array.from(el.classList).filter(c=>/^[a-z_-]{2,45}$/i.test(c)).slice(0,5);
                        if(el.shadowRoot){item.shadow=true;for(const c of el.shadowRoot.children)walk(c,i,depth+1);}
                        for(const c of el.children){if(nodes.length>=9000)break;walk(c,i,depth+1);}
                      }
                      walk(document.body,-1,0);
                      return JSON.stringify({format:1,host:location.hostname,nodes,limited:nodes.length>=9000});
                    })()
                    """;
                var snapshot=await navCall(conn,target,"Runtime.evaluate",new {expression,returnByValue=true},8000);
                if(activeTab()!=t || t.navActive!=target)return false;
                return J.Str(J.At(snapshot,"result","value")) ?? "";
            }
            case "native":
                if(!scoped||overlay||away()||appLock?.Locked==true)return false;
                t.nativeBar = !t.nativeBar; if(t.nativeBar)unclip(t); t.topHAt = 0; log("own bar native", t.type, t.nativeBar ? "shown" : "hidden");
                layout(); push(); navSoon(300); return true;
            case "go":
                {
                    string url = navUrl(J.Str(value)); if (url == "" || target == null) return false;
                    var result = await navCall(conn, target, "Page.navigate", new { url }, 8000);
                    if (J.Truthy(J.Get(result, "errorText"))) return false;
                    navBack2Page(t); return true;
                }
            case "back":
            case "fwd":
                {
                    if (target == null) return false;
                    var h = await navCall(conn, target, "Page.getNavigationHistory", new { }, 3000);
                    int i = (int)J.Num(J.Get(h, "currentIndex")) + (kind == "back" ? -1 : 1);
                    var e = J.At(h, "entries", i);
                    if (e == null) return false;
                    await navCall(conn, target, "Page.navigateToHistoryEntry", new { entryId = J.Num(J.Get(e, "id")) }, 5000); navBack2Page(t); return true;
                }
            case "reload":
                if (target == null) return false;
                if(!await ReloadSelected(conn,target,J.Truthy(value),()=>stillSelected() && t.navActive==target))return false;
                if(stillSelected() && t.navActive==target)navBack2Page(t);
                return true;
            case "tab":
                {
                    string id = J.Str(value) ?? "";
                    try { await conn.Send("Target.activateTarget", new { targetId = id }, 4000); }
                    catch (Exception e) { if (Regex.IsMatch(e.Message, "No target with given id found", RegexOptions.IgnoreCase)) return forgetNavTarget(t, conn, id); throw; }
                    if (!stillSelected()) return false;
                    t.navRevision++; t.navActive = id; t.navCheckAt = Now; navBack2Page(t); return true;
                }
            case "close":
                {
                    string id = J.Str(value) ?? "";
                    if (id == "" || conn.navClosing.Contains(id)) return false;
                    bool retry = conn.navCloseAccepted.Contains(id);
                    long revision = conn.navCloseRevision;
                    var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
                        .Where(navPage).Select(x => J.S(x, "targetId")).Where(x => x != "").ToHashSet();
                    if (!stillSelected() || quitting || conn.navClosing.Contains(id)) return false;
                    // 旧列表可能还包含已经确认消失的页面，不能用它放行最后一页。
                    if (revision != conn.navCloseRevision || (!retry && conn.navCloseAccepted.Contains(id))) return false;
                    if (conn.navCloseAccepted.RemoveWhere(x => !pages.Contains(x)) > 0) conn.navCloseRevision++;
                    if (!pages.Contains(id)) return forgetNavTarget(t, conn, id);
                    if (!pages.Any(x => x != id && !conn.navClosing.Contains(x) && !conn.navCloseAccepted.Contains(x)))
                    {
                        toast(pages.Count == 1 ? "这是最后一个标签页，关掉会关闭整个浏览器。要关浏览器请用左侧的关闭" :
                            "其他标签页正在关闭，请至少保留一个标签页。", "warn");
                        return false;
                    }
                    conn.navClosing.Add(id);
                    try
                    {
                        var result = await conn.Send("Target.closeTarget", new { targetId = id }, 4000);
                        if (J.IsFalse(J.Get(result, "success"))) throw new Exception("浏览器未能关闭这个标签页。");
                        conn.navCloseAccepted.Add(id);
                    }
                    catch (TimeoutException) { conn.navCloseAccepted.Add(id); throw; }
                    catch (Exception e) when (Regex.IsMatch(e.Message, "No target with given id found", RegexOptions.IgnoreCase))
                    {
                        conn.navCloseRevision++;
                        return navConn(t) == conn && forgetNavTarget(t, conn, id);
                    }
                    finally { conn.navClosing.Remove(id); }
                    if (navConn(t) != conn) return false;
                    forgetNavTarget(t, conn, id); return true;
                }
            case "new":
                {
                    const string pageUrl = "chrome://newtab/";
                    var r = await conn.Send("Target.createTarget", new { url = pageUrl }, 6000);
                    string tid = J.Str(J.Get(r, "targetId"));
                    if (!stillSelected() || string.IsNullOrEmpty(tid)) return false;
                    await conn.Send("Target.activateTarget", new { targetId = tid }, 4000);
                    if (!stillSelected()) return false;
                    t.navRevision++; t.navActive = tid; t.navCheckAt = Now;
                    navBack2Page(t); return true;
                }
        }
        return false;
    }
}
