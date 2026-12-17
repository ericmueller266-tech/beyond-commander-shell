using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

// 网页桥 CDP 客户端（src/SignalBridge/CdpClient.cs）：在假的 Signal 调试端口上测选哪个隔离环境。
// 真机上见到的情况：指挥舱内嵌桌面端后，页面上除了 Electron 的预加载环境，还有多个 bt_sd_* 隔离环境，
// Runtime.enable 重放时它们排在 Electron 环境后面。原 cdp.js 用最后一个，网页桥重启后就一直读不到消息。
static class CdpTests
{
    sealed class FakeSignalPage : IDisposable
    {
        readonly TcpListener tcp = new(IPAddress.Loopback, 0);
        public readonly int Port;
        volatile WebSocket socket;
        readonly SemaphoreSlim sendLock = new(1, 1);
        public List<JsonObject> ReplayContexts = new();
        public readonly List<int> EvaluatedIn = new();

        public FakeSignalPage()
        {
            tcp.Start();
            Port = ((IPEndPoint)tcp.LocalEndpoint).Port;
            _ = Task.Run(Serve);
        }

        public static JsonObject Ctx(int id, string name, string type) => new()
        {
            ["id"] = id, ["origin"] = "file://", ["name"] = name,
            ["auxData"] = new JsonObject { ["isDefault"] = type == "default", ["type"] = type, ["frameId"] = "F" },
        };

        // 极简 HTTP：GET /json 回目标列表；带 Upgrade 的请求做 WebSocket 握手
        async Task Serve()
        {
            while (true)
            {
                TcpClient client;
                try { client = await tcp.AcceptTcpClientAsync(); } catch { return; }
                _ = Task.Run(async () =>
                {
                    var stream = client.GetStream();
                    var head = new StringBuilder();
                    var one = new byte[1];
                    while (!head.ToString().EndsWith("\r\n\r\n") && await stream.ReadAsync(one) == 1) head.Append((char)one[0]);
                    string req = head.ToString();
                    var key = System.Text.RegularExpressions.Regex.Match(req, @"Sec-WebSocket-Key:\s*(\S+)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (key.Success)
                    {
                        string accept = Convert.ToBase64String(System.Security.Cryptography.SHA1.HashData(Encoding.ASCII.GetBytes(key.Groups[1].Value + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
                        await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n"));
                        var ws = WebSocket.CreateFromStream(stream, true, null, Timeout.InfiniteTimeSpan);
                        socket = ws;
                        await Pump(ws);
                        client.Dispose();
                        return;
                    }
                    var targets = new JsonArray(new JsonObject
                    {
                        ["id"] = "P", ["type"] = "page", ["title"] = "Signal",
                        ["url"] = "file:///C:/Signal/resources/app.asar/background.html",
                        ["webSocketDebuggerUrl"] = "ws://127.0.0.1:" + Port + "/devtools/page/P",
                    });
                    byte[] body = Encoding.UTF8.GetBytes(targets.ToJsonString());
                    await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n"));
                    await stream.WriteAsync(body);
                    client.Dispose();
                });
            }
        }
        public async Task Push(JsonObject msg)
        {
            byte[] b = Encoding.UTF8.GetBytes(msg.ToJsonString());
            await sendLock.WaitAsync();
            try { await socket.SendAsync(b, WebSocketMessageType.Text, true, CancellationToken.None); }
            finally { sendLock.Release(); }
        }

        public Task Created(JsonObject ctx) => Push(new JsonObject { ["method"] = "Runtime.executionContextCreated", ["params"] = new JsonObject { ["context"] = ctx } });
        public Task Destroyed(int id) => Push(new JsonObject { ["method"] = "Runtime.executionContextDestroyed", ["params"] = new JsonObject { ["executionContextId"] = id } });

        async Task Pump(WebSocket ws)
        {
            var buf = new byte[65536];
            var ms = new MemoryStream();
            try
            {
                while (ws.State == WebSocketState.Open)
                {
                    var r = await ws.ReceiveAsync(buf, CancellationToken.None);
                    if (r.MessageType == WebSocketMessageType.Close) return;
                    ms.Write(buf, 0, r.Count);
                    if (!r.EndOfMessage) continue;
                    var msg = JsonNode.Parse(Encoding.UTF8.GetString(ms.ToArray()));
                    ms.SetLength(0);
                    long id = (long)msg["id"];
                    string method = (string)msg["method"];
                    if (method == "Runtime.enable")
                        foreach (var ctx in ReplayContexts) await Created((JsonObject)ctx.DeepClone());
                    JsonNode result = new JsonObject();
                    if (method == "Runtime.evaluate")
                    {
                        int ctxId = (int?)msg["params"]?["contextId"] ?? 0;
                        lock (EvaluatedIn) EvaluatedIn.Add(ctxId);
                        result = new JsonObject { ["result"] = new JsonObject { ["type"] = "number", ["value"] = ctxId } };
                    }
                    await Push(new JsonObject { ["id"] = id, ["result"] = result });
                }
            }
            catch { }
        }

        public void Dispose() { try { tcp.Stop(); socket?.Abort(); } catch { } }
    }

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
        bool WaitFor(Func<bool> cond, int ms = 3000) { var end = DateTime.UtcNow.AddMilliseconds(ms); while (DateTime.UtcNow < end) { if (cond()) return true; Thread.Sleep(20); } return cond(); }

        // ---- 规则 ----
        Check(CdpClient.ContextRank(FakeSignalPage.Ctx(2, "Electron Isolated Context", "isolated")) == 2 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(5, "bt_sd_6f96a9a24f0a4dc9a8f17a9270d34b16", "isolated")) == 0 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(6, "Some Other World", "isolated")) == 1 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(1, "", "default")) == 0 &&
              CdpClient.ContextRank(null) == 0,
              "cdp context rank: Electron preload world first, other isolated as fallback, cockpit bt_* and main world never");

