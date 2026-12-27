using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// 面板网页服务（src/SignalPanel/PanelHttp.cs）的测试：每条门禁规则照 SignalPanel.ps1 主循环逐条核对，
// 最后真开一个端口走一遍。
static class HttpTests
{
    const string Token = "tok-ABC_123";
    const int Port = 7790;
    const string Ext = "chrome-extension://ckimpoegidoklmlkmkccfmbdmfigmgfm";

    internal sealed class FakeRequest : IPanelRequest
    {
        public string Method { get; set; } = "GET";
        public string Path { get; set; } = "/";
        public string RawUrl { get; set; }
        public bool FromLoopback { get; set; } = true;
        public long ContentLength { get; set; } = -1;
        public Dictionary<string, string> Headers = new(StringComparer.OrdinalIgnoreCase) { ["Host"] = "127.0.0.1:7790" };
        public Dictionary<string, string> QueryValues = new();
        public string Header(string name) => Headers.TryGetValue(name, out var v) ? v : "";
        public string Query(string name) => QueryValues.TryGetValue(name, out var v) ? v : "";
        public Stream Body { get; set; } = Stream.Null;
    }

    static FakeRequest Req(string method, string path, params (string, string)[] headers)
    {
        var r = new FakeRequest { Method = method, Path = path, RawUrl = path };
        foreach (var (k, v) in headers) r.Headers[k] = v;
        return r;
    }

    static int Status(FakeRequest r, bool frame = false) => PanelSecurity.Gate(r, frame, Token, Port)?.Status ?? 200;

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
        Check(PanelServer.ListenError(Port, 6).Contains("错误码 6") && !PanelServer.ListenError(Port, 6).Contains("占用"), "server: invalid handle is not a port conflict");
        Check(PanelServer.ListenError(Port, 5).Contains("权限"), "server: permission denied is distinct from a port conflict");
        string Err(PanelReply r) => r == null ? "" : (string)JsonNode.Parse(r.Body)["error"];

