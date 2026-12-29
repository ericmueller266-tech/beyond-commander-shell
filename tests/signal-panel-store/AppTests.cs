using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// 面板接口的测试：src/SignalPanel/PanelApp.cs。真开面板端口，按面板页的方式（带会话密钥和 X-Signal-Panel）调接口。
static class AppTests
{
    // build-523 Get-View 返回的字段（面板页和安装包升级脚本靠这些字段）
    static readonly string[] ViewKeys = { "storageRoot", "storageDataRoot", "storageNotice", "signal", "node", "nodeVer", "autoStartAccounts", "nodeOk", "nodeDiagnostic", "panelBuild", "panelFileHash", "bridgeVersion", "bridgeReady", "bridgeError", "autostart", "lastError", "pending", "accounts", "transcriptionCheck", "giphySaved" };
    static readonly string[] RowKeys = { "name", "trayNumber", "dataDir", "cdpPort", "webPort", "showWindow", "autoStart", "note", "proxy", "url", "running", "starting", "status", "lan", "error" };

    static int FreePort() { var l = new TcpListener(IPAddress.Loopback, 0); l.Start(); int p = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop(); return p; }

    public static int Run(string panelHtml = null)
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

        string root = Path.Combine(Path.GetTempPath(), "bt-panel-app-" + Guid.NewGuid().ToString("N"));
        string bin = Path.Combine(root, "bin");
        Directory.CreateDirectory(bin);
        foreach (string f in Directory.GetFiles(AppContext.BaseDirectory)) File.Copy(f, Path.Combine(bin, Path.GetFileName(f)));
        string hostExe = Path.Combine(bin, Path.GetFileNameWithoutExtension(Environment.ProcessPath) + ".exe");
        string fakeSignal = Path.Combine(bin, "Signal.exe"), fakeNode = Path.Combine(bin, "node.exe");
        File.Copy(hostExe, fakeSignal); File.Copy(hostExe, fakeNode);
        // 刚复制的 exe 第一次启动会被杀毒软件扫描（偶尔超过 30 秒），先在这里跑一次，免得算进第一个接口请求的超时里
        var warm = TestProcess.Run(new ProcessStartInfo(fakeNode, "--version"));
        if (warm.code != 0) throw new Exception("fake Node startup failed: " + warm.stderr);

        var places = new PanelPlaces
        {
            Here = Path.Combine(root, "here"), Root = Path.Combine(root, "signalwebapp"),
            LocalAppData = Path.Combine(root, "lad"), UserProfile = Path.Combine(root, "home"),
            ProgramFiles = Path.Combine(root, "pf"), ProgramFilesX86 = Path.Combine(root, "pf86"),
            Desktop = Path.Combine(root, "desk"), Startup = Path.Combine(root, "startup"), UseSystem = false,
        };
        places.Env = k => k switch { "SIGNAL_NODE_EXE" => fakeNode, "SIGNAL_DESKTOP_EXE" => fakeSignal, _ => null };
        Directory.CreateDirectory(places.Root);
        string dataRoot = Path.Combine(root, "SignalData");
        var store = new PanelStore(places.Root, dataRoot);
        Directory.CreateDirectory(Path.Combine(places.Work, "src"));
        foreach (string f in new[] { @"src\server.js", @"src\bridge.js", "bundle-manifest.json" }) File.WriteAllText(Path.Combine(places.Work, f), "//");
        File.WriteAllText(Path.Combine(places.Work, "package.json"), "{\"version\":\"9.9.9-test\"}");
        int web2 = AccountTests.FreePort(), web3 = AccountTests.FreePort();
        store.SaveAccounts(new JsonArray(
            new JsonObject { ["name"] = "Account2", ["dataDir"] = Path.Combine(dataRoot, "Account2"), ["webPort"] = web2, ["cdpPort"] = 9302, ["showWindow"] = false, ["autoStart"] = true, ["note"] = "主号", ["proxy"] = "" },
            new JsonObject { ["name"] = "Account3", ["dataDir"] = Path.Combine(dataRoot, "Account3"), ["webPort"] = web3, ["cdpPort"] = 9303, ["showWindow"] = "false", ["note"] = "", ["proxy"] = "http://fixture:dummy@127.0.0.1:8080" }));

