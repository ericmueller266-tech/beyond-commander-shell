using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 窗口先别露出来（显示区一直放“窗口载入中”），等它要显示的网页真的好了：
// 1）新建的窗口（新建谷歌分身、新建 ADS / 比特环境）：等工作台带着补丁加载好。以前窗口先露出来，工作台还是空白 / 打不开
// 2）窗口里有 Signal 网页（本机 127.0.0.1）而 Signal 网页端还没起来（指挥舱刚启动时最常见）：等它起来，把打开失败的网页刷新好再露出来。
//    以前先露出“无法访问此网站”，要自己刷新
// 最多等一段时间（工作台 25 秒、Signal 90 秒），到点照常显示，不会一直卡着
internal static partial class Core
{
    static bool held(Tab t) => t != null && t.holdUntil > Now;

    static void holdReveal(Tab t, string why, int maxMs, Func<Task<bool>> ready, Func<Task> after = null)
    {
        if (t == null || held(t) || quitting) return;
        t.holdUntil = Now + maxMs;
        long started = Now;
        Js.Fire(Run());
        async Task Run()
        {
            bool ok = false;
            try
            {
                while (!quitting && tabs.Contains(t) && Now < t.holdUntil)
                {
                    try { ok = await ready(); } catch { ok = false; }
                    if (ok) break;
                    await sleep(400);
                }
                if (ok && after != null) await Js.Catch(after());
            }
            finally
            {
                long ms = Now - started;
                if (ok ? ms > 400 : true) log("reveal hold", why, t.type, ok ? "ready" : "gave up", ms, "ms");
                t.holdUntil = 0;
                if (!quitting && activeTab() == t) layout();
            }
        }
    }

    // 工作台网页已经带着补丁画出来了，而且指挥舱自己的顶栏也接上了（不然露出来的是浏览器原生的标签栏和地址栏）。
    // 工作台在指挥舱接管请求之前就开始加载的，会停在“无法访问此网站”（DNS_PROBE_FINISHED_NXDOMAIN）：等的时候顺手刷新它
    static async Task<bool> workbenchReady(Tab t, long since) =>
        await workbenchState(t, since) == "ready" && (!navWanted(t) || t.nativeBar || t.navReady);

    // 窗口里的工作台网页："none" 没有工作台网页；"ready" 加载好了；"waiting" 还在加载 / 打不开（打不开的顺手刷新）
    static async Task<string> workbenchState(Tab t, long since)
    {
        var conn = t.cdp ?? t.pipe; if (conn == null) return "waiting";
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
            .Where(x => J.Str(J.Get(x, "type")) == "page" && (J.S(x, "url").StartsWith("https://beyond-commander.invalid/", StringComparison.OrdinalIgnoreCase) ||
                // 打不开的工作台：有的 Chrome 版本地址报成 chrome-error://，标题是网址 beyond-commander.invalid
                (J.S(x, "url").StartsWith("chrome-error:", StringComparison.OrdinalIgnoreCase) && J.S(x, "title").Contains("beyond-commander.invalid", StringComparison.OrdinalIgnoreCase)))).ToList();
        if (pages.Count == 0) return "none";
        // 每个工作台网页都看一遍：浏览器刚启动、指挥舱还没接管请求时就开始加载的那个会停在“无法访问此网站”，
        // 指挥舱随后又开了一个好的。以前只要有一个好的就算准备好，露出来的却正是打不开的那个（截图：DNS_PROBE_FINISHED_NXDOMAIN）
        var ready = new List<string>(); var failed = new List<string>();
        foreach (var x in pages)
        {
            string tid = J.S(x, "targetId");
            try
            {
                var r = await navCall(conn, tid, "Runtime.evaluate", new
                {
                    expression = "location.href.startsWith('chrome-error:') ? 'error' : location.href.startsWith('https://beyond-commander.invalid/') && document.readyState === 'complete' && !!document.getElementById('chat') ? 'ready' : 'loading'",
                    returnByValue = true
                }, 2000);
                string state = J.Str(J.At(r, "result", "value"));
                if (state == "ready") ready.Add(tid); else if (state == "error") failed.Add(tid);
            }
            catch { continue; } // 页面可能刚刚关闭。
        }
        if (failed.Count == 0) return ready.Count > 0 ? "ready" : "waiting";
        if (ready.Count > 0)
        {
            // 已经有好的工作台：打不开的那个是多出来的，关掉，切到好的那个
            log("reveal hold", "closing failed duplicate workbench", t.type, failed.Count);
            foreach (var tid in failed) await Js.Catch(conn.Send("Target.closeTarget", new { targetId = tid }, 3000));
            await Js.Catch(conn.Send("Target.activateTarget", new { targetId = ready[0] }, 3000));
            return "waiting";   // 下一轮再确认
        }
        if (Now - since > 1500 && Now - t.workbenchHealAt > 3000)
        {
            t.workbenchHealAt = Now;
            log("reveal hold", "workbench failed to load, reloading", t.type);
            foreach (var tid in failed) { try { await navCall(conn, tid, "Page.reload", new { }, 4000); } catch { } }
        }
        return "waiting";
    }

