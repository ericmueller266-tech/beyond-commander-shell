using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// 面板剩下的接口：页面和资源、指挥舱工作台窗口绑定账号、数据位置、在线网页端、统一通道库、迁移存储（src/SignalPanel/PanelApp.Extras.cs、PanelApp.Storage.cs）
static class ExtrasTests
{
    internal static bool LargeLibraryRoundTrip(string root)
    {
        const int count = 167;
        var changes = new JsonArray();
        for (int i = 0; i < count; i++)
            changes.Add(new JsonObject {
                ["id"] = $"custom:00000000-0000-0000-0000-{i:D12}", ["baseRevision"] = 0,
                ["profile"] = new JsonObject { ["key"] = new string('测',4096), ["baseUrl"] = "https://example.org" }
            });
        string file = Path.Combine(root, "large-channels.json");
        var request = new JsonObject { ["op"] = "mutate", ["changes"] = changes };
        var saved = ChannelLibrary.Handle(file, request.ToJsonString(PanelPaths.Compact));
        var read = ChannelLibrary.Handle(file, """{"op":"read"}""");
        return saved.status == 200 && read.status == 200 && read.body["items"].AsArray().Count == count &&
               JsonNode.DeepEquals(saved.body, read.body) && new FileInfo(file).Length <= 2 * 1024 * 1024;
    }

    static int FreePort() { var l = new TcpListener(IPAddress.Loopback, 0); l.Start(); int p = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop(); return p; }

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

