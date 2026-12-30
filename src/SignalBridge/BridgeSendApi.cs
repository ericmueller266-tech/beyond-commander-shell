using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal interface IBridgeSend
{
    int? OnlineContext { get; }
    Task<JsonNode> WarmLinkPreview(JsonNode text);
    Task<JsonNode> SendText(JsonNode id,JsonNode text,JsonNode ranges,JsonNode opts);
    Task<JsonNode> SendMedia(JsonNode id,JsonNode text,JsonNode files,JsonNode ranges,JsonNode opts, CancellationToken ct);
    Task<JsonNode> EditMessage(JsonNode id,JsonNode target,JsonNode text,JsonNode ranges,JsonNode opts = null);
    Task<JsonNode> DeleteMessage(JsonNode id,JsonNode target,bool everyone);
    Task<JsonNode> SendReaction(JsonNode id,JsonNode target,JsonNode emoji,bool remove);
}

internal sealed class BridgeSendApi(IBridgeSend bridge, Action<JsonNode> record, TimeProvider clock = null)
{
    sealed record Confirmation(string Token, string Id, string Text, int Context, long Until);
    Confirmation pending;
    long Now => (clock ?? TimeProvider.System).GetUtcNow().ToUnixTimeMilliseconds();
    public void Invalidate() => Interlocked.Exchange(ref pending,null);

    static BridgeReply Bad(string error,int status=400) => new(status,new JsonObject { ["ok"]=false, ["error"]=error });
    static BridgeReply Denied(string error,int status=409) => new(status,new JsonObject { ["error"]=error });
    static string Text(JsonNode n,string fallback="") => Truthy(n) ? JsString(n) : fallback;
    static BridgeReply Result(JsonNode n) => new(Truthy(n?["ok"]) ? 200 : 400,n);
    static bool Yes(JsonNode v) => v is JsonValue j && j.TryGetValue<bool>(out var b) && b;

    // Script=Han ranges from the bundled Node runtime plus public/han-guard.js punctuation.
    internal static string ChineseProblem(string text)
    {
        if (!WellFormedText(text)) return "文字或表情不完整，请重新输入。";
        var hits = new List<Rune>(6);
        foreach (var ch in text.Normalize().EnumerateRunes())
        {
            if (ch.Value is >= 0x2e80 and <= 0x2fdf or >= 0x3001 and <= 0x3003 or >= 0x3005 and <= 0x3011
                or >= 0x3014 and <= 0x301f or >= 0x3021 and <= 0x3029 or 0x3030 or 0x303d or >= 0x3038 and <= 0x303b
                or >= 0x3100 and <= 0x312f or >= 0x31a0 and <= 0x31bf or >= 0x31c0 and <= 0x31ef
                or >= 0x3400 and <= 0x4dbf or >= 0x4e00 and <= 0x9fff or >= 0xf900 and <= 0xfa6d
                or >= 0xfa70 and <= 0xfad9 or >= 0xfe10 and <= 0xfe1f or >= 0xfe30 and <= 0xfe6f
                or >= 0xff01 and <= 0xff60 or >= 0x16fe2 and <= 0x16fe3 or >= 0x16ff0 and <= 0x16ff6
                or >= 0x20000 and <= 0x2a6df or >= 0x2a700 and <= 0x2b81d or >= 0x2b820 and <= 0x2cead
                or >= 0x2ceb0 and <= 0x2ebe0 or >= 0x2ebf0 and <= 0x2ee5d or >= 0x2f800 and <= 0x2fa1d
                or >= 0x30000 and <= 0x3134a or >= 0x31350 and <= 0x33479)
            {
                if (!hits.Contains(ch)) hits.Add(ch);
                if (hits.Count==6) break;
            }
        }
        return hits.Count==0 ? null : $"内容含中文或中文标点（{string.Concat(hits)}），已拦截，未发送。请修改后重新核对。";
    }
    static double Numeric(JsonObject o,string key)
    {
        if (!o.TryGetPropertyValue(key,out var value)) return double.NaN;
        if (value==null || !Truthy(value)) return 0;
        if (Yes(value)) return 1;
        if (IsNumber(value,out var n)) return n;
        var s = JsTrim(JsString(value));
        return s=="" ? 0 : double.TryParse(s,NumberStyles.Float,CultureInfo.InvariantCulture,out n) ? n : double.NaN;
    }
    internal static JsonArray Ranges(JsonNode raw,int size)
    {
        var result = new JsonArray();
        if (raw is not JsonArray ranges) return result;
        foreach (var item in ranges.OfType<JsonObject>())
        {
            double start=Numeric(item,"start"), length=Numeric(item,"length"), style=Numeric(item,"style");
            if (!double.IsInteger(start) || !double.IsInteger(length) || !double.IsInteger(style) ||
                start<0 || length<1 || start+length>size || style<1 || style>5) continue;
            result.Add(new JsonObject { ["start"]=start, ["length"]=length, ["style"]=style });
            if (result.Count==250) break;
        }
        return result;
    }