    // 窗口里的本机网页（Signal）都连得上了吗；网页列表还没出来时先等一会儿（最多 3 秒）
    static async Task<bool> localPagesReachable(Tab t, long since)
    {
        var conn = t.cdp ?? t.pipe; if (conn == null) return Now - since > 3000;
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos")).Where(x => J.Str(J.Get(x, "type")) == "page").ToList();
        if (!pages.Any(x => Regex.IsMatch(J.S(x, "url"), "^https?:", RegexOptions.IgnoreCase)) && Now - since < 3000) return false;
        foreach (var x in pages)
        {
            string url = J.S(x, "url");
            if (!isLocalUrl(url)) continue;
            int port; try { port = new Uri(url).Port; } catch { continue; }
            if (!await portOpen(port)) return false;
        }
        return true;
    }

    // 窗口里的网页都已经有内容了吗（还在加载的那种是一整块白）。问不到的（电脑太卡、网页冻着）当成还没好
    static async Task<bool> pagesPainted(Tab t)
    {
        var conn = t.cdp ?? t.pipe; if (conn == null) return false;
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
            .Where(x => J.Str(J.Get(x, "type")) == "page" && Regex.IsMatch(J.S(x, "url"), "^https?:", RegexOptions.IgnoreCase)).ToList();
        foreach (var x in pages)
        {
            try
            {
                var r = await navCall(conn, J.S(x, "targetId"), "Runtime.evaluate", new
                {
                    expression = "document.readyState !== 'loading' && !!document.body && document.body.getBoundingClientRect().height > 0",
                    returnByValue = true
                }, 2000);
                if (J.At(r, "result", "value") is not JsonValue v || !v.TryGetValue(out bool ok) || !ok) return false;
            }
            catch { return false; }
        }
        return true;
    }

    // 刚接进来的窗口：该等的就先等着再露出来
    static void holdNewWindow(Tab t)
    {
        if (t == null || !(t.type is "chrome" or "ads" or "bit")) return;
        long since = Now, shownFrom = 0;
        if (t.freshWorkbench) holdReveal(t, "workbench", 25000, () => workbenchReady(t, since));   // 弱电脑上第一次启动慢，多给一点时间
        // 打开已有的窗口：本机网页（Signal）连得上，并且指挥舱顶栏接上了（最多等 8 秒，接不上就照原样显示）再露出来
        // 已有窗口里开着工作台的，也要等工作台加载好（打不开就刷新，最多 25 秒）；以前只看 Signal 网页，工作台还停在“无法访问此网站”就露出来了
        // 顶栏只给正在看的窗口接（D_Nav.navTick）：后台恢复的窗口以前每个都干等满 8 秒。现在“等顶栏”和“等网页画出来”
        // 都只从这个窗口被点开那一刻开始算；后台的窗口反正看不见，一直放着加载动画就好，点开后顶栏一两百毫秒就接上。
        // 以前时间一到就露出来：电脑满载时网页还在加载，露出来的是一整块白（录屏：POF 窗口白几秒到几十秒）
        else holdReveal(t, "local pages", 90000, async () =>
        {
            if (activeTab() == t) { if (shownFrom == 0) shownFrom = Now; } else shownFrom = 0;
            long shown = shownFrom == 0 ? 0 : Now - shownFrom;
            return await localPagesReachable(t, since) &&
                (Now - since > 25000 || await workbenchState(t, since) != "waiting") &&
                (!navWanted(t) || t.nativeBar || t.navReady || shown > 8000) &&
                (shown > 30000 || await pagesPainted(t));
        }, async () =>
        {
            var conn = t.cdp ?? t.pipe;
            if (conn != null) await healPages(conn, t.name);   // 打开失败的本机网页刷新一遍
        });
    }
}
