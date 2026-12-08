using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell;

// 读谷歌分身里装了的扩展（Default/Extensions/<编号>/<版本>/manifest.json）：名字、有没有工具栏按钮、弹窗页面。
// 停用的、已卸载待清理的不列。名字是 __MSG_xxx__ 的到 _locales 里找（先中文）。
internal static class ExtensionManifests
{
    internal sealed class Item { public string id, name, popup; }

    static readonly JsonDocumentOptions Loose = new() { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip };

    static JsonNode Load(string file)
    {
        try { return File.Exists(file) ? JsonNode.Parse(File.ReadAllText(file), documentOptions: Loose) : null; } catch { return null; }
    }

    // 扩展的状态：Preferences / Secure Preferences 里的 extensions.settings
    static Dictionary<string, JsonNode> Settings(string profile)
    {
        var all = new Dictionary<string, JsonNode>();
        foreach (var name in new[] { "Preferences", "Secure Preferences" })
            if (J.Get(J.Get(Load(Path.Combine(profile, name)), "extensions"), "settings") is JsonObject s)
                foreach (var (id, v) in s) if (v is JsonObject) all[id] = v;
        return all;
    }

    static bool Disabled(JsonNode setting)
    {
        if (setting == null) return false;
        var reasons = J.Get(setting, "disable_reasons");
        if (reasons is JsonArray a && a.Count > 0) return true;
        if (J.IsNum(reasons) && J.Num(reasons) != 0) return true;
        return J.IsNum(J.Get(setting, "state")) && J.Num(J.Get(setting, "state")) == 0;
    }

    public static string Localize(string dir, JsonNode manifest, string text)
    {
        var m = System.Text.RegularExpressions.Regex.Match(text ?? "", "^__MSG_(.+)__$");
        if (!m.Success) return text;
        string key = m.Groups[1].Value;
        foreach (var locale in new[] { "zh_CN", "zh", J.S(manifest, "default_locale"), "en" })
        {
            if (string.IsNullOrEmpty(locale)) continue;
            if (Load(Path.Combine(dir, "_locales", locale, "messages.json")) is not JsonObject messages) continue;
            foreach (var (k, v) in messages)
                if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase) && J.S(v, "message") != "") return J.S(v, "message");
        }
        return "";
    }

    public static List<Item> Read(string profile)
    {
        var list = new List<Item>();
        string root = Path.Combine(profile, "Extensions");
        if (!Directory.Exists(root)) return list;
        var settings = Settings(profile);
        foreach (var extDir in Directory.GetDirectories(root))
        {
            string id = Path.GetFileName(extDir);
            if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-p]{32}$")) continue;
            if (settings.Count > 0 && (!settings.TryGetValue(id, out var setting) || Disabled(setting))) continue;
            string version = Directory.GetDirectories(extDir).OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "manifest.json"))).FirstOrDefault();
            if (version == null) continue;
            var manifest = Load(Path.Combine(version, "manifest.json"));
            var action = J.Get(manifest, "action") ?? J.Get(manifest, "browser_action");
            if (action == null) continue;
            string name = Localize(version, manifest, J.S(manifest, "short_name") != "" ? J.S(manifest, "short_name") : J.S(manifest, "name"));
            if (string.IsNullOrEmpty(name)) name = Localize(version, manifest, J.S(manifest, "name"));
            if (string.IsNullOrEmpty(name)) continue;
            list.Add(new Item { id = id, name = name, popup = J.S(action, "default_popup").TrimStart('/') });
        }
        return list;
    }
}
