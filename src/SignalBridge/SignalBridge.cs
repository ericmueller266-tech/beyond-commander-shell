using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// 照 signalwebapp-main/public/read-diagnostic.js：只留有限的诊断信息（不含消息内容、联系人、id、路径、原始异常）
internal static class ReadDiagnostic
{
    public static JsonObject Of(Exception error, string stage)
    {
        string text = error?.Message ?? "";
        string errorType = new[] { "TypeError", "ReferenceError", "RangeError", "SyntaxError" }.FirstOrDefault(x => text.Contains(x)) ?? "Error";
        string code = Regex.IsMatch(text, "timed? out|timeout", RegexOptions.IgnoreCase) ? "timeout"
            : Regex.IsMatch(text, "context|not connected|disconnected", RegexOptions.IgnoreCase) ? "connection"
            : Regex.IsMatch(text, "not a function", RegexOptions.IgnoreCase) ? "missing-method"
            : Regex.IsMatch(text, "Cannot read|undefined|null", RegexOptions.IgnoreCase) ? "invalid-state" : "native-read-error";
        // JS 版从 error.stack 取函数名；这里的异常来自 Signal 页面，堆栈在 CDP 返回的描述文字里
        var frames = new JsonArray();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match m in Regex.Matches(text, @"\bat\s+([A-Za-z_$][\w.$]{0,100})\s*\("))
            if (seen.Add(m.Groups[1].Value)) { frames.Add(m.Groups[1].Value); if (frames.Count == 12) break; }
        return new JsonObject
        {
            ["stage"] = stage is "initial" or "older" or "format" or "bridge" or "render" ? stage : "bridge",
            ["errorType"] = errorType, ["code"] = code, ["frames"] = frames,
        };
    }

    public static string Label(JsonNode d)
    {
        string place = (string)d?["stage"] switch { "initial" => "历史加载", "older" => "更早消息加载", "format" => "消息处理", "bridge" => "桥接读取", "render" => "页面显示", _ => "消息读取" };
        string kind = (string)d?["code"] switch { "timeout" => "请求超时", "connection" => "连接异常", "missing-method" => "接口不可用", "invalid-state" => "状态异常", "native-read-error" => "处理异常", _ => "处理异常" };
        return place + "失败（" + kind + "），请点击侧栏版本文字导出诊断";
    }
}

// 照 public/request-queue.js：同一个会话的读取排队（共用 Signal 的分页窗口），不同会话互不影响；前一个失败不影响后一个
internal sealed class ConversationReadQueue
{
    public readonly ConcurrentDictionary<string, Task> Pending = new();
    readonly object gate = new();

    public Task<T> Run<T>(string id, Func<Task<T>> read)
    {
        lock (gate)
        {
            var previous = Pending.TryGetValue(id, out var p) ? p : Task.CompletedTask;
            var task = previous.ContinueWith(_ => read(), CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default).Unwrap();
            Task tail = task.ContinueWith(_ => { }, TaskScheduler.Default);
            Pending[id] = tail;
            tail.ContinueWith(_ => { lock (gate) if (Pending.TryGetValue(id, out var cur) && cur == tail) Pending.TryRemove(id, out _); }, TaskScheduler.Default);
            return task;
        }
    }
}

internal sealed class BridgeOperationException : Exception
{
    public JsonObject ReadDiagnostic;
    public BridgeOperationException(string message, Exception cause = null) : base(message, cause) { }
}