        // ---- 总闸 ----
        Check(Status(Req("GET", "/", ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "document"), ("Sec-Fetch-Site", "cross-site"))) == 200, "gate: top-level navigation to / allowed even cross-site");
        var cross = PanelSecurity.Gate(Req("GET", "/api/state", ("Sec-Fetch-Site", "cross-site")), false, Token, Port);
        Check(cross?.Status == 403 && Err(cross) == "拒绝其他网站访问本机账户面板", "gate: cross-site fetch rejected");
        Check(Status(Req("GET", "/api/state", ("Origin", "https://evil.example"))) == 403, "gate: foreign Origin rejected");
        Check(Status(Req("GET", "/api/state", ("Origin", "HTTP://127.0.0.1:7790"))) == 200, "gate: own Origin allowed (case-insensitive like -ne)");
        Check(Status(Req("GET", "/api/state")) == 200, "gate: /api/state readable without token");
        Check(Status(Req("GET", "/API/COCKPIT-HEALTH")) == 200, "gate: read-only list is case-insensitive like -in");
        Check(Status(Req("GET", "/api/state", ("Origin", "http://localhost:7790"))) == 200 &&
              Status(Req("GET", "/api/state", ("Origin", "http://localhost:7791"))) == 403 &&
              Status(Req("GET", "/api/state", ("Origin", "http://localhost:7790"), ("Sec-Fetch-Site","cross-site"))) == 403,
              "gate: localhost requires exact port and same site");
        var noToken = PanelSecurity.Gate(Req("GET", "/api/accounts"), false, Token, Port);
        Check(noToken?.Status == 401 && Err(noToken) == "面板会话无效，请刷新账户面板", "gate: other API needs token");
        Check(Status(Req("GET", "/api/accounts", ("Authorization", "Bearer " + Token))) == 200, "gate: token accepted");
        Check(Status(Req("GET", "/api/accounts", ("Authorization", "bearer " + Token))) == 401, "gate: token compare is case-sensitive like -ceq");
        Check(Status(Req("GET", "/api/accounts", ("Authorization", "Bearer " + Token.ToLowerInvariant()))) == 401, "gate: token value is case-sensitive");
        Check(Status(Req("GET", "/API/accounts")) == 401, "gate: uppercase API requires a token");
        Check(Status(Req("POST", "/aPi/start", ("Authorization", "Bearer " + Token))) == 403, "gate: mixed case write requires marker");
        var noMark = PanelSecurity.Gate(Req("POST", "/api/start", ("Authorization", "Bearer " + Token)), false, Token, Port);
        Check(noMark?.Status == 403 && Err(noMark) == "请刷新账户面板后重试", "gate: writes need X-Signal-Panel: 1");
        Check(Status(Req("POST", "/api/start", ("Authorization", "Bearer " + Token), ("X-Signal-Panel", "1"))) == 200, "gate: write with token and marker allowed");
        var frame = Req("GET", "/", ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "iframe"), ("Referer", "https://beyond.ui/"), ("Origin", "https://beyond.ui"));
        frame.RawUrl = "/?manage=1&embed=cockpit";
        var fr = new PanelReply();
        bool isFrame = PanelSecurity.ApplyCommonHeaders(frame, fr, "127.0.0.1:7790");
        Check(isFrame && fr.Headers["Content-Security-Policy"] == "frame-ancestors https://beyond.ui" && !fr.Headers.ContainsKey("X-Frame-Options"), "headers: cockpit settings iframe may be framed by beyond.ui");
        Check(Status(frame, isFrame) == 200, "gate: cockpit settings iframe passes despite Origin");
        frame.Headers["Referer"] = "https://evil.example/";
        var nf = new PanelReply();
        Check(!PanelSecurity.ApplyCommonHeaders(frame, nf, "127.0.0.1:7790") && nf.Headers["X-Frame-Options"] == "DENY" && nf.Headers["Cache-Control"] == "no-store" && nf.Headers["X-Content-Type-Options"] == "nosniff", "headers: everything else DENY + no-store + nosniff");

        // ---- 自带门禁的接口 ----
        var dl = new PanelReply();
        Check(PanelSecurity.GateDataLocations(Req("GET", "/api/bt-data-locations", ("Origin", Ext)), dl, "127.0.0.1:7790") == null && dl.Headers["Access-Control-Allow-Origin"] == Ext, "data-locations: extension GET allowed with CORS");
        Check(PanelSecurity.GateDataLocations(Req("GET", "/api/bt-data-locations"), new PanelReply(), "127.0.0.1:7790")?.Status == 403, "data-locations: no Origin rejected");
        Check(PanelSecurity.GateDataLocations(Req("POST", "/api/bt-data-locations", ("Origin", Ext)), new PanelReply(), "127.0.0.1:7790")?.Status == 405, "data-locations: read-only");
        var remote = Req("GET", "/api/bt-data-locations", ("Origin", Ext)); remote.FromLoopback = false;
        Check(PanelSecurity.GateDataLocations(remote, new PanelReply(), "127.0.0.1:7790")?.Status == 403, "data-locations: non-loopback rejected");

        Check(PanelSecurity.GateMediaBridges(Req("GET", "/api/bt-media-bridges", ("X-Beyond-Media", "1")), new PanelReply(), "127.0.0.1:7790") == null, "media-bridges: local client with marker allowed");
        Check(PanelSecurity.GateMediaBridges(Req("GET", "/api/bt-media-bridges"), new PanelReply(), "127.0.0.1:7790")?.Status == 403, "media-bridges: no marker rejected");
        Check(PanelSecurity.GateMediaBridges(Req("GET", "/api/bt-media-bridges", ("X-Beyond-Media", "1"), ("Sec-Fetch-Site", "cross-site")), new PanelReply(), "127.0.0.1:7790")?.Status == 403, "media-bridges: cross-site rejected");

        var pre = Req("OPTIONS", "/api/bt-translation-library", ("Origin", Ext), ("Access-Control-Request-Method", "POST"), ("Access-Control-Request-Headers", "Content-Type, X-Beyond-Channels"));
        var preRes = new PanelReply();
        Check(PanelSecurity.GateTranslationLibrary(pre, preRes, "127.0.0.1:7790")?.Status == 204 && preRes.Headers["Access-Control-Allow-Headers"] == "Content-Type, X-Beyond-Channels", "library: extension preflight answered 204");
        pre.Headers["Access-Control-Request-Headers"] = "content-type, x-evil";
        Check(PanelSecurity.GateTranslationLibrary(pre, new PanelReply(), "127.0.0.1:7790")?.Status == 403, "library: preflight with extra header rejected");
        Check(PanelSecurity.GateTranslationLibrary(Req("POST", "/api/bt-translation-library", ("X-Beyond-Channels", "1")), new PanelReply(), "127.0.0.1:7790") == null, "library: local client POST allowed");
        Check(PanelSecurity.GateTranslationLibrary(Req("POST", "/api/bt-translation-library", ("X-Beyond-Channels", "1"), ("Sec-Fetch-Site", "same-site")), new PanelReply(), "127.0.0.1:7790")?.Status == 403, "library: browser request without Origin rejected");
        var big = Req("POST", "/api/bt-translation-library", ("X-Beyond-Channels", "1")); big.ContentLength = 2097153;
        Check(PanelSecurity.GateTranslationLibrary(big, new PanelReply(), "127.0.0.1:7790")?.Status == 413, "library: over 2 MiB rejected");

        Check(PanelSecurity.GateWebAudio(Req("POST", "/api/bt-web-audio", ("Origin", Ext), ("X-Beyond-Audio", "1")), new PanelReply(), "127.0.0.1:7790") == null, "web-audio: extension POST allowed");
        Check(PanelSecurity.GateWebAudio(Req("POST", "/api/bt-web-audio", ("X-Beyond-Audio", "1")), new PanelReply(), "127.0.0.1:7790")?.Status == 403, "web-audio: no Origin rejected");

        // ---- 请求体 ----
        JsonNode Body(string s, long len = -2)
        {
            var b = Encoding.UTF8.GetBytes(s);
            var r = new FakeRequest { Method = "POST", Path = "/api/start", Body = new MemoryStream(b), ContentLength = len == -2 ? b.Length : len };
            return PanelSecurity.ReadBody(r);
        }
        Check((string)Body("{\"name\":\"Account2\"}")?["name"] == "Account2", "body: JSON parsed");
        Check(Body("") == null, "body: empty is null");
        string be = "";
        try { Body("{}", -1); } catch (PanelStoreException e) { be = e.Message; }
        Check(be == "请求体过大或缺少长度", "body: missing length rejected");
        be = "";
        try { Body("{}", 1048577); } catch (PanelStoreException e) { be = e.Message; }
        Check(be == "请求体过大或缺少长度", "body: over 1 MiB rejected");

        // ---- 页面注入会话密钥 ----
        string tpl = Path.Combine(Path.GetTempPath(), "bt-panel-tpl-" + Guid.NewGuid().ToString("N") + ".html");
        File.WriteAllText(tpl, "<html><head><title>面板</title></head><body></body></html>");
        try
        {
            var html = PanelSecurity.Html(tpl, "a\"<b");
            string text = Encoding.UTF8.GetString(html.Body);
            Check(text.Contains("<meta name=\"bt-panel-token\" content=\"a&quot;&lt;b\"></head>") && text.Contains("面板") && html.ContentType == "text/html; charset=utf-8", "html: token meta injected and escaped");
        }
        finally { File.Delete(tpl); }
        string token = PanelSecurity.NewToken();
        Check(token.Length == 43 && !token.Contains('=') && !token.Contains('+') && !token.Contains('/'), "token: 32 bytes base64url");

        // ---- 真开端口 ----
        int port;
        using (var probe = new TcpListener(IPAddress.Loopback, 0)) { probe.Start(); port = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop(); }
        using var server = new PanelServer(port, Token, _ => { });
        int calls = 0;
        server.Map("GET", "/api/state", async (req, res) => { Interlocked.Increment(ref calls); await Task.Yield(); return PanelReply.Json(new JsonObject { ["ok"] = true, ["中文"] = "账号" }); });
        const string businessError = "目标磁盘可用空间不足，请换一个磁盘";
        server.Map("POST", "/api/business-error", (req, res) => throw new PanelStoreException(businessError, userFacing: true));
        server.Map("POST", "/api/import", (_, _) => throw new PanelStoreException(@"C:\private\profile at System.IO.File"));
        server.Map("POST", "/api/boom", (req, res) => throw new InvalidOperationException("出错了"));
        server.Start();
        using var http = new HttpClient();
        string baseUrl = "http://127.0.0.1:" + port;
        var state = http.GetAsync(baseUrl + "/api/state").Result;
        string stateText = state.Content.ReadAsStringAsync().Result;
        Check(state.StatusCode == HttpStatusCode.OK && stateText == "{\"ok\":true,\"中文\":\"账号\"}" && state.Headers.CacheControl?.NoStore == true &&
              state.Headers.GetValues("X-Frame-Options").Single() == "DENY" && state.Content.Headers.ContentType?.ToString() == "application/json; charset=utf-8", "server: JSON reply with security headers");
        var missing = http.GetAsync(baseUrl + "/nope").Result;
        Check(missing.StatusCode == HttpStatusCode.NotFound, "server: unknown path 404");
        foreach (var (path, expected) in new[] { ("/api/business-error", businessError), ("/api/boom", "请求处理失败"), ("/api/import", "请求处理失败") })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, baseUrl + path) { Content = new StringContent("{}") };
            request.Headers.Add("Authorization", "Bearer " + Token);
            request.Headers.Add("X-Signal-Panel", "1");
            using var response = http.SendAsync(request).Result;
            Check(response.StatusCode == HttpStatusCode.InternalServerError &&
                  (string)JsonNode.Parse(response.Content.ReadAsStringAsync().Result)["error"] == expected,
                  "server: public error message for " + path);
        }
        var rebind = new HttpRequestMessage(HttpMethod.Get, baseUrl + "/api/state");
        rebind.Headers.Host = "evil.example:" + port;
        var rebindRes = http.SendAsync(rebind).Result;
        Check(rebindRes.StatusCode == HttpStatusCode.Forbidden && calls == 1, "server: foreign Host header refused (DNS rebinding)");
        var local = new HttpRequestMessage(HttpMethod.Get, baseUrl + "/api/state");
        local.Headers.Host = "localhost:" + port;
        Check(http.SendAsync(local).Result.StatusCode == HttpStatusCode.OK && calls == 2, "server: localhost Host still allowed");
        var many = Enumerable.Range(0, 20).Select(_ => http.GetAsync(baseUrl + "/api/state")).ToArray();
        Task.WaitAll(many);
        Check(many.All(t => t.Result.StatusCode == HttpStatusCode.OK) && calls == 22, "server: 20 concurrent requests all served");
        // ---- 读写并发规则 ----
        using (var conc = new PanelServer(0, Token, _ => { }))
        {
            int inWrite = 0, maxInWrite = 0;
            conc.Map("GET", "/api/slow-read", async (req, res) => { await Task.Delay(1500); return PanelReply.Json(new JsonObject { ["ok"] = true }); });
            conc.Map("GET", "/api/fast-read", (req, res) => Task.FromResult(PanelReply.Json(new JsonObject { ["ok"] = true })));
            conc.Map("POST", "/api/slow-write", async (req, res) =>
            {
                int now = Interlocked.Increment(ref inWrite);
                lock (conc) maxInWrite = Math.Max(maxInWrite, now);
                await Task.Delay(700);
                Interlocked.Decrement(ref inWrite);
                return PanelReply.Json(new JsonObject { ["ok"] = true });
            });
            FakeRequest R(string method, string path)
            {
                var r = new FakeRequest { Method = method, Path = path, RawUrl = path };
                r.Headers["Authorization"] = "Bearer " + Token;
                r.Headers["X-Signal-Panel"] = "1";
                r.Headers["Host"] = "127.0.0.1:0";
                return r;
            }
            var readDone = new TaskCompletionSource();
            var entered = new TaskCompletionSource();
            conc.Map("GET", "/api/pending", async (_, _) => { await readDone.Task; return PanelReply.Json(new JsonObject()); });
            var pendingRead = conc.Handle(R("GET", "/api/pending"));
            var release = new TaskCompletionSource();
            conc.Map("POST", "/api/storage", async (_, _) => { entered.SetResult(); await release.Task; return PanelReply.Json(new JsonObject()); });
            conc.MapSpecial("/api/bt-data-locations", PanelSecurity.GateDataLocations, (_, _) => throw new Exception("access during migration"));
            var move = conc.Handle(R("POST", "/api/storage"));
            var locations = R("GET", "/api/bt-data-locations");
            locations.Headers["Origin"] = Ext;
            var blockedLocations = conc.Handle(locations).Result;
            Check(blockedLocations.Status == 423 && blockedLocations.Headers.GetValueOrDefault("Access-Control-Allow-Origin") == Ext,
                "migration blocks special reads and preserves allowed CORS");
            Check(conc.Handle(R("GET", "/api/fast-read")).Result.Status == 423, "migration blocks store reads");
            var settings = R("GET", "/api/state");
            settings.Headers["Origin"] = "https://beyond.ui";
            settings.Headers["Sec-Fetch-Site"] = "cross-site";
            var locked = conc.Handle(settings).Result;
            Check(locked.Status == 423 && locked.Headers.GetValueOrDefault("Cache-Control") == "no-store" &&
                locked.Headers.GetValueOrDefault("Access-Control-Allow-Origin") == "https://beyond.ui", "migration: settings can read no-store 423");
            settings.Headers["Host"] = "evil.example:0";
            var denied = conc.Handle(settings).Result;
            Check(denied.Status == 403 && !denied.Headers.ContainsKey("Access-Control-Allow-Origin"), "migration: reject foreign Host before 423");
            settings.Headers["Host"] = conc.Host;
            settings.Headers["Origin"] = "https://evil.example";
            Check(!conc.Handle(settings).Result.Headers.ContainsKey("Access-Control-Allow-Origin"), "migration: no CORS for unrelated sites");
            Check(!entered.Task.IsCompleted && !pendingRead.IsCompleted, "migration waits for readers");
            readDone.SetResult();
            Check(pendingRead.Result.Status == 200 && entered.Task.Wait(2000), "migration resumes after drain");
            release.SetResult();
            Check(move.Result.Status == 200, "migration finishes");
            settings.Headers["Origin"] = "https://beyond.ui";
            Check(conc.Handle(settings).Result.Status == 403, "settings cannot fetch cross-origin state after migration");
            var slots = new BeyondShell.SignalBridge.TranslationQueue.PrioritySlots(1);
            slots.WaitAsync(false, default).GetAwaiter().GetResult();
            var history = slots.WaitAsync(false, default);
            using var cancelled = new CancellationTokenSource();
            var abandoned = slots.WaitAsync(true, cancelled.Token);
            var draft = slots.WaitAsync(true, default);
            cancelled.Cancel();
            slots.Release();
            Check(draft.Wait(2000) && !history.IsCompleted && SpinWait.SpinUntil(()=>abandoned.IsCanceled,2000),
                "interactive translation overtakes history and cancelled waiters");
            slots.Release();
            Check(history.Wait(2000), "history resumes when interactive translation completes");
            slots.Release();
            var queue = new BeyondShell.SignalBridge.TranslationQueue(() => 1000L);
            using var limit = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
            limit.Headers.TryAddWithoutValidation("Retry-After", "60");
            var blocked = queue.Block("a", limit, "long");
            limit.Headers.Remove("Retry-After");
            limit.Headers.TryAddWithoutValidation("Retry-After", "1");
            Check(queue.Block("a", limit, "short", manual:true) == blocked && queue.Remaining("b").ms == 0,
                "manual retry cannot shorten another cooldown");
            for (int i = 0; i < 540; i++) queue.Block("key"+i, limit, "cooldown");
            var field = queue.GetType().GetField("routes", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            Check(((System.Collections.IDictionary)field.GetValue(queue)).Count == 512, "bounded cooling routes");
            var held = new List<IDisposable>();
            try
            {
                for (int i = 0; i < 512; i++) held.Add(queue.Enter("held"+i, true, default).GetAwaiter().GetResult());
                bool full = false;
                try { queue.Remaining("overflow"); } catch (IOException) { full = true; }
                Check(full && ((System.Collections.IDictionary)field.GetValue(queue)).Count == 512, "all pinned routes reject overflow");
            }
            finally { foreach (var lease in held) lease.Dispose(); }
            var slowRead = conc.Handle(R("GET", "/api/slow-read"));
            var sw2 = System.Diagnostics.Stopwatch.StartNew();
            var fast = conc.Handle(R("GET", "/api/fast-read")).Result;
            Check(fast.Status == 200 && sw2.ElapsedMilliseconds < 400, "concurrency: slow read does not hold up other reads (" + sw2.ElapsedMilliseconds + " ms)");
            slowRead.Wait();
            var w1 = conc.Handle(R("POST", "/api/slow-write"));
            using var expired = new CancellationTokenSource();
            expired.Cancel();
            var queued = conc.Handle(R("POST", "/api/slow-write"), expired.Token);
            Check(queued.IsCompleted && queued.Result.Status != 200, "timed out write cannot execute later");
            var w2 = conc.Handle(R("POST", "/api/slow-write"));
            sw2.Restart();
            var readDuringWrite = conc.Handle(R("GET", "/api/fast-read")).Result;
            long readMs = sw2.ElapsedMilliseconds;
            Task.WaitAll(w1, w2);
            long bothMs = sw2.ElapsedMilliseconds;
            Check(readDuringWrite.Status == 200 && readMs < 400, "concurrency: reads not blocked by a running write (" + readMs + " ms)");
            Check(w1.Result.Status == 200 && w2.Result.Status == 200 && maxInWrite == 1 && bothMs >= 1300, "concurrency: writes still one at a time (" + bothMs + " ms, max " + maxInWrite + " at once)");
        }

        string busy = "";
        try { using var second = new PanelServer(port, Token, _ => { }); second.Start(); } catch (PanelStoreException e) { busy = e.Message; }
        Check(busy.Contains("被别的程序占用了"), "server: port in use reported in Chinese");
        return fails;
    }
}
