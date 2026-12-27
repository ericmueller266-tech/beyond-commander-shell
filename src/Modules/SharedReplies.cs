using System.IO.Pipes;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// One encrypted library per Commander data directory. A page submits only the two lists.
// A migration marker prevents an unopened stale tab from restoring a deleted item.
internal sealed class SharedReplies(string file)
{
    readonly object gate = new();
    JsonObject library;
    (DateTime modified, long length) stamp;
    (DateTime, long) Stamp()
    {
        var info = new FileInfo(file);
        return info.Exists ? (info.LastWriteTimeUtc, info.Length) : (default, -1);
    }
    internal static string Text(JsonNode row,string name,int max,bool optional=false)
    {
        string text = "";
        if (row[name] != null && (row[name] is not JsonValue value || !value.TryGetValue<string>(out text)))
            throw new InvalidDataException("回复或术语格式无效");
        text = text.Trim();
        if(text.Length>max||(!optional&&text.Length==0)||Regex.IsMatch(text,@"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]"))
            throw new InvalidDataException("回复或术语格式无效");
        return text;
    }
    static JsonArray List(JsonNode data,string kind)
    {
        if(data?[kind] is not JsonArray list || list.Count>(kind=="terms"?300:200))throw new InvalidDataException("最多 200 条回复和 300 条术语");
        var rows=new JsonArray();
        var ids=new HashSet<string>();
        foreach(var item in list){
            if (item is not JsonObject) throw new InvalidDataException("回复或术语格式无效");
            var id=Text(item,"id",100);
            if(!Regex.IsMatch(id,"^[a-zA-Z0-9_-]+$")||!ids.Add(id))throw new InvalidDataException("回复或术语编号无效");
            if(kind=="phrases")rows.Add(new JsonObject{["id"]=id,["title"]=Text(item,"title",80),["body"]=Text(item,"body",8000),["group"]=Text(item,"group",40,true),["pinned"]=J.IsTrue(item["pinned"])});
            else{
                var lang=Text(item,"language",10);
                if(lang is not ("*" or "en" or "zh-CN" or "yue" or "ja" or "ko" or "es" or "fr" or "de" or "pt" or "ru" or "it" or "nl" or "pl" or "tr" or "ar" or "id" or "vi" or "th" or "ms" or "hi" or "tl" or "da" or "sv" or "fi" or "el" or "ga" or "cs" or "sk" or "hu" or "ro" or "bg" or "hr" or "sl" or "et" or "lv" or "lt" or "mt" or "uk" or "be" or "no" or "se" or "is" or "sr" or "bs" or "cnr" or "mk" or "sq" or "lb" or "rm" or "ca" or "la" or "cy" or "eu" or "gl" or "gd" or "fo" or "hy" or "ka" or "az" or "kk"))throw new InvalidDataException("术语语言无效");
                rows.Add(new JsonObject{["id"]=id,["source"]=Text(item,"source",100),["target"]=Text(item,"target",160),["language"]=lang});
            }
        }
        return rows;
    }
    static bool Same(JsonNode a,JsonNode b,string kind)=>kind=="terms"
        ? string.Equals(J.S(a,"source"),J.S(b,"source"),StringComparison.OrdinalIgnoreCase)&&J.S(a,"language")==J.S(b,"language")&&J.S(a,"target")==J.S(b,"target")
        : J.S(a,"title")==J.S(b,"title")&&J.S(a,"body")==J.S(b,"body")&&J.S(a,"group")==J.S(b,"group");
    static void Merge(JsonArray rows,JsonArray before,JsonArray after,string kind,bool offline = false)
    {
        JsonNode Find(JsonArray arr,JsonNode row)=>arr.FirstOrDefault(x=>J.S(x,"id")==J.S(row,"id"));
        foreach(var old in before){
            var now=Find(rows,old);
            if(now!=null&&Find(after,old)==null&&JsonNode.DeepEquals(now,old))rows.Remove(now);
        }
        foreach(var row in after){
            var old=Find(before,row);
            if(JsonNode.DeepEquals(old,row))continue;
            var now=Find(rows,row);
            if(old!=null){
                if(now==null)continue; // A concurrent delete wins over a stale edit.
                // 离线首次提交可能已落盘却未收到应答。重放时同号的可能是其他来源，编辑版本已另存。
                if(offline && !Same(now,old,kind) && rows.Any(x=>x!=now && Same(x,row,kind)))continue;
                foreach(var (k,v) in row.AsObject())
                    if(!JsonNode.DeepEquals(old[k],v))now[k]=v?.DeepClone();
            }else{
                var same=rows.FirstOrDefault(x=>Same(x,row,kind));
                if(same!=null){if(kind=="phrases"&&J.IsTrue(row["pinned"]))same["pinned"]=true;continue;}
                var add=row.DeepClone();
                if(now!=null)add["id"]=Guid.NewGuid().ToString("N");
                rows.Add(add);
            }
        }
    }
    internal static void ValidateSnapshot(JsonObject data)
    {
        J.Materialize(data);
        if (data["sources"] is not JsonObject || data["revision"] is not JsonValue revision ||
            !revision.TryGetValue<int>(out var n) || n < 0)
            throw new InvalidDataException("共享回复库格式无效");
        List(data,"phrases");
        List(data,"terms");
    }

