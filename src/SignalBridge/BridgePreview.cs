using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed class BridgePreview(HttpClient transport = null)
{
    const int MiB = 1024 * 1024;
    static readonly HttpClient Remote = new(new SocketsHttpHandler {
        // ConnectPublic must validate and connect to the destination itself. A system
        // proxy would resolve it independently, so proxy-only networks skip previews.
        AllowAutoRedirect = false, UseCookies = false, UseProxy = false,
        ConnectCallback = BridgeTranslation.ConnectPublic,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        AutomaticDecompression = System.Net.DecompressionMethods.All
    })
    { Timeout = Timeout.InfiniteTimeSpan };
    long served, failed;
    string last;
    public JsonObject Diagnostics() => new() { ["served"] = Interlocked.Read(ref served), ["failed"] = Interlocked.Read(ref failed), ["lastFailure"] = Volatile.Read(ref last) };
    void Fail(string code) { Interlocked.Increment(ref failed); Volatile.Write(ref last, code); }
    static string Referer(Uri uri)
    {
        if (uri == null || !uri.IsAbsoluteUri || uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo != "" || uri.OriginalString.Length > 4096) return null;
        bool Domain(string domain) => uri.IdnHost == domain || uri.IdnHost.EndsWith("." + domain, StringComparison.OrdinalIgnoreCase);
        if (Domain("redgifs.com")) return "https://www.redgifs.com/";
        if (Domain("giphy.com")) return "https://giphy.com/";
        if (Domain("pornhub.com") || Domain("phncdn.com")) return "https://www.pornhub.com/";
        return null;
    }
    static RangeHeaderValue Range(string raw)
    {
        var m = Regex.Match(raw?.Trim() ?? "", @"\Abytes=([0-9]+)-([0-9]*)\z");
        if (!m.Success || !long.TryParse(m.Groups[1].Value, out long start) || start >= 1024L * MiB) return null;
        long end = start + 2 * MiB - 1;
        if (m.Groups[2].Value.Length != 0)
        {
            if (!long.TryParse(m.Groups[2].Value, out var requested) || requested < start || requested > 9007199254740991) return null;
            end = Math.Min(requested, end);
        }
        return new(start, end);
    }
    static string Mime(HttpResponseMessage response, Uri url)
    {
        string type = response.Content.Headers.ContentType?.MediaType?.ToLowerInvariant();
        if (type is "video/mp4" or "video/webm" or "image/gif" or "image/webp" or "image/jpeg" or "image/png" or "image/avif") return type;
        return Path.GetExtension(url.AbsolutePath).ToLowerInvariant() switch
        {
            ".mp4" => "video/mp4",
            ".webm" => "video/webm",
            ".gif" => "image/gif",
            ".webp" => "image/webp",
            ".png" => "image/png",
            ".avif" => "image/avif",
            ".jpg" or ".jpeg" => "image/jpeg",
            _ => null
        };
    }
    public async Task<HttpResponseMessage> Get(string address, string range, CancellationToken ct)
    {
        HttpResponseMessage Error(string code)
        {
            Fail(code);
            return new BridgeReply(code.StartsWith("adult-preview-bad-", StringComparison.Ordinal) ? 400 : 502,
                new JsonObject { ["ok"] = false, ["error"] = code }).ToHttp();
        }
        if (!Uri.TryCreate(address, UriKind.Absolute, out var current) || Referer(current) == null) return Error("adult-preview-bad-url");
        HttpResponseMessage response = null;
        try
        {
            var requested = Range(range);
            for (int i = 0; i < 4; i++)
            {
                ct.ThrowIfCancellationRequested();
                var referer = Referer(current);
                if (referer == null) return Error("adult-preview-bad-host");
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(15000);
                using var req = new HttpRequestMessage(HttpMethod.Get, current);
                req.Headers.Range = requested;
                req.Headers.Referrer = new Uri(referer);
                req.Headers.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
                response = await (transport ?? Remote).SendAsync(req, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                int status = (int)response.StatusCode;
                if (status is 301 or 302 or 303 or 307 or 308)
                {
                    var target = response.Headers.Location;
                    response.Dispose();
                    response = null;
                    if (target == null || !Uri.TryCreate(current, target, out current)) return Error("adult-preview-bad-redirect");
                    continue;
                }
                if (status is not (200 or 206)) return Error("adult-preview-http-" + status);
                string mime = Mime(response, current);
                if (mime == null) return Error("adult-preview-bad-type");
                int max = MiB * (requested != null && status == 206 ? 3 : mime.StartsWith("image/") ? 5 : 20);
                if (response.Content.Headers.ContentLength > max) return Error("adult-preview-too-large");
                var result = new HttpResponseMessage(response.StatusCode) { Content = new PreviewContent(this, response, max) };
                result.Content.Headers.ContentType = new MediaTypeHeaderValue(mime);
                if (status == 206) result.Content.Headers.ContentRange = response.Content.Headers.ContentRange;
                result.Headers.CacheControl = new() { Private = true, NoStore = true };
                result.Headers.Add("Cross-Origin-Resource-Policy", "same-origin");
                result.Headers.AcceptRanges.Add("bytes");
                response = null;
                return result;
            }
            return Error("adult-preview-redirect-loop");
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or FormatException)
        {
            ct.ThrowIfCancellationRequested();
            return Error("adult-preview-unavailable");
        }
        finally { response?.Dispose(); }
    }
    sealed class PreviewContent(BridgePreview owner, HttpResponseMessage upstream, int max) : HttpContent
    {
        protected override bool TryComputeLength(out long length)
        {
            length = upstream.Content.Headers.ContentLength ?? -1;
            return length >= 0;
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing) upstream.Dispose();
            base.Dispose(disposing);
        }
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext context) => SerializeToStreamAsync(stream, context, default);
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext context, CancellationToken token)
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromMinutes(3));
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(deadline.Token);
            try
            {
                timeout.CancelAfter(20000);
                await using var source = await upstream.Content.ReadAsStreamAsync(timeout.Token);
                long total = 0;
                byte[] buffer = new byte[65536];
                int n;
                while ((n = await source.ReadAsync(buffer, timeout.Token)) > 0)
                {
                    timeout.CancelAfter(20000);
                    if ((total += n) > max) throw new IOException("preview too large");
                    await stream.WriteAsync(buffer.AsMemory(0, n), timeout.Token);
                }
                if (upstream.Content.Headers.ContentLength is long expected && total != expected) throw new IOException("incomplete preview");
                Interlocked.Increment(ref owner.served);
            }
            catch
            {
                if (!token.IsCancellationRequested) owner.Fail(timeout.IsCancellationRequested ? "adult-preview-stalled" : "adult-preview-stream-error");
                throw;
            }
            finally { upstream.Dispose(); }
        }
    }
}
