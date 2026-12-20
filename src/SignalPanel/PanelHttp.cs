using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalPanel;

// Signal 账号面板的本机网页服务：SignalPanel.ps1 的主循环（第 2600~2847 行）里“谁能访问、怎么回”的部分，
// 以及 Send-Json / Send-Html / Test-PanelToken / Read-Body。具体每个接口做什么，后面几步再搬。
//
// 比较规则照 PowerShell：-eq / -ne / -in 不分大小写，-ceq / -ccontains 区分大小写，.StartsWith 区分大小写。
//
// 比 PowerShell 版多一道：Host 头必须是 127.0.0.1:端口 或 localhost:端口（HostAllowed）。
// HttpListener 监听 http://127.0.0.1:端口/ 并不会替我们挡别的 Host（测试里实测 Host: evil.example 也回 200），
// PowerShell 版因此可以被 DNS 重绑定：恶意网站把自己的域名解析到 127.0.0.1，就能以“同源”读 /api/state，
// 甚至读面板页里的会话密钥。正常使用中指挥舱、Signal 网页桥、面板页都用 127.0.0.1:7790（网页桥登录页另外认 localhost）。

// 面板收到的一个请求。测试时用假的实现，不用真开端口。
internal interface IPanelRequest
{
    string Method { get; }
    string Path { get; }          // 不含查询串，已解码（HttpListenerRequest.Url.AbsolutePath）
    string RawUrl { get; }        // 原样，含查询串
    bool FromLoopback { get; }
    long ContentLength { get; }   // 没有长度（分块传输）时为 -1
    string Header(string name);   // 没有时返回 ""
    string Query(string name);    // 没有时返回 ""
    Stream Body { get; }
}

internal sealed class PanelReply
{
    public int Status = 200;
    public string ContentType = "application/json; charset=utf-8";
    public byte[] Body = Array.Empty<byte>();
    public readonly Dictionary<string, string> Headers = new(StringComparer.OrdinalIgnoreCase);

    static readonly JsonSerializerOptions Compact = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver() };

    public static PanelReply Json(JsonNode body, int status = 200) =>
        new() { Status = status, Body = Encoding.UTF8.GetBytes(body?.ToJsonString(Compact) ?? "null") };

    public static PanelReply Error(string message, int status) => Json(new JsonObject { ["error"] = message }, status);

    public static PanelReply Empty(int status) => new() { Status = status, ContentType = null };
}

internal static class PanelSecurity
{
    public static readonly string[] ExtensionOrigins = { "chrome-extension://ckimpoegidoklmlkmkccfmbdmfigmgfm", "chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc" };

