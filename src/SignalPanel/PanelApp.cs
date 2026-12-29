using System.Diagnostics;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// Signal 账号面板 C# 版的“大脑”：账号列表视图（/api/state）、给指挥舱的健康状态、转写组件检测，
// 以及启动 / 停止 / 修改账号等接口。照 build-523 SignalPanel.ps1 的 Get-View、Get-CockpitHealth、
// Get-AccountNumber、Start/Update/Stop-TranscriptionCheck 和主循环里对应的分支搬。
internal sealed partial class PanelApp
{
    public readonly PanelStore Store;
    public readonly PanelPlaces Places;
    public readonly AccountRunner Runner;
    public readonly StartQueue Queue;
    public string PanelBuild = "signal-panel-cs1";
    public string PanelFileHash = "";
    public string StorageNotice = "";
    public JsonNode TranscriptionCheck;
    public event Action ExitRequested;

    public PanelApp(PanelStore store, PanelPlaces places)
    {
        Store = store;
        Places = places;
        Runner = new AccountRunner(store, places);
        Queue = new StartQueue(Runner);
    }

    static string S(JsonNode n) => PanelStore.Str(n);

    // 下方 PsBool 兼容 PowerShell 的真假值约定，null、false、0、空字符串为假，非空字符串 "false" 为真。
    string PublicError(Exception e)
    {
        Store.Log(e.ToString());
        return (e as PanelStoreException)?.PublicMessage ?? "请求处理失败，请重试。";
    }

    internal static bool PsBool(JsonNode n)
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

    static int PsInt(JsonNode n) => PanelStore.PsInt(n);

    public static string AccountNumber(JsonObject account)
    {
        var m = Regex.Match(S(account["name"]), @"^Account(\d+)$", RegexOptions.IgnoreCase);
        if (m.Success) return m.Groups[1].Value;
        if (PsInt(account["webPort"]) == 7700) return "1";
        return S(account["webPort"]);
    }

    // 转写检测随网页桥选择实现，原生路径查询 BridgeSpeech，Node 路径运行 check-transcription.mjs。

    (Process process, Task<string> stdout, Task<string> stderr, DateTime started)? transcription;
    readonly object transcriptionGate = new();
    Task<JsonNode> nativeProbe;
    CancellationTokenSource probeCancel;

    static async Task<JsonNode> ProbeNative(string root, string bundle, CancellationToken token)
    {
        try
        {
            using var speech = new SignalBridge.BridgeSpeech(root, bundle, "panel", null);
            var reply = await speech.Handle("/api/transcription/status","GET",token);
            return reply.Body;
        }
        catch (Exception e)
        {
            return new JsonObject { ["ready"]=false, ["running"]=false,
                ["error"]=e is OperationCanceledException ? "转写检测超时，请检查磁盘和安全软件后重试。" : "检查转写组件失败，请重试。" };
        }
    }

