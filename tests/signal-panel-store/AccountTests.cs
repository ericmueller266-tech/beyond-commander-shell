using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// 面板第 3 步（下半）的测试：src/SignalPanel/PanelAccounts.cs。用 FakeApps 当真进程跑。
static class AccountTests
{
    static int FreePort()
    {
        var l = new TcpListener(IPAddress.Loopback, 0); l.Start();
        int p = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop(); return p;
    }

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
        string Err(Action a) { try { a(); return ""; } catch (AggregateException e) { return e.InnerException?.Message ?? e.Message; } catch (Exception e) { return e.Message; } }

        string root = Path.Combine(Path.GetTempPath(), "bt-panel-acct-" + Guid.NewGuid().ToString("N"));
        string bin = Path.Combine(root, "假程序");
        Directory.CreateDirectory(bin);
        foreach (string f in Directory.GetFiles(AppContext.BaseDirectory)) File.Copy(f, Path.Combine(bin, Path.GetFileName(f)));
        string fakeSignal = Path.Combine(bin, "Signal.exe"), fakeNode = Path.Combine(bin, "node.exe");
        string host = Path.ChangeExtension(Path.Combine(bin, Path.GetFileName(Environment.ProcessPath)), ".exe");
        File.Copy(host, fakeSignal); File.Copy(host, fakeNode);

        var places = new PanelPlaces
        {
            Here = Path.Combine(root, "安装目录"), Root = Path.Combine(root, "signalwebapp"),
            LocalAppData = Path.Combine(root, "lad"), UserProfile = Path.Combine(root, "home"),
            ProgramFiles = Path.Combine(root, "pf"), ProgramFilesX86 = Path.Combine(root, "pf86"),
            Desktop = Path.Combine(root, "desk"), Startup = Path.Combine(root, "startup"), UseSystem = false,
        };
        places.Env = k => k == "SIGNAL_NODE_EXE" ? fakeNode : null;
        string dataRoot = Path.Combine(root, "Signal 数据");
        Directory.CreateDirectory(places.Root);
        var store = new PanelStore(places.Root, dataRoot);
        var runner = new AccountRunner(store, places) { FindSignal = () => fakeSignal, SignalReadySeconds = 20, BridgeReadySeconds = 20, ExistingSignalSeconds = 20 };
        var queue = new StartQueue(runner);
        Directory.CreateDirectory(Path.Combine(places.Work, "src"));
        foreach (string f in new[] { @"src\server.js", @"src\bridge.js", "bundle-manifest.json" }) File.WriteAllText(Path.Combine(places.Work, f), "// fake");

        JsonObject Acct(string name, string dirName, int web, int cdp, string proxy = "") => new()
        {
            ["name"] = name, ["dataDir"] = Path.Combine(dataRoot, dirName), ["webPort"] = web, ["cdpPort"] = cdp,
            ["showWindow"] = false, ["autoStart"] = false, ["note"] = "", ["proxy"] = proxy,
        };
        int web2 = FreePort(), web3 = FreePort(), web4 = FreePort();
        store.SaveAccounts(new JsonArray(Acct("Account2", "Account2", web2, 9302, "1.2.3.4:8080"), Acct("Account3", "exit-early", web3, 9303), Acct("Account4", "Account4", web4, 9304)));
        JsonObject Row(string name) => store.GetRuntime().OfType<JsonObject>().FirstOrDefault(r => (string)r["name"] == name);
        bool SignalOn(string dir) => runner.SignalRunningOn(Path.Combine(dataRoot, dir));

