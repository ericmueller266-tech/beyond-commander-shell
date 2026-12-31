using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal sealed class AdsWs { public string userId = "", name = "", serial = ""; }
internal sealed class BitWs { public string id = "", name = "", seq = "", remark = ""; }
internal sealed class Group { public string id = "", name = ""; }
internal sealed class WsIcon { public string bg = "", text = "", img = ""; }
internal sealed class Pin
{
    public string id = "", url = "", title = "", siteIcon = "", name = "";
    public WsIcon icon;
    public string lastUrl = "", target = "";
    public Pin Copy() => (Pin)MemberwiseClone();
}

// config.json：字段和 Electron 版一模一样（两个版本可以来回切换）。不认识的字段原样留着。
internal sealed class Config
{
    public string downloadFolder = "";
    public string profilesRoot = "", chromePath = "", adsKey = "", adsUrl = "", bitUrl = "", bitKey = "", bitExe = "";
    public List<BitWs> bitWorkspaces = new();
    public Dictionary<string, string> notes = new();
    public List<AdsWs> adsWorkspaces = new();
    public List<string> nativeHidden = new();
    public List<string> adsHidden = new();
    public List<string> lastOpen = new();
    public bool? restoreOnStart = true;      // 用法：!== false
    public bool? adsServiceMode = false;     // 用法：=== true
    public List<string> ordinaryChrome = new();
    public Dictionary<string, string> aliases = new();
    public int adsListV;
    public string embedMode = "child";
    public string theme = "light";
    public double windowWidthDip, windowHeightDip;
    public bool windowMaximized;
    public string windowDisplay = "";
    public double windowLeftDip, windowTopDip;
    public Dictionary<string, WsIcon> icons = new();
    public List<Group> groups = new();
    public Dictionary<string, List<string>> sidebarOrder = new();
    public Dictionary<string, string> groupOf = new();
    public Dictionary<string, int> navTopH = new();
    public Dictionary<string, List<Pin>> pinnedTabs = new();
    public List<string> mutedBrowsers = new();
    public Dictionary<string, bool> autoLaunch = new();
    public Dictionary<string, string> bgModes;   // 可能没有（config.bgModes || {}）
    public bool? bgSaver;                        // !== false
    public string lastActive;
    public bool? compatDisplay;                  // === true
    public bool? roundWindow;                    // !== false
    public bool? ownBar;                         // !== false
    public bool? crmSync;                        // === false 才关
    public string adsExe;
    public int noticeVersion;                    // 看过的“使用须知”版本：0 = 新用户还没看过（第一次打开时弹出）
    public JsonObject extra = new();             // 不认识的字段

    static readonly HashSet<string> Known = new()
    {
        "windowWidthDip","windowHeightDip","windowMaximized","windowDisplay","windowLeftDip","windowTopDip",
        "downloadAccel","downloadFolder","profilesRoot","chromePath","adsKey","adsUrl","bitUrl","bitKey","bitExe","bitWorkspaces","notes","adsWorkspaces","adsHidden","nativeHidden","lastOpen",
        "restoreOnStart","adsServiceMode","ordinaryChrome","aliases","adsListV","embedMode","theme","icons","groups","sidebarOrder","groupOf",
        "navTopH","pinnedTabs","mutedBrowsers","autoLaunch","bgModes","bgSaver","lastActive","compatDisplay","roundWindow","ownBar","crmSync","adsExe","profileNotes","noticeVersion",
    };

    static bool? Tri(JsonNode n) => J.IsTrue(n) ? true : J.IsFalse(n) ? false : (bool?)null;
    static string Str(JsonObject c, string k, string def = "") => J.Has(c, k) && J.Get(c, k) != null ? (J.IsStr(J.Get(c, k)) ? J.Str(c, k) : J.Str(J.Get(c, k)) ?? def) : def;
    static Dictionary<string, string> StrMap(JsonNode n)
    {
        var d = new Dictionary<string, string>();
        if (n is JsonObject o) foreach (var (k, v) in o) if (v != null) d[k] = J.Str(v) ?? "";
        return d;
    }

