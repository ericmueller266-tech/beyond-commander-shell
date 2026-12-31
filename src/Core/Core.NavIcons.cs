using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    static readonly NavIconCache navIcons = new();
    // R44：标签上的网站小图标。通过这个浏览器自己去取，每个网站只取一次，转成 data: 图片交给界面
    const string ICON_JS = "(()=>{const l=[...document.querySelectorAll('link[rel~=\"icon\"]')];const p=l.find(x=>/(^|\\s)icon(\\s|$)/i.test(x.rel))||l[0];return p&&p.href?p.href:location.origin+'/favicon.ico'})()";

    static async Task navIcon(Cdp conn, JsonNode x)
    {
        string host = NavIconCache.Host(J.S(x, "url"));
        if (!navIcons.NeedsIcon(host, Now)) return;
        navIcons.Remember(host, "", Now);
        string d = "";
        string targetId = J.S(x, "targetId");
        try
        {
            var r = await navCall(conn, targetId, "Runtime.evaluate", new { expression = ICON_JS, returnByValue = true }, 1500);
            string href = J.S(J.At(r, "result", "value"));
            if (Regex.IsMatch(href, @"^data:image/(png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)[;,]", RegexOptions.IgnoreCase) && href.Length < 90000) d = href;
            else if (Regex.IsMatch(href, "^https?:", RegexOptions.IgnoreCase))
            {
                var res = await navCall(conn, targetId, "Network.loadNetworkResource", new { frameId = targetId, url = href, options = new { disableCache = false, includeCredentials = false } }, 6000);
                var rs = J.Get(res, "resource");
                if (rs != null && J.Truthy(J.Get(rs, "success")) && J.Truthy(J.Get(rs, "stream")))
                {
                    string stream = J.Str(J.Get(rs, "stream"));
                    var parts = new MemoryStream();
                    try
                    {
                        for (int i = 0; i < 12; i++)
                        {
                            var c = await navCall(conn, targetId, "IO.read", new { handle = stream, size = 32768 }, 3000);
                            string data = J.S(c, "data");
                            byte[] b = J.Truthy(J.Get(c, "base64Encoded")) ? Convert.FromBase64String(data) : Encoding.UTF8.GetBytes(data);
                            parts.Write(b);
                            if (J.Truthy(J.Get(c, "eof")) || parts.Length > 65536) break;
                        }
                    }
                    finally { Js.Fire(Js.Catch(navCall(conn, targetId, "IO.close", new { handle = stream }, 2000))); }
                    var buf = parts.ToArray();
                    string type = buf.Length > 0 && buf.Length <= 65536 ? NavIconCache.SniffImage(buf) : "";
                    if (type != "") d = "data:" + type + ";base64," + Convert.ToBase64String(buf);
                }
            }
        }
        catch { }
        navIcons.Remember(host, d, Now);
    }

    static int iconJobs;

    static void loadNavIcons(Cdp conn, IEnumerable<JsonNode> pages)
    {
        foreach (var page in pages)
        {
            if (iconJobs >= 2) break;
            iconJobs++;
            var job = navIcon(conn, page);
            job.ContinueWith(_ => { iconJobs--; }, Js.UiSched);
        }
    }
}
