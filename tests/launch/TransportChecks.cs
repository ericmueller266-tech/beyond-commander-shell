using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static class TransportChecks
{
    sealed class Fixture(byte[] bytes) : HttpMessageHandler
    {
        public int Full, Ranges, InFlight;
        public bool IgnoreRange, Throttle, Pause;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var reply = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request };
            reply.Headers.AcceptRanges.Add("ByTeS");
            reply.Headers.ETag = new EntityTagHeaderValue("\"fixture\"");
            if (request.Headers.Range?.Ranges.First() is {} block)
            {
                if(Interlocked.Increment(ref InFlight)!=1)throw new Exception("overlapping download requests");
                try { await Task.Yield(); }
                finally { Interlocked.Decrement(ref InFlight); }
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
            int attempts=0;
            DurableFile.RetryIo(()=>{
                if(++attempts==1)throw new IOException();
                if(attempts==2)throw new UnauthorizedAccessException();
            });
            if(attempts!=3)throw new Exception("short lock not retried");
            using(var stop=new CancellationTokenSource())
            {
                attempts=0;
                try {
                    DurableFile.RetryIo(()=>{attempts++;stop.Cancel();throw new IOException();},stop.Token);
                    throw new Exception("retry ignored cancellation");
                } catch(OperationCanceledException) { }
                if(attempts!=1)throw new Exception("retried after cancellation");
            }
            var locked=Path.Combine(root,"locked");
            File.WriteAllText(locked,"before");
            var handle=File.Open(locked,FileMode.Open,FileAccess.Read,FileShare.Read);
            var release=Task.Run(async()=>{await Task.Delay(70);handle.Dispose();});
            DurableFile.WriteText(locked,"after",keepBak:true);
            await release;
            if(File.ReadAllText(locked)!="after"||File.ReadAllText(locked+".bak")!="before")throw new Exception("replace under contention");
            Console.WriteLine("PASS bounded IO retry, cancellation and locked backup");
            string file=Path.Combine(root,"output"), cache=Path.Combine(root,"nested","cache");
            using (var fixture=new HttpClient(new Fixture([1,2,3])))
            {
                FileStream held=null;
                try
                {
                    await FastDownloader.Download("https://fixture.invalid/rejected",file,null,default,
                        transport:fixture,verify:part=>{
                            held=File.OpenRead(part);
                            throw new InvalidDataException("rejected fixture");
                        });
                    throw new Exception("published rejected file");
                }
                catch(InvalidDataException e) when(e.Message=="rejected fixture") { }
                finally { held?.Dispose(); }
                if(File.Exists(file))throw new Exception("invalid destination");
                try
                {
                    await FastDownloader.Download("https://fixture.invalid/valid",file,null,default,
                        transport:fixture,verify:part=>{
                            held=File.Create(part+".meta");
                            return Task.CompletedTask;
                        });
                    if(!File.ReadAllBytes(file).SequenceEqual(new byte[]{1,2,3}))throw new Exception("missing verified file");
                }
                finally { held?.Dispose(); }
                Console.WriteLine("PASS cleanup failures preserve validation error and successful download");
            }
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