    // 面板会话密钥：32 字节随机数，base64url 不带等号（和 PowerShell 版一样）
    public static string NewToken()
    {
        byte[] bytes = RandomNumberGenerator.GetBytes(32);
        return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    static bool Eq(string a, string b) => string.Equals(a ?? "", b ?? "", StringComparison.OrdinalIgnoreCase);
    static bool CEq(string a, string b) => string.Equals(a ?? "", b ?? "", StringComparison.Ordinal);
    static bool IsExtension(string origin) => Array.IndexOf(ExtensionOrigins, origin) >= 0;   // -ccontains

    // Host 头只认本机地址（挡 DNS 重绑定，见文件开头）
    public static bool HostAllowed(IPanelRequest req, int port)
    {
        string host = req.Header("Host");
        return CEq(host, "127.0.0.1:" + port) || Eq(host, "localhost:" + port);
    }

    // 每个回复都带的头；返回值 = 这是不是指挥舱设置页里嵌着的面板（只有它允许被嵌进 https://beyond.ui）
    public static bool ApplyCommonHeaders(IPanelRequest req, PanelReply res, string host)
    {
        res.Headers["Cache-Control"] = "no-store";
        res.Headers["X-Content-Type-Options"] = "nosniff";
        bool settingsFrame = CEq(req.Method, "GET") && CEq(req.RawUrl, "/?manage=1&embed=cockpit") &&
            CEq(req.Header("Host"), host) && req.FromLoopback &&
            CEq(req.Header("Sec-Fetch-Mode"), "navigate") && CEq(req.Header("Sec-Fetch-Dest"), "iframe") &&
            CEq(req.Header("Referer"), "https://beyond.ui/");
        if (settingsFrame) res.Headers["Content-Security-Policy"] = "frame-ancestors https://beyond.ui";
        else res.Headers["X-Frame-Options"] = "DENY";
        return settingsFrame;
    }

    // 一般接口的总闸。返回 null = 放行；否则直接回这个错误。
    public static PanelReply Gate(IPanelRequest req, bool settingsFrame, string token, int port)
    {
        string origin = req.Header("Origin");
        bool entryNavigation = Eq(req.Method, "GET") && Eq(req.Path, "/") &&
            Eq(req.Header("Sec-Fetch-Mode"), "navigate") && Eq(req.Header("Sec-Fetch-Dest"), "document");
        if (!entryNavigation && !settingsFrame &&
            ((origin != "" && !Eq(origin, "http://127.0.0.1:" + port) && !Eq(origin, "http://localhost:" + port)) || Eq(req.Header("Sec-Fetch-Site"), "cross-site")))
            return PanelReply.Error("拒绝其他网站访问本机账户面板", 403);
        bool isPanelToken = token != null && CEq(req.Header("Authorization"), "Bearer " + token);
        bool readOnlyApi = Eq(req.Path, "/api/state") || Eq(req.Path, "/api/cockpit-health");
        bool publicPage = Eq(req.Path, "/") || Eq(req.Path, "/bt-signal.js") || Eq(req.Path, "/bt-signal.css") || Eq(req.Path, "/bt-logo.png");
        if (!publicPage && req.Path.StartsWith("/api/", StringComparison.Ordinal) && !readOnlyApi && !isPanelToken)
            return PanelReply.Error("面板会话无效，请刷新账户面板", 401);
        if (req.Path.StartsWith("/api/", StringComparison.Ordinal) && !Eq(req.Method, "GET") && !Eq(req.Header("X-Signal-Panel"), "1"))
            return PanelReply.Error("请刷新账户面板后重试", 403);
        return null;
    }

    // /api/bt-data-locations：只给本机的指挥舱扩展读（GET）
    public static PanelReply GateDataLocations(IPanelRequest req, PanelReply res, string host)
    {
        string origin = req.Header("Origin");
        string extensionOrigin = IsExtension(origin) ? origin : ExtensionOrigins[0];
        if (!req.FromLoopback || !Eq(req.Header("Host"), host) || !Eq(origin, extensionOrigin))
            return PanelReply.Error("仅供本机指挥舱读取", 403);
        res.Headers["Access-Control-Allow-Origin"] = origin;
        res.Headers["Vary"] = "Origin";
        if (!Eq(req.Method, "GET")) return PanelReply.Error("只读接口", 405);
        return null;
    }

    // /api/bt-media-bridges：指挥舱扩展，或本机程序带 X-Beyond-Media: 1（GET）
    public static PanelReply GateMediaBridges(IPanelRequest req, PanelReply res, string host)
    {
        string origin = req.Header("Origin");
        bool extension = IsExtension(origin);
        bool localClient = origin == "" && !Eq(req.Header("Sec-Fetch-Site"), "cross-site") && Eq(req.Header("X-Beyond-Media"), "1");
        if (!Eq(req.Method, "GET") || !Eq(req.Header("Host"), host) || !req.FromLoopback || (!extension && !localClient))
            return PanelReply.Error("local-extension-only", 403);
        if (extension) { res.Headers["Access-Control-Allow-Origin"] = origin; res.Headers["Vary"] = "Origin"; }
        return null;
    }

    // /api/bt-translation-library：面板自己的页面、指挥舱扩展，或本机程序（不带 Origin、不是浏览器跨站请求）
    public static PanelReply GateTranslationLibrary(IPanelRequest req, PanelReply res, string host)
    {
        string libraryOrigin = "http://" + host;
        string origin = req.Header("Origin");
        string extensionOrigin = IsExtension(origin) ? origin : ExtensionOrigins[0];
        string site = req.Header("Sec-Fetch-Site");
        bool trustedOrigin = Eq(origin, libraryOrigin) || Eq(origin, extensionOrigin);
        bool trustedClient = origin == "" && (site == "" || Eq(site, "none"));
        if (!req.FromLoopback || !Eq(req.Header("Host"), host) || (!trustedOrigin && !trustedClient))
            return PanelReply.Error("统一通道库仅供本机指挥舱使用", 403);
        if (trustedOrigin) { res.Headers["Access-Control-Allow-Origin"] = origin; res.Headers["Vary"] = "Origin"; }
        if (Eq(req.Method, "OPTIONS"))
        {
            var requested = req.Header("Access-Control-Request-Headers").ToLowerInvariant().Split(',')
                .Select(h => h.Trim()).Where(h => h != "");
            if (!trustedOrigin || !Eq(req.Header("Access-Control-Request-Method"), "POST") ||
                requested.Any(h => h != "content-type" && h != "x-beyond-channels"))
                return PanelReply.Error("统一库预检来源无效", 403);
            res.Headers["Access-Control-Allow-Methods"] = "POST";
            res.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-Beyond-Channels";
            return PanelReply.Empty(204);
        }
        if (!Eq(req.Method, "POST") || !Eq(req.Header("X-Beyond-Channels"), "1")) return PanelReply.Error("统一库请求无效", 403);
        if (req.ContentLength > 2097152) return PanelReply.Error("统一库请求过大", 413);
        return null;
    }

    // /api/bt-web-audio：只给指挥舱扩展，POST 带 X-Beyond-Audio: 1；预检单独回
    public static PanelReply GateWebAudio(IPanelRequest req, PanelReply res, string host)
    {
        string origin = req.Header("Origin");
        if (Eq(req.Method, "OPTIONS") && req.FromLoopback && Eq(req.Header("Host"), host) && IsExtension(origin) &&
            Eq(req.Header("Access-Control-Request-Method"), "POST"))
        {
            res.Headers["Access-Control-Allow-Origin"] = origin;
            res.Headers["Access-Control-Allow-Methods"] = "POST";
            res.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-Beyond-Audio";
            res.Headers["Vary"] = "Origin";
            return PanelReply.Empty(204);
        }
        if (!req.FromLoopback || !Eq(req.Header("Host"), host) || !IsExtension(origin) ||
            !Eq(req.Header("X-Beyond-Audio"), "1") || !Eq(req.Method, "POST"))
            return PanelReply.Error("语音接口仅供本机指挥舱使用", 403);
        res.Headers["Access-Control-Allow-Origin"] = origin;
        res.Headers["Vary"] = "Origin";
        return null;
    }

    // 请求体：必须带长度、最多 1 MiB、UTF-8 JSON。空的返回 null。
    public static JsonNode ReadBody(IPanelRequest req)
    {
        if (req.ContentLength < 0 || req.ContentLength > 1048576) throw new PanelStoreException("请求体过大或缺少长度");
        using var reader = new StreamReader(req.Body, new UTF8Encoding(false), false, 8192, true);
        var buffer = new char[8192];
        var text = new StringBuilder();
        int n;
        while ((n = reader.Read(buffer, 0, buffer.Length)) > 0)
        {
            text.Append(buffer, 0, n);
            if (text.Length > 1048576) throw new PanelStoreException("请求体过大");
        }
        string s = text.ToString();
        if (Encoding.UTF8.GetByteCount(s) > 1048576) throw new PanelStoreException("请求体过大");
        if (s.Trim() == "") return null;
        try { return JsonNode.Parse(s); }
        catch (JsonException) { throw new PanelStoreException("请求内容不是有效的 JSON"); }
    }

    // 面板页：把会话密钥写进 <head> 里的 meta，页面上的脚本读它再带着访问接口
    public static PanelReply Html(string templatePath, string token)
    {
        string html = File.ReadAllText(templatePath, Encoding.UTF8);
        html = html.Replace("</head>", "<meta name=\"bt-panel-token\" content=\"" + WebUtility.HtmlEncode(token) + "\"></head>");
        var res = new PanelReply { ContentType = "text/html; charset=utf-8", Body = Encoding.UTF8.GetBytes(html) };
        res.Headers["Cache-Control"] = "no-store";
        return res;
    }
}

// 真正开端口的服务。
// PowerShell 版是单线程，一个慢请求（比如某个账号的网页端 1 秒没回应）会让整个面板跟着卡住。这里：
// - 读请求（GET / HEAD / OPTIONS）并行处理，互不等待；
// - 改东西的请求（POST / PATCH / DELETE 等）一个接一个，互相不会交叉改账号文件；改的时候读请求照常进行
//   （账号文件都是整体原子替换，读到的要么是旧的要么是新的）；
// - 自带门禁的接口（翻译库、网页录音等）各管各的状态，不占用上面的写锁。
internal sealed class PanelServer : IDisposable
{
    public delegate Task<PanelReply> Handler(IPanelRequest req, PanelReply res);

