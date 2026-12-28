using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell;
using BeyondShell.SignalPanel;

// 面板账号管理测试涵盖新建、删除、快捷方式、导入和桌面模式（src/SignalPanel/PanelApp.Accounts.cs）。
static class AccountAdminTests
{
    // 标准答案：客户电脑上（build-523）SignalPanel.ps1 的 Get-SignalArgDir 算出来的
    static readonly (string cmd, string expect)[] ArgDirTable =
    {
            ("\"C:\\Program Files\\Signal\\Signal.exe\"", ""),
            ("\"C:\\S\\Signal.exe\" --user-data-dir=\"D:\\Signal 多开\\A1\"", "D:\\Signal 多开\\A1"),
            ("\"C:\\S\\Signal.exe\" \"--user-data-dir=D:\\Signal 多开\\A2\" --x", "D:\\Signal 多开\\A2"),
            ("Signal.exe --user-data-dir D:\\SignalB", "D:\\SignalB"),
            ("Signal.exe \"--user-data-dir\" \"D:\\Signal C\"", "D:\\Signal C"),
            ("Signal.exe --user-data-dir=D:\\SignalD\\", "D:\\SignalD"),
            ("Signal.exe --user-data-dir=D:\\A --user-data-dir=D:\\B", null),
            ("Signal.exe --user-data-dir=relative\\dir", null),
            ("Signal.exe --user-data-dir=D:\\Star*", null),
            ("Signal.exe --user-data-dir=\\\\server\\share\\prof", "\\\\server\\share\\prof"),
            ("Signal.exe --USER-DATA-DIR=d:\\Lower", "d:\\Lower"),
            ("Signal.exe --user-data-dir=", null),
            ("Signal.exe --user-data-dir=\"D:\\Q\"x", null),
            ("Signal.exe --user-data-dir=D:\\a\\..\\b", "D:\\b"),
    };

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
        string Err(Action a) { try { a(); return ""; } catch (Exception e) { return e.Message; } }

        int same = ArgDirTable.Count(c => PanelApp.SignalArgDir(c.cmd) == c.expect);
        foreach (var c in ArgDirTable.Where(c => PanelApp.SignalArgDir(c.cmd) != c.expect)) Console.WriteLine("  mismatch: " + c.cmd + " -> " + PanelApp.SignalArgDir(c.cmd));
        Check(same == ArgDirTable.Length, "arg dir: " + same + "/" + ArgDirTable.Length + " same as PowerShell");

        string root = Path.Combine(Path.GetTempPath(), "bt-panel-admin-" + Guid.NewGuid().ToString("N"));
        string bin = Path.Combine(root, "bin");
        Directory.CreateDirectory(bin);
        foreach (string f in Directory.GetFiles(AppContext.BaseDirectory)) File.Copy(f, Path.Combine(bin, Path.GetFileName(f)));
        string hostExe = Path.Combine(bin, Path.GetFileNameWithoutExtension(Environment.ProcessPath) + ".exe");
        string fakeSignal = Path.Combine(bin, "Signal.exe"), fakeNode = Path.Combine(bin, "node.exe");
        File.Copy(hostExe, fakeSignal); File.Copy(hostExe, fakeNode);
        string shortcuts = Path.Combine(root, "开始菜单");
        var places = new PanelPlaces
        {
            Here = Path.Combine(root, "here"), Root = Path.Combine(root, "signalwebapp"),
            LocalAppData = Path.Combine(root, "lad"), UserProfile = Path.Combine(root, "home"), AppData = Path.Combine(root, "roaming"),
            ProgramFiles = Path.Combine(root, "pf"), ProgramFilesX86 = Path.Combine(root, "pf86"),
            Desktop = Path.Combine(root, "桌面"), Startup = Path.Combine(root, "startup"), UseSystem = false,
            ShortcutPlaces = new[] { shortcuts },
            ProcessFilter = exe => string.Equals(exe, Path.Combine(bin, "Signal.exe"), StringComparison.OrdinalIgnoreCase),
        };
        places.Env = k => k switch { "SIGNAL_NODE_EXE" => fakeNode, "SIGNAL_DESKTOP_EXE" => fakeSignal, _ => null };
        foreach (string d in new[] { places.Here, places.Root, places.Desktop, shortcuts }) Directory.CreateDirectory(d);
        string dataRoot = Path.Combine(root, "SignalData");
        var store = new PanelStore(places.Root, dataRoot);
        var app = new PanelApp(store, places);
        JsonObject Find(string name) => store.GetAccounts().OfType<JsonObject>().FirstOrDefault(a => (string)a["name"] == name);
        var procs = new List<Process>();

