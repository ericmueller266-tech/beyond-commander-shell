using System.Diagnostics;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace BeyondShell.SignalPanel;

// Signal 账号面板第 3 步（上半）：找 Signal 桌面版和 Node.js、修复包内 Node、认出某个账号的 Signal 进程、
// 读网页桥状态、找网页桥压缩包、开机自启。照客户电脑上（build-523）SignalPanel.ps1 的同名函数搬：
// Find-Signal、Repair-BundledNode、Test-NodeCandidate / Invoke-NodeVersion、Find-Node、Test-SignalProcess、
// Get-SignalDebugPort、Get-BridgeStatus、BeyondSignalStatusBatch、Find-BridgeZip、Test-BridgeReady、
// Read-SignalError、Test-Autostart、Set-Autostart。
//
// 和 PowerShell 版不同的地方（都是有意的）：
// - 读进程命令行用 NtQueryInformationProcess，不开 WMI（Get-CimInstance 慢，杀毒软件看着像在侦察电脑）
// - 开机自启快捷方式用 IShellLinkW 写，路径里有中文也不会乱码；目标写 wscript.exe 的完整路径
// - DevToolsActivePort 第一行不是数字时当作“还没准备好”（PowerShell 版会直接报错）

// 面板所在的环境：测试时换成临时目录
internal sealed class PanelPlaces
{
    public string Here;          // SignalPanel.ps1 / 面板程序所在目录（安装目录\Signal-web）
    public string Root;          // 账号设置所在目录（默认 %USERPROFILE%\signalwebapp）
    public string Work => Path.Combine(Root, "signalwebapp-main");
    public string LocalAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    public string UserProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    public string ProgramFiles = Environment.GetEnvironmentVariable("ProgramFiles");
    public string ProgramFilesX86 = Environment.GetEnvironmentVariable("ProgramFiles(x86)");
    public string Desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
    public string Startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
    public string AppData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    // 找其他方式多开的 Signal 时看的快捷方式位置：桌面、公共桌面、开始菜单、公共开始菜单
    public string[] ShortcutPlaces = { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.Programs), Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms) };
    public Func<string, string> Env = Environment.GetEnvironmentVariable;
    public bool UseSystem = true;   // false：不看注册表、正在运行的进程和 PATH（测试用）
    // 只看这些程序路径的进程（测试用：只认假 Signal，不受这台电脑上真的 Signal 影响）；null 表示全部
    public Func<string, bool> ProcessFilter;
}

internal static class SignalLocator
{
    static readonly Regex UninstallName = new(@"^Signal( Desktop)?( \d.*)?$", RegexOptions.IgnoreCase);
    static readonly Regex OfficialSigner = new(@"(?:^|,\s*)CN=""?(?:Signal Messenger|Open Whisper Systems)(?:,? LLC)?""?(?:,|$)", RegexOptions.IgnoreCase);
    static readonly Regex SignalExePath = new(@"^[A-Za-z]:\\.+\\Signal\.exe$", RegexOptions.IgnoreCase);

