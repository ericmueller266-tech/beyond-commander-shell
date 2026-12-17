using System.Collections.Concurrent;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// Signal 网页桥迁 C#：照 signalwebapp-main/src/cdp.js 逐条搬。
// 通过 Chrome DevTools 协议连 Signal 桌面版的渲染进程（background.html），
// 所有 evaluate 都在 Signal 的隔离上下文（Electron preload world）里执行；上下文 id 会随页面重载变化，按事件跟踪。
//
// 和原版一致的关键行为：
// - 先试 127.0.0.1 再试 ::1，只认真的列出 background.html 的那个；单个地址探测最多 2.5 秒
// - 断线后最多自动重连 6 次（2、4、8、16、30、30 秒），用完发 recovery-exhausted，等人工恢复
// - 命令超时默认 60 秒；超时的命令不重试（结果未知）
// - 只有明确标为只读的 evaluate 才会在上下文丢失后重试一次（发消息之类绝不会因此发两次）
internal sealed class CdpException : Exception
{
    public CdpException(string message) : base(message) { }
}

internal sealed class CdpClient : IDisposable
{
    const int ProbeTimeoutMs = 2500;

    readonly string[] hostCandidates;
    public string Host { get; private set; }
    public int Port { get; }

    readonly object gate = new();
    ClientWebSocket ws;
    long nextId;
    readonly ConcurrentDictionary<long, Pending> pending = new();
    int? isolatedContextId;
    int isolatedRank;
    bool connected, closing;

    // Signal 的 Redux / ConversationController 在 Electron 预加载脚本的隔离环境里。
    // 同一页面上还可能有别人建的隔离环境：指挥舱内嵌桌面端时每接管一次就加一个 bt_sd_*，里面没有 Signal 的数据。
    // 原 cdp.js 来一个隔离环境就用一个，网页桥在这些环境出现之后重启就会连错、一直读不到消息。
    // 2 = Electron 的预加载环境；1 = 其他隔离环境（Signal 改名时的退路）；0 = 不用（指挥舱自己的 bt_* 环境、非隔离环境）
    public const string ElectronWorld = "Electron Isolated Context";
    public static int ContextRank(JsonNode ctx)
    {
        if ((string)ctx?["auxData"]?["type"] != "isolated") return 0;
        string name = (string)ctx["name"] ?? "";
        if (name == ElectronWorld) return 2;
        if (name.StartsWith("bt_", StringComparison.Ordinal)) return 0;
        return 1;
    }
    Task connecting;
    System.Threading.Timer reconnectTimer;
    int reconnectAttempts;
    readonly List<ReadyWaiter> readyWaiters = new();
    readonly SemaphoreSlim sendLock = new(1, 1);

    sealed class Pending
    {
        public TaskCompletionSource<JsonNode> Tcs;
        public CancellationTokenSource Timer;
        public int? ContextId;
    }
    sealed class ReadyWaiter { public TaskCompletionSource Tcs; public CancellationTokenSource Timer; }

    // 事件（EventEmitter 的 connected / context-changed / context-lost / binding / disconnected / reconnecting / recovery-exhausted）
    public event Action<JsonNode> Connected;
    public event Action<int> ContextChanged;
    public event Action ContextLost;
    public event Action<JsonNode> Binding;
    public event Action Disconnected;
    public event Action<Exception> Reconnecting;
    public event Action RecoveryExhausted;

