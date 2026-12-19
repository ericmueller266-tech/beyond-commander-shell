using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static class TransportChecks
{
    sealed class Fixture(byte[] bytes) : HttpMessageHandler
    {
        public int Full, Ranges;
        public bool IgnoreRange, Throttle, Pause;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var reply = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request };
            reply.Headers.AcceptRanges.Add("ByTeS");
            reply.Headers.ETag = new EntityTagHeaderValue("\"fixture\"");
            if (request.Headers.Range?.Ranges.First() is {} block)
            {
                Interlocked.Increment(ref Ranges);
                if (Pause && block.From != 0) await Task.Delay(Timeout.Infinite,ct);
                if (!IgnoreRange)
                {
                    int start = (int)block.From, end = (int)block.To;
                    reply.StatusCode = HttpStatusCode.PartialContent;
                    reply.Content = new ByteArrayContent(bytes,start,end-start+1);
                    reply.Content.Headers.ContentRange = new ContentRangeHeaderValue(start,end,bytes.Length);
                    return reply;
                }
            }
            else if (Interlocked.Increment(ref Full)==1 && Throttle)
            {
                reply.StatusCode=HttpStatusCode.TooManyRequests;
                return reply;
            }
            reply.Content = new ByteArrayContent(bytes);
            return reply;
        }
    }

    public static async Task Run()
    {
        var route = new JsonObject { ["id"]="fixture", ["proxyHost"]="127.0.0.1", ["proxyPort"]="1080" };
        using var first = AiKeys.ChannelProxy(route);
        var expected = ((SignalBridge.ISocksRoute)first).Proxy;
        Parallel.For(0,64,_ => {
            using var client = AiKeys.ChannelProxy(route);
            if (!ReferenceEquals(expected,((SignalBridge.ISocksRoute)client).Proxy)) throw new Exception("route not reused");
        });
        Console.WriteLine("PASS concurrent proxy leases");
        var bytes = new byte[9*1024*1024];
        new Random(7).NextBytes(bytes);
        string root=Directory.CreateTempSubdirectory("transport-").FullName;
        try
        {
            string file=Path.Combine(root,"output"), cache=Path.Combine(root,"nested","cache");
            foreach (string mode in new[]{"retry","fallback","resume"})
            {
                var handler=new Fixture(bytes) { Throttle=mode=="retry", IgnoreRange=mode=="fallback", Pause=mode=="resume" };
                using var client=new HttpClient(handler);
                Task Download(CancellationToken ct) => FastDownloader.Download("https://fixture.invalid/data",file,null,ct,
                    cache:cache,transport:client);
                if (handler.Pause)
                {
                    File.WriteAllText(file,"old");
                    using var stop=new CancellationTokenSource(TimeSpan.FromSeconds(10));
                    var pending=Download(stop.Token);
                    while (!pending.IsCompleted)
                    {
                        await Task.Delay(20,stop.Token);
                        try {
                            using var stream = File.Open(cache+".part.meta",FileMode.Open,FileAccess.Read,FileShare.ReadWrite | FileShare.Delete);
                            if (JsonNode.Parse(stream)?["Done"]?[0]?.GetValue<bool>() == true) break;
                        } catch (IOException) { }
                    }
                    stop.Cancel();
                    try { await pending; throw new Exception("missed cancellation"); } catch (OperationCanceledException) { }
                    if (File.ReadAllText(file)!="old") throw new Exception("published partial");
                    handler.Pause=false;
                    handler.Ranges=0;
                }
                await Download(default);
                if (handler.Full!=2 || (mode=="resume" && handler.Ranges!=8) ||
                    (mode=="fallback" && handler.Ranges==0) || !File.ReadAllBytes(file).SequenceEqual(bytes))
                    throw new Exception("download "+mode);
                Console.WriteLine("PASS download "+mode);
            }
        }
        finally { Directory.Delete(root,true); }
    }
}
