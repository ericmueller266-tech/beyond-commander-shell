using System.Text.Json.Nodes;

namespace BeyondShell;

// Application settings are shared only through the owning environment.
internal static partial class Core
{
    static PatchStore store(string key)
    {
        if (string.IsNullOrEmpty(key)) throw new Exception("还不知道这个网页属于哪个环境，请稍后再试");
        return PatchStore.For(key);
    }

    // 全局翻译通道的来源（微软 / 谷歌 / 本机混元，或者首页 AI 密钥里的一把）→ 翻译设置里的通道名；密钥删了返回 null
    static string globalChannelProvider(string source) => source switch
    {
        "" => null,
        "edge" or "google" or "hymt" => source,
        _ => AiKeys.All().FirstOrDefault(r => J.S(r, "id") == source) is JsonObject g ? AiKeys.ProfileId(g) : null,
    };
    // 全局翻译设置：界面传来的选择 → 要写进翻译设置的值（顶层），以及每个聊天单独存的那几项（perChat）。
    // 只认白名单里的字段和取值；空字符串 = 这一项不统一。
    static readonly HashSet<string> GT_LANGS = new(StringComparer.Ordinal) { "en", "zh-CN", "ja", "ko", "yue", "es", "fr", "de", "pt", "ru", "it", "nl", "pl", "tr", "ar", "id", "vi", "th", "ms", "hi", "tl", "da","sv","fi","el","ga","cs","sk","hu","ro","bg","hr","sl","et","lv","lt","mt","uk","be","no","se","is","sr","bs","cnr","mk","sq","lb","rm","ca","la","cy","eu","gl","gd","fo","hy","ka","az","kk" };
    static Dictionary<string, JsonNode> globalTranslationValues(JsonObject o, out Dictionary<string, JsonNode> perChat, bool restore = false)
    {
        var top = new Dictionary<string, JsonNode>();
        perChat = new Dictionary<string, JsonNode>();
        string str(string f) => J.Str(J.Get(o, f)) ?? "";
        var selected = new Dictionary<string,string>();
        foreach (var l in new[] { "draft", "bubble", "reverse" })
        {
            if (str(l) == "") continue;
            string p = globalChannelProvider(str(l));
            if (p==null) {
                if (restore) continue;
                throw new Exception("选的通道已经不在了（密钥可能被删了），请重新选择。");
            }
            if (!restore && selected.TryGetValue(p,out string other) && other!=str(l))
                throw new Exception("同一服务商的输入、消息和回翻共用一份配置，请选择同一把密钥。");
            selected[p]=str(l);
            top[l] = p; perChat[l] = p;
        }
        if (str("lang") != "") { if (!GT_LANGS.Contains(str("lang"))) throw new Exception("对方语言无效"); top["lang"] = str("lang"); perChat["lang"] = str("lang"); }
        if (str("tone") != "") { if (str("tone") is not ("custom" or "natural" or "formal" or "faithful")) throw new Exception("语气无效"); top["tone"] = str("tone"); perChat["tone"] = str("tone"); }
        if (str("translationContext") != "") { if (!int.TryParse(str("translationContext"), out var n) || n < 0 || n > 12) throw new Exception("上下文条数无效"); top["translationContext"] = n; perChat["translationContext"] = n; }
        if (str("context") != "") { if (!int.TryParse(str("context"), out var n) || n < 0 || n > 8) throw new Exception("智能回复参考条数无效"); top["context"] = n; }
        if (str("sendMode") != "") { if (str("sendMode") is not ("shortcut" or "quick" or "direct" or "strict")) throw new Exception("发送方式无效"); top["sendMode"] = str("sendMode"); }
        if (str("livePreview") != "") top["livePreview"] = str("livePreview") == "on";
        if (str("groupTranslate") != "") top["groupTranslate"] = str("groupTranslate") == "on";
        if (str("previewPaid") != "") top["previewPaid"] = str("previewPaid") == "on";
        if (str("fontSize") != "") { if (!int.TryParse(str("fontSize"), out var n) || n < 11 || n > 20) throw new Exception("译文字号无效"); top["fontSize"] = n; }
        return top;
    }
    static JsonObject withSharedKeys(JsonObject items, IEnumerable<string> requested)
    {
        foreach (var name in requested)
            if (name != null && name.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal) && !items.ContainsKey(name))
            {
                var first = new JsonObject();
                // 设过全局翻译设置：新环境第一次打开就用它（聊天里的默认值从这些顶层设置来）
                bool lanesSet = false;
                if (config?.extra != null && J.Get(config.extra, "globalChannel") is JsonObject gc)
                    try { foreach (var (f, val) in globalTranslationValues(gc, out _, true)) { first[f] = val.DeepClone(); lanesSet = true; } } catch { }
                if (lanesSet || AiKeys.All().Count>0) items[name] = first;
            }
        foreach (var (k, value) in items.ToList())
            if (k.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal)) items[k] = AiKeys.Overlay(value)?.DeepClone();
        return items;
    }

    // 统一的 AI 密钥改了：所有打开着的补丁网页马上拿到叠加后的新设置
    static void refreshSharedKeys()
    {
        foreach (var env in patchPages.Concat(sdLinks.Values).Select(p => envKeyFor(p.cdp)).Where(k => !string.IsNullOrEmpty(k)).Distinct().ToList())
        {
            // 仅通知。每页只读取自己的设置，新网页尚无持久化条目时也能刷新。
            broadcastStorage(env, new JsonObject { ["commander:keys"] = new JsonObject { ["newValue"] = Now } });
        }
    }

    static async Task<bool> DeliverSettings(string key, JsonObject changes)
    {
        if(changes.Count==0)return true;
        var expr=StorageEvent(changes);
        var pages=patchPages.Concat(sdLinks.Values).Distinct().Where(p=>p.ctx>0&&!p.green&&envKeyFor(p.cdp)==key).ToArray();
        async Task<bool> Deliver(PatchPage p)
        {
            int ctx=p.ctx;var connection=p.cdp;var session=p.sid;
            long revision=++p.settingsRevision;
            bool Current()=>!quitting&&!connection.Closed&&p.cdp==connection&&p.sid==session&&p.ctx==ctx&&
                !p.green&&(patchPages.Contains(p)||sdLinks.ContainsValue(p))&&envKeyFor(connection)==key&&
                p.settingsRevision==revision;
            for(int attempt=0;attempt<3;attempt++){
                if(attempt>0)await Task.Delay(250*attempt);
                if(!Current())return false;
                try{
                    var reply=await patchEval(p,expr,1800);
                    if(J.IsTrue(J.At(reply,"result","value"))&&Current())return true;
                }catch(Exception){ }
            }
            log("settings page did not acknowledge");
            return false;
        }
        return (await Task.WhenAll(pages.Select(Deliver))).All(ok=>ok);
    }

    static string StorageEvent(JsonObject changes)
    {
        foreach (var (k, change) in changes.ToList())
            if (k.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal) && change is JsonObject c)
                foreach (var side in new[] { "newValue", "oldValue" })
                    if (c[side] != null) c[side] = AiKeys.Overlay(c[side])?.DeepClone();
        return "__btEvent('storage'," + changes.ToJsonString() + ")";
    }

    // 只有气泡缓存和清空代次按站点订阅。混合写入、共享设置和工作台仍按环境投递。
    static string BubbleEventOrigin(JsonObject changes)
    {
        const string cache = "gm:translate:chat-tr-bubble-cache:", epoch = "bt:cache:epoch:";
        string origin = null;
        foreach (var (key, _) in changes)
        {
            string site = key.StartsWith(cache, StringComparison.Ordinal) ? key[cache.Length..] :
                key.StartsWith(epoch, StringComparison.Ordinal) ? key[epoch.Length..] : null;
            if (site == null || !site.StartsWith("https://", StringComparison.Ordinal) ||
                (origin != null && origin != site)) return null;
            origin = site;
        }
        return origin;
    }

    static void broadcastStorage(string key, JsonObject changes)
    {
        if (changes == null || changes.Count == 0) return;
        bool settings=changes.Any(x=>x.Key.StartsWith(AiKeys.TranslateConfigPrefix,StringComparison.Ordinal));
        string origin=BubbleEventOrigin(changes), expr=null;
        foreach (var p in patchPages.Concat(sdLinks.Values).ToList())
            if (p.ctx > 0 && envKeyFor(p.cdp) == key)
            {
                if (origin != null && p.chat && !string.IsNullOrEmpty(p.origin) &&
                    p.origin != PAGE_HOST && p.origin != origin) continue;
                expr ??= StorageEvent(changes);
                if(settings)p.settingsRevision++;
                Js.Fire(Js.Catch(p.cdp.Send("Runtime.evaluate", new { contextId = p.ctx, expression = expr }, 15000, p.sid)));
            }
    }
}
