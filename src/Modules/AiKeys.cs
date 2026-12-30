using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 指挥舱统一的 AI 密钥：在首页填一次，所有环境的网页翻译都能用（Signal 网页端见 SharedFile）。
// 保存：<程序目录>\ai-keys.json，Windows DPAPI 加密（只有这台电脑的这个 Windows 账号能解开）。
// 给网页翻译用的方式：补丁读自己的翻译设置时，指挥舱在返回的设置里“叠加”这些密钥（Overlay）；
// 补丁存设置时再把叠加进去的去掉（Strip），所以各环境自己的设置文件里不会多出一份，改了 / 删了统一的密钥马上处处生效。
// 记录格式和翻译补丁的“已保存的密钥”一样：{ id, provider, name, key, model, apiFormat, baseUrl, addressMode, authMode }
internal static class AiKeys
{
    public const string TranslateConfigPrefix = "gm:translate:chat-tr-all-v3:";
    const string IdPrefix = "commander-";
    static string FilePath => Path.Combine(Paths.ROOT, "ai-keys.json");
    static readonly object Gate = new();
    static byte[] cachedBytes;
    static List<JsonObject> cache;

    // 照翻译补丁的 customEndpoint：只接受公开的 HTTPS 域名
    internal static string CustomEndpoint(string baseUrl, string format, string model, string addressMode)
    {
        var u = new UriBuilder(new Uri(baseUrl.Trim(), UriKind.Absolute));
        string host = u.Uri.IdnHost.TrimEnd('.').Trim('[', ']').ToLowerInvariant();
        if (u.Scheme != "https" || !string.IsNullOrEmpty(u.Uri.UserInfo) || u.Uri.IsLoopback || u.Uri.HostNameType != UriHostNameType.Dns || !host.Contains('.') || host.EndsWith(".local") || host.EndsWith(".lan")
            || host.EndsWith(".internal") || host.EndsWith(".localhost") || System.Net.IPAddress.TryParse(host, out _))
            throw new ArgumentException("自定义接口须为公开的 HTTPS 域名");
        u.Fragment = "";
        string p = u.Path.TrimEnd('/');
        if (addressMode == "full" && format != "gemini") return u.Uri.ToString();
        string ending = format == "anthropic" ? "/messages" : "/chat/completions";
        if (format == "gemini")
        {
            if (System.Text.RegularExpressions.Regex.IsMatch(p, @":generateContent$")) p = System.Text.RegularExpressions.Regex.Replace(p, @"/[^/]+:generateContent$", "");
            else p = (p == "" ? "/v1beta" : p) + (p.EndsWith("/models") ? "" : "/models");
            if (!p.EndsWith("/models")) p += "/models";
            u.Path = p + "/" + Uri.EscapeDataString(model) + ":generateContent";
        }
        else if (!p.EndsWith(ending)) u.Path = (p == "" ? "/v1" : System.Text.RegularExpressions.Regex.IsMatch(p, @"/v\d+(beta)?$") ? p : p + "/v1") + ending;
        return u.Uri.ToString();
    }

    public static readonly string[] Providers = { "openai", "anthropic", "gemini", "deepseek", "openrouter", "groq", "together", "fireworks", "mistral", "venice", "deepl", "custom" };
    static readonly Regex CustomId = new("^custom:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$");

    public static List<JsonObject> All()
    {
        lock (Gate)
        {
            byte[] bytes = null;
            try
            {
                for (int attempt = 0; ; attempt++)
                try { bytes = File.ReadAllBytes(FilePath); break; }
                catch (FileNotFoundException) when (cache == null && !File.Exists(FilePath + ".bak"))
                {
                    return new List<JsonObject>(); // 首次使用
                }
                catch (IOException ex) when (attempt < 3 && (ex.HResult & 0xffff) is 32 or 33)
                { Thread.Sleep(30 << attempt); }
                // 缓存只复用同一份文件的解密结果。读失败不视为删除，更不能以旧备份重新启用已撤销的密钥。
                if (cache == null || !bytes.AsSpan().SequenceEqual(cachedBytes))
                {
                    if (JsonNode.Parse(SecureFile.Decode(bytes, out _)) is not JsonArray rows)
                        throw new InvalidDataException();
                    var list = new List<JsonObject>();
                    // 编辑、删除和覆盖配置都按编号定位。编号不唯一时不能决定哪条属于当前选择。
                    var ids = new HashSet<string>(StringComparer.Ordinal);
                    foreach (var row in rows)
                    {
                        if (row is not JsonObject record || !Valid(record) || !ids.Add(J.S(record, "id")))
                            throw new InvalidDataException();
                        list.Add(record);
                    }
                    cache = list;
                    cachedBytes = bytes;
                }
                return cache.Select(r => (JsonObject)r.DeepClone()).ToList();
            }
            catch (IOException ex) when (bytes == null && ex is not FileNotFoundException and not DirectoryNotFoundException) { throw; }
            catch (Exception e)
            {
                Log.Write("ai keys unreadable", e.GetType().Name);
                throw new InvalidDataException("无法读取 AI 密钥，已暂停写入。请检查原 Windows 账号及 ai-keys.json 文件。");
            }
        }
    }

