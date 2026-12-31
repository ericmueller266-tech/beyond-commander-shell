using System.IO.MemoryMappedFiles;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

// A route stores only a digest, timing and a sanitized error label.
internal sealed class TranslationQueue(SemaphoreSlim global = null)
{
    internal Func<long> clock = () => Environment.TickCount64;
    // Keep timing in session-local shared memory. Each live request owns a named
    // event handle, so an exited bridge cannot leave a slot permanently occupied.
    sealed class Route : IDisposable
    {
        readonly string name;
        readonly Mutex mutex;
        readonly MemoryMappedFile memory;
        readonly MemoryMappedViewAccessor view;
        internal Route(string digest)
        {
            if (digest == null) return;
            name = @"Local\BeyondTranslation.v1." + digest;
            try
            {
                mutex = new Mutex(false, name + ".lock");
                memory = MemoryMappedFile.CreateOrOpen(name, 24);
                view = memory.CreateViewAccessor();
            }
            catch { Dispose(); throw; }
        }

        internal IDisposable Sync()
        {
            if (mutex == null) return null;
            try { if (!mutex.WaitOne(1000)) throw new IOException("翻译队列繁忙"); }
            catch (AbandonedMutexException) { }
            try
            {
                Next = view.ReadInt64(0);
                long until = view.ReadInt64(8);
                if (Until != until) Reason = "翻译服务返回 429";
                Until = until;
                Failures = view.ReadInt32(16);
                return new Lease(() =>
                {
                    try { view.Write(0, Next); view.Write(8, Until); view.Write(16, Failures); }
                    finally { mutex.ReleaseMutex(); }
                });
            }
            catch { mutex.ReleaseMutex(); throw; }
        }

        internal bool TryReserve(out EventWaitHandle handle)
        {
            handle = null;
            if (name == null) return true;
            for (int i = 0; i < 2; i++)
            {
                var slot = new EventWaitHandle(false, EventResetMode.AutoReset, name + "." + i, out bool created);
                if (created) { handle = slot; return true; }
                slot.Dispose();
            }
            return false;
        }

        public void Dispose()
        {
            view?.Dispose();
            memory?.Dispose();
            mutex?.Dispose();

        }

        internal readonly PrioritySlots Slots = new(2);
        internal long Next, Until;
        internal int Users, Failures;
        internal string Reason;
    }
    static readonly Dictionary<string, Route> SharedRoutes = new();
    readonly Dictionary<string, Route> routes = SharedRoutes;
    internal TranslationQueue(Func<long> testClock) : this((SemaphoreSlim)null)
    {
        clock = testClock;
        routes = new();
    }

