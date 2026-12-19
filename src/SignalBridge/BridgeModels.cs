using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal static class BridgeModels
{
    const int Limit = 2 * 1024 * 1024;
    static readonly HttpClient Client = new(new SocketsHttpHandler {
        AllowAutoRedirect = false, UseCookies = false, Proxy = CurrentSystemProxy.Create(),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        AutomaticDecompression = System.Net.DecompressionMethods.All
    })
        { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = Limit };

    public static async Task<BridgeReply> Handle(Uri uri, string method, CancellationToken ct, HttpClient client = null)
    {
        if (method != "GET") return new(405, new JsonObject { ["error"] = "method-not-allowed" });
        if (BridgeReadApi.Query(uri, "provider") != "venice" ||
            uri.Query[1..].Split('&', StringSplitOptions.RemoveEmptyEntries).Any(p => WebUtility.UrlDecode(p.Split('=', 2)[0]) != "provider"))
            return new(400, new JsonObject { ["error"] = "模型列表服务商无效" });
        try
        {
            using var res = await (client ?? Client).GetAsync("https://api.venice.ai/api/v1/models", ct);
            res.EnsureSuccessStatusCode();
            var bytes = await res.Content.ReadAsByteArrayAsync(ct);
            if (bytes.Length > Limit) throw new InvalidDataException();
            var root = JsonNode.Parse(Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF'));
            if (root?["data"] is not JsonArray { Count: <= 2000 } rows) throw new InvalidDataException();
            var names = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var row in rows.OfType<JsonObject>())
            {
                var spec = row["model_spec"] as JsonObject;
                if (Truthy(row["type"]) && row["type"].ToString() != "text" ||
                    JsonNode.DeepEquals(row["offline"], true) || JsonNode.DeepEquals(spec?["offline"], true)) continue;
                if (!IsString(row["id"], out var id) || id.Length is 0 or > 200 || id.Contains("://") ||
                    id.Any(c => c < 32 || c == 127 || IsJsWhite(c))) continue;
                names[id] = IsString(spec?["name"], out var name) ? name[..Math.Min(name.Length, 120)] : id;
            }
            if (names.Count == 0) throw new InvalidDataException();
            var models = new JsonArray();
            foreach (var (id, name) in names.OrderBy(x => x.Key, StringComparer.Create(System.Globalization.CultureInfo.GetCultureInfo("en-US"), false)))
                models.Add(new JsonObject { ["id"] = id, ["name"] = name });
            return new(200, new JsonObject { ["models"] = models });
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch { return new(503, new JsonObject { ["error"] = "Venice 模型列表暂不可用，可手填模型 ID" }); }
    }
}