        try
        {
            // ---- 新建 ----
            // 资料目录已存在的编号跳过（跳到 61 起，免得和这台电脑上真的账号同名：删除时会核对同名的网页端进程）
            for (int i = 2; i <= 60; i++) if (i != 3) Directory.CreateDirectory(Path.Combine(dataRoot, "Account" + i));
            PanelStore.WriteJsonList(Path.Combine(store.Root, "deleted-accounts.json"), new JsonArray(new JsonObject { ["name"] = "Account3", ["webPort"] = 7701, ["cdpPort"] = 9223 }));
            var squat = new TcpListener(IPAddress.Loopback, 7702);
            bool squatting = true;
            try { squat.Start(); } catch { squatting = false; }
            string first = app.NewAccount();
            var a4 = Find(first);
            int web4 = (int)a4["webPort"];
            int cdp4 = (int)a4["cdpPort"];
            var listening = PanelNet.ListeningPorts();
            Check(first == "Account61" && Directory.Exists(Path.Combine(dataRoot, "Account61")) && (bool)a4["autoStart"] &&
                  cdp4 >= 9224 && !listening.Contains(cdp4) && web4 >= (squatting ? 7703 : 7702) && !listening.Contains(web4),
                  "new account: skips used names, existing folders, retired and listening ports");
            if (squatting) squat.Stop();
            Check(string.Join(",", a4.Select(p => p.Key)) == "name,dataDir,cdpPort,webPort,showWindow,note,autoStart", "new account: same fields and order as PowerShell");
            string desk = app.NewAccount(desktopOnly: true);
            Check(desk == "Account62" && !(bool)Find(desk)["autoStart"], "new account: desktop-only does not auto-start");

            // ---- 桌面快捷方式 ----
            Directory.CreateDirectory(Path.Combine(dataRoot, "Account61"));
            string file = app.SaveDesktopShortcut(Find("Account61"), places.Desktop);
            var link = DesktopShortcut.Read(Path.Combine(places.Desktop, file));
            Check(file == "Signal - Account61.lnk" && link.target == fakeSignal && link.description == "BeyondCommander Signal Desktop - Account61" &&
                  link.args == "--remote-debugging-address=127.0.0.1 --user-data-dir=" + PanelStore.QuoteWindowsArgument(Path.Combine(dataRoot, "Account61")) + " --remote-debugging-port=0",
                  "desktop shortcut: opens this account's Signal with debug port");
            Check(app.SaveDesktopShortcut(Find("Account61"), places.Desktop) == file && Directory.GetFiles(places.Desktop).Length == 1, "desktop shortcut: rewriting own shortcut is fine");
            DesktopShortcut.Write(Path.Combine(places.Desktop, "Signal - Account62.lnk"), fakeSignal, "", bin, 1, "someone else's");
            Directory.CreateDirectory(Path.Combine(dataRoot, "Account62"));
            Check(Err(() => app.SaveDesktopShortcut(Find("Account62"), places.Desktop)) == "桌面已有同名快捷方式，请先重命名：Signal - Account62.lnk" &&
                  app.SaveDesktopShortcut(Find("Account62"), places.Desktop, updateExisting: true) == null, "desktop shortcut: never overwrites a user's own shortcut");

            // ---- 删除 ----
            string otherServer = Path.Combine(root, "other-panel", "src", "server.js");
            Directory.CreateDirectory(Path.GetDirectoryName(otherServer));
            File.WriteAllText(otherServer, "setInterval(() => {}, 10000);");
            var otherStart = new ProcessStartInfo(fakeNode, "\"" + otherServer + "\" --signal-panel-account=Account61")
                { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetDirectoryName(otherServer) };
            otherStart.Environment.Remove("SIGNAL_ACCOUNT_DATA_DIR");
            var otherBridge = Process.Start(otherStart);
            procs.Add(otherBridge);
            Thread.Sleep(300);
            Check(Err(() => app.RemoveAccount("Account61", "account4")) == "请准确输入账号名称确认删除", "remove: confirmation must match exactly");
            app.RemoveAccount("Account61", "Account61");
            Check(Find("Account61") == null && !Directory.Exists(Path.Combine(dataRoot, "Account61")) && !otherBridge.HasExited, "remove: account and its data removed while other panel's same-named bridge stays alive");
            Check(!File.Exists(Path.Combine(otherStart.WorkingDirectory, "bridge-env.txt")), "external bridge probe leaves working directory untouched");

            // ---- 导入 ----
            string ext1 = Path.Combine(root, "别处多开", "Ext1"), ext2 = Path.Combine(root, "别处多开", "Ext2"), defaultDir = Path.Combine(places.AppData, "Signal");
            foreach (string d in new[] { ext1, ext2, defaultDir }) { Directory.CreateDirectory(d); File.WriteAllText(Path.Combine(d, "config.json"), "{}"); }
            DesktopShortcut.Write(Path.Combine(shortcuts, "我的 Signal 1.lnk"), fakeSignal, "--user-data-dir=\"" + ext1 + "\"", bin, 1, "");
            var running = Process.Start(new ProcessStartInfo(fakeSignal, "--user-data-dir=\"" + ext2 + "\"") { UseShellExecute = false, CreateNoWindow = true });
            procs.Add(running);
            Thread.Sleep(800);
            var profiles = app.FindExternalProfiles().OfType<JsonObject>().Where(p => ((string)p["dataDir"]).StartsWith(root, StringComparison.OrdinalIgnoreCase)).ToList();
            JsonObject P(string dir) => profiles.FirstOrDefault(p => string.Equals((string)p["dataDir"], dir, StringComparison.OrdinalIgnoreCase));
            Check(P(defaultDir) != null && (bool)P(defaultDir)["isDefault"] && (string)P(defaultDir)["source"] == "default", "external: default Signal folder found");
            Check(P(ext1) != null && (string)P(ext1)["source"] == "shortcut:我的 Signal 1" && !(bool)P(ext1)["running"], "external: folder from a Signal shortcut found");
            Check(P(ext2) != null && (bool)P(ext2)["running"] && (string)P(ext2)["source"] == "running", "external: running Signal's folder found");
            Check(profiles.All(p => !((string)p["dataDir"]).StartsWith(dataRoot, StringComparison.OrdinalIgnoreCase)), "external: panel's own accounts not offered");

            string imported = app.ImportExternalAccount(new JsonObject { ["dataDir"] = ext1 });
            var imp = Find(imported);
            Check((bool)imp["imported"] && !(bool)imp["autoStart"] && (string)imp["dataDir"] == ext1, "import: folder kept in place, marked imported");
            Check(P(ext1) != null && app.FindExternalProfiles().OfType<JsonObject>().All(p => !string.Equals((string)p["dataDir"], ext1, StringComparison.OrdinalIgnoreCase)), "import: imported folder no longer offered");
            Check(Err(() => app.ImportExternalAccount(new JsonObject { ["dataDir"] = ext2 })) == "这个 Signal 正开着，需要先关掉一次再由指挥舱打开。", "import: running Signal needs consent to close");
            Check(Err(() => app.ImportExternalAccount(new JsonObject { ["dataDir"] = ext2, ["close"] = true })) == "请先从托盘退出这个 Signal 账号，再点导入。资料仍保留在原文件夹。" && !running.HasExited,
                  "import: tray-only Signal is not force-killed");
            string ledger = Path.Combine(store.Root, "deleted-accounts.json");
            var savedLedger = File.ReadAllText(ledger);
            File.WriteAllText(ledger, "null");
            Check(Err(() => app.RemoveAccount(imported, imported, detachOnly: true)) != "" &&
                  Find(imported) != null && File.ReadAllText(ledger) == "null" &&
                  File.Exists(Path.Combine(ext1, "config.json")), "remove imported: broken retirement ledger leaves account registered");
            File.WriteAllText(ledger, savedLedger);
            Check(app.DesktopView()["accounts"].AsArray().Any(r => (string)r["name"] == imported), "desktop cache includes imported account");
            app.RemoveAccount(imported, imported);
            Check(Find(imported) == null && File.Exists(Path.Combine(ext1, "config.json")), "remove imported: only leaves the list, data kept");
            Check(store.ReadList(ledger).Count(r => (string)r["name"] == imported &&
                  (int)r["cdpPort"] == (int)imp["cdpPort"] && (int)r["webPort"] == (int)imp["webPort"]) == 1 &&
                  app.DesktopView()["accounts"].AsArray().All(r => (string)r["name"] != imported),
                  "remove imported: retire identity once and refresh desktop list immediately");

            // ---- 桌面模式 ----
            var view = app.DesktopView();
            Check((string)view["signal"] == fakeSignal && view["accounts"].AsArray().Count == 1 && !(bool)view["accounts"][0]["running"], "desktop view: accounts listed");
            var a5 = Find("Account62");
            var req = new JsonObject { ["name"] = "Account62", ["dataDir"] = (string)a5["dataDir"], ["cdpPort"] = (int)a5["cdpPort"] };
            Check(Err(() => app.StartDesktopAccount(new JsonObject { ["name"] = "Account62", ["dataDir"] = "X", ["cdpPort"] = 1 })) == "账号已变化，请重新选择。", "desktop start: stale request refused");
            var started = app.StartDesktopAccount(req);
            Thread.Sleep(800);
            var row = store.GetRuntime().OfType<JsonObject>().FirstOrDefault(r => (string)r["name"] == "Account62");
            Check(!(bool)started["pending"] && row != null && (int)row["bridgePid"] == 0 && app.Runner.SignalRunningOn((string)a5["dataDir"]), "desktop start: official Signal started, no web bridge");
            app.StartDesktopAccount(req);
            Check(SignalProcessMatch.MainProcessesFor((string)a5["dataDir"]).Count == 1, "desktop start: second click does not open a second Signal");
            Check((bool)app.DesktopView()["accounts"][0]["running"] || (bool)new PanelApp(store, places).DesktopView()["accounts"][0]["running"], "desktop view: shows running");
            app.Runner.StopOne("Account62");

            var hidden = Process.Start(new ProcessStartInfo(fakeSignal) {
                UseShellExecute = false, CreateNoWindow = true,
                ArgumentList = { "--user-data-dir=" + (string)a5["dataDir"] }
            });
            procs.Add(hidden);
            req["restartOwned"] = true;
            Check(Err(() => app.StartDesktopAccount(req)).Contains("侧栏") && !hidden.HasExited,
                  "desktop: managed tray instance uses desktop exit hint");

            string defaultName = app.NewAccount(existingDir: defaultDir);
            var desktop = Find(defaultName).DeepClone().AsObject();
            desktop["restartOwned"] = true;
            Process Tray()
            {
                var p = Process.Start(new ProcessStartInfo(fakeSignal) { UseShellExecute = false, CreateNoWindow = true });
                procs.Add(p);
                return p;
            }
            var tray = Tray();
            var fresh = new PanelApp(store, places);
            var defaultRow = fresh.DesktopView()["accounts"].AsArray().Single(a => (string)a["name"] == defaultName);
            Check((bool)defaultRow["running"], "desktop: implicit default profile is occupied");
            string conflict = Err(() => fresh.StartDesktopAccount(desktop));
            Check(conflict.Contains("托盘") && conflict.Contains("侧栏") && !conflict.Contains("导入") && !tray.HasExited,
                  "desktop: windowless default owner reported without duplicate launch");
            string other = Path.Combine(root, "other", "Signal.exe");
            Directory.CreateDirectory(Path.GetDirectoryName(other));
            File.Copy(fakeSignal, other);
            var env = places.Env;
            places.Env = k => k == "SIGNAL_DESKTOP_EXE" ? other : env(k);
            try
            {
                Check(Err(() => fresh.StartDesktopAccount(desktop)).Contains("其他路径") && !tray.HasExited,
                      "desktop: different executable refused");
            }
            finally { places.Env = env; }
            var second = Tray();
            Check(Err(() => fresh.StartDesktopAccount(desktop)).Contains("多个") && !tray.HasExited && !second.HasExited,
                  "desktop: multiple default owners refused");
        }
        finally
        {
            foreach (var p in procs) try { if (!p.HasExited) p.Kill(); p.Dispose(); } catch { }
            foreach (var a in store.GetAccounts().OfType<JsonObject>()) try { app.Runner.StopOne((string)a["name"]); } catch { }
            Thread.Sleep(300);
            try { Directory.Delete(root, true); } catch { }
        }
        return fails;
    }
}
