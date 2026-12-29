using System.Diagnostics;
using System.Text.Json.Nodes;
using BeyondShell;
using BeyondShell.SignalPanel;

// 面板后台任务（src/SignalPanel/PanelApp.Background.cs）：跟着指挥舱退出、Signal 自动更新后恢复账号、托盘编号。
// 使用隔离目录的测试进程和可调时钟，不操作已安装的 Signal 和指挥舱。
static class BackgroundTests
{
    // 仅用内存进程快照与路由，不监听端口。端口为 0 时状态查询不会发出 HTTP。
    public static int UpdateStops()
    {
        int fails=0;
        foreach (string path in new[] { "/api/stop", "/api/bt-workspace" })
        foreach (string stage in new[] { "before", "waiting", "during-scan", "after-desktop",
            "profile-before", "profile-waiting", "identifier-waiting", "profile-after-desktop" })
        {
            var dir=Directory.CreateTempSubdirectory("panel-update-");
            try
            {
                string root=dir.FullName, signal=Path.Combine(root,"Signal.exe");
                File.Copy(Environment.ProcessPath,signal);
                var places=new PanelPlaces {
                    Here=root, Root=root, UseSystem=false, LocalAppData=root, UserProfile=root,
                    Desktop=root, Startup=root, AppData=root, ProgramFiles=root, ProgramFilesX86=root,
                    Env=k=>k=="SIGNAL_DESKTOP_EXE"?signal:null
                };
                Directory.CreateDirectory(Path.Combine(places.Work,"src"));
                File.WriteAllText(Path.Combine(places.Work,"src","page-api.rendered.json"),"{}");
                var store=new PanelStore(root, Path.Combine(root,"data"));
                var ws=JsonNode.Parse("""{"profileId":"p","identityId":"i","partitionId":"s","scope":"bt49:p:s"}""");
                var names=new[]{"Account61","Account62"};
                string Data(string name)=>Path.Combine(store.DataRoot,name);
                store.SaveAccounts(new JsonArray(names.Select(name=>(JsonNode)new JsonObject {
                    ["name"]=name,["dataDir"]=Data(name),["webPort"]=stage=="identifier-waiting" && name==names[0] && path=="/api/bt-workspace" ? 7801 : 0,["cdpPort"]=0,
                    ["btWorkspace"]=name==names[0]?ws.DeepClone():null
                }).ToArray()));
                var clock=DateTime.UtcNow;
                var started=new List<string>();
                var app=new PanelApp(store,places) {
                    Clock=()=>clock, SignalInstallerRunning=()=>false,
                    StartAfterUpdate=(a,_)=>{ started.Add((string)a["name"]);return 0; }
                };
                bool live=true;
                app.Runner.ListProcesses=image=>!live ? new() : image switch {
                    "Signal.exe"=>names.Select(n=>new SignalProcessMatch.Running(0,signal,"signal --user-data-dir=\""+Data(n)+"\"")).ToList(),
                    "node.exe"=>names.Select(n=>new SignalProcessMatch.Running(0,"node.exe","node server.js --signal-panel-account="+n)).ToList(),
                    _=>new()
                };
                using var server=new PanelServer(7790,"fixture",_=>{});
                app.Register(server);
                void Stop()
                {
                    var json=path=="/api/stop" ? new JsonObject { ["name"]=names[0] }
                        : new JsonObject { ["op"]="stop",["workspace"]=ws.DeepClone() };
                    using var body=new MemoryStream(System.Text.Encoding.UTF8.GetBytes(json.ToJsonString()));
                    var req=new HttpTests.FakeRequest { Method="POST",Path=path,RawUrl=path,Body=body,ContentLength=body.Length };
                    req.Headers["Authorization"]="Bearer fixture";
                    req.Headers["X-Signal-Panel"]="1";
                    if(server.Dispatch(req).GetAwaiter().GetResult().Status!=200)throw new Exception("stop failed");
                }
                void Tick(int seconds){clock=clock.AddSeconds(seconds);app.WatchSignalUpdate();}
                void ReplaceProfile()
                {
                    store.MutateAccounts(rows =>
                    {
                        if (stage == "identifier-waiting" && path == "/api/bt-workspace") rows[0]["webPort"] = 0;
                        else if (stage == "identifier-waiting") rows[0]["cdpPort"] = 9461;
                        else if (path == "/api/stop") rows[0]["dataDir"] = Data("another-profile");
                        else rows[0]["cdpPort"] = 9462;
                        rows[1]["note"] = "renamed";
                    });
                }
                Tick(0);
                live=false;
                if(stage=="before")Stop();
                if(stage=="profile-before")ReplaceProfile();
                File.SetLastWriteTimeUtc(signal,File.GetLastWriteTimeUtc(signal).AddMinutes(1));
                Tick(4);
                if(stage=="waiting")Stop();
                if(stage is "profile-waiting" or "identifier-waiting")ReplaceProfile();
                if(stage=="during-scan")app.SignalInstallerRunning=()=>{Stop();return false;};
                Tick(12);
                app.SignalInstallerRunning=()=>false;
                if(stage=="after-desktop")Stop();
                if(stage=="profile-after-desktop")ReplaceProfile();
                Tick(48);
                bool ok=started.SequenceEqual(stage.EndsWith("after-desktop")?names:names.Skip(1)) &&
                    app.Queue.Pending.SequenceEqual(names.Skip(1));
                string scenario = stage.Contains("profile") || stage.Contains("identifier") ? "update identity" : "explicit stop";
                Console.WriteLine($"{(ok?"PASS":"FAIL")} {scenario} {path} {stage}, restarted={string.Join(",",started)}, queued={string.Join(",",app.Queue.Pending)}");
                if(!ok)fails++;

                // 用户再次打开后，下一次正常升级仍要恢复该账号及其网页桥。
                foreach(string name in names)app.Queue.Cancel(name);
                if (scenario == "update identity") store.MutateAccounts(rows =>
                {
                    rows[0]["dataDir"] = Data(names[0]);
                    rows[0]["cdpPort"] = 0;
                });
                started.Clear();
                live=true;
                Tick(4);
                live=false;
                File.SetLastWriteTimeUtc(signal,File.GetLastWriteTimeUtc(signal).AddMinutes(1));
                Tick(4);
                Tick(12);
                Tick(48);
                ok=started.SequenceEqual(names)&&app.Queue.Pending.SequenceEqual(names);
                Console.WriteLine($"{(ok?"PASS":"FAIL")} subsequent update restores both accounts and bridges after {path} {stage}");
                if(!ok)fails++;
                if (stage == "profile-after-desktop" && path == "/api/stop")
                {
                    // The bridge can wait behind another start while the account list is restored.
                    app.Queue.Cancel(names[1]);
                    ReplaceProfile();
                    bool finished = SpinWait.SpinUntil(() => { app.Queue.Pump(); return !app.Queue.Busy; }, 5000);
                    bool refused = finished && app.Queue.AccountErrors.TryGetValue(names[0], out string error)
                        && error == "账号资料已变化，请重新选择账号。";
                    Console.WriteLine($"{(refused?"PASS":"FAIL")} queued update rejects changed account before launch");
                    if (!refused) fails++;
                }
                if (stage == "profile-waiting")
                {
                    // Hold the first queue slot so the requested account cannot start during dispatch.
                    foreach (string name in names) app.Queue.Cancel(name);
                    app.Queue.Enqueue(names[1]);
                    string route = path == "/api/stop" ? "/api/start" : path;
                    var json = route == "/api/start" ? new JsonObject { ["name"] = names[0] }
                        : new JsonObject { ["op"] = "start", ["workspace"] = ws.DeepClone() };
                    using var body = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(json.ToJsonString()));
                    var req = new HttpTests.FakeRequest { Method="POST", Path=route, RawUrl=route, Body=body, ContentLength=body.Length };
                    req.Headers["Authorization"]="Bearer fixture";
                    req.Headers["X-Signal-Panel"]="1";
                    if (server.Dispatch(req).GetAwaiter().GetResult().Status != 200 || !app.Queue.Pending.Contains(names[0]))
                        throw new Exception("Expected manual launch to wait");
                    ReplaceProfile();
                    bool done = SpinWait.SpinUntil(() => { app.Queue.Pump(); return !app.Queue.Busy; }, 5000);
                    bool refused = done && app.Queue.AccountErrors.TryGetValue(names[0], out string error)
                        && error == "账号资料已变化，请重新选择账号。";
                    Console.WriteLine($"{(refused?"PASS":"FAIL")} manual queue identity {route}");
                    if (!refused) fails++;
                }
                if (stage == "profile-before")
                {
                    foreach (string name in names) app.Queue.Cancel(name);
                    string target = names[0];
                    if (path == "/api/stop")
                    {
                        store.MutateAccounts(rows => rows[0]["autoStart"] = true);
                        PanelHost.QueueAutoStart(app, true);
                        if (app.Queue.Busy) throw new Exception("Installer skip-auto-start was ignored");
                        PanelHost.QueueAutoStart(app, false);
                        if (!app.Queue.Pending.SequenceEqual(new[] { target })) throw new Exception("Wrong auto-start list");
                    }
                    else
                    {
                        app.Queue.Enqueue(names[1]);
                        var req = new HttpTests.FakeRequest { Method="POST", Path="/api/accounts", RawUrl="/api/accounts" };
                        req.Headers["Authorization"]="Bearer fixture";
                        req.Headers["X-Signal-Panel"]="1";
                        if (server.Dispatch(req).GetAwaiter().GetResult().Status != 200) throw new Exception("Create failed");
                        target = app.Queue.Pending.Except(names).Single();
                    }
                    store.MutateAccounts(rows => rows.OfType<JsonObject>().Single(row => (string)row["name"] == target)["webPort"] = -1);
                    bool done = SpinWait.SpinUntil(() => { app.Queue.Pump(); return !app.Queue.Busy; }, 5000);
                    bool refused = done && app.Queue.AccountErrors.TryGetValue(target, out string error)
                        && error == "账号资料已变化，请重新选择账号。";
                    Console.WriteLine($"{(refused?"PASS":"FAIL")} startup queue identity {(target == names[0] ? "automatic" : "created")}");
                    if (!refused) fails++;
                }
            }
            finally { dir.Delete(true); }
        }
        return fails;
    }

    public static int Run()
    {
        int fails = UpdateStops();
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
            // 安装结束前用户也可能自行打开默认窗口。仅凭出现时间不能认定是更新器拉起。
            before61.Kill(); before61.WaitForExit();
            File.SetLastWriteTimeUtc(fakeSignal, DateTime.UtcNow.AddMinutes(1));
            clock = clock.AddSeconds(4); app.WatchSignalUpdate();   // 发现版本变化
            var updaterDefault = StartFake("--start-in-tray");
            var manualDefault = StartFake("");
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
            Check(Alive(manualDefault), "update: manual launch during installer wait stays open");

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
