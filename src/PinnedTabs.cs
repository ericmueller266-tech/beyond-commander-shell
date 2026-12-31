using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// R48 置顶标签：照 pinned-tabs.js
internal static class PinnedTabs
{
    static bool OwnKey(string key) => key != null && Regex.IsMatch(key, "^(chrome|ads|bit):.+", RegexOptions.Singleline);

    public static bool TransientLogin(string original,string next)
    {
        if(!Uri.TryCreate(next,UriKind.Absolute,out var target)||!Uri.TryCreate(original,UriKind.Absolute,out var start))return false;
        if(!start.AbsolutePath.Equals(target.AbsolutePath,StringComparison.OrdinalIgnoreCase)&&
            Regex.IsMatch(target.AbsolutePath,@"(?:^|/)(?:sign[-_]?in|log[-_]?in|log[-_]?out|sign[-_]?out|oauth2?|accountchooser|auth/callback)(?:/|$)",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant))return true;
        if(target.Host is "accounts.google.com" or "login.microsoftonline.com" or "login.live.com" or "auth.openai.com" or "auth0.openai.com")
            return !string.Equals(target.Host,start.Host,StringComparison.OrdinalIgnoreCase);
        return Regex.IsMatch(target.Query+target.Fragment,@"[?&#](access_token|id_token|refresh_token|authorization_code)=",
            RegexOptions.IgnoreCase|RegexOptions.CultureInvariant) ||
            (Regex.IsMatch(target.Query,@"[?&]code=")&&Regex.IsMatch(target.Query,@"[?&]state="));
    }

    public static string StartUrl(Pin pin)
    {
        var saved = RestoreUrl(pin.lastUrl);
        return saved is "" or "about:blank" || TransientLogin(pin.url,saved) ? RestoreUrl(pin.url) : saved;
    }

