using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static async Task CheckEditorReader()
    {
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
