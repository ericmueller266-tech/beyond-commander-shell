using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 496~800 行：引擎（Chrome / AdsPower / 比特 / Signal 状态）、腾讯混元、ADS 接口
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

    static string loopbackBase(string value)
    {
        try
        {
            var u = new Uri(value.TrimEnd('/'));
            if (u.Scheme != Uri.UriSchemeHttp || u.UserInfo.Length != 0) return "";
            string h = u.Host.ToLowerInvariant();
            return h is "127.0.0.1" or "localhost" or "::1" ? u.GetLeftPart(UriPartial.Authority) : "";
        }
        catch { return ""; }
    }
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
        if (data == null || !J.IsNum(code) || J.Num(code) != 0)
            throw new Exception("AdsPower 接口返回错误（code=" + (J.IsNum(code) && J.Num(code) == Math.Floor(J.Num(code)) ? Js.Num(J.Num(code)) : "invalid") + "），请检查客户端。");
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

    // ------------------------------------------------------------ R38：腾讯混元本地翻译模型（可选）
    static string HY_DIR => Path.Combine(ROOT, "LocalHY");
    static string HY_RUNTIME => Path.Combine(HY_DIR, "runtime");
    const int HY_PORT = 8991;
    // 模型精度：新装下 8 位（Q8_0，约 1.9 GB，比以前的 4 位准）。以前装了 4 位的继续用 4 位，点「腾讯混元」可以升级到 8 位
    const string HY_Q8 = "Hy-MT2-1.8B-Q8_0.gguf", HY_Q4 = "Hy-MT2-1.8B-Q4_K_M.gguf";
    const long HY_Q8_MIN = 1500L * 1024 * 1024, HY_Q4_MIN = 900L * 1024 * 1024;
    static bool hyFileOk(string file, long min) { try { return new FileInfo(Path.Combine(HY_DIR, file)).Length >= min; } catch { return false; } }
    static string HY_MODEL_FILE => hyFileOk(HY_Q8, HY_Q8_MIN) || !hyFileOk(HY_Q4, HY_Q4_MIN) ? HY_Q8 : HY_Q4;
    static string HY_MODEL => Path.Combine(HY_DIR, HY_MODEL_FILE);
    static long HY_MODEL_MIN => HY_MODEL_FILE == HY_Q8 ? HY_Q8_MIN : HY_Q4_MIN;
    static string[] hyModelUrls(string file) => new[] { "https://huggingface.co", "https://hf-mirror.com" }.Select(h => $"{h}/tencent/Hy-MT2-1.8B-GGUF/resolve/main/{file}?download=true").ToArray();
    static int hyPrecision() => hyFileOk(HY_Q8, HY_Q8_MIN) ? 8 : hyFileOk(HY_Q4, HY_Q4_MIN) ? 4 : 0;
    const string HY_RELEASE_API = "https://api.github.com/repos/ggml-org/llama.cpp/releases/latest";
    sealed class HyState { public bool installed, running, busy, starting, needRuntime, removing; public string step = "", error = ""; public long done, total, pushAt; public Process child; public CancellationTokenSource abort; public int lowered; }
    static readonly HyState hy = new();

    static string hyExe()
    {
        const string want = "llama-server.exe";
        string look(string dir, int depth)
        {
            DirectoryInfo di; FileSystemInfo[] list;
            try { di = new DirectoryInfo(dir); list = di.GetFileSystemInfos(); } catch { return ""; }
            var hit = list.FirstOrDefault(d => d is FileInfo && d.Name.ToLowerInvariant() == want); if (hit != null) return hit.FullName;
            if (depth > 0) foreach (var d in list) if (d is DirectoryInfo) { var r = look(d.FullName, depth - 1); if (r != "") return r; }
            return "";
        }
        return look(HY_RUNTIME, 3);
    }

    // R39：运行程序去哪下：GitHub 接口 → 发布页“最新版”跳转读版本号 → 一个已知版本
    const string HY_RELEASES = "https://github.com/ggml-org/llama.cpp/releases", HY_PINNED_TAG = "b9196";
    static string hyRuntimeUrl(string tag) => $"{HY_RELEASES}/download/{tag}/llama-{tag}-bin-win-cpu-x64.zip";

    static async Task<List<string>> hyRuntimeUrls()
    {
        var urls = new List<string>(); var why = new List<string>();
        try
        {
            var res = await fetch(HY_RELEASE_API, timeoutMs: 30000, headers: new() { ["Accept"] = "application/vnd.github+json", ["User-Agent"] = "BeyondCommander" }, net: true, ct: hy.abort.Token);
            if (!res.ok) why.Add("接口返回 " + res.status + (res.status == 403 || res.status == 429 ? "（查询次数用完）" : ""));
            else
            {
                var rel = J.Parse(res.body);
                var asset = J.Items(J.Get(rel, "assets")).FirstOrDefault(a => { string n = J.S(a, "name"); return Regex.IsMatch(n, @"\.zip$", RegexOptions.IgnoreCase) && Regex.IsMatch(n, "win", RegexOptions.IgnoreCase) && Regex.IsMatch(n, "cpu", RegexOptions.IgnoreCase) && Regex.IsMatch(n, "x64", RegexOptions.IgnoreCase) && !Regex.IsMatch(n, "arm", RegexOptions.IgnoreCase); });
                string dl = J.S(asset, "browser_download_url");
                if (asset != null && Regex.IsMatch(dl, @"^https://github\.com/")) urls.Add(dl); else why.Add("最新版里没有 win-cpu-x64 的压缩包");
            }
        }
        catch (Exception e) { if (hy.abort.IsCancellationRequested) throw new Exception("已取消"); why.Add("接口连不上（" + Js.Slice(Friendly.Why(e), 0, 80) + "）"); }
        if (urls.Count == 0)
        {
            try
            {
                var res = await fetch(HY_RELEASES + "/latest", timeoutMs: 30000, headers: new() { ["User-Agent"] = "BeyondCommander" }, net: true, ct: hy.abort.Token);
                var m = Regex.Match(res.url ?? "", @"/releases/tag/(b\d{3,6})(?:$|[?#/])");
                if (m.Success) urls.Add(hyRuntimeUrl(m.Groups[1].Value)); else why.Add("发布页没读出版本号");
            }
            catch (Exception e) { if (hy.abort.IsCancellationRequested) throw new Exception("已取消"); why.Add("发布页连不上（" + Js.Slice(Friendly.Why(e), 0, 80) + "）"); }
        }
        if (why.Count > 0) log("hy runtime lookup", string.Join("; ", why), "candidates", urls.Count);
        if (!urls.Contains(hyRuntimeUrl(HY_PINNED_TAG))) urls.Add(hyRuntimeUrl(HY_PINNED_TAG));
        return urls;
    }

    static bool hyModelOk() { try { return new FileInfo(HY_MODEL).Length >= HY_MODEL_MIN; } catch { return false; } }

    static object hyState() => new
    {
        needRuntime = hy.needRuntime, installed = hy.installed, running = hy.running, busy = hy.busy, starting = hy.starting, step = hy.step,
        pct = hy.total > 0 ? Math.Min(100, (int)Math.Floor(hy.done * 100.0 / hy.total)) : 0, mb = (long)Math.Round(hy.done / 1048576.0), error = hy.error, dir = HY_DIR,
        bits = hyPrecision(),
    };

    static void hyCheckGguf(string file)
    {
        var head = new byte[4];
        using (var f = File.OpenRead(file)) f.ReadExactly(head, 0, 4);
        if (Encoding.Latin1.GetString(head) != "GGUF") { File.Delete(file); throw new Exception("下载到的不是模型文件"); }
    }

    // 以前装的 4 位 → 8 位：先在旁边下好、校验（这期间照常用 4 位翻译），再停掉、换上 8 位、删掉 4 位、重新启动
    static async Task<object> hyUpgrade()
    {
        if (hy.busy || hyPrecision() != 4) return hyState();
        hy.busy = true; hy.error = ""; hy.abort = new CancellationTokenSource(); hyPush(true);
        try
        {
            string q8 = Path.Combine(HY_DIR, HY_Q8);
            await hyDownload(hyModelUrls(HY_Q8), q8, "下载 8 位模型（约 1.9 GB）", HY_Q8_MIN);
            hyCheckGguf(q8);
            log("hy upgraded", HY_Q8, new FileInfo(q8).Length);
            hyStop(); await sleep(800);
            for (int i = 0; i < 6; i++) { try { File.Delete(Path.Combine(HY_DIR, HY_Q4)); break; } catch { await sleep(300); } }
            hy.step = ""; toast("腾讯混元已换成 8 位模型，正在重新启动。", "ok");
            Js.Fire(hyStart());
        }
        catch (Exception e)
        {
            hy.error = e.Message == "已取消" ? "" : Js.Slice(Friendly.Why(e), 0, 200); hy.step = "";
            log("hy upgrade", e.Message);
            if (e.Message != "已取消") toast("8 位模型没下载成功：" + hy.error + "。现在继续用原来的 4 位模型，可以稍后再试。", "warn");
        }
        finally { hy.busy = false; hy.abort = null; hyPush(true); }
        return hyState();
    }

    static void hyPush(bool force = false) { long now = Now; if (!force && now - hy.pushAt < 700) return; hy.pushAt = now; try { push(); } catch { } }

    static async Task hyDownload(IEnumerable<string> urls, string dest, string label, long minBytes)
    {
        Exception last = new Exception("下载失败");
        foreach (var url in urls)
        {
            string part = dest + ".part";
            try
            {
                hy.step = label; hy.done = 0; hy.total = 0; hyPush(true);
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                using var res = await Task.Run(() => httpNet.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, hy.abort.Token));
                if (!res.IsSuccessStatusCode) throw new Exception("服务器返回 " + (int)res.StatusCode);
                hy.total = res.Content.Headers.ContentLength ?? 0;
                await using (var output = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, true))
                await using (var input = await res.Content.ReadAsStreamAsync(hy.abort.Token))
                {
                    var buf = new byte[1 << 16];
                    while (true)
                    {
                        int n = await input.ReadAsync(buf, hy.abort.Token);
                        if (n <= 0) break;
                        await output.WriteAsync(buf.AsMemory(0, n), hy.abort.Token);
                        hy.done += n; hyPush();
                    }
                }
                if (hy.done < minBytes || (hy.total > 0 && hy.done != hy.total)) throw new Exception("文件没下完整");
                File.Move(part, dest, true); return;
            }
            catch (Exception e)
            {
                try { File.Delete(part); } catch { }
                if (hy.abort.IsCancellationRequested) throw new Exception("已取消");
                last = e; string host = ""; try { host = new Uri(url).Host; } catch { }
                log("hy download failed", label, host, e.Message);
            }
        }
        throw last;
    }

    static async Task<object> hyInstall()
    {
        if (hy.busy) return hyState();
        hy.busy = true; hy.error = ""; hy.abort = new CancellationTokenSource(); hyPush(true);
        try
        {
            Directory.CreateDirectory(HY_RUNTIME);
            if (hyExe() == "")
            {
                hy.step = "查找运行程序"; hyPush(true);
                string zip = Path.Combine(HY_DIR, "runtime.zip"); var urls = await hyRuntimeUrls();
                await hyDownload(urls, zip, "下载运行程序", 1024 * 1024);
                hy.step = "解压运行程序"; hyPush(true);
                await Task.Run(() => ZipFile.ExtractToDirectory(zip, HY_RUNTIME, true));
                try { File.Delete(zip); } catch { }
                if (hyExe() == "") throw new Exception("运行程序解压后没找到 llama-server.exe");
                log("hy runtime ready", Path.GetFileName(Path.GetDirectoryName(hyExe())));
            }
            if (!hyModelOk())
            {
                string q8 = Path.Combine(HY_DIR, HY_Q8);
                await hyDownload(hyModelUrls(HY_Q8), q8, "下载模型（约 1.9 GB）", HY_Q8_MIN);
                hyCheckGguf(q8);
                log("hy model ready", HY_Q8, new FileInfo(q8).Length);
            }
            hy.installed = true; hy.step = ""; toast("腾讯混元翻译模型已下载好，正在启动。", "ok");
            Js.Fire(hyStart());
        }
        catch (Exception e)
        {
            hy.error = e.Message == "已取消" ? "" : Js.Slice(Friendly.Why(e), 0, 200); hy.step = "";
            log("hy install", e.Message);
            if (e.Message != "已取消") toast("腾讯混元没下载成功：" + hy.error + "。可以再点一次；多半是这台电脑的网络到不了下载站。", "warn");
        }
        finally { hy.busy = false; hy.abort = null; hyPush(true); }
        return hyState();
    }

    static object hyCancel() { try { hy.abort?.Cancel(); } catch { } return hyState(); }

    // R61：llama-server 要用微软 VC++ 运行库，很多电脑没装：启动前先看系统里有没有这几个文件
    static readonly string[] HY_RUNTIME_DLLS = { "vcruntime140.dll", "msvcp140.dll" };
    static List<string> hyRuntimeMissing()
    {
        string sys = Path.Combine(Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows", "System32"), exe = hyExe(), local = exe != "" ? Path.GetDirectoryName(exe) : "";
        return HY_RUNTIME_DLLS.Where(f => !File.Exists(Path.Combine(sys, f)) && !(local != "" && File.Exists(Path.Combine(local, f)))).ToList();
    }

    static async Task<object> hyInstallRuntime()
    {
        if (hy.busy) return hyState();
        hy.busy = true; hy.error = ""; hy.abort = new CancellationTokenSource(); hyPush(true);
        try
        {
            Directory.CreateDirectory(HY_DIR);
            string file = Path.Combine(HY_DIR, "vc_redist.x64.exe");
            await hyDownload(new[] { MsRuntime.VcRedistUrl }, file, "下载微软运行库", 5 * 1048576);
            int code;
            // 要用管理员权限运行：先拿住文件（只许读）并核对微软签名，核对完到运行结束文件不能被换掉
            using (var hold = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (!MsRuntime.IsMicrosoftSigned(file, out var why)) throw new Exception("微软安装器签名核对没通过（" + why + "）");
                hy.step = "安装微软运行库（请在弹出的窗口里点“是”）"; hyPush(true);
                try
                {
                    using var p = Process.Start(new ProcessStartInfo { FileName = file, Arguments = "/install /passive /norestart", UseShellExecute = true, Verb = "runas" });
                    await p.WaitForExitAsync();
                    code = p.ExitCode;
                }
                catch (System.ComponentModel.Win32Exception) { code = 1; }
                catch { code = -1; }
            }
            log("hy runtime install", code);
            try { File.Delete(file); } catch { }
            if (hyRuntimeMissing().Count > 0) throw new Exception(code == 1 || code == -1 ? "没装上（管理员确认被取消了？）" : "安装程序结束了（" + code + "），但运行库还是没有");
            hy.needRuntime = false; hy.step = ""; toast("微软运行库装好了，正在启动腾讯混元。", "ok");
            hy.busy = false; hy.abort = null; Js.Fire(hyStart());
        }
        catch (Exception e)
        {
            hy.error = e.Message == "已取消" ? "" : "运行库没装上：" + Js.Slice(Friendly.Why(e), 0, 160); hy.step = "";
            if (hy.error != "") toast(hy.error + "。也可以自己在微软官网搜“VC++ 运行库 x64”下载安装。", "warn");
        }
        finally { hy.busy = false; hy.abort = null; hyPush(true); }
        return hyState();
    }

    // server.log 只能有一个写入口：模型运行时由 hyLogStream 写（模型输出也走它），
    // 否则另开一个只读共享的句柄会因为文件已被写入而失败，“hy health timeout”这类诊断就丢了
    static readonly object hyLogGate = new();
    static FileStream hyLogStream;

    static void hyLaunchLog(string message)
    {
        var bytes = Encoding.UTF8.GetBytes(DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") + " " + message + Environment.NewLine);
        try
        {
            lock (hyLogGate)
            {
                if (hyLogStream != null) { hyLogStream.Write(bytes); hyLogStream.Flush(); return; }
                using var file = new FileStream(Path.Combine(HY_DIR, "server.log"), FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
                file.Write(bytes);
            }
        }
        catch (Exception e) { log("hy log unavailable", e.GetType().Name); }
    }

    static async Task hyStart()
    {
        hy.installed = hyExe() != "" && hyModelOk();
        if (!hy.installed || hy.child != null || hy.starting || quitting) return;
        {
            var miss = hyRuntimeMissing();
            if (miss.Count > 0) { hyLaunchLog("hy runtime missing " + string.Join(",", miss)); hy.needRuntime = true; hy.error = "这台电脑缺少微软 VC++ 运行库（" + string.Join("、", miss) + "），腾讯混元启动不了。点“腾讯混元”可以一键安装"; log("hy runtime missing", miss.Count); hyPush(true); return; }
            hy.needRuntime = false;
        }
        hy.starting = true;
        try
        {
            if (await portOpen(HY_PORT))
            {
                var health = await fetch($"http://127.0.0.1:{HY_PORT}/health", timeoutMs: 1500);
                hy.running = health.ok && J.S(J.Parse(health.body), "status") == "ok";
                hy.error = hy.running ? "" : "8991 端口已占用，模型健康检查未通过";
                hyLaunchLog(hy.running ? "hy ready" : "hy port busy");
                hy.starting = false; hyPush(true); return;
            }
        }
        catch (Exception e) { hy.starting = false; hy.error = "模型健康检查失败：" + Friendly.Why(e); hyLaunchLog("hy health failed"); hyPush(true); return; }
        string exe = hyExe(); hy.starting = true; hy.error = "";
        int threads = Math.Max(2, Math.Min(4, Environment.ProcessorCount / 2));
        // R62：路径里有中文时 llama-server 读命令行会乱码：改成从程序所在目录出发的相对路径
        string exeDir = Path.GetDirectoryName(exe);
        string hyCwd = exeDir, modelArg = Path.GetRelativePath(exeDir, HY_MODEL);
        if (string.IsNullOrEmpty(modelArg) || Paths.NON_ASCII.IsMatch(modelArg) || Path.IsPathRooted(modelArg)) { hyCwd = HY_DIR; modelArg = HY_MODEL_FILE; }
        var args = new[] { "-m", modelArg, "-c", "8192", "-np", "2", "--host", "127.0.0.1", "--port", HY_PORT.ToString(), "--jinja", "--temp", "0.7", "--top-p", "0.6", "--top-k", "20", "--repeat-penalty", "1.05", "-t", threads.ToString() };
        Process child;
        try { var path = Path.Combine(HY_DIR, "server.log"); if (File.Exists(path) && new FileInfo(path).Length > 2 * 1024 * 1024) File.Move(path, path + ".1", true); } catch (IOException) { }
        hyLaunchLog("hy starting");
        try
        {
            var psi = new ProcessStartInfo { FileName = exe, WorkingDirectory = hyCwd, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = false };
            foreach (var a in args) psi.ArgumentList.Add(a);
            child = Process.Start(psi);
            if (child == null) throw new Exception("进程没有启动");
        }
        catch (Exception e) { hy.starting = false; hy.error = "启动不了：" + e.Message; hyLaunchLog("hy start failed " + e.HResult); log("hy start", e.Message); hyPush(true); return; }
        FileStream logFile = null;
        try { logFile = new FileStream(Path.Combine(HY_DIR, "server.log"), FileMode.Append, FileAccess.Write, FileShare.ReadWrite); }
        catch (Exception e) { log("hy log unavailable", e.GetType().Name); }
        lock (hyLogGate) hyLogStream = logFile;   // 旧句柄（如有）由它自己那次 observeExit 关掉
        var gate = hyLogGate;
        async Task pump(StreamReader reader)
        {
            var buffer = new char[4096];
            try
            {
                int count;
                while ((count = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0)
                {
                    if (logFile == null) continue;
                    var bytes = Encoding.UTF8.GetBytes(buffer, 0, count);
                    lock (gate) { logFile.Write(bytes); logFile.Flush(); }
                }
            }
            catch (IOException) { }
        }
        var drained = Task.WhenAll(pump(child.StandardOutput), pump(child.StandardError));
        hy.child = child; log("hy starting", threads, "threads", Paths.NON_ASCII.IsMatch(HY_MODEL) ? "non-ascii-path" : "ascii-path");
        // R66：启动恢复窗口那一阵先让混元低一档，恢复完再调回普通
        if (restoringSession) { try { if (ProcNative.SetPriority((uint)child.Id, 0x4000 /* BELOW_NORMAL */)) { hy.lowered = child.Id; log("hy priority", "below-normal while restoring"); } } catch { } }
        async Task observeExit()
        {
            await child.WaitForExitAsync();
            try { await drained; }
            finally { lock (hyLogGate) { if (hyLogStream == logFile) hyLogStream = null; logFile?.Dispose(); } }
            uint exit = unchecked((uint)child.ExitCode);
            hyLaunchLog("hy exit " + exit);
            if (hy.child != child) return;
            hy.child = null;
            bool was = hy.running; hy.running = false; hy.starting = false;
            int code = 0; try { code = child.ExitCode; } catch { }
            if (!quitting && !hy.removing)
            {
                uint u = unchecked((uint)code);
                if (u == 0xC0000135 || u == 0xC0000142 || u == 0xC000007B) { hy.needRuntime = true; hy.error = "这台电脑缺少微软 VC++ 运行库，腾讯混元启动不了。点“腾讯混元”可以一键安装"; }
                else if (u == 0xC000001D) hy.error = "这台电脑的 CPU 太老，跑不了腾讯混元（可以继续用在线翻译）";
                else hy.error = was ? "模型服务退出了（" + u + "），重启指挥舱会再启动" : "模型服务没启动起来（" + u + "），原因在 LocalHY\\server.log 里";
                log("hy exit", u);
            }
            hyPush(true);
        }
        Js.Fire(observeExit());
        for (int i = 0; i < 90 && hy.child == child && !quitting; i++)   // 加载模型要几秒到几十秒
        {
            await sleep(1500);
            try { var r = await fetch($"http://127.0.0.1:{HY_PORT}/health", timeoutMs: 1200); if (hy.child == child && r.ok && J.S(J.Parse(r.body), "status") == "ok") { hy.running = true; hy.starting = false; log("hy ready"); hyPush(true); return; } } catch { }
        }
        if (hy.child == child && !quitting) { hy.error = "模型在等待时间内未就绪，请查看 LocalHY\\server.log"; hyLaunchLog("hy health timeout"); }
        if (hy.child == child) { hy.starting = false; hyPush(true); }
    }

    static void hyStop() { var c = hy.child; hy.child = null; hy.running = false; if (c != null) { try { c.Kill(); } catch { } } }
    static void hyRestorePriority()
    {
        int pid = hy.lowered; if (pid == 0) return; hy.lowered = 0;
        if (hy.child != null && hy.child.Id == pid) { try { ProcNative.SetPriority((uint)pid, 0x20 /* NORMAL */); log("hy priority", "normal"); } catch { } }
    }

    static async Task<object> hyRemove()
    {
        if (hy.busy) return hyState();
        hy.removing = true; hyStop(); await sleep(800);
        try
        {
            if (string.Equals(Path.GetDirectoryName(HY_DIR), ROOT, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(HY_DIR) == "LocalHY")
            {
                for (int i = 0; ; i++)
                {
                    try { if (Directory.Exists(HY_DIR)) Directory.Delete(HY_DIR, true); break; }
                    catch when (i < 5) { await sleep(300); }
                }
            }
        }
        catch (Exception e) { log("hy remove", e.Message); toast("没删干净（文件还被占用）：退出指挥舱后手动删掉 LocalHY 文件夹。", "warn"); }
        hy.removing = false; hy.installed = hyExe() != "" && hyModelOk(); hy.error = ""; hyPush(true);
        if (!hy.installed) toast("腾讯混元翻译模型已删除。", "ok");
        return hyState();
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
                if (File.Exists(Path.Combine(directory, "SignalPanel.ps1")))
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
            adsList = J.Items(J.Get(await ads("/api/v1/user/list", Q(("page", "1"), ("page_size", "100"))), "list")).OfType<JsonObject>().ToList();
            log("ads list", adsList.Count, "environments");
        }
        catch (Exception e) { adsListError = e.Message; log("ads list", e.Message); }
        syncAdsWorkspaces();
    }

    static string adsUserId(JsonNode r) => J.Str(J.Get(r, "user_id")) ?? "undefined";
    static string adsSerial(JsonNode r) => J.Get(r, "serial_number") == null ? "" : J.Str(J.Get(r, "serial_number"));

    // 左侧只显示用户自己加进来的 ADS 环境；名称、编号、顺序跟 AdsPower 同步，AdsPower 里删掉的也去掉
    static void syncAdsWorkspaces()
    {
        if (adsList.Count == 0) return;
        bool changed = false;
        if (adsList.Count < 100)
        {
            var ids = new HashSet<string>(adsList.Select(adsUserId));
            var keep = config.adsWorkspaces.Where(a => ids.Contains(a.userId) || tabs.Any(t => t.key == "ads:" + a.userId)).ToList();
            if (keep.Count != config.adsWorkspaces.Count) { config.adsWorkspaces = keep; changed = true; }
        }
        var order = new Dictionary<string, int>();
        for (int i = 0; i < adsList.Count; i++) order.TryAdd(adsUserId(adsList[i]), i);
        config.adsWorkspaces = config.adsWorkspaces.Select((a, i) => (a, i)).OrderBy(x => order.TryGetValue(x.a.userId, out var o) ? o : -1).ThenBy(x => x.i).Select(x => x.a).ToList();
        foreach (var w in config.adsWorkspaces)
        {
            var r = adsList.FirstOrDefault(x => adsUserId(x) == w.userId);
            if (r != null && (J.S(r, "name") != w.name || adsSerial(r) != w.serial)) { w.name = J.S(r, "name"); w.serial = adsSerial(r); changed = true; }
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