    internal static string Bucket(Uri uri, string key) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            Encoding.UTF8.GetBytes(uri.IdnHost.ToLowerInvariant() + "\0" + key)));

    internal static double Retry(HttpResponseMessage response, int failures, bool quota = false)
    {
        var headers = response.Headers;
        double seconds = 0;
        if (headers.TryGetValues("Retry-After", out var values))
            foreach (string value in values)
            {
                if (double.TryParse(value.Trim(), System.Globalization.NumberStyles.AllowDecimalPoint,
                    System.Globalization.CultureInfo.InvariantCulture, out double n) && double.IsFinite(n))
                    seconds = Math.Max(seconds, n);
                else if (DateTimeOffset.TryParse(value, System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal, out var date))
                    seconds = Math.Max(seconds, (date - (headers.Date ?? DateTimeOffset.UtcNow)).TotalSeconds);
            }
        foreach (string name in new[] { "x-ratelimit-reset-requests", "x-ratelimit-reset-tokens" })
        {
            if (!headers.TryGetValues(name, out values)) continue;
            foreach (var raw in values)
            {
                string value = raw.Trim().ToLowerInvariant();
                if (value.Length > 128) continue;
                int pos = 0;
                double total = 0;
                foreach (Match m in Regex.Matches(value, @"\G([0-9]+(?:\.[0-9]+)?)(ms|s|m|h)"))
                {
                    double n = double.Parse(m.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture);
                    total += n * (m.Groups[2].Value switch { "ms" => .001, "m" => 60, "h" => 3600, _ => 1 });
                    pos += m.Length;
                }
                if (pos == value.Length) seconds = Math.Max(seconds, total);
            }
        }
        return seconds > 0 ? Math.Min(seconds, quota ? 300 : 60) : Math.Min(30, 2 << Math.Clamp(failures - 1, 0, 4));
    }

    Route Get(string key)
    {
        if (routes.TryGetValue(key, out var route)) return route;
        if (routes.Count >= 512)
        {
            long now = clock();
            foreach (var old in routes.Where(p => p.Value.Users == 0 && p.Value.Next <= Environment.TickCount64 && p.Value.Until <= now).ToArray())
            {
                routes.Remove(old.Key);
                old.Value.Dispose();
            }
            if (routes.Count >= 512)
            {
                var idle = routes.Where(p => p.Value.Users == 0).OrderBy(p => (p.Value.Until, p.Value.Next)).FirstOrDefault();
                if (idle.Value == null) throw new IOException("翻译队列繁忙");
                routes.Remove(idle.Key);
                idle.Value.Dispose();
            }
        }
        return routes[key] = new Route(routes == SharedRoutes && key.Length == 64 && key.All(Uri.IsHexDigit) ? key : null);
    }

    Lease Pin(string key, out Route route)
    {
        Route r;
        lock (routes) { r = Get(key); r.Users++; }
        route = r;
        return new Lease(() => { lock (routes) r.Users--; });
    }

    internal (long ms, string reason) Remaining(string key)
    {
        using var pin = Pin(key, out var r);
        lock (r)
        {
            using var scope = r.Sync();
            return (Math.Max(0, r.Until - clock()), r.Reason);
        }
    }

    internal (long ms, string reason) Block(string key, HttpResponseMessage response, string reason, bool manual = false, bool quota = false)
    {
        using var pin = Pin(key, out var r);
        lock (r)
        {
            using var scope = r.Sync();
            double seconds = Retry(response, ++r.Failures, quota);
            long delay = (long)Math.Ceiling(seconds * 1000);
            if (global != null) delay = Math.Min(delay <= 15000 ? 15000L : long.MaxValue, delay + Random.Shared.Next(20, 121));
            delay = Math.Min(delay, quota ? 300000 : 60000);
            long now = clock();
            if (now + delay > r.Until) { r.Until = now + delay; r.Reason = reason; }
            return (r.Until - now, r.Reason);
        }
    }

    internal void Success(string key, bool manual = false)
    {
        using var pin = Pin(key, out var r);
        lock (r)
        {
            using var scope = r.Sync();
            if (manual || r.Until <= clock()) { r.Until = 0; r.Failures = 0; }
        }
    }

    // 取消和交接共用同一把锁。即使交互请求持续占用通道，也及时移除过期的后台任务。
    internal sealed class PrioritySlots(int capacity)
    {
        readonly LinkedList<TaskCompletionSource> high = new(), low = new();
        int available = capacity;
        internal int Pending { get { lock (high) return high.Count + low.Count; } }
        public async Task WaitAsync(bool interactive, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            LinkedListNode<TaskCompletionSource> node;
            lock (high)
            {
                if (available > 0) { available--; return; }
                node = (interactive ? high : low).AddLast(new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
            }
            using var registration = ct.Register(() =>
            {
                lock (high)
                {
                    if (node.List == null) return;
                    node.List.Remove(node);
                    node.Value.SetCanceled(ct);
                }
            });
            await node.Value.Task;
        }
        public void Release()
        {
            lock (high)
            {
                var next = high.First ?? low.First;
                if (next == null) { available++; return; }
                next.List.RemoveFirst();
                next.Value.SetResult();
            }
        }
    }

    internal sealed class Lease(Action release) : IDisposable
    {
        Action pending = release;
        public void Dispose() => Interlocked.Exchange(ref pending, null)?.Invoke();
    }

    internal async Task<Lease> Enter(string key, bool manual, CancellationToken ct, bool interactive = false)
    {
        Route r;
        lock (routes) { r = Get(key); r.Users++; }
        bool local = false, shared = false;
        EventWaitHandle slot = null;
        int released = 0;
        void Release()
        {
            if (Interlocked.Exchange(ref released, 1) != 0) return;
            slot?.Dispose();
            if (shared) global.Release();
            if (local) r.Slots.Release();
            lock (routes) r.Users--;
        }
        try
        {
            await r.Slots.WaitAsync(interactive || manual, ct);
            local = true;
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                long wait, cooldown;
                lock (r)
                {
                    using var scope = r.Sync();
                    long now = clock();
                    cooldown = manual ? 0 : r.Until - now;
                    wait = Math.Max(cooldown, r.Next - Environment.TickCount64);
                    if (wait <= 0 && (global == null || shared))
                    {
                        if (r.TryReserve(out slot))
                        {
                            r.Next = Environment.TickCount64 + 200;
                            return new Lease(Release);
                        }
                        wait = 50;
                    }
                }
                if (cooldown > 15000) { Release(); return null; }
                if (shared) { global.Release(); shared = false; }
                if (wait > 0) await Task.Delay((int)Math.Clamp(wait, 0, 300_000), ct);
                else { await global.WaitAsync(ct); shared = true; }
            }
        }
        catch { Release(); throw; }
    }
}