    public static List<string> CleanMuted(JsonNode keys)
    {
        var r = new List<string>();
        foreach (var k in J.Items(keys)) { if (!J.IsStr(k)) continue; string s = J.Str(k); if (Regex.IsMatch(s, "^(chrome|ads|bit|signalDesktop):.+", RegexOptions.Singleline) && !r.Contains(s)) r.Add(s); }
        return r;
    }

    internal static bool Readable(JsonObject data)
    {
        try
        {
            foreach (var key in new[] { "lastOpen", "groups", "adsWorkspaces", "bitWorkspaces",
                "ordinaryChrome", "mutedBrowsers", "nativeHidden", "adsHidden" })
                if (data[key] != null && data[key] is not JsonArray) return false;
            foreach (var key in new[] { "aliases", "pinnedTabs", "groupOf", "autoLaunch", "sidebarOrder",
                "notes", "profileNotes", "bgModes", "icons", "navTopH" })
                if (data[key] != null && data[key] is not JsonObject) return false;
            J.Materialize(data);
            return true;
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or JsonException) { return false; }
    }

    public static Config Load(string path)
    {
        static JsonObject ReadObject(string file, bool backup = true)
        {
            if(!File.Exists(file))return null;
            try{
                var o = JsonNode.Parse(File.ReadAllText(file, new UTF8Encoding(false, true))) as JsonObject;
                return o != null && Readable(o) ? o : null;
            }
            catch (JsonException) { return null; }
            catch (DecoderFallbackException) { return null; }
            catch(IOException) when(backup){return null;}
            catch(UnauthorizedAccessException) when(backup){return null;}
        }
        var c=ReadObject(path, backup:false);
        if(c==null){
            c=ReadObject(path+".bak");
            string root=Path.GetDirectoryName(Path.GetFullPath(path))!;
            string snapshots=Path.Combine(root,"backups","daily");
            if(c==null){
                foreach(var file in Maint.ConfigSnapshots(snapshots).Take(32)){
                    c=ReadObject(file);
                    if(c!=null)break;
                }
            }
            if(File.Exists(path)){
                if(c==null)throw new InvalidDataException("设置格式不兼容，未找到可读取的备份。原文件未修改。");
                // 只有在损坏现场已保留后才能覆盖，空间不足时不丢失原件。
                File.Copy(path, path + ".unreadable-" + Guid.NewGuid().ToString("N"));
            }
            if(c!=null)DurableFile.WriteText(path,c.ToJsonString(),keepBak:false);
        }
        c ??= new JsonObject();
        var cfg = new Config();
        cfg.downloadFolder = Str(c, "downloadFolder");
        cfg.profilesRoot = Str(c, "profilesRoot"); cfg.chromePath = Str(c, "chromePath"); cfg.adsKey = Str(c, "adsKey"); cfg.adsUrl = Str(c, "adsUrl");
        cfg.bitUrl = Str(c, "bitUrl"); cfg.bitKey = Str(c, "bitKey"); cfg.bitExe = Str(c, "bitExe");
        cfg.adsExe = J.Has(c, "adsExe") ? Str(c, "adsExe", null) : null;
        cfg.lastActive = J.Has(c, "lastActive") ? Str(c, "lastActive", null) : null;
        cfg.restoreOnStart = J.Has(c, "restoreOnStart") ? (Tri(J.Get(c, "restoreOnStart")) ?? true) : true;
        cfg.adsServiceMode = J.Has(c, "adsServiceMode") ? (Tri(J.Get(c, "adsServiceMode")) ?? false) : false;
        cfg.bgSaver = Tri(J.Get(c, "bgSaver")); cfg.compatDisplay = Tri(J.Get(c, "compatDisplay"));
        cfg.roundWindow = Tri(J.Get(c, "roundWindow")); cfg.ownBar = Tri(J.Get(c, "ownBar")); cfg.crmSync = Tri(J.Get(c, "crmSync"));
        if (J.Get(c, "bgModes") is JsonObject bm) cfg.bgModes = StrMap(bm);
        // 使用须知：只给新用户自动弹。已经用过的（config.json 里已有设置）当作看过，需要时在设置里打开
        cfg.noticeVersion = J.IsNum(J.Get(c, "noticeVersion")) ? (int)J.Num(J.Get(c, "noticeVersion")) : (c.Count > 0 ? 1 : 0);

        foreach (var k in J.Items(J.Get(c, "ordinaryChrome"))) if (J.IsStr(k) && J.Str(k).StartsWith("chrome:", StringComparison.Ordinal) && !cfg.ordinaryChrome.Contains(J.Str(k))) cfg.ordinaryChrome.Add(J.Str(k));
        cfg.notes = StrMap(J.Get(c, "notes"));
        cfg.aliases = StrMap(J.Get(c, "aliases"));   // 自己起的显示名（按 key）
        // 旧版按分身名存的备注，搬到按 key 存
        if (J.Get(c, "profileNotes") is JsonObject pn)
            foreach (var (n, v) in pn) { string key = "chrome:" + n.ToLowerInvariant(); if (J.Truthy(v) && !cfg.notes.ContainsKey(key)) cfg.notes[key] = J.Str(v); }
        foreach (var b in J.Items(J.Get(c, "bitWorkspaces")))
            if (b is JsonObject && J.Truthy(J.Get(b, "id")))
                cfg.bitWorkspaces.Add(new BitWs { id = J.Str(J.Get(b, "id")), name = J.S(b, "name"), seq = J.Get(b, "seq") == null ? "" : J.Str(J.Get(b, "seq")), remark = J.S(b, "remark") });
        foreach (var h in J.Items(J.Get(c, "nativeHidden"))) if (J.IsStr(h)) cfg.nativeHidden.Add(J.Str(h));
        foreach (var h in J.Items(J.Get(c, "adsHidden"))) cfg.adsHidden.Add(J.Str(h) ?? "null");
        var lastOpenRaw = J.Items(J.Get(c, "lastOpen")).ToList();
        var ads = J.Items(J.Get(c, "adsWorkspaces")).ToList();
        cfg.adsListV = (int)J.N0(c, "adsListV");
        // 上一版把 AdsPower 里的环境全自动加进了列表：清掉，只留当时开着的，其余由用户自己选择添加
        if (cfg.adsListV != 3)
        {
            var open = new HashSet<string>(lastOpenRaw.Where(J.IsStr).Select(J.Str));
            ads = ads.Where(a => a is JsonObject && open.Contains("ads:" + J.Str(J.Get(a, "userId")))).ToList();
            cfg.adsListV = 3;
        }
        foreach (var a in ads)
            if (a is JsonObject && J.Truthy(J.Get(a, "userId")))
                cfg.adsWorkspaces.Add(new AdsWs { userId = J.Str(J.Get(a, "userId")), name = J.S(a, "name"), serial = J.Get(a, "serial") == null ? "" : J.Str(J.Get(a, "serial")) });
        // 兼容已保存的停靠选项，缺失或未识别的值按子窗口方式读取。
        cfg.embedMode = Str(c, "embedMode") == "dock" ? "dock" : "child";
        cfg.theme = Str(c, "theme") == "dark" ? "dark" : "light";
        cfg.windowWidthDip = J.N0(J.Get(c, "windowWidthDip"));
        cfg.windowHeightDip = J.N0(J.Get(c, "windowHeightDip"));
        cfg.windowDisplay = Str(c, "windowDisplay") ?? "";
        cfg.windowLeftDip = J.N0(J.Get(c, "windowLeftDip"));
        cfg.windowTopDip = J.N0(J.Get(c, "windowTopDip"));
        cfg.windowMaximized = J.IsTrue(J.Get(c, "windowMaximized"));
        if (J.Get(c, "icons") is JsonObject ic)
            foreach (var (k, v) in ic) if (v is JsonObject) cfg.icons[k] = new WsIcon { bg = J.S(v, "bg"), text = J.S(v, "text"), img = J.S(v, "img") };
        // 自定义分组：groups = [{ id, name }]，groupOf = { 工作区 key: 分组 id }
        foreach (var g in J.Items(J.Get(c, "groups")))
            if (g is JsonObject && J.Truthy(J.Get(g, "id")))
            {
                string name = J.Truthy(J.Get(g, "name")) ? J.Str(J.Get(g, "name")) : "未命名分组";
                cfg.groups.Add(new Group { id = J.Str(J.Get(g, "id")), name = name.Length > 30 ? name[..30] : name });
            }
        cfg.sidebarOrder = SidebarOrder.Clean(J.Get(c, "sidebarOrder"), cfg.groups);
        cfg.groupOf = StrMap(J.Get(c, "groupOf"));
        foreach (var k in cfg.groupOf.Keys.ToList()) if (!cfg.groups.Any(g => g.id == cfg.groupOf[k])) cfg.groupOf.Remove(k);
        // R45：量到的原生顶栏高度（物理像素），只留合理的数
        if (J.Get(c, "navTopH") is JsonObject nt)
            foreach (var (k, v) in nt) { if (!J.IsNum(v)) continue; double d = J.Num(v); if (d == Math.Floor(d) && d >= 10 && d <= 400) cfg.navTopH[k] = (int)d; }
        foreach (var k in lastOpenRaw) if (J.IsStr(k)) cfg.lastOpen.Add(J.Str(k));
        cfg.pinnedTabs = PinnedTabs.CleanGroups(J.Get(c, "pinnedTabs"));
        cfg.mutedBrowsers = CleanMuted(J.Get(c, "mutedBrowsers"));
        if (J.Get(c, "autoLaunch") is JsonObject al)
            foreach (var (k, v) in al) if (J.IsTrue(v) && Regex.IsMatch(k, "^(chrome|ads|bit|signalDesktop):")) cfg.autoLaunch[k] = true;

        foreach (var (k, v) in c) if (!Known.Contains(k)) cfg.extra[k] = v?.DeepClone();
        return cfg;
    }

