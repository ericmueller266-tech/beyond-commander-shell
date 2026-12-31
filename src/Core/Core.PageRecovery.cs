using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // R17：网页没打开成功（Chrome 的“无法访问此网站”页）就替你刷新，只动打开失败的标签
    static bool isLocalUrl(string u) { try { return Regex.IsMatch(new Uri(u).Host, @"^(127\.0\.0\.1|localhost|\[::1\])$", RegexOptions.IgnoreCase); } catch { return false; } }

    sealed class ScanOut { public int total, hidden; public List<JsonNode> failed = new(); }
    static async Task<ScanOut> scanPages(Cdp conn)
    {
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 4000), "targetInfos")).Where(x => J.Str(J.Get(x, "type")) == "page" && Regex.IsMatch(J.S(x, "url"), "^https?:", RegexOptions.IgnoreCase)).ToList();
        pages=pages.Where(p=>isLocalUrl(J.S(p,"url"))).ToList();
        var output = new ScanOut { total = pages.Count };
        foreach (var x in pages)
        {
            try
            {
                // R50：用常驻的会话问：断开会把网页的深浅色模拟清掉
                var r = await navCall(conn, J.S(x, "targetId"), "Runtime.evaluate", new { expression = "[location.href, document.visibilityState]", returnByValue = true }, 3000);
                var arr = J.At(r, "result", "value") as JsonArray;
                string href = arr != null && arr.Count > 0 ? J.S(arr[0]) : "", vis = arr != null && arr.Count > 1 ? J.S(arr[1]) : "";
                if (Regex.IsMatch(href, "^chrome-error:", RegexOptions.IgnoreCase)) output.failed.Add(x);
                if (vis == "hidden") output.hidden++;
            }
            catch { }
        }
        return output;
    }

    static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Cdp, object> healState = new();   // "running" 或 上次查的时间（long）

    static Task<int> healPages(Cdp conn, string name, int watchMs = 0, bool visibleCheck = false)
    {
        if (conn == null) return Task.FromResult(0);
        healState.TryGetValue(conn, out var last);
        if (last is string || (watchMs == 0 && Now - (last is long l ? l : 0) < 4000)) return Task.FromResult(0);
        healState.AddOrUpdate(conn, "running");
        long until = Now + watchMs; var tries = new Dictionary<string, int>();
        int cap(JsonNode x) => isLocalUrl(J.S(x, "url")) ? 3 : 0;
        int reloaded = 0; bool first = true;
        return Run();
        async Task<int> Run()
        {
            try
            {
                for (; ; )
                {
                    ScanOut scan;
                    try { scan = await scanPages(conn); } catch { break; }   // 调试连接断了（浏览器关了）
                    if (first && visibleCheck && scan.total > 0 && scan.hidden == scan.total) log("page hidden after reveal", name, scan.total);
                    first = false;
                    bool waiting = false;
                    foreach (var x in scan.failed)
                    {
                        string id = J.S(x, "targetId"), url = J.S(x, "url");
                        int n = tries.TryGetValue(id, out var nn) ? nn : 0; bool local = isLocalUrl(url);
                        if (n >= cap(x)) continue;
                        if (local)
                        {
                            int port = 80; try { var u = new Uri(url); port = u.IsDefaultPort ? (u.Scheme == "https" ? 443 : 80) : u.Port; } catch { }
                            if (!await portOpen(port)) { waiting = true; continue; }
                        }
                        tries[id] = n + 1;
                        try { await reloadTarget(conn, id, url); reloaded++; log("reload failed page", name, local ? new Uri(url).Authority : "web", n + 1); } catch { }
                    }
                    bool more = waiting || scan.failed.Any(x => (tries.TryGetValue(J.S(x, "targetId"), out var c) ? c : 0) < cap(x));
                    if (!more || quitting || Now >= until) break;
                    await sleep(2500);                       // 等刚刷新的页面打开再看
                }
                return reloaded;
            }
            finally { healState.AddOrUpdate(conn, (object)Now); }
        }
    }
}
