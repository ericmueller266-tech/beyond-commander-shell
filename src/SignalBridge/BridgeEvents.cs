using System.Net;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace BeyondShell.SignalBridge;

// One hub per account. Broadcast serializes each event once and never waits for browser I/O.
internal sealed class BridgeEvents : IDisposable
{
    readonly SignalBridge bridge;
    readonly object gate = new();
    readonly HashSet<Subscriber> subscribers = new();
    readonly TimeSpan heartbeat;
    readonly int bufferLimit;
    bool closed;
    internal int Count { get { lock (gate) return subscribers.Count; } }

    public BridgeEvents(SignalBridge bridge, int bufferLimit = 256 * 1024, TimeSpan? heartbeat = null)
    {
        this.bridge = bridge;
        this.bufferLimit = bufferLimit;
        this.heartbeat = heartbeat ?? TimeSpan.FromSeconds(8);
        bridge.Event += Signal;
        bridge.StatusChanged += Status;
    }

    JsonObject Snapshot(string status) => new() { ["status"] = status, ["desktop"] = bridge.DesktopNetwork?.DeepClone() };
    static byte[] Frame(string type, JsonObject data) => JsCompat.Utf8.GetBytes($"event: {type}\ndata: {JsCompat.Stringify(data)}\n\n");
    void Status(string status) => Publish(Frame("status", Snapshot(status)));
    public void Signal(JsonObject evt) => Publish(Frame("signal", evt));

    void Publish(byte[] frame)
    {
        lock (gate)
        {
            foreach (var client in subscribers) client.Enqueue(frame);
        }
    }

    public void Dispose()
    {
        lock (gate)
        {
            if (closed) return;
            closed = true;
            bridge.Event -= Signal;
            bridge.StatusChanged -= Status;
            foreach (var client in subscribers) client.Stop();
            subscribers.Clear();
        }
    }

    public HttpResponseMessage Response()
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new EventContent(this) };
        response.Headers.CacheControl = new() { NoCache = true };
        response.Headers.Connection.Add("keep-alive");
        response.Headers.Add("X-Accel-Buffering", "no");
        return response;
    }

    sealed class EventContent : HttpContent
    {
        readonly BridgeEvents hub;
        readonly CancellationTokenSource close = new();
        public EventContent(BridgeEvents hub)
        {
            this.hub = hub;
            Headers.ContentType = new("text/event-stream");
        }
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext context) =>
            SerializeToStreamAsync(stream, context, CancellationToken.None);
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext context, CancellationToken ct)
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct,close.Token);
            await hub.StreamTo(stream,linked.Token);
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing) close.Cancel();
            base.Dispose(disposing);
        }
    }

    sealed class Subscriber(int max, CancellationToken token) : IDisposable
    {
        readonly CancellationTokenSource stop = CancellationTokenSource.CreateLinkedTokenSource(token);
        readonly Channel<byte[]> frames = Channel.CreateUnbounded<byte[]>(new() { SingleReader = true });
        long pending;
        public void Stop()
        {
            frames.Writer.TryComplete();
            _ = stop.CancelAsync();
        }
        public void Enqueue(byte[] frame)
        {
            if (Interlocked.Add(ref pending,frame.Length) > max) Stop();
            else frames.Writer.TryWrite(frame);
        }
        public async Task Copy(Stream target)
        {
            var ct = stop.Token;
            await foreach (var frame in frames.Reader.ReadAllAsync(ct))
            {
                ct.ThrowIfCancellationRequested();
                await target.WriteAsync(frame,ct);
                await target.FlushAsync(ct);
                Interlocked.Add(ref pending,-frame.Length);
            }
        }
        public void Dispose() => stop.Dispose();
    }

    async Task StreamTo(Stream target, CancellationToken ct)
    {
        using var client = new Subscriber(bufferLimit,ct);
        lock (gate)
        {
            if (closed) return;
            client.Enqueue("retry: 2000\n\n"u8.ToArray());
            client.Enqueue(Frame("status",Snapshot(bridge.Status)));
            subscribers.Add(client);
        }
        using var timer = new System.Threading.Timer(_ =>
        {
            lock (gate)
                if (subscribers.Contains(client)) client.Enqueue(Frame("health",Snapshot(bridge.Status)));
        },null,heartbeat,heartbeat);
        try { await client.Copy(target); }
        finally { lock (gate) subscribers.Remove(client); }
    }
}