    static bool Valid(JsonObject r)
    {
        string id = J.S(r, "id"), provider = J.S(r, "provider"), key = J.S(r, "key");
        if (!id.StartsWith(IdPrefix, StringComparison.Ordinal) || key.Length is 0 or > 4096 || key.Any(char.IsControl)) return false;
        return provider == "custom" ? J.S(r, "baseUrl") != "" && J.S(r, "model") != "" : Providers.Contains(provider);
    }

    static void Write(List<JsonObject> list)
    {
        var rows = new JsonArray(list.Select(r => (JsonNode)r.DeepClone()).ToArray());
        var bytes = SecureFile.Protect(rows.ToJsonString());
        DurableFile.Write(FilePath, bytes, keepBak: true);
        cachedBytes = bytes;
        cache = list;
        ResetProxyPool();
    }

    // 界面只拿到打码后的信息，拿不到密钥本身
    public static object Masked() => All().Select(r => new
    {
        id = J.S(r, "id"), provider = J.S(r, "provider"), name = J.S(r, "name"), model = J.S(r, "model"),
        proxyHost = J.S(r,"proxyHost"), proxyPort = J.S(r,"proxyPort"), proxyUser = J.S(r,"proxyUser"),
        quotaPath=J.S(r,"quotaPath"), quotaField=J.S(r,"quotaField"), quotaUnit=J.S(r,"quotaUnit"),
        hasProxyPassword = J.S(r,"proxyPassword") != "",
        baseUrl = J.S(r, "baseUrl"), apiFormat = J.S(r, "apiFormat"), mask = Mask(J.S(r, "key")),
    }).ToList();

    public static string Mask(string key) => key.Length > 8 ? "•••• " + key[^4..] : "••••••••";

    // 新增或修改（id 为空 = 新增；key 为空 = 不改密钥）
    public static string Save(JsonNode input)
    {
        lock (Gate) return SaveLocked(input);
    }

    static string SaveLocked(JsonNode input)
    {
        string provider = J.S(input, "provider"), id = J.S(input, "id");
        if (!Providers.Contains(provider)) throw new Exception("请选择 AI 服务");
        var list = All();
        var old = id == "" ? null : list.FirstOrDefault(r => J.S(r, "id") == id);
        if (id != "" && old == null) throw new Exception("这个密钥已经不在了，请刷新后再试");
        string key = J.S(input, "key").Trim();
        if (key == "" && old != null)
        {
            // 留空仅代表沿用原服务的密钥。表单显示的是掩码，改站时必须明确提供新凭据。
            if (provider != J.S(old, "provider") || (provider == "custom" &&
                (!Uri.TryCreate(J.S(old, "baseUrl"), UriKind.Absolute, out var previous) ||
                 !Uri.TryCreate(J.S(input, "baseUrl").Trim(), UriKind.Absolute, out var next) ||
                 previous.Scheme != next.Scheme || previous.Port != next.Port ||
                 !previous.IdnHost.Equals(next.IdnHost, StringComparison.OrdinalIgnoreCase))))
                throw new Exception("更换服务、域名或端口后，请重新填写 API Key");
            key = J.S(old, "key");
        }
        if (key.Length is 0 or > 4096 || key.Any(char.IsControl)) throw new Exception("请填写有效的 API Key");
        string name = J.S(input, "name").Trim();
        if (name.Length > 60) throw new Exception("名称最多 60 个字");
        if (provider == "deepl" && name == "") name = "DeepL";
        string model = provider == "deepl" ? "" : J.S(input, "model").Trim();
        if (model.Length > 200 || Regex.IsMatch(model, @"[\s\u0000-\u001f]") || model.Contains("://")) throw new Exception("模型名称无效");
        if (old == null)
        {
            do { id = IdPrefix + Guid.NewGuid().ToString("N")[..12]; }
            while (list.Any(r => J.S(r, "id") == id));
        }
        var record = new JsonObject
        {
            ["id"] = id,
            ["provider"] = provider, ["name"] = name == "" ? "常用密钥" : name, ["key"] = key, ["model"] = model,
            ["apiFormat"] = "chat", ["baseUrl"] = "", ["addressMode"] = "auto", ["authMode"] = "auto",
        };
        if (provider == "custom")
        {
            string format = J.S(input, "apiFormat");
            if (format is not ("chat" or "anthropic" or "gemini")) throw new Exception("请选择接口协议");
            if (model == "") throw new Exception("自定义接口要填写模型名称");
            string baseUrl = J.S(input, "baseUrl").Trim();
            CustomEndpoint(baseUrl, format, model, "auto");   // 地址不对会抛出说明
            record["apiFormat"] = format; record["baseUrl"] = baseUrl;
            AiBalance.Configure(record,input);
        }
        ApplyProxy(record,input,old);
        if (old != null) list[list.IndexOf(old)] = record; else list.Add(record);
        if (list.Count > 50) throw new Exception("最多保存 50 个密钥");
        Write(list);
        return J.S(record, "id");
    }

