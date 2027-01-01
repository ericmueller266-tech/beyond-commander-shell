using System.IO.Pipes;
using System.Net;
using System.Text;
using BeyondShell.SignalBridge;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    internal static void VerifyDownloadErrors()
    {
        if (!DownloadFailure(new TimeoutException()).Contains("下载超时") ||
            !DownloadFailure(new HttpRequestException()).Contains("GitHub") ||
            !DownloadFailure(new IOException()).Contains("磁盘空间"))
            throw new Exception("Download timeout, transport and file errors must be distinct");
        Console.WriteLine("PASS installer idle timeout is not reported as a disk error");
    }
    internal static async Task VerifyFixtureRelease(string part, byte[] expected, CancellationToken ct)
    {
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(expected));
        using var input = File.OpenRead(part);
        await VerifyRelease(input, new ReleaseAsset(874, expected.Length, hash), ct);
    }
}

internal static class TransportChecks
{
    sealed class Fixture(byte[] bytes) : HttpMessageHandler
    {
        public int Full, Ranges, InFlight;
        public bool IgnoreRange, Throttle, Pause;
        public readonly TaskCompletionSource Paused = new(TaskCreationOptions.RunContinuationsAsynchronously);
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
                if (Pause && block.From != 0)
                {
                    Paused.TrySetResult();
                    await Task.Delay(Timeout.Infinite,ct);
                }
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

    static async Task CheckDamagedReleaseResume(string root, byte[] expected)
    {
        var handler = new Fixture(expected) { Pause = true };
        using var client = new HttpClient(handler);
        using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        string dest = Path.Combine(root, "installer"), cache = dest + "-checkpoint";
        File.WriteAllText(dest, "old");
        int checks = 0;
        Task Download(CancellationToken ct) => FastDownloader.Download("https://fixture.invalid/setup", dest, null, ct,
            exact: expected.Length, cache: cache, transport: client, verify: part =>
            {
                checks++;
                return Core.VerifyFixtureRelease(part, expected, ct);
            });
        // 第二块的请求发出时，第一块已写入，且完成标记已提交。
        var pending = Download(cancel.Token);
        await Task.WhenAny(handler.Paused.Task, pending).WaitAsync(cancel.Token);
        if (!handler.Paused.Task.IsCompleted) { await pending; throw new Exception("No range checkpoint"); }
        cancel.Cancel();
        try { await pending; throw new Exception("Cancelled release published"); }
        catch (OperationCanceledException) { }
        if (checks != 0 || File.ReadAllText(dest) != "old") throw new Exception("Cancelled release replaced destination");
        using (var part = File.OpenWrite(cache + ".part")) part.WriteByte((byte)(expected[0] ^ 1));
        handler.Pause = false;
        handler.Ranges = 0;
        try { await Download(default); throw new Exception("Damaged checkpoint passed verification"); }
        catch (InvalidDataException) { }
        if (checks != 1 || handler.Ranges != 8 || File.ReadAllText(dest) != "old" ||
            File.Exists(cache + ".part") || File.Exists(cache + ".part.meta"))
            throw new Exception("Rejected checkpoint reused or old release overwritten");
        handler.Ranges = 0;
        await Download(default);
        if (checks != 2 || handler.Ranges != 9 || !File.ReadAllBytes(dest).SequenceEqual(expected))
            throw new Exception("Clean download after rejected checkpoint failed");
        Console.WriteLine("PASS cancelled update, damaged resumed block rejected, previous file retained and clean retry");
    }

    static async Task CheckRepliesTransport(string root)
    {
        // An offline first edit carries three snapshots of the same valid library.
        var rows = new JsonArray();
        for (int i=0; i<85; i++)
            rows.Add(new JsonObject { ["id"]="p"+i, ["title"]="item"+i, ["body"]=new string('x', 7500) });
        var before = new JsonObject { ["phrases"]=rows, ["terms"]=new JsonArray() };
        var request = new JsonObject { ["legacy"]=before.DeepClone(), ["before"]=before, ["next"]=before.DeepClone() };
        request["next"]["phrases"][0]["body"]="edited";
        var bytes=Encoding.UTF8.GetBytes(request.ToJsonString());
        if(bytes.Length<=1024*1024 || Encoding.UTF8.GetByteCount(before.ToJsonString())>=1024*1024)
            throw new Exception("fixture size");
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var ct=timeout.Token;
        var name="replies-"+Guid.NewGuid().ToString("N");
        using var server=new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
        var contacts=new ContactStore(Path.Combine(root,"contacts"));
        var client=new BridgeLibraries(contacts,pipeName:name);
        using var stream=new MemoryStream(bytes);
        var connected=server.WaitForConnectionAsync(ct);
        var posted=client.Post("/api/commander-replies",IPAddress.Loopback,false,"application/json",stream,ct);
        await connected;
        var received=await Core.ReadRepliesRequest(server,ct);
        if ((string)received["account"]!=contacts.Identity() || !JsonNode.DeepEquals(received["request"],request))
            throw new Exception("replies snapshot lost");
        await server.WriteAsync("{\"revision\":2}\n"u8.ToArray(),ct);
        if((await posted).Status!=200) throw new Exception("reply transport failed");
        foreach (int invalid in new[]{-1,0,4*1024*1024+1})
        {
            using var bad=new MemoryStream(BitConverter.GetBytes(invalid));
            try { await Core.ReadRepliesRequest(bad,ct); throw new Exception("invalid frame accepted"); }
            catch(InvalidDataException) { }
        }
        Console.WriteLine("PASS large shared replies edit, account and frame bounds ("+bytes.Length+" bytes)");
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
            await CheckRepliesTransport(root);
            Core.VerifyDownloadErrors();
            await CheckDamagedReleaseResume(root, bytes);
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