        var app = new PanelApp(store, places) { PanelFileHash = "HASH" };
        bool exited = false;
        app.ExitRequested += () => exited = true;
        int port = FreePort();
        string token = PanelSecurity.NewToken();
        using var server = new PanelServer(port, token, _ => { });
        app.Register(server);
        server.Start();
        using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(30) };
        string url = "http://127.0.0.1:" + port;

        (int code, JsonNode body) Call(string method, string path, string json = null, bool auth = true, bool marker = true)
        {
            var msg = new HttpRequestMessage(new HttpMethod(method), url + path);
            if (auth) msg.Headers.Add("Authorization", "Bearer " + token);
            if (marker) msg.Headers.Add("X-Signal-Panel", "1");
            if (json != null) msg.Content = new StringContent(json, Encoding.UTF8, "application/json");
            var r = http.SendAsync(msg).Result;
            string text = r.Content.ReadAsStringAsync().Result;
            JsonNode node = null; try { node = JsonNode.Parse(text); } catch { }
            return ((int)r.StatusCode, node);
        }
        JsonObject AccountRow(JsonNode view, string name) => view["accounts"].AsArray().OfType<JsonObject>().First(a => (string)a["name"] == name);

        try
        {
            if (panelHtml != null)
            {
                Directory.CreateDirectory(places.Here);
                Directory.CreateDirectory(places.Desktop);
                Directory.CreateDirectory(Path.Combine(dataRoot, "Account2"));
                Directory.CreateDirectory(Path.Combine(dataRoot, "Account3"));
                File.Copy(panelHtml, Path.Combine(places.Here, "panel.html"));
                using var pump = new System.Threading.Timer(_ => { try { app.Queue.Pump(); } catch { } }, null, 100, 100);
                var browser = new ProcessStartInfo("node") { UseShellExecute = false };
                browser.ArgumentList.Add(Path.GetFullPath("tests/signal-panel-store/panel-ui.cjs"));
                browser.ArgumentList.Add(url);
                var result = TestProcess.Run(browser);
                Console.WriteLine(result.stdout);
                if (result.code != 0) Console.Error.WriteLine(result.stderr);
                if (result.code == 0 && !File.Exists(Path.Combine(places.Desktop, "Signal - Account2.lnk")))
                {
                    Console.Error.WriteLine("FAIL panel UI: desktop shortcut file was not created");
                    return 1;
                }
                return result.code;
            }
            var (code, view) = Call("GET", "/api/state", auth: false);
            var keys = view.AsObject().Select(p => p.Key).ToList();
            var rowKeys = AccountRow(view, "Account2").Select(p => p.Key).ToList();
            Check(code == 200 && ViewKeys.All(keys.Contains) && keys.Count == ViewKeys.Length && RowKeys.All(rowKeys.Contains) && rowKeys.Count == RowKeys.Length, "state: same fields as PowerShell Get-View, readable without token");
            var r2 = AccountRow(view, "Account2"); var r3 = AccountRow(view, "Account3");
            Check((string)view["signal"] == fakeSignal && (bool)view["nodeOk"] && (string)view["nodeVer"] == "v22.12.0" && (string)view["bridgeVersion"] == "9.9.9-test" && (bool)view["bridgeReady"] && (string)view["panelFileHash"] == "HASH",
                  "state: program and bridge info");
            Check((string)r2["trayNumber"] == "2" && (string)r2["status"] == "disconnected" && !(bool)r2["running"] && (bool)r2["autoStart"] && (string)r2["note"] == "主号" && (string)r2["url"] == "http://127.0.0.1:" + web2,
                  "state: account row");
            Check((bool)r3["showWindow"], "state: PowerShell [bool] semantics (\"false\" string is true)");

            Check((string)r3["proxy"]=="" && !view.ToJsonString().Contains("fixture:dummy"), "state: legacy reads omit proxy credentials");
            const string mask = "http://***:***@127.0.0.1:8080";
            Check((string)AccountRow(Call("GET","/API/state").body,"Account3")["proxy"] == mask, "state: mask both proxy credentials");
            Check(PanelApp.DisplayProxy("127.0.0.1:8080:fixture:dummy") == mask, "state: mask provider format");
            const string patch = "/aPi/accounts/Account3";
            Check(Call("PATCH", patch, "{}", auth:false).code == 401 && Call("PATCH", patch, "{}", marker:false).code == 403,
                "mixed case account writes need both token and CSRF marker");
            var saved = Call("PATCH", patch, new JsonObject { ["proxy"] = mask }.ToJsonString());
            Check(saved.code == 200 && (string)AccountRow(saved.body, "Account3")["proxy"] == mask &&
                  (string)store.GetAccounts()[1]["proxy"] == "http://fixture:dummy@127.0.0.1:8080", "masked proxy round trip preserves credentials");
            // 状态包含临时资料路径，目录名也可能恰好含 private。只把本次注入的诊断标记当作泄漏。
            string diagnosticMarker = "private-" + Guid.NewGuid().ToString("N");
            var failed = Task.FromException(new IOException($@"C:\{diagnosticMarker}\start at System.IO.File"));
            typeof(StartQueue).GetField("current", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                .SetValue(app.Queue, ("Account2", failed, new CancellationTokenSource()));
            app.Queue.Pump();
            var failedView = Call("GET", "/api/state").body;
            Check((string)AccountRow(failedView,"Account2")["error"] == "启动失败" &&
                (string)failedView["lastError"] == "Account2: 启动失败" && !failedView.ToJsonString().Contains(diagnosticMarker), "state hides startup details");
            app.Queue.AccountErrors.Clear();
            app.Queue.LastError = "";
            var health = Call("GET", "/api/cockpit-health", auth: false).body;
            Check((string)health["schema"] == "beyond.signal.health.v1" && health["accounts"].AsArray().Count == 2, "cockpit health: schema and rows");

            Check(Call("DELETE", "/api/accounts/Account999", """{"confirmName":"wrong","detachOnly":123}""").code == 400,
                "invalid detachOnly does not cause a server error");
            Check(Call("POST", "/api/start", "{\"name\":\"Account2\"}", auth: false).code == 401, "start: needs panel token");
            var expectedProfile = new JsonObject {
                ["name"] = "Account2", ["dataDir"] = Path.Combine(dataRoot, "Other"), ["cdpPort"] = 9302, ["webPort"] = web2
            };
            var resume = new JsonObject { ["name"]="Account2", ["expectedProfile"]=expectedProfile };
            Check(Call("POST", "/api/start", resume.ToJsonString()).code == 409 && !app.Queue.Busy,
                "installer: changed account rejected before enqueue");
            (code, view) = Call("POST", "/api/start", "{\"name\":\"account2\"}");
            if (code != 200 || view?["pending"] == null) Console.WriteLine("  start reply " + code + ": " + view?.ToJsonString());
            Check(code == 200 && view["pending"].AsArray().Select(n => (string)n).SequenceEqual(new[] { "Account2" }) && (bool)AccountRow(view, "Account2")["starting"], "start: account queued and starting (name not case-sensitive)");
            var until = DateTime.UtcNow.AddSeconds(30);
            while (DateTime.UtcNow < until && app.Queue.Busy) { app.Queue.Pump(); Thread.Sleep(100); }
            app.Queue.Pump();
            view = Call("GET", "/api/state").body;
            Check((string)AccountRow(view, "Account2")["status"] == "ready" && (bool)AccountRow(view, "Account2")["running"] && view["pending"].AsArray().Count == 0, "start: account ready");
            expectedProfile["dataDir"] = Path.Combine(dataRoot, "Account2");
            Check(Call("POST", "/api/start", resume.ToJsonString()).code == 200, "installer: matching profile accepted");
            until = DateTime.UtcNow.AddSeconds(30);
            while (DateTime.UtcNow < until && app.Queue.Busy) { app.Queue.Pump(); Thread.Sleep(100); }
            Check(!app.Queue.Busy && app.Queue.AccountErrors["Account2"] == "", "installer: verified restart completed");
            health = Call("GET", "/api/cockpit-health").body;
            Check(health["accounts"].AsArray().OfType<JsonObject>().Any(a => (int)a["webPort"] == web2 && (bool)a["managed"] && !(bool)a["failed"]), "cockpit health: started account managed");

            Check(Call("POST", "/api/lan/Account3", "{\"enabled\":true}").body?["error"]?.ToString() == "请先启动此账号，再设置局域网共享", "lan: not running -> clear error");

            (code, view) = Call("PATCH", "/api/accounts/Account2", "{\"note\":\"新备注\",\"proxy\":\"1.2.3.4:8080\",\"showWindow\":1}");
            Check(code == 200 && (string)AccountRow(view, "Account2")["note"] == "新备注" && (string)AccountRow(view, "Account2")["proxy"] == PanelStore.ToProxyUrl("1.2.3.4:8080") && (bool)AccountRow(view, "Account2")["showWindow"], "patch: note, proxy, showWindow saved");
            (code, var err) = Call("PATCH", "/api/accounts/Account2", "{\"autoStart\":\"yes\"}");
            Check(code == 500 && (string)err["error"] == "自动启动选项必须为布尔值", "patch: autoStart must be boolean");

            (code, view) = Call("POST", "/api/stop", "{\"name\":\"Account2\"}");
            Thread.Sleep(300);
            Check(code == 200 && (string)AccountRow(view, "Account2")["status"] == "disconnected" && !app.Runner.SignalRunningOn(Path.Combine(dataRoot, "Account2")), "stop: account stopped");

            Check((bool)Call("POST", "/api/giphy", "{\"key\":\"k1\"}").body["giphySaved"], "giphy: saved");
            Check(Call("POST", "/api/auto-start-accounts", "{\"enabled\":\"true\"}").code == 500 && (bool)Call("POST", "/api/auto-start-accounts", "{\"enabled\":true}").body["autoStartAccounts"], "auto-start accounts: boolean only, then saved");
            Check((bool)Call("POST", "/api/autostart", "{\"enabled\":true}").body["autostart"] && !(bool)Call("POST", "/api/autostart", "{\"enabled\":false}").body["autostart"], "autostart: on and off");
            var tc = Call("POST", "/api/transcription-check").body;
            Check((string)tc["error"] == "缺少转写检测程序，请完整覆盖升级包并重启面板。", "transcription check: missing helper reported");
            Check(Call("GET", "/api/nope").code == 404, "unknown api -> 404");

            Check(Call("POST", "/api/exit").code == 200, "exit: answered first");
            Thread.Sleep(500);
            Check(exited, "exit: exit requested after reply");
        }
        finally
        {
            foreach (string n in new[] { "Account2", "Account3" }) try { app.Runner.StopOne(n); } catch { }
            Thread.Sleep(300);
            try { Directory.Delete(root, true); } catch { }
        }
        return fails;
    }
}
