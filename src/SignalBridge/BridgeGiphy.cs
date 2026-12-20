using System.Globalization;
using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed class BridgeGiphy(string work, IBridgeSend bridge, Action<JsonNode> record, HttpClient transport = null, string defaultKey = null)
{
    const string Base = "https://api.giphy.com/v1/gifs/";
    const int Limit = 12 * 1024 * 1024;
    static readonly HttpClient Remote = new(new SocketsHttpHandler {
        AllowAutoRedirect = false, UseCookies = false, Proxy = CurrentSystemProxy.Create(),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        AutomaticDecompression = System.Net.DecompressionMethods.All
    });
    readonly string file = Path.Combine(work, ".env");
    static readonly Regex Assignment = new(@"^\s*(?:export\s+)?GIPHY_API_KEY\s*=");
    internal string Key()
    {
        if (File.Exists(file))
            foreach (string line in File.ReadLines(file))
                if (Assignment.Match(line) is { Success: true } m) return line[m.Length..].Trim().Trim('"', '\'').Trim();
        return defaultKey ?? Environment.GetEnvironmentVariable("GIPHY_API_KEY") ?? "";
    }
    static readonly object SaveGate = new();
    void Save(string key)
    {
        lock (SaveGate)
        {
            for (int attempt = 0; ; attempt++)
            {
                try { SaveLocked(key); return; }
                catch (IOException) when (attempt < 10) { Thread.Sleep(30); }
            }
        }
    }
    void SaveLocked(string key)
    {
        using var gate = new FileStream(file + ".gif.lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
        var lines = File.Exists(file) ? File.ReadAllLines(file).Where(line => !Assignment.IsMatch(line)).ToList() : new List<string>();
        lines.Add("GIPHY_API_KEY=" + key);
        var tmp = file + "." + Guid.NewGuid() + ".tmp";
        try { File.WriteAllText(tmp, string.Join("\n", lines) + "\n"); File.Move(tmp, file, true); }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
    static BridgeReply Bad(int status, string error, bool search = false)
    {
        var body = new JsonObject { ["ok"] = false, ["error"] = error };
        if (search) body["results"] = new JsonArray();
        return new(status, body);
    }
    async Task<BridgeReply> Update(Stream input, CancellationToken ct)
    {
        JsonObject body;
        try { body = await BridgeWriteApi.ReadBody(input, 4096, ct) as JsonObject; }
        catch (BridgeHttpException) { return Bad(400, "invalid-body"); }
        if (body?["key"] is not JsonValue value || !value.TryGetValue<string>(out var raw) ||
            !Regex.IsMatch(raw.Trim(), @"\A(?:[A-Za-z0-9]{16,64})?\z")) return Bad(400, "密钥格式不对：应为 16–64 位字母和数字，请从 GIPHY 后台完整复制。");
        string key = raw.Trim();
        if (key != "")
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(8000);
            try
            {
                using var check = await (transport ?? Remote).GetAsync(Base + "trending?limit=1&api_key=" + key, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                if (check.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                    return Bad(400, "GIPHY 不认这个密钥，请确认复制完整、并且是 API 类型的密钥。");
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException) { ct.ThrowIfCancellationRequested(); }
        }
        ct.ThrowIfCancellationRequested();
        try { Save(key); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return Bad(500, "保存失败，请检查文件权限或稍后重试"); }
        return new(200, new JsonObject { ["ok"] = true, ["saved"] = key != "" });
    }
    sealed class TooLarge : Exception { }
    async Task<byte[]> Fetch(string url, int max, int seconds, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(seconds));
        using var response = await (transport ?? Remote).GetAsync(url, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength > max) throw new TooLarge();
        await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
        using var result = new MemoryStream();
        var buffer = new byte[65536];
        int n;
        while ((n = await stream.ReadAsync(buffer, timeout.Token)) != 0)
        {
            if (result.Length + n > max) throw new TooLarge();
            result.Write(buffer, 0, n);
        }
        return result.ToArray();
    }
    static double Num(string s, double fallback = 0) => double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && double.IsFinite(n) ? n : fallback;
    static JsonObject Rendition(JsonNode image)
    {
        if (image?["url"]?.ToString() is not { Length: > 0 } url || !Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo != "" || !uri.IdnHost.EndsWith(".giphy.com", StringComparison.OrdinalIgnoreCase)) return null;
        return new() { ["url"] = url, ["w"] = Num(image["width"]?.ToString()), ["h"] = Num(image["height"]?.ToString()) };
    }
    static string Cut(string s, int n) => s[..Math.Min(s.Length, n)];
    async Task<BridgeReply> Search(Uri uri, string key, CancellationToken ct)
    {
        if (key == "") return Bad(200, "no-key", true);
        string Q(string name) => BridgeReadApi.Query(uri, name);
        string query = Q("q")?.Trim() ?? "";
        double limit = Num(Q("limit"));
        limit = Math.Clamp(limit == 0 ? 30 : limit, 1, 50);
        int offset = (int)Math.Clamp(Math.Floor(Num(Q("offset"))), 0, 4999);
        string rating = Environment.GetEnvironmentVariable("GIPHY_RATING") ?? "pg-13";
        string args = $"api_key={Uri.EscapeDataString(key)}&limit={JsCompat.NumberToString(limit)}&offset={offset}&rating={Uri.EscapeDataString(rating)}";
        var url = Base + (query == "" ? "trending?" + args : "search?" + args + "&q=" + Uri.EscapeDataString(query));
        try
        {
            var data = JsonNode.Parse(await Fetch(url, 8 << 20, 8, ct));
            var raw = data["data"] as JsonArray ?? new();
            var results = new JsonArray();
            foreach (var g in raw.OfType<JsonObject>())
            {
                if (g["images"] is not JsonObject images || g["id"]?.ToString() is not { Length: > 0 } id) continue;
                var preview = images["fixed_width"] ?? images["fixed_height"] ?? images["downsized"] ?? images["preview_gif"];
                if (Rendition(preview) is not { } p) continue;
                var full = images["downsized_medium"] ?? images["downsized"] ?? images["fixed_height"] ?? preview;
                results.Add(new JsonObject { ["id"] = id, ["title"] = Cut(g["title"]?.ToString() ?? "", 140), ["preview"] = p, ["full"] = Rendition(full) });
            }
            var page = data["pagination"];
            double count = Num(page?["count"]?.ToString()), total = Num(page?["total_count"]?.ToString(), double.NaN);
            if (count == 0) count = raw.Count;
            bool more = raw.Count > 0 && (double.IsFinite(total) ? offset + count < Math.Min(total, 5000) : raw.Count >= limit);
            return new(200, new JsonObject { ["ok"] = true, ["results"] = results, ["count"] = count, ["more"] = more, ["poweredBy"] = "GIPHY" });
        }
        catch { ct.ThrowIfCancellationRequested(); return Bad(502, "giphy-unreachable", true); }
    }
    internal async Task<BridgeReply> Handle(Uri uri, string method, Stream input, CancellationToken ct, bool lanAuth = false)
    {
        if (method == "POST" && uri.AbsolutePath == "/api/gif/key") return lanAuth ? Bad(403, "local-only") : await Update(input, ct);
        if (method == "GET" && uri.AbsolutePath == "/api/gif/search") return await Search(uri, Key(), ct);
        if (method != "POST") return null;
        var match = Regex.Match(uri.AbsolutePath, @"^/api/conversations/([^/]+)/send-gif$");
        if (!match.Success) return null;
        var key = Key();
        if (key == "") return Bad(503, "no-key");
        JsonObject body;
        try { body = await BridgeWriteApi.ReadBody(input, 65536, ct) as JsonObject; }
        catch (BridgeHttpException) { return Bad(400, "invalid-body"); }
        if (body == null) return Bad(400, "invalid-body");
        string id = body["id"]?.ToString() ?? "", text = body["text"]?.ToString() ?? "";
        if (BridgeSendApi.ChineseProblem(text) is string error) return new(400, new JsonObject { ["ok"] = false, ["code"] = "blocked-chinese", ["error"] = error });
        if (!Regex.IsMatch(id, @"\A[A-Za-z0-9_-]{1,64}\z")) return Bad(400, "bad-id");
        var opts = new JsonObject();
        if (body["quoteMessageId"] != null)
        {
            if (!JsCompat.IsString(body["quoteMessageId"], out var quote) || !Regex.IsMatch(quote, @"\A[A-Za-z0-9_-]{0,128}\z")) return Bad(400, "bad-quote-id");
            if (quote != "") opts["quoteMessageId"] = quote;
        }
        int? context = bridge.OnlineContext;
        JsonObject pick = null;
        string slug;
        try
        {
            var meta = JsonNode.Parse(await Fetch(Base + id + "?api_key=" + Uri.EscapeDataString(key), 2 << 20, 8, ct))["data"];
            slug = Cut(Regex.Replace((meta?["title"]?.ToString() ?? "").ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-'), 40);
            foreach (string name in new[] { "original", "downsized_medium", "downsized", "fixed_height", "fixed_width" })
            {
                var image = meta?["images"]?[name];
                if (Num(image?["size"]?.ToString()) <= Limit && Rendition(image) is { } r && new Uri((string)r["url"]).AbsolutePath.EndsWith(".gif", StringComparison.OrdinalIgnoreCase))
                {
                    pick = r; break;
                }
            }
        }
        catch { ct.ThrowIfCancellationRequested(); return Bad(502, "giphy-unreachable"); }
        if (pick == null) return Bad(502, "no-rendition");
        byte[] bytes;
        try { bytes = await Fetch((string)pick["url"], Limit, 15, ct); }
        catch (TooLarge) { return Bad(413, "gif-too-large"); }
        catch { ct.ThrowIfCancellationRequested(); return Bad(502, "gif-fetch-failed"); }
        if (!bytes.AsSpan().StartsWith("GIF87a"u8) && !bytes.AsSpan().StartsWith("GIF89a"u8)) return Bad(502, "gif-fetch-failed");
        var file = new JsonObject { ["fileName"] = (slug == "" ? "giphy" : slug) + ".gif", ["contentType"] = "image/gif", ["base64"] = Convert.ToBase64String(bytes) };
        if ((double)pick["w"] > 0) file["width"] = pick["w"].DeepClone();
        if ((double)pick["h"] > 0) file["height"] = pick["h"].DeepClone();
        ct.ThrowIfCancellationRequested();
        if (context == null || context != bridge.OnlineContext) return Bad(409, "context-lost");
        var result = await bridge.SendMedia(Uri.UnescapeDataString(match.Groups[1].Value), text, new JsonArray(file), BridgeSendApi.Ranges(body["bodyRanges"], text.Length), opts, ct);
        record(result);
        return new(JsCompat.Truthy(result?["ok"]) ? 200 : 400, result);
    }
}
