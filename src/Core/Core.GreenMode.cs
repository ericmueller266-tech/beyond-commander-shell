using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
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
}
