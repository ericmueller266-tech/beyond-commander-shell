using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

// Per bridge. Never reuse a request, its authorization header or its text across providers.
internal sealed partial class BridgeTranslation(HttpClient transport = null, Action<CancellationTokenSource,int> scheduleDeadline = null)
{
    static readonly HttpClient Remote = new(new SocketsHttpHandler {
        Proxy = CurrentSystemProxy.Create(), UseCookies = false, AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        AutomaticDecompression = DecompressionMethods.All,
        PooledConnectionIdleTimeout = TimeSpan.FromMinutes(2),
        EnableMultipleHttp2Connections = true,
        KeepAlivePingPolicy = System.Net.Http.HttpKeepAlivePingPolicy.WithActiveRequests,
        KeepAlivePingDelay = TimeSpan.FromSeconds(30),
        KeepAlivePingTimeout = TimeSpan.FromSeconds(10),
    }) { Timeout = Timeout.InfiniteTimeSpan };
    static readonly string[] Languages = ["en","ja","ko","es","fr","de","pt","ru","zh-CN","it","nl","pl","tr","ar","id","vi","th","ms","hi","tl","da","sv","fi","el","ga","cs","sk","hu","ro","bg","hr","sl","et","lv","lt","mt","uk","be","no","se","is","sr","bs","cnr","mk","sq","lb","rm","ca","la","cy","eu","gl","gd","fo","hy","ka","az","kk"];
    const string Invalid = "翻译参数无效";
    const string Empty = "服务未返回有效译文，原文已保留";
    const string Hint = "原文已保留。可以重试，或在翻译设置里换一个通道。";
    volatile bool deepLBaseOnly;
    sealed class Failure(string reason, double? retry = null) : Exception(reason)
    {
        public double? Retry => retry;
    }

    static bool Chinese(string text)
    {
        if (Regex.IsMatch(text, "[぀-ヿㇰ-ㇿ가-힯ᄀ-ᇿ㄰-㆏]")) return false;
        int han = Regex.Count(text, "[㐀-䶿一-鿿豈-﫿]");
        if (han == 0) return false;
        int latin = Regex.Count(text, "[A-Za-zÀ-ɏ]+");
        if (latin == 0) return true;
        return Regex.IsMatch(text, "[的了吗呢吧啊呀嘛是在我你他她们这那个不没有就都也很要会能把被给让到哦嗯]")
            ? han * 1.2 >= latin : latin <= 1 && han * .6 >= latin;
    }

    static string Field(JsonObject input, string key, string fallback = "") =>
        !input.ContainsKey(key) ? fallback : IsString(input[key], out string s) ? s : throw new Failure(Invalid);

