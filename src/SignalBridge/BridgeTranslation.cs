using System.IO.MemoryMappedFiles;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

// A route stores only a digest, timing and a sanitized error label.
internal sealed class TranslationQueue(SemaphoreSlim global = null)
{
    internal Func<long> clock = () => Environment.TickCount64;
    // Keep timing in session-local shared memory. Each live request owns a named
    // event handle, so an exited bridge cannot leave a slot permanently occupied.
    sealed class Route : IDisposable
    {
        readonly string name;
        readonly Mutex mutex;
        readonly MemoryMappedFile memory;
        readonly MemoryMappedViewAccessor view;
        internal Route(string digest)
        {
            if (digest == null) return;
            name = @"Local\BeyondTranslation.v1." + digest;
            try
            {
                mutex = new Mutex(false, name + ".lock");
                memory = MemoryMappedFile.CreateOrOpen(name, 24);
                view = memory.CreateViewAccessor();
            }
            catch { Dispose(); throw; }
        }

        internal IDisposable Sync()
        {
            if (mutex == null) return null;
            try { if (!mutex.WaitOne(1000)) throw new IOException("翻译队列繁忙"); }
            catch (AbandonedMutexException) { }
            try
            {
                Next = view.ReadInt64(0);
                long until = view.ReadInt64(8);
                if (Until != until) Reason = "翻译服务返回 429";
                Until = until;
                Failures = view.ReadInt32(16);
                return new Lease(() =>
                {
                    try { view.Write(0, Next); view.Write(8, Until); view.Write(16, Failures); }
                    finally { mutex.ReleaseMutex(); }
                });
            }
            catch { mutex.ReleaseMutex(); throw; }
        }

        internal bool TryReserve(out EventWaitHandle handle)
        {
            handle = null;
            if (name == null) return true;
            for (int i = 0; i < 2; i++)
            {
                var slot = new EventWaitHandle(false, EventResetMode.AutoReset, name + "." + i, out bool created);
                if (created) { handle = slot; return true; }
                slot.Dispose();
            }
            return false;
        }

        public void Dispose()
        {
            view?.Dispose();
            memory?.Dispose();
            mutex?.Dispose();

        }

        internal readonly PrioritySlots Slots = new(2);
        internal long Next, Until;
        internal int Users, Failures;
        internal string Reason;
    }
    static readonly Dictionary<string, Route> SharedRoutes = new();
    readonly Dictionary<string, Route> routes = SharedRoutes;
    internal TranslationQueue(Func<long> testClock) : this((SemaphoreSlim)null)
    {
        clock = testClock;
        routes = new();
    }

