using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // 调度在指挥舱 UI 线程串行执行。网页只传尺寸、分片编号，URL、凭据和文件数据不经过主进程。
    // 每个隔离上下文一个任务，限制整机并行数，防止低内存设备开很多分身时同时占用带宽。
    sealed class DownloadPlan
    {
        const int MiB = 1024 * 1024;
        const int Chunk = 4 * MiB;
        static readonly Dictionary<PatchPage,DownloadPlan> current = new();
        readonly int context, length;
        readonly HashSet<int> pendingParts = new();
        readonly string token = Guid.NewGuid().ToString("N");
        int start;
        long last;
        DownloadPlan(int ctx,int bytes){context=ctx;length=bytes;last=Now;}

        public static JsonNode Dispatch(PatchPage page,int ctx,JsonNode input)
        {
            if(page.green || page.ctx!=ctx)return null;
            foreach(var pair in current.ToArray())
                if(pair.Key.cdp.Closed || pair.Key.ctx!=pair.Value.context || Now-pair.Value.last>90000)
                    current.Remove(pair.Key);
            string op=J.S(input,"step");
            if(op=="start"){
                double size=J.N0(input,"size");
                bool small=J.IsTrue(J.Get(input,"lowMemory"));
                if(!double.IsFinite(size)||size<8*MiB||size>(small?64:128)*MiB||size!=Math.Truncate(size)||
                    current.Count>=(small?1:2)||current.ContainsKey(page))return null;
                var plan=new DownloadPlan(ctx,(int)size);
                current.Add(page,plan);
                return new JsonObject {["token"]=plan.token, ["workers"]=Math.Min(small?2:4,(plan.length+Chunk-1)/Chunk)};
            }
            if(!current.TryGetValue(page,out var job)||job.token!=J.S(input,"token"))return null;
            if(op=="end"){current.Remove(page);return JsonValue.Create(true);}
            if(op!="next")return null;
            job.last=Now;
            if(J.Get(input,"done")!=null && !job.pendingParts.Remove((int)J.N0(input,"done")))return null;
            if(job.start>=job.length)return new JsonObject {["complete"]=true};
            if(job.pendingParts.Count>=4)return null;
            int offset=job.start;
            job.start=Math.Min(job.length,offset+Chunk);
            job.pendingParts.Add(offset);
            return new JsonObject {["from"]=offset,["to"]=job.start-1};
        }
    }
}
