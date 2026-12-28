using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using BeyondShell;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static class LanTests
{
    static int FreePort()
    {
        using var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        return ((IPEndPoint)l.LocalEndpoint).Port;
    }

    internal static async Task CheckEventDeadline()
    {
        using var stop = new CancellationTokenSource();
        using var events = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        using var plain = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        using var response = new HttpResponseMessage(HttpStatusCode.OK);
        response.Content = new StringContent("data: ok\n\n", Encoding.UTF8, "text/event-stream");
        using var output = new MemoryStream();
        events.CancelAfter(500);
        await BridgeLan.WriteHttpResponseAsync(output,"GET",response,events,events.Token);
        using var normal = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") };
        plain.CancelAfter(500);
        await BridgeLan.WriteHttpResponseAsync(Stream.Null,"GET",normal,plain,plain.Token);
        try { await Task.Delay(3000,plain.Token); } catch (OperationCanceledException) { }
        if (!plain.IsCancellationRequested || events.IsCancellationRequested ||
            !Encoding.UTF8.GetString(output.ToArray()).Contains("data: ok"))
            throw new Exception("LAN event stream deadline did not differ from ordinary requests");
        stop.Cancel();
        if (!events.IsCancellationRequested) throw new Exception("LAN event stream survived shutdown");
        Console.WriteLine("PASS LAN event stream outlives request deadline but stops with the service");
    }

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

        // 1. RFC 7914 scrypt test vector (RFC 7914 Section 12: P="password", S="NaCl", N=1024, r=8, p=16, dkLen=64)
        byte[] rfcVec = BridgeLan.Scrypt("password"u8.ToArray(), "NaCl"u8.ToArray(), 1024, 8, 16, 64);
        string rfcHex = Convert.ToHexString(rfcVec).ToLowerInvariant();
        Check(rfcHex == "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640",
            "lan: RFC 7914 scrypt matches standard test vector");
        // Node.js crypto.scryptSync('MyStrongPass123!', '0123456789abcdef0123456789abcdef', 32) compatibility
        string nodeHex = Convert.ToHexString(BridgeLan.Scrypt("MyStrongPass123!"u8.ToArray(), "0123456789abcdef0123456789abcdef"u8.ToArray())).ToLowerInvariant();
        Check(nodeHex == "a88e21c09bfb556dab46627eaae5e88cc7f58bb6f16764c9d73132b9fdc8e6e8",
            "lan: scrypt matches Node.js crypto.scryptSync byte-for-byte");

        // 2. PasswordRecordAsync & PasswordMatchesAsync (N=16384, r=8, p=1, dkLen=32 — Node crypto.scrypt default)
        var rec = BridgeLan.PasswordRecordAsync("MyStrongPass123!").GetAwaiter().GetResult();
        Check(BridgeLan.PasswordMatchesAsync("MyStrongPass123!", rec).GetAwaiter().GetResult(), "lan: scrypt password record verifies");
        Check(!BridgeLan.PasswordMatchesAsync("WrongPass123456!", rec).GetAwaiter().GetResult(), "lan: wrong password rejected");

        // 3. PrivateIPv4 & LocalPeer subnet matching
        Check(BridgeLan.PrivateIPv4("192.168.1.50") && BridgeLan.PrivateIPv4("10.0.0.5") && BridgeLan.PrivateIPv4("172.16.0.1"), "lan: PrivateIPv4 accepts RFC1918");
        Check(!BridgeLan.PrivateIPv4("8.8.8.8") && !BridgeLan.PrivateIPv4("172.32.0.1"), "lan: PrivateIPv4 rejects public IPs");
        var nets = new[] { new LanNet("Wi-Fi", "192.168.1.10", "255.255.255.0") };
        Check(BridgeLan.LocalPeer(IPAddress.Parse("192.168.1.99"), nets), "lan: LocalPeer accepts same subnet");
        Check(!BridgeLan.LocalPeer(IPAddress.Parse("192.168.2.99"), nets), "lan: LocalPeer rejects different subnet");
        Check(BridgeLan.LocalPeer(IPAddress.Loopback, nets), "lan: LocalPeer accepts loopback");

        // 4. End-to-end HTTPS listener: login page, login cookie, authenticated API, forbidden /api/lan, logout
        string tmp = Path.Combine(Path.GetTempPath(), "bt-lan-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tmp);
        int port = FreePort();
        bool OnlyLoopback() => System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties()
            .GetActiveTcpListeners().Where(e => e.Port == port).Select(e => e.Address).SequenceEqual([IPAddress.Loopback]);
        using var lan = new BridgeLan(tmp, tmp, 9302, port,
            (req, _) => Task.FromResult(new BridgeReply(200, new JsonObject { ["ok"] = true, ["path"] = req.RawUrl }).ToHttp()),
            () => Array.Empty<LanNet>(), loopbackOnly: true);
        try
        {
            Check(!BridgeLan.ValidTarget("other/path") && !BridgeLan.ValidTarget("//other") &&
                BridgeLan.ValidTarget("/api/status"), "lan: only origin-form request targets");
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            Check(lan.TryBeginLogin("a", now) && !lan.TryBeginLogin("a", now) &&
                lan.TryBeginLogin("b", now) && !lan.TryBeginLogin("c", now), "lan: reserve hash capacity per source");
            lan.EndLogin("a", false);
            lan.EndLogin("b", false);
            for (int i = 0; i < 260; i++)
            {
                string ip = "10.0.0." + (i % 256);
                if (!lan.TryBeginLogin(ip, now)) throw new Exception("login cache filled too early");
                lan.EndLogin(ip, true);
            }
            for (int i = 0; i < 3; i++)
            {
                if (!lan.TryBeginLogin("10.0.0.0", now)) throw new Exception("early rate limit");
                lan.EndLogin("10.0.0.0", true);
            }
            Check(lan.TryBeginLogin("new", now) && !lan.TryBeginLogin("10.0.0.0", now), "lan: evict least recent, keep active limit");
            lan.EndLogin("new", true);
            var view = lan.ConfigureAsync(new JsonObject { ["enabled"] = true, ["username"] = "alice", ["password"] = "SecretPassword123!" }, default).GetAwaiter().GetResult();
            Check((bool)view["enabled"] && (bool)view["listening"] && (string)view["username"] == "alice", "lan: ConfigureAsync enables and starts HTTPS listener");
            if (!(bool)view["listening"])
                throw new InvalidOperationException($"Test HTTPS listener failed to start: {view["error"]}");

            Check(OnlyLoopback(), "lan: test HTTPS listener binds only to loopback");
            string tlsFile = Path.Combine(tmp, "tls.json");
            var metadata = JsonNode.Parse(File.ReadAllText(tlsFile)).AsObject();
            string pass = SecureFile.Decode(Convert.FromBase64String((string)metadata["sealedPassphrase"]), out bool plain);
            Check(!plain && !metadata.ContainsKey("passphrase"), "lan: TLS metadata protected at creation");
            metadata.Remove("sealedPassphrase");
            metadata["passphrase"] = pass;
            File.WriteAllText(tlsFile, metadata.ToJsonString());
            lan.ConfigureAsync(new JsonObject { ["enabled"] = true, ["username"] = "alice" }, default).GetAwaiter().GetResult();
            Check(!File.ReadAllText(tlsFile).Contains(pass), "lan: legacy TLS metadata migrated before HTTPS login");
            foreach (bool corruptKey in new[] { false, true })
            {
                var old = JsonNode.Parse(File.ReadAllText(tlsFile)).AsObject();
                if (corruptKey) File.WriteAllBytes(Path.Combine(tmp, "server.pfx"), [0, 1, 2]);
                else
                {
                    var damaged = Convert.FromBase64String(old["sealedPassphrase"].ToString());
                    damaged[^1] ^= 1;
                    old["sealedPassphrase"] = Convert.ToBase64String(damaged);
                    File.WriteAllText(tlsFile, old.ToJsonString());
                }
                var repaired = lan.ConfigureAsync(new JsonObject { ["enabled"] = true, ["username"] = "alice" }, default).GetAwaiter().GetResult();
                Check((bool)repaired["listening"] && JsonNode.Parse(File.ReadAllText(tlsFile))["fingerprint"].ToString() != old["fingerprint"].ToString(),
                    "lan: replace unusable TLS " + (corruptKey ? "key" : "secret"));
            }
            using var handler = new HttpClientHandler
            {
                UseProxy = false,
                UseCookies = false,
                ServerCertificateCustomValidationCallback = (_, _, _, _) => true
            };
            using var http = new HttpClient(handler);
            string origin = $"https://127.0.0.1:{port}";

            // Unauthenticated GET / returns login HTML
            var loginPage = http.GetAsync(origin + "/").GetAwaiter().GetResult();
            string html = loginPage.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            Check(loginPage.StatusCode == HttpStatusCode.OK && html.Contains("局域网 Signal 登录"), "lan: unauthenticated GET / serves login HTML");

            // Unauthenticated API returns 401
            var unauthApi = http.GetAsync(origin + "/api/status").GetAwaiter().GetResult();
            Check(unauthApi.StatusCode == HttpStatusCode.Unauthorized, "lan: unauthenticated API returns 401");

            // POST /lan/login without X-Signal-LAN rejected
            using var badHdr = new HttpRequestMessage(HttpMethod.Post, origin + "/lan/login")
            {
                Content = new StringContent("""{"username":"alice","password":"SecretPassword123!"}""", Encoding.UTF8, "application/json")
            };
            badHdr.Headers.Add("Origin", origin);
            Check(http.SendAsync(badHdr).GetAwaiter().GetResult().StatusCode == HttpStatusCode.Forbidden, "lan: login without X-Signal-LAN rejected");

            // POST /lan/login with malformed JSON returns 400 cleanly
            using var badJson = new HttpRequestMessage(HttpMethod.Post, origin + "/lan/login")
            {
                Content = new StringContent("{not-json", Encoding.UTF8, "application/json")
            };
            badJson.Headers.Add("Origin", origin);
            badJson.Headers.Add("X-Signal-LAN", "1");
            Check(http.SendAsync(badJson).GetAwaiter().GetResult().StatusCode == HttpStatusCode.BadRequest, "lan: malformed login JSON returns 400");
            using var oversized = new HttpRequestMessage(HttpMethod.Post, origin + "/lan/login")
            {
                Content = new StringContent(new string(' ',4097), Encoding.UTF8, "application/json")
            };
            oversized.Headers.Add("Origin", origin);
            oversized.Headers.Add("X-Signal-LAN", "1");
            using var rejected = http.SendAsync(oversized).GetAwaiter().GetResult();
            Check(rejected.StatusCode == HttpStatusCode.BadRequest &&
                JsonNode.Parse(rejected.Content.ReadAsStringAsync().GetAwaiter().GetResult())["error"].ToString()=="请求内容过长",
                "lan: oversized login rejected before parsing");

            // POST /lan/login with valid credentials issues __Host-signal-lan-9302 cookie
            using var goodLogin = new HttpRequestMessage(HttpMethod.Post, origin + "/lan/login")
            {
                Content = new StringContent("""{"username":"alice","password":"SecretPassword123!"}""", Encoding.UTF8, "application/json")
            };
            goodLogin.Headers.Add("Origin", origin);
            goodLogin.Headers.Add("X-Signal-LAN", "1");
            var loginRes = http.SendAsync(goodLogin).GetAwaiter().GetResult();
            string setCookie = loginRes.Headers.TryGetValues("Set-Cookie", out var vals) ? vals.FirstOrDefault() ?? "" : "";
            string cookiePair = setCookie.Split(';', 2)[0];
            Check(loginRes.StatusCode == HttpStatusCode.OK && cookiePair.StartsWith("__Host-signal-lan-9302="), "lan: valid login sets __Host cookie");

            // Authenticated GET /api/status reaches inner handler
            using var authedApi = new HttpRequestMessage(HttpMethod.Get, origin + "/api/status");
            authedApi.Headers.Add("Cookie", cookiePair);
            var apiRes = http.SendAsync(authedApi).GetAwaiter().GetResult();
            string apiBody = apiRes.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            Check(apiRes.StatusCode == HttpStatusCode.OK && apiBody.Contains("/api/status"), "lan: authenticated API forwarded to bridge handler");

            const int fileLimit = 25 << 20;
            foreach (int length in new[] { fileLimit-1, fileLimit, fileLimit+1 })
            {
                var encoded = Convert.ToBase64String(new byte[length]);
                Check(BridgeSendApi.DecodedLength(encoded)==length, "lan: decoded size " + length);
                if (length != fileLimit) continue;
                using var upload = new HttpRequestMessage(HttpMethod.Post, origin + "/api/conversations/test/send");
                upload.Headers.Add("Cookie", cookiePair);
                upload.Headers.Add("Origin", origin);
                upload.Content = new StringContent("{\"files\":[{\"base64\":\"" + encoded + "\"}]}", Encoding.UTF8, "application/json");
                using var sent = http.SendAsync(upload).GetAwaiter().GetResult();
                Check(sent.StatusCode == HttpStatusCode.OK, "lan: 25 MiB reaches handler");
            }
            using var large = new HttpRequestMessage(HttpMethod.Post, origin + "/api/conversations/test/send");
            large.Headers.ExpectContinue = true;
            large.Headers.Add("Cookie", cookiePair);
            large.Headers.Add("Origin", origin);
            large.Content = new ByteArrayContent(new byte[BridgeSendApi.SendLimit+1]);
            using var tooLarge = http.SendAsync(large).GetAwaiter().GetResult();
            Check((int)tooLarge.StatusCode==413, "lan: request above 48 MiB returns 413");

            // Authenticated GET /api/lan blocked (host-only)
            using var lanAdmin = new HttpRequestMessage(HttpMethod.Get, origin + "/api/lan");
            lanAdmin.Headers.Add("Cookie", cookiePair);
            Check(http.SendAsync(lanAdmin).GetAwaiter().GetResult().StatusCode == HttpStatusCode.Forbidden, "lan: /api/lan blocked for remote LAN session");

            foreach (var path in new[] { "/api/gif/key", "/api/link-device", "/api/translation-diagnostic", "/api/adult-gif/recent" })
            {
                using var localOnly = new HttpRequestMessage(path.EndsWith("recent") ? HttpMethod.Delete : HttpMethod.Post, origin + path);
                localOnly.Headers.Add("Origin", origin);
                localOnly.Headers.Add("Cookie", cookiePair);
                using var denied = http.SendAsync(localOnly).GetAwaiter().GetResult();
                Check(denied.StatusCode == HttpStatusCode.Forbidden, "lan: authenticated local-only " + path);
            }

            // Logout invalidates session
            using var logout = new HttpRequestMessage(HttpMethod.Post, origin + "/lan/logout");
            logout.Headers.Add("Origin", origin);
            logout.Headers.Add("Cookie", cookiePair);
            Check(http.SendAsync(logout).GetAwaiter().GetResult().StatusCode == HttpStatusCode.OK, "lan: logout succeeds");
            using var afterLogout = new HttpRequestMessage(HttpMethod.Get, origin + "/api/status");
            afterLogout.Headers.Add("Cookie", cookiePair);
            Check(http.SendAsync(afterLogout).GetAwaiter().GetResult().StatusCode == HttpStatusCode.Unauthorized, "lan: session invalidated after logout");
            lan.CloseListener();
            File.Delete(Path.Combine(tmp, "server.pfx"));
            using var reopened = new BridgeLan(tmp, tmp, 9302, port, null, () => Array.Empty<LanNet>(), loopbackOnly: true);
            reopened.InitializeAsync().GetAwaiter().GetResult();
            Check((bool)reopened.View()["listening"], "lan: repair missing key on startup");
            Check(OnlyLoopback(), "lan: recovered test HTTPS listener binds only to loopback");
        }
        finally
        {
            lan.Dispose();
            try { Directory.Delete(tmp, true); } catch { }
        }

        // 5. BridgeHost --self-test with rendered page-api.rendered.json
        string workTmp = Path.Combine(Path.GetTempPath(), "bt-bridge-host-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(workTmp, "src"));
        Directory.CreateDirectory(Path.Combine(workTmp, "public"));
        try
        {
            File.WriteAllText(Path.Combine(workTmp, "src", "page-api.rendered.json"),
                """{"install":"(function(){return 'installed'})()","drain":"(function(){return {installed:true,events:[]}})()","build":"test-build"}""");
            int exit = BridgeHost.Run(["--signal-bridge", "--work", workTmp, "--signal-panel-account=TestAcct", "--self-test"]);
            Check(exit == 0, "bridge-host: --self-test loads rendered scripts and exits 0");
        }
        finally { try { Directory.Delete(workTmp, true); } catch { } }

        // 6. BridgeLoginWindow: shows once per episode, resets on ready, reports on 3rd failure
        {
            long clock = 1000;
            string stage = "qr";
            int shownCount = 0;
            string reported = "";
            using var win = new BridgeLoginWindow(
                _ => Task.FromResult(new JsonObject { ["stage"] = stage }),
                _ => { shownCount++; return Task.CompletedTask; },
                () => clock,
                msg => reported = msg);
            win.TickAsync().GetAwaiter().GetResult();
            win.TickAsync().GetAwaiter().GetResult();
            Check(shownCount == 1, "login-window: shows only once per QR episode");
            stage = "ready";
            win.TickAsync().GetAwaiter().GetResult();
            stage = "linking";
            clock += 20000;
            win.TickAsync().GetAwaiter().GetResult();
            Check(shownCount == 2, "login-window: resets after ready and shows on next login episode");

            using var failing = new BridgeLoginWindow(
                _ => Task.FromResult(new JsonObject { ["stage"] = "qr" }),
                _ => throw new InvalidOperationException("boom"),
                () => clock,
                msg => reported = msg);
            for (int i = 0; i < 3; i++) { clock += 20000; failing.TickAsync().GetAwaiter().GetResult(); }
            Check(reported.Contains("Signal 登录窗口暂未自动显示"), "login-window: reports user hint after 3 consecutive failures");
        }

        // 7. AccountRunner.InstallBridgeZip native manifest validation without node.exe
        {
            string pkgTmp = Path.Combine(Path.GetTempPath(), "bt-native-zip-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(pkgTmp);
            try
            {
                string srcDir = Path.Combine(pkgTmp, "srcpkg", "signalwebapp-main");
                Directory.CreateDirectory(Path.Combine(srcDir, "src"));
                Directory.CreateDirectory(Path.Combine(srcDir, "public"));
                Directory.CreateDirectory(Path.Combine(srcDir, "scripts"));
                File.WriteAllText(Path.Combine(srcDir, "package.json"), "{}");
                File.WriteAllText(Path.Combine(srcDir, "public", "index.html"), "<html></html>");
                File.WriteAllText(Path.Combine(srcDir, "public", "app.js"), "// app");
                File.WriteAllText(Path.Combine(srcDir, "src", "server.js"), "// server");
                File.WriteAllText(Path.Combine(srcDir, "src", "bridge.js"), "// bridge");
                File.WriteAllText(Path.Combine(srcDir, "src", "cdp.js"), "// cdp");
                File.WriteAllText(Path.Combine(srcDir, "scripts", "validate-bundle.mjs"), "// validate");
                File.WriteAllText(Path.Combine(srcDir, "src", "page-api.rendered.json"),
                    """{"install":"(function(){return 'installed'})()","drain":"(function(){return {installed:true,events:[]}})()","build":"test-build"}""");
                string HashFile(string p) { using var s = File.OpenRead(p); return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant(); }
                var files = new JsonObject
                {
                    ["package.json"] = HashFile(Path.Combine(srcDir, "package.json")),
                    ["src/page-api.rendered.json"] = HashFile(Path.Combine(srcDir, "src", "page-api.rendered.json"))
                };
                File.WriteAllText(Path.Combine(srcDir, "bundle-manifest.json"), new JsonObject { ["version"] = 1, ["files"] = files }.ToJsonString());
                string zipFile = Path.Combine(pkgTmp, "signalwebapp-main.zip");
                System.IO.Compression.ZipFile.CreateFromDirectory(Path.Combine(pkgTmp, "srcpkg"), zipFile);

                string rootDir = Path.Combine(pkgTmp, "root");
                string dataDir = Path.Combine(pkgTmp, "data");
                Directory.CreateDirectory(rootDir);
                Directory.CreateDirectory(dataDir);
                var places = new BeyondShell.SignalPanel.PanelPlaces { Here = pkgTmp, Root = rootDir, UseSystem = false, Env = _ => null };
                var store = new BeyondShell.SignalPanel.PanelStore(rootDir, dataDir);
                var runner = new BeyondShell.SignalPanel.AccountRunner(store, places);
                runner.InstallBridgeZip(new FileInfo(zipFile));
                Check(File.Exists(Path.Combine(store.Work, "src", "page-api.rendered.json")), "account-runner: InstallBridgeZip validates native C# bundle without node.exe");
            }
            finally { try { Directory.Delete(pkgTmp, true); } catch { } }
        }

        return fails;
    }
}
