using System.Collections.Concurrent;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class CdpClient
{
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
                // SetLength keeps the backing array. Reuse ordinary event
                // buffers, but release media-sized peaks on idle connections.
                if (message.Capacity > 1024 * 1024) message.Capacity = 0;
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
}
