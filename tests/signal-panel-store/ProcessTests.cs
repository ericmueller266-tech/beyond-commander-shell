using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using BeyondShell;
using BeyondShell.SignalPanel;

// PanelProcess.cs 的进程识别测试须区分同名程序使用的不同账号目录。
static class ProcessTests
{
    // 标准答案：用客户电脑上（build-523）SignalPanel.ps1 的 Test-SignalProcess 逐条算出来的
    static readonly (string exe, string cmd, string dir, bool expect)[] MatchTable =
    {
            ("Signal.exe", "\"C:\\S\\Signal.exe\" --user-data-dir=\"C:\\Users\\测试 用户\\SignalData\\Account1\" --remote-debugging-port=0", "C:\\Users\\测试 用户\\SignalData\\Account1", true),
            ("Signal.exe", "\"C:\\S\\Signal.exe\" \"--user-data-dir=C:\\Users\\测试 用户\\SignalData\\Account1\" --start-in-tray", "C:\\Users\\测试 用户\\SignalData\\Account1", true),
            ("Signal.exe", "Signal.exe --user-data-dir=C:\\SignalData\\Account1 --x", "C:\\SignalData\\Account1", true),
            ("Signal.exe", "Signal.exe --user-data-dir C:\\SignalData\\Account1", "C:\\SignalData\\Account1", true),
            ("Signal.exe", "Signal.exe --user-data-dir=c:\\signaldata\\ACCOUNT1", "C:\\SignalData\\Account1", true),
            ("Signal.exe", "Signal.exe --user-data-dir=C:\\SignalData\\Account10", "C:\\SignalData\\Account1", false),
            ("Signal.exe", "Signal.exe --user-data-dir=C:\\SignalData\\Account1\\", "C:\\SignalData\\Account1", false),
            ("Signal.exe", "Signal.exe --user-data-dir=C:\\SignalData\\Account1 --user-data-dir=C:\\Other", "C:\\SignalData\\Account1", false),
            ("Signal.exe", "Signal.exe --type=renderer --user-data-dir=C:\\SignalData\\Account1", "C:\\SignalData\\Account1", true),
            ("Signal.exe", "Signal.exe x--user-data-dir=C:\\SignalData\\Account1", "C:\\SignalData\\Account1", false),
            ("signal.EXE", "Signal.exe --user-data-dir=C:\\SignalData\\Account1", "C:\\SignalData\\Account1", true),
            ("node.exe", "node.exe --user-data-dir=C:\\SignalData\\Account1", "C:\\SignalData\\Account1", false),
            ("Signal.exe", "Signal.exe --user-data-dir=C:\\SignalData\\Account1", "", false),
            ("Signal.exe", "Signal.exe --user-data-dir=\"C:\\SignalData\\Account1\"x", "C:\\SignalData\\Account1", false),
            ("Signal.exe", "Signal.exe --user-data-dir=C:\\Data (1)\\A+B", "C:\\Data (1)\\A+B", true),
            ("Signal.exe", "", "C:\\SignalData\\Account1", false),
    };

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
        string root = Path.Combine(Path.GetTempPath(), "bt-panel-proc-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            // ---- 认进程：和 PowerShell 版逐条一致 ----
            int same = 0;
            foreach (var c in MatchTable)
            {
                bool got = SignalProcessMatch.IsAccountProcess(c.exe, c.cmd, c.dir);
                if (got == c.expect) same++; else Console.WriteLine("  mismatch: " + c.cmd + " / " + c.dir + " -> " + got);
            }
            Check(same == MatchTable.Length, "process match: " + same + "/" + MatchTable.Length + " same as PowerShell");
            Check(SignalProcessMatch.IsHelper("Signal.exe --type=gpu-process") && !SignalProcessMatch.IsHelper("Signal.exe --typed"), "process match: helper detection");
            Check(SignalProcessMatch.HasDebugPort("Signal.exe --remote-debugging-port=0 --x") && !SignalProcessMatch.HasDebugPort("Signal.exe --remote-debugging-port=abc"), "process match: debug port flag");
            using (var self = Process.GetCurrentProcess())
            {
                var mine = SignalProcessMatch.List(Path.GetFileName(self.MainModule.FileName));
                Check(mine.Any(r => r.Pid == self.Id && r.Exe.Length > 0 && r.CommandLine.Length > 0), "process list: reads own command line without WMI");
            }

            // ---- 包内 Node 修复 ----
            var p = new PanelPlaces
            {
                Here = Path.Combine(root, "安装目录", "Signal-web"), Root = Path.Combine(root, "signalwebapp"),
                LocalAppData = Path.Combine(root, "lad"), UserProfile = Path.Combine(root, "home"),
                ProgramFiles = Path.Combine(root, "pf"), ProgramFilesX86 = Path.Combine(root, "pf86"),
                Desktop = Path.Combine(root, "desk"), Startup = Path.Combine(root, "启动"),
                UseSystem = false,
            };
            var env = new Dictionary<string, string>();
            p.Env = k => env.TryGetValue(k, out var v) ? v : null;
            var nodes = new NodeLocator(p);
            byte[] good = Encoding.ASCII.GetBytes("pretend node " + Guid.NewGuid());
            nodes.ExpectedHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(good)).ToLowerInvariant();
            string bundled = nodes.BundledNode;
            string Err(Action a) { try { a(); return ""; } catch (Exception e) { return e.Message; } }
            Check(Err(() => nodes.RepairBundled(bundled)).StartsWith("缺少 Node.js 修复副本："), "repair: missing backup reported");
            string backup = Path.Combine(p.Here, @"bundled\repair\node.bin");
            Directory.CreateDirectory(Path.GetDirectoryName(backup));
            File.WriteAllBytes(backup, good);
            nodes.RepairBundled(bundled);
            Check(File.ReadAllBytes(bundled).SequenceEqual(good), "repair: missing node.exe restored");
            File.WriteAllText(bundled, "damaged by antivirus");
            nodes.RepairBundled(bundled);
            Check(File.ReadAllBytes(bundled).SequenceEqual(good) && Directory.GetFiles(Path.GetDirectoryName(bundled), "*.tmp").Length == 0, "repair: damaged node.exe replaced, no temp left");
            File.WriteAllText(bundled, "damaged");
            File.WriteAllText(backup, "backup also damaged");
            Check(Err(() => nodes.RepairBundled(bundled)) == "Node.js 修复副本校验失败" && File.ReadAllText(bundled) == "damaged", "repair: bad backup refused, target untouched");

