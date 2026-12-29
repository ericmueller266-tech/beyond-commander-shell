using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 面板账号管理涵盖新建、删除、快捷方式和导入。桌面模式只开官方 Signal，不启动网页端。
// 照 build-523 SignalPanel.ps1 的 New-Account、Save-DesktopShortcut、Remove-Account、Get-SignalArgDir、
// Get-ExternalSignalDir、Find-ExternalProfiles、Get-ExternalOwners、Stop-ExternalSignal、Import-ExternalAccount、
// Get-DesktopView、Start-DesktopAccount 和对应接口搬。
internal sealed partial class PanelApp
{
    // ---------------- 新建 ----------------

    // 副本可能早于最后一次保存。即便账号表没有这一行，旧编号下的资料也不能交给新账号。
    bool HasBridgeData(int id)
    {
        string key = id.ToString();
        foreach (string path in new[] {
            Path.Combine(Store.Root, "lan-data", key),
            Path.Combine(Store.Work, "contacts-v1", key),
            Path.Combine(Store.Work, "notes-v2", key),
            Path.Combine(Store.Root, "translation-vault", key),
            Path.Combine(Store.Root, "transcription-data", "results", key)
        })
        {
            try { _ = File.GetAttributes(path); return true; }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                throw new PanelStoreException("无法确认旧账号资料归属，已停止新建账号。", userFacing: true);
            }
        }
        return false;
    }

    public string NewAccount(JsonNode workspace = null, bool desktopOnly = false, string existingDir = "") =>
        NewProfile(workspace, desktopOnly, existingDir).Name;

    AccountProfile NewProfile(JsonNode workspace, bool desktopOnly, string existingDir)
    {
        AccountProfile profile = default;
        Store.MutateAccounts(items =>
        {
            if (workspace is JsonObject ws && BTBound(ws, items) is JsonObject bound)
            {
                profile = AccountProfile.From(bound);
                return;
            }
            if (existingDir != "" && items.Any(a => string.Equals(S(a?["dataDir"]), existingDir, StringComparison.OrdinalIgnoreCase)))
                throw new PanelStoreException("该账号已在列表中。");
            using var ledgerLock = PanelStore.AcquireLedgerLock(Store.Root);
            var retired = Store.ReadList(Path.Combine(Store.Root, "deleted-accounts.json"));
            var names = new HashSet<string>(retired.Concat(items).Select(a => S(a?["name"])), StringComparer.OrdinalIgnoreCase);
            int n = 2;
            while (names.Contains("Account" + n) || Path.Exists(Path.Combine(Store.DataRoot, "Account" + n))) n++;
            var used = new HashSet<int> { 7790, 7700, 9222 };
            foreach (var a in retired.Concat(items)) { used.Add(PsInt(a?["webPort"])); used.Add(PsInt(a?["cdpPort"])); }
            used.UnionWith(PanelNet.ListeningPorts());
            int web = 7701;
            while (web <= AccountRunner.MaxWebPort && used.Contains(web)) web++;
            used.Add(web);
            int cdp = 9223;
            while (cdp <= 65535 && (used.Contains(cdp) || HasBridgeData(cdp))) cdp++;
            if (web > AccountRunner.MaxWebPort || cdp > 65535) throw new PanelStoreException("没有可用端口");
            string name = "Account" + n;
            string dir = Path.Combine(Store.DataRoot, name);
            if (existingDir != "") dir = existingDir; else Directory.CreateDirectory(dir);
            var created = new JsonObject
            {
                ["name"] = name, ["dataDir"] = dir, ["cdpPort"] = cdp, ["webPort"] = web,
                ["showWindow"] = false, ["note"] = "", ["autoStart"] = !desktopOnly,
            };
            if (workspace != null) created["btWorkspace"] = workspace.DeepClone();
            if (existingDir != "") { created["autoStart"] = false; created["imported"] = true; }
            items.Add(created);
            profile = AccountProfile.From(created);
        });
        return profile;
    }

    // ---------------- 桌面快捷方式（直接打开这个账号的官方 Signal） ----------------

    public string SaveDesktopShortcut(JsonObject account, string desktop, bool updateExisting = false)
    {
        string name = S(account["name"]);
        if (!Regex.IsMatch(name, "^Account[0-9]+$")) throw new PanelStoreException("请选择已有的多开账号");
        if (string.IsNullOrEmpty(desktop) || !Directory.Exists(desktop)) throw new PanelStoreException("无法找到当前 Windows 用户的桌面");
        string fileName = "Signal - " + name + ".lnk";
        string path = Path.Combine(desktop, fileName);
        bool exists = File.Exists(path);
        if (updateExisting && !exists) return null;
        string marker = "BeyondCommander Signal Desktop - " + name;
        if (exists && DesktopShortcut.Read(path).description != marker)
        {
            if (updateExisting) return null;
            throw new PanelStoreException("桌面已有同名快捷方式，请先重命名：" + fileName);
        }
        string dir = S(account["dataDir"]);
        if (dir == "" || !Directory.Exists(dir) || !string.Equals(Path.GetFullPath(dir), Path.GetFullPath(Path.Combine(Store.DataRoot, name)), StringComparison.OrdinalIgnoreCase))
            throw new PanelStoreException("找不到此账号的资料目录，请先核对面板中的存储位置");
        string exe = SignalLocator.Find(Places);
        if (exe == null || !string.Equals(Path.GetFileName(exe), "Signal.exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(exe))
            throw new PanelStoreException("未找到官方 Signal Desktop，请先安装后重试");
        string args = "--remote-debugging-address=127.0.0.1 --user-data-dir=" + PanelStore.QuoteWindowsArgument(dir) + " --remote-debugging-port=0";
        DesktopShortcut.Write(path, exe, args, Path.GetDirectoryName(exe), 1, marker, exe);
        return fileName;
    }

    // ---------------- 删除 ----------------

    public void RemoveAccount(string name, string confirmName, bool detachOnly=false)
    {
        if (name != confirmName || !Regex.IsMatch(name ?? "", "^Account[0-9]+$", RegexOptions.IgnoreCase)) throw new PanelStoreException("请准确输入账号名称确认删除");
        Store.MutateAccounts(accounts =>
        {
            var matches = accounts.OfType<JsonObject>().Where(a => S(a["name"]) == name).ToList();
            if (matches.Count != 1) throw new PanelStoreException("账号不存在或配置重复，已拒绝删除");
            var account = matches[0];
            string dataDir = S(account["dataDir"]);

            // 导入的账号：资料是客户原来的文件夹，只移出列表，绝不删除
            if (account["imported"] is JsonValue iv && iv.TryGetValue(out bool imported) && imported)
            {
                Runner.StopOne(name,stopSignal:false, knownAccount:account);
                // 新建账号也按账号锁、登记锁的顺序读取。先保留旧端口再移出，写入失败仍能重试。
                using var ledgerLock = PanelStore.AcquireLedgerLock(Store.Root);
                string ledger = Path.Combine(Store.Root, "deleted-accounts.json");
                var retired = Store.ReadList(ledger);
                if (!retired.Any(r => string.Equals(S(r?["name"]), name, StringComparison.OrdinalIgnoreCase)))
                {
                    retired.Add(new JsonObject { ["name"] = name, ["webPort"] = account["webPort"]?.DeepClone(), ["cdpPort"] = account["cdpPort"]?.DeepClone() });
                    PanelStore.WriteJsonList(ledger, retired);
                }
                accounts.Remove(account);
                Store.Log("已从列表移除导入的账号 " + name + "（资料文件夹保留：" + dataDir + "）");
                return;
            }
            if(detachOnly)throw new PanelStoreException("账号类型已变更，请刷新列表。");
            string expected = Path.GetFullPath(Path.Combine(Store.DataRoot, name));
            if (!string.Equals(Path.GetFullPath(dataDir), expected, StringComparison.OrdinalIgnoreCase)) throw new PanelStoreException("账号目录异常，已拒绝删除");
            Runner.StopOne(name, knownAccount:account);
            // 进程没停干净就不删资料
            if (Runner.SignalRunningOn(dataDir)) throw new PanelStoreException("账号进程尚未退出，请稍后重试删除");
            var server = Path.Combine(Store.Work, @"src\server.js");
            if (AccountRunner.BridgeImages.SelectMany(SignalProcessMatch.List).Any(r => AccountRunner.IsOwnTaggedBridge(Path.GetFileName(r.Exe), r.CommandLine, name, server, Store.Work)))
                throw new PanelStoreException("Signal 网页端还没退出，请过几秒再删除");
            // 原来调 node.exe 跑 account-delete.mjs，现在直接在面板里删（同样的检查、同一把转写锁）
            try { AccountDataDelete.Run(Store.Root, Store.DataRoot, name, confirmName); }
            catch (Exception e) when (e is PanelStoreException or IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
            {
                Store.Log("清理账号失败：" + e.Message);
                var reason = (e as PanelStoreException)?.PublicMessage;
                throw new PanelStoreException("清理未完成，账号条目已保留，可重试" + (reason == null ? "。" : "：" + reason));
            }
            accounts.Remove(account);
        });
    }

    // ---------------- 导入其他方式多开的 Signal ----------------

    static readonly Regex ArgDir = new(@"(?i)(?:^|\s)(?:""--user-data-dir=([^""]+)""|""?--user-data-dir""?\s+(?:""([^""]+)""|([^\s""]+))|--user-data-dir=(?:""([^""]+)""|([^\s""]+)))(?=\s|$)");

    // ""：命令行里没有 --user-data-dir；null：有但看不懂或不止一个（不能当成默认目录）
    public static string SignalArgDir(string text)
    {
        text ??= "";
        int count = Regex.Matches(text, "(?i)--user-data-dir").Count;
        if (count == 0) return "";
        if (count != 1) return null;
        var m = ArgDir.Match(text);
        if (!m.Success) return null;
        string dir = m.Groups.Cast<System.Text.RegularExpressions.Group>().Skip(1).First(g => g.Success).Value;
        if (!Regex.IsMatch(dir, @"^(?:[a-zA-Z]:\\|\\\\[^\\]+\\[^\\]+)") || Regex.IsMatch(dir, @"[*?]")) return null;
        try { return Path.GetFullPath(dir).TrimEnd('\\'); } catch { return null; }
    }

    string ExternalSignalDir(string commandLine)
    {
        if (string.IsNullOrEmpty(commandLine) || Regex.IsMatch(commandLine, @"(?:^|\s)""?--type(?:=|\s)", RegexOptions.IgnoreCase)) return null;
        string dir = SignalArgDir(commandLine);
        if (dir == null) return null;
        return dir == "" ? Path.Combine(Places.AppData, "Signal") : dir;
    }

    public JsonArray FindExternalProfiles()
    {
        var known = new HashSet<string>(StringComparer.Ordinal);
        foreach (var a in Store.GetAccounts()) try { known.Add(Path.GetFullPath(S(a?["dataDir"])).TrimEnd('\\').ToUpperInvariant()); } catch { }
        string root = "";
        try { root = Path.GetFullPath(Store.DataRoot).TrimEnd('\\').ToUpperInvariant() + "\\"; } catch { }
        var found = new List<(string id, JsonObject row)>();
        string defaultDir = Path.Combine(Places.AppData, "Signal");
        void Add(string dir, string source, bool running)
        {
            if (!PanelStore.IsSignalProfileDir(dir)) return;
            string full = Path.GetFullPath(dir.Trim().Trim('"')).TrimEnd('\\');
            string id = full.ToUpperInvariant();
            if (known.Contains(id) || (root != "" && (id + "\\").StartsWith(root, StringComparison.Ordinal))) return;
            var hit = found.FirstOrDefault(f => f.id == id);
            if (hit.row != null) { if (running) hit.row["running"] = true; return; }
            found.Add((id, new JsonObject { ["dataDir"] = full, ["source"] = source, ["running"] = running, ["isDefault"] = id == defaultDir.TrimEnd('\\').ToUpperInvariant() }));
        }
        foreach (var p in ExternalProcesses())
        {
            string dir = ExternalSignalDir(p.CommandLine);
            if (!string.IsNullOrEmpty(dir)) Add(dir, "running", true);
        }
        Add(defaultDir, "default", false);
        foreach (string place in Places.ShortcutPlaces ?? Array.Empty<string>())
        {
            if (string.IsNullOrEmpty(place) || !Directory.Exists(place)) continue;
            foreach (string lnk in ShortcutFiles(place, 2).Take(400))
            {
                try
                {
                    var s = DesktopShortcut.Read(lnk, raw: false);
                    if (!string.Equals(Path.GetFileName(s.target), "Signal.exe", StringComparison.OrdinalIgnoreCase)) continue;
                    string dir = SignalArgDir(s.args);
                    if (!string.IsNullOrEmpty(dir)) Add(dir, "shortcut:" + Path.GetFileNameWithoutExtension(lnk), false);
                }
                catch { }
            }
        }
        return new JsonArray(found.Select(f => (JsonNode)f.row).ToArray());
    }

    // Get-ChildItem -Filter *.lnk -Recurse -Depth 2
    static IEnumerable<string> ShortcutFiles(string dir, int depth)
    {
        string[] files, dirs;
        try { files = Directory.GetFiles(dir, "*.lnk"); dirs = depth > 0 ? Directory.GetDirectories(dir) : Array.Empty<string>(); }
        catch { yield break; }
        foreach (string f in files) yield return f;
        foreach (string d in dirs) foreach (string f in ShortcutFiles(d, depth - 1)) yield return f;
    }

    IEnumerable<SignalProcessMatch.Running> ExternalProcesses() =>
        SignalProcessMatch.List("Signal.exe").Where(p => Places.ProcessFilter?.Invoke(p.Exe) ?? true);

    List<SignalProcessMatch.Running> ExternalOwners(string dir) =>
        ExternalProcesses().Where(p => string.Equals(ExternalSignalDir(p.CommandLine), dir.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)).ToList();

    const string DesktopExitHint = "此账号已在 Signal 桌面端运行。请右键点击系统托盘中的 Signal 图标，选择退出，再点击侧栏账号。";

    void StopExternalSignal(string dir, SignalProcessMatch.Running expected = null)
    {
        var owners = ExternalOwners(dir);
        if (owners.Count == 0) return;
        string hint = expected != null ? DesktopExitHint : "请先从托盘退出这个 Signal 账号，再点导入。资料仍保留在原文件夹。";
        if (owners.Count != 1 || (expected != null && owners[0] != expected)) throw new PanelStoreException(hint);
        Process proc;
        try { proc = Process.GetProcessById((int)owners[0].Pid); } catch { return; }
        using (proc)
        {
            // PID 被重用、换了程序，或只剩托盘没窗口：都不能关
            string path = "";
            try { path = proc.MainModule?.FileName ?? ""; } catch { path = W.ProcessImage((uint)proc.Id); }
            if (owners[0].Exe == "" || !string.Equals(path, owners[0].Exe, StringComparison.OrdinalIgnoreCase) || !string.Equals(proc.ProcessName, "Signal", StringComparison.OrdinalIgnoreCase))
                throw new PanelStoreException(hint);
            try
            {
                if (!proc.CloseMainWindow() || !proc.WaitForExit(expected == null ? 12000 : 2500))
                    throw new PanelStoreException(hint);
            }
            catch (InvalidOperationException) when (proc.HasExited) { }
            catch (System.ComponentModel.Win32Exception) { throw new PanelStoreException(hint); }
        }
    }

    public string ImportExternalAccount(JsonObject body)
    {
        string dir = S(body?["dataDir"]);
        string full;
        try { full = Path.GetFullPath(dir.Trim()).TrimEnd('\\'); } catch { full = null; }
        var match = full == null ? null : FindExternalProfiles().OfType<JsonObject>().FirstOrDefault(p => string.Equals(S(p["dataDir"]), full, StringComparison.OrdinalIgnoreCase));
        if (match == null) throw new PanelStoreException("没有找到这个 Signal 资料文件夹，或它已经在账号列表里了。请刷新后重试。");
        string matchDir = S(match["dataDir"]);
        if(PsBool(match["running"])){
            var owners=ExternalOwners(matchDir);
            if(owners.Count==1&&SignalProcessMatch.IsAccountProcess("Signal.exe",owners[0].CommandLine,matchDir)&&
                string.Equals(owners[0].Exe,SignalLocator.Find(Places),StringComparison.OrdinalIgnoreCase)&&
                SignalProcessMatch.HasDebugPort(owners[0].CommandLine)&&SignalDebugPort.Read(matchDir,(int)owners[0].Pid)>0)
                return NewAccount(existingDir:matchDir);
        }
        if (PsBool(match["running"]))
        {
            if (body["close"] is not JsonValue cv || !cv.TryGetValue(out bool close) || !close) throw new PanelStoreException("这个 Signal 正开着，需要先关掉一次再由指挥舱打开。");
            StopExternalSignal(matchDir);
        }
        if (ExternalOwners(matchDir).Count > 0) throw new PanelStoreException("该 Signal 仍在运行，请先从托盘退出后重试。");
        return NewAccount(existingDir: matchDir);
    }

    // ---------------- 桌面模式 ----------------

    sealed record DesktopSnapshot(JsonObject View, DateTime At, int AccountsVersion);
    DesktopSnapshot desktopView;

    // 进程扫描开销较大。只短暂复用已找到 Signal 的快照，未找到时允许下次查询立即重试。
    public JsonObject DesktopView()
    {
        var cached = Volatile.Read(ref desktopView);   // 读请求会并行进来：先拿到本地，免得判断到一半被别的请求清掉
        // 生成快照期间若另一路请求修改了账号，旧快照即使较晚写回也不会被复用。
        int version = Store.AccountsVersion;
        if (cached != null && cached.AccountsVersion == version && cached.View["signal"] != null && (DateTime.UtcNow - cached.At).TotalSeconds < 3) return cached.View;
        var occupied = ExternalProcesses().Select(p => ExternalSignalDir(p.CommandLine))
            .Where(dir => !string.IsNullOrEmpty(dir)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var rows = new JsonArray();
        foreach (var a in Store.GetAccounts().OfType<JsonObject>())
        {
            string dataDir = S(a["dataDir"]);
            rows.Add(new JsonObject
            {
                ["name"] = a["name"]?.DeepClone(), ["dataDir"] = a["dataDir"]?.DeepClone(), ["note"] = S(a["note"]),
                ["cdpPort"] = PsInt(a["cdpPort"]), ["webPort"] = PsInt(a["webPort"]),
                ["running"] = occupied.Contains(dataDir.TrimEnd('\\')),
            });
        }
        var fresh = new JsonObject { ["signal"] = SignalLocator.Find(Places), ["accounts"] = rows };
        Volatile.Write(ref desktopView, new DesktopSnapshot(fresh, DateTime.UtcNow, version));
        return fresh;
    }

    public JsonObject StartDesktopAccount(JsonObject request)
    {
        Volatile.Write(ref desktopView, null);
        var found = Store.GetAccounts().OfType<JsonObject>().Where(a =>
            S(a["name"]) == S(request?["name"]) &&
            string.Equals(S(a["dataDir"]), S(request?["dataDir"]), StringComparison.OrdinalIgnoreCase) &&
            PsInt(a["cdpPort"]) == PsInt(request?["cdpPort"])).ToList();
        if (found.Count != 1 || !Regex.IsMatch(S(request?["name"]), "^Account[0-9]+$")) throw new PanelStoreException("账号已变化，请重新选择。");
        var account = found[0];
        string signal = SignalLocator.Find(Places) ?? throw new PanelStoreException("请先安装官方 Signal Desktop。");
        // 网页端可能正在启动这个账号：绝不再开第二个
        if (string.Equals(Queue.Starting, S(account["name"]), StringComparison.OrdinalIgnoreCase)) return new JsonObject { ["pending"] = true };
        string dir = S(account["dataDir"]);
        var live = ExternalOwners(dir);
        if (live.Count > 1)
            throw new PanelStoreException("多个 Signal 实例正在使用此账号，请从托盘退出这些实例后重试。");
        if (live.Count == 1)
        {
            var owner = live[0];
            if (!string.Equals(owner.Exe, signal, StringComparison.OrdinalIgnoreCase))
                throw new PanelStoreException("此账号正在由其他路径的 Signal 使用，请先退出该客户端再重试。");
            // An implicit default profile is occupied, but is not a managed desktop instance.
            if (!SignalProcessMatch.IsAccountProcess("Signal.exe", owner.CommandLine, dir))
                throw new PanelStoreException(DesktopExitHint);
            if (SignalProcessMatch.HasDebugPort(owner.CommandLine))
                return new JsonObject { ["pending"] = false };
            if (!PsBool(request["restartOwned"])) throw new PanelStoreException(DesktopExitHint);
            StopExternalSignal(dir, owner);
            if (ExternalOwners(dir).Count != 0) throw new PanelStoreException(DesktopExitHint);
        }
        int pid = AccountRunner.StartOfficialClient(account, signal);
        Store.UpdateRuntime(S(account["name"]), new JsonObject { ["name"] = account["name"]?.DeepClone(), ["signalPid"] = pid, ["bridgePid"] = 0 });
        return new JsonObject { ["pending"] = false };
    }

    static JsonObject SignalAndAccounts(JsonObject view, string added) =>
        new() { ["signal"] = view["signal"]?.DeepClone(), ["accounts"] = view["accounts"]?.DeepClone(), ["addedAccountName"] = added };

    void RegisterAccountRoutes(PanelServer server)
    {
        server.Map("POST", "/api/accounts", (req, res) =>
        {
            var profile = NewProfile(null, false, "");
            string name = profile.Name;
            Queue.LastError = "";
            Queue.AccountErrors[name] = "";
            Queue.Enqueue(name, profile);
            Queue.Pump();
            var view = View();
            view["addedAccountName"] = name;
            return Done(view);
        });

        server.MapPattern("DELETE", @"^/api/accounts/([^/]+)$", (req, res, m) =>
        {
            string name = Uri.UnescapeDataString(m.Groups[1].Value);
            var body = PanelSecurity.ReadBody(req) as JsonObject;
            bool detach = false;
            if (body?["detachOnly"] is JsonNode node && (node is not JsonValue flag || !flag.TryGetValue<bool>(out detach)))
                return Done(new JsonObject { ["error"] = "detachOnly 必须是布尔值" }, 400);
            RemoveAccount(name, S(body?["confirmName"]), detach);
            return Done(View());
        });

        server.Map("POST", "/api/desktop-shortcut", (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req) as JsonObject;
            var found = Store.GetAccounts().OfType<JsonObject>().Where(a => S(a["name"]) == S(body?["name"])).ToList();
            if (found.Count != 1) return Done(new JsonObject { ["error"] = "找不到唯一对应的账号，请刷新面板后重试" }, 400);
            string file = SaveDesktopShortcut(found[0], Places.Desktop);
            return Done(new JsonObject { ["fileName"] = file, ["usesPanelProxy"] = PsBool(found[0]["proxy"]) });
        });

        server.Map("GET", "/api/desktop-state", (req, res) => Done(DesktopView().DeepClone()));

        server.Map("GET", "/api/desktop-external", (req, res) =>
        {
            try { return Done(new JsonObject { ["profiles"] = FindExternalProfiles() }); }
            catch (Exception e) { return Done(new JsonObject { ["profiles"] = new JsonArray(), ["error"] = PublicError(e) }); }
        });

        server.Map("POST", "/api/desktop-import", (req, res) =>
        {
            try
            {
                string name = ImportExternalAccount(PanelSecurity.ReadBody(req) as JsonObject);
                return Done(SignalAndAccounts(DesktopView(), name));
            }
            catch (Exception e) { return Done(new JsonObject { ["error"] = PublicError(e) }, 400); }
        });

        server.Map("POST", "/api/desktop-account", (req, res) =>
        {
            string name = NewAccount(desktopOnly: true);
            return Done(SignalAndAccounts(DesktopView(), name));
        });

        server.Map("POST", "/api/desktop-start", (req, res) =>
        {
            JsonObject reply;
            try { reply = StartDesktopAccount(PanelSecurity.ReadBody(req) as JsonObject); }
            catch (Exception e) { reply = new JsonObject { ["error"] = PublicError(e) }; }
            return Done(reply);
        });
    }
}