    readonly HttpListener listener = new();
    readonly SemaphoreSlim writes = new(1, 1);

    static bool IsRead(string method) =>
        method.Equals("GET", StringComparison.OrdinalIgnoreCase) || method.Equals("HEAD", StringComparison.OrdinalIgnoreCase) || method.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase);
    readonly List<(string method, string path, Handler handler)> routes = new();
    readonly Dictionary<string, (Func<IPanelRequest, PanelReply, string, PanelReply> gate, Handler handler)> special = new(StringComparer.OrdinalIgnoreCase);
    readonly Action<string> log;
    public readonly int Port;
    public readonly string Token;
    public string Host => "127.0.0.1:" + Port;

    public PanelServer(int port, string token, Action<string> log)
    {
        Port = port;
        Token = token;
        this.log = log ?? (_ => { });
        listener.Prefixes.Add("http://" + Host + "/");
    }

    // 普通接口（过总闸）。path 不分大小写，和 PowerShell 的 -eq 一样。
    public void Map(string method, string path, Handler handler) => routes.Add((method, path, handler));

    // 路径带参数的接口，如 ^/api/accounts/([^/]+)$（不分大小写，和 PowerShell 的 -match 一样）
    readonly List<(string method, System.Text.RegularExpressions.Regex pattern, Func<IPanelRequest, PanelReply, System.Text.RegularExpressions.Match, Task<PanelReply>> handler)> patterns = new();
    public void MapPattern(string method, string pattern, Func<IPanelRequest, PanelReply, System.Text.RegularExpressions.Match, Task<PanelReply>> handler) =>
        patterns.Add((method, new System.Text.RegularExpressions.Regex(pattern, System.Text.RegularExpressions.RegexOptions.IgnoreCase), handler));