    public static string Find(PanelPlaces p)
    {
        var candidates = new List<string>();
        string env = p.Env("SIGNAL_DESKTOP_EXE");
        if (!string.IsNullOrEmpty(env)) candidates.Add(env);
        candidates.Add(Join(p.LocalAppData, @"Programs\signal-desktop\Signal.exe"));
        candidates.Add(Join(p.ProgramFiles, @"Signal\Signal.exe"));
        candidates.Add(Join(p.ProgramFilesX86, @"Signal\Signal.exe"));
        if (p.UseSystem)
        {
            foreach (var proc in Process.GetProcessesByName("Signal"))
                using (proc) candidates.Add(W.ProcessImage((uint)proc.Id));
            foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
                candidates.Add(ReadValue(hive, @"Software\Microsoft\Windows\CurrentVersion\App Paths\Signal.exe", ""));
        }
        foreach (string c in candidates)
        {
            string exe = (c ?? "").Trim().Trim('"');
            if (exe != "" && File.Exists(exe)) return exe;
        }

        // 其他官方安装位置（包括装到别的盘）：必须是 Signal 官方签名的 Signal.exe
        var paths = new List<string>();
        foreach (string baseDir in new[] { p.ProgramFiles, p.ProgramFilesX86, p.LocalAppData })
            if (!string.IsNullOrEmpty(baseDir)) paths.Add(Path.Combine(baseDir, @"signal-desktop\Signal.exe"));
        if (p.UseSystem) paths.AddRange(UninstallPaths());
        foreach (string candidate in paths)
        {
            try
            {
                string exe = Environment.ExpandEnvironmentVariables(candidate);
                if (!SignalExePath.IsMatch(exe) || !File.Exists(exe)) continue;
                if (MsRuntime.IsSignedBy(exe, cert => OfficialSigner.IsMatch(cert.Subject), "Signal 官方", out _)) return exe;
            }
            catch { }
        }

        foreach (string r in new[] { Join(p.LocalAppData, @"Programs\signal-desktop"), Join(p.ProgramFiles, "Signal"), Join(p.ProgramFilesX86, "Signal") })
        {
            if (r == null || !Directory.Exists(r)) continue;
            string hit = FindFile(r, "Signal.exe");
            if (hit != null) return hit;
        }
        return null;
    }

    static IEnumerable<string> UninstallPaths()
    {
        var views = new (RegistryHive hive, RegistryView view)[]
        {
            (RegistryHive.CurrentUser, RegistryView.Registry64),
            (RegistryHive.LocalMachine, RegistryView.Registry64),
            (RegistryHive.LocalMachine, RegistryView.Registry32),   // HKLM\Software\WOW6432Node
        };
        foreach (var (hive, view) in views)
        {
            List<string> found = new();
            try
            {
                using var root = RegistryKey.OpenBaseKey(hive, view);
                using var uninstall = root.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall");
                if (uninstall == null) continue;
                foreach (string name in uninstall.GetSubKeyNames())
                {
                    using var app = uninstall.OpenSubKey(name);
                    if (app == null || !UninstallName.IsMatch(app.GetValue("DisplayName") as string ?? "")) continue;
                    if (app.GetValue("InstallLocation") is string loc && loc != "") found.Add(Path.Combine(loc.Trim('"'), "Signal.exe"));
                    if (app.GetValue("DisplayIcon") is string icon && icon != "") found.Add(Regex.Replace(icon, @",\s*-?\d+$", "").Trim('"'));
                }
            }
            catch { }
            foreach (string f in found) yield return f;
        }
    }

    // Get-ChildItem -Recurse 的顺序：先看本目录的文件，再按名字进子目录
    static string FindFile(string dir, string name)
    {
        try
        {
            string direct = Path.Combine(dir, name);
            if (File.Exists(direct)) return direct;
            foreach (string sub in Directory.GetDirectories(dir).OrderBy(d => d, StringComparer.OrdinalIgnoreCase))
            {
                string hit = FindFile(sub, name);
                if (hit != null) return hit;
            }
        }
        catch { }
        return null;
    }

    static string ReadValue(RegistryKey hive, string key, string name)
    {
        try { using var k = hive.OpenSubKey(key); return k?.GetValue(name) as string; } catch { return null; }
    }

    internal static string Join(string a, string b) => string.IsNullOrEmpty(a) ? null : Path.Combine(a, b);
}

internal sealed class NodeLocator
{
    public const string BundledHash = "9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e";
    readonly PanelPlaces p;
    public string Selected, Version = "", Diagnostic = "";
    DateTime checkedAt;
    public int FirstTimeoutMs = 5000, RetryTimeoutMs = 15000;
    public string ExpectedHash = BundledHash;

    public NodeLocator(PanelPlaces places) { p = places; }
    public string BundledNode => Path.Combine(p.Here, @"bundled\node\node.exe");

    readonly object gate = new();
    public string Find() { lock (gate) return FindLocked(); }

