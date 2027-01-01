using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace BeyondShell;

internal static partial class DesktopShortcut
{
    static (string target,string args,string icon) ReadShortcut(string path)
    {
        var link = (IShellLinkW)new ShellLink();
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var buf = new StringBuilder(32768);
            link.GetPath(buf,buf.Capacity,IntPtr.Zero,0);
            string target = buf.ToString();
            buf.Clear();
            link.GetArguments(buf,buf.Capacity);
            string args = buf.ToString();
            buf.Clear();
            link.GetIconLocation(buf,buf.Capacity,out int index);
            return (target,args,buf.ToString());
        }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    internal static void CheckMigration()
    {
        Core.CheckPanelSync();
        var root = Directory.CreateTempSubdirectory("链接 兼容-");
        try
        {
            string dir = root.FullName;
            string exe = Environment.ProcessPath;
            string other = Path.Combine(Environment.SystemDirectory,"notepad.exe");
            string conflict = Create(dir,"测试",other,dir);
            byte[] untouched = File.ReadAllBytes(conflict);
            UpdateLinks(dir,exe,null,exe,true);
            string account = Create(dir,"account",exe,dir,"Account2");
            UpdateLinks(dir,exe.Replace('\\','/'),"测试"+Suffix[..^4],null,false);
            string renamed = Path.Combine(dir,"测试"+Suffix[..^4]+" (2).lnk");
            if (ReadShortcut(renamed).target != exe || !untouched.SequenceEqual(File.ReadAllBytes(conflict)))
                throw new Exception("shortcut rename collision");
            using var picture = new Bitmap(96,48);
            using (var g = Graphics.FromImage(picture)) g.Clear(Color.Coral);
            using var png = new MemoryStream();
            picture.Save(png,System.Drawing.Imaging.ImageFormat.Png);
            string custom = SaveIcon(dir,png.ToArray(),false);
            using (var icon = new System.Drawing.Icon(custom,32,32))
                if (icon.Width!=32) throw new Exception("ico dimensions");
            var bytes = File.ReadAllBytes(custom);
            if (BitConverter.ToUInt16(bytes,4)!=7 || !bytes.SequenceEqual(File.ReadAllBytes(SaveIcon(dir,bytes,true))))
                throw new Exception("ico roundtrip");
            UpdateLinks(dir,exe,null,custom,true);
            if(ReadShortcut(renamed).icon != custom || ReadShortcut(account).args!="--signal-desktop=Account2")
                throw new Exception("shortcut icon or account changed");
            UpdateLinks(dir,exe,null,exe,true);
            if(ReadShortcut(renamed).icon != exe) throw new Exception("icon reset");
            var start = Core.PanelStartInfo(dir);
            if (!start.CreateNoWindow || start.UseShellExecute || !start.ArgumentList.Contains("-STA") ||
                start.ArgumentList.Last()!=Path.Combine(dir,"SignalPanel.ps1")) throw new Exception("panel launch");
            string panelDir = Directory.CreateDirectory(Path.Combine(dir, "Signal-web")).FullName;
            string shellExe = Path.Combine(dir, "出海指挥舱.exe");
            File.WriteAllText(Path.Combine(panelDir, "panel-cs1.flag"), "1");
            var nativePanel = Core.PanelStartInfo(panelDir, shellExe);
            if (!nativePanel.CreateNoWindow || nativePanel.UseShellExecute || nativePanel.FileName != shellExe ||
                !nativePanel.ArgumentList.SequenceEqual(new[] { "--signal-panel" }) ||
                Core.PanelStartInfo(panelDir,Path.Combine(dir,"other","出海指挥舱.exe")).ArgumentList.Contains("--signal-panel"))
                throw new Exception("native panel launch must match its own install");
            var staging = Path.Combine(dir,"install-"+Guid.NewGuid());
            Directory.CreateDirectory(Path.Combine(staging,"runtime"));
            Directory.CreateDirectory(Path.Combine(staging,"downloads"));
            File.WriteAllText(Path.Combine(staging,"downloads","whisper.zip"),"bad");
            if(SpeechArchive.Extract(staging,"whisper")!=4 || SpeechArchive.Extract(staging,"../other")!=2)
                throw new Exception("speech archive validation");
            Console.WriteLine("PASS native icon, reset, name collision, Signal arguments, panel path and speech integrity");
        }
        finally { root.Delete(true); }
    }
}

