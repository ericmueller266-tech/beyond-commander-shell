using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // ---- HTTP：本机接口不走代理（照 Node 的 fetch）；下载走系统代理（照 Electron 的 net.fetch）
    static readonly HttpClient httpLocal = new(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(2) }) { Timeout = Timeout.InfiniteTimeSpan, MaxResponseContentBufferSize=64*1024*1024 };
    static readonly HttpClient httpNet = new(new SocketsHttpHandler { Proxy = CurrentSystemProxy.Create(), UseProxy = true, AllowAutoRedirect = true, MaxAutomaticRedirections = 10 }) { Timeout = Timeout.InfiniteTimeSpan, MaxResponseContentBufferSize=32*1024*1024 };

    sealed class HttpRes { public int status; public bool ok; public string body; public string url; public JsonNode Json() => J.Parse(body); }

    static async Task<HttpRes> fetch(string url, string method = "GET", int timeoutMs = 10000, Dictionary<string, string> headers = null, string body = null, bool net = false, CancellationToken ct = default)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(timeoutMs);
        using var req = new HttpRequestMessage(new HttpMethod(method), url);
        if (headers != null) foreach (var (k, v) in headers) { if (k.Equals("Content-Type", StringComparison.OrdinalIgnoreCase)) continue; req.Headers.TryAddWithoutValidation(k, v); }
        if (body != null)
        {
            req.Content = new StringContent(body, Encoding.UTF8);
            req.Content.Headers.ContentType = new MediaTypeHeaderValue(headers != null && headers.TryGetValue("Content-Type", out var ctv) ? ctv.Split(';')[0] : "application/json");
        }
        // R67 C#：走系统代理的请求，代理是在发请求的线程上同步查的（开着“自动检测代理设置”时可能要几秒）：放到后台线程发，界面线程不等
        using var routed = net ? AiKeys.ProxyFor(req) : null;
        using var res = net ? await Task.Run(() => (routed ?? httpNet).SendAsync(req, HttpCompletionOption.ResponseContentRead, cts.Token))
                            : await httpLocal.SendAsync(req, HttpCompletionOption.ResponseContentRead, cts.Token);
        string text = await res.Content.ReadAsStringAsync(cts.Token);
        return new HttpRes { status = (int)res.StatusCode, ok = res.IsSuccessStatusCode, body = text, url = res.RequestMessage?.RequestUri?.ToString() ?? url };
    }

    static bool IsConnRefused(Exception e)
    {
        for (var x = e; x != null; x = x.InnerException)
            if (x is SocketException se && se.SocketErrorCode == SocketError.ConnectionRefused) return true;
        return false;
    }

    // ------------------------------------------------------------ Signal 面板状态（照 signal-health.js）
    static readonly Dictionary<string, string> signalLabels = new()
    {
        ["online"] = "在线", ["stopped"] = "账号未启动", ["starting"] = "正在连接", ["linking"] = "待关联",
        ["verification"] = "待验证", ["offline"] = "桌面端离线", ["unknown"] = "状态待确认",
        ["networkUnknown"] = "桌面网络待确认", ["recovery"] = "需检查桌面端", ["failed"] = "启动失败",
    };
    sealed class SignalHealthV { public string label; public bool ready; }
    static SignalHealthV signalHealth = new() { label = "检测中", ready = false };
    static bool signalBusy; static int signalOffset;
    static readonly Dictionary<string, (string state, long at)> signalCache = new();
    static bool portOK(JsonNode p) { if (!J.IsNum(p)) return false; double d = J.Num(p); return d == Math.Floor(d) && d > 0 && d <= 65535; }

    static async Task<JsonNode> readLocal(int port, string route)
    {
        var r = await fetch("http://127.0.0.1:" + port + route, timeoutMs: 1200, headers: new() { ["Cache-Control"] = "no-store" });
        if (!r.ok) throw new Exception("Unexpected status");
        return J.ParseOrThrow(r.body);
    }

    static string bridgeState(JsonNode row, JsonNode response)
    {
        if (response == null || !portOK(J.Get(row, "cdpPort")) || J.Num(J.Get(response, "cdpPort")) != J.Num(J.Get(row, "cdpPort"))) return "unknown";
        string status = J.Str(J.Get(response, "status"));
        if (status == "ready")
        {
            switch (J.Str(J.At(response, "desktop", "state")))
            {
                case "online": return "online";
                case "offline": return "offline";
                case "verification": return "verification";
                case "connecting": return "starting";
                default: return "networkUnknown";
            }
        }
        if (status == "recovery-required") return "recovery";
        if (status == "linking" || J.IsTrue(J.Get(response, "loginAvailable"))) return "linking";
        return status == "connecting" || J.Truthy(J.Get(row, "starting")) ? "starting" : "unknown";
    }

    static async Task<SignalHealthV> signalPoll()
    {
        if (signalBusy) return null;
        signalBusy = true;
        try
        {
            JsonNode panel;
            try { panel = await readLocal(7790, "/api/cockpit-health"); }
            catch (Exception error) { signalCache.Clear(); return new() { ready = false, label = IsConnRefused(error) ? "面板离线" : "面板状态待确认" }; }
            if (J.Str(J.Get(panel, "schema")) != "beyond.signal.health.v1" || J.Get(panel, "accounts") is not JsonArray rowsArr)
            { signalCache.Clear(); return new() { ready = false, label = "面板状态待确认" }; }
            if (retrySignalKeysAt != 0 && Now >= retrySignalKeysAt && signalKeysGate.CurrentCount > 0 && !quitting)
                Js.Fire(Js.Catch(syncSignalKeys("reconnect")));
            var rows = rowsArr.ToList();
            if (rows.Count == 0) { signalCache.Clear(); return new() { ready = false, label = "未添加账号" }; }
            var candidates = rows.Where(row => row != null && (J.Truthy(J.Get(row, "managed")) || J.Truthy(J.Get(row, "starting"))) && portOK(J.Get(row, "webPort")) && portOK(J.Get(row, "cdpPort"))).ToList();
            string key(JsonNode row) => J.Num(J.Get(row, "webPort")) + "/" + J.Num(J.Get(row, "cdpPort"));
            var active = new HashSet<string>(candidates.Select(key));
            foreach (var k in signalCache.Keys.ToList()) if (!active.Contains(k)) signalCache.Remove(k);
            int count = Math.Min(12, candidates.Count);
            var selected = Enumerable.Range(0, count).Select(i => candidates[(signalOffset + i) % candidates.Count]).ToList();
            signalOffset = candidates.Count > 0 ? (signalOffset + count) % candidates.Count : 0;
            int index = 0;
            async Task worker()
            {
                while (index < selected.Count)
                {
                    var row = selected[index++];
                    string state;
                    try { state = bridgeState(row, await readLocal((int)J.Num(J.Get(row, "webPort")), "/api/status?light=1")); }
                    catch { state = J.Truthy(J.Get(row, "starting")) ? "starting" : "unknown"; }
                    signalCache[key(row)] = (state, Now);
                }
            }
            await Task.WhenAll(Enumerable.Range(0, Math.Min(count, 3)).Select(_ => worker()));
            var states = rows.Select(row =>
            {
                if (row == null || !portOK(J.Get(row, "webPort")) || !portOK(J.Get(row, "cdpPort"))) return "unknown";
                if (!J.Truthy(J.Get(row, "managed")) && !J.Truthy(J.Get(row, "starting"))) return J.Truthy(J.Get(row, "failed")) ? "failed" : "stopped";
                return signalCache.TryGetValue(key(row), out var v) && Now - v.at < 30000 ? v.state : "unknown";
            }).ToList();
            int online = states.Count(s => s == "online");
            if (online > 0) return new() { ready = true, label = states.Count == 1 ? "在线" : online + "/" + states.Count + " 在线" };
            if (states.All(s => s == states[0])) return new() { ready = false, label = signalLabels[states[0]] };
            var issues = states.Where(s => s != "stopped").Distinct().ToList();
            return new() { ready = false, label = issues.Count == 1 ? signalLabels[issues[0]] : "账号未就绪" };
        }
        finally { signalBusy = false; }
    }

    static async Task refreshSignalHealth()
    {
        var next = await signalPoll();
        if (next == null || quitting) return;
        if (next.label != signalHealth.label || next.ready != signalHealth.ready) { signalHealth = next; push(); }
    }

    // ------------------------------------------------------------ 引擎
    sealed class Engines { public string chrome = ""; public bool ads; public string adsBase = ""; public bool adsInstalled; public bool bit; public bool bitInstalled; public bool signal; }
    static readonly Engines engines = new();
    static List<JsonObject> adsList = new();

    static async Task<string> findChrome()
    {
        if (!string.IsNullOrEmpty(config.chromePath) && exists(config.chromePath)) return config.chromePath;
        foreach (var hive in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
        {
            try
            {
                using var k = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe");
                if (k?.GetValue(null) is string p && p.Trim().EndsWith("chrome.exe", StringComparison.OrdinalIgnoreCase) && exists(p.Trim().Trim('"'))) return p.Trim().Trim('"');
            }
            catch { }
        }
        var guesses = new[] { Environment.GetEnvironmentVariable("PROGRAMFILES"), Environment.GetEnvironmentVariable("PROGRAMFILES(X86)"), Environment.GetEnvironmentVariable("LOCALAPPDATA") }
            .Where(b => !string.IsNullOrEmpty(b)).Select(b => Path.Combine(b, "Google", "Chrome", "Application", "chrome.exe"));
        return guesses.FirstOrDefault(exists) ?? "";
    }

    // ---- AdsPower 本地接口：每秒 1 次，排队
    static long adsLast;
    static Task adsQueue = Task.CompletedTask;
    sealed class AdsOpts { public Dictionary<string, object> query = new(); public object body; }

    static Task<JsonNode> ads(string p, AdsOpts options = null)
    {
        options ??= new AdsOpts();
        var prev = adsQueue;
        var result = Run();
        adsQueue = result.ContinueWith(_ => { }, TaskScheduler.Default);
        return result;
        async Task<JsonNode> Run() { try { await prev; } catch { } return await adsRequest(p, options); }
    }

    static AdsOpts Q(params (string k, object v)[] q) { var o = new AdsOpts(); foreach (var (k, v) in q) o.query[k] = v; return o; }

    internal static string loopbackBase(string value)
    {
        try
        {
            var u = new Uri(value.TrimEnd('/'));
            if (u.Scheme != Uri.UriSchemeHttp || u.UserInfo.Length != 0) return "";
            string h = u.Host.ToLowerInvariant();
            return h is "127.0.0.1" or "localhost" or "[::1]" ? u.GetLeftPart(UriPartial.Authority) : "";
        }
        catch { return ""; }
    }
    sealed class AdsRejected(string message) : Exception(message);
    static async Task<JsonNode> adsRequest(string p, AdsOpts o) {
        string baseUrl = loopbackBase(engines.adsBase); if (baseUrl == "") throw new Exception("AdsPower 本地接口地址无效，已拒绝请求。");
        long wait = adsLast + 1100 - Now; if (wait > 0) await sleep(wait); adsLast = Now;   // AdsPower：每秒 1 次
        var ub = new UriBuilder(baseUrl + p);
        var qs = System.Web.HttpUtility.ParseQueryString(ub.Query);
        foreach (var (k, v) in o.query) qs[k] = v is string s ? s : J.Stringify(v);
        ub.Query = qs.ToString();
        var headers = new Dictionary<string, string> { ["Content-Type"] = "application/json" };
        if (!string.IsNullOrEmpty(config.adsKey)) headers["Authorization"] = "Bearer " + config.adsKey;
        var res = await fetch(ub.Uri.ToString(), o.body != null ? "POST" : "GET", 60000, headers, o.body != null ? J.Stringify(o.body) : null);
        if (!res.ok) throw new Exception("AdsPower HTTP 请求失败（" + res.status + "），操作结果未确认，请检查客户端后再操作。");
        var data = J.Parse(res.body);
        if (data == null && res.body?.Trim() != "null") throw new Exception("AdsPower 响应格式无效，操作结果未确认。");
        var code = J.Get(data, "code");
        if (data == null || !J.IsNum(code)) throw new Exception("AdsPower 响应格式无效，操作结果未确认。");
        if (J.Num(code) != 0)
            throw new AdsRejected("AdsPower 接口返回错误（code=" + (J.IsNum(code) && J.Num(code) == Math.Floor(J.Num(code)) ? Js.Num(J.Num(code)) : "invalid") + "），请检查客户端。");
        return J.Get(data, "data");
    }

    static async Task<bool> findAds()
    {
        var cands = new List<string>();
        if (!string.IsNullOrEmpty(config.adsUrl)) cands.Add(config.adsUrl);
        try
        {
            string t = File.ReadAllText(Path.Combine(Environment.GetEnvironmentVariable("APPDATA") ?? "", "adspower_global", "cwd_global", "source", "local_api"), Encoding.UTF8);
            var m = Regex.Match(t, @"https?://[^\s""']+"); if (m.Success) cands.Add(m.Value);
        }
        catch { }
        cands.Add("http://127.0.0.1:50325"); cands.Add("http://local.adspower.net:50325");
        foreach (var u in cands.Select(x => loopbackBase(x)).Where(x => x != "").Distinct())
        {
            try
            {
                var r = await fetch(u + "/status", timeoutMs: 2500, headers: !string.IsNullOrEmpty(config.adsKey) ? new() { ["Authorization"] = "Bearer " + config.adsKey } : null);
                var j = J.Parse(r.body);
                if (j != null && J.IsNum(J.Get(j, "code")) && J.Num(J.Get(j, "code")) == 0) { engines.adsBase = u; return true; }
            }
            catch { }
        }
        engines.adsBase = ""; return false;
    }

    // Preserve the standalone launcher for installations with the old panel layout.
    internal static ProcessStartInfo PanelStartInfo(string directory, string executable = null)
    {
        executable ??= Environment.ProcessPath;
        if (Path.GetFileName(executable) == "出海指挥舱.exe" &&
            string.Equals(Path.GetFullPath(Path.Combine(Path.GetDirectoryName(executable), "Signal-web")),
                Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory)), StringComparison.OrdinalIgnoreCase) &&
            File.Exists(Path.Combine(directory, "panel-cs1.flag")))
        {
            return new ProcessStartInfo(executable)
            {
                WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true,
                ArgumentList = { "--signal-panel" }
            };
        }
        string script = Path.Combine(directory, "SignalPanel.ps1");
        var start = new ProcessStartInfo(PS_EXE)
        {
            WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true
        };
        foreach (string argument in psFileArgs(script, new[] { "-STA", "-NoProfile" }))
            start.ArgumentList.Add(argument);
        if (Environment.ProcessPath is string exe && Path.GetFileName(exe) == "出海指挥舱.exe")
            start.Environment["BEYOND_SPEECH_HOST"] = exe;
        return start;
    }

    static readonly object panelLaunchGate = new();
    static Process startingPanel;
    static long panelLaunchTime;
    static bool StartSignalPanel()
    {
        lock (panelLaunchGate)
        {
            try
            {
                if (startingPanel != null && !startingPanel.HasExited &&
                    Environment.TickCount64 - panelLaunchTime < 25000) return true;
                startingPanel?.Dispose();
                startingPanel = null;
                string directory = Path.Combine(ROOT, "Signal-web");
                if (File.Exists(Path.Combine(directory, "panel.html")))
                {
                    panelReads.Invalidate();
                    panelProbes.Invalidate();
                    startingPanel = Process.Start(PanelStartInfo(directory));
                    panelLaunchTime = Environment.TickCount64;
                    if (startingPanel != null) return true;
                }
            }
            catch (Exception e) { log("panel start", e.Message); }
            try
            {
                string folder = Path.Combine(ROOT, "Signal-web");
                string legacy = Path.Combine(folder, "start-hidden.vbs");
                if (!File.Exists(legacy)) return false;
                using var launcher = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "wscript.exe"))
                {
                    ArgumentList = { legacy }, WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true
                });
                return launcher != null;
            }
            catch (Exception e) { log("panel fallback", e.Message); return false; }
        }
    }

    static string adsListError = "";   // R67 C#：读环境列表失败的原因（“添加已有 ADS 环境”里照实说，不再一律说“都加进来了”）
    static async Task loadAdsList()
    {
        adsList = new List<JsonObject>();
        adsListError = "";
        if (!engines.ads) return;
        try
        {
            adsList = ReadAdsList(await ads("/api/v1/user/list", Q(("page", "1"), ("page_size", "100"))));
            log("ads list", adsList.Count, "environments");
        }
        catch (Exception e) { adsListError = e.Message; log("ads list", e.Message); return; }
        syncAdsWorkspaces();
    }

    // 列表中的缺项不能过滤后当成完整的短页，否则现有环境会被误删，监听器还会误认出新环境。
    static List<JsonObject> ReadAdsList(JsonNode data)
    {
        const string error = "AdsPower 环境列表格式异常，请重试。";
        if (J.Get(data, "list") is not JsonArray list) throw new InvalidDataException(error);
        var rows = new List<JsonObject>();
        var ids = new HashSet<string>();
        foreach (var row in list)
        {
            var id = J.Get(row, "user_id");
            if (row is not JsonObject obj || (!J.IsStr(id) && !J.IsNum(id)) ||
                string.IsNullOrWhiteSpace(adsUserId(row)) || !ids.Add(adsUserId(row)))
                throw new InvalidDataException(error);
            rows.Add(obj);
        }
        return rows;
    }

    static string adsUserId(JsonNode r) => J.Str(J.Get(r, "user_id"));
    static string adsSerial(JsonNode r) => J.Get(r, "serial_number") == null ? "" : J.Str(J.Get(r, "serial_number"));

    // 左侧只显示用户自己加进来的 ADS 环境；名称、编号、顺序跟 AdsPower 同步，AdsPower 里删掉的也去掉
    static void syncAdsWorkspaces()
    {
        if (adsList.Count == 0) return;
        var order = new Dictionary<string, int>(adsList.Count);
        for (int i = 0; i < adsList.Count; i++) order.Add(adsUserId(adsList[i]), i);
        // 满页无法确认后续环境已删除。短页也要保留启动中和尚未停靠的窗口。
        bool changed = adsList.Count < 100 && config.adsWorkspaces.RemoveAll(a =>
            !order.ContainsKey(a.userId) && !adsOpening.ContainsKey(a.userId) &&
            !tabs.Concat(pending).Any(t => t.key == "ads:" + a.userId)) > 0;
        config.adsWorkspaces = config.adsWorkspaces.OrderBy(w => order.GetValueOrDefault(w.userId, -1)).ToList();
        foreach (var w in config.adsWorkspaces)
        {
            if (!order.TryGetValue(w.userId, out int index)) continue;
            var r = adsList[index];
            string name = J.S(r, "name"), serial = adsSerial(r);
            if (name != w.name || serial != w.serial) { w.name = name; w.serial = serial; changed = true; }
        }
        if (changed) saveConfig();
    }
}

