using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell;

// Home keys supersede local profiles. Only remove unchanged profiles previously synced by us.
// 记录放进去的是哪些（只存密钥的指纹，不存密钥）：<程序目录>\ai-keys-signal.json
internal static partial class Core
{
    static readonly SemaphoreSlim signalKeysGate = new(1, 1);
    static string signalKeysRecord => Path.Combine(ROOT, "ai-keys-signal.json");
    static string keyPrint(string key) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("bt-signal-key|" + key)))[..24];

    static async Task<JsonNode> signalLibrary(object request)
    {
        var headers = new Dictionary<string, string> { ["Origin"] = "http://127.0.0.1:7790", ["X-Beyond-Channels"] = "1", ["Content-Type"] = "application/json; charset=utf-8" };
        var res = await fetch("http://127.0.0.1:7790/api/bt-translation-library", "POST", 15000, headers, J.Stringify(request));
        return ParseSignalLibrary(res.status,res.body);
    }

    static JsonNode ParseSignalLibrary(int status,string body)
    {
        // SignalPanel unwraps the node response before writing HTTP. Older panels can wrap it.
        var v=J.Parse(body?.TrimStart('\uFEFF'));
        if(status<200||status>=300||v is not JsonObject envelope||envelope.ContainsKey("error"))
            throw new Exception("统一通道库请求失败 "+status);
        var data=envelope.ContainsKey("ok") ? (J.IsTrue(envelope["ok"])?envelope["value"]:null) : v;
        if(data is not JsonObject obj||J.N0(obj,"version")!=1||obj["revision"]==null||obj["items"] is not JsonArray)
            throw new Exception("统一通道库响应格式无效，原数据已保留");
        return data;
    }

    // 保存时面板可能未启动，等现有健康检查确认它上线再补同步。
    internal static void AttachSignalChoices(JsonObject library)
    {
        try{
            // A legacy pending edit must not overwrite a successfully synced home key.
            var managed = AiKeys.TranslationKeys().DistinctBy(AiKeys.ProfileId)
                .Where(k => J.S(k,"proxyHost")=="").ToDictionary(AiKeys.ProfileId);
            var synced = new JsonArray();
            foreach (var row in J.Items(library["items"]))
                if (managed.TryGetValue(J.S(row,"id"), out var home) && J.S(row["profile"],"key")==J.S(home,"key"))
                    synced.Add(J.S(row,"id"));
            library["commanderProfiles"] = synced;
            if(!File.Exists(Paths.CONFIG_PATH)||J.Parse(File.ReadAllText(Paths.CONFIG_PATH))?["signalTranslationApply"] is not JsonObject choices)return;
            var fields=new JsonObject();
            foreach(var name in new[]{"draft","bubble","reverse","lang","tone","translationContext","sendMode"}){
                if(choices[name] is not JsonObject item||!Guid.TryParseExact(J.S(item,"revision"),"N",out _))continue;
                var selected=J.S(item,"value");
                if(name is "draft" or "bubble" or "reverse"){
                    if(selected=="edge")selected="local";
                    else if(selected is not ("google" or "hymt")){
                        managed.TryGetValue(selected, out var key);
                        if(key==null||J.S(key,"id")!=J.S(item,"source")||!synced.Any(id=>J.Str(id)==selected))continue;
                    }
                }
                fields[name]=new JsonObject{["revision"]=J.S(item,"revision"),["value"]=name=="translationContext"?item["value"].DeepClone():JsonValue.Create(selected)};
            }
            library["commanderChoices"]=fields;
        }catch{ /* A missing/incomplete host configuration must not break local profiles. */ }
    }
    static (JsonArray Changes, JsonObject Fingerprints) SignalKeyPlan(JsonNode lib, JsonObject mine, List<JsonObject> globals)
    {
        var items = new Dictionary<string, JsonNode>();
        foreach (var item in J.Items(J.Get(lib, "items")))
        {
            string id = J.S(item, "id");
            if (!string.IsNullOrWhiteSpace(id)) items[id] = item;
        }
        var want = new Dictionary<string, JsonObject>();
        // Keep proxy-bound profiles out of the shared library. Older standalone bridges
        // cannot apply per-key routes. Locally configured keys resolve their own transport.
        foreach (var g in globals.DistinctBy(AiKeys.ProfileId))
            if (J.S(g,"proxyHost")=="") want[AiKeys.ProfileId(g)] = AiKeys.LibraryProfile(g);
        var changes = new JsonArray(); var next = new JsonObject();
        foreach (var (id, profile) in want)
        {
            items.TryGetValue(id, out var cur);
            next[id] = keyPrint(J.S(profile, "key"));
            if (cur != null)
            {
                // The source marker belongs to the browser overlay, not the panel schema.
                var stored = (JsonObject)profile.DeepClone();
                stored.Remove("globalKeyId");
                if (JsonNode.DeepEquals(J.Get(cur, "profile"), stored)) continue;
            }
            changes.Add(new JsonObject { ["id"] = id, ["baseRevision"] = cur == null ? 0 : (long)J.Num(J.Get(cur, "revision")), ["profile"] = profile });
        }
        foreach (var (id, print) in mine)
        {
            if (want.ContainsKey(id) || !items.TryGetValue(id, out var cur)) continue;
            if (J.S(J.Get(cur, "profile"), "key") is var k && k != "" && keyPrint(k) == J.Str(print))
                changes.Add(new JsonObject { ["id"] = id, ["baseRevision"] = (long)J.Num(J.Get(cur, "revision")), ["profile"] = null });
        }
        return (changes, next);
    }

    static long retrySignalKeysAt;
    static async Task syncSignalKeys(string why)
    {
        retrySignalKeysAt = Now + 30000;
        if (!await portOpen(7790)) return;
        await signalKeysGate.WaitAsync();
        try
        {
            var mine = (J.Parse(File.Exists(signalKeysRecord) ? File.ReadAllText(signalKeysRecord) : "") as JsonObject) ?? new JsonObject();
            if (mine.Count > 0 && !File.Exists(Path.Combine(ROOT, "ai-keys.json"))) return;
            var globals = AiKeys.TranslationKeys();
            var lib = await signalLibrary(new { op = "read" });
            var (changes,next) = SignalKeyPlan(lib, mine, globals);
            foreach (var change in changes)
                (change?["profile"] as JsonObject)?.Remove("globalKeyId");
            if (changes.Count > 0) await signalLibrary(new JsonObject { ["op"] = "mutate", ["changes"] = changes });
            if (!File.Exists(signalKeysRecord) || !JsonNode.DeepEquals(mine,next))
                DurableFile.Write(signalKeysRecord, Encoding.UTF8.GetBytes(next.ToJsonString()));
            retrySignalKeysAt = 0;
            if (changes.Count > 0) log("signal keys synced", why, changes.Count);
        }
        catch (Exception e) { log("signal keys sync failed", why, e.Message); }
        finally { signalKeysGate.Release(); }
    }
}