// 照 signalwebapp-main/src/bridge.js：包住 CDP 客户端和注入页面的接口，定时取回页面里积攒的事件（drain）。
// 状态：connecting | ready | disconnected | recovery-required，只在变化时发 Status 事件。
internal sealed class SignalBridge : IDisposable, IBridgeReader, IBridgeWriter, IBridgeMedia, IBridgeSend
{
    public int? OnlineContext => Status=="ready" && Cdp.IsConnected && (string)DesktopNetwork?["state"]=="online"
        ? Cdp.IsolatedContextId : null;
    public bool LoginAvailable => Cdp.IsConnected;
    public readonly CdpClient Cdp;
    readonly string installScript, drainScript;
    volatile bool injected, draining, drainAgain, recoveryPaused, wakeSeen;
    Task injectTask;
    readonly object gate = new();
    System.Threading.Timer drainTimer;
    readonly int drainMs, idleDrainMs;
    int drainFailures;
    long lastDrainAt, lastReconnectAt, nextDrainAt;
    public readonly ConversationReadQueue MessageReads = new();
    public JsonNode DesktopNetwork { get; private set; } = new JsonObject { ["state"] = "unknown" };
    public string Status { get; private set; } = "connecting";
    internal bool RecoveryPaused => recoveryPaused || Status == "recovery-required";

    public event Action<string> StatusChanged;
    public event Action<JsonObject> Event;

    // 发附件前准备附件写入接口（attachment-writer.js），由网页桥服务挂上
    public Func<CdpClient, string, Task<bool>> InstallAttachmentWriter;
    public string AttachmentProbeStage;

    static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public SignalBridge(CdpClient cdp, string installScript, string drainScript, int drainMs = 200, int idleDrainMs = 2000)
    {
        Cdp = cdp;
        this.installScript = installScript;
        this.drainScript = drainScript;
        this.drainMs = drainMs;
        this.idleDrainMs = idleDrainMs;
        Cdp.RecoveryExhausted += () => { recoveryPaused = true; SetStatus("recovery-required"); };
        Cdp.Connected += _ => injected = false;
        Cdp.ContextChanged += _ => { SetStatus("connecting"); injected = false; };
        Cdp.ContextLost += () => { injected = false; SetStatus("connecting"); };
        Cdp.Disconnected += () => { injected = false; SetStatus("disconnected"); };
        Cdp.Reconnecting += _ => SetStatus("connecting");
        Cdp.Binding += p => { if ((string)p?["name"] == "__sbWake") { wakeSeen = true; KickDrain(); } };
    }

    void KickDrain()
    {
        if (recoveryPaused) return;
        lock (gate) { if (draining) { drainAgain = true; return; } }
        RunDrain();
    }

    void RunDrain()
    {
        lock (gate)
        {
            if (recoveryPaused || Now() < Interlocked.Read(ref nextDrainAt) || draining) return;
            draining = true;
        }
        _ = Task.Run(async () =>
        {
            try { await Drain(); }
            catch
            {
                int failures = Interlocked.Increment(ref drainFailures);
                Interlocked.Exchange(ref nextDrainAt, Now() + (long)Math.Min(1000 * Math.Pow(2, failures - 1), 15000));
                if (failures >= 6) { recoveryPaused = true; SetStatus("recovery-required"); }
                else
                {
                    if (failures >= 2) SetStatus("connecting");
                    if (failures >= 3 && Now() - Interlocked.Read(ref lastReconnectAt) > 10000)
                    {
                        Interlocked.Exchange(ref lastReconnectAt, Now());
                        injected = false; wakeSeen = false;
                        Cdp.Reconnect();
                    }
                }
            }
            finally
            {
                bool again;
                lock (gate) { draining = false; again = drainAgain; drainAgain = false; }
                if (again) RunDrain();
            }
        });
    }

    // 只在变化时发
    void SetStatus(string status)
    {
        lock (gate) { if (Status == status) return; Status = status; }
        StatusChanged?.Invoke(status);
    }

    public async Task Start()
    {
        Cdp.Start();
        // 第一次连接 / 注入失败也要有恢复机制
        StartDrainLoop();
        await Cdp.WhenReady();
        await EnsureInjected();   // 成功后状态变成 ready
    }

    public void Stop()
    {
        drainTimer?.Dispose(); drainTimer = null;
        injected = false;
        Cdp.Close();
    }

    public void Dispose() => Stop();