        // ---- 真机上的重放顺序（2026-12-17 Account4：8 个 bt_sd_* 环境，Electron 环境排在中间）----
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject>
            {
                FakeSignalPage.Ctx(10, "bt_sd_6f96a9a24f0a4dc9a8f17a9270d34b16", "isolated"),
                FakeSignalPage.Ctx(9, "bt_sd_f80a8b4ca3dd454fa6af8d5f6d7565dd", "isolated"),
                FakeSignalPage.Ctx(8, "bt_sd_d2b74ae010af4d31a1f81c5f805435ce", "isolated"),
                FakeSignalPage.Ctx(7, "bt_sd_860dc2f5c5094db3b4ae1d7208bab41c", "isolated"),
                FakeSignalPage.Ctx(4, "bt_sd_c452425202c6424390d0e6b4a21d8e78", "isolated"),
                FakeSignalPage.Ctx(3, "bt_sd_568d3b17750c49c79c0e2caa865f8940", "isolated"),
                FakeSignalPage.Ctx(2, "Electron Isolated Context", "isolated"),
                FakeSignalPage.Ctx(6, "bt_sd_7f2e9738633e4e65aba7b73030700be1", "isolated"),
                FakeSignalPage.Ctx(12, "bt_sd_b76dec44418f4be1acddcc9749a098d4", "isolated"),
                FakeSignalPage.Ctx(1, "", "default"),
            };
            using var cdp = new CdpClient("127.0.0.1", page.Port);
            int changes = 0, lost = 0;
            cdp.ContextChanged += _ => Interlocked.Increment(ref changes);
            cdp.ContextLost += () => Interlocked.Increment(ref lost);
            int disconnects = 0, connectedEvents = 0;
            cdp.Disconnected += () => Interlocked.Increment(ref disconnects);
            cdp.Connected += _ => Interlocked.Increment(ref connectedEvents);
            cdp.Start();
            string err = "";
            try { cdp.WhenReady(5000).Wait(); } catch (Exception e) { err = e.GetBaseException().Message; }
            WaitFor(() => connectedEvents == 1);   // 连接流程（含等重放事件的 300 ms）走完再往下
            Check(err == "" && cdp.IsConnected && cdp.IsolatedContextId == 2, "cdp: bridge restarted after embedding -> Signal's own world (2), not the last bt_sd world (12)" + (err == "" ? "" : " (" + err + ")"));
            int evaluated = -1;
            try { evaluated = (int)cdp.Evaluate("1").Result; } catch { }
            Check(evaluated == 2, "cdp: evaluate runs in Signal's own world");

            // 接上之后指挥舱再接管一次（又加一个 bt_sd 环境）：不能跟过去
            int before = changes;
            page.Created(FakeSignalPage.Ctx(30, "bt_sd_0123456789abcdef0123456789abcdef", "isolated")).Wait();
            page.Created(FakeSignalPage.Ctx(31, "Some Other World", "isolated")).Wait();
            Thread.Sleep(200);
            Check(cdp.IsolatedContextId == 2 && changes == before, "cdp: later bt_sd / lower-ranked worlds do not take over");

            // 页面重载：Electron 环境销毁、重建；重建前先来的 bt_sd 环境不能被选中
            page.Destroyed(2).Wait();
            Check(WaitFor(() => cdp.IsolatedContextId == null && lost == 1), "cdp: Signal's world destroyed -> context lost");
            page.Created(FakeSignalPage.Ctx(40, "bt_sd_fedcba9876543210fedcba9876543210", "isolated")).Wait();
            Thread.Sleep(200);
            Check(cdp.IsolatedContextId == null, "cdp: after reload, a bt_sd world alone is not used");
            page.Created(FakeSignalPage.Ctx(41, "Electron Isolated Context", "isolated")).Wait();
            Check(WaitFor(() => cdp.IsolatedContextId == 41), "cdp: after reload, Signal's new world is picked up");
            Check(disconnects == 0 && connectedEvents == 1, "cdp: reload handled on the same connection (no reconnect)");
        }

        // ---- 没有叫 Electron Isolated Context 的环境（Signal 将来改名）：退回到不是 bt_* 的隔离环境 ----
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject>
            {
                FakeSignalPage.Ctx(3, "Preload World", "isolated"),
                FakeSignalPage.Ctx(5, "bt_sd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "isolated"),
                FakeSignalPage.Ctx(1, "", "default"),
            };
            using var cdp = new CdpClient("127.0.0.1", page.Port);
            cdp.Start();
            try { cdp.WhenReady(5000).Wait(); } catch { }
            Check(cdp.IsolatedContextId == 3, "cdp: renamed preload world still found, bt_sd world skipped");
        }

        // ---- 只有指挥舱自己的环境：宁可连不上，也不连错 ----
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject>
            {
                FakeSignalPage.Ctx(5, "bt_sd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "isolated"),
                FakeSignalPage.Ctx(1, "", "default"),
            };
            using var cdp = new CdpClient("127.0.0.1", page.Port);
            cdp.Start();
            Thread.Sleep(1200);
            Check(cdp.IsolatedContextId == null && !cdp.IsConnected, "cdp: only cockpit worlds present -> not connected (no wrong world)");
        }
        return fails;
    }
}