    string FindLocked()
    {
        // 30 秒内成功过就直接用；失败的下次刷新再试
        if (Selected != null && (DateTime.UtcNow - checkedAt).TotalSeconds < 30 && File.Exists(Selected)) return Selected;
        Selected = null; Version = ""; Diagnostic = "";
        var problems = new List<string>();
        var candidates = new List<string> { BundledNode };
        string env = p.Env("SIGNAL_NODE_EXE");
        if (!string.IsNullOrEmpty(env)) candidates.Add(env);
        if (p.UseSystem) candidates.AddRange(OnPath("node.exe"));
        candidates.Add(Path.Combine(p.ProgramFiles ?? "", @"nodejs\node.exe"));
        candidates.Add(Path.Combine(p.ProgramFilesX86 ?? "", @"nodejs\node.exe"));
        candidates.Add(Path.Combine(p.LocalAppData ?? "", @"Programs\nodejs\node.exe"));
        string nvm = p.Env("NVM_SYMLINK");
        if (!string.IsNullOrEmpty(nvm)) candidates.Add(Path.Combine(nvm, "node.exe"));

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string candidate in candidates)
        {
            if (string.IsNullOrEmpty(candidate) || !seen.Add(candidate)) continue;
            try
            {
                if (string.Equals(candidate, BundledNode, StringComparison.OrdinalIgnoreCase)) RepairBundled(candidate);
                else if (!File.Exists(candidate)) continue;
                string version = Probe(candidate);
                Selected = candidate; Version = version; checkedAt = DateTime.UtcNow;
                Diagnostic = string.Join("；", problems);
                return candidate;
            }
            catch (Exception e) { problems.Add(candidate + "：" + e.Message); }
        }
        Diagnostic = string.Join("；", problems) + "；未找到可运行的 Node.js 22 或以上版本";
        return null;
    }

    // 包内 node.exe 被杀毒软件删掉或改坏时，从 bundled\repair\node.bin 换回来（校验哈希）
    public void RepairBundled(string target)
    {
        if (File.Exists(target) && Sha256(target) == ExpectedHash) return;
        string backup = Path.Combine(p.Here, @"bundled\repair\node.bin");
        if (!File.Exists(backup)) throw new PanelStoreException("缺少 Node.js 修复副本：" + backup);
        string dir = Path.GetDirectoryName(target);
        Directory.CreateDirectory(dir);
        string temp = Path.Combine(dir, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            File.Copy(backup, temp);
            if (Sha256(temp) != ExpectedHash) throw new PanelStoreException("Node.js 修复副本校验失败");
            try
            {
                if (File.Exists(target)) File.Replace(temp, target, null);
                else File.Move(temp, target);
            }
            catch (IOException)
            {
                // 另一个面板实例同时修好了：只要现在的文件是对的就行
                if (!File.Exists(target) || Sha256(target) != ExpectedHash) throw;
            }
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    // node --version：先等 5 秒，超时（杀毒软件第一次扫描）再等 15 秒
    public string Probe(string candidate)
    {
        try { return RunVersion(candidate, FirstTimeoutMs); }
        catch (TimeoutException) { return RunVersion(candidate, RetryTimeoutMs); }
    }

    static string RunVersion(string candidate, int timeoutMs)
    {
        using var process = new Process();
        process.StartInfo = new ProcessStartInfo(candidate, "--version")
        {
            WorkingDirectory = Path.GetDirectoryName(candidate) ?? "",
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        process.Start();
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeoutMs))
        {
            try { process.Kill(true); process.WaitForExit(1000); } catch { }
            throw new TimeoutException("Node.js 版本检测超时（" + timeoutMs + " ms）");
        }
        string version = stdout.GetAwaiter().GetResult().Trim();
        if (process.ExitCode != 0) throw new PanelStoreException("无法运行，退出码 " + process.ExitCode + " " + stderr.GetAwaiter().GetResult().Trim());
        var m = Regex.Match(version, @"^v([0-9]+)\.[0-9]+\.[0-9]+$", RegexOptions.IgnoreCase);
        if (!m.Success) throw new PanelStoreException("未返回有效 Node.js 版本");
        if (int.Parse(m.Groups[1].Value) < 22) throw new PanelStoreException("当前版本 " + version + "，需要 Node.js 22 或以上");
        return version;
    }

    // Get-Command node.exe -All：按 PATH 顺序列出所有存在的
    static IEnumerable<string> OnPath(string exe)
    {
        foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string d = dir.Trim().Trim('"');
            if (d == "") continue;
            string f;
            try { f = Path.GetFullPath(Path.Combine(Environment.ExpandEnvironmentVariables(d), exe)); } catch { continue; }
            if (File.Exists(f)) yield return f;
        }
    }

    internal static string Sha256(string path)
    {
        using var s = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();
    }
}

