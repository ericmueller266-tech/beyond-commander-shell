using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal static class BridgeThumbnail
{
    static readonly HttpClient client = new(new SocketsHttpHandler {
        AllowAutoRedirect = false, UseCookies = false, Proxy = CurrentSystemProxy.Create(),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        AutomaticDecompression = System.Net.DecompressionMethods.All
    })
        { Timeout=TimeSpan.FromSeconds(2), MaxResponseContentBufferSize=1024*1024 };

    internal static string VideoId(string text)
    {
        foreach (Match link in Regex.Matches(text, """https?://[^\s<>"')]+""", RegexOptions.IgnoreCase))
        {
            if (!Uri.TryCreate(link.Value.TrimEnd('.',',',')',';','!','?'),UriKind.Absolute,out var url)) continue;
            var host=url.IdnHost;
            if (host.StartsWith("www.",StringComparison.Ordinal)) host=host[4..];
            var path=url.AbsolutePath.Split('/');
            string id=null;
            if (host=="youtu.be") id=path[1];
            else if (host is "youtube.com" or "youtube-nocookie.com" || host.EndsWith(".youtube.com",StringComparison.Ordinal) ||
                     host.EndsWith(".youtube-nocookie.com",StringComparison.Ordinal))
            {
                if (url.AbsolutePath=="/watch") id=BridgeReadApi.Query(url,"v");
                else if (path is ["","shorts" or "embed" or "v" or "live",var video,..]) id=video;
            }
            if (id!=null && Regex.IsMatch(id,@"\A[a-zA-Z0-9_-]{11}\z")) return id;
        }
        return null;
    }

    internal static async Task<JsonNode> Find(string text,IBridgeSend bridge,CancellationToken ct)
    {
        if (VideoId(text) is not string id) return null;
        try
        {
            var warm=await bridge.WarmLinkPreview(text);
            if (!JsCompat.Truthy(warm?["grabbed"])) return null;
            using var response=await client.GetAsync($"https://i.ytimg.com/vi/{id}/hqdefault.jpg",ct);
            if (!response.IsSuccessStatusCode) return null;
            var bytes=await response.Content.ReadAsByteArrayAsync(ct);
            return bytes.Length==0 ? null : new JsonObject { ["videoId"]=id, ["base64"]=Convert.ToBase64String(bytes),
                ["contentType"]="image/jpeg", ["width"]=480, ["height"]=360 };
        }
        catch (Exception) when (!ct.IsCancellationRequested) { return null; }
    }
}
