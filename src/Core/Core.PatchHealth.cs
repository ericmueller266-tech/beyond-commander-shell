namespace BeyondShell;

internal static partial class Core
{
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
}
