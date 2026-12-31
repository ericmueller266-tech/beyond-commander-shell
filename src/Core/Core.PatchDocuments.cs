using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // ---------------------------------------------------------------- 指挥舱自己的页面（工作台、翻译数据页）
    static readonly Dictionary<string, string> PAGE_TYPES = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8", [".js"] = "text/javascript; charset=utf-8", [".css"] = "text/css; charset=utf-8",
        [".json"] = "application/json; charset=utf-8", [".png"] = "image/png", [".svg"] = "image/svg+xml", [".ico"] = "image/x-icon",
        [".woff2"] = "font/woff2", [".webp"] = "image/webp", [".jpg"] = "image/jpeg",
    };
    static string PatchPagePath(string directory, string rel)
    {
        string root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory)) + Path.DirectorySeparatorChar;
        string bgRoot = Path.Combine(root, "background") + Path.DirectorySeparatorChar;
        string full = Path.GetFullPath(Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar)));
        return full.StartsWith(root, StringComparison.OrdinalIgnoreCase) &&
            !full.StartsWith(bgRoot, StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    // Never fulfill a remote document with the local workspace response.
    static void patchPageRequest(Cdp cdp, string sid, JsonNode p)
    {
        string requestId = J.Str(J.Get(p, "requestId"));
        string url = J.Str(J.At(p, "request", "url")) ?? "";
        Js.Fire(Js.Catch(Run()));
        async Task Run()
        {
            if (!url.StartsWith(PAGE_HOST + "/", StringComparison.Ordinal))
            {
                // All remote documents pause at Response. Preserve redirects
                // and errors verbatim, including the original Location header.
                try
                {
                    if (J.Get(p,"responseHeaders") is JsonArray headers && J.N0(p,"responseStatusCode") is >= 200 and < 300 &&
                        patchPages.Any(page=>page.sid==sid && page.cdp==cdp && !page.green) &&
                        Uri.TryCreate(url,UriKind.Absolute,out var uri) &&
                        ChatDocuments.Any(pattern=>MatchesChatDocument(uri,pattern)))
                    {
                        // Chromium rejects an explicit empty reason phrase even for a successful response.
                        var response=new JsonObject {
                            ["requestId"]=requestId, ["responseCode"]=(int)J.N0(p,"responseStatusCode"),
                            ["responseHeaders"]=ChatPolicy(headers)
                        };
                        string phrase=J.S(p,"responseStatusText");
                        if(!string.IsNullOrWhiteSpace(phrase))response["responsePhrase"]=phrase;
                        await cdp.Send("Fetch.continueResponse",response,3000,sid);
                    }
                    else await cdp.Send("Fetch.continueResponse", new { requestId }, 3000, sid);
                }
                catch (Exception ex)
                {
                    var code = (ex as Cdp.ProtocolError)?.Code;
                    log("patch response", ex.GetType().Name, code, J.N0(p, "responseStatusCode"));
                    if (code == -32601)
                    {
                        try { await cdp.Send("Fetch.continueRequest", new { requestId }, 3000, sid); return; }
                        catch (Exception fallback) { log("patch legacy resume", fallback.GetType().Name); }
                    }
                    try { await cdp.Send("Fetch.failRequest", new { requestId, errorReason = "Failed" }, 3000, sid); }
                    catch (Exception abort) { log("patch abort", abort.GetType().Name); }
                }
                return;
            }
            int status = 404; byte[] body = Encoding.UTF8.GetBytes("Not found"); string type = "text/plain; charset=utf-8";
            try
            {
                if (url.StartsWith(PAGE_HOST + "/", StringComparison.Ordinal))
                {
                    string rel = Uri.UnescapeDataString(new Uri(url).AbsolutePath.TrimStart('/'));
                    if (rel == "") rel = "home.html";
                    string full = PatchPagePath(PATCH_DIR, rel);
                    if (full != null && PAGE_TYPES.TryGetValue(Path.GetExtension(full), out var t) && File.Exists(full))
                    { body = await File.ReadAllBytesAsync(full); type = t; status = 200; }
                }
            }
            catch { }
            await cdp.Send("Fetch.fulfillRequest", new
            {
                requestId, responseCode = status,
                responseHeaders = new[] { new { name = "Content-Type", value = type }, new { name = "Cache-Control", value = "no-store" } },
                body = Convert.ToBase64String(body)
            }, 8000, sid);
        }
    }
}