// 认出“某个账号的 Signal 进程”：命令行里恰好一个 --user-data-dir，且就是这个账号的目录
internal static class SignalProcessMatch
{
    public static bool IsAccountProcess(string exeName, string commandLine, string dataDir)
    {
        if (!string.Equals(exeName, "Signal.exe", StringComparison.OrdinalIgnoreCase) || string.IsNullOrEmpty(dataDir)) return false;
        string line = commandLine ?? "";
        if (Regex.Matches(line, "(?i)--user-data-dir").Count != 1) return false;
        string dir = Regex.Escape(dataDir);
        string pattern = "(?i)(?:^|\\s)(?:\"--user-data-dir=" + dir + "\"|--user-data-dir(?:=|\\s+)(?:\"" + dir + "\"|" + dir + "))(?=\\s|$)";
        return Regex.IsMatch(line, pattern);
    }

    public static bool IsHelper(string commandLine) => Regex.IsMatch(commandLine ?? "", @"(?:^|\s)--type(?:=|\s)");
    public static bool HasDebugPort(string commandLine) => Regex.IsMatch(commandLine ?? "", @"(?:^|\s)--remote-debugging-port=\d+(?=\s|$)");

    public sealed record Running(uint Pid, string Exe, string CommandLine);

    // 正在运行的某个程序的所有进程（读不到命令行的跳过，和 WMI 读不到时一样当它不存在）
    public static List<Running> List(string exeName)
    {
        var list = new List<Running>();
        foreach (var (pid, cmd) in W.CommandLines(exeName))
            list.Add(new Running(pid, W.ProcessImage(pid), cmd));
        return list;
    }

    // 某账号目录上正在跑的 Signal 主进程（不含 --type= 辅助进程）
    public static List<Running> MainProcessesFor(string dataDir) =>
        List("Signal.exe").Where(r => IsAccountProcess("Signal.exe", r.CommandLine, dataDir) && !IsHelper(r.CommandLine)).ToList();
}

internal static class SignalDebugPort
{
    // Signal 用 --remote-debugging-port=0 自己挑端口，写在账号目录的 DevToolsActivePort 第一行。
    // expectedPid > 0 时还要求这个端口只被这个进程监听（防止别的程序占了同一个端口冒充）。
    public static int Read(string dataDir, int expectedPid = 0, Func<int, IReadOnlyCollection<int>> listeners = null)
    {
        string first;
        try { first = File.ReadLines(Path.Combine(dataDir ?? "", "DevToolsActivePort")).FirstOrDefault(); }
        catch { return 0; }
        if (!int.TryParse((first ?? "").Trim(), out int port) || port < 1024 || port > 65535) return 0;
        if (expectedPid > 0)
        {
            var owners = (listeners ?? PanelNet.ListenerPids)(port);
            if (owners.Count != 1 || owners.First() != expectedPid) return 0;
        }
        return port;
    }

    public static void Clear(string dataDir)
    {
        string file = Path.Combine(dataDir ?? "", "DevToolsActivePort");
        try { if (File.Exists(file)) File.Delete(file); }
        catch (Exception) { throw new PanelStoreException("无法清理上次留下的调试端口记录，请退出 Signal 后重试。"); }
    }
}

