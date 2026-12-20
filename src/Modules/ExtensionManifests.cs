using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell;

// 读谷歌分身里装了的扩展（Default/Extensions/<编号>/<版本>/manifest.json）：名字、有没有工具栏按钮、弹窗页面。
// 停用的、已卸载待清理的不列。名字是 __MSG_xxx__ 的到 _locales 里找（先中文）。
internal static class ExtensionManifests
{
    internal sealed class Item { public string id, name, popup; public bool off; }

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
            if (!System.Text.RegularExpressions.Regex.IsMatch(locale ?? "", @"^[A-Za-z0-9_-]{2,16}\z")) continue;
            var root = Path.GetFullPath(Path.Combine(dir, "_locales")) + Path.DirectorySeparatorChar;
            var path = Path.GetFullPath(Path.Combine(root, locale, "messages.json"));
            if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase) || Load(path) is not JsonObject messages) continue;
            foreach (var (k, v) in messages)
                if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase) && J.S(v, "message") != "") return J.S(v, "message");
        }
        return "";
    }

    // 先按 Chrome 自己的扩展记录（Preferences / Secure Preferences 里的 extensions.settings）列：
    // 网上应用店装的在 Extensions\<编号>\<版本>；“加载已解压的扩展”装在别处（记录里是完整路径）。
    // 读不到记录时退回扫 Extensions 文件夹。
    public static List<Item> Read(string profile)
    {
        var list = new List<Item>();
        var settings = Settings(profile);
        string root = Path.Combine(profile, "Extensions");
        var seen = new HashSet<string>();
        foreach (var (id, setting) in settings)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-p]{32}$")) continue;
            bool off = Disabled(setting);   // 关着的也列出来，标“已关闭”（以前不列，全关着时只显示“没有装”，让人摸不着头脑）
            double loc = J.IsNum(J.Get(setting, "location")) ? J.Num(J.Get(setting, "location")) : 0;
            if (loc is 5 or 10) continue;   // Chrome 自带的组件
            string rel = J.S(setting, "path");
            string dir = rel == "" ? null : Path.IsPathRooted(rel) ? rel : Path.Combine(root, rel);
            var manifest = dir != null ? Load(Path.Combine(dir, "manifest.json")) : null;
            // 记录里没写路径（新版 Chrome 有时不写）或路径不对：到 Extensions\<编号>\ 里找最新的版本
            if (manifest == null && Directory.Exists(Path.Combine(root, id)))
            {
                string newest = Directory.GetDirectories(Path.Combine(root, id)).Where(d => File.Exists(Path.Combine(d, "manifest.json")))
                    .OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "manifest.json"))).FirstOrDefault();
                if (newest != null) { dir = newest; manifest = Load(Path.Combine(newest, "manifest.json")); }
            }
            manifest ??= J.Get(setting, "manifest");
            var item = Make(id, dir ?? "", manifest);
            if (item != null) { item.off = off; list.Add(item); seen.Add(id); }
        }
        if (settings.Count == 0 && Directory.Exists(root))
            foreach (var extDir in Directory.GetDirectories(root))
            {
                string id = Path.GetFileName(extDir);
                if (seen.Contains(id) || !System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-p]{32}$")) continue;
                string version = Directory.GetDirectories(extDir).OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "manifest.json"))).FirstOrDefault();
                if (version == null) continue;
                var item = Make(id, version, Load(Path.Combine(version, "manifest.json")));
                if (item != null) list.Add(item);
            }
        return list;
    }

    static Item Make(string id, string dir, JsonNode manifest)
    {
        var action = J.Get(manifest, "action") ?? J.Get(manifest, "browser_action") ?? J.Get(manifest, "page_action");
        if (manifest == null || action == null || J.Get(manifest, "theme") != null) return null;
        string name = Localize(dir, manifest, J.S(manifest, "short_name") != "" ? J.S(manifest, "short_name") : J.S(manifest, "name"));
        if (string.IsNullOrEmpty(name)) name = Localize(dir, manifest, J.S(manifest, "name"));
        if (string.IsNullOrEmpty(name)) name = J.S(manifest, "name").StartsWith("__MSG_") ? id : J.S(manifest, "name");
        return new Item { id = id, name = name, popup = J.S(action, "default_popup").TrimStart('/') };
    }
}
