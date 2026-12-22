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

internal sealed partial class CdpClient : IDisposable
{
    const int ProbeTimeoutMs = 2500;

    readonly string[] hostCandidates;
    public string Host { get; private set; }
    public int Port { get; }
    // The account keeps its original storage identity even when Desktop restarts on another port.
    readonly Func<int> currentPort;
    internal int LivePort => currentPort?.Invoke() ?? Port;

    readonly object gate = new();
    ClientWebSocket ws;
    long nextId;
    readonly ConcurrentDictionary<long, Pending> pending = new();
    int? isolatedContextId;
    bool connected, closing;

    // Signal 的 Redux / ConversationController 在 Electron 预加载脚本的隔离环境里。
    // 同一页面上还可能有别人建的隔离环境：指挥舱内嵌桌面端时每接管一次就加一个 bt_sd_*，里面没有 Signal 的数据。
    // 原 cdp.js 来一个隔离环境就用一个，网页桥在这些环境出现之后重启就会连错、一直读不到消息。
    // 2 = Electron 的预加载环境，直接用（同名多个时用最新的：页面重载）；
    // 1 = 其他隔离环境（Signal 改名时的退路）：不按到达顺序选，先在里面确认有 Signal 的数据，恰好一个确认了才用；
    // 0 = 永不使用：指挥舱自己建的环境（bt_patch、bt_sd_<32位>）和非隔离环境
    public const string ElectronWorld = "Electron Isolated Context";
    static readonly Regex CommanderWorld = new(@"^(?:bt_patch|bt_sd_[0-9a-f]{32})$", RegexOptions.CultureInvariant);
    public static int ContextRank(JsonNode ctx)
    {
        if ((string)ctx?["auxData"]?["type"] != "isolated") return 0;
        string name = (string)ctx["name"] ?? "";
        if (name == ElectronWorld) return 2;
        if (CommanderWorld.IsMatch(name)) return 0;
        return 1;
    }

    // 确认一个改名的环境是不是 Signal 的：里面要能看到 Signal 的数据对象（只读，不改任何东西）
    public const string SignalProbe = "(function(){try{return !!(window.reduxStore&&window.ConversationController)}catch(e){return false}})()";
    public int ProbeRetryMs = 1000;

    // 页面上还活着的候选环境（rank > 0）：id -> (名字, rank, 到达序号)
    readonly Dictionary<int, (string Name, int Rank, long Seq)> candidates = new();
    long ctxSeq;
    long candidatesVersion;   // 候选每增删一次加 1：确认结果只在候选没变过时才算数
    int probeGeneration;
    bool probing;
    // 上一轮确认时查过的改名候选：之后来了不在其中的新候选，就要重新确认“恰好一个”
    HashSet<int> verifiedIds = new();

    // 选环境的诊断状态：waiting（还没有候选）、electron、confirmed:<名>、unconfirmed:<名,...>（候选里都没看到 Signal 数据）、ambiguous:<名,...>（不止一个像 Signal 的）
    public string ContextState { get { lock (gate) return contextState; } }
    string contextState = "waiting";
    Task connecting;
    System.Threading.Timer reconnectTimer;
    int reconnectAttempts;
    readonly List<ReadyWaiter> readyWaiters = new();
    readonly SemaphoreSlim sendLock = new(1, 1);

    sealed class Pending
    {
        public TaskCompletionSource<JsonNode> Tcs;
        public int? ContextId;
    }
    sealed class ReadyWaiter { public TaskCompletionSource Tcs = new(TaskCreationOptions.RunContinuationsAsynchronously); }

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

    // 只连本机：回环地址（127.x.x.x、::1）或 localhost。调试口能读写 Signal 的全部数据，别的机器一律不连
    static readonly Regex LoopbackV4 = new(@"^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$");
    public static bool IsLoopbackHost(string host)
    {
        string bare = Regex.Replace(host ?? "", @"^\[|\]$", "");
        return string.Equals(bare, "localhost", StringComparison.OrdinalIgnoreCase) || bare == "::1" || LoopbackV4.IsMatch(bare);
    }

    // Signal 桌面版的渲染页：本机文件 …/background.html（和指挥舱接管桌面端时的判断一样）；网站上同名的页面不算
    public static bool IsSignalBackgroundUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && u.IsFile && u.IsLoopback && u.AbsolutePath.EndsWith("/background.html", StringComparison.Ordinal);

