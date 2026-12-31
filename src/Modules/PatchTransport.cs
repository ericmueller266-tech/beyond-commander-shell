using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell;

// Only the request, its lifetime and a freshness check cross the page boundary.
internal static class PatchTransport
{
    static HttpClient PatchNetworkClient() => new(new SocketsHttpHandler {
        Proxy = CurrentSystemProxy.Create(), UseProxy = true, AllowAutoRedirect = false,
        UseCookies = false, AutomaticDecompression = System.Net.DecompressionMethods.All,
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(45)
    }) { Timeout = Timeout.InfiniteTimeSpan };
    static readonly HttpClient patchHttpNet = PatchNetworkClient();
    static readonly HttpClient patchHttpLocal = new(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = Timeout.InfiniteTimeSpan };
    internal const long PATCH_FETCH_MAX = 40L * 1024 * 1024;

    internal static string DescribeError(HttpRequestError error)=>error switch{
        HttpRequestError.ProxyTunnelError=>"代理连接失败，请检查该通道的代理设置。",
        HttpRequestError.NameResolutionError=>"翻译服务地址解析失败，请检查网络。",
        HttpRequestError.SecureConnectionError=>"安全连接失败，请检查网络和系统时间。",
        _=>"网络连接中断，请稍后重试。"
    };

