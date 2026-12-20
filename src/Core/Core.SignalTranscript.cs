using System.IO.Compression;
using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text;

namespace BeyondShell;
internal static partial class Core
{
    static bool sdWriting;
    static bool SdReadable(JsonNode m,long now)=>
        !J.IsTrue(m["isViewOnce"])&&!J.IsTrue(m["isErased"])&&!J.IsTrue(m["deletedForEveryone"])&&
        (J.N0(m,"expiresAt")==0||J.N0(m,"expiresAt")>now);
    static IEnumerable<JsonNode> SdVisible(JsonNode data)=>SdVisible(J.Items(data["messages"]));
    static IEnumerable<JsonNode> SdVisible(IEnumerable<JsonNode> messages)
    {
        var now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return messages.Where(m=>m!=null&&!string.IsNullOrEmpty(J.Str(m,"id"))&&SdReadable(m,now))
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
    static void SdWriteText(TextWriter writer,JsonNode[] rows,string scope,CancellationToken stop)
    {
        writer.Write($"Signal · {scope} · {rows.Length} 条（不含附件内容）\r\n\r\n");
        for(int i=0;i<rows.Length;i++){
            stop.ThrowIfCancellationRequested();
            if(i>0)writer.Write("\r\n\r\n");
            writer.Write(SdLine(rows[i]));
        }
    }
    static void SdZip(string path,JsonNode[] rows,string mode,string scope,CancellationToken stop = default)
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
            stop.ThrowIfCancellationRequested();
            if(part.Count==0)return;
            var entry=archive.CreateEntry($"Signal-{++index:D4}{key}.txt",CompressionLevel.Fastest);
            using var writer=new StreamWriter(entry.Open(),Encoding.UTF8);
            writer.Write(Header(index,part.Count));
            writer.Write(string.Join("\r\n\r\n",part));
            part.Clear();size=0;
        }
        string Header(int volume,int count)=>$"Signal · {scope} · 第 {volume} 卷 · {count} 条（不含附件内容）\r\n\r\n";
        foreach(var row in rows){
            stop.ThrowIfCancellationRequested();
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
            if(part.Count>0&&(next!=key||limit>0&&size+4L+line.Length+Header(index+1,part.Count+1).Length>limit))Flush();
            size+=line.Length+(part.Count>0?4:0);
            key=next;part.Add(line);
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

    // The desktop can unload either end of the timeline. Only explicit removals
    // invalidate a cached row, even if a later retry returns a stale copy.
    static async Task<IEnumerable<JsonNode>> SdOlderPages(JsonNode data,Func<int,Task<JsonNode>> read,Func<int,Task> delay,
        Func<Task> reveal=null,Func<Task<JsonNode>> newest=null,Action<int> progress=null)
    {
        var rows=new Dictionary<string,JsonNode>(StringComparer.Ordinal);
        var removed=new HashSet<string>(StringComparer.Ordinal);
        void Remove(string id){
            if(string.IsNullOrEmpty(id))return;
            removed.Add(id);
            rows.Remove(id);
        }
        void Merge(JsonNode page){
            var now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            foreach(var id in J.Items(page["removedIds"]))Remove((string)id);
            foreach(var m in J.Items(page["messages"])){
                if(m==null)continue;
                var id=J.Str(m,"id");
                if(string.IsNullOrEmpty(id)||removed.Contains(id))continue;
                if(!SdReadable(m,now))Remove(id);
                else rows[id]=m.DeepClone(); // Avoid retaining whole snapshots through JsonNode.Parent.
            }
        }
        Merge(data);
        int limit=Math.Max(150,rows.Count+removed.Count+100),reads=0;
        var seen=new HashSet<string>();
        while(J.IsTrue(data["older"])){
            var cursor=J.Str(data,"oldest");
            if(string.IsNullOrWhiteSpace(cursor)||!seen.Add(cursor))
                throw new InvalidDataException("历史记录分页异常，未保存。请在 Signal 中向上翻页后重试。");
            for(int attempt=0;attempt<6;attempt++){
                // Signal can discard offscreen rows when the timeline stays at its newest end.
                if(attempt>0 && reveal!=null)await reveal();
                await delay(Math.Min(3200,200<<attempt));
                // Beyond the web limit, omit it to keep loading older messages.
                data=await read(limit<=20000?limit:0);
                Merge(data);
                limit+=100;
                if(++reads%10==0)progress?.Invoke(rows.Count);
                if(!J.IsTrue(data["older"])||J.Str(data,"oldest")!=cursor)break;
                if(attempt==5)throw new InvalidDataException("Signal 多次加载后仍未到达最早记录，未保存。请检查桌面端同步状态后重试。");
            }
        }
        if(reads>0&&newest!=null)Merge(await newest());
        return rows.Values;
    }

    static async Task<JsonNode> SdParseResponse(HttpContent content,CancellationToken ct,int maxBytes=64*1024*1024)
    {
        if(content.Headers.ContentLength>maxBytes)throw new InvalidDataException("聊天记录过大，请减少读取条数。");
        using var stream=await content.ReadAsStreamAsync(ct);
        using var buffer=new MemoryStream();
        var chunk=new byte[65536];
        int read;
        while((read=await stream.ReadAsync(chunk,ct))>0){
            if(buffer.Length+read>maxBytes)throw new InvalidDataException("聊天记录过大，请减少读取条数。");
            buffer.Write(chunk,0,read);
        }
        return JsonNode.Parse(buffer.GetBuffer().AsSpan(0,(int)buffer.Length));
    }

    static async Task SdTranscript(string key,PatchPage p,int ctx,JsonNode request,string op)
    {
        bool peek=op=="sdPeek",all=op=="sdAll",locked=false,saving=false;
        JsonNode result=null;
        try{
            var id=J.Str(request["data"],"id");
            var t=activeTab();
            var webPort=t?.signalWebPort;
            var profilePort=t?.signalProfilePort;
            bool Live()=>t!=null&&t==activeTab()&&t.key==key&&t.OwnsWindow&&SdAlive(key,p)&&p.ctx==ctx&&
                t.signalWebPort==webPort&&t.signalProfilePort==profilePort&&(!peek||!away())&&!sdChanging.Contains(key);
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
                    if(!file.EndsWith("."+ext,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("请选择 ."+ext+" 格式的文件名。");
                    if(all)toast("正在读取历史，切换会话会取消导出","ok");
                }
            }
            if(!peek)await EnsureTranscriptBridge(t,Check);
            using var stop=new CancellationTokenSource(peek?5000:840000);
            var profile=t.signalProfilePort.ToString();
            async Task<JsonNode> Read(string mode,int limit=0,int attempt=0){
                await Check();
                using var req=new HttpRequestMessage(HttpMethod.Get,$"http://127.0.0.1:{t.signalWebPort}/api/conversations/{id}/peek?desktop={mode}"+(limit>0?$"&limit={limit}":""));
                req.Headers.Add("X-Commander-Profile",profile);
                using var res=await httpLocal.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,stop.Token);
                int status=(int)res.StatusCode;
                if(!peek&&attempt<2&&status is 502 or 503 or 504){
                    res.Dispose();
                    await Task.Delay(600<<attempt,stop.Token);
                    return await Read(mode,limit,attempt+1);
                }
                if(status==409)throw new InvalidDataException("Signal 无法确认会话或读取消息，请重新打开该会话再试。");
                if(status==422)throw new InvalidDataException("Signal 消息格式无法解析，未保存。请检查客户端版本。");
                if(status==503)throw new InvalidDataException("Signal 未能加载历史记录。可先选择「导出已加载聊天记录」。");
                if(status==403)throw new InvalidDataException("本地记录服务未通过账号验证，已停止读取。");
                if(!res.IsSuccessStatusCode)throw new InvalidDataException($"本地记录服务读取失败（HTTP {status}），未保存。");
                if(!res.Headers.TryGetValues("X-Commander-Profile",out var profiles)||!profiles.SequenceEqual(new[]{profile}))
                    throw new InvalidDataException("记录服务账号不匹配，已停止读取。");
                var json=await SdParseResponse(res.Content,stop.Token);
                if(json==null||J.Str(json,"id")!=id||json["messages"] is not JsonArray||all&&json["older"]?.GetValueKind() is not (System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False))
                    throw new InvalidDataException("会话编号或记录格式不匹配，已停止读取。");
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
            IEnumerable<JsonNode> records=J.Items(data["messages"]);
            if(all){
                async Task RevealOlder(){
                    await Check();
                    await patchEval(p,"""
                        (()=>{
                            const first=[...document.querySelectorAll('.module-message__container,.module-message__text,[data-testid="message"]')]
                               .find(n=>n.getClientRects().length && !n.closest('.module-message__alt-accessibility-tree'));
                            for(let n=first?.parentElement;n&&n!==document.body;n=n.parentElement){
                                if(n.scrollHeight<=n.clientHeight||!['auto','scroll'].includes(getComputedStyle(n).overflowY))continue;
                                n.scrollTop=Math.min(32,n.scrollHeight-n.clientHeight);
                                n.scrollTop=0;
                                n.dispatchEvent(new Event('scroll'));
                                return true;
                            }
                            return false;
                        })()
                        """,2500);
                    await Check();
                }
                records=await SdOlderPages(data,limit=>Read("older",limit),ms=>Task.Delay(ms,stop.Token),
                    RevealOlder,()=>Read("newest"),count=>toast($"正在加载历史，已读取 {count} 条…","ok"));
            }
            await Check();
            var lines=SdVisible(records).ToArray();
            if(lines.Length==0){result=JsonValue.Create("没有可读取的聊天记录");return;}
            var text=file!=null?null:string.Join("\r\n\r\n",lines.Select(SdLine));
            if(file==null){if(!clipboardSet(text))throw new IOException("复制失败，请重试");}
            else{
                saving=true;
                var scope=all?"当前设备可读取的记录":"已加载的部分记录";
                var temp=Path.Combine(Path.GetDirectoryName(file),Guid.NewGuid().ToString("N")+".tmp");
                try{
                    if(zip)await Task.Run(()=>SdZip(temp,lines,split,scope,stop.Token),stop.Token);
                    else await Task.Run(()=>{
                        using var writer=new StreamWriter(temp,false,Encoding.UTF8,32768);
                        SdWriteText(writer,lines,scope,stop.Token);
                    },stop.Token);
                    for(int attempt=0;;attempt++){
                        await Check();
                        try{File.Move(temp,file,true);break;}
                        catch(IOException e) when((e.HResult&65535) is 32 or 33 && attempt<3){
                            await Task.Delay(300<<attempt,stop.Token);
                        }
                    }
                }finally{try{File.Delete(temp);}catch{}}
            }
            result=JsonValue.Create((file==null?"已复制":"已导出")+lines.Length+" 条记录");
        }catch(OperationCanceledException){result=JsonValue.Create("会话已切换或读取超时，操作已取消");}
        catch(InvalidDataException e){result=JsonValue.Create(e.Message);}
        catch(UnauthorizedAccessException){result=JsonValue.Create("没有保存权限，请更换导出位置");}
        catch(HttpRequestException){result=JsonValue.Create("记录服务连接中断，请稍后重试");}
        catch(IOException e) when(saving&&(e.HResult&65535) is 32 or 33){result=JsonValue.Create("文件被占用，请关闭正在使用它的程序或换个文件名。");}
        catch(IOException e){result=JsonValue.Create((saving?"写入文件失败，请检查磁盘空间和保存位置":"读取记录失败，请检查本地记录服务")+$"（错误 {e.HResult&65535}）");}
        catch(Exception e){log("Signal transcript",e.GetType().Name);result=JsonValue.Create("记录处理未完成，请重试");}
        finally{
            if(locked)sdWriting=false;
            if(SdAlive(key,p)&&p.ctx==ctx)await patchReply(p,ctx,J.N0(request,"id"),true,result);
        }
    }
}
