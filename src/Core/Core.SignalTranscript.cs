using System.IO.Compression;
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
    static void SdZip(string path,JsonNode[] rows,string mode,string scope)
    {
        var limit=mode switch {
            "chars:50000"=>50000,"chars:100000"=>100000,"chars:200000"=>200000,
            "day" or "week" or "month"=>0,_=>throw new ArgumentException(nameof(mode))
        };
        using var archive=ZipFile.Open(path,ZipArchiveMode.Create);
        var part=new List<string>();
        string key=null;
        int size=0,index=0;
        void Flush(){
            if(part.Count==0)return;
            var entry=archive.CreateEntry($"Signal-{++index:D4}{key}.txt",CompressionLevel.Fastest);
            using var writer=new StreamWriter(entry.Open(),Encoding.UTF8);
            writer.Write($"Signal · {scope} · 第 {index} 卷 · {part.Count} 条（不含附件内容）\r\n\r\n");
            writer.Write(string.Join("\r\n\r\n",part));
            part.Clear();size=0;
        }
        foreach(var row in rows){
            var line=SdLine(row);
            string next="";
            if(limit==0){
                var ts=J.N0(row,"timestamp");
                next="-时间未知";
                if(ts>0&&ts<253402300799000){
                    var day=DateTimeOffset.FromUnixTimeMilliseconds((long)ts).LocalDateTime.Date;
                    next=mode switch{
                        "week"=>day.AddDays(-(((int)day.DayOfWeek+6)%7)).ToString("-yyyy-MM-dd")+"起的一周",
                        "month"=>day.ToString("-yyyy-MM"),_=>day.ToString("-yyyy-MM-dd")
                    };
                }
            }
            if(part.Count>0&&(next!=key||limit>0&&size+line.Length>limit))Flush();
            key=next;part.Add(line);size+=line.Length;
        }
        Flush();
    }
    // Only a user-initiated copy/export may start the bridge. Hover, the
    // desktop startup and the send guard never wait for a web worker.
    static async Task EnsureTranscriptBridge(Tab t, Func<Task> check)
    {
        async Task<bool> Ready(){
            using var cancel=new CancellationTokenSource(1700);
            try{
                using var response=await httpLocal.GetAsync($"http://127.0.0.1:{t.signalWebPort}/api/status?light=1",cancel.Token);
                if(!response.IsSuccessStatusCode)return false;
                var status=JsonNode.Parse(await response.Content.ReadAsStringAsync(cancel.Token));
                if(J.N0(status,"cdpPort")!=t.signalProfilePort)throw new InvalidDataException("账号端口不匹配，已停止读取。");
                return J.S(status,"status")=="ready";
            }catch(Exception e) when(e is HttpRequestException or TaskCanceledException){return false;}
        }
        if(await Ready())return;
        var state=await SdState();
        var row=J.Items(state["accounts"]).SingleOrDefault(a=>SdIdentity(a)==t.key);
        if(row==null || J.N0(row,"webPort")!=t.signalWebPort || J.N0(row,"cdpPort")!=t.signalProfilePort || !J.IsTrue(row["running"]))
            throw new InvalidDataException("无法确认当前 Signal 账号，请在账号设置中检查运行状态。");
        await check();
        toast("正在为当前账号连接本地记录服务…","ok");
        await signalPanelCall("/api/start","POST",new {name=J.S(row,"name")});
        long until=Now+45000;
        do {
            await sleep(750);
            await check();
            if(await Ready())return;
        }while(Now<until);
        throw new InvalidDataException("本地记录服务未就绪，请检查此账号的网页端连接后重试。");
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
            var split=op is "sdAll" or "sdExport"?J.Str(request["data"],"split")??"":"";
            bool zip=split.Length>0;
            var ext=zip?"zip":"txt";
            if(!peek){
                if(sdWriting){result=JsonValue.Create("已有对话正在处理");return;}
                sdWriting=locked=true;
                await Check();
                if(op!="sdCopy"){
                    file=saveFile(all?"导出全部可读取记录":"导出已加载聊天记录",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),$"Signal-{DateTime.Now:yyyyMMdd-HHmmss}.{ext}"),zip?"分卷聊天记录":"聊天记录",ext);
                    if(file==null)return;
                    if(!file.EndsWith("."+ext,StringComparison.OrdinalIgnoreCase))throw new IOException();
                    if(all)toast("正在读取历史，切换会话会取消导出","ok");
                }
            }
            if(!peek)await EnsureTranscriptBridge(t,Check);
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
                        // 预览框能停在上面滚动了，消息不再截到 240 字；只防极端长文（4000 字）
                        arr.Add(new JsonObject{["line"]=line.Length>4000?line[..(char.IsHighSurrogate(line[3999])?3999:4000)]+"…":line,["expires"]=J.N0(m,"expiresAt")});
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
            var lines=SdVisible(data).ToArray();
            if(lines.Length==0){result=JsonValue.Create("没有可读取的聊天记录");return;}
            var text=zip?null:string.Join("\r\n\r\n",lines.Select(SdLine));
            if(file==null)Clipboard.SetText(text);
            else{
                var scope=all?"当前设备可读取的记录":"已加载的部分记录";
                var temp=Path.Combine(Path.GetDirectoryName(file),Guid.NewGuid().ToString("N")+".tmp");
                try{
                    if(zip)await Task.Run(()=>SdZip(temp,lines,split,scope));
                    else await File.WriteAllTextAsync(temp,$"Signal · {scope} · {lines.Length} 条（不含附件内容）\r\n\r\n"+text,Encoding.UTF8);
                    await Check();
                    File.Move(temp,file,true);
                }finally{try{File.Delete(temp);}catch{}}
            }
            result=JsonValue.Create((file==null?"已复制":"已导出")+lines.Length+" 条记录");
        }catch(OperationCanceledException){result=JsonValue.Create("会话已切换或读取超时，操作已取消");}
        catch(InvalidDataException e){result=JsonValue.Create(e.Message);}
        catch(UnauthorizedAccessException){result=JsonValue.Create("没有保存权限，请更换导出位置");}
        catch(HttpRequestException){result=JsonValue.Create("记录服务连接中断，请稍后重试");}
        catch(IOException){result=JsonValue.Create("记录读取不完整或文件被占用，未覆盖目标文件");}
        catch(Exception e){log("Signal transcript",e.GetType().Name);result=JsonValue.Create("记录处理未完成，请重试");}
        finally{
            if(locked)sdWriting=false;
            if(SdAlive(key,p)&&p.ctx==ctx)await patchReply(p,ctx,J.N0(request,"id"),true,result);
        }
    }
}
