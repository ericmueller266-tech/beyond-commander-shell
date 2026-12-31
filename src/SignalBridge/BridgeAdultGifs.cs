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
    internal const string AdultGifBuild = "18gif-r60-20261118";
    internal const int AdultMediaLimit = 20 * 1024 * 1024;
    const string ApiBase = "https://api.redgifs.com/v2";
    const string UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    static bool SearchHost(string host) => host is "api.giphy.com" or "www.pornhub.com" or "pornhub.com";

    static readonly HttpClient PublicHttp = MediaAddressPolicy.CreateSearchClient(CurrentSystemProxy.Create());

    internal async Task<HttpResponseMessage> Follow(HttpRequestMessage original, CancellationToken ct)
    {
        var uri = original.RequestUri;
        bool crossed = false;
        for (int hop = 0; hop <= 5; hop++)
        {
            if (uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo.Length != 0 ||
                !SearchHost(uri.IdnHost))
                throw new AdultException("invalid-redirect");
            crossed |= uri.IdnHost != original.RequestUri.IdnHost;
            if (crossed)
                uri = new UriBuilder(uri) { Query = string.Join("&", uri.Query.TrimStart('?').Split('&')
                    .Where(p => !Uri.UnescapeDataString(p.Split('=')[0]).Equals("api_key", StringComparison.OrdinalIgnoreCase))) }.Uri;
            using var req = new HttpRequestMessage(HttpMethod.Get, uri);
            foreach (var header in original.Headers)
                if (!crossed || header.Key is "User-Agent" or "Accept") req.Headers.TryAddWithoutValidation(header.Key, header.Value);
            var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if ((int)res.StatusCode is not (301 or 302 or 303 or 307 or 308)) return res;
            using (res)
            {
                if (res.Headers.Location == null) throw new AdultException("invalid-redirect");
                uri = new Uri(uri, res.Headers.Location);
            }
        }
        throw new AdultException("invalid-redirect");
    }

    static readonly (string Cn, string En)[] TermMap =
    [
        ("撩骚", "tease"), ("调情", "flirty"), ("情色", "erotic"), ("成人", "adult"), ("色情", "porn"),
        ("做爱", "sex"), ("性爱", "sex"), ("爱爱", "sex"), ("口交", "blowjob"), ("舔", "licking"),
        ("接吻", "kissing"), ("舌吻", "french kiss"), ("内衣", "lingerie"), ("丝袜", "stockings"),
        ("黑丝", "black stockings"), ("巨乳", "big tits"), ("大奶", "big tits"), ("奶子", "tits"),
        ("屁股", "ass"), ("翘臀", "ass"), ("逼", "pussy"), ("阴部", "pussy"), ("鸡巴", "dick"),
        ("肉棒", "dick"), ("自慰", "masturbation"), ("潮吹", "squirting"), ("射精", "cum"),
        ("女同", "lesbian"), ("男同", "gay"), ("亚洲", "asian"), ("制服", "uniform"),
        ("肛门性交", "anal"), ("肛交", "anal"), ("肛门", "anal"), ("后庭", "anal"), ("菊花", "anal"),
        ("后入", "doggystyle"), ("狗爬式", "doggystyle"), ("狗趴", "doggystyle"),
        ("阴茎", "dick"), ("阴道", "pussy"), ("乳房", "tits"), ("乳头", "nipples"),
        ("大胸", "big tits"), ("双乳", "tits"), ("深喉", "deepthroat"), ("足交", "footjob"),
        ("脚交", "footjob"), ("手交", "handjob"), ("手淫", "masturbation"),
        ("多人", "group"), ("三人", "threesome"), ("情趣", "sexy"), ("裸露", "nude"),
        ("裸体", "nude"), ("反差", "amateur"), ("诱惑", "seduction"),
        ("学生装", "uniform"), ("学生", "uniform"), ("校服", "uniform"), ("角色扮演", "cosplay"), ("护士", "nurse"), ("女仆", "maid"),
        ("空姐", "stewardess"), ("秘书", "secretary"), ("老师", "teacher"), ("人妻", "milf"), ("熟女", "milf"), ("少妇", "milf"),
        ("素人", "amateur"), ("自拍", "amateur"), ("情侣", "couple"), ("骑乘", "riding"), ("颜射", "facial"), ("内射", "creampie"),
        ("乳交", "titfuck"), ("美腿", "legs"), ("美足", "feet"), ("高跟", "heels"), ("比基尼", "bikini"), ("浴室", "shower"),
        ("户外", "outdoor"), ("按摩", "massage"), ("健身", "fitness"), ("瑜伽", "yoga"), ("主播", "cam"), ("跳舞", "dance")
    ];

    static readonly Regex BlockCn = new(@"(未成年|萝莉|蘿莉|正太|幼女|幼童|幼儿|幼兒|儿童|兒童|小学|小學|初中|高中|童女|童男|血腥|流血|暴力|强奸|強姦|强暴|迷奸|虐待|酷刑|尸体|屍體|杀人|殺人|分尸|自残)", RegexOptions.Compiled);
    static readonly Regex BlockEn = new(@"\b(teens?|preteens?|kids?|child(?:ren)?|minors?|underage|under-age|loli(?:ta)?|shota|jailbait|gore|gory|blood(?:y)?|violen(?:ce|t)|rape[ds]?|raping|abuse[ds]?|torture[ds]?|snuff|murder|corpse|beheading|non-?consent(?:ual)?)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    static readonly Regex HanChar = new(@"[\u3400-\u9fff]", RegexOptions.Compiled);
    static readonly Regex ValidIdRegex = new(@"\A[A-Za-z0-9_-]{1,80}\z", RegexOptions.Compiled);
    static readonly Regex VideoExtRegex = new(@"\.(?:mp4|webm)(?:[?#]|$)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    static readonly Regex ImageExtRegex = new(@"\.(?:jpe?g|png|gif|webp|avif)(?:[?#]|$)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    static readonly Regex WordRegex = new(@"[\p{L}\p{N}]+", RegexOptions.Compiled);
    static readonly HashSet<string> StopWords = new(StringComparer.Ordinal)
    {
        "a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "by", "with", "for", "from", "is", "are", "this", "that", "someone", "person"
    };

    readonly IBridgeSend bridge;
    readonly Action<JsonNode> record;
    readonly Func<string> giphyKey;
    readonly Func<JsonObject> previewDiagnostics;
    readonly Func<string, CancellationToken, Task<string>> translator;
    readonly Func<CancellationToken, Task<string>> resolveEncoder;
    readonly string recentFile;
    readonly BridgeAdultGifs sharedSession;
    readonly HttpClient client;
    readonly int maxBytes;

    readonly object cacheSync = new();
    readonly Dictionary<string, (Task<string> Task, long ExpiresAt, long Order)> translatedSearches = new(StringComparer.Ordinal);
    long translationSequence;
    readonly Dictionary<string, (Task<JsonArray> Task, long ExpiresAt)> tagSuggestionCache = new(StringComparer.Ordinal);
    readonly Dictionary<string, JsonObject> items = new(StringComparer.Ordinal);
    readonly Queue<string> itemOrder = new();
    List<JsonObject> recentList;

    readonly SemaphoreSlim tokenLock = new(1, 1);
    string bearerToken = "";
    long bearerUntil;

    internal sealed class AdultException(string code) : Exception(code)
    {
        public string Code { get; } = code;
    }

    public BridgeAdultGifs(string work, IBridgeSend bridge, Action<JsonNode> record, Func<string> giphyKey,
        Func<JsonObject> previewDiagnostics, Func<string, CancellationToken, Task<string>> translator,
        Func<CancellationToken, Task<string>> resolveEncoder, HttpClient transport = null, int maxBytes = AdultMediaLimit)
    {
        this.bridge = bridge;
        this.record = record;
        this.giphyKey = giphyKey;
        this.previewDiagnostics = previewDiagnostics;
        this.translator = translator;
        this.resolveEncoder = resolveEncoder;
        recentFile = string.IsNullOrEmpty(work) ? null : Path.Combine(work, "adult-gif-recent.json");
        // 本机常用文件由多个账号共用。局域网只共享一个账号，连按编号取素材的缓存也应隔离。
        if (recentFile != null)
            sharedSession = new BridgeAdultGifs(null, bridge, record, giphyKey, previewDiagnostics, translator, resolveEncoder, transport, maxBytes);
        client = transport ?? PublicHttp;
        this.maxBytes = maxBytes;
    }

    internal static bool BlockedAdultText(string value)
    {
        if (string.IsNullOrEmpty(value)) return false;
        return BlockCn.IsMatch(value) || BlockEn.IsMatch(value);
    }

    internal static (string Source, string Translated) NormalizeAdultQuery(string raw)
    {
        string source = (raw ?? "").Trim();
        if (source.Length > 80) source = source[..80];
        if (source.Length == 0) return ("", "");
        string translated = source.ToLowerInvariant();
        foreach (var (cn, en) in TermMap)
            translated = translated.Replace(cn, " " + en + " ", StringComparison.Ordinal);
        translated = Regex.Replace(translated, @"[，、；;|/]+", " ");
        translated = Regex.Replace(translated, @"\s+", " ").Trim();
        return (source, translated);
    }

    internal static string AdultHostSource(string value)
    {
        if (string.IsNullOrEmpty(value) || !Uri.TryCreate(value, UriKind.Absolute, out var u)) return null;
        if (u.Scheme != "https" || !u.IsDefaultPort || u.UserInfo != "") return null;
        return MediaAddressPolicy.MediaSource(u.IdnHost.ToLowerInvariant());
    }

    static bool ValidGifId(string id) => !string.IsNullOrEmpty(id) && ValidIdRegex.IsMatch(id);
    static bool UsableUrl(string url) => !string.IsNullOrEmpty(url) && AdultHostSource(url) != null;

    static string RefererFor(string url) => AdultHostSource(url) switch
    {
        "rg" => "https://www.redgifs.com/",
        "ph" => "https://www.pornhub.com/",
        "gp" => "https://giphy.com/",
        _ => "https://www.redgifs.com/"
    };

    static string TypeOfMedia(string contentType, string url)
    {
        string type = (contentType ?? "").Split(';', 2)[0].Trim().ToLowerInvariant();
        if (type is "video/mp4" or "video/webm" or "image/gif" or "image/webp" or "image/jpeg" or "image/png" or "image/avif") return type;
        if (Regex.IsMatch(url, @"\.mp4(?:[?#]|$)", RegexOptions.IgnoreCase)) return "video/mp4";
        if (Regex.IsMatch(url, @"\.webm(?:[?#]|$)", RegexOptions.IgnoreCase)) return "video/webm";
        if (Regex.IsMatch(url, @"\.gif(?:[?#]|$)", RegexOptions.IgnoreCase)) return "image/gif";
        if (Regex.IsMatch(url, @"\.webp(?:[?#]|$)", RegexOptions.IgnoreCase)) return "image/webp";
        if (Regex.IsMatch(url, @"\.png(?:[?#]|$)", RegexOptions.IgnoreCase)) return "image/png";
        if (Regex.IsMatch(url, @"\.avif(?:[?#]|$)", RegexOptions.IgnoreCase)) return "image/avif";
        if (Regex.IsMatch(url, @"\.jpe?g(?:[?#]|$)", RegexOptions.IgnoreCase)) return "image/jpeg";
        return null;
    }

    static bool MediaMagicMatches(byte[] buf, string type)
    {
        if (type == "video/mp4") return buf.Length > 12 && buf.AsSpan(4, 4).SequenceEqual("ftyp"u8);
        if (type == "video/webm") return buf.Length > 4 && buf[0] == 0x1a && buf[1] == 0x45 && buf[2] == 0xdf && buf[3] == 0xa3;
        if (type == "image/gif") return buf.Length > 6 && (buf.AsSpan(0, 6).SequenceEqual("GIF87a"u8) || buf.AsSpan(0, 6).SequenceEqual("GIF89a"u8));
        if (type == "image/png") return buf.Length > 8 && buf[0] == 137 && buf[1] == 80 && buf[2] == 78 && buf[3] == 71 && buf[4] == 13 && buf[5] == 10 && buf[6] == 26 && buf[7] == 10;
        if (type == "image/jpeg") return buf.Length > 3 && buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff;
        if (type == "image/webp") return buf.Length > 12 && buf.AsSpan(0, 4).SequenceEqual("RIFF"u8) && buf.AsSpan(8, 4).SequenceEqual("WEBP"u8);
        return false;
    }

    static string OutputName(string title, string type)
    {
        string slug = Regex.Replace((title ?? "").ToLowerInvariant(), @"[^a-z0-9]+", "-");
        if (slug.Length > 42) slug = slug[..42];
        slug = slug.Trim('-');
        if (slug.Length == 0) slug = "adult-gif";
        string ext = type switch
        {
            "video/mp4" => ".mp4",
            "video/webm" => ".webm",
            "image/gif" => ".gif",
            "image/webp" => ".webp",
            "image/png" => ".png",
            "image/jpeg" => ".jpg",
            _ => ""
        };
        return slug + ext;
    }

    static string ItemText(JsonObject it)
    {
        if (it == null) return "";
        var parts = new List<string>();
        void Add(JsonNode n) { if (n?.ToString() is { Length: > 0 } s) parts.Add(s); }
        Add(it["title"]);
        Add(it["slug"]);
        Add(it["content_description"]);
        if (it["tags"] is JsonArray tags)
            foreach (var t in tags) Add(t);
        return string.Join(' ', parts);
    }

    static bool MatchesQuery(string text, string query)
    {
        static IEnumerable<string> Words(string s)
        {
            string norm = (s ?? "").Normalize(NormalizationForm.FormKC).ToLowerInvariant();
            foreach (Match m in WordRegex.Matches(norm)) yield return m.Value;
        }
        var set = new HashSet<string>(Words(text), StringComparer.Ordinal);
        foreach (string term in Words(query))
            if (!set.Contains(term)) return false;
        return true;
    }

    static double Num(JsonNode node, double fallback = 0)
    {
        if (node == null) return fallback;
        if (node is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d) && double.IsFinite(d)) return d;
            if (v.TryGetValue<int>(out var i)) return i;
            if (v.TryGetValue<long>(out var l)) return l;
            if (v.TryGetValue<decimal>(out var dec)) return (double)dec;
            if (v.TryGetValue<string>(out var s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var p) && double.IsFinite(p)) return p;
        }
        return fallback;
    }

    static double Num(string s, double fallback = 0) =>
        double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && double.IsFinite(d) ? d : fallback;

    static string Cut(string s, int max) => s.Length <= max ? s : s[..max];

    internal static JsonObject RedgifsPreview(JsonObject item)
    {
        if (item == null) return null;
        string id = item["id"]?.ToString();
        if (!ValidGifId(id)) return null;
        var urls = item["urls"] as JsonObject;
        var imagePreviews = new List<string>();
        foreach (string k in new[] { "thumbnail", "poster", "vthumbnail" })
        {
            string u = urls?[k]?.ToString();
            if (UsableUrl(u) && !imagePreviews.Contains(u, StringComparer.Ordinal)) imagePreviews.Add(u);
        }
        string full = null;
        foreach (string u in new[] { urls?["sd"]?.ToString(), urls?["hd"]?.ToString(), urls?["gif"]?.ToString(), imagePreviews.FirstOrDefault() })
        {
            if (UsableUrl(u)) { full = u; break; }
        }
        if (full == null) return null;
        string preview = imagePreviews.FirstOrDefault() ?? full;
        double w = Num(item["width"]);
        double h = Num(item["height"]);
        var alts = new JsonArray();
        foreach (string u in imagePreviews.Skip(1).Take(2))
            if (ImageExtRegex.IsMatch(u)) alts.Add(u);
        return new JsonObject
        {
            ["id"] = id,
            ["title"] = Cut(item["title"]?.ToString() ?? item["slug"]?.ToString() ?? "", 140),
            ["kind"] = VideoExtRegex.IsMatch(full) ? "video" : "image",
            ["previewKind"] = VideoExtRegex.IsMatch(preview) ? "video" : "image",
            ["preview"] = new JsonObject { ["url"] = preview, ["w"] = w, ["h"] = h },
            ["previewAlternates"] = alts,
            ["full"] = new JsonObject { ["url"] = full, ["w"] = w, ["h"] = h }
        };
    }

    JsonObject Keep(JsonObject item)
    {
        string id = item["id"]?.ToString();
        if (string.IsNullOrEmpty(id)) return item;
        lock (cacheSync)
        {
            if (!items.ContainsKey(id)) itemOrder.Enqueue(id);
            items[id] = item.DeepClone().AsObject();
            while (items.Count > 3000 && itemOrder.Count > 0)
            {
                string old = itemOrder.Dequeue();
                items.Remove(old);
            }
        }
        return item;
    }

    JsonObject Pack(string src, string id, string title, string preview, string full, double w, double h)
    {
        if (!ValidGifId(id) || !UsableUrl(full) || (!string.IsNullOrEmpty(preview) && !UsableUrl(preview))) return null;
        if (BlockedAdultText(title)) return null;
        string prev = string.IsNullOrEmpty(preview) ? full : preview;
        var item = new JsonObject
        {
            ["id"] = id,
            ["src"] = src,
            ["title"] = Cut(title ?? "", 140),
            ["kind"] = VideoExtRegex.IsMatch(full) ? "video" : "image",
            ["previewKind"] = VideoExtRegex.IsMatch(prev) ? "video" : "image",
            ["preview"] = new JsonObject { ["url"] = prev, ["w"] = w, ["h"] = h },
            ["previewAlternates"] = new JsonArray(),
            ["full"] = new JsonObject { ["url"] = full, ["w"] = w, ["h"] = h }
        };
        return Keep(item);
    }

    async Task<(string Source, string Translated, string QueryWarning)> ResolveSearchTermsAsync(string raw, CancellationToken ct)
    {
        var (source, translated) = NormalizeAdultQuery(raw);
        // Suggestions run concurrently with search, so reject the original before either path sends it for translation.
        if (BlockedAdultText(source) || BlockedAdultText(translated)) return (source, "", "blocked-term");
        if (!HanChar.IsMatch(translated)) return (source, translated, null);
        if (translator == null) return (source, translated, "translation-unavailable");
        string key = translated;
        Task<string> task;
        long now = Environment.TickCount64;
        lock (cacheSync)
        {
            if (translatedSearches.TryGetValue(key, out var existing) && existing.ExpiresAt >= now)
            {
                task = existing.Task;
            }
            else
            {
                task = TranslateSearchAsync(key);
                // 淘汰顺序只属于本次结果，失败和过期重试都不能留下旧排位。
                translatedSearches[key] = (task, now + 30L * 60 * 1000, ++translationSequence);
                if (translatedSearches.Count > 100)
                    translatedSearches.Remove(translatedSearches.MinBy(pair => pair.Value.Order).Key);
            }
        }
        try
        {
            string word = await task.WaitAsync(ct);
            return BlockedAdultText(word) ? (source, "", "blocked-term") : (source, word, null);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch
        {
            lock (cacheSync)
            {
                if (translatedSearches.TryGetValue(key, out var cur) && ReferenceEquals(cur.Task, task))
                    translatedSearches.Remove(key);
            }
            return (source, translated, "translation-unavailable");
        }
    }

    async Task<string> TranslateSearchAsync(string key)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(11));
        string result = await translator(key, timeout.Token);
        string word = Regex.Replace((result ?? "").Trim(), @"\s+", " ");
        if (word.Length > 120) word = word[..120];
        if (word.Length == 0 || HanChar.IsMatch(word) || !Regex.IsMatch(word, @"[a-z]", RegexOptions.IgnoreCase))
            throw new AdultException("translation-unavailable");
        return word;
    }

    internal async Task<JsonObject> SearchAsync(string rawQuery, string limitStr, string offsetStr, string orderRaw, string srcRaw, CancellationToken ct)
    {
        string src = srcRaw is "rg" or "gp" or "ph" ? srcRaw : "rg";
        string order = orderRaw is "trending" or "latest" ? orderRaw : "trending";
        int limit = (int)Math.Clamp(Math.Floor(Num(limitStr, 30) == 0 ? 30 : Num(limitStr, 30)), 1, 30);
        int offset = (int)Math.Clamp(Math.Floor(Num(offsetStr, 0)), 0, limit * 49);
        JsonObject r;
        if (src == "rg")
        {
            r = await SearchRedgifsAsync(rawQuery, limit, offset, order, ct);
        }
        else
        {
            var (source, translated, queryWarning) = await ResolveSearchTermsAsync(rawQuery, ct);
            string label = src == "gp" ? "GIPHY" : "Pornhub";
            if (BlockedAdultText(source) || BlockedAdultText(translated))
                r = Empty(label, source, "", order, "blocked-term");
            else if (queryWarning != null)
                r = Empty(label, source, "", order, queryWarning);
            else
                r = src == "gp"
                    ? await GiphySearchAsync(translated, limit, offset, source, order, ct)
                    : await PornhubSearchAsync(translated, limit, offset, source, order, ct);
        }
        if (r["results"] is JsonArray arr)
        {
            foreach (var item in arr.OfType<JsonObject>())
            {
                var copy = item.DeepClone().AsObject();
                copy["src"] ??= src;
                Keep(copy);
            }
        }
        return r;
    }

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

    internal JsonObject Sources() => new() { ["gp"] = !string.IsNullOrEmpty(giphyKey()), ["ph"] = true, ["rg"] = true };

    internal async Task<BridgeReply> Handle(Uri uri, string method, bool extensionMedia, bool lanAuth, Stream input, CancellationToken ct)
    {
        if (lanAuth && sharedSession != null)
            return await sharedSession.Handle(uri, method, false, true, input, ct);
        string path = uri.AbsolutePath;
        if (path.StartsWith("/api/picker/", StringComparison.Ordinal))
        {
            if (!extensionMedia || lanAuth) return new(403, new JsonObject { ["error"] = "local-extension-only" });
            if (method != "GET") return new(405, new JsonObject { ["error"] = "method-not-allowed" });
            if (path == "/api/picker/ping") return new(200, new JsonObject { ["picker"] = 1 });
            if (path == "/api/picker/search")
            {
                string q = Cut(BridgeReadApi.Query(uri, "q") ?? "", 120);
                return new(200, await SearchAsync(q, "16", "0", "trending", "rg", ct));
            }
            if (path != "/api/picker/file") return new(404, new JsonObject { ["error"] = "not-found" });
            string id = BridgeReadApi.Query(uri, "id") ?? "";
            string format = BridgeReadApi.Query(uri, "format") ?? "";
            if (!ValidGifId(id) || format is not ("gif" or "video")) return new(400, new JsonObject { ["error"] = "invalid-selection" });
            JsonObject source;
            try { source = await MediaAsync(id, ct); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch { return new(502, new JsonObject { ["error"] = "media-source" }); }
            try
            {
                var formatted = await BridgeMediaFormat.FormatMediaAsync(source, format, resolveEncoder, BridgeMediaFormat.ClipFromQuery(uri), ct);
                return new(200, formatted);
            }
            catch (BridgeMediaFormatException ex)
            {
                int status = ex.Code == "busy" ? 409 : ex.Code == "size" ? 413 : 422;
                string code = ex.Code is "busy" or "size" or "not-animated" or "bad-clip" or "clip-too-long" or "no-encoder" ? ex.Code : "media-conversion";
                return new(status, new JsonObject { ["error"] = code, ["message"] = ex.Message });
            }
        }

        if (method == "GET" && path == "/api/adult-gif/health")
            return new(200, new JsonObject { ["ok"] = true, ["revision"] = AdultGifBuild, ["sources"] = Sources(), ["previews"] = previewDiagnostics() });

        if (method == "GET" && path == "/api/adult-gif/search")
        {
            string src = BridgeReadApi.Query(uri, "src") ?? "rg";
            try
            {
                var data = await SearchAsync(BridgeReadApi.Query(uri, "q"), BridgeReadApi.Query(uri, "limit"),
                    BridgeReadApi.Query(uri, "offset"), BridgeReadApi.Query(uri, "order"), src, ct);
                return new(200, data);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (AdultException ex)
            {
                string err = Regex.IsMatch(ex.Code, @"\A[a-z0-9-]{1,40}\z") ? ex.Code : (src == "rg" ? "redgifs-unreachable" : "source-unreachable");
                return new(502, new JsonObject { ["ok"] = false, ["error"] = err, ["results"] = new JsonArray() });
            }
            catch
            {
                return new(502, new JsonObject { ["ok"] = false, ["error"] = src == "rg" ? "redgifs-unreachable" : "source-unreachable", ["results"] = new JsonArray() });
            }
        }

        if (path == "/api/adult-gif/recent")
        {
            if (method == "GET") return new(200, Recent());
            if (method == "DELETE")
            {
                if (lanAuth) return new(403, new JsonObject { ["error"] = "local-only" });
                if (!Forget(BridgeReadApi.Query(uri, "id") ?? ""))
                    return new(409, new JsonObject { ["error"] = "recent-unavailable" });
                return new(200, new JsonObject { ["ok"] = true });
            }
        }

        if (method == "GET" && path == "/api/adult-gif/suggest")
        {
            try
            {
                var data = await SuggestAsync(BridgeReadApi.Query(uri, "q"), ct);
                data["ok"] = true;
                return new(200, data);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch
            {
                return new(200, new JsonObject { ["ok"] = true, ["suggestions"] = new JsonArray(), ["queryWarning"] = "suggestions-unavailable" });
            }
        }

        if (method == "POST")
        {
            var m = Regex.Match(path, @"^/api/conversations/([^/]+)/send-adult-gif$");
            if (m.Success)
            {
                JsonObject body;
                try { body = await BridgeWriteApi.ReadBody(input, 65536, ct) as JsonObject; }
                catch (BridgeHttpException) { return new(400, new JsonObject { ["ok"] = false, ["error"] = "invalid-body" }); }
                if (body == null) return new(400, new JsonObject { ["ok"] = false, ["error"] = "invalid-body" });
                string id = body["id"]?.ToString() ?? "";
                string outgoingText = body["text"]?.ToString() ?? "";
                if (BridgeSendApi.ChineseProblem(outgoingText) is string cnError)
                    return new(400, new JsonObject { ["ok"] = false, ["code"] = "blocked-chinese", ["error"] = cnError });
                if (!ValidGifId(id)) return new(400, new JsonObject { ["ok"] = false, ["error"] = "bad-id" });
                var opts = new JsonObject();
                if (body["quoteMessageId"] != null)
                {
                    if (!JsCompat.IsString(body["quoteMessageId"], out var quote) || !Regex.IsMatch(quote, @"\A[A-Za-z0-9_-]{0,128}\z"))
                        return new(400, new JsonObject { ["ok"] = false, ["error"] = "bad-quote-id" });
                    if (quote != "") opts["quoteMessageId"] = quote;
                }
                int? context = bridge.OnlineContext;
                JsonObject file;
                try
                {
                    file = await MediaAsync(id, ct);
                    if (body["format"] != null)
                        file = await BridgeMediaFormat.FormatMediaAsync(file, body["format"].ToString(), resolveEncoder, body["clip"], ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (BridgeMediaFormatException ex)
                {
                    return new(ex.Code == "busy" ? 409 : 422, new JsonObject { ["ok"] = false, ["error"] = ex.Message });
                }
                catch (AdultException ex)
                {
                    return new(ex.Code.Contains("too-large", StringComparison.Ordinal) ? 413 : 502, new JsonObject { ["ok"] = false, ["error"] = ex.Code });
                }
                catch
                {
                    return new(502, new JsonObject { ["ok"] = false, ["error"] = "adult-media-fetch-failed" });
                }
                ct.ThrowIfCancellationRequested();
                if (context == null || context != bridge.OnlineContext)
                    return new(409, new JsonObject { ["ok"] = false, ["error"] = "context-lost" });
                var result = await bridge.SendMedia(Uri.UnescapeDataString(m.Groups[1].Value), outgoingText, new JsonArray(file),
                    BridgeSendApi.Ranges(body["bodyRanges"], outgoingText.Length), opts, ct);
                record(result);
                if (JsCompat.Truthy(result?["ok"])) Remember(id);
                return new(JsCompat.Truthy(result?["ok"]) ? 200 : 400, result);
            }
        }

        return null;
    }
}
