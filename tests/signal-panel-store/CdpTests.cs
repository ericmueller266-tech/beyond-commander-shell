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
        public volatile string InstallerError;
        public readonly SemaphoreSlim InstallerSeen = new(0);
        // 哪些环境里“有 Signal 的数据”（回答 CdpClient.SignalProbe）
        public readonly HashSet<int> SignalData = new();
        public int Probes;
        // 回答 SignalProbe 前先等这么久（模拟确认还在路上时页面变了）
        public int ProbeDelayMs;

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

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        public void PushLargeBinding(int length) => Push(new JsonObject
        {
            ["method"] = "Runtime.bindingCalled",
            ["params"] = new JsonObject { ["payload"] = new string('x',length) }
        }).GetAwaiter().GetResult();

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
                        if ((string)msg["params"]?["expression"] == CdpClient.SignalProbe)
                        {
                            bool has; lock (SignalData) has = SignalData.Contains(ctxId);
                            Interlocked.Increment(ref Probes);
                            if (ProbeDelayMs > 0) await Task.Delay(ProbeDelayMs);
                            result = new JsonObject { ["result"] = new JsonObject { ["type"] = "boolean", ["value"] = has } };
                        }
                        else
                        {
                            lock (EvaluatedIn) EvaluatedIn.Add(ctxId);
                            if (((string)msg["params"]?["expression"])?.StartsWith("(function nativeLinkView(") == true)
                            {
                                var error = InstallerError;
                                InstallerSeen.Release();
                                if (error == "timeout") continue;
                                if (error == "context")
                                {
                                    await Push(new JsonObject { ["id"] = id, ["error"] = new JsonObject { ["message"] = "Cannot find context with specified id" } });
                                    continue;
                                }
                                result = error == null ? JsonNode.Parse("""{"result":{"value":{"stage":"waiting"}}}""")
                                    : new JsonObject { ["exceptionDetails"] = new JsonObject { ["exception"] =
                                        new JsonObject { ["description"] = "Error: " + error + "\n    at secret-stack" } } };
                                await Push(new JsonObject { ["id"] = id, ["result"] = result });
                                continue;
                            }
                            result = new JsonObject { ["result"] = new JsonObject { ["type"] = "number", ["value"] = ctxId } };
                            if ((string)msg["params"]?["expression"] == "window.__sb.ping()")
                                result = JsonNode.Parse("""{"result":{"type":"object","value":{"me":{"id":"fixture"},"conversationCount":3}}}""").AsObject();
                        }
                    }
                    await Push(new JsonObject { ["id"] = id, ["result"] = result });
                }
            }
            catch { }
        }

        public void Dispose() { try { tcp.Stop(); socket?.Abort(); } catch { } }
    }

    public static int Run(bool testListener=false)
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }
        bool WaitFor(Func<bool> cond, int ms = 3000) { var end = DateTime.UtcNow.AddMilliseconds(ms); while (DateTime.UtcNow < end) { if (cond()) return true; Thread.Sleep(20); } return cond(); }
        // 屏障：假页面按顺序发消息，这条命令的回复一定排在之前推送的事件后面；回复到了，前面的事件就都处理过了（不靠固定休眠）
        void Barrier(CdpClient c) => c.Send("Test.barrier", null, 5000).Wait();
        // 改名环境的确认至少再跑完 n 轮（每轮都问过所有候选）
        bool ProbeRounds(FakeSignalPage p, int n, int candidates) { int start = Volatile.Read(ref p.Probes); return WaitFor(() => Volatile.Read(ref p.Probes) >= start + n * candidates, 5000); }

        // ---- 规则 ----
        Check(CdpClient.ContextRank(FakeSignalPage.Ctx(2, "Electron Isolated Context", "isolated")) == 2 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(5, "bt_sd_6f96a9a24f0a4dc9a8f17a9270d34b16", "isolated")) == 0 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(5, "bt_patch", "isolated")) == 0 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(6, "Some Other World", "isolated")) == 1 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(7, "bt_other", "isolated")) == 1 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(8, "bt_sd_short", "isolated")) == 1 &&
              CdpClient.ContextRank(FakeSignalPage.Ctx(1, "", "default")) == 0 &&
              CdpClient.ContextRank(null) == 0,
              "cdp context rank: Electron preload world first; only the cockpit's own worlds (bt_patch, bt_sd_<32 hex>) and the main world are never used; other names need confirming");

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
            lock (page.SignalData) page.SignalData.Add(31);   // 就算它看起来也有数据，Electron 环境还在就不换
            Barrier(cdp);
            Check(cdp.IsolatedContextId == 2 && changes == before && cdp.ContextState == "electron", "cdp: later bt_sd / lower-ranked worlds do not take over");

            // 页面重载：Electron 环境销毁、重建；重建前先来的 bt_sd 环境不能被选中
            // 页面重载：Electron 环境销毁；旧页面上的 31（看起来有数据）也一起销毁
            page.Destroyed(2).Wait();
            page.Destroyed(31).Wait();
            Barrier(cdp);
            Check(cdp.IsolatedContextId == null && lost == 1, "cdp: Signal's world destroyed -> context lost");
            page.Created(FakeSignalPage.Ctx(40, "bt_sd_fedcba9876543210fedcba9876543210", "isolated")).Wait();
            Barrier(cdp);
            Check(cdp.IsolatedContextId == null && !cdp.IsConnected && cdp.ContextState == "waiting", "cdp: after reload, a bt_sd world alone is not used");
            page.Created(FakeSignalPage.Ctx(41, "Electron Isolated Context", "isolated")).Wait();
            Barrier(cdp);
            Check(cdp.IsolatedContextId == 41 && cdp.IsConnected, "cdp: after reload, Signal's new world is picked up");
            Check(disconnects == 0 && connectedEvents == 1, "cdp: reload handled on the same connection (no reconnect)");

            // A long-lived connection should not keep a media-sized frame
            // alive after decoding. Compare the same warmed process on either
            // side of a peer disconnect so shared pools are already populated.
            const int payloadSize = 6 * 1024 * 1024;
            int received = 0;
            cdp.Binding += data => Interlocked.Exchange(ref received, ((string)data["payload"]).Length);
            page.PushLargeBinding(payloadSize);
            Barrier(cdp);
            Check(received == payloadSize && (int)cdp.Evaluate("1").Result == 41,
                "cdp: fragmented media-sized event and subsequent small command arrive intact");
            long live = GC.GetTotalMemory(forceFullCollection:true);
            page.Dispose();
            Check(WaitFor(() => Volatile.Read(ref disconnects) == 1), "cdp: remote socket closed after large frame");
            cdp.Close();
            long afterDisconnect = GC.GetTotalMemory(forceFullCollection:true);
            Check(live - afterDisconnect < payloadSize / 2,
                $"cdp: idle connection releases large frame before disconnect, live={live}, closed={afterDisconnect}, delta={live-afterDisconnect}");
        }

        // ---- 没有叫 Electron Isolated Context 的环境（Signal 将来改名）----
        // 改名的环境都同级：不按到达顺序选，要在里面确认看得到 Signal 的数据，恰好一个确认了才用。正反两种顺序结果必须一样
        foreach (bool reversed in new[] { false, true })
        {
            using var page = new FakeSignalPage();
            var worlds = new List<JsonObject> { FakeSignalPage.Ctx(3, "Preload World", "isolated"), FakeSignalPage.Ctx(4, "Some Other World", "isolated") };
            if (reversed) worlds.Reverse();
            worlds.Add(FakeSignalPage.Ctx(5, "bt_sd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "isolated"));
            worlds.Add(FakeSignalPage.Ctx(1, "", "default"));
            page.ReplayContexts = worlds;
            page.SignalData.Add(3);
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            cdp.Start();
            string err = "";
            try { cdp.WhenReady(5000).Wait(); } catch (Exception e) { err = e.GetBaseException().Message; }
            int evaluated = -1;
            try { evaluated = (int)cdp.Evaluate("1").Result; } catch { }
            Check(err == "" && cdp.IsolatedContextId == 3 && evaluated == 3 && cdp.ContextState == "confirmed:Preload World",
                  "cdp: renamed preload world confirmed by its Signal data, not by arrival order (" + (reversed ? "unrelated world first" : "unrelated world last") + ")");
        }

        // 只有一个无关的改名环境（里面没有 Signal 数据）：不宣告就绪、不重连，状态说明原因
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject> { FakeSignalPage.Ctx(4, "Some Other World", "isolated"), FakeSignalPage.Ctx(1, "", "default") };
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            int disconnects = 0, connectedEvents = 0;
            cdp.Disconnected += () => Interlocked.Increment(ref disconnects);
            cdp.Connected += _ => Interlocked.Increment(ref connectedEvents);
            cdp.Start();
            WaitFor(() => connectedEvents == 1, 5000);
            Check(ProbeRounds(page, 3, 1), "cdp: unrelated-only world keeps being re-checked");
            Check(cdp.IsolatedContextId == null && !cdp.IsConnected && cdp.ContextState == "unconfirmed:Some Other World" && disconnects == 0,
                  "cdp: only an unrelated world -> not ready, diagnosable state, no reconnect loop (" + cdp.ContextState + ")");
            bool timedOut = false;
            try { cdp.WhenReady(300).Wait(); } catch { timedOut = true; }
            Check(timedOut, "cdp: only an unrelated world -> evaluate waits instead of running in the wrong world");
            // Signal 启动慢：数据后来才出现在这个环境里 -> 确认后就绪
            lock (page.SignalData) page.SignalData.Add(4);
            Check(WaitFor(() => cdp.IsolatedContextId == 4 && cdp.IsConnected && cdp.ContextState == "confirmed:Some Other World"), "cdp: renamed world confirmed once Signal's data appears");
        }

        // 两个改名环境都像 Signal：不猜，报 ambiguous
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject> { FakeSignalPage.Ctx(3, "Preload World", "isolated"), FakeSignalPage.Ctx(4, "Other Preload", "isolated"), FakeSignalPage.Ctx(1, "", "default") };
            page.SignalData.Add(3); page.SignalData.Add(4);
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            cdp.Start();
            Check(ProbeRounds(page, 3, 2), "cdp: ambiguous worlds keep being re-checked");
            Check(cdp.IsolatedContextId == null && !cdp.IsConnected && cdp.ContextState.StartsWith("ambiguous:"), "cdp: two worlds both look like Signal -> not ready, ambiguous (" + cdp.ContextState + ")");
            // 其中一个消失（页面清理）-> 剩下的那个确认后就绪
            page.Destroyed(4).Wait();
            Check(WaitFor(() => cdp.IsolatedContextId == 3 && cdp.IsConnected), "cdp: ambiguity resolved when one world goes away");
        }

        // 分阶段到达：先确认 A 就绪，之后来了同样像 Signal 的 B -> 重新确认唯一性，变成 ambiguous、撤掉 A、不就绪；
        // 先走的那个消失后，剩下的确认后恢复。正反两种顺序（3 先 / 4 先）结果对称
        foreach (bool threeFirst in new[] { true, false })
        {
            using var page = new FakeSignalPage();
            var a = threeFirst ? FakeSignalPage.Ctx(3, "Preload World", "isolated") : FakeSignalPage.Ctx(4, "Other Preload", "isolated");
            var b = threeFirst ? FakeSignalPage.Ctx(4, "Other Preload", "isolated") : FakeSignalPage.Ctx(3, "Preload World", "isolated");
            int aId = (int)a["id"], bId = (int)b["id"];
            string order = threeFirst ? "3 then 4" : "4 then 3";
            page.ReplayContexts = new List<JsonObject> { a, FakeSignalPage.Ctx(1, "", "default") };
            page.SignalData.Add(3); page.SignalData.Add(4);
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            int lost = 0, changes = 0;
            cdp.ContextLost += () => Interlocked.Increment(ref lost);
            cdp.ContextChanged += _ => Interlocked.Increment(ref changes);
            cdp.Start();
            string err = "";
            try { cdp.WhenReady(5000).Wait(); } catch (Exception e) { err = e.GetBaseException().Message; }
            Check(err == "" && cdp.IsolatedContextId == aId && cdp.ContextState == "confirmed:" + (string)a["name"], "cdp: staged arrival (" + order + "): first world confirmed alone");
            page.Created((JsonObject)b.DeepClone()).Wait();
            Check(WaitFor(() => cdp.IsolatedContextId == null && !cdp.IsConnected && cdp.ContextState.StartsWith("ambiguous:")) && lost == 1,
                  "cdp: staged arrival (" + order + "): a second Signal-like world arrives -> uniqueness re-checked, not ready, ambiguous (" + cdp.ContextState + ", lost " + lost + ")");
            bool waited = false;
            try { cdp.WhenReady(300).Wait(); } catch { waited = true; }
            Check(waited, "cdp: staged arrival (" + order + "): while ambiguous, evaluate waits instead of picking either world");
            page.Destroyed(aId).Wait();
            Check(WaitFor(() => cdp.IsolatedContextId == bId && cdp.IsConnected && cdp.ContextState == "confirmed:" + (string)b["name"]),
                  "cdp: staged arrival (" + order + "): ambiguity resolved -> the remaining world is confirmed and used");
            int evaluated = -1;
            try { evaluated = (int)cdp.Evaluate("1").Result; } catch { }
            Check(evaluated == bId && changes == 2, "cdp: staged arrival (" + order + "): evaluate runs in the remaining world after recovery");
        }

        // 分阶段到达（反例）：确认 A 后来了一个没有 Signal 数据的改名环境 -> 也会重新确认，但 A 仍是唯一的，保留、不掉线
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject> { FakeSignalPage.Ctx(3, "Preload World", "isolated"), FakeSignalPage.Ctx(1, "", "default") };
            page.SignalData.Add(3);
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            int lost = 0;
            cdp.ContextLost += () => Interlocked.Increment(ref lost);
            cdp.Start();
            try { cdp.WhenReady(5000).Wait(); } catch { }
            int before = Volatile.Read(ref page.Probes);
            page.Created(FakeSignalPage.Ctx(4, "Some Other World", "isolated")).Wait();
            Check(WaitFor(() => Volatile.Read(ref page.Probes) >= before + 2), "cdp: late unrelated world -> both worlds re-checked");
            Barrier(cdp);
            Check(cdp.IsolatedContextId == 3 && cdp.IsConnected && lost == 0 && cdp.ContextState == "confirmed:Preload World",
                  "cdp: late unrelated world -> confirmed world kept, no context loss (" + cdp.ContextState + ")");
            int after = Volatile.Read(ref page.Probes);
            page.Created(FakeSignalPage.Ctx(8, "bt_sd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "isolated")).Wait();
            Barrier(cdp);
            Check(Volatile.Read(ref page.Probes) == after && cdp.IsolatedContextId == 3, "cdp: cockpit world arriving later is not probed and changes nothing");
        }

        // 确认还在路上时候选全走了（页面重载 / 关闭）：状态回到 waiting，不被这轮过时的结果改成 unconfirmed:
        using (var page = new FakeSignalPage { ProbeDelayMs = 300 })
        {
            page.ReplayContexts = new List<JsonObject> { FakeSignalPage.Ctx(3, "Some Other World", "isolated"), FakeSignalPage.Ctx(1, "", "default") };
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            int connectedEvents = 0;
            cdp.Connected += _ => Interlocked.Increment(ref connectedEvents);
            cdp.Start();
            Check(WaitFor(() => connectedEvents == 1 && Volatile.Read(ref page.Probes) >= 1, 5000), "cdp: probe in flight before the world goes away");
            page.Destroyed(3).Wait();
            Barrier(cdp);   // 排在迟到的确认回复后面：回复到了，这轮确认的结果已经在处理
            Check(!WaitFor(() => cdp.ContextState != "waiting", 500) && !cdp.IsConnected,
                  "cdp: every candidate left while probing -> state stays waiting (" + cdp.ContextState + ")");
        }

        // 改名环境重载后不能误就绪：旧环境销毁，先来无关环境和 bt_sd，不就绪；新的 Signal 环境确认后才就绪
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject> { FakeSignalPage.Ctx(3, "Preload World", "isolated"), FakeSignalPage.Ctx(1, "", "default") };
            page.SignalData.Add(3);
            using var cdp = new CdpClient("127.0.0.1", page.Port) { ProbeRetryMs = 100 };
            int lost = 0;
            cdp.ContextLost += () => Interlocked.Increment(ref lost);
            cdp.Start();
            try { cdp.WhenReady(5000).Wait(); } catch { }
            Check(cdp.IsolatedContextId == 3, "cdp: renamed world selected before reload");
            page.Destroyed(3).Wait();
            page.Created(FakeSignalPage.Ctx(7, "Some Other World", "isolated")).Wait();
            page.Created(FakeSignalPage.Ctx(8, "bt_sd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "isolated")).Wait();
            Barrier(cdp);
            Check(ProbeRounds(page, 2, 1), "cdp: after reload the remaining unknown world is re-checked");
            Check(cdp.IsolatedContextId == null && !cdp.IsConnected && lost == 1 && cdp.ContextState == "unconfirmed:Some Other World",
                  "cdp: after reload, unrelated / bt_sd worlds do not make the bridge ready (" + cdp.ContextState + ")");
            lock (page.SignalData) page.SignalData.Add(9);
            page.Created(FakeSignalPage.Ctx(9, "Preload World", "isolated")).Wait();
            Check(WaitFor(() => cdp.IsolatedContextId == 9 && cdp.IsConnected), "cdp: after reload, the new Signal world is confirmed and used");
            int evaluated = -1;
            try { evaluated = (int)cdp.Evaluate("1").Result; } catch { }
            Check(evaluated == 9, "cdp: evaluate after reload runs in the confirmed world");
        }

        // ---- 只连本机的官方 Signal：非本机地址、网站上同名的 background.html、指向别处的调试地址一律拒绝 ----
        {
            foreach (string bad in new[] { "192.168.1.5", "10.0.0.1", "example.com", "127.0.0.1.evil.com", "0.0.0.0", "::", "[2001:db8::1]", "localhost.evil.com" })
            {
                bool refused = false;
                try { new CdpClient(bad, 9222).Dispose(); } catch (ArgumentException) { refused = true; }
                Check(refused, "cdp: non-loopback host refused at construction (" + bad + ")");
            }
            bool allOk = true;
            foreach (string good in new[] { "127.0.0.1", "::1", "[::1]", "localhost", "LOCALHOST", "127.0.0.2" })
                try { new CdpClient(good, 9222).Dispose(); } catch { allOk = false; }
            Check(allOk, "cdp: loopback hosts accepted (127.0.0.1, ::1, [::1], localhost, 127.0.0.2)");

            const int port = 9555;
            JsonObject Target(string url, string ws = null, string type = "page") => new()
            {
                ["id"] = "T", ["type"] = type, ["title"] = "Signal", ["url"] = url,
                ["webSocketDebuggerUrl"] = ws ?? "ws://127.0.0.1:" + port + "/devtools/page/T",
            };
            var fixture = Directory.CreateTempSubdirectory("bridge-port-");
            try
            {
                var file = Path.Combine(fixture.FullName,"DevToolsActivePort");
                int[] owners = [123];
                int ReadPort() => BridgeHost.ReadDevtoolsPort(file,fixture.FullName,
                    _ => owners, (pid,dir) => pid == 123 && dir == fixture.FullName);
                Check(ReadPort()==0,"host: missing port file never falls back to account number");
                foreach (var invalid in new[] {"", "invalid", "1023", "65536"})
                {
                    File.WriteAllText(file,invalid);
                    Check(ReadPort()==0,"host: reject invalid port " + invalid);
                }
                File.WriteAllText(file,"9355\n/browser");
                Check(ReadPort()==9355,"host: current account owns listener");
                owners = [124];
                Check(ReadPort()==0,"host: stale port reassigned to other account");
                owners = [123,124];
                Check(ReadPort()==0,"host: ambiguous port ownership");
                owners = [123];
                File.WriteAllText(file,"9356");
                Check(ReadPort()==9356,"host: new port after restart");
                Check(BridgeHost.ReadDevtoolsPort(file,Path.Combine(fixture.FullName,"other"),
                    _=>owners, (_,_)=>true)==0,"host: reject other profile's file");
            }
            finally { fixture.Delete(true); }
            int live=0,attempts=0;
            using(var dynamicPort=new CdpClient("127.0.0.1",9301,()=>live))
            {
                dynamicPort.FetchJson=(url,_)=>{
                    Interlocked.Increment(ref attempts);
                    return Task.FromResult(new JsonArray(Target("file:///signal/background.html")).ToJsonString());
                };
                try{dynamicPort.FindRendererTarget().GetAwaiter().GetResult();Check(false,"port missing");}
                catch(CdpException){Check(attempts==0,"cdp: no fallback to account identity before port is ready");}
                live=port;
                var found=dynamicPort.FindRendererTarget().GetAwaiter().GetResult();
                Check(found!=null && dynamicPort.Port==9301 && dynamicPort.HttpBase.EndsWith(":9555"),"cdp: account identity stable across port changes");
                live=9556;
                try{dynamicPort.FindRendererTarget().GetAwaiter().GetResult();Check(false,"stale port accepted");}
                catch(CdpException){Check(true,"cdp: previous port rejected after restart");}
                dynamicPort.FetchJson=(_,_)=>{
                    live=9557;
                    return Task.FromResult(new JsonArray(Target("file:///signal/background.html","ws://127.0.0.1:9557/devtools/page/T")).ToJsonString());
                };
                try{dynamicPort.FindRendererTarget().GetAwaiter().GetResult();Check(false,"port switched mid-probe");}
                catch(CdpException e){
                    Check(e.Message.Contains("not found on port 9556."),"cdp: port switch invalidates response and names the attempted port");
                }
                dynamicPort.FetchJson=(_,_)=>{Interlocked.Increment(ref attempts);return Task.FromResult("[]");};
                int before=attempts;
                dynamicPort.Start();
                Check(SpinWait.SpinUntil(()=>Volatile.Read(ref attempts)>before,2000),"cdp: synchronous failed lookup");
                Check(SpinWait.SpinUntil(()=>{
                    dynamicPort.Reconnect(true);
                    return Volatile.Read(ref attempts)>before+1;
                },1500),"cdp: manual recovery starts a new lookup before scheduled retry");
            }
            const string signalUrl = "file:///C:/Users/u/AppData/Local/Programs/signal-desktop/resources/app.asar/background.html";
            (bool found, string error, string fetched) Find(params JsonObject[] targets)
            {
                using var c = new CdpClient(null, port);
                var asked = new List<string>();
                c.FetchJson = (url, ct) => { lock (asked) asked.Add(url); return Task.FromResult(new JsonArray(targets.Select(x => (JsonNode)x.DeepClone()).ToArray()).ToJsonString()); };
                try { var page = c.FindRendererTarget().Result; return (page != null, "", string.Join(",", asked)); }
                catch (Exception e) { return (false, e.GetBaseException().Message, string.Join(",", asked)); }
            }
            var ok1 = Find(Target(signalUrl));
            Check(ok1.found && ok1.fetched == "http://127.0.0.1:" + port + "/json", "cdp: Signal's local background.html found, /json read from loopback only (" + ok1.fetched + ")");
            var rejects = new (string label, JsonObject[] targets)[]
            {
                ("website page named background.html", new[] { Target("https://example.com/background.html") }),
                ("http page on loopback", new[] { Target("http://127.0.0.1:8080/background.html") }),
                ("file on a network share", new[] { Target("file://server/share/background.html") }),
                ("extension page", new[] { Target("chrome-extension://abc/background.html") }),
                ("look-alike file name", new[] { Target("file:///C:/x/not-background.html.bak") }),
                ("query-string trick", new[] { Target("https://evil.test/?x=/background.html") }),
                ("not a page (worker)", new[] { Target(signalUrl, type: "service_worker") }),
                ("debugger address on another machine", new[] { Target(signalUrl, "ws://10.0.0.5:" + port + "/devtools/page/T") }),
                ("debugger address on another port", new[] { Target(signalUrl, "ws://127.0.0.1:9999/devtools/page/T") }),
                ("debugger address not a page socket", new[] { Target(signalUrl, "ws://127.0.0.1:" + port + "/devtools/browser/X") }),
                ("debugger address over wss to a host", new[] { Target(signalUrl, "wss://example.com/devtools/page/T") }),
                ("two Signal-like pages (ambiguous)", new[] { Target(signalUrl), Target("file:///D:/Other/resources/app.asar/background.html") }),
            };
            foreach (var (label, targets) in rejects)
            {
                var r = Find(targets);
                Check(!r.found && r.error.Contains("not found on port " + port), "cdp: refused - " + label + " (" + r.error + ")");
            }
            // 有网站同名页面混在里面时，仍只认本机的那一个
            var mixed = Find(Target("https://example.com/background.html"), Target(signalUrl));
            Check(mixed.found, "cdp: website look-alike next to Signal's page is ignored, Signal's page used");
        }

        // ---- 只有指挥舱自己的环境：宁可连不上，也不连错 ----
        using (var page = new FakeSignalPage())
        {
            page.ReplayContexts = new List<JsonObject>
            {
                FakeSignalPage.Ctx(5, "bt_sd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "isolated"),
                FakeSignalPage.Ctx(6, "bt_patch", "isolated"),
                FakeSignalPage.Ctx(1, "", "default"),
            };
            using var cdp = new CdpClient("127.0.0.1", page.Port);
            int reconnecting = 0, connectedEvents = 0;
            cdp.Reconnecting += _ => Interlocked.Increment(ref reconnecting);
            cdp.Connected += _ => Interlocked.Increment(ref connectedEvents);
            cdp.Start();
            // 等连接流程真的走完（判定失败、进入重连），不靠固定休眠
            Check(WaitFor(() => reconnecting > 0, 5000) && connectedEvents == 0 && cdp.IsolatedContextId == null && !cdp.IsConnected && cdp.ContextState == "waiting",
                  "cdp: only cockpit worlds present -> connection judged failed, never connected to a wrong world");
        }
        StatusRoundTrip(Check,testListener).GetAwaiter().GetResult();
        return fails;
    }

    static async Task StatusRoundTrip(Action<bool,string> check,bool testListener)
    {
        using var page = new FakeSignalPage();
        page.ReplayContexts.Add(FakeSignalPage.Ctx(2,"Electron Isolated Context","isolated"));
        page.SignalData.Add(2);
        using var cdp = new CdpClient("127.0.0.1",page.Port);
        using var bridge = new SignalBridge(cdp,"1","[]",60000);
        using var tcp = new TcpListener(IPAddress.Loopback,0);
        tcp.Start();
        int port = ((IPEndPoint)tcp.LocalEndpoint).Port;
        using var api = new BridgeLocalApi(port,bridge,Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N")),
            null,"test",()=>new JsonObject());
        var host = "127.0.0.1:"+port;
        var web=Directory.CreateTempSubdirectory("bridge-http-").FullName;
        try
        {
            var publicDir=Directory.CreateDirectory(Path.Combine(web,"public")).FullName;
            File.WriteAllText(Path.Combine(publicDir,"login.html"),"login");
            File.WriteAllText(Path.Combine(publicDir,"index.html"),"chat");
            File.WriteAllText(Path.Combine(web,"outside"),"not public");
            await using var webHost=new BridgeHttp(api,web,port);
            Task<HttpResponseMessage> Page(string path,string origin=null)=>webHost.Handle(IPAddress.Loopback,
                "GET",path,key=>key switch{"Host"=>host,"Origin"=>origin,_=>null},Stream.Null,default);
            using var login=await Page("/");
            using var chat=await Page("/?chat=1");
            check(await login.Content.ReadAsStringAsync()=="login" && await chat.Content.ReadAsStringAsync()=="chat" &&
                chat.Headers.CacheControl.NoStore && chat.Headers.Contains("Clear-Site-Data"),"bridge: login and chat no stale assets");
            using var cross=await Page("/index.html","https://example.org");
            check(chat.Headers.GetValues("X-Frame-Options").Single()=="DENY" &&
                login.Headers.GetValues("X-Content-Type-Options").Single()=="nosniff","bridge: static headers match Node");
            check((int)cross.StatusCode==403,"bridge: static cross origin denied");
            foreach(var path in new[]{"/../outside","/%2e%2e/outside","/%2E%2E%5Coutside","/index.html:stream","//host"})
            {
                using var denied=await Page(path);
                check((int)denied.StatusCode is 400 or 403,"bridge: static rejects "+path);
            }
            using var statusReply=await Page("/api/status");
            check(statusReply.IsSuccessStatusCode && statusReply.Content.Headers.ContentType.MediaType=="application/json","bridge: HTTP dispatch status");
        }
        finally {Directory.Delete(web,true);}
        check(api.Allowed(IPAddress.Loopback.MapToIPv6(),host,null,null) &&
              !api.Allowed(IPAddress.Parse("192.0.2.1").MapToIPv6(),host,null,null), "bridge: mapped loopback only");
        check(!api.Allowed(IPAddress.Parse("192.0.2.1"),host,null,null) &&
              !api.Allowed(IPAddress.Loopback,"other.invalid:"+port,null,null) &&
              !api.Allowed(IPAddress.Loopback,host,"http://localhost:"+port,null) &&
              !api.Allowed(IPAddress.Loopback,host,null,"cross-site"), "bridge: deny foreign peers, hosts, origins and cross-site requests");
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var ct = deadline.Token;
        foreach (var path in new[] { "/api/gif/key", "/api/link-device", "/api/translation-diagnostic", "/api/adult-gif/recent" })
        {
            foreach (bool remote in new[] { true, false })
            {
                using var invalid = new MemoryStream("{"u8.ToArray());
                using var localReply = await api.Dispatch(IPAddress.Loopback, path.EndsWith("recent") ? "DELETE" : "POST",
                    path, host, null, null, null, invalid, ct, lanAuth: remote);
                check(remote ? (int)localReply.StatusCode == 403 : (int)localReply.StatusCode is 200 or 400,
                    "bridge: local-only " + path + " remote=" + remote + " " + localReply.StatusCode);
            }
        }
        using var early = await api.Dispatch(IPAddress.Loopback,"GET","/api/status",host,null,null,null,Stream.Null,ct);
        var pending = JsonNode.Parse(await early.Content.ReadAsStringAsync(ct));
        check((string)pending["status"]=="connecting" && pending["me"]==null, "bridge: status pending before startup");
        using var rejected = await api.Dispatch(IPAddress.Loopback,"POST","/api/reconnect",host,"null",null,null,Stream.Null,ct);
        check((int)rejected.StatusCode == 403, "bridge: reject cross-origin writes before dispatch");
        await bridge.Start().WaitAsync(ct);
        async Task<JsonNode> Submit(int status, CancellationToken token)
        {
            using var body = new MemoryStream("""{"index":0,"label":"Confirm","values":[]}"""u8.ToArray());
            using var reply = await api.Dispatch(IPAddress.Loopback,"POST","/api/link-device",host,null,null,null,body,token);
            var json = await reply.Content.ReadAsStringAsync(token);
            if ((int)reply.StatusCode != status || json.Contains("secret-stack") || json.Contains("private-data"))
                throw new Exception("unexpected installer response or leaked details");
            return JsonNode.Parse(json);
        }
        foreach (string error in new[]{"登录页面已变化，请重新选择","登录表单已变化，请重试","private-data"})
        {
            page.InstallerError = error;
            var installer = await Submit(500,ct);
            check((string)installer["message"] == (error == "private-data" ? "操作未完成，请检查桌面端状态。" : error),
                "bridge: installer error allowlist " + error);
        }
        page.InstallerError = "context";
        check((string)(await Submit(200,ct))["stage"] == "connecting","bridge: context lost during installer submit");
        page.InstallerError = "timeout";
        check((string)(await Submit(503,ct))["error"] == "signal-unreachable","bridge: installer command deadline");
        while (page.InstallerSeen.Wait(0)) { }
        using (var cancel = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            var inFlight = Submit(200,cancel.Token);
            await page.InstallerSeen.WaitAsync(ct);
            cancel.Cancel();
            try { await inFlight.WaitAsync(TimeSpan.FromSeconds(2)); throw new Exception("installer ignored cancellation"); }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { }
        }
        page.InstallerError = null;
        check((string)(await Submit(200,ct))["stage"] == "waiting" && page.InstallerSeen.CurrentCount == 1,
            "bridge: cancellation releases submit gate without automatic replay");

        // One synthetic HTTP connection. No production listener or real account.
        using var http = new HttpClient(new HttpClientHandler { UseProxy=false });
        var request = http.GetAsync("http://"+host+"/api/status",ct);
        using var peer = await tcp.AcceptTcpClientAsync(ct);
        using var wire = peer.GetStream();
        using var lines = new StreamReader(wire, Encoding.ASCII, false, 1024, true);
        var first = (await lines.ReadLineAsync(ct)).Split(' ');
        string authority = null;
        while (await lines.ReadLineAsync(ct) is {Length:>0} line)
            if (line.StartsWith("Host:",StringComparison.OrdinalIgnoreCase)) authority=line[5..].Trim();
        using var reply = await api.Dispatch(((IPEndPoint)peer.Client.RemoteEndPoint).Address,first[0],first[1],
            authority,null,null,null,Stream.Null,ct);
        var bytes = await reply.Content.ReadAsByteArrayAsync(ct);
        await wire.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 {(int)reply.StatusCode} {reply.ReasonPhrase}\r\n{reply.Headers}{reply.Content.Headers}\r\n"),ct);
        await wire.WriteAsync(bytes,ct);
        using var result = await request;
        var status = JsonNode.Parse(await result.Content.ReadAsStringAsync(ct));
        check(result.StatusCode==HttpStatusCode.OK && result.Headers.CacheControl?.NoStore==true &&
              result.Headers.GetValues("X-Frame-Options").Single()=="DENY" &&
              result.Headers.GetValues("X-Content-Type-Options").Single()=="nosniff" &&
              (string)status["status"]=="ready" && (int)status["cdpPort"]==page.Port &&
              (string)status["me"]?["id"]=="fixture" && (int)status["conversationCount"]==3,
              "bridge: loopback GET /api/status ready via fake Signal CDP");
        if(testListener)
        {
            peer.Dispose();
            tcp.Stop();
            var dir=Directory.CreateTempSubdirectory("bridge-real-http-").FullName;
            try{
                Directory.CreateDirectory(Path.Combine(dir,"public"));
                File.WriteAllText(Path.Combine(dir,"public","index.html"),"fixture");
                await using var server=new BridgeHttp(api,dir,port,eventLimit:1);
                server.Start();
                using var client=new HttpClient(new HttpClientHandler{UseProxy=false}){BaseAddress=new Uri("http://"+host)};
                using var served=await client.GetAsync("/?chat=1",ct);
                check(await served.Content.ReadAsStringAsync(ct)=="fixture" && served.Headers.CacheControl?.NoStore==true,
                    "bridge HTTP listener: chat page");
                using var live=await client.GetAsync("/api/status",ct);
                var liveStatus=JsonNode.Parse(await live.Content.ReadAsStringAsync(ct));
                check((string)liveStatus["status"]=="ready" && (string)liveStatus["me"]?["id"]=="fixture",
                    "bridge HTTP listener: ready via simulated Signal");
                using var rejectedRequest=new HttpRequestMessage(HttpMethod.Post,"/api/reconnect");
                rejectedRequest.Headers.Add("Origin","https://example.org");
                using var forbidden=await client.SendAsync(rejectedRequest,ct);
                check(forbidden.StatusCode==HttpStatusCode.Forbidden,"bridge HTTP listener: reject foreign origin");
                using var subscription=await client.GetAsync("/api/events",HttpCompletionOption.ResponseHeadersRead,ct);
                using var streamReader=new StreamReader(await subscription.Content.ReadAsStreamAsync(ct));
                check(await streamReader.ReadLineAsync(ct)=="retry: 2000" &&
                      await streamReader.ReadLineAsync(ct)=="" &&
                      await streamReader.ReadLineAsync(ct)=="event: status","bridge HTTP listener: initial SSE status");
                using var excess=await client.GetAsync("/api/events",HttpCompletionOption.ResponseHeadersRead,ct);
                using var available=await client.GetAsync("/api/status",ct);
                check(excess.StatusCode==HttpStatusCode.ServiceUnavailable && available.IsSuccessStatusCode,
                      "bridge HTTP listener: busy subscriptions reserve room for status calls");
            }finally{Directory.Delete(dir,true);}
        }
    }
}
