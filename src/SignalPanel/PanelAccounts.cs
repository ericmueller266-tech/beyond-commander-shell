using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 同名账号在迁移或恢复旧表后可能已指向另一份资料。备注等显示设置不影响身份。
internal readonly record struct AccountProfile(string Name, string Directory, int DataId, int WebPort)
{
    public static AccountProfile From(JsonObject row) => new(PanelStore.Str(row["name"]),
        PanelStore.Str(row["dataDir"]), PanelStore.PsInt(row["cdpPort"]), PanelStore.PsInt(row["webPort"]));
}

// Signal 账号的启停和排队、网页桥更新、GIF 密钥与账号自启设置。
// 照 build-523 SignalPanel.ps1 的 Start-One、Stop-One、Stop-BridgeProcess、Wait-ExistingSignal、Start-OfficialClient、
// Install-BridgeZip、Resolve-Bridge、Get-Settings、Save-AutoStartAccounts、Get-GiphyKey、Save-GiphyKey、
// Update-StartPending、Cancel-QueuedStart、Pump-StartQueue 搬。
//
// 和 PowerShell 版不同的地方（有意的）：
// - 启动账号不再每次另开一个 powershell.exe 当“工人”，而是面板里的后台任务；取消时等它收拾完再停进程
// - 网页桥进程的启动时间按微秒取整后记进 runtime.json（PowerShell 版从 WMI 读，本来就只有微秒），两个版本互相认得
internal sealed class AccountRunner
{
    readonly PanelStore store;
    readonly PanelPlaces places;
    public readonly NodeLocator Nodes;
    public readonly BridgeStatusReader Status = new();
    public Func<string> FindSignal;                 // 测试时换掉
    internal Func<string, List<SignalProcessMatch.Running>> ListProcesses = SignalProcessMatch.List;
    public int SignalReadySeconds = 50, BridgeReadySeconds = 40, ExistingSignalSeconds = 50;
    public string BridgeError = "";

    public AccountRunner(PanelStore store, PanelPlaces places)
    {
        this.store = store;
        this.places = places;
        Nodes = new NodeLocator(places);
        FindSignal = () => SignalLocator.Find(places);
    }

    static string S(JsonNode n) => PanelStore.Str(n);
    static int I(JsonNode n) => PanelStore.PsInt(n);
    static bool Truthy(JsonNode n) => n is JsonValue v && ((v.TryGetValue(out bool b) && b) || (v.TryGetValue(out double d) && d != 0) || (v.TryGetValue(out string s) && s != ""));

    public JsonObject FindAccount(string name) =>
        store.GetAccounts().OfType<JsonObject>().FirstOrDefault(a => string.Equals(S(a["name"]), name, StringComparison.OrdinalIgnoreCase));

    // ---------------- 设置 ----------------

    public JsonObject GetSettings()
    {
        try { return File.Exists(store.SettingsPath) ? JsonNode.Parse(File.ReadAllText(store.SettingsPath, Encoding.UTF8)) as JsonObject : null; }
        catch { return null; }
    }

    static readonly JsonSerializerOptions Indented = new() { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver() };

    public void SaveAutoStartAccounts(bool enabled)
    {
        // 设置文件读不懂时宁可报错，也不覆盖掉别的设置
        var obj = new JsonObject();
        if (File.Exists(store.SettingsPath))
        {
            JsonNode parsed;
            try { parsed = JsonNode.Parse(File.ReadAllText(store.SettingsPath, Encoding.UTF8)); } catch { parsed = null; }
            obj = parsed as JsonObject ?? throw new PanelStoreException("面板设置文件无效，未覆盖原设置");
        }
        obj["autoStartAccounts"] = enabled;
        PanelStore.WriteAtomicText(store.SettingsPath, obj.ToJsonString(Indented));
    }

    static readonly Regex GiphyLine = new(@"^\s*(?:export\s+)?GIPHY_API_KEY\s*=\s*[""']?([^""']*)[""']?\s*$", RegexOptions.IgnoreCase);
    static readonly Regex GiphyAny = new(@"^\s*(?:export\s+)?GIPHY_API_KEY\s*=", RegexOptions.IgnoreCase);

    public string GetGiphyKey()
    {
        // 聊天页的 GIF 选择器把密钥存进网页桥的 .env，以那份为准
        string envFile = Path.Combine(store.Work, ".env");
        if (File.Exists(envFile))
            foreach (string line in File.ReadAllLines(envFile, Encoding.UTF8))
            {
                var m = GiphyLine.Match(line);
                if (m.Success) return m.Groups[1].Value.Trim();
            }
        var s = GetSettings();
        return s?["giphyKey"] == null ? "" : S(s["giphyKey"]).Trim();
    }