    JsonObject ReadLibrary()
    {
        if (!File.Exists(file))
            return new JsonObject{["revision"]=0,["phrases"]=new JsonArray(),["terms"]=new JsonArray(),["sources"]=new JsonObject()};
        var data = JsonNode.Parse(SecureFile.ReadText(file)) as JsonObject ?? throw new InvalidDataException("共享回复库格式无效");
        ValidateSnapshot(data);
        return data;
    }

    public JsonObject Exchange(string source,JsonNode request,out bool changed)
    {
        changed=false;
        lock(gate){
            var current = Stamp();
            if (stamp != current) library = null;
            library ??= ReadLibrary();
            stamp = current;
            var state=library;
            var marker=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(source)));
            bool first=state["sources"][marker]==null;
            if(request["next"]!=null||first&&request["legacy"]!=null){
                var next=state.DeepClone().AsObject();
                foreach(var kind in new[]{"phrases","terms"}){
                    var rows=next[kind].AsArray();
                    if(first && request["legacy"]!=null)
                    {
                        // 首次离线编辑中的编号只属于本地快照。先在该快照应用编辑，之后再与共享库去重、处理同号。
                        var local = List(request["legacy"],kind);
                        if(request["next"]!=null)Merge(local,List(request["before"],kind),List(request["next"],kind),kind);
                        Merge(rows,new JsonArray(),local,kind);
                    }
                    else if(request["next"]!=null)
                        Merge(rows,List(request["before"],kind),List(request["next"],kind),kind,offline:request["legacy"]!=null);
                    if(rows.Count>(kind=="phrases"?200:300))throw new InvalidDataException("合并后超出回复或术语上限，原数据已保留");
                }
                next["sources"][marker]=true;
                if(!JsonNode.DeepEquals(state,next)){
                    next["revision"]=state["revision"].GetValue<int>()+1;
                    var json=next.ToJsonString(new System.Text.Json.JsonSerializerOptions{Encoder=System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping});
                    if(Encoding.UTF8.GetByteCount(json)>1048576)throw new InvalidDataException("合并超过 1 MB，原数据已保留");
                    DurableFile.Write(file,SecureFile.Protect(json),keepBak:true);
                    library=state=next;
                    stamp = Stamp();
                    changed=true;
                }
            }
            if(request["revision"]?.ToString()==state["revision"].ToString())return new JsonObject{["unchanged"]=true};
            var result=state.DeepClone().AsObject();result.Remove("sources");return result;
        }
    }
}

internal static partial class Core
{
    static readonly Lazy<SharedReplies> replies=new(()=>new SharedReplies(Path.Combine(Paths.ROOT,"shared-replies.dat")));
    static JsonObject ExchangeReplies(string source,JsonNode request)
    {
        var result=replies.Value.Exchange(source,request,out var changed);
        if(changed)Js.Post(()=>{
            foreach(var p in patchPages.Concat(sdLinks.Values).Where(x=>x.chat&&x.ctx>0).ToList())
                Js.Fire(Js.Catch(p.cdp.Send("Runtime.evaluate",new{contextId=p.ctx,expression="globalThis.__btRefreshReplies?.()"},3000,p.sid)));
        });
        return result;
    }

    // Signal Web is served by a separate local process. Do not open a TCP listener.
    internal static async Task<JsonObject> ReadRepliesRequest(Stream pipe, CancellationToken token)
    {
        var length = new byte[4];
        await pipe.ReadExactlyAsync(length, token);
        int count = System.Buffers.Binary.BinaryPrimitives.ReadInt32LittleEndian(length);
        // 首次离线同步可同时携带旧库、编辑前和编辑后三份快照。落盘仍只允许合并后的库占用 1 MiB。
        if (count <= 0 || count > SignalBridge.BridgeLibraries.RepliesFrameLimit) throw new InvalidDataException();
        var bytes = new byte[count];
        await pipe.ReadExactlyAsync(bytes, token);
        if (JsonNode.Parse(bytes) is not JsonObject body || body["request"] is not JsonObject)
            throw new InvalidDataException("共享回复请求格式无效");
        return body;
    }

    static async Task RunRepliesPipe()
    {
        var slots = new SemaphoreSlim(8, 8);
        while (!quitting)
        {
            await slots.WaitAsync().ConfigureAwait(false);
            try
            {
                var pipe = new NamedPipeServerStream("BeyondCommander.Replies.v1", PipeDirection.InOut,
                    8, PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                try { await pipe.WaitForConnectionAsync().ConfigureAwait(false); }
                catch { pipe.Dispose(); throw; }
                _ = Serve(pipe);
            }
            catch (Exception e)
            {
                slots.Release();
                Log.Write("shared replies pipe", e.Message);
                await Task.Delay(500).ConfigureAwait(false);
            }
        }

        async Task Serve(NamedPipeServerStream pipe)
        {
            try
            {
                using var timeout=new CancellationTokenSource(5000);
                var token=timeout.Token;
                JsonObject result;
                try{
                    var body = await ReadRepliesRequest(pipe, token);
                    result=ExchangeReplies("signal-web:"+SharedReplies.Text(body,"account",256,true),body["request"]);
                }catch(Exception e){result=new JsonObject{["error"]=e is InvalidDataException?e.Message:"共享回复库暂不可用"};}
                await pipe.WriteAsync(Encoding.UTF8.GetBytes(result.ToJsonString()+"\n"),token);
            }
            catch (Exception e) { Log.Write("shared replies client", e.Message); }
            finally { try { pipe.Dispose(); } finally { slots.Release(); } }
        }
    }
}
