using System.Diagnostics;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace BeyondShell.SignalPanel;

// 和 PowerShell 版不同的地方（都是有意的）：
// - 读进程命令行用 NtQueryInformationProcess，不开 WMI（Get-CimInstance 慢，杀毒软件看着像在侦察电脑）
// - 开机自启快捷方式用 IShellLinkW 写，路径里有中文也不会乱码；目标写 wscript.exe 的完整路径
// - DevToolsActivePort 第一行不是数字时当作“还没准备好”（PowerShell 版会直接报错）

// 面板所在的环境：测试时换成临时目录
internal sealed class PanelPlaces
{
    public string Here;          // 面板资源可由 --here 指定，不能据此信任可执行包。
    public string InstallDir = Path.Combine(AppContext.BaseDirectory, "Signal-web");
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
    public static FileInfo FindZip(PanelPlaces p)
    {
        var zip = new FileInfo(Path.Combine(p.InstallDir, "signalwebapp-main.zip"));
        if (!zip.Exists || (zip.Directory.Attributes & FileAttributes.ReparsePoint) != 0 ||
            (zip.Attributes & FileAttributes.ReparsePoint) != 0) return null;
        return zip;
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