    public void SaveGiphyKey(string key)
    {
        key = (key ?? "").Trim();
        if (key.Contains('\r') || key.Contains('\n')) throw new PanelStoreException("GIF 密钥不能包含换行");
        var obj = GetSettings();
        if (obj == null && File.Exists(store.SettingsPath)) throw new PanelStoreException("面板设置文件无效，未覆盖原设置");
        obj ??= new JsonObject();
        obj["giphyKey"] = key;
        PanelStore.WriteAtomicText(store.SettingsPath, obj.ToJsonString(Indented));
        string envFile = Path.Combine(store.Work, ".env");
        if (Directory.Exists(store.Work))
        {
            var lines = File.Exists(envFile) ? File.ReadAllLines(envFile, Encoding.UTF8).Where(l => !GiphyAny.IsMatch(l)).ToList() : new List<string>();
            lines.Add("GIPHY_API_KEY=" + key);
            PanelStore.WriteAtomicText(envFile, string.Join("\n", lines) + "\n");
        }
    }

    // ---------------- 进程 ----------------

    // 进程启动时间（UTC 刻度，按微秒取整：和 WMI 的 CreationDate 精度一样）
    public static long StartTicks(int pid)
    {
        try
        {
            using var p = Process.GetProcessById(pid);
            long t = p.StartTime.ToUniversalTime().Ticks;
            return t - t % 10;
        }
        catch { return 0; }
    }

    static void StopPidQuiet(int pid, Func<string, string, bool> owns)
    {
        if (pid <= 0) return;
        try
        {
            using var p = Process.GetProcessById(pid);
            // 先持有进程句柄，再查当前命令行。枚举快照和旧运行表都不能单独证明归属。
            _ = p.SafeHandle;
            if (p.HasExited || !owns(ExeName(pid), W.CommandLineOf((uint)pid) ?? "") || p.HasExited) return;
            p.Kill();
            p.WaitForExit(2000);
        }
        catch { }
    }

    static string ExeName(int pid)
    {
        try { return Path.GetFileName(W.ProcessImage((uint)pid)); } catch { return ""; }
    }

    // 网页桥进程：旧版是 node.exe src\server.js；C# 版是指挥舱程序自己加 --signal-bridge 参数（每个账号一个进程，互不影响）。
    // 指挥舱程序在客户电脑上叫“出海指挥舱.exe”，开发时叫 BeyondShell.exe：按当前程序自己的文件名认。
    public static readonly string SelfImage = Path.GetFileName(Environment.ProcessPath ?? "BeyondShell.exe");
    public static readonly string[] BridgeImages = { "node.exe", SelfImage };

    public static bool IsBridgeCommand(string image, string cmd)
    {
        cmd ??= "";
        if (string.Equals(image, "node.exe", StringComparison.OrdinalIgnoreCase)) return Regex.IsMatch(cmd, @"server\.js", RegexOptions.IgnoreCase);
        if (string.Equals(image, SelfImage, StringComparison.OrdinalIgnoreCase)) return Regex.IsMatch(cmd, @"(?:^|\s)--signal-bridge(?=\s|$)");
        return false;
    }

    // 带账号标记、且属于本面板目录的网页桥。按 Windows 规则（CommandLineToArgvW）拆参数后逐个比较，不做子串匹配：
    // - 账号标记必须是恰好一个完整参数 --signal-panel-account=<name>
    // - node 版：第一个参数（脚本）规范化后必须就是本面板的 server.js（面板和旧 PS 面板都这样启动）
    // - C# 版（--signal-bridge）：必须恰好一个 --work 目录（--work=<dir> 或 --work <dir>），规范化后等于本面板网页桥目录
    // 缺失、重复或解析不了都当作“不是本面板的”，宁可不停
    public static bool IsOwnTaggedBridge(string image, string cmd, string name, string server, string work)
    {
        string[] argv = W.SplitCommandLine(cmd);
        if (argv.Length < 2 || string.IsNullOrEmpty(name) || !IsBridgeCommand(image, cmd)) return false;
        if (argv.Skip(1).Count(a => a.StartsWith("--signal-panel-account=", StringComparison.OrdinalIgnoreCase)) != 1) return false;
        if (!argv.Skip(1).Any(a => string.Equals(a, "--signal-panel-account=" + name, StringComparison.OrdinalIgnoreCase))) return false;
        if (string.Equals(image, "node.exe", StringComparison.OrdinalIgnoreCase)) return SamePath(argv[1], server);
        if (!argv.Skip(1).Contains("--signal-bridge")) return false;
        var dirs = new List<string>();
        for (int i = 1; i < argv.Length; i++)
        {
            if (argv[i].StartsWith("--work=", StringComparison.Ordinal)) dirs.Add(argv[i].Substring(7));
            else if (argv[i] == "--work") dirs.Add(i + 1 < argv.Length ? argv[++i] : "");
        }
        return dirs.Count == 1 && SamePath(dirs[0], work);
    }