            // ---- 找 Node ----
            string fake = Path.Combine(root, "fake node");
            Directory.CreateDirectory(fake);
            string node22 = Path.Combine(fake, "node22.cmd"); File.WriteAllText(node22, "@echo v22.12.0\r\n");
            string node20 = Path.Combine(fake, "node20.cmd"); File.WriteAllText(node20, "@echo v20.9.0\r\n");
            string slow = Path.Combine(fake, "slow.cmd"); File.WriteAllText(slow, "@ping -n 4 127.0.0.1 >nul\r\n@echo v22.0.0\r\n");
            string junk = Path.Combine(fake, "junk.cmd"); File.WriteAllText(junk, "@echo hello\r\n");
            env["SIGNAL_NODE_EXE"] = node22;
            var found = new NodeLocator(p) { ExpectedHash = nodes.ExpectedHash };
            Check(found.Find() == node22 && found.Version == "v22.12.0" && found.Diagnostic.Contains("Node.js 修复副本校验失败"), "find node: falls back past broken bundled node, keeps diagnostic");
            File.WriteAllText(node22, "@echo v20.0.0\r\n");
            Check(found.Find() == node22, "find node: success cached for 30 s");
            env["SIGNAL_NODE_EXE"] = node20;
            var old = new NodeLocator(p) { ExpectedHash = nodes.ExpectedHash };
            Check(old.Find() == null && old.Diagnostic.Contains("当前版本 v20.9.0，需要 Node.js 22 或以上") && old.Diagnostic.EndsWith("；未找到可运行的 Node.js 22 或以上版本"), "find node: too old rejected with reason");
            Check(Err(() => old.Probe(junk)) == "未返回有效 Node.js 版本", "probe: non-version output rejected");
            var quick = new NodeLocator(p) { FirstTimeoutMs = 300, RetryTimeoutMs = 400 };
            var sw = Stopwatch.StartNew();
            string slowErr = Err(() => quick.Probe(slow));
            Check(slowErr == "Node.js 版本检测超时（400 ms）" && sw.ElapsedMilliseconds < 4000, "probe: times out, retries once with the longer wait");
            File.WriteAllBytes(backup, good);
            env.Remove("SIGNAL_NODE_EXE");
            var none = new NodeLocator(p) { ExpectedHash = nodes.ExpectedHash };
            Check(none.Find() == null && none.Diagnostic.Contains(bundled + "：") && File.ReadAllBytes(bundled).SequenceEqual(good), "find node: bundled repaired even when it then fails to run");

