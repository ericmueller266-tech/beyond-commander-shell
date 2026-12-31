using System.Net;
using System.Text.Json.Nodes;

namespace BeyondShell;
internal static partial class Core
{
    // Count allocations only between the final synchronous read and disposal.
    // The output string and the size of the HTTP read buffer are independent.
    sealed class ResponseStream(byte[] data) : MemoryStream(data)
    {
        long? atEnd;
        int reader;
        public long? FinalAllocation;
        public override ValueTask<int> ReadAsync(Memory<byte> destination, CancellationToken ct = default)
        {
            ct.ThrowIfCancellationRequested();
            int size = Read(destination.Span[..Math.Min(7199, destination.Length)]);
            if (size == 0) {
                reader = Environment.CurrentManagedThreadId;
                atEnd = GC.GetAllocatedBytesForCurrentThread();
            }
            return ValueTask.FromResult(size);
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing && atEnd is long start && reader == Environment.CurrentManagedThreadId)
                FinalAllocation ??= GC.GetAllocatedBytesForCurrentThread() - start;
            base.Dispose(disposing);
        }
    }

    sealed class ResponseHandler(ResponseStream stream, long? length) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (request.RequestUri.Host != "fixture.invalid") throw new Exception("unexpected request");
            var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(stream) };
            response.Content.Headers.ContentLength = length;
            return Task.FromResult(response);
        }
    }

    internal static async Task CheckPatchBuffers()
    {
        var request = new JsonObject { ["url"]="https://fixture.invalid/stream" };
        bool copied = false;
        foreach (var size in new[] { 0, 7, 1048576, 2097179 }) {
            byte[] bytes = new byte[size];
            new Random(794).NextBytes(bytes);
            using var input = new ResponseStream(bytes);
            using var client = new HttpClient(new ResponseHandler(input, size == 1048576 ? size : null));
            var response = await PatchTransport.Attempt(request, default, null, client);
            if (J.N0(response,"status") != 200 || J.S(response,"body") != Convert.ToBase64String(bytes))
                throw new Exception("encoded response must contain exactly the bytes read");
            if (input.CanRead || input.FinalAllocation is not long measured)
                throw new Exception("response stream not measured and released");
            Console.WriteLine($"Buffer size={size} finalBytes={measured}");
            if (size >= 1048576 && measured >= size) copied = true;
        }
        using var large = new ResponseStream([1]);
        using var oversize = new HttpClient(new ResponseHandler(large, PatchTransport.PATCH_FETCH_MAX + 1));
        try {
            await PatchTransport.Attempt(request, default, null, oversize);
            throw new Exception("oversized patch response");
        }
        catch (Exception ex) when (ex.Message == "返回内容过大") { }
        if (large.CanRead) throw new Exception("oversized response was not disposed");
        if (copied) throw new Exception("redundant full response copy after final read");
        Console.WriteLine("PASS response buffer ownership and exact byte range");
    }
}