    static bool SamePath(string a, string b)
    {
        if (string.IsNullOrWhiteSpace(a) || string.IsNullOrWhiteSpace(b) || !Path.IsPathFullyQualified(a)) return false;
        try { return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); }
        catch { return false; }
    }

    // 只停这个面板启动的那个网页桥：进程名、命令行、启动时间都对上才停（PID 可能已经被别的程序重用）
    public void StopBridgeProcess(JsonObject row)
    {
        int pid = I(row["bridgePid"]);
        if (pid <= 0) return;
        string name = S(row["name"]), server = Path.Combine(store.Work, @"src\server.js");
        StopPidQuiet(pid, (image, cmd) =>
        {
            if (!IsOwnTaggedBridge(image, cmd, name, server, store.Work)) return false;
            if (row.ContainsKey("bridgeStartedUtc"))
            {
                if (!long.TryParse(S(row["bridgeStartedUtc"]), out long stored)) return false;
                long now = StartTicks(pid);
                return now != 0 && now == stored - stored % 10;
            }
            // 没有启动时间的旧记录还要核对监听端口。
            var account = FindAccount(name);
            return account != null && PanelNet.ListenerPids(I(account["webPort"])).Contains(pid);
        });
    }

    public void StopBridgeNodes()
    {
        foreach (var row in store.GetRuntime().OfType<JsonObject>()) StopBridgeProcess(row);
    }

    public bool SignalRunningOn(string dataDir) =>
        !string.IsNullOrEmpty(dataDir) && SignalProcessMatch.List("Signal.exe").Any(r => SignalProcessMatch.IsAccountProcess("Signal.exe", r.CommandLine, dataDir));

    // 停一个账号：网页桥 + 这个账号目录上的所有 Signal 进程，再清掉运行记录
    public void StopOne(string name, bool cancelQueued = true, bool stopSignal = true, JsonObject knownAccount = null)
    {
        if (cancelQueued && Queue != null && !Queue.Cancel(name))
            throw new PanelStoreException(name + " 的上一次启动还在收尾，请几秒后再试。");
        var account = knownAccount ?? FindAccount(name);
        foreach (var row in store.GetRuntime().OfType<JsonObject>().Where(r => string.Equals(S(r["name"]), name, StringComparison.OrdinalIgnoreCase)).ToList())
            StopBridgeProcess(row);
        // 启动到一半被取消时，网页桥可能已经起来但还没记下 PID：按命令行里的账号标记找
        string server = Path.Combine(store.Work, @"src\server.js");
        // 只认本面板目录下的网页桥：别处（另一套面板、测试、旧安装目录）同名账号的网页桥绝不能停
        foreach (string image in BridgeImages)
            foreach (var r in ListProcesses(image))
                if (IsOwnTaggedBridge(image, r.CommandLine, name, server, store.Work))
                    StopPidQuiet((int)r.Pid, (exe, cmd) => IsOwnTaggedBridge(exe, cmd, name, server, store.Work));
        string dataDir = account == null ? "" : S(account["dataDir"]);
        if (stopSignal && dataDir != "")
            foreach (var r in ListProcesses("Signal.exe"))
                if (SignalProcessMatch.IsAccountProcess("Signal.exe", r.CommandLine, dataDir))
                    StopPidQuiet((int)r.Pid, (exe, cmd) => SignalProcessMatch.IsAccountProcess(exe, cmd, dataDir));
        store.UpdateRuntime(name, null);
    }

    static async Task<bool> UrlAnswers(string url, CancellationToken ct)
    {
        try
        {
            using var http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(1) };
            using var r = await http.GetAsync(url, ct);
            int code = (int)r.StatusCode;
            return code >= 200 && code < 500;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch { return false; }
    }

    // 账号的 Signal 已经开着（比如面板重启了）：等它的调试端口准备好
    async Task<int> WaitExistingSignal(JsonObject account, string signal, CancellationToken ct)
    {
        string dataDir = S(account["dataDir"]);
        var timer = Stopwatch.StartNew();
        do
        {
            var matched = SignalProcessMatch.MainProcessesFor(dataDir);
            var valid = matched.Where(r => string.Equals(r.Exe, signal, StringComparison.OrdinalIgnoreCase) && SignalProcessMatch.HasDebugPort(r.CommandLine)).ToList();
            if (valid.Count > 1) throw new PanelStoreException("此账号目录同时有两个 Signal 在运行，已停止连接。请从托盘退出多余的实例后重试。");
            if (valid.Count == 1)
            {
                int port = SignalDebugPort.Read(dataDir, (int)valid[0].Pid);
                if (port > 0 && await UrlAnswers("http://127.0.0.1:" + port + "/json/version", ct)) return (int)valid[0].Pid;
            }
            if (timer.Elapsed.TotalSeconds >= 3 && valid.Count == 0)
            {
                if (matched.Count == 0) throw new PanelStoreException("此账号的 Signal 主进程已退出或只剩辅助进程，请稍后重试。");
                throw new PanelStoreException("此账号的 Signal 是从别处打开的（没有开调试端口，网页端连不上）。请从托盘退出这个 Signal，再用原账号重试。");
            }
            await Task.Delay(650, ct);
        } while (timer.Elapsed.TotalSeconds < ExistingSignalSeconds);
        throw new PanelStoreException("此账号的 Signal 已运行，但 " + ExistingSignalSeconds + " 秒内没有准备好调试端口。请从托盘退出对应实例后重试，无需添加新账号。");
    }

    // 启动官方 Signal：调试端口让它自己挑（=0），只听 127.0.0.1；按账号设置代理
    public static int StartOfficialClient(JsonObject account, string signal)
    {
        string dataDir = S(account["dataDir"]);
        Directory.CreateDirectory(dataDir);
        SignalDebugPort.Clear(dataDir);
        string args = "--remote-debugging-address=127.0.0.1 --user-data-dir=" + PanelStore.QuoteWindowsArgument(dataDir) + " --remote-debugging-port=0";
        // 平时在托盘里跑：不开 GPU 进程；打开窗口时 Signal 用软件渲染
        args += Truthy(account["showWindow"]) ? " --use-tray-icon" : " --start-in-tray --disable-gpu";
        // 托盘里的 Signal 也要实时收消息：关掉 Chromium 对后台页面的计时器节流
        args += " --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=IntensiveWakeUpThrottling";
        var info = new ProcessStartInfo(signal, args) { UseShellExecute = false };
        foreach (string key in new[] { "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY" })
            foreach (string k in info.Environment.Keys.Where(k => string.Equals(k, key, StringComparison.OrdinalIgnoreCase)).ToList())
                info.Environment.Remove(k);
        string proxy = PanelStore.ToProxyUrl(S(account["proxy"]));
        if (!string.IsNullOrEmpty(proxy))
        {
            foreach (string key in new[] { "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY" }) info.Environment[key] = proxy;
            info.Environment["NO_PROXY"] = "localhost,127.0.0.1";
        }
        using var p = Process.Start(info) ?? throw new PanelStoreException("Signal 未启动");
        return p.Id;
    }

    // 测试钩子：(账号, 阶段)。正式运行为 null
    public Action<string, string> StartProbe;
    // C# 原生网页桥可执行文件（默认就是指挥舱自身 exe）；测试可替换或置空
    public string NativeBridgeExe = Environment.ProcessPath;

    internal bool UseNativeBridge(string workDir) =>
        !string.Equals(places.Env("BEYOND_SIGNAL_BRIDGE"), "node", StringComparison.OrdinalIgnoreCase) &&
        !string.IsNullOrEmpty(NativeBridgeExe) &&
        File.Exists(NativeBridgeExe) &&
        File.Exists(Path.Combine(workDir, "src", "page-api.rendered.json"));

    // The bundled bridge validates web + 10000 even when LAN access is off.
    internal const int MaxWebPort = 65535 - 10000;
    public async Task StartOne(JsonObject account, CancellationToken ct = default)
    {
        string name = S(account["name"]), dataDir = S(account["dataDir"]);
        int webPort = I(account["webPort"]);
        if (webPort < 1 || webPort > MaxWebPort) throw new PanelStoreException("无效端口: " + webPort);
        // 桥用这个编号选择资料目录。不能把损坏的值取整或交给桥回退到默认账号。
        if (!int.TryParse(S(account["cdpPort"]), out int cdpPort) || cdpPort is < 1 or > 65535)
            throw new PanelStoreException("账号资料编号无效，请核对后重试。", userFacing: true);
        string signal = FindSignal();
        if (signal == null) throw new PanelStoreException("这台电脑还没装官方 Signal 桌面版。请先到 signal.org 下载安装，再回来启动账号。");
        if (!BridgePackage.IsReady(places)) throw new PanelStoreException("Signal 网页端还没装好，请重新打开 Signal 账号面板。");
        bool nativeBridge = UseNativeBridge(store.Work);
        string node = null;
        if (!nativeBridge)
        {
            node = Nodes.Find();
            if (node == null) throw new PanelStoreException("缺少运行 Signal 网页服务需要的组件（Node.js）。请重新运行出海指挥舱安装包修复。");
            var vm = Regex.Match(Nodes.Version, @"^v(\d+)", RegexOptions.IgnoreCase);
            if (!vm.Success || int.Parse(vm.Groups[1].Value) < 22)
                throw new PanelStoreException("运行 Signal 网页服务需要的组件（Node.js）版本太旧（现在是 " + Nodes.Version + "，需要 22 或更高）。请重新运行出海指挥舱安装包修复。");
        }
        string current = Status.Read(cdpPort, webPort);
        if (current == "ready" || current == "linking") return;

        bool nativeRunning = SignalRunningOn(dataDir);
        StartProbe?.Invoke(name, "detected");   // 测试用：模拟同步检测卡住、不理会取消
        int signalPid = 0;
        bool startedSignal = false;
        Process proc = null;
        try
        {
            // 每个有副作用的步骤前都核对取消标记：被取消的旧任务不能再起进程、改运行记录
            ct.ThrowIfCancellationRequested();
            if (nativeRunning)
            {
                signalPid = await WaitExistingSignal(account, signal, ct);
                ct.ThrowIfCancellationRequested();
                if (PanelNet.ListenerPids(webPort).Count > 0 && Status.Read(cdpPort, webPort) is "ready" or "linking")
                    return;
                ct.ThrowIfCancellationRequested();
                foreach (var row in store.GetRuntime().OfType<JsonObject>().Where(r => string.Equals(S(r["name"]), name, StringComparison.OrdinalIgnoreCase)).ToList())
                    StopBridgeProcess(row);
                if (PanelNet.ListenerPids(webPort).Count > 0) throw new PanelStoreException("网页端口 " + webPort + " 已被占用，请先关闭该账号再启动。");
            }
            else
            {
                StopOne(name, cancelQueued: false);
                if (PanelNet.ListenerPids(webPort).Count > 0) throw new PanelStoreException("端口 " + webPort + " 已被占用。请关闭占用它的程序后重试。");
                ct.ThrowIfCancellationRequested();
                signalPid = StartOfficialClient(account, signal);
                startedSignal = true;
                var deadline = DateTime.UtcNow.AddSeconds(SignalReadySeconds);
                bool up = false;
                while (DateTime.UtcNow < deadline)
                {
                    int debugPort = SignalDebugPort.Read(dataDir, signalPid);
                    if (debugPort > 0 && await UrlAnswers("http://127.0.0.1:" + debugPort + "/json/version", ct)) { up = true; break; }
                    await Task.Delay(1000, ct);
                }
                if (!up)
                {
                    if (BridgePackage.ReadSignalError(dataDir) != "") throw new PanelStoreException(name + " 的数据库解不开。不要删除 SignalData 或 Signal 里的数据，请保留目录和日志后检查。");
                    throw new PanelStoreException(name + " 的调试端口未就绪。请关闭该账号后重试，聊天数据目录会保留。");
                }
            }

            startedSignal = false;   // 从这里起出错也不关 Signal：它已经正常开着，下次直接连
            var psi = nativeBridge
                ? new ProcessStartInfo(NativeBridgeExe, "--signal-bridge --work " + PanelStore.QuoteWindowsArgument(store.Work) + " --signal-panel-account=" + PanelStore.QuoteWindowsArgument(name))
                : new ProcessStartInfo(node, PanelStore.QuoteWindowsArgument(Path.Combine(store.Work, @"src\server.js")) + " --signal-panel-account=" + PanelStore.QuoteWindowsArgument(name));
            psi.WorkingDirectory = store.Work;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.Environment["SIGNAL_BUNDLED_TRANSCRIPTION"] = Path.Combine(places.Here, @"bundled\transcription");
            psi.Environment["SIGNAL_CDP_PORT"] = cdpPort.ToString();
            psi.Environment["SIGNAL_DEVTOOLS_FILE"] = Path.Combine(dataDir, "DevToolsActivePort");
            psi.Environment["SIGNAL_ACCOUNT_DATA_DIR"] = dataDir;
            psi.Environment["PORT"] = webPort.ToString();
            string giphy = GetGiphyKey();
            if (giphy != "") psi.Environment["GIPHY_API_KEY"] = giphy;
            StartProbe?.Invoke(name, "before-bridge");
            ct.ThrowIfCancellationRequested();
            bool services = !nativeBridge && places.UseSystem && File.Exists(Path.Combine(store.Work, "src", "panel-services.mjs"));
            psi.Environment.Remove("BEYOND_PANEL_SERVICES");
            if (services) SignalBridge.PanelServices.Configure(psi);
            proc = Process.Start(psi);
            if (nativeBridge) BackgroundJob.Manage(proc);
            Task pump = null;
            if (services)
            {
                var output = proc.StandardOutput;
                var input = proc.StandardInput;
                long signalStarted = StartTicks(signalPid);
                var panel = new SignalBridge.PanelServices(() => BtSignalPark.RestoreLogin(signalPid, signalStarted, dataDir, signal));
                pump = Task.Run(() => panel.Pump(output, input));
            }
            long started = StartTicks(proc.Id);
            if (started == 0) throw new PanelStoreException(name + " 的网页端一启动就退出了（可能是端口被别的程序占用）。请点关闭按钮后再启动一次；还不行请把 panel.log 发给客服。");
            ct.ThrowIfCancellationRequested();
            store.UpdateRuntime(name, new JsonObject { ["name"] = name, ["signalPid"] = signalPid, ["bridgePid"] = proc.Id, ["bridgeStartedUtc"] = started.ToString() });
            var webDeadline = DateTime.UtcNow.AddSeconds(BridgeReadySeconds);
            bool webUp = false;
            while (DateTime.UtcNow < webDeadline)
            {
                if (proc.HasExited) throw new PanelStoreException(name + " 的网页端启动时退出了（可能是端口被别的程序占用）。请点关闭按钮后再启动一次；还不行请把 panel.log 发给客服。");
                string s = Status.Read(cdpPort, webPort);
                if (s == "ready" || s == "linking") { webUp = true; break; }
                await Task.Delay(400, ct);
            }
            if (!webUp) throw new PanelStoreException(name + " 的网页端启动太久没有反应，请点关闭按钮后再启动一次。");
            if (pump != null)
            {
                var owned = proc;
                proc = null;
                _ = DisposeAfterPump();
                async Task DisposeAfterPump()
                {
                    try { await pump.ConfigureAwait(false); }
                    catch (Exception e) { store.Log("panel services: " + e.Message); }
                    finally { owned.Dispose(); }
                }
            }
        }
        catch
        {
            if (proc != null) { try { if (!proc.HasExited) { proc.Kill(); proc.WaitForExit(2000); } } catch { } }
            try
            {
                if (signalPid > 0 && !startedSignal) store.UpdateRuntime(name, new JsonObject { ["name"] = name, ["signalPid"] = signalPid, ["bridgePid"] = 0 });
                else if (startedSignal) store.UpdateRuntime(name, null);
            }
            catch { }
            if (startedSignal && signalPid > 0)
                StopPidQuiet(signalPid, (exe, cmd) => SignalProcessMatch.IsAccountProcess(exe, cmd, dataDir));
            throw;
        }
        finally { proc?.Dispose(); }
    }

    // ---------------- 网页桥压缩包 ----------------

    (int code, string output) RunNode(string node, string args, string workDir = null)
    {
        var psi = new ProcessStartInfo(node, args)
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = workDir ?? store.Root,
        };
        using var p = Process.Start(psi) ?? throw new PanelStoreException("Node 未启动");
        var o = p.StandardOutput.ReadToEndAsync();
        var e = p.StandardError.ReadToEndAsync();
        if (!p.WaitForExit(180000))
        {
            try { p.Kill(true); } catch { }
            _ = Task.WhenAll(o, e).ContinueWith(t => { _ = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
            return (-1, "超时");
        }
        p.WaitForExit();
        return (p.ExitCode, (o.Result + e.Result).Trim());
    }

    static string Sha256Upper(string path)
    {
        using var s = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(s));
    }

    static string FindServerJs(string dir)
    {
        string direct = Path.Combine(dir, "server.js");
        if (File.Exists(direct) && string.Equals(Path.GetFileName(dir), "src", StringComparison.OrdinalIgnoreCase)) return direct;
        foreach (string sub in Directory.GetDirectories(dir).OrderBy(d => d, StringComparer.OrdinalIgnoreCase))
        {
            string hit = FindServerJs(sub);
            if (hit != null) return hit;
        }
        return null;
    }

    static void CopyInto(string source, string dest)
    {
        if (File.Exists(source)) { File.Copy(source, dest, true); return; }
        Directory.CreateDirectory(dest);
        foreach (string f in Directory.GetFiles(source)) File.Copy(f, Path.Combine(dest, Path.GetFileName(f)), true);
        foreach (string d in Directory.GetDirectories(source)) CopyInto(d, Path.Combine(dest, Path.GetFileName(d)));
    }

    internal static void ValidateBundleManifest(string srcRoot)
    {
        string manifestPath = Path.Combine(srcRoot, "bundle-manifest.json");
        JsonObject doc;
        try { doc = JsonNode.Parse(File.ReadAllText(manifestPath, Encoding.UTF8)) as JsonObject; }
        catch (Exception) { throw new PanelStoreException("Signal 网页端清单损坏，请重新运行指挥舱安装包修复。"); }
        if (doc?["version"] is not JsonValue version || !version.TryGetValue<int>(out int v) || v != 1 ||
            doc["files"] is not JsonObject files || !files.ContainsKey("src/page-api.rendered.json"))
            throw new PanelStoreException("Signal 网页端清单无效，请重新运行指挥舱安装包修复。");
        string fullRoot = Path.GetFullPath(srcRoot).TrimEnd('\\') + '\\';
        foreach (var kv in files)
        {
            string rel = kv.Key;
            string expected = kv.Value?.ToString() ?? "";
            if (string.IsNullOrWhiteSpace(rel) || Path.IsPathRooted(rel) || rel.Contains("..", StringComparison.Ordinal))
                throw new PanelStoreException("Signal 网页端清单路径越界：" + rel);
            string target = Path.GetFullPath(Path.Combine(srcRoot, rel.Replace('/', Path.DirectorySeparatorChar)));
            if (!target.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(target))
                throw new PanelStoreException("Signal 网页端的文件缺失（" + rel + "），请重新运行指挥舱安装包修复。");
            if (!string.Equals(Sha256Upper(target), expected, StringComparison.OrdinalIgnoreCase))
                throw new PanelStoreException("Signal 网页端的文件校验失败（" + rel + "），请重新运行指挥舱安装包修复。");
        }
    }

    // 把网页桥压缩包装到 signalwebapp-main：先在旁边解压、全部检查通过，再停旧的网页桥、换目录；
    // 用户在网页端存的备注、联系人、.env 等带到新目录；换完自检失败就换回旧的
    public void InstallBridgeZip(FileInfo zip)
    {
        string stamp = Path.Combine(store.Work, ".bridge-stamp");
        string zipHash = Sha256Upper(zip.FullName);
        if (BridgePackage.IsReady(places) && File.Exists(stamp) && string.Equals(File.ReadAllText(stamp).Trim(), zipHash, StringComparison.OrdinalIgnoreCase))
        {
            BridgeError = "";
            return;
        }
        string stage = Path.Combine(store.Root, "_bridge_stage_" + Guid.NewGuid().ToString("N"));
        string backup = Path.Combine(store.Root, "_bridge_backup_" + DateTime.Now.ToString("yyyyMMdd_HHmmss_fff"));
        bool oldMoved = false, newMoved = false;
        try
        {
            try { File.Delete(zip.FullName + ":Zone.Identifier"); } catch { }
            Directory.CreateDirectory(stage);
            using (var archive = ZipFile.OpenRead(zip.FullName))
            {
                long remaining = 2L * 1024 * 1024 * 1024;
                if (archive.Entries.Count > 50000) throw new PanelStoreException("网页端压缩包文件过多");
                foreach (var entry in archive.Entries)
                    if ((remaining -= entry.Length) < 0) throw new PanelStoreException("网页端压缩包解压后过大");
                archive.ExtractToDirectory(stage);
            }
            string server = FindServerJs(stage) ?? throw new PanelStoreException(@"压缩包里没有 src\server.js: " + zip.FullName);
            string srcRoot = Path.GetDirectoryName(Path.GetDirectoryName(server));
            foreach (string required in new[] { "package.json", @"public\index.html", @"public\app.js", @"src\bridge.js", @"src\cdp.js", @"scripts\validate-bundle.mjs", "bundle-manifest.json" })
                if (!File.Exists(Path.Combine(srcRoot, required))) throw new PanelStoreException("Signal 网页端的文件不全（缺少 " + required + "），请重新运行指挥舱安装包修复。");
            bool nativeZip = UseNativeBridge(srcRoot);
            string node = null;
            if (nativeZip)
            {
                ValidateBundleManifest(srcRoot);
                try { SignalBridge.BridgeHost.LoadRenderedScripts(srcRoot); }
                catch (Exception) { throw new PanelStoreException("Signal 网页端自检没通过，请重新运行指挥舱安装包修复。"); }
            }
            else
            {
                node = Nodes.Find() ?? throw new PanelStoreException("请先安装 Node.js 22 或更高版本，再更新 Signal 网页端。");
                var check = RunNode(node, PanelStore.QuoteWindowsArgument(Path.Combine(srcRoot, @"scripts\validate-bundle.mjs")));
                if (check.code != 0) throw new PanelStoreException("Signal 网页端的文件检查没通过（文件不完整），请重新运行指挥舱安装包修复。");
                check = RunNode(node, PanelStore.QuoteWindowsArgument(Path.Combine(srcRoot, @"src\server.js")) + " --self-test");
                if (check.code != 0) throw new PanelStoreException("Signal 网页端自检没通过，请重新运行指挥舱安装包修复。");
                foreach (string dir in new[] { "src", "public" })
                    foreach (string file in Directory.GetFiles(Path.Combine(srcRoot, dir), "*.js"))
                    {
                        check = RunNode(node, "--check " + PanelStore.QuoteWindowsArgument(file));
                        if (check.code != 0) throw new PanelStoreException("Signal 网页端的文件损坏（" + Path.GetFileName(file) + "），请重新运行指挥舱安装包修复。");
                    }
            }
            StopBridgeNodes();
            // 旧网页桥停下之后再抄用户数据，免得抄到一半还在写
            foreach (string name in new[] { "notes.json", "notes-v2", "contacts-v1", ".env", ".tldr-settings.json", "adult-gif-recent.json" })
            {
                string saved = Path.Combine(store.Work, name);
                if (File.Exists(saved) || Directory.Exists(saved)) CopyInto(saved, Path.Combine(srcRoot, name));
            }
            PanelStore.WriteAtomicText(Path.Combine(srcRoot, ".bridge-stamp"), zipHash);
            if (Directory.Exists(store.Work)) { Directory.Move(store.Work, backup); oldMoved = true; }
            Directory.Move(srcRoot, store.Work);
            newMoved = true;
            if (nativeZip)
            {
                try { SignalBridge.BridgeHost.LoadRenderedScripts(store.Work); }
                catch (Exception) { throw new PanelStoreException("安装后模块检查失败。"); }
            }
            else
            {
                var check = RunNode(node, PanelStore.QuoteWindowsArgument(Path.Combine(store.Work, @"src\server.js")) + " --self-test");
                if (check.code != 0) throw new PanelStoreException("安装后模块检查失败。");
            }
            BridgeError = "";
            store.Log("bridge updated from " + zip.FullName + "; previous code: " + backup);
        }
        catch
        {
            if (newMoved && Directory.Exists(store.Work))
                Directory.Move(store.Work, Path.Combine(store.Root, "_bridge_failed_" + Guid.NewGuid().ToString("N")));
            if (oldMoved && !Directory.Exists(store.Work)) Directory.Move(backup, store.Work);
            throw;
        }
        finally { try { if (Directory.Exists(stage)) Directory.Delete(stage, true); } catch { } }
    }

    public bool ResolveBridge()
    {
        var found = BridgePackage.FindZip(places);
        if (found != null)
        {
            try { InstallBridgeZip(found); return true; }
            catch (Exception e)
            {
                store.Log(e.Message);
                BridgeError = (e as PanelStoreException)?.PublicMessage ?? "Signal 网页端安装失败，请重新运行指挥舱安装包修复。";
                return BridgePackage.IsReady(places);
            }
        }
        if (BridgePackage.IsReady(places)) { BridgeError = ""; return true; }
        BridgeError = "安装目录中缺少 signalwebapp-main.zip，请重新运行指挥舱安装包修复。";
        return false;
    }

    public void EnsureBridge() { if (!ResolveBridge()) throw new PanelStoreException(BridgeError); }

    // ---------------- 启动队列 ----------------

    public StartQueue Queue;
    public void Log(string message) => store.Log(message);
}

