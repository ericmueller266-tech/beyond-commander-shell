using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // Chrome 分身：从电脑上永久删除（先关窗口，等进程退出，再删文件夹和它的补丁数据；不进回收站）
    static async Task waitExit(ChromeProc child, int ms)
    {
        if (child == null || child.HasExited) return;
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        child.Exited += (_, _) => tcs.TrySetResult();
        await Task.WhenAny(tcs.Task, sleep(ms));
    }

    static async Task deleteChrome(string name, string expectedRoot)
    {
        string root = Path.GetFullPath(profilesRoot());
        if (expectedRoot == null || !string.Equals(Path.GetFullPath(expectedRoot).TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) throw new Exception("保存目录已改变，请重新选择分身。");
        string identity = ChromeProfiles.Identify(root, name) ? ChromeProfiles.DirId(Path.Combine(root, name)) : null;
        if (identity == null) throw new Exception("无法确认这是 Chrome 分身，已保留文件夹。");
        string dir = Path.GetFullPath(Path.Combine(root, name));
        string key = "chrome:" + name.ToLowerInvariant();
        if (deleting.Contains(name) || pending.Any(p => p.key == key)) throw new Exception("这个分身正在启动或移除，请稍后再试。");
        var t = tabs.FirstOrDefault(x => x.key == key);
        if (t != null && (string.IsNullOrEmpty(t.launchRecord?.dir) || !string.Equals(Path.GetFullPath(t.launchRecord.dir).TrimEnd('\\'), dir.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))) throw new Exception("打开的同名分身来自其他目录，请先关闭它。");
        deleting.Add(name); push();
        try
        {
            if (t != null) { await closeTab(t, true); await waitExit(t.child, 15000); }
            string current = ChromeProfiles.Identify(root, name) ? ChromeProfiles.DirId(dir) : null;
            if (!string.Equals(Path.GetFullPath(profilesRoot()).TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase) || current == null || current != identity) throw new Exception("目录状态已改变，请重新选择分身。");
            if (!await deleteFolder(dir)) throw new Exception("未能删除分身文件夹。请关闭占用它的 Chrome 窗口后重试。");
            PatchStore.Delete(key);   // 补丁数据（翻译设置、API Key、客户资料）一起永久删除
            forgetOpen(key);
            config.ordinaryChrome = config.ordinaryChrome.Where(k => k != key).ToList();
            config.aliases.Remove(key); config.notes.Remove(key); config.icons.Remove(key); config.groupOf.Remove(key);
            config.pinnedTabs.Remove(key); config.mutedBrowsers = config.mutedBrowsers.Where(k => k != key).ToList(); config.bgModes?.Remove(key); config.autoLaunch.Remove(key);
            saveConfig(); toast("分身已永久删除。", "ok");
        }
        finally { deleting.Remove(name); profileListing = null; push(); }
    }

    // 永久删除文件夹：Chrome 刚退出时个别文件可能还占着，重试几次；只读文件先去掉只读
    // 在后台线程删（分身文件夹可能有几百 MB，不能卡界面）
    static Task<bool> deleteFolder(string dir) => Task.Run(() =>
    {
        for (int i = 0; i < 6; i++)
        {
            try
            {
                if (!Directory.Exists(dir)) return true;
                foreach (var f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
                    try { var a = File.GetAttributes(f); if ((a & FileAttributes.ReadOnly) != 0) File.SetAttributes(f, a & ~FileAttributes.ReadOnly); } catch { }
                Directory.Delete(dir, true);
                return true;
            }
            catch (Exception e) { if (i == 5) Log.Write("delete chrome folder failed", e.Message); Thread.Sleep(500); }
        }
        return !Directory.Exists(dir);
    });

    static async Task removeAds(string userId)
    {
        string key = "ads:" + userId;
        if (pending.Any(p => p.key == key)) throw new Exception("这个环境正在启动，等它打开后再移除。");
        var t = tabs.FirstOrDefault(x => x.key == key);
        config.adsWorkspaces = config.adsWorkspaces.Where(a => a.userId != userId).ToList();   // 先从列表拿掉（界面马上更新）
        if (!config.adsHidden.Contains(userId)) config.adsHidden.Add(userId);
        config.notes.Remove(key); config.groupOf.Remove(key); config.pinnedTabs.Remove(key); config.mutedBrowsers = config.mutedBrowsers.Where(k => k != key).ToList(); config.bgModes?.Remove(key); config.autoLaunch.Remove(key); forgetOpen(key); saveConfig(); push();
        if (t != null) await closeTab(t, true);                                                 // 再在后台关窗口
    }

    // 自动恢复后台在线窗口，但不改变当前页面或激活前台
    static readonly HashSet<string> restoredKeys = new();
    static bool restoringSession;
    static Task enginesReady;   // R65：启动时 ADS / 比特接口检测（refreshEngines）完成

    static async Task restoreSession()
    {
        // R56b：只要有一个窗口勾了“随指挥舱启动”，启动时就只开打勾的这些；一个都没勾：照旧按“启动时恢复上次的窗口”
        var auto = config.autoLaunch.Where(kv => kv.Value && Regex.IsMatch(kv.Key, "^(chrome|ads|bit):")).Select(kv => kv.Key).ToList();
        bool useAuto = auto.Count > 0;
        bool wanted(string key) => useAuto ? (config.autoLaunch.TryGetValue(key, out var v) && v) : (config.restoreOnStart != false && config.lastOpen.Contains(key));
        var keys = useAuto ? auto : config.restoreOnStart == false ? new List<string>() : config.lastOpen.ToList();
        keys=keys.Where(k=>!string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        string first = config.lastActive;
        if(first!=null&&!Regex.IsMatch(first,"^(chrome|ads|bit):"))first=null;
        log("restore", useAuto ? "auto-launch" : "last-open", keys.Count);
        if (keys.Count == 0) return;
        // 设了锁屏 PIN：等解锁以后再开。以前边输 PIN 边在后台开浏览器，新开的浏览器窗口会抢走键盘，
        // 输的数字一部分跑到别的窗口里（甚至聊天网页里），PIN 一直输不对
        if (appLock.Locked)
        {
            log("restore", "waiting for unlock");
            while (appLock.Locked && !quitting) await sleep(300);
            if (quitting) return;
            await sleep(600);   // 让锁屏先收起来
        }
        if (first != null && keys.Contains(first)) { keys.Remove(first); keys.Insert(0, first); }
        // R64：三条线合起来同一时间最多开 2 个；上次最后在看的那个排第一个
        int parallel=comfortMode=="eco"||Environment.ProcessorCount<=4?1:2;
        long earliest=0,firstDeadline=Now+4000;
        int inflight = 0; bool firstClaimed = !(first != null && keys.Contains(first));
        async Task slot(string key)
        {
            while (!quitting && (inflight>=parallel || Now<earliest || (!firstClaimed && key!=first && Now<firstDeadline))) await sleep(key==first?40:120);
            if(quitting||!wanted(key))throw new OperationCanceledException();
            earliest=Now+(parallel==1?700:240);
            inflight++; if (key == first) firstClaimed = true;
        }
        void free() => inflight = Math.Max(0, inflight - 1);
        async Task lane(string prefix)
        {
            if (prefix != "chrome:" && enginesReady != null) await Js.Catch(enginesReady);   // R65：ADS / 比特先等接口检测做完
            var ordinaryRestores = new HashSet<Task>();
            Dictionary<string, string> chromeNames = null;
            string profileRoot = config.profilesRoot;
            foreach (var key in keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).ToList())
            {
                if (ordinaryRestores.Count >= 2) await Task.WhenAny(ordinaryRestores);
                while (themeCoordinator.busy && !quitting) await sleep(100);
                if (quitting) break;
                if (!wanted(key)) { if (key == first) firstClaimed = true; continue; }
                try
                {
                    if (key.StartsWith("chrome:", StringComparison.Ordinal))
                    {
                        if (profileRoot != config.profilesRoot) break;
                        chromeNames ??= listProfiles().GroupBy(n => "chrome:" + n.ToLowerInvariant()).ToDictionary(g => g.Key, g => g.Last());
                        if (!chromeNames.TryGetValue(key, out var name)) continue;
                        await slot(key);
                        Task launch;
                        try { launch = await openChrome(name, new OpenOpts { quiet = true, restoring = true }); } catch { free(); throw; }
                        if (launch != null)
                        {
                            var done = launch;
                            ordinaryRestores.Add(done);
                            _ = done.ContinueWith(_ => { ordinaryRestores.Remove(done); free(); }, Js.UiSched);
                        }
                        else free();
                    }
                    else if (key.StartsWith("ads:", StringComparison.Ordinal))
                    {
                        var item = config.adsWorkspaces.FirstOrDefault(a => "ads:" + a.userId == key);
                        if (item != null) { await slot(key); try { await openAds(item.userId, item.name, new AdsOpenOpts { quiet = true }); } finally { free(); } }
                    }
                    else if (key.StartsWith("bit:", StringComparison.Ordinal))
                    {
                        var item = config.bitWorkspaces.FirstOrDefault(b => "bit:" + b.id == key);
                        if (item != null) { await slot(key); try { await openBit(item.id, item.name != "" ? item.name : ("比特环境 " + item.seq), true); } finally { free(); } }
                    }
                }
                catch (Exception e) { log("restore", key, e.Message); }
                finally { if (key == first) firstClaimed = true; }   // 被跳过 / 出错也别让别的一直等
            }
            await Task.WhenAll(ordinaryRestores.ToList());
        }
        long t0 = Now;
        await Task.WhenAll(lane("chrome:"), lane("ads:"), lane("bit:"));
        log("restore done", keys.Count, "windows", Now - t0, "ms");
        hyRestorePriority();
        push();
    }
}