// 进程优先级（照 background-saver.js 里的 setPriority）
internal static class ProcNative
{
    [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern bool SetPriorityClass(nint h, uint cls);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern uint GetPriorityClass(nint h);
    public static bool SetPriority(uint pid, uint cls)
    {
        nint h = W.OpenProcess(W.PROCESS_SET_INFORMATION | W.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == 0) return false;
        try { return SetPriorityClass(h, cls); } finally { W.CloseHandle(h); }
    }
    // R66：直接读系统的 TCP 端口表（照 background-saver.js 的 tcpListeners）
    [System.Runtime.InteropServices.DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable(nint table, ref int size, bool order, int af, int cls, uint reserved);
    public static List<(int state, int port, uint pid)> TcpListeners()
    {
        int size = 0;
        GetExtendedTcpTable(0, ref size, false, 2 /*AF_INET*/, 5 /*TCP_TABLE_OWNER_PID_ALL*/, 0);
        for (int attempt = 0; attempt < 3; attempt++)
        {
            nint buf = System.Runtime.InteropServices.Marshal.AllocHGlobal(size + 4096);
            try
            {
                int sz = size + 4096;
                uint r = GetExtendedTcpTable(buf, ref sz, false, 2, 5, 0);
                if (r == 122 /*ERROR_INSUFFICIENT_BUFFER*/) { size = sz; continue; }
                if (r != 0) return null;
                int n = System.Runtime.InteropServices.Marshal.ReadInt32(buf);
                var list = new List<(int, int, uint)>(n);
                for (int i = 0; i < n; i++)
                {
                    nint row = buf + 4 + i * 24;
                    int state = System.Runtime.InteropServices.Marshal.ReadInt32(row);
                    uint lp = (uint)System.Runtime.InteropServices.Marshal.ReadInt32(row + 8);
                    int port = (int)(((lp & 0xff) << 8) | ((lp >> 8) & 0xff));
                    uint pid = (uint)System.Runtime.InteropServices.Marshal.ReadInt32(row + 20);
                    list.Add((state, port, pid));
                }
                return list;
            }
            finally { System.Runtime.InteropServices.Marshal.FreeHGlobal(buf); }
        }
        return null;
    }

    public static uint GetPriority(uint pid)
    {
        nint h = W.OpenProcess(W.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == 0) return 0;
        try { return GetPriorityClass(h); } finally { W.CloseHandle(h); }
    }
}