    public async Task<BridgeReply> Post(Stream body, CancellationToken ct, TranslationVault vault = null)
    {
        var trail = new JsonArray();
        string provider = "通道";
        bool started = false;
        BridgeReply Error(string message, double? retry = null)
        {
            if (trail.Count == 0) trail.Add(provider + "：" + message);
            var result = new JsonObject { ["error"] = message, ["trail"] = trail };
            if (retry.HasValue)
            {
                result["code"] = "translation-rate-limit";
                result["retryAfter"] = retry.Value;
            }
            return new(retry.HasValue ? 429 : 400, result);
        }
        try
        {
            if (await BridgeWriteApi.ReadBody(body, 256 * 1024, ct) is not JsonObject input) throw new Failure(Invalid);
            string requested = Field(input, "provider");
            bool custom = requested.StartsWith("custom:",StringComparison.OrdinalIgnoreCase) &&
                requested.Length==43 && Guid.TryParseExact(requested[7..],"D",out _);
            bool ai = custom || Endpoints.ContainsKey(requested);
            if (!ai && requested is not ("local" or "google" or "deepl" or "hymt")) throw new Failure(Invalid);
            provider = requested;
            string text = Field(input,"text"), to = Field(input,"to","en"), key = Field(input,"key"), mode = Field(input,"mode","translate");
            var context = input.ContainsKey("context") ? input["context"] as JsonArray : new JsonArray();
            if (text.Length > 16000 || JsTrim(text).Length == 0 || !Languages.Contains(to) || key.Length > 4096 ||
                Field(input,"model").Length > 200 || mode is not ("translate" or "reply") ||
                context == null || context.Count > (mode == "reply" ? 8 : 12) ||
                context.Any(x => !IsString(x,out var v) || v.Length > 4000)) throw new Failure(Invalid);
            bool manual = mode == "translate" && (input["manual"] is JsonValue flag && flag.TryGetValue<bool>(out var enabled) && enabled || Truthy(input["cache"]?["force"]));
            var entry = mode == "translate" ? vault?.Identify(input, to, text) : null;
            ct.ThrowIfCancellationRequested();
            if (entry is {} id && !manual && vault.Read(id) is string cached)
                return new(200, new JsonObject { ["text"] = cached });
            string model = JsTrim(Field(input,"model"));
            if (provider == "gemini" && model.StartsWith("models/",StringComparison.Ordinal)) model = model[7..];
            if (ai && (model.Length == 0 || model.Any(c=>IsJsWhite(c) || c < 32 || c==127) ||
                provider == "gemini" && model.Contains("://"))) throw new Failure("模型 ID 须为 1–200 个字符，不能包含空格或接口网址");
            string format = custom || provider == "openai" ? Field(input,"apiFormat","chat") : "chat";
            if (custom && format is not ("chat" or "responses" or "anthropic" or "gemini")) throw new Failure("请选择有效的自定义接口协议");
            if (!custom && format is not ("chat" or "responses")) throw new Failure("请选择有效的 OpenAI 接口类型");
            if (custom && format=="gemini" && model.StartsWith("models/",StringComparison.Ordinal)) model=model[7..];
            if (input.ContainsKey("prompt") && (!IsString(input["prompt"],out var p) || p.Length > 12000 || p.Contains('\0')))
                throw new Failure("自定义提示词最多 12000 个字符，不能含空字符");
            if (!ai && JsTrim(Field(input,"prompt")).Length > 0) throw new Failure("此通道不支持自定义提示词，请选择 AI 通道");
            var channel = custom ? CustomChannel(input,format,model,key) : null;
            if (!custom && (ai || provider == "deepl") && JsTrim(key).Length == 0) throw new Failure("请填写所选通道的密钥");
            if (ai && key.Any(char.IsControl)) throw new Failure(Invalid);
            if (!ai && mode == "reply") throw new Failure("智能回复需要选择 AI 通道");
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            int budget = provider switch { "local" => 12000, "hymt" => HyTimeout(text) + 5000, _ => 45000 };
            if (scheduleDeadline == null) deadline.CancelAfter(budget);
            else scheduleDeadline(deadline,budget);
            started = true;
            var result = ai ? await Ai(input,provider,text,to,key,context,mode=="reply",model,format=="responses",trail,deadline.Token,channel,manual)
                : provider == "hymt"
                ? await HyTranslate(text, to, context, deadline.Token,ct)
                : await Translate(provider, text, to, key, context, Truthy(input["noExtras"]), deadline.Token, manual);
            ct.ThrowIfCancellationRequested();
            if (entry is {} target && trail.Count == 0) vault.Write(target, result);
            var success = new JsonObject { ["text"] = result };
            if (trail.Count > 0) success["trail"] = trail;
            return new(200, success);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (HyFailure ex)
        {
            ct.ThrowIfCancellationRequested();
            trail.Add("腾讯混元：" + ex.Message);
            return Error("腾讯混元没翻成：" + ex.Message + "。" + HyHint);
        }
        catch (InvalidOperationException) { return Error(RouteError); }
        catch (BridgeHttpException e) { return new(400,new JsonObject { ["error"]=e.Message, ["trail"]=trail }); }
        catch (Exception e) when (e is Failure or HttpRequestException or IOException or OperationCanceledException or JsonException or FormatException)
        {
            ct.ThrowIfCancellationRequested();
            string reason = e switch {
                Failure f => f.Message,
                OperationCanceledException => "超时，没等到回应",
                JsonException => Empty,
                FormatException => Invalid,
                _ => provider == "local" ? "连不上（这台电脑的网络到不了微软翻译）" : "连不上（网络到不了这个服务）"
            };
            if (provider == "local" && started)
            {
                trail.Add("微软免费：" + reason);
                return Error("微软免费没翻成：" + reason + "。" + Hint, (e as Failure)?.Retry);
            }
            if (e is OperationCanceledException) trail.Add(provider + "：" + reason);
            return Error(e is OperationCanceledException ? "翻译超时，原文已保留" : reason, (e as Failure)?.Retry);
        }
    }

    static async Task<string> Read(HttpContent content, int maxBytes, CancellationToken ct)
    {
        if (content.Headers.ContentLength > maxBytes) throw new Failure("翻译响应过大");
        using var source = await content.ReadAsStreamAsync(ct);
        using var bytes = new MemoryStream();
        var buffer = new byte[16384];
        while (true)
        {
            int n = await source.ReadAsync(buffer, ct);
            if (n == 0) break;
            if (bytes.Length + n > maxBytes) throw new Failure("翻译响应过大");
            bytes.Write(buffer, 0, n);
        }
        return Encoding.UTF8.GetString(bytes.GetBuffer(), 0, (int)bytes.Length).TrimStart('\uFEFF');
    }

    // Never echo arbitrary upstream strings, including plausible-looking key fragments.
    static string AuthCode(JsonNode data)
    {
        if (data is JsonObject root && root["error"] is JsonObject error)
            foreach (var field in new[] { "code", "type" })
                if (error[field] is JsonValue value && value.TryGetValue<string>(out var code) &&
                    code is "invalid_api_key" or "missing_scope" or "insufficient_permissions" or "account_deactivated")
                    return code;
        return "";
    }

    static async Task<Failure> AuthFailure(HttpResponseMessage response, CancellationToken ct)
    {
        int status = (int)response.StatusCode;
        try
        {
            var code = AuthCode(JsonNode.Parse(await Read(response.Content, 131072, ct)));
            if (code != "") return new Failure($"翻译服务返回 {status}（{code}）");
        }
        catch (Exception) { ct.ThrowIfCancellationRequested(); }
        return new Failure($"翻译服务返回 {status}，请检查密钥、模型或额度");
    }

    static bool Rejected(string detail) => Regex.IsMatch(detail[..Math.Min(4000,detail.Length)],
        @"model_type|context|source_lang|temperature|top_p|reasoning|thinking|generationconfig|unsupported|not supported|unrecognized|unknown (field|parameter|name|argument)|extra inputs|additional propert|invalid (parameter|argument|value)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    // Scope backoff to this bridge and the selected route. Never log or retain raw credentials.
    readonly Dictionary<string,(long until,string reason)> blocked=new();
    const string RouteError = "通道代理配置无效，请检查是否有重复使用同一密钥的记录。";
    const string CustomProxyError = "自定义通道暂不支持 SOCKS5 代理，已停止请求，未改用直连。";
    internal static readonly HttpRequestOptionsKey<string> CustomRouteKey = new("Beyond.CustomRouteKey");

    HttpClient ResolveRoute(HttpRequestMessage request, Channel channel)
    {
        if (transport != null) return null;
        var route = KeyTransport?.Invoke(request);
        if (route == null || channel == null) return route;
        // SOCKS resolves the destination remotely, bypassing Custom's public-address check.
        route.Dispose();
        throw new Failure(CustomProxyError);
    }

    internal static Func<HttpRequestMessage,HttpClient> KeyTransport {get;set;}
    static string Bucket(string provider,string model,string key,Uri endpoint)=>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(
            string.Join("\0",provider,model,key,endpoint?.GetLeftPart(UriPartial.Path)))));
    internal Func<long> Clock {get;init;}=()=>Environment.TickCount64;
    void ClearLimit(string bucket)
    {
        lock (blocked) blocked.Remove(bucket);
    }