    BridgeReply Review(JsonObject draft)
    {
        if (!IsString(draft["id"],out var id) || id.Length==0 || !IsString(draft["text"],out var text) ||
            !IsString(draft["language"],out var language) ||
            !(language=="zh-CN" || language=="ja" && System.Text.RegularExpressions.Regex.IsMatch(text,@"[ぁ-ヿ]")) ||
            ChineseProblem(text)==null) return Denied("无可确认的中文正文",400);
        if (bridge.OnlineContext is not int context) return Denied("发送保护尚未就绪");
        var confirmation=new Confirmation(Guid.NewGuid().ToString(),id,text,context,Now+2000);
        Interlocked.Exchange(ref pending,confirmation);
        return new(200,new JsonObject { ["token"]=confirmation.Token });
    }

    bool Take(JsonNode token,string id,string text,int? context)
    {
        var review=Volatile.Read(ref pending);
        if (review==null || !IsString(token,out string supplied) || supplied!=review.Token) return false;
        return ReferenceEquals(Interlocked.CompareExchange(ref pending,null,review),review) &&
            Now<review.Until && context==review.Context && id==review.Id && text==review.Text;
    }

    static string ValidateVoice(JsonObject a,string bytes,JsonObject file)
    {
        if (Text(a["contentType"])!="audio/mpeg" || bytes.Length>8*1024*1024 ||
            !IsFiniteNumber(a["duration"]) || !IsNumber(a["duration"],out double duration) || duration<0.3 || duration>300.1)
            return "语音附件格式或时长不正确";
        Span<byte> head = stackalloc byte[6];
        if (!Convert.TryFromBase64String(bytes[..Math.Min(8,bytes.Length)],head,out int n)) return "语音数据无效";
        if (!head[..n].StartsWith("ID3"u8) && !(n>=2 && head[0]==255 && (head[1]&224)==224)) return "语音必须为 MP3 格式";
        file["voice"]=true;
        file["duration"]=duration;
        return null;
    }

    internal const int SendLimit = 48 << 20;

    internal static int DecodedLength(string data)
    {
        int padding = data.EndsWith("==", StringComparison.Ordinal) ? 2 :
            data.EndsWith('=') ? 1 : 0;
        return data.Length / 4 * 3 + data.Length % 4 * 3 / 4 - padding;
    }

    static BridgeReply Files(JsonArray raw,string text,JsonArray files)
    {
        if (raw.Count>10) return Bad("too-many-files");
        foreach (var item in raw)
        {
            if (item is not JsonObject a || !IsString(a["base64"],out var bytes) || bytes.Length==0) return Bad("bad-attachment");
            if (DecodedLength(bytes)>25*1024*1024) return Bad("file-too-large",413);
            var file = new JsonObject();
            if (Yes(a["voice"]))
            {
                if (ValidateVoice(a,bytes,file) is string error) return Bad(error);
                if (raw.Count!=1 || JsTrim(text)!="") return Bad("语音需单独发送");
            }
            string name=Text(a["fileName"],Text(a["name"],"attachment"));
            file["fileName"]=name[..Math.Min(255,name.Length)];
            file["contentType"]=Text(a["contentType"],"application/octet-stream");
            file["base64"]=bytes;
            foreach (string k in new[]{"width","height"})
            {
                double v=Numeric(a,k);
                if (double.IsFinite(v) && v!=0) file[k]=v;
            }
            files.Add(file);
        }
        return null;
    }