            // ---- 找 Signal ----
            Check(SignalLocator.Find(p) == null, "find signal: nothing installed -> null");
            string custom = Path.Combine(root, "自定义", "Signal.exe");
            Directory.CreateDirectory(Path.GetDirectoryName(custom)); File.WriteAllText(custom, "x");
            env["SIGNAL_DESKTOP_EXE"] = "  \"" + custom + "\" ";
            Check(SignalLocator.Find(p) == custom, "find signal: SIGNAL_DESKTOP_EXE first, quotes and spaces trimmed");
            env.Remove("SIGNAL_DESKTOP_EXE");
            string unsigned = Path.Combine(p.ProgramFiles, "signal-desktop", "Signal.exe");
            Directory.CreateDirectory(Path.GetDirectoryName(unsigned)); File.WriteAllText(unsigned, "not signed");
            Check(SignalLocator.Find(p) == null, "find signal: unsigned Signal.exe in other locations is not trusted");
            string nested = Path.Combine(p.LocalAppData, "Programs", "signal-desktop", "app-7.1", "Signal.exe");
            Directory.CreateDirectory(Path.GetDirectoryName(nested)); File.WriteAllText(nested, "x");
            Check(SignalLocator.Find(p) == nested, "find signal: searches inside the install folder");
            string direct = Path.Combine(p.LocalAppData, "Programs", "signal-desktop", "Signal.exe");
            File.WriteAllText(direct, "x");
            Check(SignalLocator.Find(p) == direct, "find signal: standard location preferred");

            // ---- 调试端口 ----
            string dataDir = Path.Combine(root, "SignalData", "Account1");
            Directory.CreateDirectory(dataDir);
            string portFile = Path.Combine(dataDir, "DevToolsActivePort");
            Check(SignalDebugPort.Read(dataDir) == 0, "debug port: no file -> 0");
            File.WriteAllText(portFile, "9333\n/devtools/browser/abc\n");
            Check(SignalDebugPort.Read(dataDir) == 9333, "debug port: first line");
            File.WriteAllText(portFile, "80\n"); Check(SignalDebugPort.Read(dataDir) == 0, "debug port: below 1024 rejected");
            File.WriteAllText(portFile, "abc\n"); Check(SignalDebugPort.Read(dataDir) == 0, "debug port: not a number -> 0");
            File.WriteAllText(portFile, "9333\n");
            Check(SignalDebugPort.Read(dataDir, 42, _ => new[] { 42 }) == 9333 && SignalDebugPort.Read(dataDir, 42, _ => new[] { 42, 43 }) == 0 && SignalDebugPort.Read(dataDir, 42, _ => new[] { 7 }) == 0, "debug port: must be listened on by exactly that process");
            var tcp = new TcpListener(IPAddress.Loopback, 0); tcp.Start();
            var tcp6 = new TcpListener(IPAddress.IPv6Loopback, 0); tcp6.Start();
            try
            {
                int port = ((IPEndPoint)tcp.LocalEndpoint).Port, port6 = ((IPEndPoint)tcp6.LocalEndpoint).Port;
                Check(PanelNet.ListenerPids(port).SequenceEqual(new[] { Environment.ProcessId }), "listeners: IPv4 owner found");
                Check(PanelNet.ListenerPids(port6).Contains(Environment.ProcessId), "listeners: IPv6 owner found");
                File.WriteAllText(portFile, port + "\n");
                Check(SignalDebugPort.Read(dataDir, Environment.ProcessId) == port, "debug port: real listener check");
            }
            finally { tcp.Stop(); tcp6.Stop(); }
            SignalDebugPort.Clear(dataDir);
            Check(!File.Exists(portFile), "debug port: cleared");

            // ---- 网页桥状态 ----
            var reader = new BridgeStatusReader();
            Check(reader.Interpret("{\"cdpPort\":4101,\"status\":\"ready\"}", 4101, 5101) == "ready" && reader.Views.ContainsKey("5101"), "status: ready, view kept");
            Check(reader.Interpret("{\"cdpPort\":4101,\"status\":\"waiting\",\"loginAvailable\":true}", 4101, 5101) == "linking", "status: login available -> linking");
            Check(reader.Interpret("{\"cdpPort\":4101,\"status\":\"ready\",\"loginAvailable\":true}", 4101, 5101) == "ready", "status: ready wins over login");
            Check(reader.Interpret("{\"cdpPort\":4102,\"status\":\"ready\"}", 4101, 5101) == "disconnected", "status: other account's bridge -> disconnected");
            Check(reader.Interpret("{\"cdpPort\":\"4101\",\"status\":\"ready\",\"loginAvailable\":0}", 4101, 5101) == "ready", "status: numbers as text accepted like PowerShell [int]");
            Check(reader.Interpret("not json", 4101, 5101) == "disconnected" && reader.Interpret(null, 4101, 5101) == "disconnected", "status: unreadable -> disconnected");
            int httpPort; using (var probe = new TcpListener(IPAddress.Loopback, 0)) { probe.Start(); httpPort = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop(); }
            int closedPort; using (var probe = new TcpListener(IPAddress.Loopback, 0)) { probe.Start(); closedPort = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop(); }
            using (var http = new HttpListener())
            {
                http.Prefixes.Add("http://127.0.0.1:" + httpPort + "/");
                http.Start();
                var serve = Task.Run(() =>
                {
                    var ctx = http.GetContext();
                    byte[] body = Encoding.UTF8.GetBytes(ctx.Request.RawUrl == "/api/status?light=1" ? "{\"cdpPort\":4101,\"status\":\"ready\"}" : "{}");
                    ctx.Response.OutputStream.Write(body); ctx.Response.Close();
                });
                var got = BridgeStatusReader.ReadMany(new[] { httpPort, closedPort, 0 });
                serve.Wait(3000);
                Check(got[0] != null && reader.Interpret(got[0], 4101, httpPort) == "ready" && got[1] == null && got[2] == null, "status: parallel read, closed port and bad port give null");
            }