internal sealed partial class IdleConfigSaver
{
    Action beforeFlush;
    partial void BeforeFlush() => beforeFlush?.Invoke();

    internal static void CheckResponsive()
    {
        Exception failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                using var context = new WindowsFormsSynchronizationContext();
                SynchronizationContext.SetSynchronizationContext(context);
                context.Post(async _ =>
                {
                    try { await CheckIdleWrites(context); }
                    catch (Exception e) { failure = e; }
                    finally { Application.ExitThread(); }
                }, null);
                Application.Run();
            }
            catch (Exception e) { failure = e; }
        }) { IsBackground=true };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        if (!thread.Join(15000)) throw new TimeoutException("Idle write message pump stalled");
        if (failure != null) throw failure;
    }

    static async Task CheckIdleWrites(SynchronizationContext context)
    {
        var folder = Directory.CreateTempSubdirectory("idle-flush-");
        try
        {
            string file = Path.Combine(folder.FullName, "config.json");
            File.WriteAllText(file,"first");
            int ui=Environment.CurrentManagedThreadId, completed=0;
            string data="second";
            var idle=new IdleConfigSaver(file,()=>data,e=>throw e,()=>{
                if (Environment.CurrentManagedThreadId==ui) completed++;
            });
            foreach(bool cancel in new[]{false,true})
            {
                var ack=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                bool responsive=false, onUi=false;
                idle.beforeFlush=()=>{
                    // Model a device that cannot finish until the interface can process a message.
                    onUi=Environment.CurrentManagedThreadId==ui;
                    var watch=Stopwatch.StartNew();
                    context.Post(_=>{
                        try
                        {
                            if (cancel)
                            {
                                idle.Cancel();
                                DurableFile.WriteText(file,"newer",keepBak:true);
                            }
                            ack.SetResult();
                        }
                        catch (Exception e) { ack.SetException(e); }
                    }, null);
                    responsive=ack.Task.Wait(1000);
                    Console.WriteLine($"idle flush cancel={cancel} ui={onUi} responsive={responsive} elapsed={watch.ElapsedMilliseconds}");
                };
                await idle.Write();
                if (onUi || !responsive || completed!=1 || File.ReadAllText(file)!=(cancel?"newer":"second") ||
                    File.ReadAllText(file+".bak")!=(cancel?"second":"first") || folder.GetFiles().Length!=2)
                    throw new Exception("Idle flush blocked UI or replaced a newer save");
                data="obsolete";
            }
            Console.WriteLine("PASS idle flush leaves UI responsive and preserves newer settings");
            idle.beforeFlush=null;
            data="retry";
            // 文件可复制但不允许改名。失败的写入不能提前轮换上一份备份。
            using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                try { await idle.Write(); throw new Exception("Locked settings reported success"); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
                if (completed!=1 || File.ReadAllText(file)!="newer" || File.ReadAllText(file+".bak")!="second" ||
                    folder.GetFiles().Length!=2)
                    throw new Exception("Failed idle save rotated the previous backup");
            }
            await idle.Write();
            if (completed!=2 || File.ReadAllText(file)!="retry" || File.ReadAllText(file+".bak")!="newer" ||
                folder.GetFiles().Length!=2)
                throw new Exception("Idle save did not recover after unlocking");
            Console.WriteLine("PASS locked idle save preserves backup and retries after unlocking");
        }
        finally { folder.Delete(true); }
    }
}

