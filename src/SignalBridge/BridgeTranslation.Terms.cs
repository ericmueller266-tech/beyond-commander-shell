using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeTranslation
{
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
    static IEnumerable<(string raw, string key, bool required)> Tokens(string text)
    {
        var list = new List<(string, string, bool)>();
        text = Regex.Replace(text, "[，。！？；、]", " ").Normalize(NormalizationForm.FormKC);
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
            string key = Regex.Replace(raw.TrimStart('$', '€', '£', '¥'), @"(\d)[,.' ](?=\d{3}(?!\d))", "$1").Replace(',', '.');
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
