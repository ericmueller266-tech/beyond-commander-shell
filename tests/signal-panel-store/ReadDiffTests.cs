using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static partial class BridgeDiffTests
{
    sealed class ReaderFixture(JsonObject test) : IBridgeReader, IBridgeWriter, IBridgeSend
    {
        public JsonArray Calls = new();
        public string Status => (string)test["state"] ?? "ready";
        public JsonNode DesktopNetwork => new JsonObject { ["state"] = "connected" };
        public bool LoginAvailable => true;
        public JsonObject SyncDiagnostics() => new() { ["pendingReads"] = 0 };
        Task<JsonNode> Call(params JsonNode[] args)
        {
            Calls.Add(new JsonArray(args.Select(a => a?.DeepClone()).ToArray()));
            if (JsCompat.Truthy(test["fail"])) throw new IOException("disconnected");
            return Task.FromResult(test["data"]);
        }
        public Task<JsonNode> Ping() => Call("ping");
        public Task<JsonNode> GetMessages(string id, JsonNode opts) => Call("messages", id, opts);
        public Task<JsonNode> ListConversations(JsonNode opts) => Call("list", opts);
        public Task<JsonNode> GetNickname(JsonNode id) => Call("nickname", id);
        public void Recover() => Calls.Add(new JsonArray("recover"));
        public int? OnlineContext { get; set; } = 1;
        public Task<JsonNode> WarmLinkPreview(JsonNode text) => Call("warm",text);
        public Task<JsonNode> SendText(JsonNode id,JsonNode text,JsonNode ranges,JsonNode opts) => Call("send",id,text,ranges,opts);
        public Task<JsonNode> SendMedia(JsonNode id,JsonNode text,JsonNode files,JsonNode ranges,JsonNode opts, CancellationToken ct = default) => Call("media",id,text,files,ranges,opts);
        public Task<JsonNode> EditMessage(JsonNode id,JsonNode target,JsonNode text,JsonNode ranges,JsonNode opts=null) => Call("edit",id,target,text,ranges);
        public Task<JsonNode> DeleteMessage(JsonNode id,JsonNode target,bool everyone) => Call("delete",id,target,everyone);
        public Task<JsonNode> SendReaction(JsonNode id,JsonNode target,JsonNode emoji,bool remove) => Call("react",id,target,emoji,remove);
        public Task<JsonNode> SetNote(JsonNode id, JsonNode value) => Call("setNote",id,value);
        public Task<JsonNode> SetNickname(JsonNode id, JsonNode value) => Call("setNickname",id,value);
        public Task<JsonNode> SetContactAction(JsonNode id, JsonNode value) => Call("contact",id,value);
        public Task<JsonNode> NewConversation(JsonNode type, JsonNode value) => Call("new",type,value);
        public Task<JsonNode> MarkRead(JsonNode id) => Call("read",id);
        public Task<JsonNode> SendTyping(JsonNode id, JsonNode value) => Call("typing",id,value);
    }

    public static async Task CheckDesktopWindow()
    {
        var id = Guid.NewGuid().ToString();
        var messages = new JsonArray();
        for (int i = 0; i < 250; i++)
            messages.Add(new JsonObject { ["conversationId"] = id, ["id"] = i.ToString() });
        messages.Add(new JsonObject { ["conversationId"] = id, ["id"] = "removed", ["isErased"] = true, ["text"] = "hidden" });
        var reader = new ReaderFixture(new JsonObject { ["data"] = new JsonObject {
            ["conversation"] = new JsonObject { ["id"] = id }, ["messages"] = messages } });
        var api = new BridgeReadApi(reader,9301,null,null,null,null,"test","start",null);
        foreach (int limit in new[] { 150, 250, 30000 })
        {
            var uri = new Uri($"http://localhost/api/conversations/{id}/peek?desktop=older&limit={limit}");
            var reply = await api.Get(uri,false,"9301");
            var opts = reader.Calls.Last()[2];
            if (reply.Status != 200 || !(bool)opts["desktopExport"] || !(bool)opts["older"] || !(bool)opts["fullWindow"] || (int)opts["limit"] != Math.Min(limit,20000) ||
                reply.Body["messages"].AsArray().Count != 250 || (string)reply.Body["removedIds"][0] != "removed" ||
                reply.Body.ToJsonString().Contains("hidden")) throw new Exception("desktop history window");
        }
        var restored = await api.Get(new Uri($"http://localhost/api/conversations/{id}/peek?desktop=restore"),false,"9301");
        var restore = reader.Calls.Last()[2];
        if(restored.Status != 200 || !(bool)restore["desktopExport"] || !(bool)restore["restore"] ||
            (string)restored.Body["removedIds"][0] != "removed") throw new Exception("desktop history restore");
        Console.WriteLine("PASS desktop history window and removals");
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
        void Post(string path, string raw = "", bool lan = false, bool fail = false, string data = """{"ok":true}""")
            => tests.Add(new JsonObject { ["path"]="/api/"+path, ["method"]="POST", ["raw"]=raw, ["lan"]=lan,
                ["fail"]=fail, ["data"]=J(data) });
        Post("reconnect",lan:true);
        Post("reconnect");
        Post(c+"read");
        foreach (var raw in new[]{"{}", "null", "{", """{"isTyping":1}""", """{"isTyping":false}"""})
            Post(c+"typing",raw);
        foreach (var raw in new[]{"{}", "null", "{", """{"note":3}""", """{"note":"冲突","base":null}"""})
            Post(c+"note",raw);
        Post(c+"note","""{"note":"中文"}""",data:"""{"ok":true,"synced":true}""");
        Post(c+"note","""{"note":"过期","base":""}""");
        Add(c+"note");
        Post(c+"note","""{"note":"第二版","base":"中文"}""",fail:true);
        Add(c+"note");
        Post(c+"note",new JsonObject { ["note"]=new string('字',81) }.ToJsonString());
        Add(c+"note");
        Post(c+"note","""{"note":""}""");
        foreach (var raw in new[]{"{}", "null", "[]", "{",new string('x',2049),
            """{"givenName":" A ","familyName":" 👨‍👩‍👧 "}""","""{"givenName":"A\nB","familyName":""}""",
            """{"givenName":"abcdefghijklmnopqrstuvwxyz1","familyName":""}"""})
            Post(c+"nickname",raw);
        Post(c+"nickname","""{"givenName":"","familyName":""}""",data:"""{"ok":false}""");
        foreach (var raw in new[]{"{}", "[]","""{"action":"pin","enabled":1}""",
            """{"action":"archive","enabled":false,"extra":1}""","""{"action":"accept"}""",
            """{"action":"disappear","seconds":30}""","""{"action":"mute","duration":"forever"}""",
            """{"action":"mute","duration":"3600"}"""})
            Post(c+"contact-action",raw);
        foreach (var raw in new[]{"{}", "null", "{", new string('x',1025),"""{"value":"1"}""",
            """{"type":"username","value":"@demo.01"}""","""{"type":"username","value":"demo"}""",
            """{"type":"e164","value":"+1 (202) 555-0100"}""","""{"type":"e164","value":"001"}"""})
            Post("conversations/new",raw);
        foreach (var raw in new[]{"{","{}", """{"text":"中文，中文！"}""", """{"text":"𠀀"}""",
            """{"text":"hello","bodyRanges":[null,{"length":2,"style":1,"start":0},{"length":10,"style":2,"start":1}]}"""})
        {
            Post(c+"messages/m/edit",raw);
            Post(c+"send",raw);
        }
        foreach(var raw in new[]{
            """{"text":"ok","quoteMessageId":"bad/id"}""", """{"text":"ok","expectedConversationId":"other"}""",
            """{"text":"ok","quoteMessageId":"q-1"}""", """{"text":"中文","manualToken":"expired"}""",
            """{"text":"https://youtu.be/123456789ab"}""", """{"attachments":[null]}""",
            """{"viewOnce":true,"attachments":[{"base64":"QQ==","contentType":"image/jpeg","width":5}]}""",
            """{"viewOnce":true,"attachments":[{"base64":"QQ==","contentType":"text/plain"}]}""",
            """{"attachments":[{"base64":"QQ==","voice":true}]}""",
            """{"attachments":[{"base64":"SUQz","duration":2,"voice":true,"contentType":"audio/mpeg"}]}""",
            """{"attachments":[{"base64":"YWJj","duration":2,"voice":true,"contentType":"audio/mpeg"}]}"""})
            Post(c+"send",raw);
        Post(c+"messages/m/delete","""{"forEveryone":true}""");
        Post(c+"messages/m/delete","{");
        foreach(string emoji in new[]{"👍","👍🏽","❤","❤️","™","™️","🇺🇸","🇿🇿","1️⃣","👨‍👩‍👧","👍👍","🏽","abc","", " 😁"})
            Post(c+"messages/m/react",new JsonObject{["emoji"]=emoji,["remove"]=true}.ToJsonString());
        Post(c+"messages/m/react","""{"emoji":"👍"}""");
        Post("link-preview/warm","""{"text":"link"}""");
        Post("link-preview/warm","{}");
        Add("link-device", """{"stage":"ready"}""", state:"connecting");
        Add("link-device", """{"stage":"ready"}""");
        Add("link-device", state:"recovery-required");
        Post("link-device", """{"index":0,"label":"Confirm","values":[]}""", data:"""{"stage":"waiting"}""");
        Post("link-device", """{"index":12,"label":"Confirm","values":[]}""");
        Post("link-device", "{");
        Add("translation-models?provider=venice", """{"data":[{"id":"z"},{"id":"a","model_spec":{"name":""}},{"id":"hidden","offline":true}]}""");
        Add("translation-models?provider=venice", """{"data":[]}""");
        Add("translation-models?provider=venice&extra=true");
        Post("translation-models?provider=venice");
        foreach (var (route,limit) in new[] { (c+"send",48<<20), (c+"messages/m/edit",1<<20), ("review-single-chinese",65536) })
        {
            Post(route);
            tests[tests.Count-1]["size"] = limit+1;
        }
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
            var write = new BridgeWriteApi(reader,notes,()=>reader.Calls.Add(new JsonArray("changed")));
            var uri = new Uri("http://127.0.0.1"+(string)t["path"]);
            using var stream = new MemoryStream(t["size"] != null ? new byte[(int)t["size"]] : JsCompat.Utf8.GetBytes((string)t["raw"] ?? ""));
            var send = new BridgeSendApi(reader,_=>{});
            var method = (string)t["method"] ?? "GET";
            BridgeReply reply;
            if (uri.AbsolutePath == "/api/link-device")
            {
                var link = new BridgeLink(() => (string)t["state"] == "recovery-required", () => true,
                    () => ((string)t["state"] ?? "ready") == "ready", (_, _) =>
                    {
                        reader.Calls.Add(new JsonArray("evaluate"));
                        return Task.FromResult(t["data"]?.DeepClone());
                    });
                reply = await link.Handle(method,stream,default);
            }
            else if (uri.AbsolutePath == "/api/translation-models")
            {
                using var mock = new HttpClient(new ModelTests { body = t["data"]?.ToJsonString() ?? "null" });
                reply = await BridgeModels.Handle(uri,method,default,mock);
            }
            else reply = method == "POST" ? await write.Post(uri,(bool)t["lan"],stream,default)
                ?? await send.Post(uri,(bool)t["lan"],stream,default)
                : await api.Get(uri,(bool)t["lan"],(string)t["profile"]);
            using var http = reply.ToHttp();
            var actual = new JsonObject {
                ["calls"]=reader.Calls, ["status"]=(int)http.StatusCode, ["cache"]=http.Headers.CacheControl.ToString(),
                ["bytes"]=http.Content.Headers.ContentLength, ["body"]=JsCompat.Parse(await http.Content.ReadAsStringAsync()),
                ["profile"]=http.Headers.TryGetValues("X-Commander-Profile",out var values) ? values.Single() : null };
            bool ok = Same(actual,expected[i]);
            Check(ok, "bridge API "+i+" "+(string)t["path"]);
            if (!ok) Console.WriteLine($"fixture expected {expected[i]} got {actual}");
        }
        var writes = await Task.WhenAll(Enumerable.Range(0,16).Select(i=>Task.Run(
            ()=>notes.TrySet("race",i.ToString(),true,""))));
        Check(writes.Count(x=>x)==1 && notes.Read("race")==Array.IndexOf(writes,true).ToString(),
            "only one concurrent edit can commit against the same note base");
        await CheckConfirmation();
        await CheckUnicodeSafety();
        await CheckFollowup(contacts,notes);
    }

    static async Task CheckUnicodeSafety()
    {
        var reader=new ReaderFixture(new JsonObject { ["data"]=J("""{"ok":true}""") });
        var send=new BridgeSendApi(reader,_=>{});
        async Task<int> Post(string route,string escaped)
        {
            string json="{\"id\":\"a\",\"language\":\"zh-CN\",\"expectedConversationId\":\"a\",\"text\":\""+escaped+"\"}";
            using var body=new MemoryStream(JsCompat.Utf8.GetBytes(json));
            return (await send.Post(new Uri("http://127.0.0.1/api/"+route),false,body,default)).Status;
        }
        foreach(string text in new[]{@"hi\ud83d",@"\ude00hello",@"\ud83d\ud83d"})
        foreach(string route in new[]{"conversations/a/send","conversations/a/messages/b/edit","review-single-chinese","link-preview/warm"})
            Check(await Post(route,text)==400 && reader.Calls.Count==0,"invalid UTF-16 stays local: "+route);
        Check(await Post("conversations/a/send",@"hi\ud83d\ude00")==200 && reader.Calls.Count==1,"paired emoji reaches bridge once");
        using var input=new MemoryStream("""{"provider":"hymt","text":"test\ud83d","to":"en"}"""u8.ToArray());
        Check((await new BridgeTranslation().Post(input,default)).Status==400,"translation rejects an unpaired surrogate");
    }

    static async Task CheckFollowup(ContactStore contacts,LocalNotesStore notes)
    {
        const string cid="00000000-aaaa-4444-cccc-000000000000";
        var url=new Uri("http://127.0.0.1/api/conversations/"+cid+"/followup?desktop=1&key=user:wrong");
        var item=new JsonObject { ["id"]=cid,["serviceId"]="first" };
        var reader=new ReaderFixture(new JsonObject { ["data"]=new JsonArray(item) });
        var events=new List<JsonObject>();
        var api=new BridgeFollowup(reader,9301,contacts,events.Add,notes);
        async Task<HttpResponseMessage> Invoke(string method="GET",string account=null,string binding=null,bool lan=false,string profile="9301")
        {
            using var body=new MemoryStream("""{"revision":0,"fields":{"notes":"desk"},"baseNote":"","records":[]}"""u8.ToArray());
            return await api.Handle(url,method,lan,profile,account,binding,body,default);
        }
        using var wrong=await Invoke(profile:"9302");
        using var remote=await Invoke(lan:true);
        Check((int)wrong.StatusCode==403 && (int)remote.StatusCode==403 && reader.Calls.Count==0,"followup: require local account before reading contacts");
        using var first=await Invoke();
        var account=first.Headers.GetValues("X-Commander-Account").Single();
        var binding=first.Headers.GetValues("X-Commander-Binding").Single();
        Check(binding=="aci%3Afirst" && account==contacts.Identity(),"followup: resolve stable key from active account");
        item["serviceId"]="second";
        using var moved=await Invoke("POST",account,binding);
        item["serviceId"]="first";
        using var other=await Invoke("POST","other",binding);
        Check((int)moved.StatusCode==409 && (int)other.StatusCode==409 && events.Count==0,"followup: stale contact and account rejected");
        using var saved=await Invoke("POST",account,binding);
        using var reread=await Invoke();
        Check(notes.Read(cid)=="desk" && (string)JsonNode.Parse(await reread.Content.ReadAsStringAsync())["fields"]["notes"]=="desk","followup: desktop notes reach web");
        notes.Set(cid,"web");
        using var stale=await Invoke("POST",account,binding);
        Check(notes.Read(cid)=="web","followup: preserve concurrent note");
        Check((int)saved.StatusCode==200 && (int)stale.StatusCode==409 && events.Count==2 &&
            (string)events[0]["type"]=="conversations" && (string)events[1]["conversationId"]=="aci:first","followup: only committed update broadcasts");
        string webNote=new string('字',700000)+"😊";
        notes.Set(cid,webNote);
        using var fields=new MemoryStream("""{"revision":1,"fields":{"job":"new"},"records":[]}"""u8.ToArray());
        using var changed=await api.Handle(url,"POST",false,"9301",account,binding,fields,default);
        Check(changed.IsSuccessStatusCode && notes.Read(cid)==webNote && (string)contacts.Read("aci:first")["fields"]["job"]=="new" &&
            events.Count==3 && (string)events[2]["type"]=="followup","followup: field update preserves concurrent large web note");

        async Task<int> SaveBoth()
        {
            using var body=new MemoryStream("""{"revision":2,"fields":{"job":"changed","notes":"after"},"baseNote":"before","records":[]}"""u8.ToArray());
            using var result=await api.Handle(url,"POST",false,"9301",account,binding,body,default);
            return (int)result.StatusCode;
        }
        bool Unchanged(string expected) => notes.Read(cid)==expected && events.Count==3 &&
            (string)contacts.Read("aci:first")["fields"]["job"]=="new" &&
            JsCompat.IsNumber(contacts.Read("aci:first")["revision"],out double revision) && revision==2;
        Check(await SaveBoth()==409 && Unchanged(webNote),"followup: fresh contact revision cannot override changed web note");
        notes.Set(cid,"before");
        foreach(var file in new[]{contacts.FileFor("aci:first"),notes.FileFor(cid)})
        {
            using var locked=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read);
            Check(await SaveBoth()>=400 && Unchanged("before"),"followup: locked "+Path.GetExtension(file)+" preserves both originals");
        }
        Check(await SaveBoth()==200 && notes.Read(cid)=="after" && events.Count==5 &&
              (string)contacts.Read("aci:first")["fields"]["job"]=="changed","followup: retry after unlock commits both changes once");
        const string fresh="contact-with-no-note-file";
        try { notes.CommitWithContact(fresh,"","uncommitted",()=>throw new IOException("disk full")); }
        catch (IOException) { }
        Check(!File.Exists(notes.FileFor(fresh)) && notes.Read(fresh)=="" &&
            !Directory.EnumerateFiles(notes.Directory,"*.rollback").Any(),"followup: failed first save leaves no shadow note or rollback file");
        bool staleWrite=false;
        try { notes.CommitWithContact(cid,"before","stale",()=>staleWrite=true); }
        catch (BridgeHttpException e) when (e.StatusCode==409) { }
        Check(!staleWrite && notes.Read(cid)=="after","followup: stale note prevents contact commit");
    }

    sealed class ReviewClock : TimeProvider
    {
        public long Ms;
        public override DateTimeOffset GetUtcNow() => DateTimeOffset.FromUnixTimeMilliseconds(Ms);
    }
    static async Task CheckConfirmation()
    {
        var reader = new ReaderFixture(new JsonObject { ["data"]=J("""{"ok":true}""") });
        var clock = new ReviewClock();
        var send = new BridgeSendApi(reader,_=>{},clock);
        async Task<BridgeReply> Post(string route,JsonObject body,bool lan=false)
        {
            using var input = new MemoryStream(JsCompat.Utf8.GetBytes(body.ToJsonString()));
            return await send.Post(new Uri("http://127.0.0.1/api/"+route),lan,input,default);
        }
        Task<BridgeReply> Review(bool lan=false) => Post("review-single-chinese",new JsonObject{["text"]="你好",["id"]="a",["language"]="zh-CN"},lan);
        async Task<string> Issue() => (string)(await Review()).Body["token"];
        Task<BridgeReply> Submit(string key,string id="a",string text="你好",bool lan=false) =>
            Post("conversations/"+id+"/send",new JsonObject { ["expectedConversationId"]=id,["text"]=text,["manualToken"]=key },lan);
        Check((await Review(true)).Status==409, "review: LAN cannot issue");
        foreach (string language in new[] {"en","ja","yue",""})
            Check((await Post("review-single-chinese",new JsonObject{["text"]="你好",["id"]="a",["language"]=language})).Status==400,
                "review: only Chinese target accepts original Han text");
        string token = await Issue();
        Check((await Submit(token,"b")).Status==409 && (await Submit(token)).Status==409,"review: wrong chat consumes token");
        Check((await Submit(await Issue(),text:"换了")).Status==409,"review: changed text");
        Check((await Submit(await Issue(),lan:true)).Status==409,"review: LAN cannot redeem");
        token = await Issue();
        clock.Ms+=2000;
        Check((await Submit(token)).Status==409,"review: expiry boundary");
        token = await Issue();
        reader.OnlineContext = 2;
        Check((await Submit(token)).Status==409,"review: context changed");
        token = await Issue();
        send.Invalidate();
        Check((await Submit(token)).Status==409 && reader.Calls.Count==0,"review: offline transition invalidates pending confirmation");
        token = await Issue();
        foreach (var extra in new[]{"attachments","quoteMessageId","bodyRanges"})
        {
            var body=new JsonObject { ["expectedConversationId"]="a",["text"]="你好",["manualToken"]=token };
            body[extra]=extra switch {
                "quoteMessageId"=>JsonValue.Create("q1"),
                "attachments"=>new JsonArray(new JsonObject()),
                _=>new JsonArray(new JsonObject{["start"]=0,["length"]=1,["style"]=1})
            };
            Check((await Post("conversations/a/send",body)).Status==409,"review: ineligible "+extra);
        }
        Check((await Submit(token,lan:true)).Status==409 && reader.Calls.Count==0,"review: remote cannot redeem a pending local approval");
        var attempts = await Task.WhenAll(Enumerable.Range(0,8).Select(_=>Task.Run(()=>Submit(token))));
        Check(attempts.Count(x=>x.Status==200)==1 && attempts.Count(x=>x.Status==409)==7 &&
            reader.Calls.Count==1 && (string)reader.Calls[0][4]["reviewedBody"]=="你好" &&
            (bool)reader.Calls[0][4]["linkPreview"]==false,"review: concurrent replay sends exactly once");
    }
}