    internal static string Bucket(Uri uri, string key) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            Encoding.UTF8.GetBytes(uri.IdnHost.ToLowerInvariant() + "\0" + key)));

    internal static double Retry(HttpResponseMessage response, int failures, bool quota = false)
    {
        var headers = response.Headers;
        double seconds = 0;
        if (headers.TryGetValues("Retry-After", out var values))
            foreach (string value in values)
            {
                if (double.TryParse(value.Trim(), System.Globalization.NumberStyles.AllowDecimalPoint,
                    System.Globalization.CultureInfo.InvariantCulture, out double n) && double.IsFinite(n))
                    seconds = Math.Max(seconds, n);
                else if (DateTimeOffset.TryParse(value, System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal, out var date))
                    seconds = Math.Max(seconds, (date - (headers.Date ?? DateTimeOffset.UtcNow)).TotalSeconds);
            }
        foreach (string name in new[] { "x-ratelimit-reset-requests", "x-ratelimit-reset-tokens" })
        {
            if (!headers.TryGetValues(name, out values)) continue;
            foreach (var raw in values)
            {
                string value = raw.Trim().ToLowerInvariant();
                if (value.Length > 128) continue;
                int pos = 0;
                double total = 0;
                foreach (Match m in Regex.Matches(value, @"\G([0-9]+(?:\.[0-9]+)?)(ms|s|m|h)"))
                {
                    double n = double.Parse(m.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture);
                    total += n * (m.Groups[2].Value switch { "ms" => .001, "m" => 60, "h" => 3600, _ => 1 });
                    pos += m.Length;
                }
                if (pos == value.Length) seconds = Math.Max(seconds, total);
            }
        }
        return seconds > 0 ? Math.Min(seconds, quota ? 300 : 60) : Math.Min(30, 2 << Math.Clamp(failures - 1, 0, 4));
    }

    Route Get(string key)
    {
        if (routes.TryGetValue(key, out var route)) return route;
        if (routes.Count >= 512)
        {
            long now = clock();
            foreach (var old in routes.Where(p => p.Value.Users == 0 && p.Value.Next <= Environment.TickCount64 && p.Value.Until <= now).ToArray())
            {
                routes.Remove(old.Key);
                old.Value.Dispose();
            }
            if (routes.Count >= 512)
            {
                var idle = routes.Where(p => p.Value.Users == 0).OrderBy(p => (p.Value.Until, p.Value.Next)).FirstOrDefault();
                if (idle.Value == null) throw new IOException("翻译队列繁忙");
                routes.Remove(idle.Key);
                idle.Value.Dispose();
            }
        }
        return routes[key] = new Route(routes == SharedRoutes && key.Length == 64 && key.All(Uri.IsHexDigit) ? key : null);
    }

    Lease Pin(string key, out Route route)
    {
        Route r;
        lock (routes) { r = Get(key); r.Users++; }
        route = r;
        return new Lease(() => { lock (routes) r.Users--; });
    }

    internal (long ms, string reason) Remaining(string key)
    {
        using var pin = Pin(key, out var r);
        lock (r)
        {
            using var scope = r.Sync();
            return (Math.Max(0, r.Until - clock()), r.Reason);
        }
    }

    internal (long ms, string reason) Block(string key, HttpResponseMessage response, string reason, bool manual = false, bool quota = false)
    {
        using var pin = Pin(key, out var r);
        lock (r)
        {
            using var scope = r.Sync();
            double seconds = Retry(response, ++r.Failures, quota);
            long delay = (long)Math.Ceiling(seconds * 1000);
            if (global != null) delay = Math.Min(delay <= 15000 ? 15000L : long.MaxValue, delay + Random.Shared.Next(20, 121));
            delay = Math.Min(delay, quota ? 300000 : 60000);
            long now = clock();
            if (now + delay > r.Until) { r.Until = now + delay; r.Reason = reason; }
            return (r.Until - now, r.Reason);
        }
    }

    internal void Success(string key, bool manual = false)
    {
        using var pin = Pin(key, out var r);
        lock (r)
        {
            using var scope = r.Sync();
            if (manual || r.Until <= clock()) { r.Until = 0; r.Failures = 0; }
        }
    }

    // 取消和交接共用同一把锁。即使交互请求持续占用通道，也及时移除过期的后台任务。
    internal sealed class PrioritySlots(int capacity)
    {
        readonly LinkedList<TaskCompletionSource> high = new(), low = new();
        int available = capacity;
        internal int Pending { get { lock (high) return high.Count + low.Count; } }
        public async Task WaitAsync(bool interactive, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            LinkedListNode<TaskCompletionSource> node;
            lock (high)
            {
                if (available > 0) { available--; return; }
                node = (interactive ? high : low).AddLast(new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
            }
            using var registration = ct.Register(() =>
            {
                lock (high)
                {
                    if (node.List == null) return;
                    node.List.Remove(node);
                    node.Value.SetCanceled(ct);
                }
            });
            await node.Value.Task;
        }
        public void Release()
        {
            lock (high)
            {
                var next = high.First ?? low.First;
                if (next == null) { available++; return; }
                next.List.RemoveFirst();
                next.Value.SetResult();
            }
        }
    }

    internal sealed class Lease(Action release) : IDisposable
    {
        Action pending = release;
        public void Dispose() => Interlocked.Exchange(ref pending, null)?.Invoke();
    }

    internal async Task<Lease> Enter(string key, bool manual, CancellationToken ct, bool interactive = false)
    {
        Route r;
        lock (routes) { r = Get(key); r.Users++; }
        bool local = false, shared = false;
        EventWaitHandle slot = null;
        int released = 0;
        void Release()
        {
            if (Interlocked.Exchange(ref released, 1) != 0) return;
            slot?.Dispose();
            if (shared) global.Release();
            if (local) r.Slots.Release();
            lock (routes) r.Users--;
        }
        try
        {
            await r.Slots.WaitAsync(interactive || manual, ct);
            local = true;
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                long wait, cooldown;
                lock (r)
                {
                    using var scope = r.Sync();
                    long now = clock();
                    cooldown = manual ? 0 : r.Until - now;
                    wait = Math.Max(cooldown, r.Next - Environment.TickCount64);
                    if (wait <= 0 && (global == null || shared))
                    {
                        if (r.TryReserve(out slot))
                        {
                            r.Next = Environment.TickCount64 + 200;
                            return new Lease(Release);
                        }
                        wait = 50;
                    }
                }
                if (cooldown > 15000) { Release(); return null; }
                if (shared) { global.Release(); shared = false; }
                if (wait > 0) await Task.Delay((int)Math.Clamp(wait, 0, 300_000), ct);
                else { await global.WaitAsync(ct); shared = true; }
            }
        }
        catch { Release(); throw; }
    }
}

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

    sealed class Failure(string reason, double? retry = null) : Exception(reason)
    {
        public double? Retry => retry;
    }

    static bool Chinese(string text)
    {
        text = Regex.Replace(text, @"__BT_URL_[0-9]+__", " ", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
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
            if (text.Length > 16000 || !JsCompat.WellFormedText(text) || JsTrim(text).Length == 0 || !Languages.Contains(to) || key.Length > 4096 ||
                Field(input,"model").Length > 200 || mode is not ("translate" or "reply") ||
                context == null || context.Count > (mode == "reply" ? 8 : 12) ||
                context.Any(x => !IsString(x,out var v) || v.Length > 4000 || !JsCompat.WellFormedText(v))) throw new Failure(Invalid);
            bool manual = mode == "translate" && (input["manual"] is JsonValue flag && flag.TryGetValue<bool>(out var enabled) && enabled || Truthy(input["cache"]?["force"]));
            bool interactive = manual || mode == "reply" || input["interactive"] is JsonValue priority && priority.TryGetValue<bool>(out var high) && high;
            var isolation = new Isolation(text + "\n" + string.Join("\n",context.Select(x=>(string)x)) + "\n" + Field(input,"prompt"));
            var wire = isolation.Mask(text, true);
            if (mode == "translate" && isolation.Skip) return new(200, new JsonObject { ["text"] = text });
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
            text = wire;
            for (int i=0; i<context.Count; ++i) context[i] = isolation.Mask((string)context[i]);
            if (ai && input.ContainsKey("prompt")) input["prompt"] = isolation.Mask(Field(input,"prompt"));
            int budget = provider switch { "local" => 12000, "hymt" => HyTimeout(text) + 5000, _ => 45000 };
            void StartDeadline()
            {
                if (scheduleDeadline == null) deadline.CancelAfter(budget);
                else scheduleDeadline(deadline,budget);
            }
            if (provider != "hymt") StartDeadline();
            started = true;
            var result = ai ? await Ai(input,provider,text,to,key,context,mode=="reply",model,format=="responses",trail,deadline.Token,channel,manual,interactive)
                : provider == "hymt"
                ? await HyTranslate(text, to, context, deadline.Token,ct,interactive,StartDeadline)
                : await Translate(provider, text, to, key, context, Truthy(input["noExtras"]), deadline.Token, manual, interactive);
            ct.ThrowIfCancellationRequested();
            result = isolation.Restore(result, mode == "translate");
            if (entry is {} target && trail.Count == 0) vault.Write(target, result);
            var success = new JsonObject { ["text"] = result };
            if (trail.Count > 0) success["trail"] = trail;
            return new(200, success);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (RegexMatchTimeoutException) { return Error(Invalid); }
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

    internal static bool Rejected(string detail)
    {
        string s=detail[..Math.Min(4000,detail.Length)];
        const RegexOptions flags=RegexOptions.IgnoreCase|RegexOptions.CultureInvariant;
        if(Regex.IsMatch(s,@"quota|balance|billing|insufficient|credits|余额|额度|unauthori|forbidden|api[_ -]?key|authentication|context[_ ](?:length|window)|too many tokens|model[_ ]not[_ ]found|invalid_model|model does not exist|unknown_model|model_not_supported|messages?[_ ](?:is[_ ])?required|invalid_request_error_missing_messages|(?:unknown|unsupported|invalid|missing) model\b|\bmodel\b.{0,90}(?:not found|not supported|does not exist|unavailable)|(?:messages?|contents?|input|prompt|text).{0,30}(?:empty|non.empty|cannot be blank|at least one)|empty (?:messages?|input|prompt|text)",flags))return false;
        return Regex.IsMatch(s,@"model_type|\bcontext\b|source_lang|temperature|\btop_?p\b|max_tokens|reasoning|thinking|generationconfig|\bstore\b|unsupported|not supported|unrecognized|unknown (field|parameter|name|argument)|extra inputs|additional propert|invalid (parameter|argument)",flags);
    }

    // Per route, no query strings, keys or message bodies. Only learn from successful retries.
    internal sealed class OptionCache
    {
        readonly Dictionary<(string,string),bool> routes=new();
        public bool? Get(Uri url,string model)
        {
            lock(routes)return routes.TryGetValue((url.GetLeftPart(UriPartial.Path),model),out var tokens)?tokens:null;
        }
        public void Remember(Uri url,string model,bool tokens=false)
        {
            var key=(url.GetLeftPart(UriPartial.Path),model);
            lock(routes){
                if(routes.Count>=256&&!routes.ContainsKey(key))routes.Clear();
                routes[key]=tokens||routes.GetValueOrDefault(key);
            }
        }
    }
    readonly OptionCache rejected=new();

    // Share backoff across bridges by route. Never log or retain raw credentials.
    readonly TranslationQueue limits = new();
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
    internal Func<long> Clock { get => limits.clock; init => limits = new TranslationQueue(value); }
    void CheckLimit(string bucket)
    {
        var (ms, reason) = limits.Remaining(bucket);
        if (ms <= 0) return;
        long left = (ms + 999) / 1000;
        throw new Failure(reason + "（暂停请求，剩余 " + left + " 秒）", left);
    }

    async Task<TranslationQueue.Lease> WaitTurn(string bucket, bool manual, CancellationToken ct, bool interactive)
    {
        var lease = await limits.Enter(bucket, manual, ct, interactive);
        if (lease == null) CheckLimit(bucket);
        return lease ?? throw new Failure("请稍后重试");
    }
    async Task<Failure> Limited(HttpResponseMessage response,string bucket,string provider,CancellationToken ct,bool manual)
    {
        string code="";
        try{
            if(JsonNode.Parse(await Read(response.Content,131072,ct))?["error"] is JsonObject error)
                code=error["code"]+" "+error["type"]+" "+error["status"];
        }catch(Exception e) when(e is JsonException or Failure or InvalidOperationException or IOException){}
        bool quota=Regex.IsMatch(code,"insufficient_quota|billing|credit|balance",RegexOptions.IgnoreCase);
        bool limit=Regex.IsMatch(code,"rate_limit|too_many_requests|requests_per_minute|tokens_per_minute",RegexOptions.IgnoreCase);
        bool tokens = code.Contains("tokens_per_minute", StringComparison.OrdinalIgnoreCase);
        string reason=provider+" · 429 · "+(quota?"服务商提示额度不足，请检查计费账户":tokens?"单分钟 Token 过多（可减少上下文或精简提示词）":limit?"服务商限制请求频率":"上游限制请求，请检查服务商用量和网络出口");
        var state = limits.Block(bucket, response, reason, manual, quota);
        long retry = (state.ms + 999) / 1000;
        return new Failure(quota||limit?state.reason+"（"+retry+" 秒后可重试）":"翻译服务返回 429，请检查密钥、模型或额度",retry);
    }

    internal async Task<string> TranslateLocalAsync(string text, CancellationToken ct)
    {
        var isolation = new Isolation(text);
        var wire = isolation.Mask(text, true);
        if (isolation.Skip) return text;
        return isolation.Restore(await Translate("local", wire, "en", "", new JsonArray(), false, ct));
    }

    async Task<string> Translate(string provider, string text, string to, string key, JsonArray context, bool noExtras, CancellationToken ct, bool manual = false, bool interactive = true)
    {
        bool zh = Chinese(text);
        bool edge = provider == "local";
        bool extras = provider == "deepl" && !noExtras, reduced=false;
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
                string endpoint = $"https://translate.googleapis.com/translate_a/single?client=gtx&sl={(zh ? "zh-CN" : "auto")}&tl={to}&dt=t";
                string q = Uri.EscapeDataString(text);
                if (endpoint.Length + q.Length + 3 <= 2000) request.RequestUri = new(endpoint + "&q=" + q);
                else
                {
                    request.RequestUri = new(endpoint);
                    request.Method = HttpMethod.Post;
                    request.Content = new FormUrlEncodedContent(new Dictionary<string,string> { ["q"] = text });
                }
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
                extras &= rejected.Get(request.RequestUri,"")==null;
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
            string bucket=TranslationQueue.Bucket(request.RequestUri,key);
            bool bypass = manual;
            manual = false;
            using var turn = await WaitTurn(bucket, bypass, ct, interactive);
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
                    reduced = true;
                    extras = false;
                    continue;
                }
                throw new Failure($"翻译服务返回 {status}，请检查密钥、模型或额度");
            }
            if(reduced)rejected.Remember(request.RequestUri,"");
            limits.Success(bucket, bypass);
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
