using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text;

namespace BeyondShell;
internal static partial class Core
{
    static bool sdWriting;
    static IEnumerable<JsonNode> SdVisible(JsonNode data)
    {
        var now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return J.Items(data["messages"]).Where(m=>m!=null&&!string.IsNullOrEmpty(J.Str(m,"id"))&&
            !J.IsTrue(m["isViewOnce"])&&!J.IsTrue(m["isErased"])&&!J.IsTrue(m["deletedForEveryone"])&&
            (J.N0(m,"expiresAt")==0||J.N0(m,"expiresAt")>now))
            .DistinctBy(m=>J.Str(m,"id")).OrderBy(m=>J.N0(m,"timestamp"));
    }
    static string SdLine(JsonNode m)
    {
        var who=J.Str(m,"direction") switch{"outgoing"=>"我","system"=>"系统",_=>J.Str(m,"authorTitle")??"对方"};
        if(string.IsNullOrWhiteSpace(who))who="对方";
        var time=J.N0(m,"timestamp");
        var stamp=time>0&&time<253402300799000?DateTimeOffset.FromUnixTimeMilliseconds((long)time).ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss zzz"):"时间未知";
        var body=(J.Str(m,"text")??"")+(J.IsTrue(m["attachment"])?" [附件]":"");
        return $"{who} · {stamp}\r\n"+(body.Length==0?"[无文字内容]":body);
    }
    static async Task SdTranscript(string key,PatchPage p,int ctx,JsonNode request,string op)
    {
        bool peek=op=="sdPeek",all=op=="sdAll",locked=false;
        JsonNode result=null;
        try{
            var id=J.Str(request["data"],"id");
            var t=activeTab();
            bool Live()=>t!=null&&t==activeTab()&&t.key==key&&t.OwnsWindow&&SdAlive(key,p)&&p.ctx==ctx&&!away()&&!sdChanging.Contains(key);
            if(!Live()||!Guid.TryParseExact(id,"D",out _)||t.signalWebPort<=1024||t.signalWebPort>65535||t.signalWebPort==7790||t.signalProfilePort<=1024)return;
            async Task Check(){
                if(!Live()||(!peek&&J.Str(J.At(await patchEval(p,"globalThis.__sdGate?.thread()",1800),"result","value"))!="signal:"+id)||!Live())
                    throw new OperationCanceledException();
            }
            string file=null;
            if(!peek){
                if(sdWriting){result=JsonValue.Create("已有对话正在处理");return;}
                sdWriting=locked=true;
                await Check();
                if(op!="sdCopy"){
                    file=saveFile(all?"导出全部可读取记录":"导出已加载聊天记录",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),$"Signal-{DateTime.Now:yyyyMMdd-HHmmss}.txt"),"聊天记录","txt");
                    if(file==null)return;
                    if(!file.EndsWith(".txt",StringComparison.OrdinalIgnoreCase))throw new IOException();
                    if(all)toast("正在读取历史，切换会话会取消导出","ok");
                }
            }
            using var stop=new CancellationTokenSource(peek?5000:840000);
            var profile=t.signalProfilePort.ToString();
            async Task<JsonNode> Read(string mode){
                await Check();
                using var req=new HttpRequestMessage(HttpMethod.Get,$"http://127.0.0.1:{t.signalWebPort}/api/conversations/{id}/peek?desktop={mode}");
                req.Headers.Add("X-Commander-Profile",profile);
                using var res=await httpLocal.SendAsync(req,stop.Token);
                if(!res.IsSuccessStatusCode||!res.Headers.TryGetValues("X-Commander-Profile",out var profiles)||profiles.SingleOrDefault()!=profile)throw new IOException();
                var json=JsonNode.Parse(await res.Content.ReadAsStringAsync(stop.Token));
                if(J.Str(json,"id")!=id||json["messages"] is not JsonArray)throw new IOException();
                return json;
            }
            var data=await Read(peek?"preview":all?"newest":"history");
            if(peek){
                if(Live()){
                    var arr=new JsonArray();
                    foreach(var m in SdVisible(data).Where(m=>J.Str(m,"direction")!="system").TakeLast(5)){
                        var line=SdLine(m);
                        arr.Add(new JsonObject{["line"]=line.Length>240?line[..240]+"…":line,["expires"]=J.N0(m,"expiresAt")});
                    }
                    result=arr;
                }
                return;
            }
            var seen=new HashSet<string>();
            while(all&&J.IsTrue(data["older"])){
                var cursor=J.Str(data,"oldest");
                if(string.IsNullOrEmpty(cursor)||!seen.Add(cursor))throw new IOException();
                await sleep(200);
                data=await Read("older");
            }
            await Check();
            var lines=SdVisible(data).Select(SdLine).ToArray();
            if(lines.Length==0){result=JsonValue.Create("没有可读取的聊天记录");return;}
            var text=string.Join("\r\n\r\n",lines);
            if(file==null)Clipboard.SetText(text);
            else{
                var scope=all?"当前设备可读取的记录":"已加载的部分记录";
                var temp=Path.Combine(Path.GetDirectoryName(file),Guid.NewGuid().ToString("N")+".tmp");
                try{
                    await File.WriteAllTextAsync(temp,$"Signal · {scope} · {lines.Length} 条（不含附件内容）\r\n\r\n"+text,Encoding.UTF8);
                    await Check();
                    File.Move(temp,file,true);
                }finally{try{File.Delete(temp);}catch{}}
            }
            result=JsonValue.Create((file==null?"已复制":"已导出")+lines.Length+" 条记录");
        }catch(OperationCanceledException){result=JsonValue.Create("会话已切换或读取超时，操作已取消");}
        catch{result=JsonValue.Create("读取或保存未完成，请重试");}
        finally{
            if(locked)sdWriting=false;
            if(SdAlive(key,p)&&p.ctx==ctx)await patchReply(p,ctx,J.N0(request,"id"),true,result);
        }
    }
}
