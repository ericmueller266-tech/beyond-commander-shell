using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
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

    static X509Certificate2 SelfSignedCert()
    {
        using var rsa = RSA.Create(2048);
        var req = new CertificateRequest("CN=127.0.0.1", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var san = new SubjectAlternativeNameBuilder();
        san.AddIpAddress(IPAddress.Loopback);
        req.CertificateExtensions.Add(san.Build());
        using var cert = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(7));
        return new X509Certificate2(cert.Export(X509ContentType.Pfx, "test"), "test", X509KeyStorageFlags.UserKeySet | X509KeyStorageFlags.Exportable);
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
        using var lan = new BridgeLan(tmp, tmp, 9302, port,
            (req, _) => Task.FromResult(new BridgeReply(200, new JsonObject { ["ok"] = true, ["path"] = req.RawUrl }).ToHttp()),
            () => Array.Empty<LanNet>(),
            () => Task.FromResult((SelfSignedCert(), "AA:BB:CC")));
        try
        {
            var view = lan.ConfigureAsync(new JsonObject { ["enabled"] = true, ["username"] = "alice", ["password"] = "SecretPassword123!" }, default).GetAwaiter().GetResult();
            Check((bool)view["enabled"] && (bool)view["listening"] && (string)view["username"] == "alice", "lan: ConfigureAsync enables and starts HTTPS listener");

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

            // Authenticated GET /api/lan blocked (host-only)
            using var lanAdmin = new HttpRequestMessage(HttpMethod.Get, origin + "/api/lan");
            lanAdmin.Headers.Add("Cookie", cookiePair);
            Check(http.SendAsync(lanAdmin).GetAwaiter().GetResult().StatusCode == HttpStatusCode.Forbidden, "lan: /api/lan blocked for remote LAN session");

            // Logout invalidates session
            using var logout = new HttpRequestMessage(HttpMethod.Post, origin + "/lan/logout");
            logout.Headers.Add("Origin", origin);
            logout.Headers.Add("Cookie", cookiePair);
            Check(http.SendAsync(logout).GetAwaiter().GetResult().StatusCode == HttpStatusCode.OK, "lan: logout succeeds");
            using var afterLogout = new HttpRequestMessage(HttpMethod.Get, origin + "/api/status");
            afterLogout.Headers.Add("Cookie", cookiePair);
            Check(http.SendAsync(afterLogout).GetAwaiter().GetResult().StatusCode == HttpStatusCode.Unauthorized, "lan: session invalidated after logout");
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

        return fails;
    }
}
