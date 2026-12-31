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
}
