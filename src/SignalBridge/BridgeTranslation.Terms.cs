using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeTranslation
{
    // Match tools/translation-entities.cjs. Only source tokens may be restored.
    static readonly Regex Address = new(@"https?:\/\/[^\s<>""“”。，、；！？]+|(?<![a-z0-9_.+-])[a-z0-9_.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}|(?<![a-z0-9_.@-])(?:www\.(?:[a-z0-9-]+\.)*[a-z0-9-]+|(?:[a-z0-9-]+\.)+(?:[a-z]{2}|com|org|net|edu|gov|mil|int|biz|info|name|pro|app|dev|xyz|online|shop|store|site|tech|cloud|live|link|top|me|tel|mobi|travel|museum|asia|club|work|news|email|digital|agency|finance|solutions|company|services|network|world|space|today|media|video|social|support|website|design|engineering|studio|art|[a-z]{3,63}(?=\/|:\d+|[?#][a-z0-9])|test|example|xn--[a-z0-9-]+)(?![a-z0-9-]))(?::\d+)?(?:[/?#][^\s<>""“”。，、；！？]*)?",
        RegexOptions.CultureInvariant | RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(250));

    sealed class Isolation(string all)
    {
        string prefix = "__BT_URL_";
        readonly List<string> links = [];
        int sourceCount;
        public bool Skip { get; private set; }
        public string Mask(string text, bool source = false)
        {
            while (all.Contains(prefix, StringComparison.OrdinalIgnoreCase)) prefix = "_" + prefix;
            var result = Address.Replace(text, m =>
            {
                string value = m.Value.TrimEnd('.', ',', '!', '?', ';', ':', '\'', '）', '】', ']', '}');
                int extra = value.Count(c => c == ')') - value.Count(c => c == '(');
                while (extra-- > 0 && value.EndsWith(')')) value = value[..^1];
                links.Add(value);
                return prefix + (links.Count - 1) + "__" + m.Value[value.Length..];
            });
            if (source)
            {
                sourceCount = links.Count;
                Skip = !Regex.IsMatch(text, "[㐀-䶿一-鿿豈-﫿]") &&
                    !Address.Replace(text,"").EnumerateRunes().Any(Rune.IsLetter);
            }
            return result;
        }

        public string Restore(string value, bool translate = true)
        {
            var seen = new HashSet<int>();
            var result = Regex.Replace(value, prefix + @"([0-9]+)__", m =>
            {
                if (!int.TryParse(m.Groups[1].Value, out int i) || i >= sourceCount ||
                    (translate && !seen.Add(i))) return m.Value;
                return links[i];
            }, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            if ((translate && seen.Count != sourceCount) || result.Contains(prefix, StringComparison.OrdinalIgnoreCase))
                throw new Failure("链接或邮箱占位符异常，请核对原文后重试");
            return result;
        }
    }

    static class Idioms
    {
        static readonly string[] languages;
        static readonly Dictionary<string, HashSet<string>> vocabulary = new();
        static readonly Dictionary<string, Regex> markers = new();
        static readonly Dictionary<string, List<(Regex pattern, JsonNode translations)>> entries = new();
        static Idioms()
        {
            using var stream = typeof(BridgeTranslation).Assembly.GetManifestResourceStream("Beyond.Signal.Idioms");
            var dictionary = JsonNode.Parse(stream);
            languages = dictionary["langs"].AsArray().Select(x => (string)x).ToArray();
            foreach (var row in dictionary["words"].AsObject()) vocabulary[row.Key] = new(((string)row.Value).Split(' '));
            foreach (var row in dictionary["marks"].AsObject()) markers[row.Key] = new((string)row.Value, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            foreach (var row in dictionary["entries"].AsObject())
            {
                var list = entries[row.Key] = new();
                foreach (var pair in row.Value.AsArray())
                {
                    string pattern = (string)pair[0];
                    var regex = row.Key == "zh" ? new Regex(pattern, RegexOptions.None, TimeSpan.FromMilliseconds(200)) : new Regex(@"(?<![\p{L}\p{N}])(?:" + pattern + @")(?![\p{L}\p{N}])",
                        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(200));
                    list.Add((regex, pair[1]));
                }
            }
        }
        static string[] Guess(string text)
        {
            if (Regex.IsMatch(text, @"[\u0400-\u04ff]")) return ["ru", "en"];
            var words = Regex.Split(text.ToLowerInvariant().Replace('’', '\'').Replace('‘', '\''), @"[^\p{L}']+");
            var scores = vocabulary.ToDictionary(p => p.Key, p => words.Count(p.Value.Contains) + (markers.GetValueOrDefault(p.Key)?.IsMatch(text) == true ? 2 : 0));
            int best = scores.Values.Max();
            return best == 0 ? languages : scores.Where(x => x.Value >= best * .75).Select(x => x.Key).Append("en").Distinct().ToArray();
        }
        internal static List<(string word, string target)> References(string text, string to)
        {
            List<(string word, string target)> list = new();
            bool chinese = Chinese(text);
            if (chinese == (to == "zh-CN")) return list;
            string[] likely = chinese ? ["zh"] : Guess(text);
            foreach (string lang in chinese ? likely : likely.Concat(languages.Except(likely)))
            {
                foreach (var (pattern, values) in entries[lang])
                {
                    string target = chinese ? (string)values[to] : (string)values;
                    if (string.IsNullOrEmpty(target) || target.Length > 160) continue;
                    string word;
                    try { word = pattern.Match(text).Value; }
                    catch (RegexMatchTimeoutException) { continue; }
                    if (word.Length is 0 or > 100 || (!likely.Contains(lang) && word.Length <= 6 && !word.Any(char.IsWhiteSpace)) ||
                        list.Any(x => x.word.Equals(word, StringComparison.OrdinalIgnoreCase))) continue;
                    list.Add((word, target));
                    if (list.Count == 8) return list;
                }
            }
            return list;
        }
    }
    internal static string NormalizeTermText(string text)
    {
        // A broken surrogate must never become a replacement character in a
        // URL, amount or other required token.
        const string invalid = "文字或表情不完整，请重新输入";
        if (!JsCompat.WellFormedText(text)) throw new HyFailure(invalid);
        try { return Regex.Replace(text, "[，。！？；、]", " ").Normalize(NormalizationForm.FormKC); }
        catch (ArgumentException) { throw new HyFailure(invalid); }
    }
    static IEnumerable<(string raw, string key, bool required)> Tokens(string text)
    {
        var list = new List<(string, string, bool)>();
        text = NormalizeTermText(text);
        string rest = Regex.Replace(text, @"\b(?:https?://|www\.)[^\s<>""'）)，。！？；、]+|[a-z0-9_.+-]+@[a-z0-9_-]+(?:\.[a-z0-9_-]+)+", m =>
        {
            string raw = m.Value.TrimEnd('.', ',', '!', '?', ';', ':', '，', '。', '！', '？', '；', '：', '、');
            string key = Regex.Replace(raw.TrimEnd('/'), @"^(?:https?://|www\.)[^/?#]+", p => p.Value.ToLowerInvariant(), RegexOptions.IgnoreCase);
            int at = key.LastIndexOf('@');
            if (at >= 0 && !key.Contains('/')) key = key[..at] + key[at..].ToLowerInvariant();
            list.Add((raw, "url:" + key, true));
            return " ";
        }, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        foreach (Match m in Regex.Matches(rest, @"[$€£¥]?[+-]?[0-9]+(?:[,.' ][0-9]{3}(?![0-9]))*(?:[.,][0-9]+|(?:[/:年月-][0-9]+){1,2}日?)?(?: ?%)?"))
        {
            string raw = m.Value;
            string key = Regex.Replace(raw.TrimStart('$', '€', '£', '¥'), @"(\d)(?:[,' ](?=\d{3}(?!\d))|\.(?=\d{3}[.,])|(?<=\.\d{3})\.(?=\d{3}(?!\d)))", "$1").Replace(',', '.');
            key = Regex.Replace(key, @"(?<=\d)[年月-](?=\d)", "/").TrimEnd('日').Replace(" %", "%");
            key = Regex.Replace(key, @"\.0+(?=%?$)", "");
            list.Add((raw, "num:" + key, Regex.IsMatch(raw, @"\d{2}|[$€£¥%:/.,+-]")));
        }
        return list;
    }
    static List<string> Missing(IEnumerable<(string raw, string key, bool required)> expected, string text)
    {
        var counts = Tokens(text).GroupBy(t => t.key).ToDictionary(g => g.Key, g => g.Count());
        List<string> lost = new();
        foreach (var (raw, key, required) in expected)
        {
            if (!required) continue;
            if (counts.GetValueOrDefault(key) > 0) counts[key]--;
            else lost.Add(raw);
        }
        return lost;
    }
}
