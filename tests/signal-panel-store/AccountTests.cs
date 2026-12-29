using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalPanel;

// PanelAccounts.cs 的启停和排队测试使用 FakeApps 启动独立进程，以覆盖取消和进程退出的时序。
static class AccountTests
{
    static readonly HashSet<int> Reserved = new();
    internal static int FreePort()
    {
        for (int i=0;i<128;i++)
        {
            int p=Random.Shared.Next(20000,40000);
            lock(Reserved) if (!Reserved.Add(p)) continue;
            using var listener = new TcpListener(IPAddress.Loopback, p);
            try { listener.Start(); return p; }
            catch (SocketException) { }
        }
        throw new IOException("No free bridge test port");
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
            Check(File.ReadAllText(Path.Combine(dataRoot, "Account2", "bridge-env.txt")) == Path.Combine(dataRoot, "Account2", "DevToolsActivePort"), "start: bridge told where Signal's debug port file is");
            int pidBefore = (int)row["bridgePid"];
            var invalid = (JsonObject)a2.DeepClone();
            invalid["webPort"] = 55536;
            Check(Err(() => runner.StartOne(invalid).Wait()) == "无效端口: 55536" &&
                  (int)Row("Account2")["bridgePid"] == pidBefore && runner.Status.Read(9302, web2) == "ready",
                  "start: reject overflowing LAN port before stopping an active account");
            invalid = (JsonObject)a2.DeepClone();
            invalid["cdpPort"] = 0;
            Check(Err(() => runner.StartOne(invalid).Wait()) == "账号资料编号无效，请核对后重试。" &&
                  (int)Row("Account2")["bridgePid"] == pidBefore && runner.Status.Read(9302, web2) == "ready",
                  "invalid storage id cannot disturb a running account");
            Check(Err(() => runner.StartOne(a2).Wait()) == "" && (int)Row("Account2")["bridgePid"] == pidBefore, "start again: already ready, nothing restarted");

            // 记下的启动时间对不上（PID 被别的程序重用）时不能停它
            var forged = (JsonObject)row.DeepClone(); forged["bridgeStartedUtc"] = "123";
            runner.StopBridgeProcess(forged);
            Check(runner.Status.Read(9302, web2) == "ready", "stop bridge: wrong start time -> left alone");
            var otherName = (JsonObject)row.DeepClone();
            otherName["name"] = "Account4";
            runner.StopBridgeProcess(otherName);
            Check(PanelNet.ListenerPids(web2).Contains(pidBefore), "stop bridge: correct start time cannot authorize another account");
            var legacy = (JsonObject)row.DeepClone();
            legacy.Remove("bridgeStartedUtc");
            runner.StopBridgeProcess(legacy);
            Check(!PanelNet.ListenerPids(web2).Contains(pidBefore), "stop bridge: owned legacy worker verified by name, path and port");
            Check(Err(() => runner.StartOne(a2).Wait()) == "" && runner.Status.Read(9302, web2) == "ready",
                  "stop bridge: restart before full stop");

            runner.StopOne("Account2");
            Thread.Sleep(300);
            Check(!SignalOn("Account2") && Row("Account2") == null && PanelNet.ListenerPids(web2).Count == 0, "stop: Signal and bridge gone, runtime row removed, port free");

            // 别处（另一套面板目录）同名账号的网页桥：带同样的账号标记，但不是本面板的 server.js，绝不能停
            {
                string otherWork = Path.Combine(root, "另一套面板", "signalwebapp-main"), otherData = Path.Combine(root, "另一套数据");
                Directory.CreateDirectory(Path.Combine(otherWork, "src")); Directory.CreateDirectory(otherData);
                File.WriteAllText(Path.Combine(otherWork, "src", "server.js"), "// other");
                int otherPort = FreePort();
                var psiOther = new ProcessStartInfo(fakeNode, PanelStore.QuoteWindowsArgument(Path.Combine(otherWork, "src", "server.js")) + " --signal-panel-account=Account2") { UseShellExecute = false, CreateNoWindow = true };
                psiOther.Environment["PORT"] = otherPort.ToString(); psiOther.Environment["SIGNAL_ACCOUNT_DATA_DIR"] = otherData; psiOther.Environment["SIGNAL_CDP_PORT"] = "1";
                using var other = Process.Start(psiOther);
                var upUntil = DateTime.UtcNow.AddSeconds(10);
                while (DateTime.UtcNow < upUntil && PanelNet.ListenerPids(otherPort).Count == 0) Thread.Sleep(100);
                runner.StopBridgeProcess(new JsonObject { ["name"] = "Account2", ["bridgePid"] = other.Id,
                    ["bridgeStartedUtc"] = AccountRunner.StartTicks(other.Id).ToString() });
                Check(!other.HasExited && PanelNet.ListenerPids(otherPort).Contains(other.Id),
                    "stop bridge: stale runtime row cannot terminate another panel worker");
                runner.StopOne("Account2");
                Thread.Sleep(500);
                Check(!other.HasExited && PanelNet.ListenerPids(otherPort).Contains(other.Id), "stop: same-named account's bridge from another panel folder is left alone");
                try { other.Kill(); other.WaitForExit(2000); } catch { }
                string ownServer = Path.Combine(places.Work, @"src\server.js");
                Check(AccountRunner.IsOwnTaggedBridge("node.exe", "node \"" + ownServer + "\" --signal-panel-account=Account2", "Account2", ownServer, places.Work) &&
                      !AccountRunner.IsOwnTaggedBridge("node.exe", "node \"D:\\别处\\src\\server.js\" --signal-panel-account=Account2", "Account2", ownServer, places.Work) &&
                      !AccountRunner.IsOwnTaggedBridge(AccountRunner.SelfImage, "x.exe --signal-bridge --signal-panel-account=Account2 --work=\"D:\\别处\"", "Account2", ownServer, places.Work) &&
                      AccountRunner.IsOwnTaggedBridge(AccountRunner.SelfImage, "x.exe --signal-bridge --signal-panel-account=Account2 --work=\"" + places.Work + "\"", "Account2", ownServer, places.Work) &&
                      !AccountRunner.IsOwnTaggedBridge("node.exe", "node \"" + ownServer + "\" --signal-panel-account=Account22", "Account2", ownServer, places.Work),
                      "stop: tagged-bridge match requires this panel's own folder and exact account name");

                // 复审 P1：按参数完整比较，不能按子串。相邻目录（同前缀）、带空格路径、无关参数里含本目录，都不能认成本面板的
                {
                    string own = Path.Combine(root, "Panel 目录", "signalwebapp-main"), sib = own + "-old";
                    string srv = Path.Combine(own, @"src\server.js"), sibSrv = Path.Combine(sib, @"src\server.js");
                    string q(string s) => PanelStore.QuoteWindowsArgument(s);
                    string self = AccountRunner.SelfImage;
                    var cases = new (string image, string cmd, bool want, string what)[]
                    {
                        ("node.exe", "node " + q(srv) + " --signal-panel-account=Account2", true, "own server.js with spaces"),
                        ("node.exe", "node " + q(srv.ToUpperInvariant()) + " --signal-panel-account=account2", true, "case-insensitive path and name"),
                        ("node.exe", "node " + q(sibSrv) + " --signal-panel-account=Account2", false, "sibling folder with same prefix"),
                        ("node.exe", "node " + q(sibSrv) + " --signal-panel-account=Account2 --x=" + q(srv), false, "unrelated arg contains own server.js"),
                        ("node.exe", "node " + q(sibSrv) + " " + q(srv) + " --signal-panel-account=Account2", false, "own server.js only as a later arg"),
                        ("node.exe", "node " + q(srv) + " --signal-panel-account=Account2 --signal-panel-account=Account3", false, "two account tags (ambiguous)"),
                        ("node.exe", "node " + q(srv) + " --signal-panel-account=Account2x", false, "account tag prefix"),
                        ("node.exe", "node src\\server.js --signal-panel-account=Account2", false, "relative script path (ambiguous)"),
                        (self, "x.exe --signal-bridge --signal-panel-account=Account2 --work " + q(own), true, "C#: --work <dir> with spaces"),
                        (self, "x.exe --signal-bridge --signal-panel-account=Account2 --work=" + q(own + "\\"), true, "C#: trailing backslash"),
                        (self, "x.exe --signal-bridge --signal-panel-account=Account2 --work=" + q(sib), false, "C#: sibling folder with same prefix"),
                        (self, "x.exe --signal-bridge --signal-panel-account=Account2 --work=" + q(sib) + " --log=" + q(own), false, "C#: unrelated arg contains own folder"),
                        (self, "x.exe --signal-bridge --signal-panel-account=Account2 --work=" + q(own) + " --work=" + q(sib), false, "C#: two --work (ambiguous)"),
                        (self, "x.exe --signal-bridge --signal-panel-account=Account2 " + q(own), false, "C#: no --work"),
                        (self, "x.exe --signal-panel-account=Account2 --work=" + q(own), false, "C#: not a bridge"),
                    };
                    foreach (var c in cases)
                        Check(AccountRunner.IsOwnTaggedBridge(c.image, c.cmd, "Account2", srv, own) == c.want, "own-bridge match: " + c.what + (c.want ? " -> mine" : " -> not mine"));
                }

                // 进程级：相邻同前缀目录（…\signalwebapp-main-old）里同名账号的网页桥，StopOne 后仍在运行
                {
                    string sibWork = places.Work.TrimEnd('\\') + "-old";
                    Directory.CreateDirectory(Path.Combine(sibWork, "src"));
                    File.WriteAllText(Path.Combine(sibWork, "src", "server.js"), "// sibling");
                    int sibPort = FreePort();
                    var psiSib = new ProcessStartInfo(fakeNode, PanelStore.QuoteWindowsArgument(Path.Combine(sibWork, "src", "server.js")) + " --signal-panel-account=Account2 --note=" + PanelStore.QuoteWindowsArgument(Path.Combine(places.Work, @"src\server.js"))) { UseShellExecute = false, CreateNoWindow = true };
                    psiSib.Environment["PORT"] = sibPort.ToString(); psiSib.Environment["SIGNAL_ACCOUNT_DATA_DIR"] = Path.Combine(root, "另一套数据"); psiSib.Environment["SIGNAL_CDP_PORT"] = "1";
                    using var sibling = Process.Start(psiSib);
                    var upUntil2 = DateTime.UtcNow.AddSeconds(10);
                    while (DateTime.UtcNow < upUntil2 && PanelNet.ListenerPids(sibPort).Count == 0) Thread.Sleep(100);
                    Check(PanelNet.ListenerPids(sibPort).Contains(sibling.Id), "sibling-prefix bridge is up before stop");
                    runner.StopOne("Account2");
                    Thread.Sleep(500);
                    Check(!sibling.HasExited && PanelNet.ListenerPids(sibPort).Contains(sibling.Id), "stop: bridge in a sibling folder with the same prefix (and own path in another arg) is left alone");
                    try { sibling.Kill(); sibling.WaitForExit(2000); } catch { }
                }
            }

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
            queue.Enqueue("Account2"); queue.Enqueue("Account2"); queue.Enqueue("account2"); queue.Enqueue("Bad");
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

            // ---- 取消后旧任务卡住超过 5 秒（同步检测不理会取消）----
            // 用正式的 5 秒等待期限；模拟任务卡 6.5 秒
            {
                // 用 Account65：这台电脑上真的有 Account4 网页端，删除时会核对同名进程
                int web65 = FreePort();
                var accts = store.GetAccounts(); accts.Add(Acct("Account65", "Account65", web65, 9365)); store.SaveAccounts(accts);
                var app = new PanelApp(store, places);
                app.Runner.FindSignal = () => fakeSignal;
                app.Runner.SignalReadySeconds = 20; app.Runner.BridgeReadySeconds = 20; app.Runner.ExistingSignalSeconds = 20;
                var q = app.Queue;
                var entered = new ManualResetEventSlim();
                string blockStage = null; int blockedOnce = 0, blockMs = 6500;
                app.Runner.StartProbe = (name, stage) =>
                {
                    if (stage == blockStage && Interlocked.Exchange(ref blockedOnce, 1) == 0) { entered.Set(); Thread.Sleep(blockMs); }
                };
                void PumpUntil(Func<bool> done, int seconds) { var end = DateTime.UtcNow.AddSeconds(seconds); while (DateTime.UtcNow < end && !done()) { q.Pump(); Thread.Sleep(100); } }

                // 1) 停止后立即重启：卡在启动 Signal 之前
                blockStage = "detected"; blockedOnce = 0; entered.Reset();
                q.Enqueue("Account65"); q.Pump();
                Check(entered.Wait(10000), "cancel-race: old start is stuck in detection");
                var swc = Stopwatch.StartNew();
                string stopErr = Err(() => app.Runner.StopOne("Account65"));
                Check(stopErr == "Account65 的上一次启动还在收尾，请几秒后再试。" && swc.ElapsedMilliseconds >= 4500 && q.Busy && q.IsCancelling("Account65"),
                      "cancel-race: stop waits 5 s, then reports busy while old task still runs (" + swc.ElapsedMilliseconds + " ms)");
                Check(Err(() => app.MoveStorage(Path.Combine(root, "迁移目标"), false)) == "有账户正在启动，请先点击停止全部，再进行迁移", "cancel-race: storage move refused while a start is cancelling");
                q.Enqueue("Account65"); q.Pump();
                Check(q.Starting == null && q.Pending.SequenceEqual(new[] { "Account65" }), "cancel-race: restart waits until the old task has really finished");
                PumpUntil(() => !q.IsCancelling("Account65"), 10);
                Check(!q.IsCancelling("Account65"), "cancel-race: old task finished");
                PumpUntil(() => !q.Busy, 30);
                var r4 = Row("Account65");
                Check(q.AccountErrors.TryGetValue("Account65", out var e4) && e4 == "" && r4 != null && runner.Status.Read(9365, web65) == "ready" &&
                      SignalProcessMatch.MainProcessesFor(Path.Combine(dataRoot, "Account65")).Count == 1,
                      "cancel-race: new start succeeded, exactly one Signal, runtime row from the new start");
                Thread.Sleep(500);
                var r4b = Row("Account65");
                Check(r4b != null && (int)r4b["bridgePid"] == (int)r4["bridgePid"] && (int)r4b["signalPid"] == (int)r4["signalPid"], "cancel-race: old task did not overwrite the new runtime row");
                Check(Err(() => app.Runner.StopOne("Account65")) == "" && !SignalOn("Account65") && Row("Account65") == null, "cancel-race: stop works once the old task is gone");

                // 2) 停止后删除：卡在 Signal 已开、网页桥未开之前
                blockStage = "before-bridge"; blockedOnce = 0; entered.Reset();
                blockMs = 12000;   // 停止和删除各等 5 秒，都要落在旧任务卡住期间
                q.Enqueue("Account65"); q.Pump();
                Check(entered.Wait(30000) && SignalOn("Account65"), "cancel-race: old start stuck after opening Signal");
                Check(Err(() => app.Runner.StopOne("Account65")) == "Account65 的上一次启动还在收尾，请几秒后再试。", "cancel-race: stop before delete reports busy");
                Check(Err(() => app.RemoveAccount("Account65", "Account65")) == "Account65 的上一次启动还在收尾，请几秒后再试。" &&
                      store.GetAccounts().OfType<JsonObject>().Any(a => (string)a["name"] == "Account65") && Directory.Exists(Path.Combine(dataRoot, "Account65")),
                      "cancel-race: delete refused while old start is finishing, account and data kept");
                PumpUntil(() => !q.Busy, 20);
                Thread.Sleep(300);
                // 旧任务看到取消：不再开网页桥；Signal 已正常开着，记下来（bridgePid=0），由用户重试的停止/删除收掉
                var r4c = Row("Account65");
                Check(!q.Busy && PanelNet.ListenerPids(web65).Count == 0 && r4c != null && (int)r4c["bridgePid"] == 0 && (int)r4c["signalPid"] > 0,
                      "cancel-race: old task saw the cancel, started no bridge, Signal remembered for cleanup");
                app.RemoveAccount("Account65", "Account65");
                Check(!SignalOn("Account65") && Row("Account65") == null && !store.GetAccounts().OfType<JsonObject>().Any(a => (string)a["name"] == "Account65") &&
                      !Directory.Exists(Path.Combine(dataRoot, "Account65")), "cancel-race: retried delete stops Signal and removes the account");
                app.Runner.StartProbe = null;
            }

            // 宿主退出时，Signal 已启动但尚未写入 runtime.json。
            {
                var app = new PanelApp(store, places);
                app.Runner.FindSignal = () => fakeSignal;
                using var entered = new ManualResetEventSlim();
                using var release = new ManualResetEventSlim();
                app.Runner.StartProbe = (name, stage) =>
                {
                    if (stage != "before-bridge") return;
                    entered.Set();
                    SpinWait.SpinUntil(() => release.IsSet || app.Queue.IsCancelling(name), 10000);
                };
                try
                {
                    app.Queue.Enqueue("Account2");
                    app.Queue.Enqueue("Account4");
                    app.Queue.Pump();
                    Check(entered.Wait(30000) && SignalOn("Account2") && Row("Account2") == null,
                        "exit: Signal started before runtime registration");
                    app.StopStartedAccounts();
                    Check(!app.Queue.Busy && !SignalOn("Account2") && Row("Account2") == null &&
                        PanelNet.ListenerPids(web2).Count == 0 && !SignalOn("Account4"),
                        "exit: drain active start and clear pending");
                    app.Queue.Enqueue("Account3");
                    Check(!app.Queue.Busy, "exit: refuse late start requests");
                }
                finally
                {
                    release.Set();
                    app.Runner.StopOne("Account2");
                }
            }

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
            places.InstallDir = places.Here;
            File.Copy(broken, Path.Combine(places.Root, "signalwebapp-main.zip"));
            Check(runner.ResolveBridge() && runner.BridgeError == "", "resolve bridge: ignore account root zip, keep installed code");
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
