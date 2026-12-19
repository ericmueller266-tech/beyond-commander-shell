using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell;
using BeyondShell.SignalBridge;

static partial class BridgeDiffTests
{
    public static async Task CheckPolish()
    {
        static void Check(bool ok, string reason)
        {
            if (!ok) throw new Exception(reason);
            Console.WriteLine("PASS " + reason);
        }
        foreach (var expected in new[] { "ready", "denied", "protocol", "timeout" })
        {
            using var server = new TcpListener(IPAddress.Loopback, 0);
            server.Start();
            var proxy = new WebProxy("127.0.0.1", ((IPEndPoint)server.LocalEndpoint).Port)
                { Credentials = new NetworkCredential("test", "pass") };
            var task = BridgeTranslation.ProbeSocks(proxy, default, expected == "timeout" ? 300 : 3000);
            using var peer = await server.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(4));
            using var stream = peer.GetStream();
            await stream.ReadExactlyAsync(new byte[4]);
            if (expected == "protocol") await stream.WriteAsync("HT"u8.ToArray());
            else if (expected != "timeout")
            {
                await stream.WriteAsync(new byte[]{5,2});
                var auth = new byte[11];
                await stream.ReadExactlyAsync(auth);
                if (!auth.SequenceEqual(new byte[]{1,4,116,101,115,116,4,112,97,115,115})) throw new Exception("SOCKS5 auth");
                await stream.WriteAsync(new byte[]{1,(byte)(expected=="ready"?0:1)});
            }
            Check((await task ?? "ready") == expected, "SOCKS5 " + expected);
        }

        foreach (var (status,raw,expected) in new[] {
            (401, """{"error":{"code":"invalid_api_key","message":"secret"}}""", "invalid_api_key"),
            (403, """{"error":{"code":"secret","type":"missing_scope"}}""", "missing_scope"),
            (403, """{"error":{"code":"insufficient_permissions"}}""", "insufficient_permissions"),
            (401, """{"error":{"type":"account_deactivated"}}""", "account_deactivated"),
            (401, "secret{", ""), (403, """{"error":{"code":"invalid_api_key secret","type":"sk-secret"}}""", ""),
            (401, """{"error":{"code":["secret"],"type":12}}""", ""),
            (403, "{\"error\":{\"code\":\"secret"+new string('x',140000)+"\"}}", "")
        })
        {
            using var mockClient = new HttpClient(new TranslationMock { Calls=new(), Responses=new JsonArray(
                new JsonObject { ["status"]=status, ["raw"]=raw }) });
            var request = new JsonObject { ["provider"]=status==401?"openai":"deepl", ["model"]="gpt-4o", ["key"]="secret", ["text"]="hello", ["to"]="en" };
            using var stream = new MemoryStream(Encoding.UTF8.GetBytes(request.ToJsonString()));
            var result = (await new BridgeTranslation(mockClient).Post(stream,default)).Body;
            var reason = result["error"]?.ToString() ?? "";
            Check(reason.Contains(status.ToString()) && reason.Contains(expected) && reason.Length<100 &&
                !result.ToJsonString().Contains("secret"), "safe authentication failure "+status+" "+expected);
        }

        string root = Directory.CreateTempSubdirectory("bc-cache-").FullName;
        try
        {
            var vault = new TranslationVault(Path.Combine(root,"1"));
            var other = new TranslationVault(Path.Combine(root,"2"));
            var meta = new JsonObject { ["kind"]="bubble", ["room"]="secret-room", ["messageId"]="secret-id",
                ["isViewOnce"]=false, ["disappearing"]=false };
            var input = new JsonObject { ["cache"]=meta, ["provider"]="google", ["text"]="secret-text", ["to"]="zh-CN" };
            TranslationVault.Entry? Entry() => vault.Identify(input,"zh-CN","secret-text");
            var id = Entry().Value;
            var handler = new TranslationMock { Calls=new(), Responses=new JsonArray(
                new JsonObject { ["status"]=200, ["raw"]="[[[\"私密译文\"]]]" },
                new JsonObject { ["status"]=200, ["raw"]="[[[\"更新译文\"]]]" }) };
            using var client = new HttpClient(handler);
            var translator = new BridgeTranslation(client);
            async Task<string> Translate()
            {
                using var body = new MemoryStream(Encoding.UTF8.GetBytes(input.ToJsonString()));
                return (string)(await translator.Post(body, default, vault)).Body["text"];
            }
            Check(await Translate()=="私密译文" && await Translate()=="私密译文" && handler.Calls.Count==1,"persistent bubble hit");
            input["context"]=new JsonArray("older", "newer");
            Check(await Translate()=="私密译文" && handler.Calls.Count==1,"context change keeps encrypted bubble");
            foreach (var field in new[]{"provider","model","apiFormat","baseUrl","prompt","noExtras"})
            {
                var before=input[field]?.DeepClone();
                input[field]=field=="noExtras" ? JsonValue.Create(true) : JsonValue.Create("changed");
                Check(vault.Read(Entry().Value)==null,"invalidate bubble on "+field);
                if(before==null)input.Remove(field);else input[field]=before;
            }
            meta["force"]=true;
            Check(await Translate()=="更新译文" && handler.Calls.Count==2,"forced refresh");
            var file = Directory.GetFiles(root,"*.bin",SearchOption.AllDirectories).Single();
            Check(SecureFile.IsProtected(File.ReadAllBytes(file)) && Path.GetFileName(file)==id.Hash+".bin" &&
                Path.GetFileName(Path.GetDirectoryName(file))==id.Hash[..2],"DPAPI and hashed paths");
            foreach (var flag in new[]{"disappearing","isViewOnce","expireTimer","expiresAt"})
            {
                meta[flag]=true;
                Check(Entry()==null,"skip "+flag);
                meta.Remove(flag);
                if (flag is "disappearing" or "isViewOnce") meta[flag]=false;
            }
            Check(other.Read(id)==null && vault.Read(vault.Identify(input,"zh-CN","edit").Value)==null,"account and edit isolation");
            File.WriteAllText(file,"plaintext");
            Check(vault.Read(id)==null,"reject plaintext cache");
            Parallel.For(0,12,i=>vault.Write(id,"result-"+i));
            Check(vault.Read(id)?.StartsWith("result-")==true && Directory.GetFiles(root,"*.tmp",SearchOption.AllDirectories).Length==0,"concurrent atomic writes");
            other.Write(id,"keep");
            vault.Clear();
            vault.Write(id,"stale");
            Check(vault.Read(Entry().Value)==null && other.Read(id)=="keep","clear one account and invalidate pending writes");
        }
        finally { Directory.Delete(root,true); }
    }
}