    public async Task<BridgeReply> Post(Uri uri,bool lan,Stream stream,CancellationToken ct)
    {
        string id=null, target=null, action;
        switch(uri.AbsolutePath.Split('/'))
        {
            case ["","api","review-single-chinese"]: action="review"; break;
            case ["","api","link-preview","warm"]: action="warm"; break;
            case ["","api","conversations",{Length:>0} cid,"send"]: id=Uri.UnescapeDataString(cid); action="send"; break;
            case ["","api","conversations",{Length:>0} conv,"messages",{Length:>0} msg,"edit" or "delete" or "react"]:
                id=Uri.UnescapeDataString(conv); target=Uri.UnescapeDataString(msg);
                action=uri.Segments[^1]; break;
            default: return null;
        }
        if (action=="review" && (lan || bridge.OnlineContext==null)) return Denied("发送保护尚未就绪");
        int max=action switch { "send"=>SendLimit,"edit"=>1<<20,"warm"=>16<<10,_=>65536 };
        JsonObject body;
        try { body=await BridgeWriteApi.ReadBody(stream,max,ct) as JsonObject; }
        catch (BridgeHttpException e)
        {
            if (action=="review" && e.StatusCode==413) return new(413,new JsonObject { ["error"]="body-too-large", ["message"]=e.Message });
            return Bad("invalid-body");
        }
        if (body==null) return Bad("invalid-body");
        ct.ThrowIfCancellationRequested();
        if (IsString(body["text"],out var draft) && !WellFormedText(draft)) return Bad("invalid-text");
        if (action=="review") return Review(body);
        if (action=="react")
        {
            if (!IsString(body["emoji"],out var emoji) || !BridgeReactions.Valid(emoji)) return Bad("invalid-emoji");
            return Result(await bridge.SendReaction(id,target,emoji,Truthy(body["remove"])));
        }
        if (action=="delete") return Result(await bridge.DeleteMessage(id,target,Truthy(body["forEveryone"])));
        var text=Text(body["text"]);
        bool empty=JsTrim(text)=="";
        if (action=="warm") return empty ? Bad("empty") : new(200,await bridge.WarmLinkPreview(text));
        bool edit=action=="edit";
        if (!edit && body["expectedConversationId"]!=null && (!IsString(body["expectedConversationId"],out var expected) || expected!=id))
            return Bad("recipient-mismatch");
        var ranges=Ranges(body["bodyRanges"],text.Length);
        var raw=body["attachments"] as JsonArray ?? new();
        int? context=bridge.OnlineContext;
        // Only the local plain-text route can attempt redemption. On that route
        // a changed chat or body still invalidates the single-use confirmation.
        bool manual=!edit && !lan && context!=null && Text(body["expectedConversationId"])==id &&
            raw.Count==0 && !Truthy(body["quoteMessageId"]) && ranges.Count==0 &&
            Take(body["manualToken"],id,text,context);
        if (!edit && Truthy(body["manualToken"]) && !manual) return Denied("本次确认已失效，请重新核对");
        if (!manual && ChineseProblem(text) is string problem)
            return new(400,new JsonObject { ["ok"]=false, ["code"]="blocked-chinese", ["error"]=problem });
        if (empty && (edit || raw.Count==0)) return Bad("empty");
        if (edit) return Result(await bridge.EditMessage(id,target,text,ranges));
        var opts=new JsonObject();
        if (body["quoteMessageId"]!=null)
        {
            if (!IsString(body["quoteMessageId"],out var quote) ||
                !Regex.IsMatch(quote,@"\A[a-zA-Z0-9_-]{0,128}\z")) return Bad("bad-quote-id");
            if (quote.Length>0) opts["quoteMessageId"]=quote;
        }
        JsonNode result;
        if (raw.Count>0)
        {
            var files=new JsonArray();
            if (Files(raw,text,files) is BridgeReply error) return error;
            bool once=Yes(body["viewOnce"]);
            if (once && (files.Count!=1 || !Regex.IsMatch((string)files[0]["contentType"],"^(image|video)/",RegexOptions.IgnoreCase) ||
                Yes(files[0]["voice"]) || !empty || opts.ContainsKey("quoteMessageId"))) return Bad("view-once-needs-one-image-or-video");
            opts["viewOnce"]=once;
            ct.ThrowIfCancellationRequested();
            result=await bridge.SendMedia(id,text,files,ranges,opts,ct);
        }
        else
        {
            opts["linkPreview"]=!manual;
            opts["fallbackImage"]=manual ? null : await BridgeThumbnail.Find(text,bridge,ct);
            if (manual)
            {
                if (bridge.OnlineContext!=context) return Denied("发送保护状态已变化");
                opts["reviewedBody"]=text;
            }
            ct.ThrowIfCancellationRequested();
            result=await bridge.SendText(id,text,ranges,opts);
        }
        record(result);
        return Result(result);
    }
}
