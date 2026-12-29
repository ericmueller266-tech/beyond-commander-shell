using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 面板后台定时做的事（照 build-523 SignalPanel.ps1 主循环里每圈调用的函数）：
// - Update-AccountTrays：给每个账号的 Signal 托盘图标画编号
// - 启用联动且曾检测到指挥舱后，连续检测不到满 8 秒才请求停止账号并退出，避免启动顺序造成误退出。
// - Update-SignalParking / Release-ParkedSignalWindows / Restore-SignalParking：旧版“停车”窗口的处理（默认关）
// - Watch-SignalUpdate：官方 Signal 自动更新后，把更新前开着的账号按原目录重新打开
// PanelHost 在启动后台循环前先探测指挥舱，随后由后台线程依次执行周期任务。
internal sealed partial class PanelApp
{
    public Func<DateTime> Clock = () => DateTime.UtcNow;   // 测试可以换掉

    // 只看 Places.ProcessFilter 允许的程序（测试时只看假 Signal，不受这台电脑上真的 Signal 影响）
    List<SignalProcessMatch.Running> Procs(string image) => Runner.ListProcesses(image).Where(p => Places.ProcessFilter?.Invoke(p.Exe) ?? true).ToList();
    public bool StopAccountsOnExit;

    public void StopStartedAccounts()
    {
        // 已启动 Signal 的任务可能还没登记运行记录，等它处理取消后再取快照。
        if (!Queue.Shutdown()) Store.Log("Signal 启动任务未在退出期限内结束");
        foreach (var row in Store.GetRuntime().OfType<JsonObject>())
        {
            try { Runner.StopOne(PanelStore.Str(row["name"])); }
            catch (Exception e) { Store.Log("stop on exit: " + e.Message); }
        }
    }

    // ---------------- 托盘账号编号 ----------------

    sealed record TrayEntry(int Pid, string Number, SignalTrayPresenter Badge);
    readonly Dictionary<string, TrayEntry> accountTrays = new(StringComparer.OrdinalIgnoreCase);
    DateTime trayNextCheck = DateTime.MinValue, trayNextPaint = DateTime.MinValue;
    string trayLastSignature;
    public Func<int, string, string, SignalTrayPresenter> NewTrayBadge = (pid, number, dataDir) => new SignalTrayPresenter(pid, number, dataDir);

    static string SafeImage(int pid) { try { return W.ProcessImage((uint)pid); } catch { return ""; } }

    void RemoveAccountTray(string name)
    {
        if (accountTrays.Remove(name, out var e)) e.Badge?.Dispose();
    }

    public void RemoveAllTrays() { foreach (string n in accountTrays.Keys.ToList()) RemoveAccountTray(n); }

