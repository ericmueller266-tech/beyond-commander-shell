using BeyondShell.SignalBridge;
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
            throw new PanelStoreException("这个窗口的信息不完整，请从指挥舱工作台重新打开 Signal。", userFacing: true);
        string scope = "bt49:" + BTPart(profile) + ":" + BTPart(partition);
        if (S(value["scope"]) != scope) throw new PanelStoreException("窗口标识对不上，账号没有改动。", userFacing: true);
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
        bool native = Runner.UseNativeBridge(Store.Work);
        string node = native ? null : Runner.Nodes.Find();
        return new JsonObject
        {
            ["workspace"] = workspace.DeepClone(), ["account"] = row, ["available"] = available, ["signalReady"] = SignalLocator.Find(Places) != null,
            ["nodeReady"] = native || node != null, ["nodeDiagnostic"] = native ? "" : Runner.Nodes.Diagnostic ?? "", ["bridgeReady"] = BridgePackage.IsReady(Places), ["bridgeError"] = Runner.BridgeError ?? "",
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
                if (account != null && S(account["name"]) != S(body["name"])) throw new PanelStoreException("这个窗口已经绑定了账号，原来的绑定没有改动。", userFacing: true);
                if (account == null)
                {
                    Store.MutateAccounts(items =>
                    {
                        if (BTBound(workspace, items) != null) throw new PanelStoreException("窗口绑定已经改变，请刷新列表。");
                        var target = items.OfType<JsonObject>().Where(a => S(a["name"]) == S(body["name"])).ToList();
                        if (target.Count != 1 || PsBool(target[0]["btWorkspace"])) throw new PanelStoreException("账号不存在，或者已经绑定到别的窗口。");
                        account = target[0];
                        var legacy = body["legacy"];
                        if (PsBool(legacy) && (S(legacy["name"]) != S(account["name"]) || S(legacy["url"]).TrimEnd('/') != "http://127.0.0.1:" + S(account["webPort"]) || S(legacy["dataDir"]) != S(account["dataDir"])))
                            throw new PanelStoreException("旧账号记录与当前配置不同，未自动迁移。请手动核对后选择。", userFacing: true);
                        account["btWorkspace"] = workspace.DeepClone();
                        if (!account.ContainsKey("autoStart")) account["autoStart"] = true;
                    });
                }
                break;
            case "start":
                if (account == null) throw new PanelStoreException("这个窗口还没有 Signal 账号。");
                string name = S(account["name"]);
                string status = Runner.Status.Read(PsInt(account["cdpPort"]), PsInt(account["webPort"]));
                if (status != "ready" && status != "linking" && !Queue.Pending.Contains(name, StringComparer.OrdinalIgnoreCase))
                {
                    Queue.AccountErrors.TryRemove(name, out _);
                    Queue.Enqueue(name, AccountProfile.From(account));
                    Queue.Pump();
                }
                break;
            case "stop":
                if (account != null) StopByUser(S(account["name"]));
                break;
            case "settings":
                if (account == null || body["autoStart"] is not JsonValue av || !av.TryGetValue(out bool auto)) throw new PanelStoreException("账号设置无效。");
                Store.MutateAccounts(all =>
                {
                    var bound = BTBound(workspace, all);
                    if (bound == null || S(bound["name"]) != S(account["name"])) throw new PanelStoreException("窗口绑定已经改变，请刷新列表。");
                    bound["autoStart"] = auto;
                });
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

    // Web audio and storage migration must never operate on different roots mid-request.
    readonly SemaphoreSlim audioGate = new(1, 1);
    WebAudio audio;
    void CloseAudio()
    {
        var old = audio;
        audio = null;
        if (old != null) Task.Run(async () => await old.DisposeAsync()).GetAwaiter().GetResult();
    }
    public void StopWebAudio()
    {
        audioGate.Wait();
        try { CloseAudio(); }
        finally { audioGate.Release(); }
    }

    async Task<PanelReply> WebAudioProxy(IPanelRequest req, PanelReply res)
    {
        const int maxBytes = 37748736;
        if (req.ContentLength < 0 || req.ContentLength > maxBytes) return PanelReply.Error("语音请求过大", 413);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        try
        {
            using var buffer = new MemoryStream();
            var chunk = new byte[16384];
            int n;
            while ((n = await req.Body.ReadAsync(chunk, timeout.Token)) > 0)
            {
                if (buffer.Length + n > maxBytes) return PanelReply.Error("语音请求过大", 413);
                buffer.Write(chunk, 0, n);
            }
            var input = JsonNode.Parse(new UTF8Encoding(false).GetString(buffer.GetBuffer(), 0, (int)buffer.Length));
            if (input is not JsonObject request) return PanelReply.Error("转写操作无效", 400);
            Task<BridgeReply> pending;
            await audioGate.WaitAsync(timeout.Token);
            try
            {
                audio ??= new WebAudio(Path.Combine(Store.Root, "transcription-data"), Path.Combine(Places.Here, @"bundled\transcription"));
                pending = audio.Request(request, timeout.Token);
            }
            finally { audioGate.Release(); }
            var reply = await pending;
            return PanelReply.Json(reply.Body, reply.Status);
        }
        catch (System.Text.Json.JsonException) { return PanelReply.Error("转写操作无效", 400); }
        catch (OperationCanceledException) { return PanelReply.Error("本地语音服务连接失败，请重试", 503); }
    }

    // ---------------- 注册 ----------------

    void RegisterExtraRoutes(PanelServer server)
    {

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
            using var buffer = new MemoryStream();
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(12));
            var chunk = new byte[8192];
            try
            {
                int n;
                while ((n = await req.Body.ReadAsync(chunk.AsMemory(), deadline.Token).AsTask().WaitAsync(deadline.Token)) > 0)
                {
                    if (buffer.Length + n > 2097152) return PanelReply.Error("统一库请求过大", 413);
                    buffer.Write(chunk, 0, n);
                }
            }
            catch (OperationCanceledException) when (deadline.IsCancellationRequested)
            {
                return PanelReply.Error("统一库请求超时", 408);
            }
            string payload = new UTF8Encoding(false).GetString(buffer.GetBuffer(), 0, (int)buffer.Length);
            if (payload.Length > 2097152 || Encoding.UTF8.GetByteCount(payload) > 2097152) return PanelReply.Error("统一库请求过大", 413);
            var (status, body) = await Task.Run(() => ChannelLibrary.Handle(Path.Combine(Store.Root, "translation-channels-v1.json"), payload));
            return PanelReply.Json(body, status);
        });

        server.MapSpecial("/api/bt-web-audio", PanelSecurity.GateWebAudio, WebAudioProxy);
    }
}