            // ---- 网页桥压缩包 ----
            Directory.CreateDirectory(p.Here); Directory.CreateDirectory(p.Root);
            p.InstallDir = p.Here;
            foreach (var dir in new[] { p.Root, Path.Combine(p.UserProfile, "Downloads"), Path.Combine(p.UserProfile, "Desktop"), p.Desktop })
            {
                Directory.CreateDirectory(dir);
                File.WriteAllText(Path.Combine(dir, "signalwebapp-main.zip"), "z");
                File.WriteAllText(Path.Combine(dir, "SignalWebApp-new.zip"), "z");
            }
            File.WriteAllText(Path.Combine(p.InstallDir, "signalwebapp-other.zip"), "z");
            p.Here = p.Desktop;
            Check(BridgePackage.FindZip(p) == null, "bridge zip: reject downloads, desktop, account root, alternate names and --here");
            p.Here = p.InstallDir;
            string exact = Path.Combine(p.InstallDir, "signalwebapp-main.zip");
            File.WriteAllText(exact, "z");
            Check(BridgePackage.FindZip(p)?.FullName == exact, "bridge zip: fixed installer path only");
            Check(!BridgePackage.IsReady(p), "bridge ready: empty work folder -> not ready");
            Directory.CreateDirectory(Path.Combine(p.Work, "src"));
            foreach (string f in new[] { @"src\server.js", @"src\bridge.js", "bundle-manifest.json" }) File.WriteAllText(Path.Combine(p.Work, f), "");
            Check(BridgePackage.IsReady(p), "bridge ready: server.js + bridge.js + manifest");

            // ---- Signal 日志里的数据库错误 ----
            Check(BridgePackage.ReadSignalError(dataDir) == "", "signal error: no logs -> empty");
            string logs = Path.Combine(dataDir, "logs"); Directory.CreateDirectory(logs);
            string oldLog = Path.Combine(logs, "main.old.log"); File.WriteAllText(oldLog, "Database startup error\n"); File.SetLastWriteTime(oldLog, DateTime.Now.AddHours(-1));
            string newLog = Path.Combine(logs, "main.log");
            File.WriteAllText(newLog, string.Join("\n", Enumerable.Range(1, 200).Select(i => "line " + i)) + "\n");
            Check(BridgePackage.ReadSignalError(dataDir) == "", "signal error: newest log without errors -> empty");
            File.AppendAllText(newLog, "Failed to decrypt database\n");
            string tail = BridgePackage.ReadSignalError(dataDir);
            Check(tail.Contains("decrypt") && !tail.Contains("line 120" + Environment.NewLine) && tail.Contains("line 200"), "signal error: last 80 lines of newest log");

            // ---- 开机自启（路径带中文） ----
            Check(!PanelAutostart.IsOn(p), "autostart: off by default");
            PanelAutostart.Set(p, true);
            string lnk = Path.Combine(p.Startup, "SignalPanel.lnk");
            var link = DesktopShortcut.Read(lnk);
            Check(PanelAutostart.IsOn(p) && link.target.Equals(Path.Combine(Environment.SystemDirectory, "wscript.exe"), StringComparison.OrdinalIgnoreCase) &&
                  link.args == "//nologo \"" + Path.Combine(p.Here, "start-hidden.vbs") + "\"" && link.workDir == p.Here && link.showCmd == 7,
                  "autostart: shortcut written with Chinese path intact");
            PanelAutostart.Set(p, true);
            Check(Directory.GetFiles(p.Startup).Length == 1, "autostart: rewriting leaves one file");
            PanelAutostart.Set(p, false);
            Check(!File.Exists(lnk), "autostart: removed");
            PanelAutostart.Set(p, false);
            Check(!File.Exists(lnk), "autostart: removing twice is fine");
        }
        finally { try { Directory.Delete(root, true); } catch { } }
        return fails;
    }
}