    public JsonObject ToJson()
    {
        var o = new JsonObject
        {
            ["downloadFolder"] = downloadFolder, ["profilesRoot"] = profilesRoot, ["chromePath"] = chromePath, ["adsKey"] = adsKey, ["adsUrl"] = adsUrl,
            ["bitUrl"] = bitUrl, ["bitKey"] = bitKey, ["bitExe"] = bitExe,
            ["bitWorkspaces"] = J.Node(bitWorkspaces), ["notes"] = J.Node(notes), ["adsWorkspaces"] = J.Node(adsWorkspaces),
            ["nativeHidden"] = J.Node(nativeHidden), ["adsHidden"] = J.Node(adsHidden), ["lastOpen"] = J.Node(lastOpen),
            ["restoreOnStart"] = restoreOnStart, ["adsServiceMode"] = adsServiceMode,
        };
        foreach (var (k, v) in extra) o[k] = v?.DeepClone();
        o["ordinaryChrome"] = J.Node(ordinaryChrome);
        o["aliases"] = J.Node(aliases);
        o["adsListV"] = adsListV;
        o["embedMode"] = embedMode;
        o["theme"] = theme;
        o["noticeVersion"] = noticeVersion;
        o["windowWidthDip"] = windowWidthDip;
        o["windowHeightDip"] = windowHeightDip;
        o["windowDisplay"] = windowDisplay;
        o["windowLeftDip"] = windowLeftDip;
        o["windowTopDip"] = windowTopDip;
        o["windowMaximized"] = windowMaximized;
        o["icons"] = J.Node(icons);
        o["groups"] = J.Node(groups);
        o["sidebarOrder"] = J.Node(sidebarOrder);
        o["groupOf"] = J.Node(groupOf);
        o["navTopH"] = J.Node(navTopH);
        o["pinnedTabs"] = J.Node(pinnedTabs);
        o["mutedBrowsers"] = J.Node(mutedBrowsers);
        o["autoLaunch"] = J.Node(autoLaunch);
        if (bgModes != null) o["bgModes"] = J.Node(bgModes);
        if (bgSaver != null) o["bgSaver"] = bgSaver;
        if (lastActive != null) o["lastActive"] = lastActive;
        if (compatDisplay != null) o["compatDisplay"] = compatDisplay;
        if (roundWindow != null) o["roundWindow"] = roundWindow;
        if (ownBar != null) o["ownBar"] = ownBar;
        if (crmSync != null) o["crmSync"] = crmSync;
        if (adsExe != null) o["adsExe"] = adsExe;
        return o;
    }

    public string Serialize() => ToJson().ToJsonString(J.Pretty);
}