// 一次只启动一个账号（同时启动多个 Signal 会把电脑卡住）。面板主循环定期调 Pump。
internal sealed class StartQueue
{
    readonly AccountRunner runner;
    readonly List<(string Name, AccountProfile? Expected)> waiting = new();
    readonly object gate = new();
    bool closed;
    (string name, Task task, CancellationTokenSource cts)? current;
    // 读请求并行时也会读它，所以用线程安全的字典
    public readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> AccountErrors = new(StringComparer.OrdinalIgnoreCase);
    public volatile string LastErrorValue = "";
    public string LastError { get => LastErrorValue; set => LastErrorValue = value ?? ""; }

    public StartQueue(AccountRunner runner) { this.runner = runner; runner.Queue = this; }

    public string Starting { get { lock (gate) return current?.name; } }

    // 正在启动的在前，排队的在后
    public List<string> Pending
    {
        get
        {
            lock (gate)
            {
                var list = new List<string>();
                if (current != null) list.Add(current.Value.name);
                list.AddRange(waiting.Select(item => item.Name));
                return list;
            }
        }
    }

    // 已取消、但还没真正结束的启动任务：结束前一直算忙，也不开始下一个
    readonly List<(string name, Task task, CancellationTokenSource cts)> cancelling = new();
    public static int CancelWaitMs = 5000;

