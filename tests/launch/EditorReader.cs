using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static void CheckCommandFrames()
    {
        static byte[] Previous(object args, string session, bool pipe)
        {
            var msg = new JsonObject { ["id"] = 29, ["method"] = "Runtime.evaluate", ["params"] = J.Node(args) ?? new JsonObject() };
            if (!string.IsNullOrEmpty(session)) msg["sessionId"] = session;
            var raw = msg.ToJsonString(J.Opts);
            return System.Text.Encoding.UTF8.GetBytes(pipe ? raw + "\0" : raw);
        }
        static byte[] Encode(object args, string session, bool pipe) =>
            Cdp.EncodeCommand(29, "Runtime.evaluate", args, session, pipe);
        var parent = new JsonObject { ["fields"] = new JsonObject { ["body"] = "草稿\0\n🥹", ["flag"] = true } };
        var large = new { expression = new string('a', 1024 * 1024) + "\n'中文😊'", contextId = 42, returnByValue = true };
        object[] cases = [null, new { }, parent["fields"], new { body = "a\nb\r\n\"🥹\"\0", n = (int?)null, values = new[] { 0.5, -1.0 } }];
        foreach (bool pipe in new[] { false, true })
        {
            foreach (string session in new[] { null, "", "会话-12" })
                foreach (object args in cases)
                    if (!Encode(args, session, pipe).AsSpan().SequenceEqual(Previous(args, session, pipe)))
                        throw new Exception("CDP parameters, escaping or framing changed");
            var frozen = Encode(parent["fields"], null, pipe);
            parent["fields"]["flag"] = false;
            if (!frozen.AsSpan().SequenceEqual(Previous(new { body = "草稿\0\n🥹", flag = true }, null, pipe)))
                throw new Exception("CDP frame retained mutable parameters");
            parent["fields"]["flag"] = true;
            if (!Encode(large, "session", pipe).AsSpan().SequenceEqual(Previous(large, "session", pipe)))
                throw new Exception("large CDP frame changed");
            static long Allocated(Func<byte[]> make)
            {
                long start = GC.GetAllocatedBytesForCurrentThread();
                for (int i = 0; i < 3; i++) GC.KeepAlive(make());
                return (GC.GetAllocatedBytesForCurrentThread() - start) / 3;
            }
            long before = Allocated(() => Previous(large, "session", pipe));
            long after = Allocated(() => Encode(large, "session", pipe));
            if (after >= before) throw new Exception("large CDP request allocation did not improve");
            Console.WriteLine($"PASS CDP 1 MiB frame pipe={pipe} allocated bytes {before} -> {after}");
        }
    }

    static async Task CheckFrameDelivery()
    {
        var queue = new Queue<Action>();
        var ids = new List<int>();
        var seen = new List<string>();
        var wire = new Cdp(raw => ids.Add((int)JsonNode.Parse(raw)["id"]));
        wire.On(ev => seen.Add((string)ev["params"]["label"]));
        var ok = wire.Send("fixture.read");
        var failed = wire.Send("fixture.error");
        try
        {
            await Task.Run(() =>
            {
                using var buffer = new MemoryStream();
                void Frame(string text)
                {
                    byte[] data = System.Text.Encoding.UTF8.GetBytes(text);
                    for(int i=0;i<data.Length;i+=7)
                        Cdp.AppendMessage(buffer,data,i,Math.Min(7,data.Length-i));
                    wire.ReceiveFrame(buffer,queue.Enqueue);
                    if(buffer.Length!=0 || buffer.Capacity>256*1024)throw new Exception("retained CDP buffer");
                }
                Frame("{");
                Frame("""{"method":"fixture","params":{"label":"中文🥹"}}""");
                Frame(J.Stringify(new{id=ids[0],result=new{body="一二三"}}));
                Frame(J.Stringify(new{id=ids[1],error=new{code=-1,message="test"}}));
                Frame(J.Stringify(new{method="fixture",@params=new{label=new string('x',330000)}}));
                Frame("null");
            });
            if(queue.Count!=4 || seen.Count!=0 || ok.IsCompleted || failed.IsCompleted)
                throw new Exception("CDP delivery ran on the reader");
            while(queue.TryDequeue(out var work))work();
            if(J.S(await ok,"body")!="一二三" || seen.Count!=2 || seen[0]!="中文🥹" || seen[1].Length!=330000)
                throw new Exception("CDP ordering or ownership");
            try { await failed; throw new Exception("lost CDP error"); }
            catch(Cdp.ProtocolError e) when(e.Code==-1) { }
            Console.WriteLine("PASS CDP reader delivery order, malformed frames and buffer reuse");
        }
        finally { wire.Close(); }
    }

    static async Task CheckEditorReader()
    {
        CheckCommandFrames();
        await CheckFrameDelivery();
        const string first="28d8b817-18a5-4416-9386-05f154000001", second="28d8b817-18a5-4416-9386-05f154000002";
        var calls=new List<(string Method,JsonNode Data)>();
        bool expired=false;
        string body="synthetic body";
        Cdp wire=null;
        wire=new Cdp(raw=>{
            var msg=JsonNode.Parse(raw);
            int id=(int)msg["id"];
            string method=J.S(msg,"method");
            var args=msg["params"];
            calls.Add((method,args));
            if (method=="Runtime.callFunctionOn" && expired)
                wire.Receive(J.Stringify(new{id,error=new{message="expired"}}));
            else if (method=="Runtime.evaluate" && !J.IsTrue(args["returnByValue"]))
                wire.Receive(J.Stringify(new{id,result=new{result=new{type="function",objectId="handle"}}}));
            else wire.Receive(J.Stringify(new{id,result=new{result=new{value=body}}}));
        });
        var page=new PatchPage{ctx=17,cdp=wire,sid="tab",chat=true};
        try
        {
            await PrepareEditorReader(page);
            if (page.editorReader!="handle" || J.S(calls[0].Data,"expression")!="("+ReadSendEditor+")")
                throw new Exception("Missing remote editor reader");
            if (await SendEditorFailure(page,first,body,false)!=null) throw new Exception("Fresh body rejected");
            body="different value";
            if (await SendEditorFailure(page,second,"synthetic body",true,commitProof:true)!="mismatch")
                throw new Exception("Stale value used as final proof");
            var checks=calls.Where(x=>x.Method=="Runtime.callFunctionOn").ToArray();
            if (checks.Length!=2 || J.Str(checks[0].Data["arguments"][0]["value"])!=first ||
                J.Str(checks[1].Data["arguments"][0]["value"])!=second ||
                J.Str(checks[1].Data["arguments"][1]["value"])!="committed" ||
                checks.Any(x=>J.S(x.Data,"objectId")!="handle" || x.Data.ToJsonString().Length>512 ||
                    x.Data.ToJsonString().Contains("synthetic body")))
                throw new Exception("Invalid CDP reader payload");
            expired=true;
            if (await SendEditorFailure(page,first,body,false)!="cdp-error" || page.editorReader!=null ||
                calls.Last().Method!="Runtime.releaseObject") throw new Exception("Expired reader did not fail closed");
            if (await SendEditorFailure(page,second,body,false)!=null || calls.Last().Method!="Runtime.evaluate")
                throw new Exception("Later independent check could not read editor");
            await PrepareEditorReader(page);
            page.ctx=18;
            if (page.editorReader!=null || calls.Last().Method!="Runtime.releaseObject")
                throw new Exception("Reader retained across navigation");
            Console.WriteLine("PASS remote editor reader checks fresh tags, expires and releases on navigation");
        }
        finally { wire.Close(); }
    }
}
