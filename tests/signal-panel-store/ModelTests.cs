using BeyondShell.SignalBridge;

internal sealed class ModelTests : HttpMessageHandler
{
    int calls;
    internal string body;
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
    {
        calls++;
        if (req.Method != HttpMethod.Get || req.RequestUri.AbsoluteUri != "https://api.venice.ai/api/v1/models" ||
            req.Headers.Authorization != null) throw new InvalidOperationException();
        return Task.FromResult(new HttpResponseMessage { Content = new StringContent(body) });
    }

    internal static async Task Run()
    {
        var mock = new ModelTests();
        using var client = new HttpClient(mock);
        Task<BridgeReply> Get(string query = "provider=venice", string method = "GET") =>
            BridgeModels.Handle(new Uri("http://localhost/api/translation-models?" + query), method, default, client);
        if ((await Get(method: "POST")).Status != 405 || (await Get("provider=x")).Status != 400 ||
            (await Get("provider=venice&key=x")).Status != 400 || mock.calls != 0) throw new Exception("catalog request filter");
        mock.body = """
            {"data":[{"id":"z"},{"id":"a"},{"id":"img","type":"image"},{"id":"bad id"},{"id":"https://example.org"},
            {"id":"off","model_spec":{"offline":true}},{"id":"a","model_spec":{"name":"Model A"}}]}
            """;
        var res = await Get();
        if (res.Status != 200 || res.Body["models"].AsArray().Count != 2 ||
            res.Body["models"][0]["name"].ToString() != "Model A" || res.Body["models"][1]["id"].ToString() != "z")
            throw new Exception("catalog filtering");
        mock.body = """{"data":[{"id":"empty","model_spec":{"name":""}}]}""";
        if ((string)(await Get()).Body["models"][0]["name"] != "") throw new Exception("empty model name changed");
        foreach (string bad in new[] { "invalid", """{"data":[]}""", new string(' ', 2097152) + mock.body })
        {
            mock.body = bad;
            if ((await Get()).Status != 503) throw new Exception("catalog response guard");
        }
        Console.WriteLine("PASS translation model catalog validation, filtering and fallback");
    }
}