    public static string RestoreUrl(string value)
    {
        if (value == null || value.Length > 16000) return "";
        if (value == "about:blank") return value;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var u)) return "";
        if (!string.IsNullOrEmpty(u.UserInfo)) return "";
        return new[] { "https", "http", "file", "chrome", "chrome-extension", "edge" }.Contains(u.Scheme.ToLowerInvariant()) ? value : "";
    }

    public static WsIcon CleanIcon(JsonNode icon)
    {
        if (!J.Truthy(icon)) return null;
        string bgIn = J.S(icon, "bg");
        string bg = Regex.IsMatch(bgIn, "^#[a-f\\d]{6}$", RegexOptions.IgnoreCase) ? bgIn : "";
        string text = Js.Chars(J.S(icon, "text"), 2);
        var imgN = J.Get(icon, "img");
        string img = J.IsStr(imgN) && J.Str(imgN).Length < 120000 && Regex.IsMatch(J.Str(imgN), @"^data:image/png;base64,[A-Za-z\d+/=]+$") ? J.Str(imgN) : "";
        if ((J.Truthy(imgN) && img == "") || !(bg != "" || text != "" || img != "")) throw new Exception("图标无效，请重新选择。");
        return new WsIcon { bg = bg, text = text, img = img };
    }

    public static string SiteIcon(string value) =>
        value != null && value.Length < 90000 && Regex.IsMatch(value, @"^data:image/(?:png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)[;,]", RegexOptions.IgnoreCase) ? value : "";

    public static Dictionary<string, List<Pin>> CleanGroups(JsonNode value)
    {
        var output = new Dictionary<string, List<Pin>>();
        if (value is not JsonObject o) return output;
        foreach (var (key, rows) in o)
        {
            if (!OwnKey(key) || rows is not JsonArray arr) continue;
            var pins = new List<Pin>(); var seen = new HashSet<string>();
            foreach (var row in arr)
            {
                string id = J.Str(J.Get(row, "id"));
                if (row is not JsonObject || id == null || !Regex.IsMatch(id, "^[\\da-f-]{36}$", RegexOptions.IgnoreCase) || seen.Contains(id) || RestoreUrl(J.Str(J.Get(row, "url"))) == "") continue;
                WsIcon icon = null;
                try { icon = CleanIcon(J.Get(row, "icon")); } catch { }
                string title = J.S(row, "title"), name = J.S(row, "name").Trim();
                pins.Add(new Pin
                {
                    id = id, url = J.Str(J.Get(row, "url")), title = title.Length > 256 ? title[..256] : title,
                    siteIcon = SiteIcon(J.Str(J.Get(row, "siteIcon"))), name = name.Length > 80 ? name[..80] : name, icon = icon,
                    lastUrl = TransientLogin(J.S(row,"url"),J.S(row,"lastUrl")) ? "" : RestoreUrl(J.Str(J.Get(row, "lastUrl"))),
                    target = J.IsStr(J.Get(row, "target")) ? Js.Slice(J.Str(J.Get(row, "target")), 0, 128) : "",
                });
                seen.Add(id);
            }
            if (pins.Count > 0) output[key] = pins;
        }
        return output;
    }

    // page：{ id, url, title, icon, ... }（JsonObject）
    public static Pin MakePin(JsonNode page)
    {
        string url = RestoreUrl(J.Str(J.Get(page, "url")));
        if (url == "") throw new Exception("当前地址不能作为固定页保存。");
        return new Pin { id = Guid.NewGuid().ToString(), url = url, title = J.Truthy(J.Get(page, "title")) ? J.Str(J.Get(page, "title")) : J.Str(J.Get(page, "url")), name = "", icon = null, siteIcon = SiteIcon(J.Str(J.Get(page, "icon"))), lastUrl = url, target = J.Str(J.Get(page, "id")) ?? "" };
    }

    // 已有的标签页 id 优先；浏览器重启以后，每个恢复的页面最多认领一个固定页（两个标签地址一样也一样）
    public static List<JsonObject> Compose(List<Pin> pins, List<JsonObject> pages, Action persist, HashSet<string> bound = null)
    {
        if (pins == null || pins.Count == 0) return pages;
        bound ??= new HashSet<string>();
        var claimed = new HashSet<string>(); var targets = new Dictionary<string, JsonObject>();
        string Id(JsonObject p) => J.Str(J.Get(p, "id"));
        foreach (var pin in pins)
        {
            var live = pages.FirstOrDefault(p => Id(p) == pin.target && !claimed.Contains(Id(p)));
            if (live != null) { claimed.Add(Id(live)); targets[pin.id] = live; }
        }
        // 优先恢复最后浏览地址，不把最初固定的地址误认为上次看过的页面。保留参数、路径和片段。
        var restore = pins.Where(x => !targets.ContainsKey(x.id) && !bound.Contains(x.id))
            .ToDictionary(x => x.id, StartUrl);
        bool dirty = false;
        var fixedList = pins.Select(pin =>
        {
            targets.TryGetValue(pin.id, out var p);
            if (p == null && !bound.Contains(pin.id))
            {
                string url = restore[pin.id];
                var matches = pages.Where(x => !claimed.Contains(Id(x)) && J.Str(J.Get(x, "url")) == url).ToList();
                // 地址一样的可能是不同的对话：认不准的就留着让你自己点开，不给别的标签改名
                if (matches.Count == 1 && restore.Values.Count(x => x == url) == 1) p = matches[0];
            }
            if (p != null)
            {
                claimed.Add(Id(p)); bound.Add(pin.id);
                string url = RestoreUrl(J.Str(J.Get(p, "url"))); if (url is "" or "about:blank" || TransientLogin(pin.url,url)) url = pin.lastUrl;
                string favicon = SiteIcon(J.Str(J.Get(p, "icon")));
                if (favicon != "" && favicon != pin.siteIcon) { pin.siteIcon = favicon; dirty = true; }
                if (pin.target != Id(p) || pin.lastUrl != url) { pin.target = Id(p); pin.lastUrl = url; dirty = true; }
            }
            string title = !string.IsNullOrEmpty(pin.name) ? pin.name : (p != null && J.Truthy(J.Get(p, "title")) ? J.Str(J.Get(p, "title")) : pin.title);
            return new JsonObject
            {
                ["id"] = p != null ? Id(p) : null, ["pinId"] = pin.id, ["title"] = title, ["name"] = pin.name,
                ["url"] = p != null && J.Truthy(J.Get(p, "url")) ? J.Str(J.Get(p, "url")) : StartUrl(pin),
                ["icon"] = p != null && J.Truthy(J.Get(p, "icon")) ? J.Str(J.Get(p, "icon")) : (pin.siteIcon ?? ""),
                ["customIcon"] = J.Node(pin.icon),
            };
        }).ToList();
        if (dirty) persist();
        return fixedList.Concat(pages.Where(p => !claimed.Contains(Id(p)))).ToList();
    }

    public static List<Pin> Edit(List<Pin> pins, string action, JsonNode request, List<JsonObject> pages)
    {
        if (action == "pin")
        {
            var page = pages.FirstOrDefault(x => J.Str(J.Get(x, "id")) == J.Str(J.Get(request, "target")));
            if (page == null) throw new Exception("标签页已经关闭。");
            if (pins.Any(p => p.target == J.Str(J.Get(page, "id")))) return pins;
            return pins.Append(MakePin(page)).ToList();
        }
        string pinId = J.Str(J.Get(request, "pinId"));
        int index = pins.FindIndex(p => p.id == pinId);
        if (index < 0) throw new Exception("这个标签页已取消固定。");
        if (action == "movePin")
        {
            var anchor = pins.FirstOrDefault(pin => pin.id == J.Str(J.Get(request, "anchor")));
            if (anchor == null) throw new Exception("目标标签已取消固定。");
            if (anchor.id == pinId) return pins;
            var ordered = pins.Where(pin => pin.id != pinId).ToList();
            int place = ordered.IndexOf(anchor) + (J.IsTrue(J.Get(request, "after")) ? 1 : 0);
            ordered.Insert(place, pins[index]);
            return ordered;
        }
        if (action == "unpin") return pins.Where((_, i) => i != index).ToList();
        var next = pins[index].Copy();
        if (action == "pinName") { string v = J.S(request, "value").Trim(); next.name = v.Length > 80 ? v[..80] : v; }
        else if (action == "pinIcon") next.icon = CleanIcon(J.Get(request, "value"));
        else throw new Exception("未知标签操作。");
        return pins.Select((pin, i) => i == index ? next : pin).ToList();
    }
}