        try
        {
            // ---- 启动 / 停止 ----
            var a2 = runner.FindAccount("Account2");
            var sw = Stopwatch.StartNew();
            string err = Err(() => runner.StartOne(a2).Wait());
            var row = Row("Account2");
            Check(err == "" && row != null && (int)row["signalPid"] > 0 && (int)row["bridgePid"] > 0 && long.Parse((string)row["bridgeStartedUtc"]) > 0, "start: Signal + bridge started, runtime row written (" + sw.ElapsedMilliseconds + " ms)");
            Check(SignalOn("Account2") && runner.Status.Read(9302, web2) == "ready", "start: account's Signal running, bridge reports ready");
            Check(File.ReadAllText(Path.Combine(dataRoot, "Account2", "env.txt")) == PanelStore.ToProxyUrl("1.2.3.4:8080") + "|localhost,127.0.0.1", "start: per-account proxy passed to Signal");
            Check(File.ReadAllText(Path.Combine(dataRoot, "Account2", "bridge-env.txt")).EndsWith("|" + Path.Combine(dataRoot, "Account2", "DevToolsActivePort")), "start: bridge told where Signal's debug port file is");
            int pidBefore = (int)row["bridgePid"];
            Check(Err(() => runner.StartOne(a2).Wait()) == "" && (int)Row("Account2")["bridgePid"] == pidBefore, "start again: already ready, nothing restarted");

            // 记下的启动时间对不上（PID 被别的程序重用）时不能停它
            var forged = (JsonObject)row.DeepClone(); forged["bridgeStartedUtc"] = "123";
            runner.StopBridgeProcess(forged);
            Check(runner.Status.Read(9302, web2) == "ready", "stop bridge: wrong start time -> left alone");

            runner.StopOne("Account2");
            Thread.Sleep(300);
            Check(!SignalOn("Account2") && Row("Account2") == null && PanelNet.ListenerPids(web2).Count == 0, "stop: Signal and bridge gone, runtime row removed, port free");

            // 账号的 Signal 已经开着（比如面板重启过）：接着用，不再开第二个
            int existing = AccountRunner.StartOfficialClient(a2, fakeSignal);
            err = Err(() => runner.StartOne(a2).Wait());
            Check(err == "" && (int)Row("Account2")["signalPid"] == existing && runner.SignalRunningOn(Path.Combine(dataRoot, "Account2")), "start: reuses the account's already-running Signal");
            Check(SignalProcessMatch.MainProcessesFor(Path.Combine(dataRoot, "Account2")).Count == 1, "start: still only one Signal for the account");
            runner.StopOne("Account2");

            // 网页端口被别的程序占着
            var squat = new TcpListener(IPAddress.Loopback, web4); squat.Start();
            try
            {
                err = Err(() => runner.StartOne(runner.FindAccount("Account4")).Wait());
                Check(err == "端口 " + web4 + " 已被占用。请关闭占用它的程序后重试。" && !SignalOn("Account4"), "start: web port taken -> clear error, no Signal left behind");
            }
            finally { squat.Stop(); }

            // 网页桥一启动就退出：报错；Signal 已正常开着，留着下次直接连
            err = Err(() => runner.StartOne(runner.FindAccount("Account3")).Wait());
            var r3 = Row("Account3");
            Check(err.StartsWith("Account3 的网页端") && r3 != null && (int)r3["bridgePid"] == 0 && (int)r3["signalPid"] > 0 && SignalOn("exit-early"), "start: bridge exits -> error, Signal kept and remembered");
            runner.StopOne("Account3");
            Check(!SignalOn("exit-early") && Row("Account3") == null, "stop: cleans up after failed start");

            // ---- 启动队列 ----
            queue.Enqueue("Account2"); queue.Enqueue("Account2"); queue.Enqueue("Bad");
            Check(queue.Pending.SequenceEqual(new[] { "Account2", "Bad" }), "queue: duplicates ignored");
            var until = DateTime.UtcNow.AddSeconds(30);
            while (DateTime.UtcNow < until && (queue.Busy || !queue.AccountErrors.ContainsKey("Bad"))) { queue.Pump(); Thread.Sleep(100); }
            Check(queue.AccountErrors.TryGetValue("Account2", out var e2) && e2 == "" && runner.Status.Read(9302, web2) == "ready", "queue: account started");
            Check(queue.AccountErrors["Bad"] == "无效账户名称" && queue.LastError == "Bad: 无效账户名称", "queue: invalid name rejected");
            runner.StopOne("Account2");

            queue.Enqueue("Account4");
            queue.Pump();
            Thread.Sleep(150);
            Check(queue.Starting == "Account4", "queue: one account starting");
            runner.StopOne("Account4");   // 启动到一半点了停止
            Thread.Sleep(300);
            Check(queue.Starting == null && !queue.Busy && !SignalOn("Account4") && Row("Account4") == null && PanelNet.ListenerPids(web4).Count == 0, "queue: stop during start cancels and cleans up");

            // ---- 设置 ----
            File.WriteAllText(store.SettingsPath, "{\"giphyKey\":\" abc \",\"other\":1}");
            runner.SaveAutoStartAccounts(true);
            var settings = runner.GetSettings();
            Check((bool)settings["autoStartAccounts"] && (int)settings["other"] == 1 && runner.GetGiphyKey() == "abc", "settings: autostart saved, other keys kept");
            File.WriteAllText(store.SettingsPath, "[1,2]");
            Check(Err(() => runner.SaveAutoStartAccounts(false)) == "面板设置文件无效，未覆盖原设置" && File.ReadAllText(store.SettingsPath) == "[1,2]", "settings: unreadable file not overwritten");
            File.WriteAllText(store.SettingsPath, "{}");
            File.WriteAllText(Path.Combine(places.Work, ".env"), "FOO=1\nexport GIPHY_API_KEY = \"fromenv\"\n");
            Check(runner.GetGiphyKey() == "fromenv", "giphy: bridge .env wins");
            runner.SaveGiphyKey("  newkey ");
            Check(File.ReadAllText(Path.Combine(places.Work, ".env")) == "FOO=1\nGIPHY_API_KEY=newkey\n" && (string)runner.GetSettings()["giphyKey"] == "newkey", "giphy: saved to settings and .env, old line replaced");
            Check(Err(() => runner.SaveGiphyKey("a\nb")) == "GIF 密钥不能包含换行", "giphy: newline rejected");

            // ---- 更新网页桥 ----
            string MakeZip(string name, Action<string> tweak)
            {
                string src = Path.Combine(root, "zipsrc-" + Guid.NewGuid().ToString("N"), "signalwebapp-main");
                foreach (string f in new[] { "package.json", @"public\index.html", @"public\app.js", @"src\bridge.js", @"src\cdp.js", @"src\server.js", @"scripts\validate-bundle.mjs", "bundle-manifest.json" })
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(Path.Combine(src, f)));
                    File.WriteAllText(Path.Combine(src, f), "// " + name);
                }
                tweak(src);
                string zip = Path.Combine(root, name + ".zip");
                ZipFile.CreateFromDirectory(Path.GetDirectoryName(src), zip);
                return zip;
            }
            File.WriteAllText(Path.Combine(places.Work, "notes.json"), "{\"n\":1}");
            Directory.CreateDirectory(Path.Combine(places.Work, "contacts-v1", "9302"));
            File.WriteAllText(Path.Combine(places.Work, "contacts-v1", "9302", "c.json"), "[]");
            string good = MakeZip("v2", _ => { });
            runner.InstallBridgeZip(new FileInfo(good));
            Check(File.ReadAllText(Path.Combine(places.Work, @"src\cdp.js")) == "// v2" && File.ReadAllText(Path.Combine(places.Work, "notes.json")) == "{\"n\":1}" &&
                  File.Exists(Path.Combine(places.Work, "contacts-v1", "9302", "c.json")) && File.ReadAllText(Path.Combine(places.Work, ".env")).Contains("GIPHY_API_KEY=newkey"), "bridge update: new code in, user notes/contacts/.env carried over");
            Check(Directory.GetDirectories(places.Root, "_bridge_backup_*").Length == 1 && Directory.GetDirectories(places.Root, "_bridge_stage_*").Length == 0, "bridge update: old code kept as backup, stage removed");
            DateTime stampTime = File.GetLastWriteTimeUtc(Path.Combine(places.Work, ".bridge-stamp"));
            runner.InstallBridgeZip(new FileInfo(good));
            Check(File.GetLastWriteTimeUtc(Path.Combine(places.Work, ".bridge-stamp")) == stampTime && Directory.GetDirectories(places.Root, "_bridge_backup_*").Length == 1, "bridge update: same zip again does nothing");
            string broken = MakeZip("v3", src => File.WriteAllText(Path.Combine(src, @"public\app.js"), "SYNTAX_ERROR"));
            err = Err(() => runner.InstallBridgeZip(new FileInfo(broken)));
            Check(err.StartsWith("Signal 网页端的文件损坏（app.js）") && File.ReadAllText(Path.Combine(places.Work, @"src\cdp.js")) == "// v2", "bridge update: broken js refused, running code untouched");
            string missing = MakeZip("v4", src => File.Delete(Path.Combine(src, @"public\app.js")));
            Check(Err(() => runner.InstallBridgeZip(new FileInfo(missing))) == @"Signal 网页端的文件不全（缺少 public\app.js），请重新运行指挥舱安装包修复。", "bridge update: incomplete zip refused");
            string selfFail = MakeZip("v5", src => File.WriteAllText(Path.Combine(src, @"src\server.js"), "SELF_TEST_FAIL"));
            Check(Err(() => runner.InstallBridgeZip(new FileInfo(selfFail))).StartsWith("Signal 网页端自检没通过") && File.ReadAllText(Path.Combine(places.Work, @"src\cdp.js")) == "// v2", "bridge update: self-test failure refused");

            Directory.CreateDirectory(places.Here);
            Check(runner.ResolveBridge() && runner.BridgeError == "", "resolve bridge: no zip but installed code ready");
            File.Copy(good, Path.Combine(places.Here, "signalwebapp-main.zip"));
            Check(runner.ResolveBridge() && File.ReadAllText(Path.Combine(places.Work, @"src\cdp.js")) == "// v2", "resolve bridge: installer zip used");

            // ---- 和 PowerShell 版互认网页桥的启动时间 ----
            try
            {
                var ps = Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -Command \"(Get-CimInstance Win32_Process -Filter 'ProcessId=" + Environment.ProcessId + "').CreationDate.ToUniversalTime().Ticks\"")
                { RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true });
                string wmi = ps.StandardOutput.ReadToEnd().Trim(); ps.WaitForExit();
                Check(wmi == AccountRunner.StartTicks(Environment.ProcessId).ToString(), "interop: start time matches what PowerShell (WMI) records");
            }
            catch (Exception e) { Check(false, "interop: start time (" + e.Message + ")"); }
        }
        finally
        {
            foreach (string n in new[] { "Account2", "Account3", "Account4" }) try { runner.StopOne(n); } catch { }
            Thread.Sleep(300);
            try { Directory.Delete(root, true); } catch { }
        }
        return fails;
    }
}