    public void UpdateAccountTrays()
    {
        var now = Clock();
        if (now < trayNextPaint) return;
        trayNextPaint = now.AddMilliseconds(220);
        if (now < trayNextCheck) return;
        trayNextCheck = Queue.Starting != null ? now.AddMilliseconds(450) : now.AddSeconds(4);
        try
        {
            var accounts = Store.GetAccounts().OfType<JsonObject>().ToList();
            var tasks = Process.GetProcessesByName("Signal");
            List<int> ids;
            try { ids = tasks.Select(t => t.Id).Where(id => Places.ProcessFilter == null || Places.ProcessFilter(SafeImage(id))).OrderBy(x => x).ToList(); }
            finally { foreach (var t in tasks) t.Dispose(); }
            var profiles = accounts.Select(a => S(a["name"]) + "|" + S(a["dataDir"]) + "|" + AccountNumber(a));
            // 指挥舱嵌着这个 Signal 时才画（指挥舱为它建了 Local\BeyondShell.Signal.<pid>）；嵌入变化也算签名变化
            ids = ids.Where(id =>
            {
                try { using var lease = EventWaitHandle.OpenExisting(@"Local\BeyondShell.Signal." + id); return true; }
                catch { return false; }
            }).ToList();
            string signature = string.Join(",", ids) + ";" + string.Join(";", profiles);
            if (trayLastSignature == signature) return;
            var processes = ids.Count > 0 && accounts.Count > 0
                ? Procs("Signal.exe").Where(p => !string.IsNullOrEmpty(p.CommandLine) && !Regex.IsMatch(p.CommandLine, @"(?:^|\s)--type=")).ToList()
                : new List<SignalProcessMatch.Running>();
            var live = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var account in accounts)
            {
                var hits = processes.Where(p => SignalProcessMatch.IsAccountProcess("Signal.exe", p.CommandLine, S(account["dataDir"]))).ToList();
                if (hits.Count != 1) continue;
                string name = S(account["name"]), number = AccountNumber(account);
                int pid = (int)hits[0].Pid;
                if (!ids.Contains(pid)) continue;
                live.Add(name);
                if (accountTrays.TryGetValue(name, out var entry) && (entry.Pid != pid || entry.Number != number)) { RemoveAccountTray(name); entry = null; }
                if (entry == null) accountTrays[name] = new TrayEntry(pid, number, NewTrayBadge(pid, number, S(account["dataDir"])));
            }
            foreach (string name in accountTrays.Keys.ToList()) if (!live.Contains(name)) RemoveAccountTray(name);
            trayLastSignature = signature;
        }
        catch (Exception e)
        {
            trayNextCheck = now.AddSeconds(30);
            Store.Log("Signal tray account lookup: " + e.Message);
        }
    }

    // ---------------- 跟着指挥舱退出 ----------------

    bool translatorSeen;
    DateTime? translatorGoneSince;
    DateTime translatorNextCheck = DateTime.MinValue;
    public bool BindToTranslator => !File.Exists(Path.Combine(Places.Here, "panel-standalone.flag"));
    public string TranslatorExe => Path.GetFullPath(Path.Combine(Path.GetDirectoryName(Places.Here.TrimEnd('\\')) ?? Places.Here, "出海指挥舱.exe"));
    public Func<bool> TranslatorRunning;

    internal bool DefaultTranslatorRunning()
    {
        string exe = TranslatorExe;
        foreach (var p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe)))
        {
            using (p)
            {
                if (p.Id == Environment.ProcessId) continue;
                try
                {
                    string image;
                    try { image = p.MainModule?.FileName; }
                    catch { image = W.ProcessImage((uint)p.Id); }
                    if (!string.Equals(image, exe, StringComparison.OrdinalIgnoreCase)) continue;
                    // Program.Main dispatches the helper modes before Core.Start.
                    string[] argv = W.SplitCommandLine(W.CommandLineOf((uint)p.Id));
                    if (argv.Length == 0 || argv.Length > 1 && argv[1] is
                        "--signal-panel" or "--signal-bridge" or "--guard" or "--extract-speech" or "--after-update-exit") continue;
                    if (!p.HasExited) return true;
                }
                catch (Exception) { /* A process can exit between enumeration and inspection. */ }
            }
        }
        return false;
    }

    // 返回 true = 该退出了
    public bool TestTranslatorAlive()
    {
        if (!BindToTranslator) return false;
        var now = Clock();
        if (now < translatorNextCheck) return false;
        translatorNextCheck = now.AddSeconds(2);
        if ((TranslatorRunning ?? DefaultTranslatorRunning)()) { translatorSeen = true; translatorGoneSince = null; return false; }
        if (!translatorSeen) return false;
        if (translatorGoneSince == null) { translatorGoneSince = now; return false; }
        if ((now - translatorGoneSince.Value).TotalSeconds >= 8)
        {
            Store.Log("Beyond Translator exited; stopping Signal accounts and panel");
            StopAccountsOnExit = true;
            return true;
        }
        return false;
    }

    // ---------------- 停车（默认关；只为收回旧版面板停到屏幕外的窗口） ----------------

    sealed class ParkState { public bool Parked; public long Ex; }
    readonly Dictionary<long, ParkState> parkState = new();
    int[] parkPids = Array.Empty<int>();
    DateTime parkPidsAt = DateTime.MinValue, parkNext = DateTime.MinValue, releaseNext = DateTime.MinValue, releaseUntil;
    public bool ParkEnabled => File.Exists(Path.Combine(Places.Here, "signal-park.flag"));

    static int[] ParkCenter(IntPtr h)
    {
        var area = System.Windows.Forms.Screen.PrimaryScreen.WorkingArea;
        int[] size = BtSignalPark.Size(h);
        int w = Math.Min(size[0], area.Width), hh = Math.Min(size[1], area.Height);
        return new[] { (int)(area.X + (area.Width - w) / 2.0), (int)(area.Y + (area.Height - hh) / 2.0) };
    }

    int[] AccountSignalPids()
    {
        var procs = Procs("Signal.exe");
        var ids = new List<int>();
        foreach (var a in Store.GetAccounts().OfType<JsonObject>())
            foreach (var p in procs) if (SignalProcessMatch.IsAccountProcess("Signal.exe", p.CommandLine, S(a["dataDir"]))) ids.Add((int)p.Pid);
        return ids.ToArray();
    }

    void ReleaseParkedSignalWindows()
    {
        var now = Clock();
        if (releaseUntil == default) releaseUntil = now.AddSeconds(40);
        if (now > releaseUntil || now < releaseNext) return;
        releaseNext = now.AddSeconds(5);
        try
        {
            var ids = AccountSignalPids();
            if (ids.Length == 0) return;
            foreach (IntPtr h in BtSignalPark.MainWindows(ids))
            {
                var c = ParkCenter(h);
                if (BtSignalPark.ReleaseIfParked(h, c[0], c[1])) Store.Log("signal window released from off-screen parking: " + h.ToInt64());
            }
        }
        catch (Exception e) { Store.Log("signal unpark: " + e.Message); }
    }

    public void UpdateSignalParking()
    {
        if (!ParkEnabled) { ReleaseParkedSignalWindows(); return; }
        var now = Clock();
        if (now < parkNext) return;
        parkNext = now.AddSeconds(1);
        try
        {
            if ((now - parkPidsAt).TotalSeconds >= 10) { parkPidsAt = now; parkPids = AccountSignalPids(); }
            var seen = new HashSet<long>();
            if (parkPids.Length > 0)
            {
                foreach (IntPtr h in BtSignalPark.MainWindows(parkPids))
                {
                    long k = h.ToInt64(); seen.Add(k);
                    parkState.TryGetValue(k, out var st);
                    if (st != null && st.Parked)
                    {
                        if (BtSignalPark.IsForeground(h)) { var c = ParkCenter(h); BtSignalPark.Unpark(h, st.Ex, c[0], c[1]); st.Parked = false; }
                        else if (!BtSignalPark.IsWindowVisible(h)) BtSignalPark.Park(h, st.Ex);
                    }
                    else if (!BtSignalPark.IsWindowVisible(h))
                    {
                        long ex = BtSignalPark.Park(h, st?.Ex ?? 0);
                        parkState[k] = new ParkState { Parked = true, Ex = ex };
                    }
                }
            }
            foreach (long k in parkState.Keys.ToList()) if (!seen.Contains(k)) parkState.Remove(k);
        }
        catch (Exception e) { Store.Log("signal parking: " + e.Message); }
    }

    public void RestoreSignalParking()
    {
        foreach (var kv in parkState)
        {
            if (!kv.Value.Parked) continue;
            try { var h = new IntPtr(kv.Key); var c = ParkCenter(h); BtSignalPark.Restore(h, kv.Value.Ex, c[0], c[1]); } catch { }
        }
        parkState.Clear();
    }

    // ---------------- 官方 Signal 自动更新后恢复账号 ----------------

    sealed class UpdateJob
    {
        public DateTime At, Stable; public DateTime? Restored;
        public List<string> Names, Bridges; public string Stamp; public bool KeepDefault;
    }
    readonly Dictionary<string, DateTime> updLive = new(), updBridge = new();
    Dictionary<string, AccountProfile> updateProfiles = new();
    void ForgetUpdate(string name)
    {
        updLive.Remove(name);
        updBridge.Remove(name);
        updPending?.Names.Remove(name);
        updPending?.Bridges.Remove(name);
    }
    DateTime? updNext, updExeAt, updDefaultAt;
    string updExe, updStamp;
    UpdateJob updPending;
    // HTTP 停止请求与后台恢复并行。停止和实际启动互斥，扫描和状态查询不持锁。
    readonly object updateGate = new();
    readonly HashSet<string> stoppedSinceScan = new(StringComparer.OrdinalIgnoreCase);

    void StopByUser(string name)
    {
        lock (updateGate)
        {
            stoppedSinceScan.Add(name);
            Runner.StopOne(name);
        }
    }

    internal Func<JsonObject, string, int> StartAfterUpdate = AccountRunner.StartOfficialClient;
    public Func<bool> SignalInstallerRunning = () =>
    {
        var all = Process.GetProcesses();
        try { return all.Any(p => Regex.IsMatch(p.ProcessName, "(?i)^signal.*(setup|install|-win-)") || Regex.IsMatch(p.ProcessName, "(?i)^(un)?install.*signal")); }
        finally { foreach (var p in all) p.Dispose(); }
    };

    static string SignalUpdateStamp(string exe)
    {
        if (string.IsNullOrEmpty(exe) || !File.Exists(exe)) return null;
        try { return FileVersionInfo.GetVersionInfo(exe).FileVersion + "|" + File.GetLastWriteTimeUtc(exe).Ticks; }
        catch { return null; }
    }

    public void WatchSignalUpdate()
    {
        var now = Clock();
        if (updNext != null && now < updNext) return;
        updNext = now.AddSeconds(4);
        try
        {
            // 只作废停止前的运行历史和待恢复计划。之后用户重新启动的实例仍可参与下次更新。
            lock (updateGate)
            {
                foreach (string name in stoppedSinceScan) ForgetUpdate(name);
                stoppedSinceScan.Clear();
            }
            if (updExe == null || updExeAt == null || (now - updExeAt.Value).TotalSeconds >= 60)
            {
                string found = SignalLocator.Find(Places);
                if (found != null) updExe = found;
                updExeAt = now;
            }
            string exe = updExe;
            if (exe == null) return;
            var accounts = Store.GetAccounts().OfType<JsonObject>().Where(a => Regex.IsMatch(S(a["name"]), "^Account[0-9]+$")).ToList();
            // 运行历史和两段恢复任务属于当时那份资料，不能移交给同名的新账号。
            var profiles = accounts.ToDictionary(a => S(a["name"]), AccountProfile.From);
            foreach (var (name, previous) in updateProfiles)
                if (!profiles.TryGetValue(name, out var current) || current != previous) ForgetUpdate(name);
            updateProfiles = profiles;
            var mains = Procs("Signal.exe").Where(p => !string.IsNullOrEmpty(p.CommandLine) && !Regex.IsMatch(p.CommandLine, @"(?:^|\s)--type(?:=|\s)", RegexOptions.IgnoreCase)).ToList();
            var index = new BeyondUpdateIndex();
            foreach (var p in mains) index.AddMain(p.CommandLine);
            foreach (string image in AccountRunner.BridgeImages)
                foreach (var p in Procs(image))
                    if (AccountRunner.IsBridgeCommand(image, p.CommandLine) || image == "node.exe") index.AddBridge(p.CommandLine);
            foreach (var a in accounts)
            {
                string name = S(a["name"]);
                if (index.HasMain(S(a["dataDir"]))) updLive[name] = now;
                if (index.HasBridge(name)) updBridge[name] = now;
            }
            var defaults = mains.Where(p => !Regex.IsMatch(p.CommandLine, "--user-data-dir", RegexOptions.IgnoreCase)).ToList();
            if (defaults.Count > 0 && updPending == null) updDefaultAt = now;

            string stamp = SignalUpdateStamp(exe);
            if (updPending == null)
            {
                if (stamp != null && updStamp != null && stamp != updStamp)
                {
                    var since = now.AddMinutes(-3);
                    var names = updLive.Where(kv => kv.Value >= since).Select(kv => kv.Key).OrderBy(n => n, StringComparer.OrdinalIgnoreCase).ToList();
                    updPending = new UpdateJob
                    {
                        At = now, Names = names, Stable = now, Stamp = stamp,
                        Bridges = names.Where(n => updBridge.TryGetValue(n, out var t) && t >= since).ToList(),
                        // 用户自己本来就开着默认资料目录的 Signal：不动它
                        KeepDefault = updDefaultAt != null && updDefaultAt >= now.AddMinutes(-3),
                    };
                    Store.Log("检测到 Signal 已更新：" + updStamp.Split('|')[0] + " → " + stamp.Split('|')[0] + "；更新前开着的账号：" + (names.Count > 0 ? string.Join(", ", names) : "无"));
                }
                if (stamp != null) updStamp = stamp;
                return;
            }
            var job = updPending;
            if (stamp == null || stamp != job.Stamp) { job.Stamp = stamp; job.Stable = now; return; }
            if (SignalInstallerRunning()) { job.Stable = now; return; }
            if ((now - job.Stable).TotalSeconds < 10) return;
            if (job.Restored == null)
            {
                job.Restored = now;
                updStamp = stamp;
                if (job.Names.Count == 0) { updPending = null; return; }
                if (!job.KeepDefault)
                {
                    foreach (var p in defaults)
                    {
                        // 默认目录也可由用户手动打开。只处理已知的独立启动参数，不把链接或普通启动当成更新。
                        if (!string.Equals(p.Exe, exe, StringComparison.OrdinalIgnoreCase) ||
                            W.SplitCommandLine(p.CommandLine) is not [_, "--updated" or "--start-in-tray"]) continue;
                        try
                        {
                            using var proc = Process.GetProcessById((int)p.Pid);
                            _ = proc.Handle;
                            if (proc.HasExited || proc.StartTime.ToUniversalTime() < job.At.AddMinutes(-3) ||
                                !string.Equals(W.ProcessImage(p.Pid), exe, StringComparison.OrdinalIgnoreCase) ||
                                W.CommandLineOf(p.Pid) != p.CommandLine) continue;
                            proc.Kill();
                            Store.Log("已关闭更新后自动打开的默认 Signal（进程 " + p.Pid + "）");
                        }
                        catch (Exception e) { Store.Log("关闭更新后打开的默认 Signal 失败：" + e.Message); }
                    }
                }
                foreach (string name in job.Names)
                {
                    var a = accounts.FirstOrDefault(x => S(x["name"]) == name);
                    if (a == null) continue;
                    if (string.Equals(Queue.Starting, name, StringComparison.OrdinalIgnoreCase)) continue;
                    if (Queue.Pending.Contains(name, StringComparer.OrdinalIgnoreCase)) continue;
                    if (mains.Any(p => SignalProcessMatch.IsAccountProcess("Signal.exe", p.CommandLine, S(a["dataDir"])))) continue;
                    try
                    {
                        lock (updateGate)
                        {
                            if (stoppedSinceScan.Contains(name)) continue;
                            var latest = Runner.FindAccount(name);
                            if (latest == null || AccountProfile.From(latest) != profiles[name]) continue;
                            int pid = StartAfterUpdate(latest, exe);
                            Store.UpdateRuntime(name, new JsonObject { ["name"] = name, ["signalPid"] = pid, ["bridgePid"] = 0 });
                        }
                        Store.Log("Signal 更新后已重新打开 " + name);
                    }
                    catch (Exception e)
                    {
                        Queue.AccountErrors[name] = (e as PanelStoreException)?.PublicMessage ?? "Signal 更新后没能自动重新打开";
                        Store.Log("Signal 更新后重新打开 " + name + " 失败：" + e.Message);
                    }
                }
                Volatile.Write(ref desktopView, null);
                if (job.Bridges.Count == 0) updPending = null;
                return;
            }
            if ((now - job.Restored.Value).TotalSeconds < 45) return;
            foreach (string name in job.Bridges)
            {
                var a = accounts.FirstOrDefault(x => S(x["name"]) == name);
                if (a == null) continue;
                string status = Runner.Status.Read(PsInt(a["cdpPort"]), PsInt(a["webPort"]));
                if (status is "ready" or "linking") continue;
                if (string.Equals(Queue.Starting, name, StringComparison.OrdinalIgnoreCase)) continue;
                if (!Queue.Pending.Contains(name, StringComparer.OrdinalIgnoreCase))
                {
                    lock (updateGate)
                    {
                        if (stoppedSinceScan.Contains(name)) continue;
                        Queue.AccountErrors[name] = "";
                        Queue.Enqueue(name, profiles[name]);
                    }
                    Store.Log("Signal 更新后 " + name + " 的网页端没有自己连上，重新启动网页端");
                }
            }
            updPending = null;
        }
        catch (Exception e) { Store.Log("Signal 更新检查出错：" + e.Message); }
    }
}
