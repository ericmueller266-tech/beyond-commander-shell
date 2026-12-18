using System.Diagnostics;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// Signal 账号面板的入口：指挥舱程序带 --signal-panel 启动（和 --guard 守护进程一样，同一个 exe、不开主界面）。
// 照 build-523 SignalPanel.ps1 第 1~60 行、1398~1432 行、2592~2620 行和结尾的退出流程：
// 只开一个（互斥体 Local\SignalWebPanel_7790）、会话密钥文件、存储位置、端口、自动启动账号、托盘图标、后台定时任务、退出时收尾。
//
// 参数：--signal-panel [--here <Signal-web 目录>] [--skip-auto-start]
internal static class PanelHost
{
    public const int Port = 7790;
    public const string Build = "signal-panel-cs1";

    static void ShowFail(PanelStore store, string message, string title = "出海指挥舱 · Signal")
    {
        try { store?.Log(message); } catch { }
        try { System.Windows.Forms.MessageBox.Show(message, title); } catch { }
    }

    static bool PanelAnswers()
    {
        try
        {
            using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(1) };
            using var r = http.GetAsync("http://127.0.0.1:" + Port + "/").Result;
            return true;
        }
        catch { return false; }
    }

    public static int Run(string[] args)
    {
        string here = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath) ?? ".", "Signal-web");
        int at = Array.IndexOf(args, "--here");
        if (at >= 0 && at + 1 < args.Length) here = Path.GetFullPath(args[at + 1]);
        bool skipAutoStart = args.Contains("--skip-auto-start");

        using var mutex = new Mutex(false, @"Local\SignalWebPanel_7790");
        bool owned;
        try { owned = mutex.WaitOne(0); } catch (AbandonedMutexException) { owned = true; }
        if (!owned) return 0;
        string tokenPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SignalWebPanel", "panel-token");
        PanelStore store = null;
        string token = PanelSecurity.NewToken();
        bool tokenWritten = false;
        try
        {
            System.Windows.Forms.Application.EnableVisualStyles();
            if (PanelAnswers()) return 0;

            var places = new PanelPlaces { Here = here };
            try { store = PanelStore.Open(places.LocalAppData, places.UserProfile); }
            catch (PanelStoreException e) { System.Windows.Forms.MessageBox.Show(e.Message, "出海指挥舱 · Signal 数据位置"); return 1; }
            places.Root = store.Root;
            if (!File.Exists(Path.Combine(here, "panel.html"))) { ShowFail(store, "Signal 账号面板缺少文件（panel.html），请重新运行出海指挥舱安装包修复。"); return 1; }
            var app = new PanelApp(store, places) { PanelToken = token };
            try { using var fs = File.OpenRead(Environment.ProcessPath); app.PanelFileHash = Convert.ToHexString(SHA256.HashData(fs)); } catch { }
            if (PanelAutostart.IsOn(places)) PanelAutostart.Set(places, true);
            try { app.Runner.ResolveBridge(); } catch (Exception e) { store.Log("resolve bridge: " + e.Message); }

            using var server = new PanelServer(Port, token, store.Log);
            app.Register(server);
            server.Start();
            Directory.CreateDirectory(Path.GetDirectoryName(tokenPath));
            string pendingToken = tokenPath + "." + Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllText(pendingToken, token, Encoding.ASCII);
                File.Move(pendingToken, tokenPath, true);
                tokenWritten = true;
            }
            finally { try { File.Delete(pendingToken); } catch { } }
            store.Log("panel started (C#)");

            // 只在启动时排队自动启动；停掉的账号不会自己再起来
            var settings = app.Runner.GetSettings();
            bool all = settings?["autoStartAccounts"] is JsonValue av && av.TryGetValue(out bool b) && b;
            var queued = store.GetAccounts().OfType<JsonObject>()
                .Where(a => all || (a["autoStart"] is JsonValue v && v.TryGetValue(out bool on) && on))
                .Select(a => PanelStore.Str(a["name"])).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (!skipAutoStart && queued.Count > 0)
            {
                foreach (string n in queued) app.Queue.Enqueue(n);
                store.Log("auto-start accounts queued: " + queued.Count);
            }

            // 托盘图标默认不显示（面板跟着指挥舱开关）；放 show-tray-icon.flag 才显示
            using var notify = new System.Windows.Forms.NotifyIcon { Text = "出海指挥舱 · Signal", Visible = false };
            System.Drawing.Icon brand = null;
            try { brand = new System.Drawing.Icon(Path.Combine(here, "bt-tray.ico")); notify.Icon = brand; } catch { }
            var ui = new System.Windows.Forms.ApplicationContext();
            // 后台线程要退出时，回到这个界面线程结束消息循环
            var marshal = new System.Windows.Forms.Control();
            marshal.CreateControl();
            _ = marshal.Handle;
            using var exit = new CancellationTokenSource();
            void RequestExit() { try { exit.Cancel(); } catch (ObjectDisposedException) { } }
            app.ExitRequested += RequestExit;
            using var menu = new System.Windows.Forms.ContextMenuStrip();
            menu.Items.Add("Signal 账号管理", null, (_, _) => OpenManager(here, store));
            menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
            menu.Items.Add("退出 Signal 网页端", null, (_, _) => RequestExit());
            notify.ContextMenuStrip = menu;
            notify.MouseDoubleClick += (_, _) => OpenManager(here, store);
            notify.Visible = File.Exists(Path.Combine(here, "show-tray-icon.flag"));

            // 桌面快捷方式补上调试端口参数（只做一次）
            string shortcutMark = Path.Combine(store.Root, "shortcut-debug-port.v1");
            if (!File.Exists(shortcutMark))
            {
                try
                {
                    foreach (var a in store.GetAccounts().OfType<JsonObject>())
                    {
                        if (!Regex.IsMatch(PanelStore.Str(a["name"]), "^Account[0-9]+$")) continue;
                        try { app.SaveDesktopShortcut(a, places.Desktop, updateExisting: true); }
                        catch (Exception e) { store.Log("快捷方式更新失败 " + PanelStore.Str(a["name"]) + " " + e.Message); }
                    }
                    File.WriteAllText(shortcutMark, "ok\r\n", Encoding.ASCII);
                }
                catch (Exception e) { store.Log("快捷方式更新失败 " + e.Message); }
            }

            // 后台定时任务：一个线程轮流做（同 PowerShell 主循环）；有账号在启动时 80 毫秒一圈，否则 250 毫秒
            app.TestTranslatorAlive();
            var loop = new Thread(() =>
            {
                while (!exit.IsCancellationRequested)
                {
                    void Step(Action a, string what) { try { a(); } catch (Exception e) { store.Log(what + ": " + e.Message); } }
                    Step(app.UpdateTranscriptionCheck, "transcription check");
                    Step(app.Queue.Pump, "start queue");
                    Step(app.UpdateAccountTrays, "tray");
                    Step(() => { if (app.TestTranslatorAlive()) RequestExit(); }, "translator");
                    Step(app.UpdateSignalParking, "parking");
                    Step(app.WatchSignalUpdate, "signal update");
                    exit.Token.WaitHandle.WaitOne(app.Queue.Busy ? 80 : 250);
                }
                try { marshal.BeginInvoke(new Action(ui.ExitThread)); } catch { }
            }) { IsBackground = true, Name = "Signal panel background" };
            loop.Start();
            System.Windows.Forms.Application.Run(ui);
            loop.Join(5000);
            marshal.Dispose();

            // ---- 退出收尾（照 PowerShell 版的顺序） ----
            server.Dispose();
            try { app.RestoreSignalParking(); } catch { }
            if (app.StopAccountsOnExit)
            {
                foreach (var row in store.GetRuntime().OfType<JsonObject>())
                {
                    try { app.Runner.StopOne(PanelStore.Str(row["name"])); }
                    catch (Exception e) { store.Log("stop on exit: " + e.Message); }
                }
            }
            app.StopTranscriptionCheck();
            app.StopWebAudio();
            app.RemoveAllTrays();
            SignalTrayPresenter.Shutdown();
            notify.Visible = false;
            brand?.Dispose();
            store.Log("panel exited");
            return 0;
        }
        catch (Exception e)
        {
            ShowFail(store, e.Message);
            return 1;
        }
        finally
        {
            try { if (tokenWritten && File.ReadAllText(tokenPath) == token) File.Delete(tokenPath); } catch { }
            try { mutex.ReleaseMutex(); } catch { }
        }
    }

    // 托盘菜单“Signal 账号管理”：用指挥舱打开面板（bt-workspaces.ps1 的 Open-BTSignalManager）
    static void OpenManager(string here, PanelStore store)
    {
        string exe = Path.Combine(Path.GetDirectoryName(here.TrimEnd('\\')) ?? here, "Application", "wavebox.exe");
        if (!File.Exists(exe)) { store.Log("translator executable not found"); return; }
        string profile = Environment.GetEnvironmentVariable("BT_PROFILE");
        if (string.IsNullOrEmpty(profile)) profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BeyondTranslator-Test", "User Data");
        try
        {
            Process.Start(new ProcessStartInfo(exe, "--no-first-run --no-default-browser-check --user-data-dir=\"" + profile + "\" http://127.0.0.1:" + Port + "/?manage=1") { UseShellExecute = false })?.Dispose();
        }
        catch (Exception e) { store.Log("open manager: " + e.Message); }
    }
}
