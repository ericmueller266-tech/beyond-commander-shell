using System.Net;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// Static files and APIs share the local origin check. Authenticated LAN requests
// use lanAuth instead. Local extension media GETs have a separate route and header allowlist.
internal sealed class BridgeHttp(BridgeLocalApi api, string work, int port, int eventLimit = 120) : IAsyncDisposable
{
    readonly HttpListener listener = new();
    readonly CancellationTokenSource shutdown = new();
    readonly string assets = Path.Combine(Path.GetFullPath(work), "public");
    readonly HashSet<Task> pending = new();
    Task pump;
    int disposed;
    // Leave capacity for short API calls even when subscriptions never end.
    int activeStreams;

    public void Start()
    {
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();
        pump = Accept();
    }
    async Task Accept()
    {
        while (!shutdown.IsCancellationRequested && listener.IsListening)
        {
            HttpListenerContext context;
            try { context = await listener.GetContextAsync(); }
            catch (Exception e) when (shutdown.IsCancellationRequested && e is ObjectDisposedException or HttpListenerException or InvalidOperationException) { break; }
            catch (Exception e) when (listener.IsListening && e is HttpListenerException or IOException) { continue; }
            catch (ObjectDisposedException) { break; }
            bool overloaded;
            lock (pending)
            {
                overloaded = pending.Count >= 128;
                if (!overloaded)
                {
                    var task = Task.Run(() => Serve(context, shutdown.Token));
                    pending.Add(task);
                    _ = task.ContinueWith(t => { lock (pending) pending.Remove(t); }, TaskScheduler.Default);
                }
            }
            if (overloaded)
            {
                // A disconnected client must not terminate the accept loop.
                try
                {
                    context.Response.StatusCode = 503;
                    context.Response.ContentLength64 = 0;
                    context.Response.Close();
                }
                catch (Exception e) when (e is HttpListenerException or IOException or ObjectDisposedException) { }
            }
        }
    }
    async Task Serve(HttpListenerContext context, CancellationToken stop)
    {
        var req = context.Request;
        var res = context.Response;
        bool events = false;
        try
        {
            string Header(string name) => req.Headers[name];
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop);
            using var abort = deadline.Token.Register(() => { try { res.Abort(); } catch { } });
            deadline.CancelAfter(TimeSpan.FromMinutes(3));
            using var reply = await Handle(req.RemoteEndPoint?.Address, req.HttpMethod, req.RawUrl, Header, req.InputStream, deadline.Token);
            res.StatusCode = (int)reply.StatusCode;
            foreach (var h in reply.Headers)
                if (h.Key is not ("Connection" or "Transfer-Encoding" or "Keep-Alive"))
                    res.Headers[h.Key] = string.Join(", ", h.Value);
            res.ContentType = reply.Content.Headers.ContentType?.ToString();
            foreach (var h in reply.Content.Headers)
                if (h.Key is not ("Content-Type" or "Content-Length")) res.Headers[h.Key] = string.Join(", ", h.Value);
            events = reply.Content.Headers.ContentType?.MediaType == "text/event-stream";
            if (events)
            {
                if (Interlocked.Increment(ref activeStreams) > eventLimit)
                {
                    res.StatusCode = 503;
                    res.ContentType = "text/plain";
                    res.ContentLength64 = 0;
                    res.Close();
                    return;
                }
                deadline.CancelAfter(Timeout.InfiniteTimeSpan);
            }
            if (reply.Content.Headers.ContentLength is long length) res.ContentLength64 = length;
            else if (res.StatusCode is not (204 or 304)) res.SendChunked = true;
            if (req.HttpMethod != "HEAD" && res.StatusCode is not (204 or 304))
                await reply.Content.CopyToAsync(res.OutputStream, deadline.Token);
            res.Close();
        }
        catch { try { res.Abort(); } catch { } }
        finally { if (events) Interlocked.Decrement(ref activeStreams); }
    }
    internal async Task<HttpResponseMessage> Handle(IPAddress peer, string method, string raw, Func<string, string> header, Stream input, CancellationToken ct, bool lanAuth = false)
    {
        ct.ThrowIfCancellationRequested();
        string host = header("Host"), origin = header("Origin"), site = header("Sec-Fetch-Site"), mediaHeader = header("X-Beyond-Media");
        if (!lanAuth && !api.Allowed(peer, host, origin, site) && !api.ExtensionMediaAllowed(peer, method, raw, host, origin, site, mediaHeader))
            return new BridgeReply(403, new System.Text.Json.Nodes.JsonObject { ["error"] = "local-origin-required" }).ToHttp();
        if (string.IsNullOrEmpty(raw) || raw[0] != '/' || raw.StartsWith("//", StringComparison.Ordinal)) return Error(400, "Bad path");
        if (raw.StartsWith("/api/", StringComparison.Ordinal))
            return await api.Dispatch(peer, method, raw, host, origin, site, header("X-Commander-Profile"), input, ct,
                header("Range"), header("If-None-Match"), header("X-Commander-Account"), header("X-Commander-Binding"), header("Content-Type"), mediaHeader, lanAuth);
        if (method is not ("GET" or "HEAD")) return Error(405, "Method not allowed");
        var path = raw.Split('?', 2)[0];
        if (path == "/")
        {
            if (!Uri.TryCreate("http://127.0.0.1" + raw, UriKind.Absolute, out var url)) return Error(400, "Bad path");
            path = (lanAuth || BridgeReadApi.Query(url, "chat") == "1") ? "/index.html" : "/login.html";
        }
        if (Regex.IsMatch(path, "%(?![a-fA-F0-9]{2})")) return Error(400, "Bad path");
        try
        {
            string file = assets;
            if (File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint)) return Error(403, "Forbidden");
            foreach (string part in Uri.UnescapeDataString(path[1..]).Split('/'))
            {
                if (part is "" or "." or ".." || part.TrimEnd(' ', '.') != part ||
                    part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || part.Contains('\\') || part.Contains(':'))
                    return Error(403, "Forbidden");
                file = Path.Combine(file, part);
                if (File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint)) return Error(403, "Forbidden");
            }
            var ext = Path.GetExtension(file).ToLowerInvariant();
            var media = ext switch
            {
                ".html" => "text/html; charset=utf-8",
                ".css" => "text/css; charset=utf-8",
                ".js" => "text/javascript; charset=utf-8",
                ".json" => "application/json; charset=utf-8",
                ".ico" => "image/x-icon",
                ".svg" => "image/svg+xml",
                ".ttf" => "font/ttf",
                _ => "application/octet-stream"
            };
            var response = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StreamContent(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 65536, true))
            };
            response.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(media);
            response.Headers.CacheControl = ext is ".html" or ".js" or ".css" ? new() { NoStore = true } : new() { NoCache = true };
            if (ext == ".html") response.Headers.Add("Clear-Site-Data", "\"cache\"");
            response.Headers.Add("X-Content-Type-Options", "nosniff");
            response.Headers.Add("X-Frame-Options", "DENY");
            return response;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException) { return Error(404, "Not found"); }
    }
    static HttpResponseMessage Error(int status, string message) => new((HttpStatusCode)status) { Content = new StringContent(message) };
    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref disposed, 1) != 0) return;
        shutdown.Cancel();
        listener.Close();
        try
        {
            if (pump != null) await pump;
            Task[] requests;
            lock (pending) requests = pending.ToArray();
            await Task.WhenAll(requests);
        }
        finally { shutdown.Dispose(); }
    }
}