    // 测试可以换掉：探测 /json 用的 HTTP
    public Func<string, CancellationToken, Task<string>> FetchJson;
    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false, ConnectTimeout = TimeSpan.FromMilliseconds(ProbeTimeoutMs) });

    public CdpClient(string host = null, int port = 0)
    {
        hostCandidates = !string.IsNullOrEmpty(host) ? new[] { host } : new[] { "127.0.0.1", "::1" };
        Host = hostCandidates[0];
        Port = port > 0 ? port : 9222;
        FetchJson = async (url, ct) =>
        {
            using var res = await Http.GetAsync(url, ct);
            if (!res.IsSuccessStatusCode) throw new CdpException("CDP /json returned " + (int)res.StatusCode);
            return await res.Content.ReadAsStringAsync(ct);
        };
    }

    public bool IsConnected { get { lock (gate) return connected && isolatedContextId != null; } }
    public int? IsolatedContextId { get { lock (gate) return isolatedContextId; } }
    // 最近一次接收循环异常结束的原因（诊断用）
    public Exception LastReceiveError { get; private set; }
    public int ReconnectAttempts { get { lock (gate) return reconnectAttempts; } }
    public string HttpBase => BaseFor(Host);

    string BaseFor(string host)
    {
        string bare = Regex.Replace(host, @"^\[|\]$", "");
        string h = bare.Contains(':') ? "[" + bare + "]" : bare;
        return "http://" + h + ":" + Port;
    }

    // 开始连接；最多自动重连 6 次
    public void Start()
    {
        lock (gate) { closing = false; reconnectAttempts = 0; }
        _ = ConnectAsync().ContinueWith(t => { if (t.IsFaulted) ScheduleReconnect(t.Exception.GetBaseException()); }, TaskScheduler.Default);
    }

    public void Close()
    {
        ClientWebSocket old;
        List<ReadyWaiter> waiters;
        lock (gate)
        {
            closing = true;
            reconnectTimer?.Dispose(); reconnectTimer = null;
            old = ws;
            waiters = readyWaiters.ToList(); readyWaiters.Clear();
        }
        OnClose(old);
        try { old?.Abort(); old?.Dispose(); } catch { }
        foreach (var w in waiters) { w.Timer.Dispose(); w.Tcs.TrySetException(new CdpException("CDP client closed")); }
    }

    public void Dispose() => Close();

    // 手动恢复：resetBudget 时重连次数清零
    public void Reconnect(bool resetBudget = false)
    {
        ClientWebSocket old;
        lock (gate)
        {
            if (closing) return;
            if (resetBudget) { reconnectAttempts = 0; reconnectTimer?.Dispose(); reconnectTimer = null; }
            old = ws;
        }
        OnClose(old);
        try { old?.Abort(); } catch { }
    }

    async Task<JsonNode> FindRendererTarget()
    {
        var errors = new List<string>();
        foreach (string host in hostCandidates)
        {
            try
            {
                using var cts = new CancellationTokenSource(ProbeTimeoutMs);
                string text = await FetchJson(BaseFor(host) + "/json", cts.Token);
                var targets = JsonNode.Parse(text) as JsonArray ?? new JsonArray();
                var page = targets.FirstOrDefault(t => (string)t?["type"] == "page" && Regex.IsMatch((string)t?["url"] ?? "", @"background\.html"));
                if (page != null) { Host = host; return page; }
                throw new CdpException("no background.html among " + targets.Count + " target(s)");
            }
            catch (OperationCanceledException) { errors.Add(host + ": The operation was aborted due to timeout"); }
            catch (Exception e) { errors.Add(host + ": " + e.Message); }
        }
        throw new CdpException("Signal renderer (background.html) not found on port " + Port + ". Is Signal running with --remote-debugging-port? (" + string.Join("; ", errors) + ")");
    }

    Task ConnectAsync()
    {
        lock (gate)
        {
            if (connecting != null) return connecting;
            connecting = ConnectGuarded();
            return connecting;
        }
    }

    async Task ConnectGuarded()
    {
        try { await ConnectOnce(); }
        catch
        {
            ClientWebSocket old;
            lock (gate) old = ws;
            if (old != null) { OnClose(old); try { old.Abort(); } catch { } }
            throw;
        }
        finally { lock (gate) connecting = null; }
    }

    async Task ConnectOnce()
    {
        var page = await FindRendererTarget();
        lock (gate) if (closing) return;
        var socket = new ClientWebSocket();
        socket.Options.KeepAliveInterval = TimeSpan.Zero;
        lock (gate) ws = socket;
        using (var cts = new CancellationTokenSource(8000))
        {
            try { await socket.ConnectAsync(new Uri((string)page["webSocketDebuggerUrl"]), cts.Token); }
            catch (OperationCanceledException) { try { socket.Abort(); } catch { } throw new CdpException("CDP websocket connection timed out"); }
            catch (Exception) { try { socket.Abort(); } catch { } throw new CdpException("CDP websocket error"); }
        }
        _ = Task.Run(() => ReceiveLoop(socket));
        lock (gate)
        {
            if (closing || ws != socket || socket.State != WebSocketState.Open) return;
            connected = true;
        }
        await Send("Runtime.enable");
        try { await Send("Page.enable"); } catch { }
        // 保持渲染进程活跃。故意不模拟“窗口有焦点”：那样 Signal 会自己把打开的聊天标成已读，发出用户没看到的已读回执
        try { await Send("Page.setWebLifecycleState", new JsonObject { ["state"] = "active" }); } catch { }
        try { await Send("Emulation.setFocusEmulationEnabled", new JsonObject { ["enabled"] = false }); } catch { }
        // 等重放的 executionContextCreated 事件到达
        await Task.Delay(300);
        lock (gate)
        {
            if (closing || !connected) return;
            if (isolatedContextId == null) throw new CdpException("Signal isolated context not available");
            reconnectAttempts = 0;
        }
        Connected?.Invoke(page);
        FlushReady();
    }

    async Task ReceiveLoop(ClientWebSocket socket)
    {
        var buffer = new byte[64 * 1024];
        var message = new MemoryStream();
        try
        {
            while (socket.State == WebSocketState.Open)
            {
                var r = await socket.ReceiveAsync(buffer, CancellationToken.None);
                if (r.MessageType == WebSocketMessageType.Close) break;
                message.Write(buffer, 0, r.Count);
                if (!r.EndOfMessage) continue;
                string text = Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length);
                message.SetLength(0);
                bool current;
                lock (gate) current = ws == socket;
                if (current) OnMessage(text);
            }
        }
        catch (Exception e) { LastReceiveError = e; }
        OnClose(socket);
    }

    void OnMessage(string text)
    {
        JsonNode msg;
        try { msg = JsonNode.Parse(text); } catch { return; }
        if (msg is not JsonObject m) return;
        string method = (string)m["method"];
        if (method == "Runtime.executionContextCreated")
        {
            var ctx = m["params"]?["context"];
            int rank = ContextRank(ctx);
            if (rank > 0)
            {
                int id = (int)ctx["id"];
                bool changed = false;
                lock (gate)
                {
                    // 同级的新环境顶替旧的（页面重载）；低一级的永远不顶替高一级的
                    if (isolatedContextId == null || rank >= isolatedRank)
                    {
                        changed = isolatedContextId != id;
                        isolatedContextId = id;
                        isolatedRank = rank;
                    }
                }
                if (changed) { ContextChanged?.Invoke(id); FlushReady(); }
            }
            return;
        }
        if (method == "Runtime.executionContextDestroyed")
        {
            int destroyed = (int?)m["params"]?["executionContextId"] ?? -1;
            bool lost = false;
            lock (gate) if (isolatedContextId == destroyed) { lost = true; }
            if (lost)
            {
                RejectContextCommands(destroyed);
                lock (gate) isolatedContextId = null;
                ContextLost?.Invoke();
            }
            return;
        }
        if (method == "Runtime.executionContextsCleared")
        {
            RejectContextCommands(null);
            lock (gate) isolatedContextId = null;
            ContextLost?.Invoke();
            return;
        }
        if (method == "Runtime.bindingCalled") { Binding?.Invoke(m["params"]); return; }
        if (m["id"] is JsonValue idv && idv.TryGetValue(out long rid) && pending.TryRemove(rid, out var p))
        {
            p.Timer.Dispose();
            if (m["error"] != null) p.Tcs.TrySetException(new CdpException("CDP error: " + m["error"].ToJsonString()));
            else p.Tcs.TrySetResult(m["result"]);
        }
    }

    void RejectContextCommands(int? contextId)
    {
        foreach (var kv in pending)
        {
            var e = kv.Value;
            if (e.ContextId == null || (contextId != null && e.ContextId != contextId)) continue;
            if (!pending.TryRemove(kv.Key, out _)) continue;
            e.Timer.Dispose();
            e.Tcs.TrySetException(new CdpException("CDP execution context lost; operation result unknown"));
        }
    }

    void OnClose(ClientWebSocket socket)
    {
        bool reconnect;
        lock (gate)
        {
            if (socket == null || socket != ws) return;   // 旧连接迟到的关闭：不管
            connected = false;
            isolatedContextId = null;
            ws = null;
            reconnect = !closing;
        }
        foreach (var kv in pending)
        {
            if (!pending.TryRemove(kv.Key, out var e)) continue;
            e.Timer.Dispose();
            e.Tcs.TrySetException(new CdpException("CDP connection closed"));
        }
        Disconnected?.Invoke();
        if (reconnect) ScheduleReconnect(new CdpException("connection closed"));
    }

    void ScheduleReconnect(Exception err)
    {
        int delay;
        lock (gate)
        {
            if (closing || reconnectTimer != null) return;
            if (reconnectAttempts >= 6) { _ = Task.Run(() => RecoveryExhausted?.Invoke()); return; }
            delay = (int)Math.Min(2000 * Math.Pow(2, reconnectAttempts), 30000);
            reconnectTimer = new System.Threading.Timer(_ =>
            {
                lock (gate) { reconnectTimer?.Dispose(); reconnectTimer = null; reconnectAttempts++; }
                _ = ConnectAsync().ContinueWith(t => { if (t.IsFaulted) ScheduleReconnect(t.Exception.GetBaseException()); }, TaskScheduler.Default);
            }, null, delay, Timeout.Infinite);
        }
        Reconnecting?.Invoke(err);
    }

    public async Task<JsonNode> Send(string method, JsonObject parameters = null, int timeoutMs = 60000)
    {
        parameters ??= new JsonObject();
        ClientWebSocket socket;
        lock (gate) socket = ws;
        if (socket == null || socket.State != WebSocketState.Open) throw new CdpException("CDP not connected");
        long id = Interlocked.Increment(ref nextId);
        int? ctx = parameters["contextId"] is JsonValue c1 ? (int)c1 : parameters["executionContextId"] is JsonValue c2 ? (int)c2 : null;
        var entry = new Pending { Tcs = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously), Timer = new CancellationTokenSource(timeoutMs), ContextId = ctx };
        entry.Timer.Token.Register(() =>
        {
            if (pending.TryRemove(id, out _)) entry.Tcs.TrySetException(new CdpException("CDP command timed out: " + method + ". Its result is unknown; it was not retried."));
        });
        pending[id] = entry;
        byte[] bytes = Encoding.UTF8.GetBytes(new JsonObject { ["id"] = id, ["method"] = method, ["params"] = parameters }.ToJsonString());
        await sendLock.WaitAsync();
        try { await socket.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None); }
        catch (Exception e)
        {
            pending.TryRemove(id, out _); entry.Timer.Dispose();
            entry.Tcs.TrySetException(e);
        }
        finally { sendLock.Release(); }
        return await entry.Tcs.Task;
    }

    // 等到隔离上下文可用（或超时）
    public Task WhenReady(int timeoutMs = 15000)
    {
        lock (gate)
        {
            if (closing) return Task.FromException(new CdpException("CDP client closed"));
            if (connected && isolatedContextId != null) return Task.CompletedTask;
            var w = new ReadyWaiter { Tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), Timer = new CancellationTokenSource(timeoutMs) };
            w.Timer.Token.Register(() =>
            {
                bool removed;
                lock (gate) removed = readyWaiters.Remove(w);
                if (removed) w.Tcs.TrySetException(new CdpException("Timed out waiting for Signal CDP connection"));
            });
            readyWaiters.Add(w);
            return w.Tcs.Task;
        }
    }

    void FlushReady()
    {
        List<ReadyWaiter> list;
        lock (gate)
        {
            if (!(connected && isolatedContextId != null)) return;
            list = readyWaiters.ToList(); readyWaiters.Clear();
        }
        foreach (var w in list) { w.Timer.Dispose(); w.Tcs.TrySetResult(); }
    }

    // 在 Signal 的隔离上下文里执行表达式
    public async Task<JsonNode> Evaluate(string expression, bool awaitPromise = true, bool returnByValue = true, bool retryOnContextLoss = false, int timeoutMs = 60000)
    {
        await WhenReady();
        int? ctx;
        lock (gate) ctx = isolatedContextId;
        JsonObject Params(int? context) => new()
        {
            ["expression"] = expression, ["contextId"] = context, ["returnByValue"] = returnByValue,
            ["awaitPromise"] = awaitPromise, ["userGesture"] = true,
        };
        JsonNode result;
        try { result = await Send("Runtime.evaluate", Params(ctx), timeoutMs); }
        catch (Exception e) when (retryOnContextLoss && Regex.IsMatch(e.Message, "context", RegexOptions.IgnoreCase))
        {
            await WhenReady();
            lock (gate) ctx = isolatedContextId;
            result = await Send("Runtime.evaluate", Params(ctx), timeoutMs);
        }
        if (result?["exceptionDetails"] is JsonNode ex)
            throw new CdpException("Signal eval threw: " + ((string)ex["exception"]?["description"] ?? (string)ex["text"] ?? "unknown error"));
        return result?["result"]?["value"]?.DeepClone();
    }

    // 注册绑定：注入到页面里的代码通过它把事件推给我们
    public async Task AddBinding(string name)
    {
        await WhenReady();
        int? ctx;
        lock (gate) ctx = isolatedContextId;
        try { await Send("Runtime.addBinding", new JsonObject { ["name"] = name, ["executionContextId"] = ctx }); }
        catch { await Send("Runtime.addBinding", new JsonObject { ["name"] = name }); }   // 有的 Electron 版本不接受限定上下文的绑定
    }
}