        string root = Path.Combine(Path.GetTempPath(), "bt-panel-extras-" + Guid.NewGuid().ToString("N"));
        var places = new PanelPlaces
        {
            Here = Path.Combine(root, "here"), Root = Path.Combine(root, "signalwebapp"),
            LocalAppData = Path.Combine(root, "lad"), UserProfile = Path.Combine(root, "home"), AppData = Path.Combine(root, "roaming"),
            ProgramFiles = Path.Combine(root, "pf"), ProgramFilesX86 = Path.Combine(root, "pf86"),
            Desktop = Path.Combine(root, "desk"), Startup = Path.Combine(root, "startup"), UseSystem = false, ShortcutPlaces = Array.Empty<string>(),
        };
        places.Env = k => k == "BT_PROFILE" ? Path.Combine(root, "btprofile") : null;
        foreach (string d in new[] { places.Here, places.Root, places.Desktop }) Directory.CreateDirectory(d);
        File.WriteAllText(Path.Combine(places.Here, "panel.html"), "<html><head><title>管理</title></head><body>manage</body></html>", new UTF8Encoding(false));
        File.WriteAllText(Path.Combine(places.Here, "bt-signal.html"), "<html><head></head><body>workspace</body></html>", new UTF8Encoding(false));
        File.WriteAllText(Path.Combine(places.Here, "bt-signal.js"), "console.log(1)");
        File.WriteAllBytes(Path.Combine(places.Here, "bt-logo.png"), new byte[] { 0x89, 0x50, 0x4E, 0x47 });
        string ext = Path.Combine(root, "btprofile", "Profile 1", "Local Extension Settings", "ckimpoegidoklmlkmkccfmbdmfigmgfm");
        Directory.CreateDirectory(ext);
        File.WriteAllBytes(Path.Combine(ext, "000003.log"), new byte[1234]);
        string dataRoot = Path.Combine(root, "SignalData");
        var store = new PanelStore(places.Root, dataRoot);
        Directory.CreateDirectory(Path.Combine(dataRoot, "Account2"));
        store.SaveAccounts(new JsonArray(new JsonObject { ["name"] = "Account2", ["dataDir"] = Path.Combine(dataRoot, "Account2"), ["cdpPort"] = 9399, ["webPort"] = AccountTests.FreePort(), ["showWindow"] = false, ["note"] = "老号" }));
        var app = new PanelApp(store, places);
        int port = FreePort();
        string token = PanelSecurity.NewToken();
        using var server = new PanelServer(port, token, _ => { });
        app.Register(server);
        server.Start();
        using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(30) };
        string url = "http://127.0.0.1:" + port;
        (int code, string text, HttpResponseMessage r) Send(string method, string path, string json = null, Dictionary<string, string> headers = null)
        {
            var msg = new HttpRequestMessage(new HttpMethod(method), url + path);
            foreach (var h in headers ?? new()) msg.Headers.TryAddWithoutValidation(h.Key, h.Value);
            if (json != null) msg.Content = new StringContent(json, Encoding.UTF8, "application/json");
            var r = http.SendAsync(msg).Result;
            return ((int)r.StatusCode, r.Content.ReadAsStringAsync().Result, r);
        }
        var panel = new Dictionary<string, string> { ["Authorization"] = "Bearer " + token, ["X-Signal-Panel"] = "1" };
        JsonNode J(string s) { try { return JsonNode.Parse(s); } catch { return null; } }

        try
        {
            // ---- 页面 ----
            var page = Send("GET", "/", headers: new() { ["Sec-Fetch-Mode"] = "navigate", ["Sec-Fetch-Dest"] = "document" });
            Check(page.code == 200 && page.text.Contains("workspace") && page.text.Contains("<meta name=\"bt-panel-token\" content=\"" + token + "\"></head>"), "page: workspace page with session token");
            var manage = Send("GET", "/?manage=1", headers: new() { ["Sec-Fetch-Mode"] = "navigate", ["Sec-Fetch-Dest"] = "document" });
            Check(manage.code == 200 && manage.text.Contains("manage") && manage.r.Headers.TryGetValues("X-Frame-Options", out var xf) && xf.First() == "DENY", "page: manage page, not embeddable by other sites");
            var js = Send("GET", "/bt-signal.js");
            Check(js.code == 200 && js.r.Content.Headers.ContentType.ToString() == "text/javascript; charset=utf-8" && js.text == "console.log(1)", "page: script asset");
            Check(Send("GET", "/bt-logo.png").r.Content.Headers.ContentType.MediaType == "image/png", "page: logo asset");

            // ---- 工作台窗口 ↔ 账号 ----
            string profile = "Profile 1!'()*~/:中%";
            string scope = "bt49:Profile%201!'()*~%2F%3A%E4%B8%AD%25:part";   // PowerShell ConvertTo-BTPart 实算的结果
            string ws = new JsonObject { ["profileId"] = profile, ["partitionId"] = "part", ["identityId"] = "id-1", ["scope"] = scope, ["label"] = new string('名', 130) }.ToJsonString(PanelPaths.Compact);
            var wrong = Send("POST", "/api/bt-workspace", "{\"op\":\"resolve\",\"workspace\":" + ws.Replace(scope, "bt49:x:part") + "}", panel);
            Check(wrong.code == 500 && (string)J(wrong.text)["error"] == "窗口标识对不上，账号没有改动。", "workspace: scope must match PowerShell escaping exactly");
            var resolved = J(Send("POST", "/api/bt-workspace", "{\"op\":\"resolve\",\"workspace\":" + ws + "}", panel).text);
            Check(resolved?["account"] == null && resolved["available"].AsArray().Count == 1 && ((string)resolved["workspace"]["label"]).Length == 120 &&
                  string.Join(",", resolved.AsObject().Select(p => p.Key)) == "workspace,account,available,signalReady,nodeReady,nodeDiagnostic,bridgeReady,bridgeError",
                  "workspace: unbound window lists free accounts, label cut to 120");
            var created = J(Send("POST", "/api/bt-workspace", "{\"op\":\"create\",\"workspace\":" + ws + "}", panel).text);
            var again = J(Send("POST", "/api/bt-workspace", "{\"op\":\"create\",\"workspace\":" + ws + "}", panel).text);
            string createdName = (string)created?["account"]?["name"];
            Check(createdName != null && (string)again["account"]["name"] == createdName && store.GetAccounts().Count == 2, "workspace: create twice gives the same account");
            Check((string)store.GetAccounts().OfType<JsonObject>().First(a => (string)a["name"] == createdName)["btWorkspace"]["scope"] == scope, "workspace: binding saved with account");
            var bindOther = Send("POST", "/api/bt-workspace", "{\"op\":\"bind\",\"name\":\"Account2\",\"workspace\":" + ws + "}", panel);
            Check(bindOther.code == 500 && J(bindOther.text)["error"].ToString() == "这个窗口已经绑定了账号，原来的绑定没有改动。", "workspace: never silently rebinds");
            var ws2 = ws.Replace(":part", ":p2").Replace("\"part\"", "\"p2\"");
            var legacyBad = Send("POST", "/api/bt-workspace", "{\"op\":\"bind\",\"name\":\"Account2\",\"legacy\":{\"name\":\"Account2\",\"url\":\"http://127.0.0.1:1/\",\"dataDir\":\"x\"},\"workspace\":" + ws2 + "}", panel);
            Check(legacyBad.code == 500 && J(legacyBad.text)["error"].ToString().StartsWith("旧账号记录与当前配置不同"), "workspace: legacy record must match");
            var bound = J(Send("POST", "/api/bt-workspace", "{\"op\":\"bind\",\"name\":\"Account2\",\"workspace\":" + ws2 + "}", panel).text);
            Check((string)bound?["account"]?["name"] == "Account2" && (bool)store.GetAccounts().OfType<JsonObject>().First(a => (string)a["name"] == "Account2")["autoStart"], "workspace: bind free account, autoStart defaults on");
            var settings = J(Send("POST", "/api/bt-workspace", "{\"op\":\"settings\",\"autoStart\":false,\"workspace\":" + ws2 + "}", panel).text);
            Check(settings?["account"]?["autoStart"]?.GetValue<bool>() == false, "workspace: settings saved");
            Check(Send("POST", "/api/bt-workspace", "{\"op\":\"settings\",\"autoStart\":\"no\",\"workspace\":" + ws2 + "}", panel).code == 500, "workspace: settings must be boolean");
            Check(Send("POST", "/api/bt-workspace", "{\"op\":\"Resolve\",\"workspace\":" + ws2 + "}", panel).code == 500, "workspace: op names are case-sensitive");

            // ---- 数据位置 / 在线网页端 / 通道库（只给指挥舱扩展） ----
            string extOrigin = PanelSecurity.ExtensionOrigins[0];
            Check(Send("GET", "/api/bt-data-locations").code == 403, "data locations: refused without extension origin");
            var loc = Send("GET", "/api/bt-data-locations", headers: new() { ["Origin"] = extOrigin });
            var locJ = J(loc.text);
            Check(loc.code == 200 && loc.r.Headers.GetValues("Access-Control-Allow-Origin").First() == extOrigin && (long)locJ["web"][0]["bytes"] == 1234 && (string)locJ["web"][0]["profile"] == "Profile 1" &&
                  (string)locJ["signalNotes"] == Path.Combine(store.Work, "notes-v2") && locJ["accounts"].AsArray().Count == 2, "data locations: extension profile and account folders");
            var bridges = Send("GET", "/api/bt-media-bridges", headers: new() { ["X-Beyond-Media"] = "1" });
            Check(bridges.code == 200 && J(bridges.text)["bridges"].AsArray().Count == 0, "media bridges: no running accounts listed");
            Check(Send("GET", "/api/bt-media-bridges", headers: new() { ["X-Beyond-Media"] = "1", ["Sec-Fetch-Site"] = "cross-site" }).code == 403, "media bridges: cross-site refused");
            var lib = Send("POST", "/api/bt-translation-library", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"deepl\",\"baseRevision\":0,\"profile\":{\"key\":\"dk\"}}]}", new() { ["Origin"] = extOrigin, ["X-Beyond-Channels"] = "1" });
            Check(lib.code == 200 && (int)J(lib.text)["revision"] == 1 && File.Exists(Path.Combine(store.Root, "translation-channels-v1.json")), "translation library: saved through panel without Node");
            var stale = Send("POST", "/api/bt-translation-library", "{\"op\":\"mutate\",\"changes\":[{\"id\":\"deepl\",\"baseRevision\":0,\"profile\":{\"key\":\"x\"}}]}", new() { ["Origin"] = extOrigin, ["X-Beyond-Channels"] = "1" });
            Check(stale.code == 409, "translation library: concurrent edit refused (409)");
            Check(Send("POST", "/api/bt-translation-library", "{\"op\":\"read\"}", new() { ["Origin"] = "https://evil.example", ["X-Beyond-Channels"] = "1" }).code == 403, "translation library: other sites refused");
            var audio = Send("POST", "/api/bt-web-audio", "{}", new() { ["Origin"] = "https://evil.example", ["X-Beyond-Audio"] = "1" });
            Check(audio.code == 403 && (string)J(audio.text)["error"] == "语音接口仅供本机指挥舱使用", "web audio: other sites refused with original message");
            var audioHeaders = new Dictionary<string,string> { ["Origin"]=extOrigin, ["X-Beyond-Audio"]="1" };
            var health = Send("POST", "/api/bt-web-audio", """{"op":"status"}""", audioHeaders);
            Check(health.code == 200 && J(health.text)?["ready"] != null &&
                health.r.Headers.GetValues("Access-Control-Allow-Origin").Single() == extOrigin, "web audio: extension status via native service");
            Check(Send("POST", "/api/bt-web-audio", """{"op":"shutdown"}""", audioHeaders).code == 400, "web audio: extension cannot stop panel");
            Check(Send("POST", "/api/bt-web-audio", "{", audioHeaders).code == 400, "web audio: invalid JSON rejected before gate");
            app.StopWebAudio();
            Check(Send("POST", "/api/bt-web-audio", """{"op":"status"}""", audioHeaders).code == 200, "web audio: service restarts after storage change");

            string orphan = Path.Combine(store.Root, "orphan-channels.json");
            Directory.CreateDirectory(orphan + ".lock");
            Directory.SetLastWriteTimeUtc(orphan + ".lock", DateTime.UtcNow.AddMinutes(-3));
            var recovered = ChannelLibrary.Handle(orphan, """{"op":"mutate","changes":[{"id":"deepl","baseRevision":0,"profile":{"key":"k"}}]}""");
            Check(recovered.status == 200 && !Directory.Exists(orphan + ".lock"), "translation library: reclaim expired ownerless lock");

            // 并发通道库写入：互斥目录锁保证仅一个成功，其余冲突/繁忙
            string libFile = Path.Combine(store.Root, "concurrent-channels.json");
            Directory.CreateDirectory(libFile + ".lock");
            File.WriteAllText(Path.Combine(libFile + ".lock","owner.json"), """{"pid":2147483647,"time":1}""");
            var libResults = Task.WhenAll(Enumerable.Range(0, 8).Select(i => Task.Run(() =>
                ChannelLibrary.Handle(libFile, "{\"op\":\"mutate\",\"changes\":[{\"id\":\"deepl\",\"baseRevision\":0,\"profile\":{\"key\":\"k" + i + "\"}}]}")))).Result;
            Check(libResults.Count(x => x.status == 200) == 1 && libResults.All(x => x.status is 200 or 409 or 423) &&
                  !Directory.Exists(libFile + ".lock"), "translation library: concurrent mutations serialized atomically");

            Check(LargeLibraryRoundTrip(store.Root), "translation library: JSON indentation cannot make saved data unreadable");

            // ---- 迁移存储位置 ----
            string target = Path.Combine(root, "新磁盘", "SignalStore");
            var moved = Send("POST", "/api/storage", "{\"target\":\"" + target.Replace("\\", "\\\\") + "\",\"cleanup\":false}", panel);
            var movedJ = J(moved.text);
            Check(moved.code == 200 && (string)movedJ["storageRoot"] == Path.Combine(target, "signalwebapp") && ((string)movedJ["storageNotice"]).StartsWith("迁移完成") &&
                  File.Exists(Path.Combine(places.LocalAppData, "SignalWebPanel", "storage-location.json")) && Directory.Exists(dataRoot),
                  "storage: moved, panel now uses new location, old data kept");
            Check(store.GetAccounts().OfType<JsonObject>().All(a => ((string)a["dataDir"]).StartsWith(target)) && PanelStore.Open(places.LocalAppData, places.UserProfile).Root == store.Root, "storage: accounts point at new folders and next start opens new location");
            var refused = Send("POST", "/api/storage", "{\"target\":\"relative\\\\dir\"}", panel);
            Check(refused.code == 500 && J(refused.text)["error"].ToString() == @"请输入本机完整目录，例如 D:\SignalStorage", "storage: relative target refused");
        }
        finally
        {
            server.Dispose();
            app.StopWebAudio();
            try { Directory.Delete(root, true); } catch { }
        }
        return fails;
    }
}
