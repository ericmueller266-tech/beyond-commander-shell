using System.IO.Compression;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Contains("--files")) { CheckStorage(); return 0; }
        if (Path.GetFileNameWithoutExtension(Environment.ProcessPath) != "LaunchSmoke" ||
            !File.Exists(Path.Combine(AppContext.BaseDirectory,"resources","app","ui","index.html")))
            throw new InvalidOperationException("Run from a staged LaunchSmoke build with UI assets.");
        Environment.SetEnvironmentVariable("LOCALAPPDATA", Path.Combine(AppContext.BaseDirectory, "test-profile"));
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => {
            Console.Error.WriteLine(e.Exception);
            Application.ExitThread();
        };
        Js.Init();
        initConfig(); initAppLock(); registerIpc();
        int result = 1;
        Js.Post(async () => {
            try {
                Console.WriteLine("Starting isolated native host");
                mainWin = new MainForm(960,640,false);
                hostHwnd = mainWin.Handle;
                Console.WriteLine("Created native window");
                mainWin.Web.CoreWebView2InitializationCompleted += (_, e) => {
                    Console.WriteLine("WebView2 initialized: "+e.IsSuccess);
                    if (!e.IsSuccess) return;
                    var web = mainWin.Web.CoreWebView2;
                    web.NavigationCompleted += (_, n) => Console.WriteLine($"Navigation {n.IsSuccess}, HTTP {n.HttpStatusCode}");
                    web.WebMessageReceived += (_, m) => {
                        var channel = JsonNode.Parse(m.WebMessageAsJson)?["c"]?.ToString();
                        if (channel is "state" or "__uiReady") Console.WriteLine("UI sent "+channel);
                    };
                };
                await mainWin.InitWebAsync("");
                Console.WriteLine("First render received");
                await CheckPage();
                await mainWin.RecreateWebAsync("");
                Console.WriteLine("Second render received");
                await CheckPage();
                if (tabs.Count != 0) throw new Exception("Unexpected workspace");
                Console.WriteLine("PASS native WebView2 first render, IPC and recreation");
                result = 0;
            } catch (Exception e) { Console.Error.WriteLine(e); }
            finally {
                quitting = true;
                mainWin?.Dispose();
                Application.ExitThread();
            }
        });
        Application.Run();
        return result;
    }

    static async Task CheckPage()
    {
        if (!mainWin.UiReady || !mainWin.Visible) throw new Exception("Home is not ready or visible");
        if (await mainWin.ExecJs("!!document.querySelector('#btnSettings') && typeof window.bt.state === 'function'") != "true")
            throw new Exception("Missing settings or IPC");
    }
    static void CheckStorage()
    {
        var root = Directory.CreateTempSubdirectory("beyond-storage-").FullName;
        try {
            var config = Path.Combine(root,"config.json");
            DurableFile.WriteText(config,"{}");
            var data = Path.Combine(root,"patch-data","test.json");
            DurableFile.WriteText(data,"fixture");
            using (var held = new FileStream(data,FileMode.Open,FileAccess.ReadWrite,FileShare.None)) {
                try { Maint.dailyBackup(root); throw new Exception("Expected locked file error"); }
                catch (IOException) { }
                if (Maint.listBackups(root).Count != 0) throw new Exception("Incomplete backup was visible");
            }
            var copy = Maint.dailyBackup(root);
            if (copy.files != 2 || !Maint.dailyBackup(root).skipped) throw new Exception("Backup retry failed");
            DurableFile.WriteText(data,"new");
            Maint.restoreBackup(root,Path.GetFileName(copy.dir));
            if (File.ReadAllText(data) != "fixture") throw new Exception("Restore failed");
            var writers = Enumerable.Range(1,16).Select(i => Task.Run(() => DurableFile.WriteText(config,new string((char)('A'+i),10000)))).ToArray();
            Task.WaitAll(writers);
            var saved = File.ReadAllText(config);
            if (saved.Length != 10000 || saved.Any(c => c != saved[0])) throw new Exception("Partial concurrent write");
            DurableFile.WriteText(config,"{}");
            const string note = "privatecustomertext";
            File.WriteAllText(Path.Combine(root,"commander.log"),"2026-12-06 12:03:04 user mark "+note);
            using var zip = new ZipArchive(new MemoryStream(Maint.diagnosticZip(root,new JsonObject())));
            using var reader = new StreamReader(zip.GetEntry("commander.log").Open());
            var report = reader.ReadToEnd();
            if (!report.Contains("user mark") || report.Contains(note)) throw new Exception("Diagnostic redaction failed");
            Console.WriteLine("PASS concurrent saves, interrupted backup, retry, restore, and diagnostic privacy");
            const string first="resources/app/ui/fixture.txt",second="resources/app/ui/addition.txt";
            string live = Path.Combine(root,first), extra = Path.Combine(root,second), archive = Path.Combine(root,"update.zip");
            DurableFile.WriteText(live,"original");
            File.WriteAllBytes(archive,Maint.writeZip([(first,"new"u8.ToArray()),(second,"added"u8.ToArray())]));
            var plan=Maint.planUpdate(archive,root);
            bool interrupted=false;
            try { Maint.applyUpdate(plan,root,second); }
            catch (Exception e) when (e.Message.Contains("已经自动恢复")) { interrupted=true; }
            if (!interrupted || File.ReadAllText(live)!="original" || File.Exists(extra))
                throw new Exception("Interrupted update was not restored");
            var applied=Maint.applyUpdate(plan,root);
            if(File.ReadAllText(live)!="new" || !File.Exists(extra)) throw new Exception("Update did not apply");
            Maint.rollback(applied.dir,root);
            if(File.ReadAllText(live)!="original" || File.Exists(extra)) throw new Exception("Manual update rollback failed");
            Console.WriteLine("PASS staged ZIP update, automatic rollback and manual rollback");
        } finally { Directory.Delete(root,true); }
    }
}