internal static partial class Core
{
    internal static void CheckPanelSync()
    {
        var root = Directory.CreateTempSubdirectory("panel-sync-");
        try
        {
            string source = root.CreateSubdirectory("source").FullName, target = root.CreateSubdirectory("target").FullName;
            string version = Path.Combine(target, "SignalPanel.ps1"), page = Path.Combine(target, "panel.html");
            string busy = Path.Combine(target, "start-hidden.vbs");
            foreach (var (dir, rev) in new[] { (source, 2), (target, 1) })
            {
                File.WriteAllText(Path.Combine(dir, "SignalPanel.ps1"), $"panelBuild = 'signal-panel-media{rev}'");
                File.WriteAllText(Path.Combine(dir, "panel.html"), $"page-{rev}");
                File.WriteAllText(Path.Combine(dir, "start-hidden.vbs"), $"resource-{rev}");
            }
            File.Delete(page);
            using (File.Open(busy, FileMode.Open, FileAccess.Read, FileShare.Read))
                if (syncTranslatorSignal(source, target) != null || File.Exists(page))
                    throw new Exception("Incomplete install retained a new file");
            File.WriteAllText(page, "page-1");
            using (File.Open(busy, FileMode.Open, FileAccess.Read, FileShare.Read))
                if (syncTranslatorSignal(source, target) != null) throw new Exception("Occupied destination reported success");
            bool intact = panelBuildOf(version) == 1 && File.ReadAllText(page) == "page-1" && File.ReadAllText(busy) == "resource-1";
            var retry = syncTranslatorSignal(source, target);
            bool repaired = retry?.copied == 3 && panelBuildOf(version) == 2 && File.ReadAllText(page) == "page-2" &&
                File.ReadAllText(Path.Combine(retry.backup, "panel.html")) == "page-1" &&
                !Directory.EnumerateFiles(target, "*.sync-tmp", SearchOption.AllDirectories).Any() &&
                File.ReadAllText(busy) == "resource-2" && syncTranslatorSignal(source, target)?.copied == 0;
            Console.WriteLine($"Panel sync intact={intact} retry={repaired}");
            if (!intact || !repaired) throw new Exception("Panel sync left mixed versions");
        }
        finally { root.Delete(true); }
    }