    static readonly HttpClient LanClient = new(new HttpClientHandler
        { UseCookies = false, UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(90) };

    public void StopTranscriptionCheck()
    {
        Task<JsonNode> pending;
        CancellationTokenSource cancel;
        Process process;
        lock (transcriptionGate)
        {
            pending = nativeProbe;
            cancel = probeCancel;
            nativeProbe = null;
            probeCancel = null;
            process = transcription?.process;
            transcription = null;
        }
        using (process)
        {
            try { if (process != null && !process.HasExited) process.Kill(true); } catch { }
        }
        using (cancel)
        {
            cancel?.Cancel();
            pending?.GetAwaiter().GetResult();
        }
    }

    public void UpdateTranscriptionCheck()
    {
        lock (transcriptionGate)
        {
            if (nativeProbe != null)
            {
                if (!nativeProbe.IsCompleted) return;
                TranscriptionCheck = nativeProbe.GetAwaiter().GetResult();
                nativeProbe = null;
                probeCancel.Dispose();
                probeCancel = null;
                return;
            }
            if (transcription == null) return;
            var w = transcription.Value;
            try
            {
                if ((DateTime.UtcNow - w.started).TotalSeconds > 60) throw new PanelStoreException("转写检测超时，请检查磁盘和安全软件后重试。");
                if (!w.process.HasExited || !w.stdout.IsCompleted || !w.stderr.IsCompleted) return;
                string text = w.stdout.Result;
                if (w.stderr.Result.Length > 0) Store.Log(w.stderr.Result);
                if (text.Trim() == "") throw new PanelStoreException("检测程序未返回结果，请重试。");
                TranscriptionCheck = JsonNode.Parse(text);
                if (w.process.ExitCode != 0 && PsBool(TranscriptionCheck?["ready"])) throw new PanelStoreException("转写检测程序异常退出，请重试。");
            }
            catch (Exception e) { TranscriptionCheck = new JsonObject { ["ready"] = false, ["running"] = false, ["error"] = PublicError(e) }; }
        }
        StopTranscriptionCheck();
    }

    public JsonNode StartTranscriptionCheck()
    {
        lock (transcriptionGate)
        {
            if (transcription != null || nativeProbe != null) return TranscriptionCheck;
            if (Runner.UseNativeBridge(Store.Work))
            {
                string root = Path.Combine(Store.Root, "transcription-data");
                string bundle = Path.Combine(Places.Here, @"bundled\transcription");
                probeCancel = new CancellationTokenSource(TimeSpan.FromSeconds(60));
                var token = probeCancel.Token;
                nativeProbe = Task.Run(() => ProbeNative(root,bundle,token));
                return TranscriptionCheck = new JsonObject { ["ready"]=false, ["running"]=true };
            }
            string node = Runner.Nodes.Find();
            if (node == null) return new JsonObject { ["ready"] = false, ["error"] = "未找到 Node.js 22 或以上，无法检查转写组件。 " + Runner.Nodes.Diagnostic };
            string helper = Path.Combine(Store.Work, @"scripts\check-transcription.mjs");
            if (!File.Exists(helper)) return new JsonObject { ["ready"] = false, ["error"] = "缺少转写检测程序，请完整覆盖升级包并重启面板。" };
            Process proc = null;
            try
            {
                var psi = new ProcessStartInfo(node, "\"" + helper + "\"")
                {
                    WorkingDirectory = Store.Work, UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardOutput = true, RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
                };
                psi.Environment["SIGNAL_BUNDLED_TRANSCRIPTION"] = Path.Combine(Places.Here, @"bundled\transcription");
                psi.Environment["SIGNAL_TRANSCRIPTION_CHECK_ROOT"] = Path.Combine(Store.Root, "transcription-data");
                proc = Process.Start(psi);
                BackgroundJob.Manage(proc);
                transcription = (proc, proc.StandardOutput.ReadToEndAsync(), proc.StandardError.ReadToEndAsync(), DateTime.UtcNow);
                return new JsonObject { ["ready"] = false, ["running"] = true };
            }
            catch (Exception e)
            {
                try { if (proc != null && !proc.HasExited) proc.Kill(); } catch { }
                proc?.Dispose();
                return new JsonObject { ["ready"] = false, ["running"] = false, ["error"] = PublicError(e) };
            }
        }
    }

    // ---------------- 视图 ----------------

    public JsonObject CockpitHealth()
    {
        var running = new HashSet<string>(Store.GetRuntime().OfType<JsonObject>().Select(r => S(r["name"])), StringComparer.OrdinalIgnoreCase);
        var pending = Queue.Pending;
        var rows = new JsonArray();
        foreach (var a in Store.GetAccounts().OfType<JsonObject>())
        {
            string name = S(a["name"]);
            rows.Add(new JsonObject
            {
                ["webPort"] = PsInt(a["webPort"]),
                ["cdpPort"] = PsInt(a["cdpPort"]),
                ["starting"] = pending.Contains(name, StringComparer.OrdinalIgnoreCase),
                ["managed"] = running.Contains(name),
                ["failed"] = Queue.AccountErrors.TryGetValue(name, out var e) && !string.IsNullOrEmpty(e),
            });
        }
        return new JsonObject { ["schema"] = "beyond.signal.health.v1", ["accounts"] = rows };
    }

    // 只回显可确认的端点，旧格式或损坏的配置也不能泄露凭证。
    internal static string DisplayProxy(string raw)
    {
        const string hidden = "已配置（请重新填写）";
        string proxy;
        try { proxy = PanelStore.ToProxyUrl(raw); }
        catch (PanelStoreException) { return hidden; }
        if (proxy == "") return "";
        var m = Regex.Match(proxy, @"^(https?|socks5h?|socks4)://(.+@)?([\w.-]+|\[[\da-f:]+\]):(\d{1,5})$", RegexOptions.IgnoreCase);
        if (!m.Success) return hidden;
        return m.Groups[2].Success ? m.Result("$1://***:***@$3:$4") : proxy;
    }

    public JsonObject View()
    {
        UpdateTranscriptionCheck();
        string signal = SignalLocator.Find(Places);
        bool native = Runner.UseNativeBridge(Store.Work);
        string node = native ? null : Runner.Nodes.Find();
        var accounts = Store.GetAccounts().OfType<JsonObject>().ToList();
        string[] batch = accounts.Count > 0 ? BridgeStatusReader.ReadMany(accounts.Select(a => PsInt(a["webPort"])).ToList()) : Array.Empty<string>();
        var pending = Queue.Pending;
        var rows = new JsonArray();
        for (int i = 0; i < accounts.Count; i++)
        {
            var a = accounts[i];
            string name = S(a["name"]);
            int web = PsInt(a["webPort"]);
            string status = Runner.Status.Interpret(batch[i], PsInt(a["cdpPort"]), web);
            JsonNode lan = null;
            if (status == "ready" && Runner.Status.Views.TryGetValue(web.ToString(), out var view)) lan = view?["lan"]?.DeepClone();
            rows.Add(new JsonObject
            {
                ["name"] = a["name"]?.DeepClone(),
                ["trayNumber"] = AccountNumber(a),
                ["dataDir"] = a["dataDir"]?.DeepClone(),
                ["cdpPort"] = a["cdpPort"]?.DeepClone(),
                ["webPort"] = a["webPort"]?.DeepClone(),
                ["showWindow"] = PsBool(a["showWindow"]),
                ["autoStart"] = PsBool(a["autoStart"]),
                ["note"] = S(a["note"]),
                ["proxy"] = DisplayProxy(S(a["proxy"])),
                ["url"] = "http://127.0.0.1:" + S(a["webPort"]),
                ["running"] = status == "ready" || status == "linking",
                ["starting"] = pending.Contains(name, StringComparer.OrdinalIgnoreCase),
                ["status"] = status,
                ["lan"] = lan,
                ["error"] = Queue.AccountErrors.TryGetValue(name, out var e) ? e ?? "" : "",
            });
            // Keep the legacy account shape for managed profiles. Only imported rows offer detach-only removal.
            if(a["imported"] is JsonValue flag && flag.TryGetValue(out bool imported) && imported)
                rows[rows.Count-1]["imported"]=true;
        }
        string bridgeVersion = "";
        try { bridgeVersion = S(JsonNode.Parse(File.ReadAllText(Path.Combine(Store.Work, "package.json"), Encoding.UTF8))?["version"]); } catch { }
        var settings = Runner.GetSettings();
        var pendingArr = new JsonArray();
        foreach (string p in pending) pendingArr.Add(p);
        return new JsonObject
        {
            ["storageRoot"] = Store.Root,
            ["storageDataRoot"] = Store.DataRoot,
            ["storageNotice"] = StorageNotice ?? "",
            ["signal"] = signal,
            ["node"] = node,
            ["nodeVer"] = native ? "" : Runner.Nodes.Version ?? "",
            ["autoStartAccounts"] = settings?["autoStartAccounts"] is JsonValue av && av.TryGetValue(out bool asa) && asa,
            ["nodeOk"] = native || node != null,
            ["nodeDiagnostic"] = native ? "使用内置 C# 网页桥" : Runner.Nodes.Diagnostic ?? "",
            ["panelBuild"] = PanelBuild,
            ["panelFileHash"] = PanelFileHash,
            ["bridgeVersion"] = bridgeVersion,
            ["bridgeReady"] = BridgePackage.IsReady(Places),
            ["bridgeError"] = Runner.BridgeError ?? "",
            ["autostart"] = PanelAutostart.IsOn(Places),
            ["lastError"] = Queue.LastError ?? "",
            ["pending"] = pendingArr,
            ["accounts"] = rows,
            ["transcriptionCheck"] = TranscriptionCheck?.DeepClone(),
            ["giphySaved"] = Runner.GetGiphyKey() != "",
        };
    }

    // ---------------- 接口 ----------------

    static Task<PanelReply> Done(JsonNode n, int code = 200) => Task.FromResult(PanelReply.Json(n, code));

    IEnumerable<JsonObject> Targets(JsonNode body)
    {
        var all = Store.GetAccounts().OfType<JsonObject>();
        string name = body is JsonObject o ? S(o["name"]) : "";
        return name != "" ? all.Where(a => string.Equals(S(a["name"]), name, StringComparison.OrdinalIgnoreCase)) : all;
    }

    public void Register(PanelServer server)
    {
        PanelToken ??= server.Token;
        RegisterAccountRoutes(server);
        RegisterStorageRoutes(server);
        RegisterExtraRoutes(server);
        server.Map("GET", "/api/state", (req, res) =>
        {
            var view = View();
            // Older installers read this without a token. They never need proxy credentials.
            if (string.IsNullOrEmpty(server.Token) ||
                !string.Equals(req.Header("Authorization"), "Bearer " + server.Token, StringComparison.Ordinal))
                foreach (var row in view["accounts"].AsArray().OfType<JsonObject>()) row["proxy"] = "";
            return Done(view);
        });
        server.Map("GET", "/api/cockpit-health", (req, res) => Done(CockpitHealth()));
        server.Map("POST", "/api/transcription-check", (req, res) =>
        {
            lock (transcriptionGate)
            {
                TranscriptionCheck = StartTranscriptionCheck();
                return Done(TranscriptionCheck?.DeepClone());
            }
        });

        server.Map("POST", "/api/start", (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req);
            var targets = Targets(body).ToList();
            // The installer may have read the account list before a restore replaced it.
            if (body is JsonObject request && request.TryGetPropertyValue("expectedProfile", out var expected) &&
                (expected is not JsonObject profile || string.IsNullOrEmpty(S(request["name"])) ||
                 targets.Count != 1 || AccountProfile.From(profile) != AccountProfile.From(targets[0])))
                return Done(new JsonObject { ["error"] = "账号资料已变化，请重新选择账号。" }, 409);
            Queue.LastError = "";
            foreach (var a in targets)
            {
                string name = S(a["name"]);
                Queue.AccountErrors[name] = "";
                Queue.Enqueue(name, AccountProfile.From(a));
            }
            Queue.Pump();
            return Done(View());
        });

        server.Map("POST", "/api/stop", (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req);
            foreach (var a in Targets(body).ToList()) StopByUser(S(a["name"]));
            return Done(View());
        });

