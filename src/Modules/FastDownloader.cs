using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;

namespace BeyondShell;

internal static class FastDownloader
{
    internal static volatile bool Enabled = true;
    const int MiB = 1 << 20;
    static readonly HttpClient Client = new(new SocketsHttpHandler {
        Proxy = CurrentSystemProxy.Create(), UseCookies = false, MaxAutomaticRedirections = 10,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5), ConnectTimeout = TimeSpan.FromSeconds(30)
    }) { Timeout = Timeout.InfiniteTimeSpan };

    sealed record Checkpoint(string Url, long Size, string ETag, DateTimeOffset? Modified, int Block, bool[] Done);
    sealed class RangeRejected : Exception;

    internal static Task Download(string url, string dest, Action<long,long> progress, CancellationToken ct,
        long minimum = 1, long? exact = null, string cache = null, Func<string,Task> verify = null,
        HttpClient transport = null) =>
        Task.Run(async () =>
        {
            Directory.CreateDirectory(Path.GetDirectoryName(dest));
            string part = (cache ?? dest) + ".part", meta = part + ".meta";
            Directory.CreateDirectory(Path.GetDirectoryName(part));
            using var lease = new FileStream(part + ".lock", FileMode.OpenOrCreate, FileAccess.Write,
                FileShare.None, 1, FileOptions.DeleteOnClose);
            bool parallel = Enabled;
            for (int attempt = 0; ; attempt++)
            {
                try
                {
                    await Transfer(transport ?? Client, url, part, meta, minimum, exact, progress, parallel, verify != null, ct);
                    break;
                }
                catch (RangeRejected) { parallel = false; }
                catch (HttpRequestException e) when (attempt < 3 &&
                    e.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable)
                {
                    parallel = false;
                    await Task.Delay(TimeSpan.FromSeconds(1 << attempt), ct);
                }
            }
            ct.ThrowIfCancellationRequested();
            try { if (verify != null) await verify(part); }
            catch (OperationCanceledException) { throw; }
            catch { Cleanup(meta); Cleanup(part); throw; }
            ct.ThrowIfCancellationRequested();
            DurableFile.RetryIo(() => File.Move(part, dest, true), ct);
            Cleanup(meta);
        }, ct);

    static void Cleanup(string path)
    {
        try { File.Delete(path); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    static async Task<HttpResponseMessage> Get(HttpClient client, HttpRequestMessage request, CancellationToken ct)
    {
        request.Headers.UserAgent.ParseAdd("BeyondCommander/67");
        request.Headers.AcceptEncoding.ParseAdd("identity");
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(90));
        HttpResponseMessage response;
        try { response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { throw new TimeoutException("下载超时"); }
        try
        {
            if (response.RequestMessage?.RequestUri?.Scheme != Uri.UriSchemeHttps) throw new InvalidDataException();
            if (response.IsSuccessStatusCode && response.Content.Headers.ContentEncoding.Any(v => v != "identity"))
                throw new InvalidDataException("服务器未返回原始文件");
            if (request.Headers.Range != null && response.StatusCode is
                HttpStatusCode.RequestedRangeNotSatisfiable or HttpStatusCode.PreconditionFailed or
                HttpStatusCode.BadRequest or HttpStatusCode.NotImplemented) throw new RangeRejected();
            response.EnsureSuccessStatusCode();
            return response;
        }
        catch { response.Dispose(); throw; }
    }

    static async Task Transfer(HttpClient client, string url, string part, string meta, long minimum, long? exact,
        Action<long,long> progress, bool parallel, bool verifiedAsset, CancellationToken ct)
    {
        // Reuse the first GET as the single stream when HEAD or ranges aren't available.
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        using var response = await Get(client, request, ct);
        long? size = response.Content.Headers.ContentLength;
        if (response.StatusCode != HttpStatusCode.OK || size < minimum || (exact != null && size != null && size != exact))
            throw new InvalidDataException("下载文件大小不符");
        long total = size ?? exact ?? 0, received = 0;
        var gate = new object();
        long lastReport = 0;
        void Report(int n)
        {
            lock (gate)
            {
                received += n;
                long now = Environment.TickCount64;
                if (n > 0 && received != total && now - lastReport < 100) return;
                lastReport = now;
                progress?.Invoke(received, total);
            }
        }
        var tag = response.Headers.ETag is { IsWeak:false } strong ? strong : null;
        var modified = response.Content.Headers.LastModified;
        // Without a validator, only SHA-256 checked assets may safely reuse parts.
        if (!parallel || size is not > 8 * MiB ||
            !response.Headers.AcceptRanges.Any(v => v.Equals("bytes", StringComparison.OrdinalIgnoreCase)) ||
            (tag == null && modified == null && !verifiedAsset))
        {
            File.Delete(meta);
            using var file = File.OpenHandle(part, FileMode.Create, FileAccess.Write, FileShare.None, FileOptions.Asynchronous);
            await CopyBody(response, file, 0, size ?? exact, Report, ct, maxBytes: size ?? exact ?? 4L * 1024 * MiB);
            if (total == 0) Report(0);
            if (received < minimum) throw new InvalidDataException("文件没下完整");
            return;
        }
        response.Dispose();
        int block = total < 64 * MiB ? MiB : 8 * MiB;
        int count = checked((int)((total - 1) / block + 1));
        var state = new Checkpoint(url, total, tag?.Tag, modified, block, new bool[count]);
        if (File.Exists(meta) && File.Exists(part) && new FileInfo(part).Length == total &&
            new FileInfo(meta).Length < MiB)
        {
            try
            {
                var saved = JsonSerializer.Deserialize<Checkpoint>(File.ReadAllBytes(meta));
                if (saved?.Done?.Length == count && saved.Url == url && saved.Size == total &&
                    saved.Block == block && saved.ETag == state.ETag && saved.Modified == modified)
                    state = saved;
            }
            catch (JsonException) { }
        }
        using var handle = File.OpenHandle(part, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None,
            FileOptions.Asynchronous | FileOptions.RandomAccess);
        RandomAccess.SetLength(handle, total);
        long Length(int i) => Math.Min(block, total - (long)i * block);
        void Save()
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(state);
            DurableFile.RetryIo(() => File.WriteAllBytes(meta + ".tmp", bytes), ct);
            DurableFile.RetryIo(() => File.Move(meta + ".tmp", meta, true), ct);
        }
        Save();
        var pending = Enumerable.Range(0, count).Where(i => !state.Done[i]).ToArray();
        received = total - pending.Sum(Length);
        Report(0);
        await Parallel.ForEachAsync(pending, new ParallelOptions { MaxDegreeOfParallelism = 6, CancellationToken = ct },
            async (i, token) =>
            {
                long start = (long)i * block, end = start + Length(i) - 1;
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                req.Headers.Range = new RangeHeaderValue(start, end);
                if (tag != null) req.Headers.IfRange = new RangeConditionHeaderValue(tag);
                else if (modified.HasValue) req.Headers.IfRange = new RangeConditionHeaderValue(modified.Value);
                using var res = await Get(client, req, token);
                var range = res.Content.Headers.ContentRange;
                if (res.StatusCode != HttpStatusCode.PartialContent || range?.Unit != "bytes" ||
                    range.From != start || range.To != end || range.Length != total ||
                    (tag != null && res.Headers.ETag != null && !tag.Equals(res.Headers.ETag)) ||
                    (modified != null && res.Content.Headers.LastModified is {} date && date != modified))
                    throw new RangeRejected();
                await CopyBody(res, handle, start, Length(i), Report, token, maxBytes: Length(i));
                lock (gate)
                {
                    state.Done[i] = true;
                    Save();
                }
            });
        if (received != total || RandomAccess.GetLength(handle) != total) throw new InvalidDataException("文件没下完整");
    }

    internal static async Task CopyBody(HttpResponseMessage response, Microsoft.Win32.SafeHandles.SafeFileHandle handle,
        long offset, long? length, Action<int> report, CancellationToken ct, long maxBytes)
    {
        try
        {
            using var idle = CancellationTokenSource.CreateLinkedTokenSource(ct);
            idle.CancelAfter(TimeSpan.FromSeconds(90));
            await using var input = await response.Content.ReadAsStreamAsync(idle.Token);
            byte[] buffer = new byte[81920];
            long done = 0;
            while (true)
            {
                idle.CancelAfter(TimeSpan.FromSeconds(90));
                int n = await input.ReadAsync(buffer, idle.Token);
                if (n == 0) break;
                if (n > maxBytes - done || n > length - done) throw new InvalidDataException("下载文件过大");
                await RandomAccess.WriteAsync(handle, buffer.AsMemory(0, n), offset + done, ct);
                done += n;
                report(n);
            }
            if (length.HasValue && done != length) throw new InvalidDataException("文件没下完整");
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { throw new TimeoutException("下载超时"); }
    }
}
