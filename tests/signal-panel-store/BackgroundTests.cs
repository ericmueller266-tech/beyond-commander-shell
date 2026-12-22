using System.Diagnostics;
using System.Text.Json.Nodes;
using BeyondShell;
using BeyondShell.SignalPanel;

// 面板后台任务（src/SignalPanel/PanelApp.Background.cs）：跟着指挥舱退出、Signal 自动更新后恢复账号、托盘编号。
// 使用隔离目录的测试进程和可调时钟，不操作已安装的 Signal 和指挥舱。
static class BackgroundTests
{
    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

        string root = Path.Combine(Path.GetTempPath(), "bt-panel-bg-" + Guid.NewGuid().ToString("N"));
        string bin = Path.Combine(root, "bin");
        Directory.CreateDirectory(bin);
        foreach (string f in Directory.GetFiles(AppContext.BaseDirectory)) File.Copy(f, Path.Combine(bin, Path.GetFileName(f)));
        string hostExe = Path.Combine(bin, Path.GetFileNameWithoutExtension(Environment.ProcessPath) + ".exe");
        string fakeSignal = Path.Combine(bin, "Signal.exe");
        File.Copy(hostExe, fakeSignal);
        var places = new PanelPlaces
        {
            Here = Path.Combine(root, "Signal-web"), Root = Path.Combine(root, "signalwebapp"),
            LocalAppData = Path.Combine(root, "lad"), UserProfile = Path.Combine(root, "home"), AppData = Path.Combine(root, "roaming"),
            ProgramFiles = Path.Combine(root, "pf"), ProgramFilesX86 = Path.Combine(root, "pf86"),
            Desktop = Path.Combine(root, "desk"), Startup = Path.Combine(root, "startup"), UseSystem = false, ShortcutPlaces = Array.Empty<string>(),
            ProcessFilter = exe => string.Equals(exe, fakeSignal, StringComparison.OrdinalIgnoreCase),
        };
        places.Env = k => k == "SIGNAL_DESKTOP_EXE" ? fakeSignal : null;
        foreach (string d in new[] { places.Here, places.Root }) Directory.CreateDirectory(d);
        string dataRoot = Path.Combine(root, "SignalData");
        var store = new PanelStore(places.Root, dataRoot);
        string dir61 = Path.Combine(dataRoot, "Account61"), dir62 = Path.Combine(dataRoot, "Account62");
        Directory.CreateDirectory(dir61); Directory.CreateDirectory(dir62);
        store.SaveAccounts(new JsonArray(
            new JsonObject { ["name"] = "Account61", ["dataDir"] = dir61, ["cdpPort"] = 9461, ["webPort"] = 7961 },
            new JsonObject { ["name"] = "Account62", ["dataDir"] = dir62, ["cdpPort"] = 9462, ["webPort"] = 7962 }));
        var app = new PanelApp(store, places);
        var clock = new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc);
        app.Clock = () => clock;
        var procs = new List<Process>();
        Process StartFake(string args) { var p = Process.Start(new ProcessStartInfo(fakeSignal, args) { UseShellExecute = false, CreateNoWindow = true }); procs.Add(p); return p; }
        bool Alive(Process p) { try { return !p.HasExited; } catch { return false; } }

        try
        {
            // ---- 跟着指挥舱退出 ----
            foreach (string f in Directory.GetFiles(bin)) File.Copy(f, Path.Combine(root, Path.GetFileName(f)));
            string commander = Path.Combine(root, "出海指挥舱.exe");
            Check(app.TranslatorExe == commander && !app.DefaultTranslatorRunning(), "background: host path belongs to this installation");
            File.Copy(hostExe, commander);
            using (var self = Process.Start(new ProcessStartInfo(commander, "--test-self") { UseShellExecute = false, CreateNoWindow = true }))
                Check(self.WaitForExit(5000) && self.ExitCode == 0, "background: exclude own executable");
            foreach (string role in new[] { "--signal-panel", "--signal-bridge", "--guard" })
                procs.Add(Process.Start(new ProcessStartInfo(commander, role + " --test-hang") { UseShellExecute = false, CreateNoWindow = true }));
            Check(!app.DefaultTranslatorRunning(), "background: same-image helpers are not the commander");
            var host = Process.Start(new ProcessStartInfo(commander, "--test-hang") { UseShellExecute = false, CreateNoWindow = true });
            procs.Add(host);
            Check(SpinWait.SpinUntil(app.DefaultTranslatorRunning, 3000), "background: detect native commander");
            var bound = new PanelApp(store, places) { Clock = () => clock };
            bound.TestTranslatorAlive();
            host.Kill(); host.WaitForExit();
            clock = clock.AddSeconds(2); bound.TestTranslatorAlive();
            clock = clock.AddSeconds(8);
            Check(bound.TestTranslatorAlive() && procs.Take(3).All(Alive), "background: exit despite live helper processes");
            Check(!app.DefaultTranslatorRunning(), "background: native commander exited");
            bool translator = false;
            app.TranslatorRunning = () => translator;
            bool exitAny = false;
            for (int i = 0; i < 10; i++) { exitAny |= app.TestTranslatorAlive(); clock = clock.AddSeconds(2); }
            Check(!exitAny, "translator: panel opened on its own keeps running");
            translator = true; app.TestTranslatorAlive(); clock = clock.AddSeconds(2);
            translator = false;
            bool early = false; int ticks = 0; bool exited = false;
            while (ticks < 10 && !exited) { exited = app.TestTranslatorAlive(); if (!exited && ticks < 4) early |= exited; clock = clock.AddSeconds(2); ticks++; }
            Check(exited && ticks >= 5 && app.StopAccountsOnExit, "translator: closing the cockpit stops accounts and panel after ~8 s (" + ticks * 2 + " s)");
            var app2 = new PanelApp(store, places) { TranslatorRunning = () => false, Clock = () => clock };
            File.WriteAllText(Path.Combine(places.Here, "panel-standalone.flag"), "");
            translator = true; app2.TranslatorRunning = () => translator; app2.TestTranslatorAlive(); translator = false;
            bool standaloneExit = false;
            for (int i = 0; i < 10; i++) { clock = clock.AddSeconds(2); standaloneExit |= app2.TestTranslatorAlive(); }
            Check(!standaloneExit, "translator: panel-standalone.flag keeps panel alone");
            File.Delete(Path.Combine(places.Here, "panel-standalone.flag"));

            // ---- 官方 Signal 自动更新后恢复 ----
            app.SignalInstallerRunning = () => false;
            var before61 = StartFake("--remote-debugging-address=127.0.0.1 --user-data-dir=\"" + dir61 + "\" --remote-debugging-port=0");
            Thread.Sleep(700);
            app.WatchSignalUpdate();                       // 记下：Account61 开着，Account62 没开
            clock = clock.AddSeconds(4); app.WatchSignalUpdate();
            // 更新程序：关掉所有 Signal、安装时换掉 Signal.exe（面板这时发现版本变了）、装完用默认资料目录开一个
            // （和 PowerShell 版一样：如果发现版本变化的那一刻默认 Signal 已经开着，会当成用户自己开的，不关）
            before61.Kill(); before61.WaitForExit();
            File.SetLastWriteTimeUtc(fakeSignal, DateTime.UtcNow.AddMinutes(1));
            clock = clock.AddSeconds(4); app.WatchSignalUpdate();   // 发现版本变化
            var updaterDefault = StartFake("--start-in-tray");
            Thread.Sleep(700);
            for (int i = 0; i < 2; i++) { clock = clock.AddSeconds(4); app.WatchSignalUpdate(); }
            Check(!app.Runner.SignalRunningOn(dir61), "update: waits until Signal.exe is stable for 10 s");
            app.SignalInstallerRunning = () => true;
            clock = clock.AddSeconds(4); app.WatchSignalUpdate();
            clock = clock.AddSeconds(4); app.WatchSignalUpdate();
            Check(!app.Runner.SignalRunningOn(dir61), "update: waits while the Signal installer is still running");
            app.SignalInstallerRunning = () => false;
            for (int i = 0; i < 4 && !app.Runner.SignalRunningOn(dir61); i++) { clock = clock.AddSeconds(4); app.WatchSignalUpdate(); Thread.Sleep(500); }
            Thread.Sleep(500);
            var row = store.GetRuntime().OfType<JsonObject>().FirstOrDefault(r => (string)r["name"] == "Account61");
            Check(app.Runner.SignalRunningOn(dir61) && row != null && (int)row["bridgePid"] == 0, "update: account open before the update reopened with its own folder");
            Check(!app.Runner.SignalRunningOn(dir62), "update: account that was closed stays closed");
            updaterDefault.WaitForExit(3000);
            Check(!Alive(updaterDefault), "update: default-profile Signal opened by the updater is closed");

            // 更新前用户自己开着默认 Signal：更新后不关
            var app3 = new PanelApp(store, places) { Clock = () => clock, SignalInstallerRunning = () => false };
            var userDefault = StartFake("--start-in-tray");
            Thread.Sleep(700);
            app3.WatchSignalUpdate(); clock = clock.AddSeconds(4); app3.WatchSignalUpdate();
            File.SetLastWriteTimeUtc(fakeSignal, DateTime.UtcNow.AddMinutes(2));
            for (int i = 0; i < 6; i++) { clock = clock.AddSeconds(4); app3.WatchSignalUpdate(); }
            Check(Alive(userDefault), "update: user's own default Signal is left alone");

            // ---- 托盘编号 ----
            var badges = new List<(int pid, string number)>();
            app.NewTrayBadge = (pid, number, dataDir) => { badges.Add((pid, number)); return null; };
            int pid61 = app.Runner.SignalRunningOn(dir61) ? (int)SignalProcessMatch.MainProcessesFor(dir61)[0].Pid : 0;
            clock = clock.AddSeconds(5); app.UpdateAccountTrays();
            Check(badges.Count == 0, "tray: no number while the cockpit has not embedded this Signal");
            using (var lease = new EventWaitHandle(false, EventResetMode.ManualReset, @"Local\BeyondShell.Signal." + pid61))
            {
                clock = clock.AddSeconds(5); app.UpdateAccountTrays();
                Check(badges.Count == 1 && badges[0] == (pid61, "61"), "tray: number 61 painted on Account61's Signal");
                clock = clock.AddSeconds(5); app.UpdateAccountTrays();
                Check(badges.Count == 1, "tray: unchanged state does not repaint");
            }
            app.Runner.StopOne("Account61");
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
