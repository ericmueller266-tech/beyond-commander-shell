using System.IO.Pipes;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

internal static class LibraryTests
{
    sealed class Panel : HttpMessageHandler
    {
        public string Body="{}";
        public HttpStatusCode Status=HttpStatusCode.OK;
        public int Received;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken token)
        {
            if (req.RequestUri.AbsoluteUri!="http://127.0.0.1:7790/api/bt-translation-library" || req.Method!=HttpMethod.Post ||
                req.Headers.GetValues("Origin").Single()!="http://127.0.0.1:7790" ||
                req.Headers.GetValues("X-Beyond-Channels").Single()!="1" ||
                await req.Content.ReadAsStringAsync(token)!="{}") throw new InvalidOperationException();
            Received++;
            return new HttpResponseMessage(Status){Content=new StringContent(Body)};
        }
    }

    public static async Task Run(string root)
    {
        string name="bridge-fixture-"+Guid.NewGuid().ToString("N");
        using var pipe=new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
        var panel=new Panel();
        using var http=new HttpClient(panel);
        var contacts=new ContactStore(Path.Combine(root,"fixtures"));
        var api=new BridgeLibraries(contacts,http,name);
        using var timeout=new CancellationTokenSource(10000);
        var ct=timeout.Token;
        async Task<BridgeReply> Post(bool replies,bool lan=false,string mime="application/json")
        {
            using var input=new MemoryStream("{}"u8.ToArray());
            return await api.Post(replies ? "/api/commander-replies" : "/api/translation-library",IPAddress.Loopback,lan,mime,input,ct);
        }
        if ((await Post(true,true)).Status!=403 || (await Post(true,false,"text/plain")).Status!=403 ||
            (await Post(true,false,"application/jsonx")).Status!=403 ||
            (await Post(false,true)).Status!=403 || panel.Received!=0 || pipe.IsConnected) throw new Exception("local-only gate");
        if ((await Post(false)).Status!=200 || panel.Received!=1) throw new Exception("local panel request mismatch");
        panel.Body="<html>";
        if ((await Post(false)).Status!=502) throw new Exception("invalid panel JSON");
        panel.Status=HttpStatusCode.Conflict;
        panel.Body="""{"error":"版本冲突"}""";
        var conflict=await Post(false);
        if (conflict.Status!=409 || (string)conflict.Body["error"]!="版本冲突") throw new Exception("panel conflict lost");
        Console.WriteLine("PASS library: local-only, request headers, invalid response and conflicts");
        var connected=pipe.WaitForConnectionAsync(ct);
        var pending=Post(true,false," Application/JSON; charset=utf-8");
        await connected;
        byte[] prefix=new byte[4];
        await pipe.ReadExactlyAsync(prefix,ct);
        int count=BitConverter.ToInt32(prefix);
        if (count is <=0 or >1024) throw new InvalidDataException();
        var bytes=new byte[count];
        await pipe.ReadExactlyAsync(bytes,ct);
        var data=JsonNode.Parse(bytes);
        if ((string)data["account"]!=contacts.Identity() || data["request"] is not JsonObject) throw new Exception("wrong account");
        foreach (byte b in Encoding.UTF8.GetBytes("{\"reply\":\"你好\"}\n")) await pipe.WriteAsync(new byte[]{b},ct);
        var result=await pending;
        if (result.Status!=200 || (string)result.Body["reply"]!="你好") throw new Exception("pipe response mismatch");
        Console.WriteLine("PASS shared replies: isolated named pipe, account binding and split UTF-8 response");
    }
}
