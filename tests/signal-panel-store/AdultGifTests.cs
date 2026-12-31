using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static class AdultGifTests
{
    sealed class FakeSend(int? context = 1) : IBridgeSend
    {
        public int? OnlineContext { get; set; } = context;
        public string LastConversation { get; private set; }
        public string LastText { get; private set; }
        public CancellationToken LastToken { get; private set; }
        public JsonNode LastFiles { get; private set; }
        public Task<JsonNode> WarmLinkPreview(JsonNode text) => Task.FromResult<JsonNode>(new JsonObject());
        public Task<JsonNode> SendText(JsonNode id, JsonNode text, JsonNode ranges, JsonNode options) => Task.FromResult<JsonNode>(new JsonObject { ["ok"] = true });
        public Task<JsonNode> SendMedia(JsonNode id, JsonNode text, JsonNode files, JsonNode ranges, JsonNode options, CancellationToken ct = default)
        {
            LastConversation = id?.ToString();
            LastText = text?.ToString();
            LastToken = ct;
            LastFiles = files;
            return Task.FromResult<JsonNode>(new JsonObject { ["ok"] = true, ["messageId"] = "m-1" });
        }
        public Task<JsonNode> EditMessage(JsonNode id, JsonNode msgId, JsonNode text, JsonNode ranges, JsonNode options) => Task.FromResult<JsonNode>(new JsonObject { ["ok"] = true });
        public Task<JsonNode> DeleteMessage(JsonNode id, JsonNode msgId, bool forEveryone) => Task.FromResult<JsonNode>(new JsonObject { ["ok"] = true });
        public Task<JsonNode> SendReaction(JsonNode id, JsonNode msgId, JsonNode emoji, bool remove) => Task.FromResult<JsonNode>(new JsonObject { ["ok"] = true });
    }

    sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => Task.FromResult(respond(request));
    }

    static byte[] MakeGif(int frames)
    {
        using var ms = new MemoryStream();
        ms.Write("GIF89a"u8);
        ms.Write([1, 0, 1, 0, 0x00, 0, 0]); // logical screen descriptor, no GCT
        for (int i = 0; i < frames; i++)
        {
            ms.WriteByte(0x2c); // image descriptor
            ms.Write([0, 0, 0, 0, 1, 0, 1, 0, 0x00]); // 9 bytes, no LCT
            ms.WriteByte(0x02); // LZW min code size
            ms.Write([0x02, 0x4c, 0x01, 0x00]); // sub-block + terminator
        }
        ms.WriteByte(0x3b); // trailer
        return ms.ToArray();
    }

    sealed class SuggestionHandler : HttpMessageHandler
    {
        public readonly TaskCompletionSource Started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource Release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Requests;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (request.RequestUri.AbsolutePath.EndsWith("/auth/temporary"))
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("""{"token":"tok_1234567890abcdef"}""") };
            Interlocked.Increment(ref Requests);
            Started.TrySetResult();
            await Release.Task.WaitAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("""{"suggestions":["dance"]}""") };
        }
    }

    internal static async Task CheckSharedSuggestion(string root)
    {
        var handler = new SuggestionHandler();
        using var http = new HttpClient(handler);
        var service = new BridgeAdultGifs(root, new FakeSend(), _=>{}, ()=>"", ()=>new JsonObject(),
            null, _=>Task.FromResult<string>(null), http);
        using var first = new CancellationTokenSource();
        var abandoned = service.SuggestAsync("dance",first.Token);
        await handler.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var next = service.SuggestAsync("dance",default);
        first.Cancel();
        try { await abandoned.WaitAsync(TimeSpan.FromSeconds(2)); throw new Exception("Caller did not cancel"); }
        catch (OperationCanceledException) { }
        finally { handler.Release.TrySetResult(); }
        var reply = await next.WaitAsync(TimeSpan.FromSeconds(5));
        if (handler.Requests != 1 || reply["suggestions"]?[0]?["name"]?.ToString()!="dance")
            throw new Exception("First caller cancelled shared search");
        Console.WriteLine("PASS cancelled caller leaves shared suggestions available");
    }

    internal static async Task CheckBlockedSuggestions()
    {
        int remote = 0, translations = 0;
        using var http = new HttpClient(new StubHandler(req => {
            remote++;
            string body = req.RequestUri.AbsolutePath.EndsWith("/auth/temporary")
                ? """{"token":"synthetic-token"}""" : """{"suggestions":["gore","dance"]}""";
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body) };
        }));
        var service = new BridgeAdultGifs(null, new FakeSend(), _=>{}, ()=>"", ()=>new JsonObject(),
            (_,_)=>{ translations++; return Task.FromResult("gore"); }, _=>Task.FromResult<string>(null), http);
        var raw = await service.SuggestAsync("暴力",default);
        var translated = await service.SuggestAsync("想一下",default);
        var search = await service.SearchAsync("暴力","16","0","trending","rg",default);
        if (remote != 0 || translations != 1 || new[]{raw,translated,search}.Any(r => r["queryWarning"]?.ToString() != "blocked-term"))
            throw new Exception($"Blocked search was forwarded: {remote} requests, {translations} translations");
        var allowed = await service.SuggestAsync("dance",default);
        if (allowed["suggestions"] is not JsonArray { Count: 1 } list || list[0]["name"]?.ToString() != "dance")
            throw new Exception("Blocked suggestion visible or valid suggestion missing");
        Console.WriteLine("PASS blocked GIF terms never reach suggestions");
    }

    public static int Run()
    {
        int fails = 0;
        void Check(bool ok, string name) { Console.WriteLine((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

        CheckBlockedSuggestions().GetAwaiter().GetResult();

        // 1. NormalizeAdultQuery & BlockedAdultText & AdultHostSource
        var (_, tr1) = BridgeAdultGifs.NormalizeAdultQuery("  黑丝，学生装/丝袜 ");
        foreach (var ip in new[] { "127.0.0.1", "192.168.1.1", "::1", "::ffff:10.0.0.1", "fc00::1", "169.254.169.254" })
            Check(!MediaAddressPolicy.PublicAddress(System.Net.IPAddress.Parse(ip)), "reject private destination " + ip);
        var publicIp=System.Net.IPAddress.Parse("8.8.8.8");
        var localIp=System.Net.IPAddress.Loopback;
        foreach (var origin in new[]{"api.giphy.com","MEDIA.GIPHY.COM.","api.redgifs.com","www.pornhub.com","cdn.phncdn.com"})
            Check(MediaAddressPolicy.CanConnect(origin,[publicIp]) && !MediaAddressPolicy.CanConnect(origin,[]) &&
                  !MediaAddressPolicy.CanConnect(origin,[publicIp,localIp]) &&
                  !MediaAddressPolicy.CanConnect(origin,[localIp.MapToIPv6()]), "reject mixed media destination " + origin);
        Check(MediaAddressPolicy.CanConnect("localhost",[localIp]), "allow the configured local proxy endpoint");
        Check(tr1 == "black stockings uniform stockings", "adult-gif: NormalizeAdultQuery maps Chinese terms in order");
        Check(BridgeAdultGifs.BlockedAdultText("未成年 跳舞"), "adult-gif: BlockedAdultText blocks CN minor terms");
        Check(BridgeAdultGifs.BlockedAdultText("hot teen dance"), "adult-gif: BlockedAdultText blocks EN minor terms");
        Check(BridgeAdultGifs.BlockedAdultText("bloody gore"), "adult-gif: BlockedAdultText blocks violence/gore");
        Check(!BridgeAdultGifs.BlockedAdultText("lingerie dance"), "adult-gif: BlockedAdultText allows normal adult terms");

        Check(BridgeAdultGifs.AdultHostSource("https://media.redgifs.com/Test.mp4") == "rg", "adult-gif: host allowlist accepts redgifs");
        Check(BridgeAdultGifs.AdultHostSource("https://dl.phncdn.com/gif/12345.mp4") == "ph", "adult-gif: host allowlist accepts phncdn");
        Check(BridgeAdultGifs.AdultHostSource("http://media.redgifs.com/Test.mp4") == null, "adult-gif: host allowlist rejects http");
        Check(BridgeAdultGifs.AdultHostSource("https://media.redgifs.com:8443/Test.mp4") == null, "adult-gif: host allowlist rejects non-default port");
        Check(BridgeAdultGifs.AdultHostSource("https://evil.example/Test.mp4") == null, "adult-gif: host allowlist rejects unknown host");

        // 2. ParsePornhub ignores nav menu and pairs poster by id
        string phHtml = @"
<ul class=""dropdownPhotosList""><li><video data-mp4=""https://dl.phncdn.com/gif/99999.mp4""></video></li></ul>
<ul class=""gifsSearch"">
  <li><img data-poster=""https://dl.phncdn.com/gif/12345.jpg"" /><video data-mp4=""https://dl.phncdn.com/gif/12345.mp4"" data-webm=""https://dl.phncdn.com/gif/12345.webm"" title=""Dance Clip""></video></li>
</ul>";
        var parsedPh = BridgeAdultGifs.ParsePornhub(phHtml);
        Check(parsedPh.Count == 1 && parsedPh[0].Id == "12345" && parsedPh[0].Poster.EndsWith("12345.jpg") && parsedPh[0].Webm.EndsWith("12345.webm"),
            "adult-gif: ParsePornhub ignores dropdown menu and matches poster by id");

        // 3. BridgeMediaFormat GIF frame check & clip validation
        Check(!BridgeMediaFormat.HasMultipleFrames(MakeGif(1)), "media-format: 1-frame GIF rejected as not-animated");
        Check(BridgeMediaFormat.HasMultipleFrames(MakeGif(2)), "media-format: 2-frame GIF recognized as animated");
        var clipOk = BridgeMediaFormat.NormalizeClip(new JsonObject { ["start"] = 1.256, ["end"] = 5.5 }, "gif");
        Check(clipOk != null && clipOk.Start == 1.26 && clipOk.End == 5.5, "media-format: NormalizeClip rounds valid range");
        bool clipTooLong = false;
        try { BridgeMediaFormat.NormalizeClip(new JsonObject { ["start"] = 0, ["end"] = 20 }, "gif"); }
        catch (BridgeMediaFormatException ex) { clipTooLong = ex.Code == "clip-too-long"; }
        Check(clipTooLong, "media-format: NormalizeClip enforces 15s GIF limit");

        // 4. Route tests with stub HTTP transport
        string tmp = Path.Combine(Path.GetTempPath(), "bt-adult-gif-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tmp);
        try
        {
            byte[] fakeMp4 = new byte[32];
            "ftyp"u8.CopyTo(fakeMp4.AsSpan(4, 4));

            var handler = new StubHandler(req =>
            {
                string u = req.RequestUri!.AbsoluteUri;
                if (u.EndsWith("/auth/temporary"))
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"token\":\"tok_1234567890abcdef\"}", Encoding.UTF8, "application/json") };
                if (u.Contains("/gifs/search?"))
                    return new HttpResponseMessage(HttpStatusCode.OK)
                    {
                        Content = new StringContent("""
                        {"gifs":[
                          {"id":"SafeClip1","title":"dance fun","tags":["dance"],"width":400,"height":300,"urls":{"sd":"https://media.redgifs.com/SafeClip1.mp4","thumbnail":"https://thumbs.redgifs.com/SafeClip1.jpg"}},
                          {"id":"BadClip2","title":"teen dance","tags":["teen"],"width":400,"height":300,"urls":{"sd":"https://media.redgifs.com/BadClip2.mp4"}}
                        ],"pages":2,"total":2}
                        """, Encoding.UTF8, "application/json")
                    };
                if (u.EndsWith("/gifs/SafeClip1"))
                    return new HttpResponseMessage(HttpStatusCode.OK)
                    {
                        Content = new StringContent("""{"gif":{"id":"SafeClip1","title":"dance fun","width":400,"height":300,"urls":{"sd":"https://media.redgifs.com/SafeClip1.mp4"}}}""", Encoding.UTF8, "application/json")
                    };
                if (u == "https://media.redgifs.com/SafeClip1.mp4")
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(fakeMp4) { Headers = { ContentType = new("video/mp4") } } };
                return new HttpResponseMessage(HttpStatusCode.NotFound);
            });
            using (var proxy = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0))
            {
                proxy.Start();
                using var client = MediaAddressPolicy.CreateSearchClient(new WebProxy("http://" + proxy.LocalEndpoint));
                using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                var request = client.GetAsync("https://api.giphy.com/", deadline.Token);
                using var peer = proxy.AcceptTcpClientAsync(deadline.Token).AsTask().GetAwaiter().GetResult();
                using var reader = new StreamReader(peer.GetStream());
                Check(reader.ReadLineAsync(deadline.Token).AsTask().GetAwaiter().GetResult() == "CONNECT api.giphy.com:443 HTTP/1.1",
                    "GIF search uses configured loopback proxy");
                peer.GetStream().Write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"u8);
                try { request.GetAwaiter().GetResult().Dispose(); Check(false, "proxy refusal ignored"); }
                catch (HttpRequestException) { }
            }
            int hops = 0;
            using var redirectHttp = new HttpClient(new StubHandler(req =>
            {
                if (++hops == 2)
                {
                    Check(!req.Headers.Contains("Cookie") && req.RequestUri.Query == "?q=1", "cross-host redirect strips credentials");
                    return new HttpResponseMessage(HttpStatusCode.OK);
                }
                return new HttpResponseMessage(HttpStatusCode.Redirect) { Headers = { Location = new Uri(
                    hops == 1 ? "https://api.giphy.com/path?%61pi_key=secret&q=1" : "https://127.0.0.1/") } };
            }));
            var redirects = new BridgeAdultGifs(tmp, new FakeSend(), _=>{}, ()=>"", ()=>new JsonObject(),
                null, _=>Task.FromResult<string>(null), redirectHttp);
            using var original = new HttpRequestMessage(HttpMethod.Get, "https://www.pornhub.com/");
            original.Headers.Add("Cookie", "secret=1");
            using var followed = redirects.Follow(original, default).GetAwaiter().GetResult();
            Check(hops == 2 && followed.IsSuccessStatusCode, "allowed redirect");
            try { redirects.Follow(original, default).GetAwaiter().GetResult().Dispose(); Check(false, "private redirect accepted"); }
            catch (BridgeAdultGifs.AdultException) { Check(hops == 3, "private redirect rejected before sending"); }
            using var http = new HttpClient(handler);
            int translations = 0;
            var retrySearch = new BridgeAdultGifs(tmp, new FakeSend(), _ => { }, () => "", () => new JsonObject(),
                (_, _) => ++translations == 1 ? Task.FromException<string>(new IOException()) : Task.FromResult("fixture"),
                _ => Task.FromResult<string>(null), http);
            JsonObject Search(string word) => retrySearch.SearchAsync(word, "1", "0", "latest", "gp", default).GetAwaiter().GetResult();
            Check((string)Search("重试")["queryWarning"] == "translation-unavailable", "GIF search reports translation failure");
            for (int i = 0; i < 99; i++) Search("样本" + i);
            Search("重试");
            Search("额外");
            Search("重试");
            Check(translations == 102, "GIF search: failed lookup cannot evict its newer successful retry");
            Search("样本0");
            Check(translations == 103, "GIF search: cache is still bounded at 100 translations");

            var fakeSend = new FakeSend();
            JsonNode recorded = null;
            var svc = new BridgeAdultGifs(tmp, fakeSend, r => recorded = r, () => "", () => new JsonObject { ["served"] = 1, ["failed"] = 0, ["lastFailure"] = null },
                null, _ => Task.FromResult<string>(null), http);

            // health
            var health = svc.Handle(new Uri("http://127.0.0.1:7802/api/adult-gif/health"), "GET", false, false, Stream.Null, default).GetAwaiter().GetResult();
            Check(health.Status == 200 && health.Body["revision"]?.ToString() == BridgeAdultGifs.AdultGifBuild, "adult-gif: /api/adult-gif/health returns revision and sources");

            // picker gate
            var pickerDenied = svc.Handle(new Uri("http://127.0.0.1:7802/api/picker/ping"), "GET", false, false, Stream.Null, default).GetAwaiter().GetResult();
            Check(pickerDenied.Status == 403 && pickerDenied.Body["error"]?.ToString() == "local-extension-only", "adult-gif: /api/picker/ping rejects non-extension request");
            var pickerOk = svc.Handle(new Uri("http://127.0.0.1:7802/api/picker/ping"), "GET", true, false, Stream.Null, default).GetAwaiter().GetResult();
            Check(pickerOk.Status == 200 && (int)pickerOk.Body["picker"] == 1, "adult-gif: /api/picker/ping allows extension request");

            // search + safety filter
            var search = svc.Handle(new Uri("http://127.0.0.1:7802/api/adult-gif/search?q=dance&src=rg"), "GET", false, false, Stream.Null, default).GetAwaiter().GetResult();
            var resArr = search.Body["results"] as JsonArray;
            Check(search.Status == 200 && resArr?.Count == 1 && resArr[0]["id"]?.ToString() == "SafeClip1", "adult-gif: search filters unsafe results and returns safe preview");

            // send-adult-gif blocks Chinese
            using var cnBody = new MemoryStream(Encoding.UTF8.GetBytes("""{"id":"SafeClip1","text":"你好"}"""));
            var cnRes = svc.Handle(new Uri("http://127.0.0.1:7802/api/conversations/c1/send-adult-gif"), "POST", false, false, cnBody, default).GetAwaiter().GetResult();
            Check(cnRes.Status == 400 && cnRes.Body["code"]?.ToString() == "blocked-chinese", "adult-gif: send-adult-gif blocks Chinese caption");

            // send-adult-gif succeeds and persists recent
            using var sendBody = new MemoryStream(Encoding.UTF8.GetBytes("""{"id":"SafeClip1","text":"hi"}"""));
            using var sending = new CancellationTokenSource();
            var sendRes = svc.Handle(new Uri("http://127.0.0.1:7802/api/conversations/c1/send-adult-gif"), "POST", false, false, sendBody, sending.Token).GetAwaiter().GetResult();
            Check(fakeSend.LastToken == sending.Token, "media send preserves caller cancellation");
            Check(sendRes.Status == 200 && fakeSend.LastConversation == "c1" && recorded != null, "adult-gif: send-adult-gif fetches mp4, validates magic, and sends");

            var recent = svc.Handle(new Uri("http://127.0.0.1:7802/api/adult-gif/recent"), "GET", false, false, Stream.Null, default).GetAwaiter().GetResult();
            Check(recent.Status == 200 && (recent.Body["results"] as JsonArray)?.Count == 1, "adult-gif: sent clip appears in recent list");

            var remote = new BridgeAdultGifs(tmp, new FakeSend(), _ => {}, () => "", () => new JsonObject(),
                null, _ => Task.FromResult<string>(null), http);
            var route = new Uri("http://127.0.0.1:7803/api/adult-gif/recent");
            var shared = remote.Handle(route, "GET", false, true, Stream.Null, default).GetAwaiter().GetResult();
            Check(shared.Status == 200 && shared.Body["results"] is JsonArray { Count: 0 }, "LAN account cannot read local recent selections");
            var remove = new Uri(route + "?id=SafeClip1");
            string history = Path.Combine(tmp, "adult-gif-recent.json");
            string before = File.ReadAllText(history);
            using (new FileStream(history+".lock", FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.DeleteOnClose))
            {
                var localEmpty = svc.Handle(route,"DELETE",false,false,Stream.Null,default).GetAwaiter().GetResult();
                var remoteEmpty = svc.Handle(route,"DELETE",false,true,Stream.Null,default).GetAwaiter().GetResult();
                Check(localEmpty.Status == 200 && remoteEmpty.Status == 403 && File.ReadAllText(history) == before,
                    "recent delete without id preserves data and enforces local access");
            }
            Check(remote.Recent()["results"] is JsonArray { Count: 1 }, "another local bridge can open shared history");
            remote.Handle(new Uri(route, "search?q=dance"), "GET", false, true, Stream.Null, default).GetAwaiter().GetResult();
            using var remoteBody = new MemoryStream("""{"id":"SafeClip1","text":"fixture"}"""u8.ToArray());
            var posted = remote.Handle(new Uri("http://127.0.0.1:7803/api/conversations/c2/send-adult-gif"), "POST", false, true, remoteBody, default).GetAwaiter().GetResult();
            var recalled = remote.Handle(route, "GET", false, true, Stream.Null, default).GetAwaiter().GetResult();
            var other = svc.Handle(route, "GET", false, true, Stream.Null, default).GetAwaiter().GetResult();
            Check(posted.Status == 200 && recalled.Body["results"] is JsonArray { Count: 1 } &&
                other.Body["results"] is JsonArray { Count: 0 } && File.ReadAllText(history) == before,
                "LAN account keeps its own temporary selections without sharing disk");
            using (File.Open(history, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                var busy = svc.Handle(remove, "DELETE", false, false, Stream.Null, default).GetAwaiter().GetResult();
                Check(busy.Status == 409 && svc.Recent()["results"] is JsonArray { Count: 1 },
                    "recent delete failure preserves local list and reports conflict");
            }

            var del = svc.Handle(new Uri("http://127.0.0.1:7802/api/adult-gif/recent?id=SafeClip1"), "DELETE", false, false, Stream.Null, default).GetAwaiter().GetResult();
            var recentAfter = svc.Handle(new Uri("http://127.0.0.1:7802/api/adult-gif/recent"), "GET", false, false, Stream.Null, default).GetAwaiter().GetResult();
            Check(del.Status == 200 && (recentAfter.Body["results"] as JsonArray)?.Count == 0, "adult-gif: DELETE /api/adult-gif/recent removes entry");
            Check(JsonNode.Parse(File.ReadAllText(history)) is JsonArray { Count: 0 }, "recent delete retry reaches disk");
            Check(remote.Recent()["results"] is JsonArray { Count: 0 }, "second bridge refreshes after delete");
            File.WriteAllText(history, "{");
            Check(!remote.Forget("SafeClip1") && !svc.Remember("SafeClip1") && File.ReadAllText(history) == "{",
                "bad recent file is not replaced by recording or deletion");
            File.WriteAllText(history, before);
            Check(remote.Forget("SafeClip1") && JsonNode.Parse(File.ReadAllText(history)) is JsonArray { Count: 0 },
                "recent delete retries after file recovery");
        }
        finally { try { Directory.Delete(tmp, true); } catch { } }

        return fails;
    }
}
