using System.Diagnostics;
using System.Net.Http;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalPanel;

// 面板剩下的接口（照 build-523 SignalPanel.ps1 主循环、bt-workspaces.ps1、bt-audio-panel.ps1）：
// 面板页和图标、指挥舱工作台窗口绑定账号（/api/bt-workspace）、数据位置（/api/bt-data-locations）、
// 在线网页端列表（/api/bt-media-bridges）、统一翻译通道库（/api/bt-translation-library）、网页语音（/api/bt-web-audio）。
internal sealed partial class PanelApp
{
    public string PanelToken;

    // ---------------- 面板页和资源 ----------------

    static readonly Dictionary<string, string> AssetTypes = new(StringComparer.Ordinal)
    {
        ["bt-signal.html"] = "text/html; charset=utf-8", ["bt-signal.js"] = "text/javascript; charset=utf-8",
        ["bt-signal.css"] = "text/css; charset=utf-8", ["bt-logo.png"] = "image/png",
    };

    PanelReply Asset(string name)
    {
        if (!AssetTypes.TryGetValue(name, out string type)) throw new PanelStoreException("资源不存在");
        return new PanelReply { ContentType = type, Body = File.ReadAllBytes(Path.Combine(Places.Here, name)) };
    }

    // ---------------- 指挥舱工作台窗口 ↔ Signal 账号 ----------------

    static string BTPart(string value) => Uri.EscapeDataString(value).Replace("%21", "!").Replace("%27", "'").Replace("%28", "(").Replace("%29", ")").Replace("%2A", "*").Replace("%7E", "~");

    static bool IsStr(JsonNode n, out string s) { s = null; return n is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.String && v.TryGetValue(out s); }

    static JsonObject BTWorkspace(JsonNode value)
    {
        if (!PsBool(value) || !IsStr(value["profileId"], out string profile) || !IsStr(value["partitionId"], out string partition) || !IsStr(value["identityId"], out string identity) ||
            profile.Length < 1 || profile.Length > 256 || partition.Length > 256 || identity.Length > 256)
            throw new PanelStoreException("这个窗口的信息不完整，请从指挥舱工作台重新打开 Signal。");
        string scope = "bt49:" + BTPart(profile) + ":" + BTPart(partition);
        if (S(value["scope"]) != scope) throw new PanelStoreException("窗口标识对不上，账号没有改动。");
        string label = S(value["label"]);
        if (label.Length > 120) label = label[..120];
        return new JsonObject { ["version"] = 1, ["scope"] = scope, ["profileId"] = profile, ["identityId"] = identity, ["partitionId"] = partition, ["label"] = label };
    }

    JsonObject BTBound(JsonObject workspace, JsonArray accounts = null)
    {
        var found = (accounts ?? Store.GetAccounts()).OfType<JsonObject>().Where(a => PsBool(a["btWorkspace"]) && S(a["btWorkspace"]?["scope"]) == S(workspace["scope"])).ToList();
        if (found.Count > 1) throw new PanelStoreException("这个窗口绑定了多个 Signal 账号，请在账号管理里检查；没有自动切换账号。");
        if (found.Count == 1)
        {
            var ws = found[0]["btWorkspace"];
            if (S(ws["profileId"]) != S(workspace["profileId"]) || S(ws["partitionId"]) != S(workspace["partitionId"])) throw new PanelStoreException("账号和窗口的绑定记录对不上，请在账号管理里检查。");
            return found[0];
        }
        return null;
    }

    JsonObject BTWorkspaceView(JsonObject workspace)
    {
        var account = BTBound(workspace);
        JsonObject row = null;
        if (account != null)
        {
            string name = S(account["name"]);
            row = new JsonObject
            {
                ["name"] = account["name"]?.DeepClone(), ["url"] = "http://127.0.0.1:" + S(account["webPort"]), ["note"] = S(account["note"]),
                ["autoStart"] = PsBool(account["autoStart"]), ["showWindow"] = PsBool(account["showWindow"]),
                ["status"] = Runner.Status.Read(PsInt(account["cdpPort"]), PsInt(account["webPort"])),
                ["starting"] = Queue.Pending.Contains(name, StringComparer.OrdinalIgnoreCase),
                ["error"] = Queue.AccountErrors.TryGetValue(name, out var e) ? e ?? "" : "",
            };
        }
        var available = new JsonArray();
        foreach (var a in Store.GetAccounts().OfType<JsonObject>().Where(a => !PsBool(a["btWorkspace"])))
            available.Add(new JsonObject { ["name"] = a["name"]?.DeepClone(), ["note"] = S(a["note"]), ["url"] = "http://127.0.0.1:" + S(a["webPort"]), ["dataDir"] = S(a["dataDir"]) });
        string node = Runner.Nodes.Find();
        return new JsonObject
        {
            ["workspace"] = workspace.DeepClone(), ["account"] = row, ["available"] = available, ["signalReady"] = SignalLocator.Find(Places) != null,
            ["nodeReady"] = node != null, ["nodeDiagnostic"] = Runner.Nodes.Diagnostic ?? "", ["bridgeReady"] = BridgePackage.IsReady(Places), ["bridgeError"] = Runner.BridgeError ?? "",
        };
    }

