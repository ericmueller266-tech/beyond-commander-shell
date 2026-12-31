using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeAdultGifs
{
    async Task<(byte[] Bytes, string Type)> FetchApprovedMediaAsync(string url, CancellationToken ct)
    {
        string current = url;
        for (int i = 0; i < 4; i++)
        {
            if (!UsableUrl(current)) throw new AdultException("adult-media-bad-host");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(60000);
            using var req = new HttpRequestMessage(HttpMethod.Get, current);
            req.Headers.UserAgent.ParseAdd(UserAgent);
            req.Headers.Referrer = new Uri(RefererFor(current));
            using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            int code = (int)res.StatusCode;
            if (code is 301 or 302 or 303 or 307 or 308)
            {
                var loc = res.Headers.Location;
                if (loc == null || !Uri.TryCreate(new Uri(current), loc, out var next)) throw new AdultException("adult-media-bad-redirect");
                current = next.AbsoluteUri;
                continue;
            }
            if (!res.IsSuccessStatusCode) throw new AdultException($"adult-media-http-{code}");
            string type = TypeOfMedia(res.Content.Headers.ContentType?.MediaType, current);
            if (type == null) throw new AdultException("adult-media-bad-type");
            if (res.Content.Headers.ContentLength > maxBytes) throw new AdultException("adult-media-too-large");
            await using var stream = await res.Content.ReadAsStreamAsync(timeout.Token);
            using var ms = new MemoryStream();
            byte[] buf = new byte[65536];
            int n;
            while ((n = await stream.ReadAsync(buf, timeout.Token)) > 0)
            {
                if (ms.Length + n > maxBytes) throw new AdultException("adult-media-too-large");
                ms.Write(buf, 0, n);
            }
            byte[] bytes = ms.ToArray();
            if (!MediaMagicMatches(bytes, type)) throw new AdultException("adult-media-invalid-data");
            return (bytes, type);
        }
        throw new AdultException("adult-media-redirect-loop");
    }

    internal async Task<JsonObject> MediaAsync(string id, CancellationToken ct)
    {
        if (!ValidGifId(id)) throw new AdultException("bad-id");
        string src = id.StartsWith("gp-", StringComparison.Ordinal) ? "gp" : id.StartsWith("ph-", StringComparison.Ordinal) ? "ph" : null;
        if (src == null)
        {
            var r = await RedgifsMediaAsync(id, ct);
            lock (cacheSync)
            {
                if (!items.ContainsKey(id))
                {
                    var rec = LoadRecentLocked().FirstOrDefault(x => x["id"]?.ToString() == id);
                    if (rec != null) Keep(rec);
                }
            }
            return r;
        }
        JsonObject it;
        lock (cacheSync)
        {
            if (!items.TryGetValue(id, out it))
                it = LoadRecentLocked().FirstOrDefault(x => x["id"]?.ToString() == id);
            it = it?.DeepClone().AsObject();
        }
        if (it == null) it = src == "gp" ? await GiphyResolveAsync(id, ct) : await PornhubResolveAsync(id, ct);
        if (it == null) throw new AdultException("adult-media-unavailable");
        Keep(it);
        string fullUrl = it["full"]?["url"]?.ToString();
        var (bytes, type) = await FetchApprovedMediaAsync(fullUrl, ct);
        var file = new JsonObject
        {
            ["fileName"] = OutputName(string.IsNullOrEmpty(it["title"]?.ToString()) ? src : it["title"].ToString(), type),
            ["contentType"] = type,
            ["base64"] = Convert.ToBase64String(bytes)
        };
        double w = Num(it["full"]?["w"]), h = Num(it["full"]?["h"]);
        if (w > 0) file["width"] = w;
        if (h > 0) file["height"] = h;
        return file;
    }

    static JsonObject FixPhPreview(JsonObject x)
    {
        if (x["src"]?.ToString() != "ph") return x;
        string fullUrl = x["full"]?["url"]?.ToString() ?? "";
        var m = Regex.Match(fullUrl, @"/(\d{3,12})[a-z]?\.(?:mp4|webm)(?:[?#]|$)");
        if (!m.Success) return x;
        string n = m.Groups[1].Value;
        if ((x["preview"]?["url"]?.ToString() ?? "").Contains(n, StringComparison.Ordinal)) return x;
        var copy = x.DeepClone().AsObject();
        copy["preview"] = x["full"].DeepClone();
        copy["previewKind"] = "video";
        return copy;
    }

    List<JsonObject> LoadRecentLocked(bool editing = false)
    {
        if (recentFile == null) return recentList ??= new();
        try
        {
            var bytes = File.ReadAllBytes(recentFile).AsSpan();
            if (bytes.StartsWith(Encoding.UTF8.Preamble)) bytes = bytes[Encoding.UTF8.Preamble.Length..];
            if (JsonNode.Parse(bytes) is not JsonArray arr) throw new InvalidDataException();
            var rows = new List<JsonObject>();
            foreach (var node in arr)
            {
                if (node is not JsonObject item || !ValidGifId(item["id"]?.ToString()) || !UsableUrl(item["full"]?["url"]?.ToString()))
                {
                    if (editing) throw new InvalidDataException();
                    continue;
                }
                rows.Add(FixPhPreview(item.DeepClone().AsObject()));
                if (rows.Count >= 120) break;
            }
            return rows;
        }
        catch (FileNotFoundException) { return new(); }
        catch (Exception e) when (!editing)
        {
            System.Diagnostics.Trace.TraceWarning("GIF recent read: {0}", e.GetType().Name);
            return new();
        }
    }

    // 不同账号的网页桥是独立进程。取得文件锁后重读，不能把其他窗口刚删除的记录写回去。
    bool UpdateRecentLocked(string id, JsonObject add)
    {
        try
        {
            using var gate = recentFile == null ? null : new FileStream(recentFile + ".lock",
                FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
            var old = LoadRecentLocked(editing: true);
            var next = old.Where(x => x["id"]?.ToString() != id).ToList();
            if (add != null)
            {
                next.Insert(0, add);
                if (next.Count > 120) next.RemoveRange(120, next.Count - 120);
            }
            else if (next.Count == old.Count) return true;
            if (recentFile == null) recentList = next;
            else DurableFile.WriteText(recentFile, JsonSerializer.Serialize(next));
            return true;
        }
        catch (Exception e)
        {
            // 发送已经确认时，写历史失败不能改变发送结果。
            System.Diagnostics.Trace.TraceWarning("GIF recent save: {0}", e.GetType().Name);
            return false;
        }
    }

    internal bool Remember(string id)
    {
        lock (cacheSync)
        {
            if (!items.TryGetValue(id, out var it)) return false;
            var entry = it.DeepClone().AsObject();
            entry["usedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            return UpdateRecentLocked(id, entry);
        }
    }

    internal JsonObject Recent()
    {
        var results = new JsonArray();
        lock (cacheSync)
        {
            foreach (var x in LoadRecentLocked())
            {
                if (BlockedAdultText(x["title"]?.ToString())) continue;
                var copy = x.DeepClone().AsObject();
                Keep(copy);
                results.Add(copy);
            }
        }
        return new JsonObject { ["ok"] = true, ["results"] = results, ["more"] = false, ["poweredBy"] = "常用" };
    }

    internal bool Forget(string id)
    {
        // 空选择没有可删除的记录，首次使用时工作目录也可能尚未建立。
        if (string.IsNullOrEmpty(id)) return true;
        lock (cacheSync) return UpdateRecentLocked(id, null);
    }
}