        server.MapPattern("PATCH", @"^/api/accounts/([^/]+)$", (req, res, m) =>
        {
            string name = Uri.UnescapeDataString(m.Groups[1].Value);
            var body = PanelSecurity.ReadBody(req) as JsonObject;
            Store.MutateAccounts(items =>
            {
                foreach (var a in items.OfType<JsonObject>())
                {
                    if (body == null || !string.Equals(S(a["name"]), name, StringComparison.OrdinalIgnoreCase)) continue;
                    if (body.ContainsKey("autoStart"))
                    {
                        if (body["autoStart"] is not JsonValue v || !v.TryGetValue(out bool auto)) throw new PanelStoreException("自动启动选项必须为布尔值", userFacing: true);
                        a["autoStart"] = auto;
                    }
                    if (body.ContainsKey("showWindow")) a["showWindow"] = PsBool(body["showWindow"]);
                    if (body.ContainsKey("note")) a["note"] = S(body["note"]);
                    if (body.ContainsKey("proxy"))
                    {
                        // 面板会原样提交显示值，不能把掩码写成密码或将旧凭证转交给新端点。
                        string value = S(body["proxy"]).Trim();
                        if (value == DisplayProxy(S(a["proxy"]))) continue;
                        if (value.Contains("***:***@")) throw new PanelStoreException("更换代理时请重新填写用户名和密码。", userFacing: true);
                        a["proxy"] = PanelStore.ToProxyUrl(value);
                    }
                }
            });
            return Done(View());
        });