    public JsonObject InvokeBTWorkspace(JsonObject body)
    {
        var workspace = BTWorkspace(body?["workspace"]);
        var account = BTBound(workspace);
        switch (S(body?["op"]))
        {
            case "resolve": break;
            case "create":
                // 回复丢了再点一次：认已经保存的绑定，不会多建账号
                if (account == null) { NewAccount(workspace); account = BTBound(workspace); }
                break;
            case "bind":
                if (account != null && S(account["name"]) != S(body["name"])) throw new PanelStoreException("这个窗口已经绑定了账号，原来的绑定没有改动。");
                if (account == null)
                {
                    var items = Store.GetAccounts();
                    var target = items.OfType<JsonObject>().Where(a => S(a["name"]) == S(body["name"])).ToList();
                    if (target.Count != 1 || PsBool(target[0]["btWorkspace"])) throw new PanelStoreException("账号不存在，或者已经绑定到别的窗口。");
                    account = target[0];
                    var legacy = body["legacy"];
                    if (PsBool(legacy) && (S(legacy["name"]) != S(account["name"]) || S(legacy["url"]).TrimEnd('/') != "http://127.0.0.1:" + S(account["webPort"]) || S(legacy["dataDir"]) != S(account["dataDir"])))
                        throw new PanelStoreException("旧账号记录与当前配置不同，未自动迁移。请手动核对后选择。");
                    account["btWorkspace"] = workspace.DeepClone();
                    if (!account.ContainsKey("autoStart")) account["autoStart"] = true;
                    Store.SaveAccounts(items);
                }
                break;
            case "start":
                if (account == null) throw new PanelStoreException("这个窗口还没有 Signal 账号。");
                string name = S(account["name"]);
                string status = Runner.Status.Read(PsInt(account["cdpPort"]), PsInt(account["webPort"]));
                if (status != "ready" && status != "linking" && !Queue.Pending.Contains(name, StringComparer.OrdinalIgnoreCase))
                {
                    Queue.AccountErrors.TryRemove(name, out _);
                    Queue.Enqueue(name);
                    Queue.Pump();
                }
                break;
            case "stop":
                if (account != null) Runner.StopOne(S(account["name"]));
                break;
            case "settings":
                if (account == null || body["autoStart"] is not JsonValue av || !av.TryGetValue(out bool auto)) throw new PanelStoreException("账号设置无效。");
                var all = Store.GetAccounts();
                foreach (var item in all.OfType<JsonObject>()) if (S(item["name"]) == S(account["name"])) item["autoStart"] = auto;
                Store.SaveAccounts(all);
                break;
            default: throw new PanelStoreException("不支持的请求。");
        }
        return BTWorkspaceView(workspace);
    }

    // ---------------- 数据位置（指挥舱扩展读） ----------------

    JsonObject DataLocations()
    {
        var web = new JsonArray();
        var roots = new List<string>();
        string bt = Places.Env?.Invoke("BT_PROFILE") ?? (Places.UseSystem ? Environment.GetEnvironmentVariable("BT_PROFILE") : null);
        if (!string.IsNullOrEmpty(bt)) roots.Add(bt);
        roots.Add(Path.Combine(Places.LocalAppData, "BeyondTranslator-Test", "User Data"));
        foreach (string r in roots.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (!Directory.Exists(r)) continue;
            string[] dirs;
            try { dirs = Directory.GetDirectories(r); } catch { continue; }
            foreach (string d in dirs.OrderBy(x => x, StringComparer.OrdinalIgnoreCase))
            {
                string ext = Path.Combine(d, "Local Extension Settings", "ckimpoegidoklmlkmkccfmbdmfigmgfm");
                if (!Directory.Exists(ext)) continue;
                long size = 0;
                try { size = new DirectoryInfo(ext).GetFiles().Sum(f => f.Length); } catch { }
                web.Add(new JsonObject { ["profile"] = Path.GetFileName(d), ["path"] = ext, ["userData"] = r, ["bytes"] = size, ["modified"] = Directory.GetLastWriteTime(ext).ToString("yyyy-MM-dd HH:mm") });
            }
        }
        var accounts = new JsonArray();
        foreach (var a in Store.GetAccounts().OfType<JsonObject>()) accounts.Add(new JsonObject { ["name"] = S(a["name"]), ["note"] = S(a["note"]), ["dataDir"] = S(a["dataDir"]) });
        return new JsonObject { ["web"] = web, ["signalRoot"] = Store.Root, ["signalDataRoot"] = Store.DataRoot, ["signalBridge"] = Store.Work, ["signalNotes"] = Path.Combine(Store.Work, "notes-v2"), ["accounts"] = accounts };
    }

