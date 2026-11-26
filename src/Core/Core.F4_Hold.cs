using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 窗口先别露出来（显示区一直放“窗口载入中”），等它要显示的网页真的好了：
// 1）新建的窗口（新建谷歌分身、新建 ADS / 比特环境）：等工作台带着补丁加载好。以前窗口先露出来，工作台还是空白 / 打不开
// 2）窗口里有 Signal 网页（本机 127.0.0.1）而 Signal 网页端还没起来（指挥舱刚启动时最常见）：等它起来，把打开失败的网页刷新好再露出来。
//    以前先露出“无法访问此网站”，要自己刷新
// 最多等一段时间（工作台 15 秒、Signal 90 秒），到点照常显示，不会一直卡着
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

    // 工作台网页已经带着补丁画出来了
    static async Task<bool> workbenchReady(Tab t)
    {
        var conn = t.cdp ?? t.pipe; if (conn == null) return false;
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos"))
            .Where(x => J.Str(J.Get(x, "type")) == "page" && J.S(x, "url").StartsWith("https://beyond-commander.invalid/", StringComparison.OrdinalIgnoreCase)).ToList();
        foreach (var x in pages)
        {
            var r = await navCall(conn, J.S(x, "targetId"), "Runtime.evaluate", new
            {
                expression = "location.href.startsWith('https://beyond-commander.invalid/') && document.readyState === 'complete' && !!document.getElementById('chat')",
                returnByValue = true
            }, 2000);
            if (J.IsTrue(J.At(r, "result", "value"))) return true;
        }
        return false;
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

    // 刚接进来的窗口：该等的就先等着再露出来
    static void holdNewWindow(Tab t)
    {
        if (t == null || !(t.type is "chrome" or "ads" or "bit")) return;
        long since = Now;
        if (t.freshWorkbench) holdReveal(t, "workbench", 15000, () => workbenchReady(t));
        else holdReveal(t, "local pages", 90000, () => localPagesReachable(t, since), async () =>
        {
            var conn = t.cdp ?? t.pipe;
            if (conn != null) await healPages(conn, t.name);   // 打开失败的本机网页刷新一遍
        });
    }
}
