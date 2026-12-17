using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static partial class BridgeDiffTests
{
    sealed class ReaderFixture(JsonObject test) : IBridgeReader
    {
        public JsonArray Calls = new();
        public string Status => (string)test["state"] ?? "ready";
        public JsonNode DesktopNetwork => new JsonObject { ["state"] = "connected" };
        public bool LoginAvailable => true;
        public JsonObject SyncDiagnostics() => new() { ["pendingReads"] = 0 };
        Task<JsonNode> Call(params JsonNode[] args)
        {
            Calls.Add(new JsonArray(args));
            if (JsCompat.Truthy(test["fail"])) throw new IOException("disconnected");
            return Task.FromResult(test["data"]);
        }
        public Task<JsonNode> Ping() => Call("ping");
        public Task<JsonNode> GetMessages(string id, JsonNode opts) => Call("messages", id, opts);
        public Task<JsonNode> ListConversations(JsonNode opts) => Call("list", opts);
        public Task<JsonNode> GetNickname(JsonNode id) => Call("nickname", id);
    }

    static async Task ReadDiff(string src, string driver, string node, string temp)
    {
        var tests = new JsonArray();
        void Add(string path, string data = "null", string state = null, bool lan = false, bool fail = false, string profile = null)
            => tests.Add(new JsonObject { ["path"] = "/api/" + path, ["data"] = J(data),
                ["state"] = state, ["lan"] = lan, ["fail"] = fail, ["profile"] = profile });
        Add("build");
        Add("workspace");
        Add("status", """{"me":{"id":"self"},"conversationCount":0,"preferredReactions":["😀"]}""");
        Add("status", "{}");
        Add("status?light=1&light=0");
        Add("status?Light=1", "{}");
        Add("status", state:"connecting");
        Add("status", state:"recovery-required", lan:true);
        Add("status", fail:true);
        Add("status", fail:true, lan:true);
        const string list = """[{"id":"a/b","title":"A","chatClock":{"zone":"stale"}},{"id":"c","title":"张三"}]""";
        Add("conversations",list);
        Add("conversations?archived=1&notePreviews=1",list);
        Add("conversations?search=+FINDME+&notePreviews=1",list);
        Add("conversations?search=三",list);
        Add("conversations?search=missing",list);
        const string c = "conversations/a%2Fb/";
        Add(c+"note");
        Add(c+"nickname","""{"ok":true,"nickname":"昵称"}""");
        Add(c+"nickname","""{"ok":false}""");
        Add(c+"peek","""{"messages":[]}""");
        Add(c+"peek?desktop");
        foreach (var limit in new[]{"0","-1","0012xyz","20001","9999999999999999999999","%2B42","0x10","bad"})
            Add(c+"messages?older=1&limit="+limit,"""{"messages":[]}""");
        Add(c+"messages","""{"error":"load-failed","diagnostic":{"stage":"older","code":"connection"}}""");
        Add(c+"messages","""{"error":"unknown"}""");
        const string id = "00000000-aaaa-4444-cccc-000000000000";
        const string peek = "conversations/"+id+"/peek?desktop=";
        Add(peek+"history",lan:true,profile:"9301");
        Add(peek+"newest",profile:"9302");
        Add(peek+"older","""{"error":"load-failed"}""",profile:"9301");
        Add(peek+"newest","""{"error":"message-format-failed"}""",profile:"9301");
        Add(peek+"newest","""{"conversation":{"id":"other"},"messages":[]}""",profile:"9301");
        Add(peek+"history","""{"conversation":{"id":"ID"},"messages":[{"conversationId":"other"}]}""".Replace("ID",id),profile:"9301");
        foreach (var mode in new[]{"history","older","newest",""})
            Add(peek+mode, """
                {"conversation":{"id":"ID"},"messages":[
                 {"conversationId":"ID","text":"测试","private":"omit","attachments":[{}]},
                 {"conversationId":"ID","isViewOnce":true},{"conversationId":"ID","isErased":true},
                 {"conversationId":"ID","deletedForEveryone":true},{"conversationId":"ID","expiresAt":1}],
                 "hasOlder":true,"oldestLoaded":123}
                """.Replace("ID",id),profile:"9301");
        var expected = RunNode(node, Path.Combine(Path.GetDirectoryName(driver),"read-driver.mjs"),src,tests,
            Path.Combine(temp,"node-reads"),temp);
        Check(expected.Count == tests.Count, "read API: Node returned every response");
        string root = Path.Combine(temp,"cs-reads");
        var contacts = new ContactStore(Path.Combine(root,"contacts"));
        Directory.CreateDirectory(contacts.Directory);
        File.WriteAllText(Path.Combine(contacts.Directory,"account-id"),"fixture");
        var notes = new LocalNotesStore(Path.Combine(root,"legacy.json"),Path.Combine(root,"notes"));
        notes.Set("a/b",new string('x',90)+" FindMe");
        for (int i = 0; i < tests.Count; i++)
        {
            var t = tests[i].AsObject();
            var reader = new ReaderFixture(t);
            var api = new BridgeReadApi(reader,9301,contacts,notes,()=>new JsonObject { ["local"]=true },null,"test","start",()=>null);
            var reply = await api.Get(new Uri("http://127.0.0.1"+(string)t["path"]),(bool)t["lan"],(string)t["profile"]);
            using var http = reply.ToHttp();
            var actual = new JsonObject {
                ["calls"]=reader.Calls, ["status"]=(int)http.StatusCode, ["cache"]=http.Headers.CacheControl.ToString(),
                ["bytes"]=http.Content.Headers.ContentLength, ["body"]=JsCompat.Parse(await http.Content.ReadAsStringAsync()),
                ["profile"]=http.Headers.TryGetValues("X-Commander-Profile",out var values) ? values.Single() : null };
            bool ok = Same(actual,expected[i]);
            Check(ok, "read API "+i+" "+(string)t["path"]);
            if (!ok) Console.WriteLine($"fixture expected {expected[i]} got {actual}");
        }
    }
}