    void CheckLimit(string bucket)
    {
        lock(blocked){
            if(!blocked.TryGetValue(bucket,out var state))return;
            var left=(state.until-Clock()+999)/1000;
            if(left<=0){blocked.Remove(bucket);return;}
            throw new Failure(state.reason+"（暂停请求，剩余 "+left+" 秒）",left);
        }
    }
    async Task<Failure> Limited(HttpResponseMessage response,string bucket,string provider,CancellationToken ct,bool manual)
    {
        string code="";
        try{
            if(JsonNode.Parse(await Read(response.Content,131072,ct))?["error"] is JsonObject error)
                code=error["code"]+" "+error["type"]+" "+error["status"];
        }catch(Exception e) when(e is JsonException or Failure or InvalidOperationException or IOException){}
        bool quota=Regex.IsMatch(code,"insufficient_quota|billing|credit|balance",RegexOptions.IgnoreCase);
        var retry=Retry(response,quota);
        bool limit=Regex.IsMatch(code,"rate_limit|too_many_requests|requests_per_minute|tokens_per_minute",RegexOptions.IgnoreCase);
        string reason=provider+" · 429 · "+(quota?"服务商提示额度不足，请检查计费账户":limit?"服务商限制请求频率":"上游限制请求，请检查服务商用量和网络出口");
        lock(blocked){
            long now = Clock(), until = now + (long)retry * 1000;
            if (!manual && blocked.TryGetValue(bucket, out var prior))
            {
                if (prior.until > until) reason = prior.reason;
                until = Math.Max(until, prior.until);
            }
            else if (blocked.Count >= 512 && !blocked.ContainsKey(bucket)) blocked.Remove(blocked.MinBy(x => x.Value.until).Key);
            blocked[bucket] = (until, reason);
            retry = Math.Ceiling((until - now) / 1000d);
        }
        return new Failure(quota||limit?reason+"（"+retry+" 秒后可重试）":"翻译服务返回 429，请检查密钥、模型或额度",retry);
    }
    static double Retry(HttpResponseMessage response,bool quota)
    {
        var header = response.Headers.RetryAfter;
        double seconds = header?.Delta?.TotalSeconds ?? (header?.Date - (response.Headers.Date ?? DateTimeOffset.UtcNow))?.TotalSeconds ?? 60;
        if (header == null && response.Headers.TryGetValues("Retry-After", out var values) &&
            double.TryParse(values.FirstOrDefault()?.Trim(), System.Globalization.NumberStyles.AllowDecimalPoint,
                System.Globalization.CultureInfo.InvariantCulture, out var parsed) && double.IsFinite(parsed)) seconds = parsed;
        return Math.Clamp(Math.Ceiling(seconds),1,quota ? 300 : 60);
    }

