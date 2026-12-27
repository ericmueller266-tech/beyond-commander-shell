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

    static void holdReveal(Tab t, string why, int maxMs, Func<Task<bool>> ready)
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

    // 有些浏览器会把打开失败的工作台报为 chrome-error，原地址只保留在标题里。
    static bool isWorkbenchPage(JsonNode x) =>
        J.S(x, "url").StartsWith("https://beyond-commander.invalid/", StringComparison.OrdinalIgnoreCase) ||
        (J.S(x, "url").StartsWith("chrome-error:", StringComparison.OrdinalIgnoreCase) &&
            J.S(x, "title").Contains("beyond-commander.invalid", StringComparison.OrdinalIgnoreCase));

    // 窗口里的工作台网页："none" 没有工作台网页；"ready" 加载好了；"waiting" 还在加载 / 打不开（打不开的顺手刷新）
    static async Task<string> workbenchState(Tab t, long since, bool background = false)
    {
        var conn = t.cdp ?? t.pipe; if (conn == null) return "waiting";
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
            .Where(x => J.S(x, "type") == "page" && isWorkbenchPage(x)).ToList();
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
            if (!background && (revealTarget(t) is not string selected || failed.Contains(selected)))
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

    // 自有顶栏已确认选中页时，只等这一页。原生顶栏下没有可靠的目标，保留原来的保护。
    static string revealTarget(Tab t) => navVisible(t) && !string.IsNullOrEmpty(t.navActive) ? t.navActive : null;

    static async Task<bool> localPagesReachable(List<JsonNode> pages, long since)
    {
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

    // 同一次检查共用目标列表。读完后再核对选择，旧页面的结果不能揭开新页面的遮罩。
    static async Task<bool> pagesPainted(Tab t, long since, long shown)
    {
        // 顶栏还在定位当前页时，不必反复查询后台页的端口和绘制状态。
        if (navWanted(t) && !t.nativeBar && !t.navReady && shown <= 8000) return false;
        var conn = t.cdp ?? t.pipe;
        if (conn == null) return shown > 30000 && Now - since > 25000;
        string target = revealTarget(t);
        long revision = t.navRevision, intent = t.navIntent;
        bool current() => conn == (t.cdp ?? t.pipe) && target == revealTarget(t) && revision == t.navRevision && intent == t.navIntent;
        var all = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
            .Where(x => J.S(x, "type") == "page").ToList();
        var pages = target == null ? all : all.Where(x => J.S(x, "targetId") == target).ToList();
        if (!current() || (target != null && pages.Count == 0) || !await localPagesReachable(pages, since)) return false;
        if (Now - since <= 25000 && (target == null || pages.Any(isWorkbenchPage)) && await workbenchState(t, since) == "waiting") return false;
        if (!current()) return false;
        foreach (var x in pages)
        {
            if (shown > 30000) break;
            if (!Regex.IsMatch(J.S(x, "url"), "^https?:", RegexOptions.IgnoreCase)) continue;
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
        if (!current()) return false;
        if (target != null && !pages.Any(isWorkbenchPage) && all.Any(isWorkbenchPage))
            Js.Fire(workbenchState(t, since, background: true));
        // 当前页是本机服务时，等失败页恢复再揭开遮罩。仅后台存在本机页时，恢复不占用显示路径。
        if (all.Any(x => isLocalUrl(J.S(x, "url"))))
        {
            var heal = healPages(conn, t.name);
            if (pages.Any(x => isLocalUrl(J.S(x, "url")))) await Js.Catch(heal);
            else Js.Fire(heal);
        }
        return current();
    }

    // 刚接进来的窗口：该等的就先等着再露出来
    static void holdNewWindow(Tab t)
    {
        if (t == null || !(t.type is "chrome" or "ads" or "bit")) return;
        long since = Now, shownFrom = 0;
        if (t.freshWorkbench) holdReveal(t, "workbench", 25000, () => workbenchReady(t, since));   // 弱电脑上第一次启动慢，多给一点时间
        // 打开已有的窗口：选中的本机网页等端口，工作台保留加载恢复，自有顶栏最多等 8 秒。
        // 顶栏只为当前窗口接入。顶栏和首帧等待均从用户选中窗口开始计算。
        else holdReveal(t, "local pages", 90000, async () =>
        {
            if (activeTab() == t) { if (shownFrom == 0) shownFrom = Now; } else shownFrom = 0;
            long shown = shownFrom == 0 ? 0 : Now - shownFrom;
            return await pagesPainted(t, since, shown);
        });
    }
}
