using BeyondShell.SignalBridge;

internal sealed class LocalInfoTests : HttpMessageHandler
{
    int calls;
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Interlocked.Increment(ref calls);
        string data = request.RequestUri.Host switch
        {
            "geocoding-api.open-meteo.com" => """{"results":[{"name":"Test","country_code":"US","latitude":30,"longitude":-95}]}""",
            "api.open-meteo.com" => """{"current":{"temperature_2m":3,"weather_code":48},"daily":{"time":["today"],"weather_code":[99]}}""",
            "news.google.com" => "<rss><item><title>A &amp; B - Test</title><link>https://example.org</link></item><item><title>X</title><link>http://example.org</link></item></rss>",
            "api.weather.gov" => throw new HttpRequestException(),
            _ => "invalid"
        };
        return Task.FromResult(new HttpResponseMessage { Content = new StringContent(data) });
    }

    internal static async Task Run()
    {
        var handler = new LocalInfoTests();
        using var client = new HttpClient(handler);
        var info = new BridgeLocalInfo(client);
        if ((await info.Get(true, " ", default)).Status != 400 || handler.calls != 0) throw new Exception("blank city");
        var result = await info.Get(true, " Test ", default);
        var data = result.Body;
        if (result.Status != 200 || data["weather"]?["desc"]?.ToString() != "雾凇" ||
            data["days"]?[0]?["desc"]?.ToString() != "强雷暴伴冰雹" ||
            data["news"]?.AsArray().Count != 1 || data["news"][0]["title"].ToString() != "A & B" ||
            data["alerts"] != null || data["quakes"] != null) throw new Exception("partial response " + data);
        data["place"] = "changed";
        if ((await info.Get(true, "test", default)).Body["place"].ToString() != "Test" || handler.calls != 6)
            throw new Exception("cache isolation");
        if ((await info.Get(false, "Test", default)).Body["code"]?.ToString() != "48" || handler.calls != 8)
            throw new Exception("simple weather");
        Console.WriteLine("PASS local info partial failures, cache isolation, RSS and weather");
    }
}