    public bool Busy { get { lock (gate) { Reap(); return current != null || waiting.Count > 0 || cancelling.Count > 0; } } }

    public bool IsCancelling(string name) { lock (gate) { Reap(); return cancelling.Any(c => string.Equals(c.name, name, StringComparison.OrdinalIgnoreCase)); } }

    void Reap()
    {
        for (int i = cancelling.Count - 1; i >= 0; i--)
            if (cancelling[i].task.IsCompleted) { cancelling[i].cts.Dispose(); cancelling.RemoveAt(i); }
    }

    public void Enqueue(string name) => Enqueue(name, null);

    public void Enqueue(string name, AccountProfile? expected)
    {
        lock (gate)
        {
            if (closed || string.Equals(current?.name, name, StringComparison.OrdinalIgnoreCase) ||
                waiting.Any(item => string.Equals(item.Name, name, StringComparison.OrdinalIgnoreCase))) return;
            waiting.Add((name, expected));
        }
    }

    // 取消一个账号的排队/启动。旧任务在期限内真正结束才返回 true；
    // 超时返回 false，旧任务留在“取消中”，调用方要报忙碌，不能接着停止/删除/重启
    public bool Cancel(string name) => CancelStarts(name, close: false);
    public bool Shutdown() => CancelStarts(null, close: true);

