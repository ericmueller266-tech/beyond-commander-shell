using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

internal static class EventTests
{
    sealed class Stalled : MemoryStream
    {
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> data, CancellationToken ct = default)
            => new(Task.Delay(Timeout.Infinite,ct));
    }
    sealed class Recording : MemoryStream
    {
        public readonly TaskCompletionSource Heartbeat = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly SemaphoreSlim Delivered = new(0);
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> data, CancellationToken ct = default)
        {
            var write = base.WriteAsync(data,ct);
            if (data.Span.StartsWith("event: health"u8)) Heartbeat.TrySetResult();
            if (data.Span.StartsWith("event: signal"u8)) Delivered.Release();
            return write;
        }
    }
    static async Task Ended(Task stream)
    {
        try { await stream.WaitAsync(TimeSpan.FromSeconds(3)); }
        catch (OperationCanceledException) { }
    }
    static async Task CheckCalls(SignalBridge bridge)
    {
        using var hub = new BridgeEvents(bridge);
        using var response = hub.Response();
        using var target = new Recording();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
        var active = response.Content.CopyToAsync(target, cts.Token);
        bridge.DispatchEvents(JsonNode.Parse("""
            [{"type":"messages","conversationId":"b"},{"type":"call","conversationId":"a","video":true,"group":false,"unused":"ignored"},
             {"type":"call-end","conversationId":"a"},{"type":"messages","conversationId":"b"},
             {"type":"call","conversationId":"b","video":false,"group":true},{"type":"call","conversationId":""},
             {"type":"conversations"},{"type":"conversations"},{"type":"call-end"},{"type":"other"}]
            """).AsArray());
        for (int i=0;i<5;i++)
            if (!await target.Delivered.WaitAsync(TimeSpan.FromSeconds(1),cts.Token))
                throw new Exception($"SSE call sequence incomplete after {i} events");
        response.Dispose();
        await Ended(active);
        var data = Encoding.UTF8.GetString(target.ToArray());
        var frames = data.Split("event: signal\ndata: ").Skip(1).Select(s => JsonNode.Parse(s.Split('\n')[0])).ToList();
        if (frames.Count != 5 || (string)frames[0]["type"]!="call" || (string)frames[0]["conversationId"]!="a" ||
            !(bool)frames[0]["video"] || (bool)frames[0]["group"] || data.Contains("ignored") ||
            (string)frames[1]["type"]!="call-end" || (string)frames[1]["conversationId"]!="a" ||
            (string)frames[2]["type"]!="call" || (string)frames[2]["conversationId"]!="b" ||
            (bool)frames[2]["video"] || !(bool)frames[2]["group"] || (string)frames[3]["type"]!="conversations" ||
            (string)frames[4]["type"]!="messages" || (string)frames[4]["conversationId"]!="b")
            throw new Exception("SSE call events out of order or refresh not coalesced");
        Console.WriteLine("PASS SSE: incoming calls and end in order, refresh events coalesced");
    }

    internal static async Task Run()
    {
        using var cdp = new CdpClient("127.0.0.1",9301);
        using var bridge = new SignalBridge(cdp,"1","[]");
        await CheckCalls(bridge);
        using var events = new BridgeEvents(bridge,256,TimeSpan.FromMilliseconds(100));
        using var fast = events.Response();
        using var slow = events.Response();
        using var sink = new Stalled();
        using var target = new Recording();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var pending = slow.Content.CopyToAsync(sink,cts.Token);
        var active = fast.Content.CopyToAsync(target,cts.Token);
        for (int i=0;i<5;i++)
        {
            events.Signal(new JsonObject { ["type"]="messages", ["conversationId"]="模拟"+i });
            await target.Delivered.WaitAsync(cts.Token);
        }
        await Ended(pending);
        await target.Heartbeat.Task.WaitAsync(TimeSpan.FromSeconds(3));
        if(events.Count!=1 || fast.Headers.CacheControl?.NoCache!=true ||
            fast.Content.Headers.ContentType?.MediaType!="text/event-stream") throw new Exception("SSE slow subscriber isolation failed");
        fast.Dispose();
        await Ended(active);
        var data=Encoding.UTF8.GetString(target.ToArray());
        if(events.Count!=0 || !data.StartsWith("retry: 2000\n\nevent: status\n") ||
           data.Split("event: signal\n").Length!=6 || !data.Contains("模拟0") || data.IndexOf("模拟4") < data.IndexOf("模拟0"))
            throw new Exception("SSE delivery, ordering or cleanup failed");
        Console.WriteLine("PASS SSE: slow client isolated, active client receives heartbeat and ordered events, disposal unregisters");
        for (int i = 0; i < 30; i++)
        {
            using var hub = new BridgeEvents(bridge, 256);
            using var response = hub.Response();
            var copy = response.Content.CopyToAsync(sink, cts.Token);
            hub.Signal(new JsonObject { ["text"] = new string('x', 300) });
            if (hub.Count != 0) throw new Exception("overflowed subscriber still registered");
            using var next = hub.Response();
            var stream = next.Content.CopyToAsync(sink, cts.Token);
            await Task.WhenAll(Task.Run(() => { for (int j=0;j<100;j++) hub.Signal(new JsonObject()); }),
                Task.Run(hub.Dispose), Task.Run(next.Dispose), Task.Run(response.Dispose));
            await Task.WhenAll(Ended(copy), Ended(stream));
            if (hub.Count != 0) throw new Exception("subscriber left after concurrent close");
        }
        Console.WriteLine("PASS SSE: immediate overflow removal and concurrent shutdown");
    }
}