    // Keep the existing per-conversation translation cache. Never share bodies or keys across pages.
    static readonly SemaphoreSlim translationSlots = new(3, 3);
    internal static readonly SignalBridge.TranslationQueue Queue = new(translationSlots);
    static string TranslationBucket(JsonNode d, Uri uri)
    {
        string key = "";
        if (J.Get(d,"headers") is JsonObject headers)
            foreach (var (name, value) in headers)
            {
                if (name.ToLowerInvariant() is not ("authorization" or "x-api-key" or "x-goog-api-key" or "api-key")) continue;
                key = (J.Str(value) ?? "").Trim();
                if (name.Equals("authorization", StringComparison.OrdinalIgnoreCase)) key = key[(key.IndexOf(' ') + 1)..].Trim();
                if (key.Length > 0) break;
            }
        if (key.Length == 0)
            foreach (string pair in uri.Query.TrimStart('?').Split('&'))
                if (pair.StartsWith("key=", StringComparison.OrdinalIgnoreCase))
                { key = Uri.UnescapeDataString(pair[4..]); break; }
        return SignalBridge.TranslationQueue.Bucket(uri, key);
    }
    internal static bool TranslationRequest(string url) =>
        Uri.TryCreate(url,UriKind.Absolute,out var uri) &&
        (uri.AbsolutePath is "/v2/translate" or "/translate_a/single" or "/translate" or "/v1/messages" or "/v1/responses"
         || uri.AbsolutePath.EndsWith("/messages",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith("/responses",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith("/v2/translate",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith("/chat/completions",StringComparison.Ordinal)
         || uri.AbsolutePath.EndsWith(":generateContent",StringComparison.Ordinal));

    static readonly SignalBridge.BridgeTranslation.OptionCache patchOptions=new();

    static JsonNode ReducedTranslation(JsonNode original,Uri uri,bool? tokens,out string model)
    {
        model="";
        string path=uri.AbsolutePath;
        if(!J.S(original,"method").Equals("POST",StringComparison.OrdinalIgnoreCase) ||
           path is "/translate" or "/translate_a/single")return null;
        bool encoded=J.IsTrue(original["bodyB64"]);
        string body=J.S(original,"body");
        if(encoded)body=Encoding.UTF8.GetString(Convert.FromBase64String(body));
        string updated;
        bool deepl=path.EndsWith("/v2/translate",StringComparison.Ordinal);
        if(deepl&&!body.TrimStart().StartsWith('{')){
            if(tokens==null && patchOptions.Get(uri,model)==null)return null;
            var parts=body.Split('&');
            var keep=parts.Where(p=>Uri.UnescapeDataString(p.Split('=')[0]) is not ("context" or "model_type" or "source_lang" or "formality")).ToArray();
            if(keep.Length==parts.Length)return null;
            updated=string.Join('&',keep);
        }else{
            JsonObject data;
            try{data=JsonNode.Parse(body) as JsonObject;}catch(System.Text.Json.JsonException){return null;}
            if(data==null)return null;
            model=J.S(data,"model");
            tokens??=patchOptions.Get(uri,model);
            if(tokens==null)return null;
            bool changed=false;
            void Drop(JsonObject obj,params string[] names){
                foreach(var name in names)changed|=obj.Remove(name);
            }
            if(deepl)Drop(data,"model_type","context","source_lang","formality");
            else if(path.EndsWith(":generateContent",StringComparison.Ordinal)){
                if(data["generationConfig"] is not JsonObject config)return null;
                Drop(config,"thinkingConfig","temperature","topP");
                if(config.Count==0)Drop(data,"generationConfig");
            }else if(path.EndsWith("/messages",StringComparison.Ordinal))
                Drop(data,"temperature","top_p","thinking");
            else{
                Drop(data,"temperature","top_p","reasoning_effort","reasoning","thinking","include_reasoning","store");
                if(tokens==true)Drop(data,"max_tokens");
            }
            if(!changed)return null;
            updated=data.ToJsonString();
        }
        var copy=original.DeepClone();
        copy["body"]=encoded?Convert.ToBase64String(Encoding.UTF8.GetBytes(updated)):updated;
        if(copy["headers"] is JsonObject headers)
            foreach(var name in headers.Select(x=>x.Key).Where(k=>k.Equals("content-length",StringComparison.OrdinalIgnoreCase)).ToArray())
                headers.Remove(name);
        return copy;
    }

    internal static async Task<JsonNode> Fetch(JsonNode d, CancellationToken ct, Func<bool> current, HttpClient testClient = null)
    {
        string url = J.S(d, "url");
        string bucket = TranslationRequest(url) ? TranslationBucket(d, new Uri(url)) : null;
        var endpoint=bucket==null?null:new Uri(url);
        JsonNode original=d;
        string model="";
        bool retryOptions=false,tokens=false;
        if(endpoint!=null)d=ReducedTranslation(d,endpoint,null,out model)??d;
        bool retried = false, retryConnect = true;
        while (true)
        {
            using var turn = bucket == null ? null : await Queue.Enter(bucket, false, ct);
            ct.ThrowIfCancellationRequested();
            if (!current()) throw new OperationCanceledException();
            if (bucket != null && turn == null)
            {
                long left = Queue.Remaining(bucket).ms;
                return new JsonObject { ["status"]=429, ["statusText"]="Too Many Requests", ["url"]=url,
                    ["headers"]=new JsonObject { ["retry-after"]=((left+999)/1000).ToString() }, ["body"]="" };
            }
            try
            {
                var result = await Attempt(d, ct, bucket, testClient);
                var status=J.N0(result,"status");
                if(endpoint!=null && !retryOptions && status is 400 or 422){
                    var detail=Encoding.UTF8.GetString(Convert.FromBase64String(J.S(result,"body")));
                    tokens|=detail.Contains("max_tokens",StringComparison.OrdinalIgnoreCase);
                    if(SignalBridge.BridgeTranslation.Rejected(detail) &&
                       ReducedTranslation(original,endpoint,tokens,out model) is {} reduced &&
                       J.S(reduced,"body")!=J.S(d,"body")){
                        d=reduced;
                        retryOptions=true;
                        continue;
                    }
                }
                if(retryOptions && status is >=200 and <300)patchOptions.Remember(endpoint,model,tokens);
                if (bucket == null || status != 429) return result;
                long left = Queue.Remaining(bucket).ms;
                if (retried || left > 15000)
                {
                    result["headers"]["retry-after"] = ((left+999)/1000).ToString();
                    return result;
                }
                retried = true;
            }
            catch (HttpRequestException e) when (retryConnect && J.S(d,"method").Equals("POST", StringComparison.OrdinalIgnoreCase)
                && new Uri(url) is { Scheme: "https", Host: "api.deepl.com" or "api-free.deepl.com", AbsolutePath: "/v2/translate" }
                && e.InnerException is System.Net.Sockets.SocketException socket
                && socket.SocketErrorCode is System.Net.Sockets.SocketError.HostNotFound or System.Net.Sockets.SocketError.TryAgain or System.Net.Sockets.SocketError.ConnectionRefused)
            {
                retryConnect = false;
                await Task.Delay(600, ct);
            }
        }
    }

    internal static async Task<JsonNode> Attempt(JsonNode d, CancellationToken ct, string bucket, HttpClient testClient)
    {
        string url = J.Str(J.Get(d, "url")) ?? "";
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "https" && uri.Scheme != "http") || !string.IsNullOrEmpty(uri.UserInfo)) throw new Exception("请求地址无效");
        bool loopback = uri.IsLoopback;
        if (uri.Scheme == "http" && !loopback) throw new Exception("只允许 https 请求");
        string method = (J.Str(J.Get(d, "method")) ?? "GET").ToUpperInvariant();
        if (method is not ("GET" or "POST" or "PUT" or "DELETE" or "HEAD" or "PATCH")) throw new Exception("请求方式无效");
        bool stripSecrets = false;
        for (int hops = 0; ; hops++)
        {
        using var req = new HttpRequestMessage(new HttpMethod(method), uri);
        var contentHeaders = new List<(string, string)>();
        if (J.Get(d, "headers") is JsonObject hs)
            foreach (var (k, hv) in hs)
            {
                string val = J.Str(hv) ?? ""; if (val.Contains('\r') || val.Contains('\n')) continue;
                if (k.StartsWith("content-", StringComparison.OrdinalIgnoreCase)) contentHeaders.Add((k, val));
                else if (!k.Equals("host", StringComparison.OrdinalIgnoreCase) && !k.Equals("cookie", StringComparison.OrdinalIgnoreCase)) req.Headers.TryAddWithoutValidation(k, val);
            }
        if (stripSecrets)
            foreach (var key in new[] { "Authorization", "Proxy-Authorization", "x-api-key", "x-goog-api-key", "api-key", "x-auth-token", "x-access-token", "x-goog-authuser", "Origin" })
                req.Headers.Remove(key);
        // 本机 Signal 面板只认原扩展的来源：照旧带上
        if (loopback && uri.Port == 7790) { req.Headers.Remove("Origin"); req.Headers.TryAddWithoutValidation("Origin", "chrome-extension://" + Core.EXT_ID); }
        var body = J.Get(d, "body");
        if (body != null && method != "GET" && method != "HEAD")
        {
            byte[] bytes = J.IsTrue(J.Get(d, "bodyB64")) ? Convert.FromBase64String(J.Str(body) ?? "") : Encoding.UTF8.GetBytes(J.Str(body) ?? "");
            req.Content = new ByteArrayContent(bytes);
            foreach (var (k, val) in contentHeaders) req.Content.Headers.TryAddWithoutValidation(k, val);
        }
        bool follow = (J.Str(J.Get(d, "redirect")) ?? "follow") == "follow";
        if(!loopback&&req.Headers.UserAgent.Count==0)req.Headers.UserAgent.ParseAdd("BeyondCommander/67");
        using var proxyClient = testClient == null ? AiKeys.ProxyFor(req) : null;
        var client = proxyClient ?? (loopback ? patchHttpLocal : patchHttpNet);
        // 走系统代理的请求：查代理设置可能卡几秒，放到后台线程
        using var res = await Task.Run(() => (testClient ?? client).SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct), ct);
        int code = (int)res.StatusCode;
        if (follow && code is 301 or 302 or 303 or 307 or 308 && res.Headers.Location is Uri location)
        {
            if (hops >= 10 || !Uri.TryCreate(uri, location, out var next) || (next.Scheme != "https" && !(loopback && next.Scheme == "http")) ||
                next.UserInfo.Length != 0 || next.IsLoopback != loopback)
                throw new Exception("重定向地址无效或次数过多");
            stripSecrets |= uri.Scheme != next.Scheme || uri.IdnHost != next.IdnHost || uri.Port != next.Port;
            if (code == 303 && method != "HEAD" || code is 301 or 302 && method == "POST") method = "GET";
            uri = next;
            continue;
        }
        if (bucket != null)
        {
            if ((int)res.StatusCode == 429) Queue.Block(bucket, res, "");
            else if (res.IsSuccessStatusCode) Queue.Success(bucket);
        }
        int status = (int)res.StatusCode;
        if (!follow && status >= 300 && status < 400) throw new Exception("请求被重定向");
        if (res.Content.Headers.ContentLength > PATCH_FETCH_MAX) throw new Exception("返回内容过大");
        ArraySegment<byte> data;
        using (var ms = new MemoryStream((int)Math.Clamp(res.Content.Headers.ContentLength ?? 0,0L,1048576L)))
        {
            await using var s = await res.Content.ReadAsStreamAsync(ct);
            var buf = System.Buffers.ArrayPool<byte>.Shared.Rent(8192);
            try
            {
                int n;
                while ((n = await s.ReadAsync(buf, ct)) > 0)
                {
                    if (ms.Length + n > PATCH_FETCH_MAX) throw new Exception("返回内容过大");
                    ms.Write(buf, 0, n);
                }
            }
            finally { System.Buffers.ArrayPool<byte>.Shared.Return(buf,clearArray:true); }
            // This stream owns an exposable array, never the rented transfer
            // buffer. Encode only its logical range, excluding spare capacity.
            if (!ms.TryGetBuffer(out data)) throw new InvalidOperationException("Response buffer unavailable");
        }
        var headers = new JsonObject();
        foreach (var h in res.Headers.Concat(res.Content.Headers))
            if (!headers.ContainsKey(h.Key.ToLowerInvariant())) headers[h.Key.ToLowerInvariant()] = string.Join(", ", h.Value);
        return new JsonObject
        {
            ["status"] = status, ["statusText"] = res.ReasonPhrase ?? "", ["headers"] = headers,
            ["url"] = res.RequestMessage?.RequestUri?.ToString() ?? uri.ToString(), ["body"] = Convert.ToBase64String(data.Array, data.Offset, data.Count)
        };
        }
    }
}