    // 自带门禁的接口（不过总闸，先过自己的 gate）
    public void MapSpecial(string path, Func<IPanelRequest, PanelReply, string, PanelReply> gate, Handler handler) => special[path] = (gate, handler);

    internal static string ListenError(int port, int code) => code switch
    {
        183 or 32 or 10048 => $"Signal 账号面板要用的端口 {port} 被别的程序占用了。请关闭占用该端口的程序后重新打开出海指挥舱。",
        5 or 10013 => $"Windows 拒绝了 Signal 账号面板监听本机端口 {port} 的请求（错误码 {code}）。请检查本机网络访问权限。",
        _ => $"Signal 账号面板无法启动本机服务（端口 {port}，Windows 错误码 {code}）。请将此错误码提供给技术支持。"
    };

    public void Start()
    {
        try { listener.Start(); }
        catch (HttpListenerException e) { throw new PanelStoreException(ListenError(Port, e.NativeErrorCode)); }
        _ = Task.Run(AcceptLoop);
    }

    readonly SemaphoreSlim slots = new(32, 32);
    async Task AcceptLoop()
    {
        while (listener.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = await listener.GetContextAsync(); }
            catch (Exception) when (!listener.IsListening) { return; }
            catch (Exception e) { log("accept: " + e.Message); continue; }
            if (!slots.Wait(0))
            {
                try { ctx.Response.StatusCode = 503; ctx.Response.Close(); } catch { }
                continue;
            }
            _ = Task.Run(async () =>
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(2));
                using var registration = timeout.Token.Register(() => { try { ctx.Response.Abort(); } catch { } });
                try { await Serve(ctx, timeout.Token); }
                catch (Exception e) { log(e.ToString()); }
                finally { slots.Release(); }
            });
        }
    }

    async Task Serve(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = new ListenerRequest(ctx.Request);
        var res = await Handle(req, ct);
        try { Write(ctx.Response, res); } catch { }
    }

    // 处理一个请求：加上读写规则和出错兜底（测试直接调它）
    public async Task<PanelReply> Handle(IPanelRequest req, CancellationToken ct = default)
    {
        try { return await Dispatch(req, ct); }
        catch (Exception e)
        {
            log(e.ToString());
            return PanelReply.Error((e as PanelStoreException)?.PublicMessage ?? "请求处理失败", 500);
        }
    }

    readonly object readGate = new();
    int readers;
    TaskCompletionSource drained;
    volatile bool migrating;
    public async Task<PanelReply> Dispatch(IPanelRequest req, CancellationToken ct = default)
    {
        var res = new PanelReply();
        var reply = await DispatchCore(req, res, ct);
        // 门禁 / 接口里设的头（no-store、跨域允许等）合进最终回复；最终回复自己设的优先
        foreach (var h in res.Headers) reply.Headers.TryAdd(h.Key, h.Value);
        return reply;
    }

    async Task<PanelReply> DispatchCore(IPanelRequest req, PanelReply res, CancellationToken ct)
    {
        bool settingsFrame = PanelSecurity.ApplyCommonHeaders(req, res, Host);
        if (!PanelSecurity.HostAllowed(req, Port))
            return PanelReply.Error("拒绝其他网站访问本机账户面板", 403);
        bool isSpecial = special.TryGetValue(req.Path, out var own);
        if (isSpecial && own.gate(req, res, Host) is PanelReply denied) return denied;
        bool reader = IsRead(req.Method) || isSpecial;
        if (reader)
        {
            lock (readGate)
            {
                if (migrating)
                {
                    if (req.FromLoopback && req.Method == "GET" && req.Path == "/api/state" && req.Header("Origin") == "https://beyond.ui")
                    {
                        res.Headers["Access-Control-Allow-Origin"] = "https://beyond.ui";
                        res.Headers["Vary"] = "Origin";
                    }
                    return PanelReply.Error("存储迁移中，请稍后重试", 423);
                }
                readers++;
            }
        }
        try
        {
            if (isSpecial) return await own.handler(req, res);
            var reply = PanelSecurity.Gate(req, settingsFrame, Token, Port);
            if (reply == null)
            {
                bool migration = req.Path.Equals("/api/storage", StringComparison.OrdinalIgnoreCase);
                bool exclusive = !reader;
                if (exclusive) await writes.WaitAsync(ct);
                if (exclusive && migrating)
                {
                    writes.Release();
                    reply = PanelReply.Error("存储迁移中，请稍后重试", 423);
                }
                else
                {
                    try
                    {
                        if (exclusive && migration)
                        {
                            lock (readGate)
                            {
                                migrating = true;
                                drained = readers == 0 ? null : new(TaskCreationOptions.RunContinuationsAsynchronously);
                            }
                            writes.Release();
                            if (drained != null) await drained.Task.WaitAsync(ct);
                        }
                        var route = routes.FirstOrDefault(r => string.Equals(r.method, req.Method, StringComparison.OrdinalIgnoreCase) &&
                            string.Equals(r.path, req.Path, StringComparison.OrdinalIgnoreCase));
                        if (route.handler != null) reply = await route.handler(req, res);
                        else
                        {
                            reply = null;
                            foreach (var p in patterns)
                            {
                                if (!string.Equals(p.method, req.Method, StringComparison.OrdinalIgnoreCase)) continue;
                                var m = p.pattern.Match(req.Path);
                                if (m.Success) { reply = await p.handler(req, res, m); break; }
                            }
                            reply ??= PanelReply.Error("not found", 404);
                        }
                    }
                    finally
                    {
                        if (exclusive && migration) lock (readGate) { migrating = false; drained = null; }
                        else if (exclusive) writes.Release();
                    }
                }
            }
            return reply;
        }
        finally
        {
            if (reader) lock (readGate) if (--readers == 0) drained?.TrySetResult();
        }
    }

    static void Write(HttpListenerResponse response, PanelReply reply)
    {
        try
        {
            response.StatusCode = reply.Status;
            foreach (var h in reply.Headers) response.Headers[h.Key] = h.Value;
            if (reply.ContentType != null) response.ContentType = reply.ContentType;
            if (reply.Body.Length > 0) response.OutputStream.Write(reply.Body, 0, reply.Body.Length);
        }
        finally { response.Close(); }
    }

    public void Dispose()
    {
        try { listener.Stop(); } catch { }
        try { listener.Close(); } catch { }
    }

    sealed class ListenerRequest : IPanelRequest
    {
        readonly HttpListenerRequest r;
        public ListenerRequest(HttpListenerRequest r) { this.r = r; }
        public string Method => r.HttpMethod;
        public string Path => r.Url?.AbsolutePath ?? "/";
        public string RawUrl => r.RawUrl ?? "";
        public bool FromLoopback
        {
            get
            {
                var addr = r.RemoteEndPoint?.Address;
                if (addr?.IsIPv4MappedToIPv6 == true) addr = addr.MapToIPv4();
                return addr != null && IPAddress.IsLoopback(addr);
            }
        }
        public long ContentLength => r.ContentLength64;
        public string Header(string name) => r.Headers[name] ?? "";
        public string Query(string name) => r.QueryString[name] ?? "";
        public Stream Body => r.InputStream;
    }
}