    internal Task<string> TranslateLocalAsync(string text, CancellationToken ct) =>
        Translate("local", text, "en", "", new JsonArray(), false, ct);

    async Task<string> Translate(string provider, string text, string to, string key, JsonArray context, bool noExtras, CancellationToken ct, bool manual = false)
    {
        bool zh = Chinese(text);
        bool edge = provider == "local";
        bool extras = provider == "deepl" && !noExtras && !deepLBaseOnly;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            using var request = new HttpRequestMessage();
            if (edge)
            {
                string target = to switch { "zh-CN" => "zh-Hans", "tl" => "fil", _ => to };
                request.RequestUri = new($"https://edge.microsoft.com/translate/translatetext?from={(zh ? "zh-Hans" : "")}&to={target}&isEnterpriseClient=false");
                request.Method = HttpMethod.Post;
                request.Content = new StringContent(Stringify(new JsonArray(text)),Encoding.UTF8,"application/json");
            }
            else if (provider == "google")
            {
                request.RequestUri = new($"https://translate.googleapis.com/translate_a/single?client=gtx&sl={(zh ? "zh-CN" : "auto")}&tl={to}&dt=t&q={Uri.EscapeDataString(text)}");
            }
            else
            {
                string unsupported = to switch { "vi"=>"Vietnamese","th"=>"Thai","ms"=>"Malay","hi"=>"Hindi","tl"=>"Filipino (Tagalog)",_=>null };
                if (unsupported != null) throw new Failure("DeepL 不支持" + unsupported + "，请为该语言改用谷歌或 AI 通道");
                if (key.Any(char.IsControl)) throw new Failure(Invalid);
                string target = to switch { "en"=>"EN-US","pt"=>"PT-BR","zh-CN"=>"ZH",_=>to.ToUpperInvariant() };
                request.RequestUri = new(key.EndsWith(":fx",StringComparison.Ordinal) ? "https://api-free.deepl.com/v2/translate" : "https://api.deepl.com/v2/translate");
                request.Method = HttpMethod.Post;
                request.Headers.Add("Authorization","DeepL-Auth-Key " + key);
                var data = new JsonObject { ["text"] = new JsonArray(text), ["target_lang"] = target };
                if (extras)
                {
                    data["model_type"] = "prefer_quality_optimized";
                    if (zh) data["source_lang"] = "ZH";
                    string ctx = string.Join("\n",context.Select(x=>(string)x).Where(x=>JsTrim(x).Length!=0));
                    if (ctx.Length > 0) data["context"] = ctx.Length > 4000 ? ctx[^4000..] : ctx;
                }
                request.Content = new StringContent(Stringify(data),Encoding.UTF8,"application/json");
            }
            request.Headers.UserAgent.ParseAdd("BeyondCommander/67");
            string bucket=Bucket(provider,"",key,request.RequestUri);
            bool bypass = manual;
            manual = false;
            if (!bypass) CheckLimit(bucket);
            using var route=transport==null&&provider=="deepl"?KeyTransport?.Invoke(request):null;
            request.Version = System.Net.HttpVersion.Version20;
            request.VersionPolicy = HttpVersionPolicy.RequestVersionOrLower;
            using var res = await (transport ?? route ?? Remote).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,ct);
            int status = (int)res.StatusCode;
            if (!res.IsSuccessStatusCode)
            {
                if (status is 401 or 403) throw await AuthFailure(res, ct);
                if(status==429)throw await Limited(res,bucket,provider,ct,bypass);
                if (edge) throw new Failure($"翻译接口拒绝（{status}）");
                if (extras && status is 400 or 422 && Rejected(await Read(res.Content,1<<20,ct)))
                {
                    deepLBaseOnly = true;
                    extras = false;
                    continue;
                }
                throw new Failure($"翻译服务返回 {status}，请检查密钥、模型或额度");
            }
            if (bypass) ClearLimit(bucket);
            JsonNode root;
            try { root = JsonNode.Parse(await Read(res.Content,1<<20,ct)); }
            catch (JsonException) when (edge) { throw new Failure($"回的内容读不懂（{status}）"); }
            string output;
            if (provider == "google")
            {
                var rows = (root as JsonArray)?.FirstOrDefault() as JsonArray;
                if (rows == null) throw new Failure(Empty);
                output = string.Concat(rows.OfType<JsonArray>().Select(row => IsString(row.FirstOrDefault(),out var s) ? s : ""));
            }
            else
            {
                var response = (edge ? (root as JsonArray)?.FirstOrDefault() : root) as JsonObject;
                var first = (response?["translations"] as JsonArray)?.FirstOrDefault() as JsonObject;
                output = IsString(first?["text"],out var value) ? value : "";
            }
            output = JsTrim(output);
            if (output.Length == 0) throw new Failure(edge ? $"回的内容里没有译文（{status}）" : Empty);
            return output;
        }
    }
}