    bool CancelStarts(string name, bool close)
    {
        bool Matches(string candidate) => close || string.Equals(candidate, name, StringComparison.OrdinalIgnoreCase);
        var tasks = new List<Task>();
        lock (gate)
        {
            if (close) closed = true;
            waiting.RemoveAll(item => Matches(item.Name));
            if (current != null && Matches(current.Value.name))
            {
                current.Value.cts.Cancel();
                cancelling.Add(current.Value);
                current = null;
            }
            Reap();
            tasks.AddRange(cancelling.Where(c => Matches(c.name)).Select(c => c.task));
        }
        if (tasks.Count == 0) return true;
        // 等它把自己启动的进程收拾掉（取消后各处的等待都会马上结束）
        try { Task.WaitAll(tasks.ToArray(), CancelWaitMs); } catch { }
        lock (gate) { Reap(); return !cancelling.Any(c => Matches(c.name)); }
    }

    public void Pump()
    {
        lock (gate)
        {
            Reap();
            if (current != null)
            {
                var (name, task, cts) = current.Value;
                if (!task.IsCompleted) return;
                string error = task.IsFaulted ? ((task.Exception?.InnerException as PanelStoreException)?.PublicMessage ?? "启动失败") : "";
                AccountErrors[name] = error;
                if (error != "") { LastError = name + ": " + error; runner.Log(task.Exception.ToString()); }
                cts.Dispose();
                current = null;
            }
            // 被取消的旧任务还没收尾时不开始新的，免得两轮操作重叠
            if (waiting.Count == 0 || cancelling.Count > 0) return;
            var (next, expected) = waiting[0];
            waiting.RemoveAt(0);
            if (!Regex.IsMatch(next, "^Account[0-9]+$", RegexOptions.IgnoreCase))
            {
                AccountErrors[next] = "无效账户名称";
                LastError = next + ": 无效账户名称";
                return;
            }
            var source = new CancellationTokenSource();
            var run = Task.Run(async () =>
            {
                var account = runner.FindAccount(next) ?? throw new PanelStoreException("账户已从面板移除");
                if (expected is AccountProfile original && AccountProfile.From(account) != original)
                    throw new PanelStoreException("账号资料已变化，请重新选择账号。", userFacing: true);
                await runner.StartOne(account, source.Token);
            });
            current = (next, run, source);
        }
    }
}