    public void Recover()
    {
        if (!recoveryPaused && Cdp.IsConnected && Status == "ready") { Interlocked.Exchange(ref drainFailures, 0); return; }
        Interlocked.Exchange(ref nextDrainAt, 0);
        recoveryPaused = false;
        Interlocked.Exchange(ref drainFailures, 0);
        injected = false; wakeSeen = false;
        SetStatus("connecting");
        Cdp.Reconnect(resetBudget: true);
    }

    public Task EnsureInjected()
    {
        if (recoveryPaused) return Task.FromException(new BridgeOperationException("Signal recovery paused; check Desktop and click retry"));
        if (injected && Cdp.IsConnected) return Task.CompletedTask;
        lock (gate)
        {
            if (injectTask != null) return injectTask;
            injectTask = Install();
            var mine = injectTask;
            mine.ContinueWith(_ => { lock (gate) if (injectTask == mine) injectTask = null; }, TaskScheduler.Default);
            return mine;
        }
    }

    async Task Install()
    {
        await Task.Yield();
        await Cdp.WhenReady();
        try { await Cdp.AddBinding("__sbWake"); } catch { /* 退回定时轮询 */ }
        int? contextId = Cdp.IsolatedContextId;
        var result = await Cdp.Evaluate(installScript, timeoutMs: 8000);
        if (!Cdp.IsConnected || contextId != Cdp.IsolatedContextId) throw new BridgeOperationException("Signal context changed during bridge installation");
        if (result is JsonValue v && v.TryGetValue(out string s) && s == "not-ready") throw new BridgeOperationException("Signal app not fully loaded yet");
        injected = true;
        // 状态回到 ready 只在这里（注入成功），见 bridge.js 的说明
        SetStatus("ready");
    }

    void StartDrainLoop()
    {
        drainTimer?.Dispose();
        drainTimer = new System.Threading.Timer(_ =>
        {
            if (draining || recoveryPaused) return;
            // 页面能主动唤醒时，平时不用每 200 毫秒去问；安全间隔到了再问一次
            if (wakeSeen && injected && Now() - Interlocked.Read(ref lastDrainAt) < idleDrainMs) return;
            RunDrain();
        }, null, drainMs, drainMs);
    }

    async Task Drain()
    {
        if (!Cdp.IsConnected) return;
        if (!injected) { await EnsureInjected(); return; }
        var res = await Cdp.Evaluate(drainScript, timeoutMs: 5000);
        if (res == null || (res["installed"] is JsonValue iv && iv.TryGetValue(out bool inst) && !inst)) { injected = false; return; }
        Interlocked.Exchange(ref lastDrainAt, Now());
        Interlocked.Exchange(ref nextDrainAt, 0);
        Interlocked.Exchange(ref drainFailures, 0);
        SetStatus("ready");
        if (res["desktop"] is JsonNode desktop && Truthy(desktop) && desktop.ToJsonString() != DesktopNetwork.ToJsonString())
        {
            DesktopNetwork = desktop.DeepClone();
            StatusChanged?.Invoke(Status);
        }
        if (Truthy(res["overflow"])) Event?.Invoke(new JsonObject { ["type"] = "resync" });
        if (res["events"] is not JsonArray events || events.Count == 0) return;
        DispatchEvents(events);
    }

    internal void DispatchEvents(JsonArray events)
    {
        // 刷新可以合并，来电与挂断必须按发生顺序交给网页，否则可能漏响或一直响铃。
        bool conversationsDirty = false;
        var dirty = new List<string>();
        foreach (var e in events)
        {
            string type = (string)e?["type"];
            if (type is "call" or "call-end")
            {
                if (e["conversationId"] is not JsonValue id || !id.TryGetValue(out string chat) || string.IsNullOrWhiteSpace(chat)) continue;
                var notice = new JsonObject { ["type"] = type, ["conversationId"] = chat };
                if (type == "call")
                {
                    notice["video"] = e["video"] is JsonValue v && v.TryGetValue(out bool video) && video;
                    notice["group"] = e["group"] is JsonValue g && g.TryGetValue(out bool group) && group;
                }
                Event?.Invoke(notice);
            }
            else if (type == "conversations") conversationsDirty = true;
            else if (type == "messages" && e["conversationId"] is JsonValue cv && Truthy(cv))
            {
                string cid = cv.ToString();
                if (!dirty.Contains(cid)) dirty.Add(cid);
            }
        }
        if (conversationsDirty) Event?.Invoke(new JsonObject { ["type"] = "conversations" });
        foreach (string cid in dirty) Event?.Invoke(new JsonObject { ["type"] = "messages", ["conversationId"] = cid });
    }