    internal static void ApplyProxy(JsonObject record,JsonNode input,JsonObject old)
    {
        string host = J.S(input,"proxyHost").Trim().Trim('[',']');
        if (host != "")
        {
            if (Uri.CheckHostName(host) == UriHostNameType.Unknown ||
                !int.TryParse(J.S(input,"proxyPort"),out int port) || port is <1 or >65535)
                throw new Exception("请检查 SOCKS5 主机和端口");
            string user=J.S(input,"proxyUser").Trim(), password=J.S(input,"proxyPassword");
            if (password=="" && old!=null && host==J.S(old,"proxyHost") && port.ToString()==J.S(old,"proxyPort") && user==J.S(old,"proxyUser"))
                password=J.S(old,"proxyPassword");
            if ((user=="") != (password=="") || Encoding.UTF8.GetByteCount(user)>255 || Encoding.UTF8.GetByteCount(password)>255)
                throw new Exception("代理账号和密码请同时填写或同时留空，每项最多 255 字节");
            record["proxyHost"]=host; record["proxyPort"]=port.ToString();
            record["proxyUser"]=user; record["proxyPassword"]=password;
        }
    }

    // 仅匹配请求实际使用的密钥，绝不改变全局代理。禁用重定向以免带出认证头。
    internal static System.Net.Http.HttpClient ProxyFor(System.Net.Http.HttpRequestMessage req)
    {
        if(req.RequestUri.IsLoopback) return null;
        var keys = new HashSet<string>(StringComparer.Ordinal);
        // Include a custom route even when its authentication mode suppresses wire headers.
        if(req.Options.TryGetValue(SignalBridge.BridgeTranslation.CustomRouteKey,out var routeKey)) keys.Add(routeKey);
        foreach(var header in new[]{"Authorization","x-api-key","x-goog-api-key","api-key"})
            if(req.Headers.TryGetValues(header,out var values))
                foreach(string value in values) keys.Add(value[(value.IndexOf(' ')+1)..].Trim());
        foreach(string pair in req.RequestUri.Query.TrimStart('?').Split('&'))
            if(pair.StartsWith("key=",StringComparison.Ordinal)) keys.Add(Uri.UnescapeDataString(pair[4..]));
        if(keys.Count==0)return null;
        string host = req.RequestUri.IdnHost.ToLowerInvariant();
        string provider = host switch
        {
            "api.deepl.com" or "api-free.deepl.com" => "deepl",
            "api.venice.ai" => "venice",
            "api.openai.com" => "openai",
            "api.anthropic.com" => "anthropic",
            "generativelanguage.googleapis.com" => "gemini",
            "api.deepseek.com" => "deepseek",
            "openrouter.ai" => "openrouter",
            "api.groq.com" => "groq",
            "api.together.xyz" => "together",
            "api.fireworks.ai" => "fireworks",
            "api.mistral.ai" => "mistral",
            _ => null
        };
        var candidates = All().Where(r => keys.Contains(J.S(r,"key"))).ToList();
        var matches = candidates.Where(r => J.S(r,"provider") == "custom"
            ? Uri.TryCreate(J.S(r,"baseUrl"), UriKind.Absolute, out var url) &&
              url.IdnHost.Equals(host, StringComparison.OrdinalIgnoreCase)
            : J.S(r,"provider") == provider).ToList();
        if(!matches.Any(r=>J.S(r,"proxyHost")!=""))return null;
        if(matches.Select(r => (J.S(r,"proxyHost"), J.S(r,"proxyPort"), J.S(r,"proxyUser"), J.S(r,"proxyPassword"))).Distinct().Count()!=1)
            throw new InvalidOperationException("同一目标的密钥配置了不同代理，请检查重复记录");
        return ChannelProxy(matches[0]);
    }
    // A request owns its HttpClient (timeouts and response limits vary by caller).
    // Only the transport is shared. Retiring a route never aborts another active request.
    sealed class ProxyRoute(System.Net.Http.SocketsHttpHandler handler)
    {
        internal readonly System.Net.Http.SocketsHttpHandler Handler = handler;
        internal int Active;
        internal bool Retired;
        internal void Retire()
        {
            Retired = true;
            if (Active == 0) Handler.Dispose();
        }
    }
    static readonly Dictionary<string, ProxyRoute> proxyPool = new();
    static void ResetProxyPool()
    {
        lock (proxyPool)
        {
            foreach (var route in proxyPool.Values) route.Retire();
            proxyPool.Clear();
        }
    }
    sealed class ProxyClient(ProxyRoute route) : System.Net.Http.HttpClient(route.Handler, disposeHandler:false), SignalBridge.ISocksRoute
    {
        System.Net.WebProxy SignalBridge.ISocksRoute.Proxy => (System.Net.WebProxy)route.Handler.Proxy;
        int released;
        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            if (!disposing || Interlocked.Exchange(ref released,1) != 0) return;
            lock (proxyPool)
                if (--route.Active == 0 && route.Retired) route.Handler.Dispose();
        }
    }

    internal static System.Net.Http.HttpClient ChannelProxy(JsonObject row)
    {
        if (J.S(row,"proxyHost")=="") return null;
        var scope = new[]{"id","provider","baseUrl","key","proxyHost","proxyPort","proxyUser","proxyPassword"}.Select(k=>J.S(row,k));
        var id = Convert.ToHexString(SHA256.HashData(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(scope.ToArray())));
        lock (proxyPool)
        {
            if (!proxyPool.TryGetValue(id,out var route))
            {
                var proxy=new System.Net.WebProxy(new UriBuilder("socks5",J.S(row,"proxyHost"),int.Parse(J.S(row,"proxyPort"))).Uri);
                if(J.S(row,"proxyUser")!="") proxy.Credentials=new System.Net.NetworkCredential(J.S(row,"proxyUser"),J.S(row,"proxyPassword"));
                route = new ProxyRoute(new System.Net.Http.SocketsHttpHandler {
                    Proxy=proxy, UseProxy=true, UseCookies=false, AllowAutoRedirect=false,
                    PooledConnectionLifetime=TimeSpan.FromMinutes(5), PooledConnectionIdleTimeout=TimeSpan.FromMinutes(1),
                    EnableMultipleHttp2Connections = true,
                    KeepAlivePingPolicy = System.Net.Http.HttpKeepAlivePingPolicy.WithActiveRequests,
                    KeepAlivePingDelay = TimeSpan.FromSeconds(30),
                    KeepAlivePingTimeout = TimeSpan.FromSeconds(10),
                    AutomaticDecompression=System.Net.DecompressionMethods.All
                });
                if (proxyPool.Count>=50)
                {
                    var first=proxyPool.FirstOrDefault(pair => pair.Value.Active == 0);
                    if (first.Key == null) { route.Retired = true; }
                    else
                    {
                        proxyPool.Remove(first.Key);
                        first.Value.Retire();
                    }
                }
                if (!route.Retired) proxyPool.Add(id, route);
            }
            route.Active++;
            return new ProxyClient(route) { Timeout=TimeSpan.FromMinutes(6),MaxResponseContentBufferSize=16*1024*1024 };
        }
    }

    public static void Remove(string id)
    {
        lock (Gate)
        {
            var list = All();
            if (list.RemoveAll(r => J.S(r, "id") == id) > 0) Write(list);
        }
    }

    // 把各环境翻译设置里已经填过的密钥收集过来（只加没有的，不动原来的）
    public static int ImportFromEnvironments()
    {
        lock (Gate)
        {
            var list = All();
            var known = new HashSet<string>(list.Select(r => J.S(r, "provider") + "\n" + J.S(r, "key")));
            int added = 0;
            foreach (var cfg in PatchStore.ReadAll(TranslateConfigPrefix))
            {
                var node = cfg is JsonValue v && v.TryGetValue<string>(out var s) ? J.Parse(s) : cfg;
                var profiles = J.Get(node, "profiles") as JsonObject;
                var found = new List<(string provider, string name, string key, string model, JsonNode profile)>();
                if (J.Get(node, "savedKeys") is JsonArray rows)
                    foreach (var r in rows) { string p = J.S(r, "provider"); found.Add((p, J.S(r, "name"), J.S(r, "key"), J.S(r, "model"), p.StartsWith("custom:") ? J.Get(profiles, p) : null)); }
                if (profiles != null)
                    foreach (var (p, prof) in profiles) found.Add((p, "", J.S(prof, "key"), J.S(prof, "model"), prof));
                foreach (var f in found)
                {
                    string key = (f.key ?? "").Trim();
                    if (key == "") continue;
                    bool custom = f.provider.StartsWith("custom:");
                    string provider = custom ? "custom" : f.provider;
                    string identity = provider + "\n" + key;
                    if (!Providers.Contains(provider) || known.Contains(identity)) continue;
                    var input = new JsonObject { ["provider"] = provider, ["name"] = custom ? J.S(f.profile, "name") : f.name == "" ? "从翻译设置导入" : f.name, ["key"] = key, ["model"] = f.model };
                    if (custom) { input["apiFormat"] = J.S(f.profile, "apiFormat"); input["baseUrl"] = J.S(f.profile, "baseUrl"); }
                    // 旧选项可能已失效，同一密钥的后续有效配置仍应有机会导入。
                    try { Save(input); known.Add(identity); added++; }
                    catch (Exception e) { Log.Write("ai key import failed", provider, e.GetType().Name); }
                }
            }
            return added;
        }
    }

    // 统一密钥在翻译设置里的样子：自定义接口用一个固定的 custom:<uuid> 通道（由统一密钥的 id 算出来，每次一样）
    internal static string ProfileId(JsonObject r)
    {
        if (J.S(r, "provider") != "custom") return J.S(r, "provider");
        var h = SHA256.HashData(Encoding.UTF8.GetBytes(J.S(r, "id"))).AsSpan(0, 16).ToArray();
        string x = Convert.ToHexString(h).ToLowerInvariant();
        return $"custom:{x[..8]}-{x[8..12]}-{x[12..16]}-{x[16..20]}-{x[20..32]}";
    }

    // 读：把统一密钥叠加到环境自己的翻译设置上（不改存着的那份）
    // Signal 网页端的“统一通道库”里放的样子（name 最多 60 字）
    internal static JsonObject LibraryProfile(JsonObject g)
    {
        string name = J.S(g, "name");
        if (J.S(g,"provider")!="custom" && name=="常用密钥") name="";
        bool custom = J.S(g, "provider") == "custom";
        return new JsonObject
        {
            ["globalKeyId"] = J.S(g,"id"),
            ["name"] = name.Length > 60 ? name[..60] : name, ["key"] = J.S(g, "key"), ["model"] = J.S(g, "model"),
            ["apiFormat"] = custom ? J.S(g, "apiFormat") : "chat", ["baseUrl"] = custom ? J.S(g, "baseUrl") : "",
            ["addressMode"] = "auto", ["authMode"] = "auto",
        };
    }

    // One built-in profile per provider. Prefer the explicitly selected record
    // while keeping the original order for all other saved keys.
    internal static List<JsonObject> TranslationKeys()
    {
        var keys = All().Where(k => !string.IsNullOrWhiteSpace(J.S(k,"key"))).ToList();
        if (Core.config?.extra?["globalChannel"] is not JsonObject remembered) return keys;
        var preferred = new HashSet<string>(new[]{"draft","bubble","reverse"}.Select(l => J.S(remembered,l)));
        return keys.OrderByDescending(g => preferred.Contains(J.S(g,"id"))).ToList();
    }

    public static JsonNode Overlay(JsonNode stored)
    {
        if (stored is not JsonObject cfg) return stored;
        var globals = TranslationKeys();
        if (cfg["savedKeys"] is JsonArray old && old.Any(r => J.S(r,"id").StartsWith(IdPrefix,StringComparison.Ordinal)))
            cfg = (JsonObject)Strip(cfg, null);
        if (globals.Count == 0) return cfg;
        var o = (JsonObject)cfg.DeepClone();
        var saved = J.Get(o, "savedKeys") as JsonArray ?? new JsonArray();
        var keep = saved.Where(r => !J.S(r, "id").StartsWith(IdPrefix, StringComparison.Ordinal)).Select(r => r.DeepClone()).ToList();
        var profiles = J.Get(o, "profiles") as JsonObject ?? new JsonObject();
        var applied = new HashSet<string>();
        foreach (var g in globals)
        {
            string pid = ProfileId(g);
            keep.Add(new JsonObject
            {
                ["id"] = J.S(g, "id"), ["provider"] = pid, ["name"] = J.S(LibraryProfile(g), "name"), ["key"] = J.S(g, "key"), ["model"] = J.S(g, "model"),
                ["apiFormat"] = J.S(g, "apiFormat"), ["baseUrl"] = J.S(g, "baseUrl"), ["addressMode"] = "auto", ["authMode"] = "auto",
            });
            // TranslationKeys orders the selected record first. Keep all saved options.
            if (applied.Add(pid))
            {
                profiles[pid] = LibraryProfile(g);
            }
        }
        o["savedKeys"] = new JsonArray(keep.ToArray());
        o["profiles"] = profiles;
        return o;
    }

    // 存：把叠加进去的去掉。previous = 环境里原来存着的那份（叠加之前）
    public static JsonNode Strip(JsonNode incoming, JsonNode previous)
    {
        if (incoming is not JsonObject cfg) return incoming;
        var globals = All();
        // A page may still have the previous overlay after the user changes or
        // deletes a key. Use that snapshot solely for redaction, never for use.
        var snapshotKeys = new HashSet<(string Provider, string Key)>();
        if (cfg["savedKeys"] is JsonArray snapshot)
            foreach (var r in snapshot.OfType<JsonObject>())
            {
                string id=J.S(r,"id"), pid=J.S(r,"provider");
                if (!id.StartsWith(IdPrefix,StringComparison.Ordinal) || J.S(r,"key")=="") continue;
                var old=(JsonObject)r.DeepClone();
                if (CustomId.IsMatch(pid)) old["provider"]="custom";
                if (ProfileId(old)!=pid || (!Providers.Contains(pid) && !CustomId.IsMatch(pid))) continue;
                globals.Add(old);
                snapshotKeys.Add((pid, J.S(r, "key")));
            }
        if (globals.Count == 0 && cfg["savedKeys"] is not JsonArray) return incoming;
        var o = (JsonObject)cfg.DeepClone();
        if (J.Get(o, "savedKeys") is JsonArray saved)
            o["savedKeys"] = new JsonArray(saved.Where(r => !J.S(r, "id").StartsWith(IdPrefix, StringComparison.Ordinal)).Select(r => r.DeepClone()).ToArray());
        var before = J.Get(previous, "profiles") as JsonObject;
        if (J.Get(o, "profiles") is JsonObject profiles)
        {
            foreach (var (pid, p) in profiles.ToList())
            {
                // Restore the independent profile even after rotation or a late save.
                string origin = J.S(p,"globalKeyId");
                if (!origin.StartsWith(IdPrefix, StringComparison.Ordinal) &&
                    (J.S(before?[pid], "key") == J.S(p, "key") || !snapshotKeys.Contains((pid, J.S(p, "key"))))) continue;
                if (J.S(p,"key") == "" || !globals.Any(g => ProfileId(g) == pid && J.S(g,"key") == J.S(p,"key")))
                {
                    (p as JsonObject)?.Remove("globalKeyId");
                    continue;
                }
                if (before?[pid] is JsonObject original) profiles[pid] = original.DeepClone();
                else profiles.Remove(pid);
            }
        }
        return o;
    }
}