    // 调试 WebSocket 也必须在本机、同一个端口上
    static bool IsOwnDebuggerUrl(string url,int expected) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == "ws" && IsLoopbackHost(u.Host) && u.Port == expected && u.AbsolutePath.StartsWith("/devtools/page/", StringComparison.Ordinal);

    public CdpClient(string host = null, int port = 0,Func<int> currentPort=null)
    {
        if (!string.IsNullOrEmpty(host) && !IsLoopbackHost(host)) throw new ArgumentException("CDP host must be this machine (loopback): " + host, nameof(host));
        hostCandidates = !string.IsNullOrEmpty(host) ? new[] { host } : new[] { "127.0.0.1", "::1" };
        Host = hostCandidates[0];
        Port = port > 0 ? port : 9222;
        this.currentPort=currentPort;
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
    public string HttpBase => BaseFor(Host,LivePort);

    static string BaseFor(string host,int port)
    {
        string bare = Regex.Replace(host, @"^\[|\]$", "");
        string h = bare.Contains(':') ? "[" + bare + "]" : bare;
        return "http://" + h + ":" + port;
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
        foreach (var w in waiters) w.Tcs.TrySetException(new CdpException("CDP client closed"));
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
        OnClose(old, reconnectAutomatically: !resetBudget);
        if (resetBudget)
            _ = ConnectAsync().ContinueWith(t => { if(t.IsFaulted) ScheduleReconnect(t.Exception.GetBaseException()); },TaskScheduler.Default);
    }

    bool IsOwnDebuggerUrl(string url) => IsOwnDebuggerUrl(url, LivePort);

    internal async Task<JsonNode> FindRendererTarget()
    {
        int expected=LivePort;
        if(expected is <1024 or >65535)throw new CdpException("Signal local port not available");
        var errors = new List<string>();
        foreach (string host in hostCandidates)
        {
            try
            {
                using var cts = new CancellationTokenSource(ProbeTimeoutMs);
                string text = await FetchJson(BaseFor(host,expected) + "/json", cts.Token);
                var targets = JsonNode.Parse(text) as JsonArray ?? new JsonArray();
                var pages = targets.Where(t => (string)t?["type"] == "page" && IsSignalBackgroundUrl((string)t?["url"])).ToList();
                if (pages.Count > 1) throw new CdpException(pages.Count + " background.html pages (not guessing which one is Signal)");
                if (pages.Count == 0) throw new CdpException("no background.html among " + targets.Count + " target(s)");
                if (!IsOwnDebuggerUrl((string)pages[0]["webSocketDebuggerUrl"])) throw new CdpException("background.html debugger address is not on this machine's port " + expected);
                if (LivePort != expected || !IsOwnDebuggerUrl((string)pages[0]["webSocketDebuggerUrl"], expected))
                    throw new CdpException("Signal local port changed during discovery");
                Host = host;
                return pages[0];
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
        // Publish the shared task before even a synchronous lookup failure can clear it.
        await Task.Yield();
        lock(gate)if(closing){connecting=null;return;}
        try { await ConnectOnce(); }
        catch
        {
            ClientWebSocket old;
            lock (gate) old = ws;
            if (old != null) OnClose(old);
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
        lock (gate)
        {
            if(closing || !IsOwnDebuggerUrl((string)page["webSocketDebuggerUrl"]))
            {
                socket.Dispose();
                if(closing)return;
                throw new CdpException("Signal local port changed");
            }
            ws = socket;
        }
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
            candidates.Clear(); verifiedIds = new(); candidatesVersion++; isolatedContextId = null; probeGeneration++; probing = false; contextState = "waiting";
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
            // 一个可用的隔离环境都没有：和原版一样算连接失败、按退避重连。
            // 有改名的候选还在确认（ContextState 说明原因）：连接本身是好的，不重连，确认后再就绪
            if (isolatedContextId == null && candidates.Count == 0) throw new CdpException("Signal isolated context not available");
            reconnectAttempts = 0;
        }
        Connected?.Invoke(page);
        FlushReady();
    }

    async Task ReceiveLoop(ClientWebSocket socket)
    {
        var buffer = new byte[64 * 1024];
        using var message = new MemoryStream();
        try
        {
            while (socket.State == WebSocketState.Open)
            {
                var r = await socket.ReceiveAsync(buffer, CancellationToken.None);
                if (r.MessageType == WebSocketMessageType.Close) break;
                if (message.Length + r.Count > 64L * 1024 * 1024) throw new CdpException("CDP message too large");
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
        finally { OnClose(socket); }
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
            if (rank > 0 && ctx["id"] is JsonValue idv0 && idv0.TryGetValue(out int id))
            {
                lock (gate) { candidates[id] = ((string)ctx["name"] ?? "", rank, ++ctxSeq); candidatesVersion++; }
                Reselect();
            }
            return;
        }
        if (method == "Runtime.executionContextDestroyed")
        {
            int destroyed = (int?)m["params"]?["executionContextId"] ?? -1;
            bool lost;
            lock (gate)
            {
                if (candidates.Remove(destroyed)) candidatesVersion++;
                lost = isolatedContextId == destroyed;
                if (lost) isolatedContextId = null;
            }
            if (lost) { RejectContextCommands(destroyed); ContextLost?.Invoke(); }
            Reselect();
            return;
        }
        if (method == "Runtime.executionContextsCleared")
        {
            lock (gate) { candidates.Clear(); verifiedIds = new(); candidatesVersion++; isolatedContextId = null; probeGeneration++; contextState = "waiting"; }
            RejectContextCommands(null);
            ContextLost?.Invoke();
            return;
        }
        if (method == "Runtime.bindingCalled") { Binding?.Invoke(m["params"]); return; }
        if (m["id"] is JsonValue idv && idv.TryGetValue(out long rid) && pending.TryRemove(rid, out var p))
        {
            if (m["error"] != null) p.Tcs.TrySetException(new CdpException("CDP error: " + m["error"].ToJsonString()));
            else p.Tcs.TrySetResult(m["result"]);
        }
    }

    // 按当前活着的候选重新选，和到达顺序无关：
    // 有 Electron 环境就用最新的那个；没有就到改名的候选里确认 Signal 数据，恰好一个确认了才用，否则不宣告就绪
    void Reselect()
    {
        int? pick = null; bool startProbe = false;
        lock (gate)
        {
            if (closing || !connected) return;
            var electron = candidates.Where(c => c.Value.Rank == 2).OrderByDescending(c => c.Value.Seq).Select(c => (int?)c.Key).FirstOrDefault();
            if (electron != null)
            {
                contextState = "electron";
                if (isolatedContextId != electron) pick = electron;
            }
            else if (isolatedContextId != null && candidates.ContainsKey(isolatedContextId.Value))
            {
                // 已确认的改名环境还在：没有新候选就不动；来了新的同级候选，重新确认唯一性（确认期间先保留当前的）
                if (candidates.Where(c => c.Value.Rank == 1).All(c => verifiedIds.Contains(c.Key))) return;
                if (!probing) { probing = true; startProbe = true; }
            }
            else if (candidates.Count == 0) { contextState = "waiting"; return; }
            else if (!probing) { probing = true; startProbe = true; }
            if (pick != null) isolatedContextId = pick;
        }
        if (pick != null) { ContextChanged?.Invoke(pick.Value); FlushReady(); }
        if (startProbe) _ = Task.Run(ProbeUnknown);
    }

    async Task ProbeUnknown()
    {
        int gen; long version; List<(int Id, string Name)> list;
        lock (gate) { gen = probeGeneration; version = candidatesVersion; list = candidates.Where(c => c.Value.Rank == 1).Select(c => (c.Key, c.Value.Name)).ToList(); }
        var ok = new List<(int Id, string Name)>();
        foreach (var c in list)
        {
            try
            {
                var r = await Send("Runtime.evaluate", new JsonObject { ["expression"] = SignalProbe, ["contextId"] = c.Id, ["returnByValue"] = true }, 3000);
                if (r?["result"]?["value"] is JsonValue v && v.TryGetValue(out bool b) && b) ok.Add(c);
            }
            catch { }
        }
        int? pick = null; int? lost = null; bool retry = false, stale = false;
        lock (gate)
        {
            probing = false;
            if (closing || !connected) return;
            // 确认期间页面整个重载了（环境全清）：这轮作废，按重载后的候选重新选（不然新来的候选没人确认）
            if (gen != probeGeneration) stale = true;
            else if (candidates.Any(c => c.Value.Rank == 2)) return;
            // 确认期间来了新环境或走了旧环境：这轮结果不算，马上按新的候选再确认一轮
            else if (version != candidatesVersion) { probing = true; _ = Task.Run(ProbeUnknown); return; }
            // 确认完时候选已经都走了（页面重载 / 关闭）：回到等待，不留 unconfirmed: 这种过时的状态
            else if (candidates.Count == 0) { contextState = "waiting"; verifiedIds = new(); }
            else
            {
                int? current = isolatedContextId != null && candidates.ContainsKey(isolatedContextId.Value) ? isolatedContextId : null;
                string names = string.Join(",", (ok.Count > 1 ? ok : list.Where(c => candidates.ContainsKey(c.Id)).ToList()).Select(c => c.Name));
                if (ok.Count == 1)
                {
                    verifiedIds = list.Select(c => c.Id).ToHashSet();
                    contextState = "confirmed:" + ok[0].Name;
                    if (current != ok[0].Id) { lost = current; pick = ok[0].Id; isolatedContextId = pick; }
                }
                else if (ok.Count == 0 && current != null)
                {
                    // 新来的都不是 Signal，当前这个这轮没答上（多半是忙）：之前确认过的仍是唯一一个，保留
                    verifiedIds = list.Select(c => c.Id).ToHashSet();
                }
                else
                {
                    // 不止一个像 Signal 的（或一个都没确认）：不宣告就绪，已选的也撤掉，稍后再确认
                    lost = current; isolatedContextId = null;
                    verifiedIds = new();
                    contextState = (ok.Count > 1 ? "ambiguous:" : "unconfirmed:") + names;
                    retry = candidates.Count > 0;   // Signal 可能还在启动 / 多余的环境可能会走：稍后再确认
                }
            }
        }
        if (stale) { Reselect(); return; }
        if (lost != null) { RejectContextCommands(lost.Value); ContextLost?.Invoke(); }
        if (pick != null) { ContextChanged?.Invoke(pick.Value); FlushReady(); }
        if (retry)
        {
            await Task.Delay(ProbeRetryMs);
            lock (gate) if (gen != probeGeneration) return;
            Reselect();
        }
    }

    void RejectContextCommands(int? contextId)
    {
        foreach (var kv in pending)
        {
            var e = kv.Value;
            if (e.ContextId == null || (contextId != null && e.ContextId != contextId)) continue;
            if (!pending.TryRemove(kv.Key, out _)) continue;
            e.Tcs.TrySetException(new CdpException("CDP execution context lost; operation result unknown"));
        }
    }

    void OnClose(ClientWebSocket socket, bool reconnectAutomatically = true)
    {
        bool reconnect;
        lock (gate)
        {
            if (socket == null || Interlocked.CompareExchange(ref ws, null, socket) != socket) return;
            connected = false;
            isolatedContextId = null;
            candidates.Clear(); verifiedIds = new(); candidatesVersion++; probeGeneration++; probing = false; contextState = "waiting";
            reconnect = !closing && reconnectAutomatically;
        }
        try { socket.Abort(); } catch { } finally { socket.Dispose(); }
        foreach (var kv in pending)
        {
            if (!pending.TryRemove(kv.Key, out var e)) continue;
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
            if (closing || connected || reconnectTimer != null) return;
            if (reconnectAttempts >= 6) { _ = Task.Run(() => RecoveryExhausted?.Invoke()); return; }
            delay = (int)Math.Min(2000 * Math.Pow(2, reconnectAttempts), 30000);
            System.Threading.Timer scheduled=null;
            reconnectTimer = scheduled = new System.Threading.Timer(_ =>
            {
                lock (gate)
                {
                    if (scheduled!=reconnectTimer) return;
                    scheduled.Dispose();
                    reconnectTimer=null;
                    if (closing || connected) return;
                    reconnectAttempts++;
                }
                _ = ConnectAsync().ContinueWith(t => { if (t.IsFaulted) ScheduleReconnect(t.Exception.GetBaseException()); }, TaskScheduler.Default);
            }, null, delay, Timeout.Infinite);
        }
        Reconnecting?.Invoke(err);
    }

    // Never release the writer until the actual frame has completed or aborted.
    async Task WatchWrite(ClientWebSocket socket, Task write, CancellationToken deadline)
    {
        try { await write.WaitAsync(deadline); }
        catch (OperationCanceledException) when (deadline.IsCancellationRequested)
        {
            try
            {
                bool current;
                lock (gate) current = ws == socket;
                if (current && !write.IsCompleted)
                {
                    try { socket.Abort(); } catch (ObjectDisposedException) { }
                    OnClose(socket);
                }
            }
            finally { await write; }
        }
    }

    public async Task<JsonNode> Send(string method, JsonObject parameters = null, int timeoutMs = 60000, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        parameters ??= new JsonObject();
        ClientWebSocket socket;
        lock (gate) socket = ws;
        if (socket == null || socket.State != WebSocketState.Open) throw new CdpException("CDP not connected");
        long id = Interlocked.Increment(ref nextId);
        int? ctx = parameters["contextId"] is JsonValue c1 ? (int)c1 : parameters["executionContextId"] is JsonValue c2 ? (int)c2 : null;
        byte[] bytes = Encoding.UTF8.GetBytes(new JsonObject { ["id"] = id, ["method"] = method, ["params"] = parameters }.ToJsonString());
        using var timer = new CancellationTokenSource(timeoutMs);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct, timer.Token);
        var entry = new Pending { Tcs = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously), ContextId = ctx };
        pending[id] = entry;
        using var registration = deadline.Token.Register(() =>
        {
            if (!pending.TryRemove(id, out _)) return;
            if (ct.IsCancellationRequested) entry.Tcs.TrySetCanceled(ct);
            else entry.Tcs.TrySetException(new CdpException("CDP command timed out: " + method + ". Its result is unknown; it was not retried."));
        });
        try
        {
            await sendLock.WaitAsync(deadline.Token);
            try
            {
                // Never cancel a frame mid-write on the shared socket or replay an uncertain command.
                if (!deadline.IsCancellationRequested && pending.ContainsKey(id))
                {
                    var write = socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
                    await WatchWrite(socket, write, deadline.Token);
                }
            }
            finally { sendLock.Release(); }
        }
        catch (OperationCanceledException) when (deadline.IsCancellationRequested)
        {
            // The registration completes the pending task with the correct reason.
        }
        catch (Exception e)
        {
            if (pending.TryRemove(id, out _)) entry.Tcs.TrySetException(e);
        }
        return await entry.Tcs.Task;
    }

    // 等到隔离上下文可用（或超时）
    public async Task WhenReady(int timeoutMs = 15000, CancellationToken ct = default)
    {
        ReadyWaiter w;
        lock (gate)
        {
            if (closing) throw new CdpException("CDP client closed");
            if (connected && isolatedContextId != null) return;
            w = new ReadyWaiter();
            readyWaiters.Add(w);
        }
        try { await w.Tcs.Task.WaitAsync(TimeSpan.FromMilliseconds(timeoutMs), ct); }
        catch (TimeoutException) { throw new CdpException("Timed out waiting for Signal CDP connection"); }
        finally { lock (gate) readyWaiters.Remove(w); }
    }

    void FlushReady()
    {
        List<ReadyWaiter> list;
        lock (gate)
        {
            if (!(connected && isolatedContextId != null)) return;
            list = readyWaiters.ToList(); readyWaiters.Clear();
        }
        foreach (var w in list) w.Tcs.TrySetResult();
    }

    // 在 Signal 的隔离上下文里执行表达式
    public async Task<JsonNode> Evaluate(string expression, bool awaitPromise = true, bool returnByValue = true, bool retryOnContextLoss = false, int timeoutMs = 60000, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        await WhenReady(ct: ct);
        int? ctx;
        lock (gate) ctx = isolatedContextId;
        JsonObject Params(int? context) => new()
        {
            ["expression"] = expression, ["contextId"] = context, ["returnByValue"] = returnByValue,
            ["awaitPromise"] = awaitPromise, ["userGesture"] = true,
        };
        JsonNode result;
        try { result = await Send("Runtime.evaluate", Params(ctx), timeoutMs, ct); }
        catch (Exception e) when (retryOnContextLoss && Regex.IsMatch(e.Message, "context", RegexOptions.IgnoreCase))
        {
            await WhenReady(ct: ct);
            lock (gate) ctx = isolatedContextId;
            result = await Send("Runtime.evaluate", Params(ctx), timeoutMs, ct);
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
