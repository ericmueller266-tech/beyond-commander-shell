using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 比特浏览器（BitBrowser）：本地接口 + 客户端（找程序、看进程、确认环境已关闭）。照 bit-browser.js
// 本地接口：全部 POST JSON，返回 { success: true, data } 或 { success: false, msg }。
// 地址以客户端“设置 → 本地 API”里显示的为准，常见默认 http://127.0.0.1:54345。
internal sealed class BitError : Exception
{
    public readonly string bitMsg;
    public BitError(string msg) : base("比特浏览器：" + msg) { bitMsg = msg; }
}

internal sealed class BitProfile { public string id = "", name = "", seq = "", remark = "", group = ""; }
internal sealed class BitCreated { public string id = "", seq = "", name = "", remark = ""; }

internal sealed class BitBrowser
{
    public const string DEFAULT_URL = "http://127.0.0.1:54345";
    static readonly HttpClient http = new(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(2) }) { Timeout = Timeout.InfiniteTimeSpan, MaxResponseContentBufferSize=32*1024*1024 };

    readonly Func<Config> getConfig;
    readonly Action<object[]> log;
    readonly Func<Task<List<(uint pid, string name)>>> processes;
    string baseUrl = "";
    public string Base => baseUrl;

    public BitBrowser(Func<Config> getConfig, Action<object[]> log, Func<Task<List<(uint pid, string name)>>> processes)
    { this.getConfig = getConfig; this.log = log; this.processes = processes; }

    public static string normalizeUrl(string u)
    {
        string s = Regex.Replace((u ?? "").Trim(), "/+$", "");
        if (s == "") return "";
        if (Regex.IsMatch(s, "^[0-9]{2,5}$")) s = "127.0.0.1:" + s;
        return Core.loopbackBase(s.Contains("://") ? s : "http://" + s);
    }

    async Task<JsonNode> post(string url, string p, object body, int timeout)
    {
        using var cts = new CancellationTokenSource(timeout);
        using var req = new HttpRequestMessage(HttpMethod.Post, url + p);
        string key = (getConfig().bitKey ?? "").Trim();
        if (key != "") { req.Headers.TryAddWithoutValidation("x-api-key", key); req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + key); }   // 开了 API Key 的客户端
        req.Content = new StringContent(J.Stringify(body ?? new { }), Encoding.UTF8);
        req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        HttpResponseMessage res;
        try { res = await http.SendAsync(req, cts.Token); }
        catch (OperationCanceledException) { throw new TimeoutException("比特浏览器接口超时（" + timeout + " 毫秒）"); }
        using (res)
        {
            if (!res.IsSuccessStatusCode) throw new Exception($"比特浏览器 HTTP 请求失败（{(int)res.StatusCode}），操作结果未确认，请检查客户端。");
            JsonNode data;
            try { data = JsonNode.Parse(await res.Content.ReadAsStringAsync(cts.Token)); } catch { throw new Exception("比特浏览器响应格式无效，操作结果未确认。"); }
            // 只有明确的业务拒绝才允许 openBit 降级重试，回执缺失时原启动可能已经生效。
            var success = J.Get(data, "success");
            if (J.IsFalse(success))
            {
                var m = J.Get(data, "msg");
                string msg = J.IsStr(m) && J.Str(m).Trim() != "" ? Js.Slice(J.Str(m).Trim(), 0, 160) : "接口返回失败";
                throw new BitError(msg);
            }
            if (!J.IsTrue(success)) throw new Exception("比特浏览器响应格式无效，操作结果未确认。");
            return J.Get(data, "data");
        }
    }

    // 出错一律放进返回的 Task 里（照 async function：调用的地方 .catch 得到）
    public async Task<JsonNode> request(string p, object body = null, int timeout = 20000)
    {
        if (baseUrl == "") throw new Exception("比特浏览器本地接口没连上：请确认客户端已打开并登录、本地 API 已开启。");
        return await post(baseUrl, p, body, timeout);
    }

    // 找本地接口：先试设置里填的地址，再试默认地址。/health 不认就用 /browser/list 试一下。
    public async Task<bool> find()
    {
        var cands = new[] { getConfig().bitUrl, DEFAULT_URL }.Select(normalizeUrl).Where(s => s != "").Distinct().ToList();
        foreach (var u in cands)
        {
            try { await post(u, "/health", new { }, 2500); baseUrl = u; return true; }
            catch
            {
                try { await post(u, "/browser/list", new { page = 0, pageSize = 1 }, 2500); baseUrl = u; return true; }
                catch (Exception e2) { log(new object[] { "bit api not ready", u, e2.Message }); }
            }
        }
        baseUrl = ""; return false;
    }

    public Task<(List<BitProfile> profiles, bool complete)> listAll() =>
        ReadProfiles(page => request("/browser/list", new { page, pageSize = 100 }, 20000));

    // 旧版可省略总数，此时用短页确认末页。达到读取上限、分页重复或数量矛盾时，
    // 已取得的环境仍供选择，但不能据此移除左侧已有的环境。
    internal static async Task<(List<BitProfile> profiles, bool complete)> ReadProfiles(Func<int, Task<JsonNode>> readPage)
    {
        var profiles = new List<BitProfile>();
        var ids = new HashSet<string>();
        double? total = null;
        for (int page = 0; page < 50; page++)
        {
            var data = await readPage(page);
            if (J.Get(data, "list") is not JsonArray list)
                throw new InvalidDataException("比特浏览器环境列表格式异常，请重试。");
            bool valid = list.Count <= 100;
            foreach (var row in list)
            {
                var id = J.Get(row, "id");
                var profile = profileOf(row);
                if ((!J.IsStr(id) && !J.IsNum(id)) || string.IsNullOrWhiteSpace(profile.id) || !ids.Add(profile.id))
                    valid = false;
                else profiles.Add(profile);
            }
            if (J.Get(data, "totalNum") is {} count)
            {
                double n = J.Num(count);
                if ((!J.IsNum(count) && !J.IsStr(count)) || !double.IsInteger(n) || n < profiles.Count ||
                    (total != null && total != n)) valid = false;
                total = n;
            }
            if (!valid) return (profiles, false);
            if (profiles.Count == total) return (profiles, true);
            if (list.Count < 100) return (profiles, total == null);
        }
        return (profiles, false);
    }

    public static BitProfile profileOf(JsonNode r) => new() { id = J.S(r, "id"), name = J.S(r, "name"), seq = J.Str(J.Get(r, "seq")) ?? "", remark = J.S(r, "remark"), group = J.S(r, "groupName") };

    // 打开：queue 让客户端自己排队（同时开好几个不会报并发错误）；返回 { ws, http, pid, seq, name, ... }
    public Task<JsonNode> open(string id, IEnumerable<string> args) => request("/browser/open", new { id = id ?? "", queue = true, args = (args ?? Enumerable.Empty<string>()).ToArray() }, 120000);

    public Task<JsonNode> close(string id) => request("/browser/close", new { id = id ?? "" }, 30000);

    // 新建环境：名称、备注，可选代理（不填就是不使用代理）；指纹交给比特浏览器按默认随机生成
    public async Task<BitCreated> create(string name, string remark, JsonNode proxy)
    {
        string n = Js.Slice((name ?? "").Trim(), 0, 60);
        if (n == "") throw new Exception("环境名称不能为空。");
        var body = new JsonObject { ["name"] = n, ["remark"] = Js.Slice(remark ?? "", 0, 200), ["proxyMethod"] = 2, ["proxyType"] = "noproxy", ["host"] = "", ["port"] = "", ["proxyUserName"] = "", ["proxyPassword"] = "", ["browserFingerPrint"] = new JsonObject() };
        string ptype = J.S(proxy, "type");
        if (proxy is JsonObject && ptype != "" && ptype != "noproxy")
        {
            string type = ptype.ToLowerInvariant();
            if (!(type is "http" or "https" or "socks5" or "ssh")) throw new Exception("代理类型只支持 HTTP、HTTPS、SOCKS5、SSH。");
            string host = J.S(proxy, "host").Trim(), port = J.S(proxy, "port").Trim();
            if (host == "" || !Regex.IsMatch(port, @"^\d{1,5}$") || int.Parse(port) < 1 || int.Parse(port) > 65535) throw new Exception("代理地址或端口不正确。");
            body["proxyType"] = type; body["host"] = host; body["port"] = port; body["proxyUserName"] = J.S(proxy, "user"); body["proxyPassword"] = J.S(proxy, "pass");
        }
        var d = await request("/browser/update", body, 30000);
        string id = J.IsStr(d) ? J.Str(d) : (J.Truthy(J.Get(d, "id")) ? J.Str(J.Get(d, "id")) : J.S(d, "browserId"));
        if (string.IsNullOrEmpty(id)) throw new Exception("比特浏览器：创建结果里没有环境编号，结果未确认，请到比特浏览器里查看。");
        return new BitCreated { id = id, seq = J.Str(J.Get(d, "seq")) ?? "", name = n, remark = J.Str(body["remark"]) };
    }

    // 还在运行的环境：返回 { 环境ID: 进程号 }
    public async Task<JsonObject> alivePids(IEnumerable<string> ids, int timeoutMs = 10000)
    {
        var d = await request("/browser/pids/alive", new { ids = ids.ToArray() }, timeoutMs);
        return d as JsonObject ?? new JsonObject();
    }

    // 退出前确认这些环境都已关闭（比特浏览器关环境时要保存 Cookie / 登录状态）。查询出错 = 不确定，返回 false：调用方此时不能强制结束客户端。
    public async Task<bool> waitClosed(IEnumerable<string> ids, int limitMs = 15000)
    {
        var want = ids.Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
        if (want.Count == 0) return true;
        if (baseUrl == "") { log(new object[] { "bit envs state unknown", string.Join(",", want), "api unavailable" }); return false; }
        long until = Js.Now + limitMs;
        while (Js.Now < until)
        {
            JsonObject alive;
            try { alive = await alivePids(want, (int)Math.Clamp(until - Js.Now, 1, 10000)); } catch (Exception e) { log(new object[] { "bit envs state unknown", string.Join(",", want), e.Message }); return false; }
            var left = want.Where(id => J.N0(alive, id) > 0).ToList();
            if (left.Count == 0) return true;
            await Task.Delay((int)Math.Clamp(until - Js.Now, 1, 800));
        }
        log(new object[] { "bit envs still closing", string.Join(",", want) });
        return false;
    }

    // 客户端进程（主程序名 BitBrowser*.exe / 比特浏览器*.exe）。R66：指挥舱自己读进程列表（Unicode，中文程序名也认得出）
    static readonly Regex CLIENT_RE = new(@"^(bitbrowser|比特浏览器)[^\\/]*\.exe$", RegexOptions.IgnoreCase);
    public async Task<List<uint>> clientPids()
    {
        var rows = await processes();
        string exe = getConfig().bitExe, image = !string.IsNullOrEmpty(exe) ? Path.GetFileName(exe).ToLowerInvariant() : "";
        return rows.Where(r => image != "" ? string.Equals(r.name, image, StringComparison.OrdinalIgnoreCase) : CLIENT_RE.IsMatch(r.name)).Select(r => r.pid).Distinct().ToList();
    }

    // 找客户端程序：正在运行的 → 注册表卸载信息 → 常见安装位置
    public async Task<string> findExe()
    {
        var cfg = getConfig();
        if (!string.IsNullOrEmpty(cfg.bitExe) && Paths.Exists(cfg.bitExe)) return cfg.bitExe;
        string found = "";
        try
        {
            foreach (var r in await processes())
            {
                if (!Regex.IsMatch(r.name, "^(bitbrowser|比特浏览器)", RegexOptions.IgnoreCase)) continue;
                string img = W.ProcessImage(r.pid);
                if (img != "") { found = img; break; }
            }
        }
        catch (Exception e) { log(new object[] { "bit exe lookup", e.Message }); }
        if (found == "")
        {
            foreach (var (hive, view) in new[] { (Microsoft.Win32.RegistryHive.CurrentUser, Microsoft.Win32.RegistryView.Registry64), (Microsoft.Win32.RegistryHive.LocalMachine, Microsoft.Win32.RegistryView.Registry64), (Microsoft.Win32.RegistryHive.LocalMachine, Microsoft.Win32.RegistryView.Registry32) })
            {
                if (found != "") break;
                try
                {
                    using var bk = Microsoft.Win32.RegistryKey.OpenBaseKey(hive, view);
                    using var un = bk.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall");
                    if (un == null) continue;
                    foreach (var sub in un.GetSubKeyNames())
                    {
                        using var e = un.OpenSubKey(sub);
                        if (e?.GetValue("DisplayName") is not string dn || !(dn.Contains("BitBrowser", StringComparison.OrdinalIgnoreCase) || dn.Contains("比特浏览器"))) continue;
                        if (e.GetValue("DisplayIcon") is string icon)
                        {
                            string i = icon.Split(',')[0].Trim('"');
                            if (i.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !Regex.IsMatch(i, "uninst", RegexOptions.IgnoreCase) && File.Exists(i)) { found = i; break; }
                        }
                        if (e.GetValue("InstallLocation") is string loc && Directory.Exists(loc))
                        {
                            var f = Directory.EnumerateFiles(loc, "*.exe").FirstOrDefault(x => Regex.IsMatch(Path.GetFileName(x), "^(BitBrowser|比特浏览器)") && !Regex.IsMatch(Path.GetFileName(x), "uninst", RegexOptions.IgnoreCase));
                            if (f != null) { found = f; break; }
                        }
                    }
                }
                catch { }
            }
        }
        string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        var bases = new[] { string.IsNullOrEmpty(local) ? null : Path.Combine(local, "Programs"), Environment.GetEnvironmentVariable("PROGRAMFILES"), Environment.GetEnvironmentVariable("PROGRAMFILES(X86)") }.Where(b => !string.IsNullOrEmpty(b));
        return new[] { found }.Concat(bases.SelectMany(b => new[] { Path.Combine(b, "BitBrowser", "BitBrowser.exe"), Path.Combine(b, "比特浏览器", "比特浏览器.exe") }))
            .FirstOrDefault(f => !string.IsNullOrEmpty(f) && f.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !Regex.IsMatch(f, "uninst", RegexOptions.IgnoreCase) && Paths.Exists(f)) ?? "";
    }
}
