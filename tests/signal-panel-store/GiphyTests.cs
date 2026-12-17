using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static partial class BridgeDiffTests
{
    sealed class GifFixture : HttpMessageHandler
    {
        public Uri redirect;
        public string range;
        public int calls;
        public string payload;
        public HttpStatusCode status = HttpStatusCode.OK;
        public Action downloading;
        public string url;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            calls++;
            url = request.RequestUri.AbsoluteUri;
            bool cdn = request.RequestUri.Host == "media.giphy.com";
            if (cdn) downloading?.Invoke();
            range = request.Headers.Range?.ToString();
            var response = new HttpResponseMessage(status) { Content = new StringContent(cdn ? "GIF89a" : payload ?? "{}") };
            response.Headers.Location = redirect;
            return Task.FromResult(response);
        }
    }
    static async Task GifChecks(string temp)
    {
        string work = Directory.CreateDirectory(Path.Combine(temp, "gif-test")).FullName;
        var fake = new GifFixture();
        using var client = new HttpClient(fake);
        var reader = new ReaderFixture(new JsonObject { ["data"] = new JsonObject { ["ok"] = true } });
        int records = 0;
        var api = new BridgeGiphy(work, reader, _ => records++, client, "");
        var previews = new BridgePreview(client);
        const string clip = "https://media.giphy.com/test.gif";
        using (var denied = await previews.Get("https://giphy.com.invalid/preview", null, default))
            Check((int)denied.StatusCode == 400 && fake.calls == 0, "preview: outside provider rejected");
        fake.redirect = new Uri("https://example.org/");
        fake.status = HttpStatusCode.Redirect;
        using (var denied = await previews.Get(clip, null, default))
            Check((int)denied.StatusCode == 400 && fake.calls == 1, "preview: redirect rechecked");
        fake.status = HttpStatusCode.PartialContent;
        fake.redirect = null;
        using (var response = await previews.Get(clip, "bytes=8-", default))
        {
            var expected = response.Content.Headers.ContentType.MediaType == "image/gif" && fake.range == "bytes=8-2097159";
            Check(expected && await response.Content.ReadAsStringAsync() == "GIF89a" &&
                (long)previews.Diagnostics()["served"] == 1 && (long)previews.Diagnostics()["failed"] == 2, "preview: bounded streaming and diagnostics");
        }
        fake.calls = 0;
        fake.status = HttpStatusCode.OK;
        async Task<BridgeReply> Call(string path, string input = null)
        {
            using var body = new MemoryStream(Encoding.UTF8.GetBytes(input ?? ""));
            return await api.Handle(new Uri("http://localhost/api/" + path), input == null ? "GET" : "POST", body, default);
        }
        const string key = """{"key":"0123456789abcdef"}""", send = "conversations/test/send-gif", request = """{"id":"sample","quoteMessageId":"q"}""";
        Check((string)(await Call("gif/search")).Body["error"] == "no-key", "GIF no key");
        Check((await Call("gif/key", "{}")).Status == 400 && fake.calls == 0, "GIF invalid key");
        string file = Path.Combine(work, ".env");
        File.WriteAllText(file, "OTHER=keep\n");
        fake.status = HttpStatusCode.Forbidden;
        Check((await Call("gif/key", key)).Status == 400 && File.ReadAllText(file) == "OTHER=keep\n", "GIF rejected key keeps file");
        fake.status = HttpStatusCode.OK;
        Check((await Call("gif/key", key)).Status == 200 && File.ReadAllText(file).Contains("OTHER=keep"), "GIF save preserves other settings");
        const string item = """{"id":"sample","title":"Friendly Cat","images":{"original":{"url":"https://media.giphy.com/large.gif","size":"13000000"},"fixed_width":{"url":"https://media.giphy.com/small.gif","width":"110","height":"55"}}}""";
        fake.payload = "{\"data\":[" + item + "],\"pagination\":{\"total_count\":4,\"count\":1}}";
        var result = await Call("gif/search?q=a%20b&limit=51&offset=1");
        Check((bool)result.Body["more"] && (double)result.Body["results"][0]["preview"]["w"] == 110 && fake.url.Contains("limit=50&offset=1") && fake.url.Contains("q=a%20b"), "GIF search pagination");
        int before = fake.calls;
        Check((await Call(send, """{"id":"sample","text":"中文"}""")).Status == 400 && fake.calls == before, "GIF Chinese guard");
        fake.payload = "{\"data\":" + item.Replace("media.giphy.com", "localhost") + "}";
        Check((await Call(send, request)).Status == 502 && fake.calls == before + 1, "GIF reject foreign download");
        fake.payload = "{\"data\":" + item + "}";
        fake.downloading = () => reader.OnlineContext++;
        Check((await Call(send, request)).Status == 409 && reader.Calls.Count == 0, "GIF context changed while downloading");
        fake.downloading = null;
        Check((await Call(send, request)).Status == 200 && reader.Calls.Count == 1 && records == 1 &&
            (string)reader.Calls[0][3][0]["fileName"] == "friendly-cat.gif" && (string)reader.Calls[0][5]["quoteMessageId"] == "q" &&
            fake.url.EndsWith("/small.gif"), "GIF small rendition, quote and single dispatch");
        await Call("gif/key", """{"key":""}""");
        Check((string)(await Call("gif/search")).Body["error"] == "no-key", "GIF clear key");
    }
}