    static void CheckHotPaths()
    {
        IdleConfigSaver.CheckResponsive();
        if(tabs.Count!=0 || activeId!=null) throw new Exception("test requires empty host");
        var firstTab = new Tab { id=1 };
        var other = new Tab { id=2 };
        try
        {
            tabs.Add(firstTab); tabs.Add(other);
            activeId = 2;
            if(activeTab()!=other) throw new Exception("switch");
            tabs.Reverse();
            if(activeTab()!=other) throw new Exception("reorder");
            tabs.Remove(other);
            if(activeTab()!=null) throw new Exception("removed tab");
            var replacement = new Tab { id=2 };
            tabs.Add(replacement);
            if(activeTab()!=replacement) throw new Exception("recreated tab");
        }
        finally { tabs.Clear(); activeId=null; }
        Console.WriteLine("PASS switched, reordered, removed and recreated Windows tabs");
        var reads = new SharedReads<string,int>();
        var first = new TaskCompletionSource<int>();
        var next = new TaskCompletionSource<int>();
        int count = 0;
        var calls = Enumerable.Range(0,20).Select(_ => reads.Read("state", () => { count++; return first.Task; })).ToArray();
        if(count!=1 || calls.Any(t => t!=first.Task) || reads.Read("external",()=>Task.FromResult(5)).Result!=5)
            throw new Exception("panel merge");
        reads.Invalidate();
        reads.Read("state",()=>next.Task);
        first.SetResult(1);
        if(reads.Read("state",()=>Task.FromResult(3))!=next.Task) throw new Exception("late eviction");
        next.SetException(new IOException());
        if(!next.Task.IsFaulted || reads.Read("state",()=>Task.FromResult(4)).Result!=4) throw new Exception("failed read retained");
        var page = new PatchPage { ctx=17 };
        var old = page.Lifetime;
        page.ctx=17;
        if(old.IsCancellationRequested) throw new Exception("same context interrupted");
        page.ctx=18;
        if(!old.IsCancellationRequested || page.Lifetime.IsCancellationRequested ||
            !PatchTransport.TranslationRequest("https://api-free.deepl.com/v2/translate") ||
            !PatchTransport.TranslationRequest("https://example.test/v1/chat/completions") ||
            PatchTransport.TranslationRequest("https://example.test/v1/images/generations")) throw new Exception("translation lifetime");
        page.ctx=0;
        Console.WriteLine("PASS 20 shared reads => 1, invalidation, retry, context cancellation and media exclusion");

        var folder = Directory.CreateTempSubdirectory("beyond-idle-");
        try
        {
            string path = Path.Combine(folder.FullName, "config.json"), data = "abc";
            File.WriteAllText(path,data);
            int written = 0;
            var idle = new IdleConfigSaver(path,()=>data,e=>throw e,()=>written++);
            var write = typeof(IdleConfigSaver).GetMethod("Write",System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic);
            Task Save() => (Task)write.Invoke(idle,null);
            Save().GetAwaiter().GetResult();
            if(File.Exists(path+".bak") || written!=1) throw new Exception("unchanged config rewritten");
            data = "def";
            Save().GetAwaiter().GetResult();
            if(File.ReadAllText(path)!="def" || File.ReadAllText(path+".bak")!="abc" || written!=2)
                throw new Exception("same-length change missed");
            Save().GetAwaiter().GetResult();
            if(File.ReadAllText(path+".bak")!="abc" || written!=3) throw new Exception("backup lost");
            Console.WriteLine("PASS no-op saves, same-length changes and backup preservation");
        }
        finally { folder.Delete(true); }

        var saver = new BackgroundSaver(_=>{},()=>{});
        uint selfPid = (uint)Environment.ProcessId;
        var rows = new List<ProcRow>();
        for(uint i=1;i<=800;i++) rows.Add(new ProcRow { pid=i, ppid=i<=40?0:(i-1)%40+1 });
        var cycle = new List<ProcRow> { new(){pid=3,ppid=2},new(){pid=2,ppid=3},new(){pid=selfPid,ppid=3} };
        foreach(var list in new[]{rows,cycle})
            for(uint i=1;i<=41;i++)
                if(!tree(i,list).SequenceEqual(saver.tree(i,list))) throw new Exception("process membership");
        (double ms,long alloc) Measure(bool native)
        {
            var watch=Stopwatch.StartNew();
            long before=GC.GetAllocatedBytesForCurrentThread();
            for(int round=0; round<20; round++)
            {
                var snapshot=new List<ProcRow>(rows);
                for(uint i=1;i<=40;i++)
                    _=native?saver.tree(i,snapshot):tree(i,snapshot);
            }
            return (watch.Elapsed.TotalMilliseconds,GC.GetAllocatedBytesForCurrentThread()-before);
        }
        var baseline=Measure(false);
        var current=Measure(true);
        Console.WriteLine($"PASS 20 snapshots x 40 roots x 800 rows: {baseline.ms:F2}ms => {current.ms:F2}ms, {baseline.alloc} => {current.alloc} allocated bytes");
        // Baseline traversal before snapshot indexing.
        List<uint> tree(uint rootPid, List<ProcRow> rows)
        {
            var kids = new Dictionary<uint, List<uint>>();
            foreach (var r in rows) { if (!kids.TryGetValue(r.ppid, out var l)) kids[r.ppid] = l = new List<uint>(); l.Add(r.pid); }
            var alive = new HashSet<uint>(rows.Select(r => r.pid));
            if (!alive.Contains(rootPid)) return new List<uint>();
            var output = new List<uint> { rootPid }; var seen = new HashSet<uint>(output);
            for (int i = 0; i < output.Count; i++)
                if (kids.TryGetValue(output[i], out var cs))
                    foreach (var c in cs) if (!seen.Contains(c) && c != selfPid && c != output[i]) { seen.Add(c); output.Add(c); }
            return output.Where(p => p != selfPid).ToList();
        }
    }
}