    // ---------------- 网页语音（独立的本机语音服务，和账号无关） ----------------

    readonly SemaphoreSlim audioGate = new(1, 1);
    Process audioProcess;
    string audioReadyPath;
    JsonNode audioReady;

    // 语音服务怎么启动：返回要运行的程序和参数（旧版：node.exe web-audio-server.js；C# 网页桥做好后换成指挥舱程序自己）
    public Func<(string file, string[] args, Dictionary<string, string> env)> WebAudioCommand;

    void StopWebAudioLocked()
    {
        var p = audioProcess;
        if (p == null) return;
        try
        {
            if (!p.HasExited && audioReady != null)
            {
                try
                {
                    using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(3) };
                    var msg = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:" + S(audioReady["port"]) + "/") { Content = new StringContent("{\"op\":\"shutdown\"}", Encoding.UTF8, "application/json") };
                    msg.Headers.TryAddWithoutValidation("Authorization", "Bearer " + S(audioReady["token"]));
                    http.Send(msg).Dispose();
                }
                catch { }
                if (!p.WaitForExit(5000)) p.Kill();
            }
            else if (!p.HasExited) p.Kill();
        }
        catch { }
        finally
        {
            try { p.Dispose(); } catch { }
            try { if (audioReadyPath != null) File.Delete(audioReadyPath); } catch { }
            audioProcess = null; audioReady = null; audioReadyPath = null;
        }
    }

    public void StopWebAudio()
    {
        audioGate.Wait();
        try { StopWebAudioLocked(); }
        finally { audioGate.Release(); }
    }

    JsonNode WebAudio()
    {
        audioGate.Wait();
        try
        {
            if (audioProcess != null && !audioProcess.HasExited && audioReady != null) return audioReady;
            StopWebAudioLocked();
            var cmd = WebAudioCommand?.Invoke() ?? NodeWebAudioCommand();
            audioReadyPath = Path.Combine(Store.Root, "web-audio-" + Guid.NewGuid().ToString("N") + ".json");
            var psi = new ProcessStartInfo(cmd.file) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Store.Work };
            foreach (string a in cmd.args) psi.ArgumentList.Add(a);
            foreach (string a in new[] { "--root", Path.Combine(Store.Root, "transcription-data"), "--ready", audioReadyPath, "--parent", Environment.ProcessId.ToString() }) psi.ArgumentList.Add(a);
            if (cmd.env != null) foreach (var kv in cmd.env) psi.Environment[kv.Key] = kv.Value;
            audioProcess = Process.Start(psi);
            try
            {
                var deadline = DateTime.UtcNow.AddSeconds(6);
                while (DateTime.UtcNow < deadline)
                {
                    if (audioProcess.HasExited) throw new PanelStoreException("本地语音服务未能启动，请检查语音运行库");
                    if (File.Exists(audioReadyPath))
                    {
                        JsonNode ready;
                        try { ready = PanelPaths.ReadJson(audioReadyPath); } catch { Thread.Sleep(50); continue; }
                        if (PsInt(ready?["version"]) != 1 || PsInt(ready["pid"]) != audioProcess.Id || PsInt(ready["port"]) < 1024 || PsInt(ready["port"]) > 65535 ||
                            !System.Text.RegularExpressions.Regex.IsMatch(S(ready["token"]), "^[A-Za-z0-9_-]{43}$"))
                            throw new PanelStoreException("本地语音服务状态无效");
                        audioReady = ready;
                        return ready;
                    }
                    Thread.Sleep(50);
                }
                throw new PanelStoreException("本地语音服务启动超时，请重启面板后重试");
            }
            catch { StopWebAudioLocked(); throw; }
        }
        finally { audioGate.Release(); }
    }

    (string, string[], Dictionary<string, string>) NodeWebAudioCommand()
    {
        string node = Runner.Nodes.Find() ?? throw new PanelStoreException("缺少运行网页语音需要的组件（Node.js 22 或更高版本）。请重新运行出海指挥舱安装包修复。");
        string server = Path.Combine(Store.Work, @"src\web-audio-server.js");
        if (!File.Exists(server)) throw new PanelStoreException("网页语音组件还没更新好，请退出指挥舱后重新打开。");
        return (node, new[] { server }, new Dictionary<string, string> { ["SIGNAL_BUNDLED_TRANSCRIPTION"] = Path.Combine(Places.Here, @"bundled\transcription") });
    }

    async Task<PanelReply> WebAudioProxy(IPanelRequest req, PanelReply res)
    {
        if (req.ContentLength < 0 || req.ContentLength > 37748736) return PanelReply.Error("语音请求过大", 413);
        string text;
        using (var reader = new StreamReader(req.Body, Encoding.UTF8, false, 8192, true)) text = await reader.ReadToEndAsync();
        var ready = await Task.Run(WebAudio);
        using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(20) };
        var msg = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:" + S(ready["port"]) + "/") { Content = new StringContent(text, new UTF8Encoding(false), "application/json") };
        msg.Content.Headers.ContentType.CharSet = null;
        msg.Headers.TryAddWithoutValidation("Authorization", "Bearer " + S(ready["token"]));
        try
        {
            using var reply = await http.SendAsync(msg);
            string body = await reply.Content.ReadAsStringAsync();
            JsonNode parsed;
            try { parsed = JsonNode.Parse(body); } catch { return PanelReply.Error("本地语音服务连接失败，请重试", 503); }
            return PanelReply.Json(parsed, (int)reply.StatusCode);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { return PanelReply.Error("本地语音服务连接失败，请重试", 503); }
    }

    // ---------------- 注册 ----------------

    void RegisterExtraRoutes(PanelServer server)
    {
        BeforeStorageMove += StopWebAudio;

        server.Map("GET", "/", (req, res) =>
        {
            bool manage = req.Query("manage") == "1" || req.Query("wait") != "" || req.Query("workspace") != "";
            var page = PanelSecurity.Html(Path.Combine(Places.Here, manage ? "panel.html" : "bt-signal.html"), PanelToken);
            return Task.FromResult(page);
        });
        foreach (string asset in new[] { "bt-signal.js", "bt-signal.css", "bt-logo.png" })
            server.Map("GET", "/" + asset, (req, res) => Task.FromResult(Asset(asset)));

        server.Map("POST", "/api/bt-workspace", (req, res) =>
        {
            if (req.ContentLength > 16384 || req.ContentLength < 0) return Done(new JsonObject { ["error"] = "请求内容过大或缺少长度" }, 413);
            return Done(InvokeBTWorkspace(PanelSecurity.ReadBody(req) as JsonObject));
        });

        server.MapSpecial("/api/bt-data-locations", PanelSecurity.GateDataLocations, (req, res) => Done(DataLocations()));

        server.MapSpecial("/api/bt-media-bridges", PanelSecurity.GateMediaBridges, (req, res) =>
        {
            var accounts = Store.GetAccounts().OfType<JsonObject>().ToList();
            string[] batch = accounts.Count > 0 ? BridgeStatusReader.ReadMany(accounts.Select(a => PsInt(a["webPort"])).ToList()) : Array.Empty<string>();
            var bridges = new JsonArray();
            for (int i = 0; i < accounts.Count; i++)
            {
                string status = Runner.Status.Interpret(batch[i], PsInt(accounts[i]["cdpPort"]), PsInt(accounts[i]["webPort"]));
                if (status is "ready" or "linking") bridges.Add(new JsonObject { ["name"] = S(accounts[i]["name"]), ["url"] = "http://127.0.0.1:" + S(accounts[i]["webPort"]) });
            }
            return Done(new JsonObject { ["bridges"] = bridges });
        });

        server.MapSpecial("/api/bt-translation-library", PanelSecurity.GateTranslationLibrary, async (req, res) =>
        {
            var buffer = new MemoryStream();
            var chunk = new byte[8192];
            int n;
            while ((n = await req.Body.ReadAsync(chunk)) > 0)
            {
                buffer.Write(chunk, 0, n);
                if (buffer.Length > 2097152 * 4) return PanelReply.Error("统一库请求过大", 413);
            }
            string payload = new UTF8Encoding(false).GetString(buffer.ToArray());
            if (payload.Length > 2097152 || Encoding.UTF8.GetByteCount(payload) > 2097152) return PanelReply.Error("统一库请求过大", 413);
            var (status, body) = await Task.Run(() => ChannelLibrary.Handle(Path.Combine(Store.Root, "translation-channels-v1.json"), payload));
            return PanelReply.Json(body, status);
        });

        server.MapSpecial("/api/bt-web-audio", PanelSecurity.GateWebAudio, WebAudioProxy);
    }
}