    static bool Truthy(JsonNode n)
    {
        if (n == null) return false;
        if (n is JsonValue v)
            return v.GetValueKind() switch
            {
                JsonValueKind.False or JsonValueKind.Null => false,
                JsonValueKind.Number => v.GetValue<double>() != 0,
                JsonValueKind.String => v.GetValue<string>().Length > 0,
                _ => true,
            };
        return true;
    }

    public JsonObject SyncDiagnostics() => new()
    {
        ["lastDrainAt"] = Interlocked.Read(ref lastDrainAt), ["drainFailures"] = drainFailures, ["pendingReads"] = MessageReads.Pending.Count,
        ["desktop"] = (string)DesktopNetwork?["state"], ["recoveryPaused"] = recoveryPaused, ["reconnectAttempts"] = Cdp.ReconnectAttempts,
        ["signalContext"] = Cdp.ContextState,
    };

    // ---- 调用注入页面的接口（window.__sb.xxx） ----

    static readonly HashSet<string> ReadOnly = new(StringComparer.Ordinal) { "ping", "getNickname", "listConversations", "getAvatar", "getAttachment", "getPreviewImage", "getQuoteThumbnail", "getSticker", "transcriptionSource", "mediaAccess" };

    // 参数照 JSON.stringify 序列化（undefined → null）
    public Task<JsonNode> Call(string method, params JsonNode[] args) => CallWithToken(default, method, args);
    async Task<JsonNode> CallWithToken(CancellationToken ct, string method, params JsonNode[] args)
    {
        await EnsureInjected().WaitAsync(ct);
        ct.ThrowIfCancellationRequested();
        string argList = string.Join(", ", args.Select(a => a == null ? "null" : a.ToJsonString(JsArgs)));
        bool readOnly = ReadOnly.Contains(method);
        try { return await Cdp.Evaluate("window.__sb." + method + "(" + argList + ")", retryOnContextLoss: readOnly, ct: ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception error)
        {
            if (method == "getMessages") throw new BridgeOperationException("message-read-failed", error) { ReadDiagnostic = SignalBridge_ReadDiag(error) };
            if (!readOnly)
            {
                string message = error.Message ?? "";
                string reason = Regex.IsMatch(message, @"context|__sb.*undefined|Cannot read properties of undefined", RegexOptions.IgnoreCase) ? "context-lost"
                    : Regex.IsMatch(message, "timed? out|timeout", RegexOptions.IgnoreCase) ? "timeout"
                    : Regex.IsMatch(message, "disconnect|not connected|closed", RegexOptions.IgnoreCase) ? "disconnected" : "native-error";
                // 回给用户的话里不带原始错误、消息内容和联系人信息
                throw new BridgeOperationException("operation-" + reason + "-unconfirmed-check-desktop-before-retry", error);
            }
            throw;
        }
    }

    static JsonObject SignalBridge_ReadDiag(Exception e) => ReadDiagnostic.Of(e, "bridge");

    // JSON.stringify：不转义中文；但要转义 U+2028/U+2029 以外和 JS 一样的字符。表达式直接拼进 JS 源码，
    // 用默认的（会把 < > & ' 和非 ASCII 转成 \uXXXX）也是合法 JS，且结果完全相同，更安全。
    static readonly JsonSerializerOptions JsArgs = new() { TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver() };

    public Task<JsonNode> Ping() => Call("ping");
    public Task<JsonNode> NewConversation(JsonNode type, JsonNode value) => Call("newConversation", type, value);
    public Task<JsonNode> ListConversations(JsonNode opts = null) => Call("listConversations", opts ?? new JsonObject());
    public Task<JsonNode> GetMessages(string id, JsonNode opts = null) => MessageReads.Run(id, () => Call("getMessages", id, opts ?? new JsonObject()));
    public Task<JsonNode> GetAvatar(JsonNode id) => Call("getAvatar", id);
    public Task<JsonNode> SetContactAction(JsonNode id, JsonNode value) => Call("setContactAction", id, value);
    public Task<JsonNode> GetNickname(JsonNode id) => Call("getNickname", id);
    public Task<JsonNode> SetNickname(JsonNode id, JsonNode value) => Call("setNickname", id, value);
    public Task<JsonNode> SetNote(JsonNode id, JsonNode note) => Call("setNote", id, note);
    public Task<JsonNode> TranscriptionSource(JsonNode conversationId, JsonNode messageId, JsonNode index, bool includeBytes = false) => Call("transcriptionSource", conversationId, messageId, index, includeBytes);
    public Task<JsonNode> MediaAccess(JsonNode messageId, JsonNode kind, JsonNode index, bool thumbnail = false) => Call("mediaAccess", messageId, kind, index, thumbnail);
    public Task<JsonNode> GetAttachment(JsonNode messageId, JsonNode index, JsonNode opts = null) => Call("getAttachment", messageId, index, opts ?? new JsonObject());
    public Task<JsonNode> GetPreviewImage(JsonNode messageId, JsonNode index) => Call("getPreviewImage", messageId, index);
    public Task<JsonNode> GetQuoteThumbnail(JsonNode messageId) => Call("getQuoteThumbnail", messageId);
    public Task<JsonNode> GetSticker(JsonNode messageId) => Call("getSticker", messageId);
    public Task<JsonNode> WarmLinkPreview(JsonNode text) => Call("warmLinkPreview", text);
    public Task<JsonNode> SendText(JsonNode id, JsonNode body, JsonNode bodyRanges, JsonNode opts = null) => Call("sendText", id, body, bodyRanges ?? new JsonArray(), opts ?? new JsonObject());
    public Task<JsonNode> MarkRead(JsonNode id) => Call("markRead", id);
    public Task<JsonNode> SendTyping(JsonNode id, JsonNode isTyping) => Call("sendTyping", id, isTyping);
    public Task<JsonNode> EditMessage(JsonNode conversationId, JsonNode target, JsonNode body, JsonNode bodyRanges, JsonNode opts = null) => Call("editMessage", conversationId, target, body, bodyRanges ?? new JsonArray(), opts ?? new JsonObject());
    public Task<JsonNode> DeleteMessage(JsonNode conversationId, JsonNode messageId, bool forEveryone) => Call("deleteMessage", conversationId, messageId, forEveryone);
    public Task<JsonNode> SendReaction(JsonNode conversationId, JsonNode messageId, JsonNode emoji, bool remove) => Call("sendReaction", conversationId, messageId, emoji, remove);

    // files: [{ fileName, contentType, base64, width?, height? }]；附件写入接口不可用时不调用发送
    public async Task<JsonNode> SendMedia(JsonNode id, JsonNode body, JsonNode files, JsonNode bodyRanges, JsonNode opts = null, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        await EnsureInjected().WaitAsync(ct);
        bool writerReady = false;
        try { if (InstallAttachmentWriter != null) writerReady = await InstallAttachmentWriter(Cdp, (string)id).WaitAsync(ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch { }
        if (!writerReady) return new JsonObject { ["ok"] = false, ["error"] = "当前桌面端附件准备接口不可用，尚未调用发送", ["code"] = "attachment-writer-unavailable", ["stage"] = AttachmentProbeStage };
        ct.ThrowIfCancellationRequested();
        return await CallWithToken(ct, "sendMedia", id, body, files, bodyRanges ?? new JsonArray(), opts ?? new JsonObject());
    }
}