        server.Map("POST", "/api/giphy", (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req);
            Runner.SaveGiphyKey(body is JsonObject o ? S(o["key"]) : "");
            return Done(View());
        });

        server.Map("POST", "/api/auto-start-accounts", (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req) as JsonObject;
            if (body?["enabled"] is not JsonValue v || !v.TryGetValue(out bool enabled)) throw new PanelStoreException("自动启动选项必须为布尔值", userFacing: true);
            Runner.SaveAutoStartAccounts(enabled);
            return Done(View());
        });

        server.Map("POST", "/api/autostart", (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req) as JsonObject;
            PanelAutostart.Set(Places, PsBool(body?["enabled"]));
            return Done(View());
        });

        server.Map("POST", "/api/exit", (req, res) =>
        {
            // 先回复，再让主循环退出
            _ = Task.Run(async () => { await Task.Delay(200); ExitRequested?.Invoke(); });
            return Done(new JsonObject { ["ok"] = true });
        });

        server.MapPattern("POST", @"^/api/lan/(Account[0-9]+)(/firewall)?$", async (req, res, m) =>
        {
            string name = m.Groups[1].Value;
            bool firewall = m.Groups[2].Success && m.Groups[2].Value != "";
            var account = Store.GetAccounts().OfType<JsonObject>().FirstOrDefault(a => S(a["name"]) == name) ?? throw new PanelStoreException("账号不存在", userFacing: true);
            int web = PsInt(account["webPort"]);
            if (Runner.Status.Read(PsInt(account["cdpPort"]), web) != "ready") throw new PanelStoreException("请先启动此账号，再设置局域网共享", userFacing: true);
            var body = PanelSecurity.ReadBody(req);
            string origin = "http://127.0.0.1:" + web;
            using var msg = new HttpRequestMessage(HttpMethod.Post, origin + "/api/lan" + (firewall ? "/firewall" : ""))
            {
                Content = new StringContent(body?.ToJsonString() ?? "", Encoding.UTF8, "application/json"),
            };
            msg.Headers.TryAddWithoutValidation("Origin", origin);
            string text;
            try
            {
                using var reply = await LanClient.SendAsync(msg);
                text = await reply.Content.ReadAsStringAsync();
                if (!reply.IsSuccessStatusCode)
                {
                    string detail = text;
                    try { detail = S(JsonNode.Parse(text)?["message"]); } catch { }
                    throw new PanelStoreException(string.IsNullOrEmpty(detail) ? "共享设置失败，请检查账号是否运行及 Node.js 是否已更新" : detail);
                }
            }
            catch (PanelStoreException) { throw; }
            catch { throw new PanelStoreException("共享设置失败，请检查账号是否运行及 Node.js 是否已更新"); }
            JsonNode result;
            try { result = JsonNode.Parse(text); } catch { result = JsonValue.Create(text); }
            return PanelReply.Json(result);
        });
    }
}