internal static class PanelNet
{
    [DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable(nint table, ref int size, bool order, int af, int cls, uint reserved);

    // 在这个本机端口上监听的进程（IPv4 + IPv6，去重）——Get-NetTCPConnection -State Listen 的 OwningProcess
    public static IReadOnlyCollection<int> ListenerPids(int port) => Listeners(port).Select(l => l.pid).ToHashSet();

    // 本机所有正在监听的端口
    public static HashSet<int> ListeningPorts() => Listeners(-1).Select(l => l.port).ToHashSet();

    static List<(int port, int pid)> Listeners(int onlyPort)
    {
        var found = new List<(int, int)>();
        foreach (int af in new[] { 2 /* AF_INET */, 23 /* AF_INET6 */ })
        {
            int size = 0;
            GetExtendedTcpTable(0, ref size, false, af, 3 /* TCP_TABLE_OWNER_PID_LISTENER */, 0);
            for (int attempt = 0; attempt < 3 && size > 0; attempt++)
            {
                nint buf = Marshal.AllocHGlobal(size);
                try
                {
                    int sz = size;
                    uint r = GetExtendedTcpTable(buf, ref sz, false, af, 3, 0);
                    if (r == 122 /* ERROR_INSUFFICIENT_BUFFER */) { size = sz; continue; }
                    if (r != 0) break;
                    int count = Marshal.ReadInt32(buf);
                    // MIB_TCPROW_OWNER_PID：6 个 DWORD；MIB_TCP6ROW_OWNER_PID：16+4+4+16+4+4+4+4 = 56 字节
                    int rowSize = af == 2 ? 24 : 56;
                    int portOffset = af == 2 ? 8 : 20;
                    int pidOffset = af == 2 ? 20 : 52;
                    for (int i = 0; i < count; i++)
                    {
                        nint row = buf + 4 + i * rowSize;
                        int raw = Marshal.ReadInt32(row + portOffset);
                        int localPort = ((raw & 0xFF) << 8) | ((raw >> 8) & 0xFF);
                        if (onlyPort < 0 || localPort == onlyPort) found.Add((localPort, Marshal.ReadInt32(row + pidOffset)));
                    }
                    break;
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
        }
        return found;
    }
}

// 网页桥状态：GET http://127.0.0.1:端口/api/status?light=1
internal sealed class BridgeStatusReader
{
    static readonly HttpClient Client = new(new HttpClientHandler { UseCookies = false, UseProxy = false, AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(1),
        MaxResponseContentBufferSize = 1024 * 1024,
    };

    // 最近读到的完整状态，按网页端口记（Get-View 用）
    public readonly System.Collections.Concurrent.ConcurrentDictionary<string, JsonNode> Views = new();

    // 一次并行读多个端口（最多 8 个同时）；读不到的位置是 null
    public static string[] ReadMany(IReadOnlyList<int> ports)
    {
        var output = new string[ports.Count];
        int cursor = -1;
        var workers = Enumerable.Range(0, Math.Min(ports.Count, 8)).Select(_ => Task.Run(async () =>
        {
            while (true)
            {
                int i = Interlocked.Increment(ref cursor);
                if (i >= ports.Count) break;
                int port = ports[i];
                if (port <= 0 || port > 65535) continue;
                // Retry only a timed-out read. Never reuse a previous account's status.
                for (int attempt = 0; attempt < 2; attempt++)
                {
                    try
                    {
                        using var response = await Client.GetAsync("http://127.0.0.1:" + port + "/api/status?light=1").ConfigureAwait(false);
                        if (response.IsSuccessStatusCode) output[i] = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) when (attempt == 0) { continue; }
                    catch (HttpRequestException) { }
                    catch (OperationCanceledException) { }
                    catch (InvalidOperationException) { }
                    break;
                }
            }
        })).ToArray();
        Task.WaitAll(workers);
        return output;
    }

    // 把一个账号的状态文本解释成 ready / linking / disconnected / 网页桥自己报的状态
    public string Interpret(string json, int cdpPort, int webPort)
    {
        try
        {
            if (string.IsNullOrEmpty(json)) return "disconnected";
            var status = JsonNode.Parse(json);
            if (ToInt(status?["cdpPort"]) != cdpPort) return "disconnected";
            Views[webPort.ToString()] = status;
            string s = PanelStore.Str(status["status"]);
            if (Truthy(status["loginAvailable"]) && !string.Equals(s, "ready", StringComparison.OrdinalIgnoreCase)) return "linking";
            return s;
        }
        catch { return "disconnected"; }
    }

    public string Read(int cdpPort, int webPort) => Interpret(ReadMany(new[] { webPort })[0], cdpPort, webPort);

    static int ToInt(JsonNode n)
    {
        if (n is not JsonValue v) return 0;
        if (v.TryGetValue(out int i)) return i;
        if (v.TryGetValue(out double d)) return (int)Math.Round(d, MidpointRounding.ToEven);
        if (v.TryGetValue(out string s) && int.TryParse(s.Trim(), out i)) return i;
        if (v.TryGetValue(out bool b)) return b ? 1 : 0;
        return 0;
    }

    // PowerShell 的真假：null、false、0、"" 为假
    static bool Truthy(JsonNode n)
    {
        if (n == null) return false;
        if (n is JsonValue v)
        {
            if (v.TryGetValue(out bool b)) return b;
            if (v.TryGetValue(out double d)) return d != 0;
            if (v.TryGetValue(out string s)) return s != "";
        }
        return true;
    }
}

internal static class BridgePackage
{
    // 网页桥压缩包：先认安装目录里的 signalwebapp-main.zip，没有再到几个常见位置找名字带 signalwebapp 的最新一个
    public static FileInfo FindZip(PanelPlaces p)
    {
        var exact = new FileInfo(Path.Combine(p.Here, "signalwebapp-main.zip"));
        if (exact.Exists) return exact;
        var places = new[] { p.Here, p.Root, Path.Combine(p.UserProfile ?? "", "Downloads"), Path.Combine(p.UserProfile ?? "", "Desktop"), p.Desktop };
        var hits = new List<FileInfo>();
        foreach (string dir in places)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;
            try
            {
                hits.AddRange(new DirectoryInfo(dir).GetFiles("*.zip")
                    .Where(f => f.Name.Contains("signalwebapp", StringComparison.OrdinalIgnoreCase)));
            }
            catch { }
        }
        return hits.OrderByDescending(f => f.LastWriteTime).FirstOrDefault();
    }

    public static bool IsReady(PanelPlaces p) =>
        File.Exists(Path.Combine(p.Work, @"src\server.js")) &&
        File.Exists(Path.Combine(p.Work, @"src\bridge.js")) &&
        File.Exists(Path.Combine(p.Work, "bundle-manifest.json"));

    // Signal 打不开数据库时，最新日志的最后 80 行（给用户看）；没有这类错误返回 ""
    public static string ReadSignalError(string dataDir)
    {
        try
        {
            var logs = new DirectoryInfo(Path.Combine(dataDir ?? "", "logs"));
            if (!logs.Exists) return "";
            var file = logs.GetFiles().OrderByDescending(f => f.LastWriteTime).FirstOrDefault();
            if (file == null) return "";
            string[] lines;
            using (var s = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                const int cap = 256 * 1024;
                s.Position = Math.Max(0, s.Length - cap);
                var tail = new byte[cap];
                int count = s.ReadAtLeast(tail, cap, throwOnEndOfStream: false);
                lines = Encoding.UTF8.GetString(tail, 0, count).Replace("\r\n", "\n").TrimEnd('\n').Split('\n');
            }
            string text = string.Join(Environment.NewLine, lines.Skip(Math.Max(0, lines.Length - 80))) + Environment.NewLine;
            return Regex.IsMatch(text, "Database startup error|decrypt|无法打开", RegexOptions.IgnoreCase) ? text : "";
        }
        catch { return ""; }
    }
}

internal static class PanelAutostart
{
    const string LinkName = "SignalPanel.lnk";

    public static bool IsOn(PanelPlaces p) => !string.IsNullOrEmpty(p.Startup) && File.Exists(Path.Combine(p.Startup, LinkName));

    public static void Set(PanelPlaces p, bool enabled)
    {
        string startup = p.Startup;
        if (!enabled)
        {
            if (IsOn(p)) File.Delete(Path.Combine(startup, LinkName));
            return;
        }
        if (string.IsNullOrEmpty(startup)) startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup, Environment.SpecialFolderOption.Create);
        DesktopShortcut.Write(Path.Combine(startup, LinkName),
            Path.Combine(Environment.SystemDirectory, "wscript.exe"),
            "//nologo \"" + Path.Combine(p.Here, "start-hidden.vbs") + "\"",
            p.Here, 7, "Signal panel");
    }
}
