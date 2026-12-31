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
    static readonly TimeSpan ScrapeTimeout = TimeSpan.FromMilliseconds(200);
    static async Task<string> RemoteText(HttpContent content, CancellationToken ct)
    {
        const int limit = 4 * 1024 * 1024;
        if (content.Headers.ContentLength > limit) throw new AdultException("response-too-large");
        await using var input = await content.ReadAsStreamAsync(ct);
        using var data = new MemoryStream();
        byte[] buffer = new byte[32768];
        int n;
        while ((n = await input.ReadAsync(buffer, ct)) > 0)
        {
            if (data.Length + n > limit) throw new AdultException("response-too-large");
            data.Write(buffer, 0, n);
        }
        data.Position = 0;
        using var reader = new StreamReader(data, Encoding.UTF8, true);
        return await reader.ReadToEndAsync(ct);
    }

    async Task<string> GetTokenAsync(bool refresh, CancellationToken ct)
    {
        await tokenLock.WaitAsync(ct);
        try
        {
            if (!refresh && !string.IsNullOrEmpty(bearerToken) && Environment.TickCount64 < bearerUntil) return bearerToken;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(10000);
            using var req = new HttpRequestMessage(HttpMethod.Get, ApiBase + "/auth/temporary");
            req.Headers.UserAgent.ParseAdd(UserAgent);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            req.Headers.Referrer = new Uri("https://www.redgifs.com/");
            using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (!res.IsSuccessStatusCode) throw new AdultException($"redgifs-auth-{(int)res.StatusCode}");
            var data = JsonNode.Parse(await RemoteText(res.Content, timeout.Token)) as JsonObject;
            string tok = data?["token"]?.ToString() ?? "";
            if (tok.Length < 10) throw new AdultException("redgifs-auth-invalid");
            bearerToken = tok;
            bearerUntil = Environment.TickCount64 + 25L * 60 * 1000;
            return bearerToken;
        }
        finally { tokenLock.Release(); }
    }

    async Task<JsonNode> RedgifsJsonAsync(string endpoint, bool retry, CancellationToken ct)
    {
        string bearer = await GetTokenAsync(false, ct);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(12000);
        using var req = new HttpRequestMessage(HttpMethod.Get, ApiBase + endpoint);
        req.Headers.UserAgent.ParseAdd(UserAgent);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        req.Headers.Referrer = new Uri("https://www.redgifs.com/");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        using var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        if ((res.StatusCode == HttpStatusCode.Unauthorized || res.StatusCode == HttpStatusCode.Forbidden) && retry)
        {
            await tokenLock.WaitAsync(ct);
            try
            {
                if (bearerToken == bearer) { bearerToken = ""; bearerUntil = 0; }
            }
            finally { tokenLock.Release(); }
            return await RedgifsJsonAsync(endpoint, false, ct);
        }
        if (!res.IsSuccessStatusCode) throw new AdultException($"redgifs-{(int)res.StatusCode}");
        return JsonNode.Parse(await RemoteText(res.Content, timeout.Token));
    }

    static List<string> SuggestionQueries(string value)
    {
        string query = (value ?? "").ToLowerInvariant().Trim();
        if (query.Length > 120) query = query[..120];
        if (query.Length == 0) return [];
        var words = Regex.Matches(query, @"[a-z0-9]+(?:['-][a-z0-9]+)*").Select(m => m.Value).Where(w => !StopWords.Contains(w)).ToList();
        var phrases = new List<string> { query };
        if (words.Count >= 3) phrases.Add(string.Join(' ', words.Skip(words.Count - 2)));
        if (words.Count >= 2) phrases.Add(words[0]);
        return phrases.Distinct(StringComparer.Ordinal).Where(x => x.Length >= 2).Take(3).ToList();
    }

    static JsonArray CleanSuggestions(JsonNode data)
    {
        var arr = data as JsonArray ?? data?["suggestions"] as JsonArray ?? data?["tags"] as JsonArray ?? new JsonArray();
        var unique = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var outArr = new JsonArray();
        foreach (var entry in arr)
        {
            string name = (entry is JsonValue ? entry.ToString() : entry?["text"]?.ToString() ?? entry?["name"]?.ToString() ?? "").Trim();
            if (name.Length > 60) name = name[..60];
            if (name.Length == 0 || !Regex.IsMatch(name, @"\A[a-z0-9][a-z0-9 '\-/&.]{1,59}\z", RegexOptions.IgnoreCase) || BlockedAdultText(name) || !unique.Add(name)) continue;
            double gifsNum = Num(entry is JsonObject o ? o["gifs"] : null, double.NaN);
            JsonNode count = double.IsFinite(gifsNum) ? Math.Max(0, (long)Math.Floor(gifsNum)) : null;
            outArr.Add(new JsonObject { ["name"] = name, ["count"] = count });
            if (outArr.Count >= 8) break;
        }
        return outArr;
    }

    internal async Task<JsonObject> SuggestAsync(string rawQuery, CancellationToken ct)
    {
        var (source, translated, warning) = await ResolveSearchTermsAsync(rawQuery, ct);
        if (warning != null || string.IsNullOrEmpty(translated))
            return new JsonObject { ["source"] = source, ["translated"] = translated, ["queryWarning"] = warning, ["suggestions"] = new JsonArray() };
        string key = translated.ToLowerInvariant();
        Task<JsonArray> task;
        long now = Environment.TickCount64;
        lock (cacheSync)
        {
            if (tagSuggestionCache.TryGetValue(key, out var existing) && now < existing.ExpiresAt)
            {
                task = existing.Task;
            }
            else
            {
                task = FetchSuggestionsAsync(key);
                tagSuggestionCache[key] = (task, now + 10L * 60 * 1000);
                if (tagSuggestionCache.Count > 80)
                    tagSuggestionCache.Remove(tagSuggestionCache.MinBy(pair => pair.Value.ExpiresAt).Key);
            }
        }
        var suggestions = (await task.WaitAsync(ct)).DeepClone().AsArray();
        if (suggestions.Count == 0) lock (cacheSync)
            if (tagSuggestionCache.TryGetValue(key, out var entry) && entry.Task == task) tagSuggestionCache.Remove(key);
        return new JsonObject { ["source"] = source, ["translated"] = translated, ["queryWarning"] = null, ["suggestions"] = suggestions };
    }

    async Task<JsonArray> FetchSuggestionsAsync(string key)
    {
        foreach (string phrase in SuggestionQueries(key))
        {
            try
            {
                var data = await RedgifsJsonAsync("/search/suggest?query=" + Uri.EscapeDataString(phrase), true, CancellationToken.None);
                var cleaned = CleanSuggestions(data);
                if (cleaned.Count > 0) return cleaned;
            }
            catch { }
        }
        return new JsonArray();
    }

    static JsonObject Empty(string poweredBy, string source, string translated, string order, string queryWarning = null)
    {
        var obj = new JsonObject
        {
            ["ok"] = true,
            ["results"] = new JsonArray(),
            ["count"] = 0,
            ["page"] = 1,
            ["pages"] = 0,
            ["total"] = 0,
            ["more"] = false,
            ["poweredBy"] = poweredBy,
            ["sourceQuery"] = source,
            ["translatedQuery"] = translated,
            ["order"] = order
        };
        if (queryWarning != null) obj["queryWarning"] = queryWarning;
        return obj;
    }

    async Task<JsonObject> SearchRedgifsAsync(string rawQuery, int limit, int offset, string order, CancellationToken ct)
    {
        int page = offset / limit + 1;
        var (source, translated, queryWarning) = await ResolveSearchTermsAsync(rawQuery, ct);
        if (BlockedAdultText(source) || BlockedAdultText(translated))
        {
            var blocked = Empty("RedGIFs", source, "", order, "blocked-term");
            blocked["page"] = page;
            return blocked;
        }
        if (queryWarning != null)
        {
            var warned = Empty("RedGIFs", source, "", order, queryWarning);
            warned["page"] = page;
            return warned;
        }
        string qs = $"type=g&count={limit}&page={page}&order={Uri.EscapeDataString(order)}";
        if (!string.IsNullOrEmpty(translated)) qs += "&tags=" + Uri.EscapeDataString(translated);
        var data = await RedgifsJsonAsync("/gifs/search?" + qs, true, ct);
        var list = data?["gifs"] as JsonArray ?? new JsonArray();
        var results = new JsonArray();
        foreach (var it in list.OfType<JsonObject>())
        {
            string text = ItemText(it);
            if (BlockedAdultText(text) || !MatchesQuery(text, translated)) continue;
            var p = RedgifsPreview(it);
            if (p != null) results.Add(p);
        }
        double pagesRaw = Num(data?["pages"], double.NaN);
        double totalRaw = Num(data?["total"], double.NaN);
        int? pages = double.IsFinite(pagesRaw) && pagesRaw > 0 ? (int)Math.Floor(pagesRaw) : null;
        int? total = double.IsFinite(totalRaw) && totalRaw > 0 ? (int)Math.Floor(totalRaw) : null;
        bool more = list.Count > 0 && page < 50 && (pages.HasValue ? page < pages.Value : total.HasValue ? page * limit < total.Value : true);
        return new JsonObject
        {
            ["ok"] = true,
            ["results"] = results,
            ["count"] = list.Count,
            ["page"] = page,
            ["pages"] = pages,
            ["total"] = total,
            ["more"] = more,
            ["sourceQuery"] = source,
            ["translatedQuery"] = translated,
            ["order"] = order,
            ["poweredBy"] = "RedGIFs"
        };
    }

    async Task<JsonNode> GetJsonAsync(string url, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(12000);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.UserAgent.ParseAdd(UserAgent);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var res = await Follow(req, timeout.Token);
        if (!res.IsSuccessStatusCode) throw new AdultException("adult-src-http-" + (int)res.StatusCode);
        return JsonNode.Parse(await RemoteText(res.Content, timeout.Token));
    }

    async Task<JsonObject> GiphySearchAsync(string q, int limit, int offset, string source, string order, CancellationToken ct)
    {
        string key = giphyKey() ?? "";
        if (key.Length == 0) return Empty("GIPHY", source, q, order, "giphy-key-missing");
        const string gBase = "https://api.giphy.com/v1/gifs/";
        string url = string.IsNullOrEmpty(q)
            ? $"{gBase}trending?api_key={Uri.EscapeDataString(key)}&limit={limit}&offset={offset}&rating=r"
            : $"{gBase}search?api_key={Uri.EscapeDataString(key)}&q={Uri.EscapeDataString(q)}&limit={limit}&offset={offset}&rating=r&lang=en";
        var data = await GetJsonAsync(url, ct);
        var list = data?["data"] as JsonArray ?? new JsonArray();
        var results = new JsonArray();
        foreach (var g in list.OfType<JsonObject>())
        {
            var im = g["images"] as JsonObject;
            var fw = im?["fixed_width"] as JsonObject;
            var o = im?["original"] as JsonObject;
            string previewUrl = fw?["webp"]?.ToString() ?? fw?["url"]?.ToString() ?? o?["url"]?.ToString();
            string fullUrl = o?["mp4"]?.ToString() ?? o?["url"]?.ToString();
            var packed = Pack("gp", "gp-" + (g["id"]?.ToString() ?? ""), g["title"]?.ToString(), previewUrl, fullUrl, Num(o?["width"]), Num(o?["height"]));
            if (packed != null && (string.IsNullOrEmpty(q) || MatchesQuery(packed["title"]?.ToString(), q)))
                results.Add(packed);
        }
        int total = (int)Num(data?["pagination"]?["total_count"]);
        int cap = total > 0 ? Math.Min(total, 4999) : 4999;
        return new JsonObject
        {
            ["ok"] = true,
            ["results"] = results,
            ["count"] = list.Count,
            ["page"] = offset / limit + 1,
            ["pages"] = null,
            ["total"] = total,
            ["more"] = list.Count > 0 && offset + list.Count < cap,
            ["poweredBy"] = "GIPHY",
            ["sourceQuery"] = source,
            ["translatedQuery"] = q,
            ["order"] = order
        };
    }

    async Task<JsonObject> GiphyResolveAsync(string id, CancellationToken ct)
    {
        string key = giphyKey() ?? "";
        if (key.Length == 0) throw new AdultException("giphy-key-missing");
        var data = await GetJsonAsync($"https://api.giphy.com/v1/gifs/{Uri.EscapeDataString(id[3..])}?api_key={Uri.EscapeDataString(key)}", ct);
        var g = data?["data"] as JsonObject;
        var o = g?["images"]?["original"] as JsonObject;
        string previewUrl = g?["images"]?["fixed_width"]?["webp"]?.ToString() ?? o?["url"]?.ToString();
        string fullUrl = o?["mp4"]?.ToString() ?? o?["url"]?.ToString();
        return Pack("gp", id, g?["title"]?.ToString(), previewUrl, fullUrl, Num(o?["width"]), Num(o?["height"]));
    }

    static string DecodeHtml(string s) => (s ?? "")
        .Replace("&amp;", "&", StringComparison.Ordinal)
        .Replace("&quot;", "\"", StringComparison.Ordinal)
        .Replace("&#039;", "'", StringComparison.Ordinal)
        .Replace("&#39;", "'", StringComparison.Ordinal)
        .Replace("&lt;", "<", StringComparison.Ordinal)
        .Replace("&gt;", ">", StringComparison.Ordinal);

    static List<(int Start, int End)> UlRanges(string html, string cls)
    {
        var outList = new List<(int, int)>();
        var open = new Regex(@"<ul\b[^>]*\sclass=""[^""]*\b" + Regex.Escape(cls) + @"\b[^""]*""[^>]*>", RegexOptions.None, ScrapeTimeout);
        var tag = new Regex(@"<(/?)ul\b[^>]*>", RegexOptions.IgnoreCase, ScrapeTimeout);
        foreach (Match m in open.Matches(html))
        {
            int pos = m.Index + m.Length;
            int depth = 1;
            int end = html.Length;
            while (depth > 0)
            {
                var t = tag.Match(html, pos);
                if (!t.Success) break;
                depth += t.Groups[1].Length > 0 ? -1 : 1;
                pos = t.Index + t.Length;
                if (depth == 0) end = t.Index;
            }
            outList.Add((m.Index, end));
        }
        return outList;
    }

    static bool Inside(List<(int Start, int End)> ranges, int at) => ranges.Any(r => at > r.Start && at < r.End);

    internal sealed record PornhubItem(string Id, string Mp4, string Webm, string Poster, string Title);

    internal static List<PornhubItem> ParsePornhub(string html)
    {
        try { return ParsePornhubCore(html); }
        catch (RegexMatchTimeoutException) { throw new AdultException("pornhub-unreadable"); }
    }

    static List<PornhubItem> ParsePornhubCore(string html)
    {
        var list = new List<PornhubItem>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var menus = UlRanges(html, "dropdownPhotosList");
        menus.AddRange(UlRanges(html, "gifsMenuItems"));
        var results = UlRanges(html, "gifsSearch");
        foreach (Match m in Regex.Matches(html, @"data-mp4=""([^""]+)""", RegexOptions.None, ScrapeTimeout))
        {
            if (Inside(menus, m.Index) || (results.Count > 0 && !Inside(results, m.Index))) continue;
            string mp4 = DecodeHtml(m.Groups[1].Value);
            int liStart = html.LastIndexOf("<li", m.Index, StringComparison.Ordinal);
            int next = html.IndexOf("<li", m.Index, StringComparison.Ordinal);
            int start = liStart >= 0 && m.Index - liStart < 4000 ? liStart : Math.Max(0, m.Index - 1200);
            int end = next > m.Index && next - m.Index < 4000 ? next : Math.Min(html.Length, m.Index + 1200);
            string block = html[start..end];
            var idm = Regex.Match(mp4, @"/(\d{3,12})[a-z]?\.(?:mp4|webm)(?:[?#]|$)", RegexOptions.None, ScrapeTimeout);
            if (!idm.Success) idm = Regex.Match(block, @"/gif/(\d{3,12})", RegexOptions.None, ScrapeTimeout);
            if (!idm.Success || !seen.Add(idm.Groups[1].Value)) continue;
            string id = idm.Groups[1].Value;
            var webmMatch = Regex.Match(block, @"data-webm=""([^""]+)""", RegexOptions.None, ScrapeTimeout);
            string poster = "";
            foreach (Match pm in Regex.Matches(block, @"(?:data-poster|poster|data-src|data-thumb_url|src)=""(https://[^""]+\.(?:jpe?g|gif|webp))""", RegexOptions.None, ScrapeTimeout))
            {
                string u = DecodeHtml(pm.Groups[1].Value);
                if (u.Contains(id, StringComparison.Ordinal)) { poster = u; break; }
            }
            var titleMatch = Regex.Match(block, @"(?:alt|title|data-gif-title)=""([^""]{1,200})""", RegexOptions.None, ScrapeTimeout);
            list.Add(new PornhubItem(id, mp4, webmMatch.Success ? DecodeHtml(webmMatch.Groups[1].Value) : "", poster, titleMatch.Success ? DecodeHtml(titleMatch.Groups[1].Value) : ""));
        }
        return list;
    }

    async Task<(int Status, string Html)> GetPornhubHtmlAsync(string url, bool allow404, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(15000);
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.UserAgent.ParseAdd(UserAgent);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/html"));
        req.Headers.Add("Cookie", "age_verified=1; accessAgeDisclaimerPH=1; platform=pc");
        req.Headers.Referrer = new Uri("https://www.pornhub.com/");
        using var res = await Follow(req, timeout.Token);
        if (allow404 && res.StatusCode == HttpStatusCode.NotFound) return (404, await RemoteText(res.Content, timeout.Token));
        if (!res.IsSuccessStatusCode) throw new AdultException("pornhub-http-" + (int)res.StatusCode);
        return ((int)res.StatusCode, await RemoteText(res.Content, timeout.Token));
    }

    static Match ScrapeMatch(string html, string pattern, RegexOptions options, TimeSpan timeout)
    {
        try { return Regex.Match(html, pattern, options, timeout); }
        catch (RegexMatchTimeoutException) { throw new AdultException("pornhub-unreadable"); }
    }

    async Task<JsonObject> PornhubSearchAsync(string q, int limit, int offset, string source, string order, CancellationToken ct)
    {
        int page = offset / limit + 1;
        string html;
        int? counted = null;
        if (!string.IsNullOrEmpty(q))
        {
            var got = await GetPornhubHtmlAsync($"https://www.pornhub.com/gifs/search?search={Uri.EscapeDataString(q)}&page={page}", true, ct);
            if (got.Status == 404 || got.Html.Contains("No Results Found", StringComparison.OrdinalIgnoreCase))
            {
                var empty = Empty("Pornhub", source, q, order);
                empty["page"] = page;
                return empty;
            }
            html = got.Html;
            var c = ScrapeMatch(html, @"Showing\s+\d+\s*-\s*\d+\s+of\s+([\d,]+)", RegexOptions.IgnoreCase, ScrapeTimeout);
            if (c.Success && int.TryParse(c.Groups[1].Value.Replace(",", "", StringComparison.Ordinal), out int n)) counted = n;
        }
        else
        {
            html = (await GetPornhubHtmlAsync($"https://www.pornhub.com/gifs{(order == "latest" ? "?o=mr&" : "?")}page={page}", false, ct)).Html;
        }
        var list = ParsePornhub(html);
        if (list.Count == 0 && !html.Contains("gif", StringComparison.OrdinalIgnoreCase)) throw new AdultException("pornhub-unreadable");
        if (!string.IsNullOrEmpty(q) && counted == null)
            list = list.Where(item => MatchesQuery(item.Title, q)).ToList();
        var results = new JsonArray();
        foreach (var x in list)
        {
            var it = Pack("ph", "ph-" + x.Id, x.Title, string.IsNullOrEmpty(x.Poster) ? x.Mp4 : x.Poster, string.IsNullOrEmpty(x.Mp4) ? x.Webm : x.Mp4, 0, 0);
            if (it == null) continue;
            if (!string.IsNullOrEmpty(x.Webm) && !string.IsNullOrEmpty(x.Mp4) && UsableUrl(x.Webm))
                it["fullAlternates"] = new JsonArray(x.Webm);
            results.Add(it);
        }
        return new JsonObject
        {
            ["ok"] = true,
            ["results"] = results,
            ["count"] = list.Count,
            ["page"] = page,
            ["pages"] = null,
            ["total"] = null,
            ["more"] = list.Count > 0 && page < 50,
            ["poweredBy"] = "Pornhub",
            ["sourceQuery"] = source,
            ["translatedQuery"] = q,
            ["order"] = order
        };
    }

    async Task<JsonObject> PornhubResolveAsync(string id, CancellationToken ct)
    {
        var (_, html) = await GetPornhubHtmlAsync($"https://www.pornhub.com/gif/{id[3..]}", false, ct);
        var one = ParsePornhub(html).FirstOrDefault(x => "ph-" + x.Id == id);
        var og = ScrapeMatch(html, @"<meta[^>]+property=""og:video(?::url)?""[^>]+content=""([^""]+)""", RegexOptions.None, ScrapeTimeout);
        string ogUrl = og.Success ? DecodeHtml(og.Groups[1].Value) : "";
        string full = !string.IsNullOrEmpty(one?.Mp4) ? one.Mp4 : (ogUrl.Contains(id[3..], StringComparison.Ordinal) ? ogUrl : "");
        return Pack("ph", id, one?.Title, string.IsNullOrEmpty(one?.Poster) ? full : one.Poster, full, 0, 0);
    }

    async Task<JsonObject> RedgifsMediaAsync(string id, CancellationToken ct)
    {
        var data = await RedgifsJsonAsync("/gifs/" + Uri.EscapeDataString(id), true, ct);
        var meta = data?["gif"] as JsonObject ?? data as JsonObject;
        var urls = meta?["urls"] as JsonObject;
        var candidates = new[] { urls?["sd"]?.ToString(), urls?["hd"]?.ToString(), urls?["gif"]?.ToString() }
            .Where(UsableUrl).Distinct(StringComparer.Ordinal).ToList();
        if (candidates.Count == 0) throw new AdultException("no-rendition");
        AdultException lastErr = null;
        foreach (string u in candidates)
        {
            try
            {
                var (bytes, type) = await FetchApprovedMediaAsync(u, ct);
                var file = new JsonObject
                {
                    ["fileName"] = OutputName(meta?["title"]?.ToString(), type),
                    ["contentType"] = type,
                    ["base64"] = Convert.ToBase64String(bytes)
                };
                double w = Num(meta?["width"]), h = Num(meta?["height"]);
                if (w > 0) file["width"] = w;
                if (h > 0) file["height"] = h;
                return file;
            }
            catch (AdultException ex)
            {
                lastErr = ex;
                if (ex.Code is "adult-media-bad-host" or "adult-media-bad-redirect" or "adult-media-redirect-loop" or "adult-media-invalid-data") break;
            }
        }
        throw lastErr ?? new AdultException("adult-media-unavailable");
    }
}
