using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal interface IBridgeMedia
{
    Task<JsonNode> MediaAccess(JsonNode id, JsonNode kind, JsonNode index, bool thumbnail);
    Task<JsonNode> GetAvatar(JsonNode id);
    Task<JsonNode> GetAttachment(JsonNode id, JsonNode index, JsonNode opts);
    Task<JsonNode> GetPreviewImage(JsonNode id, JsonNode index);
    Task<JsonNode> GetQuoteThumbnail(JsonNode id);
    Task<JsonNode> GetSticker(JsonNode id);
}

internal sealed class BridgeMedia(IBridgeMedia bridge, TimeProvider clock = null)
{
    internal readonly record struct Key(string Kind, string Id, int Index, bool Thumb)
    {
        public string Tag => Kind switch
        {
            "avatar" => "avatar:" + Id,
            "preview" => $"prev:{Id}:{Index}",
            "attachment" => Id + ":" + Index + (Thumb ? ":t" : ""),
            _ => Kind + ":" + Id
        };
    }

    sealed record Entry(string Fingerprint, byte[] Data, string Type, long Until, string Error = null);
    sealed class Cache(int budget, int capacity)
    {
        readonly Dictionary<Key,LinkedListNode<(Key key, Entry entry)>> items = new();
        readonly LinkedList<(Key key, Entry entry)> order = new();
        int bytes;
        public void Remove(Key key)
        {
            if (!items.Remove(key, out var node)) return;
            bytes -= node.Value.entry.Data.Length;
            order.Remove(node);
        }
        public Entry Find(Key key, string fingerprint, long now)
        {
            if (!items.TryGetValue(key,out var node)) return null;
            var entry = node.Value.entry;
            if (entry.Until <= now || entry.Fingerprint != fingerprint) { Remove(key); return null; }
            order.Remove(node);
            order.AddLast(node);
            return entry;
        }
        public void Add(Key key, Entry entry, long now)
        {
            Remove(key);
            if (entry.Data.Length > budget || entry.Until <= now) return;
            bytes += entry.Data.Length;
            items[key] = order.AddLast((key,entry));
            while (bytes > budget || items.Count > capacity) Remove(order.First.Value.key);
        }
    }

    readonly Cache avatars = new(8 << 20,256);
    readonly Cache messages = new(32 << 20,4096);
    readonly object gate = new();
    readonly Dictionary<(Key,string),Lazy<Task<Entry>>> pending = new();
    long Now => (clock ?? TimeProvider.System).GetUtcNow().ToUnixTimeMilliseconds();

    async Task<Entry> Fetch(Key k, string fingerprint)
    {
        JsonNode result = await (k.Kind switch
        {
            "attachment" => bridge.GetAttachment(k.Id,k.Index,new JsonObject { ["thumbnail"]=k.Thumb }),
            "preview" => bridge.GetPreviewImage(k.Id,k.Index),
            "quote" => bridge.GetQuoteThumbnail(k.Id),
            "sticker" => bridge.GetSticker(k.Id),
            "avatar" => bridge.GetAvatar(k.Id),
            _ => throw new InvalidOperationException()
        });
        if (!Truthy(result?["ok"])) return new(null,null,null,0,(string)result?["error"] ?? "attachment-error");
        var bytes = Convert.FromBase64String((string)result["base64"]);
        return new(fingerprint,bytes,(string)result["contentType"],Now + (k.Kind=="avatar" ? 120000 : 15000));
    }

    async Task<Entry> Load(Key k)
    {
        bool avatar = k.Kind == "avatar";
        var cache = avatar ? avatars : messages;
        string fingerprint = "";
        Lazy<Task<Entry>> flight = null;
        Task<JsonNode> Validate() => bridge.MediaAccess(k.Id,k.Kind,k.Index,k.Thumb);
        Entry Reject(string error)
        {
            lock (gate) cache.Remove(k);
            return new(null,null,null,0,error);
        }
        try
        {
            var before = avatar ? null : await Validate();
            if (!avatar && (!Truthy(before?["ok"]) || !IsString(before["fingerprint"],out fingerprint)))
                return Reject((string)before?["error"] ?? "message-unavailable");
            bool ephemeral = Truthy(before?["ephemeral"]);
            Entry entry;
            lock (gate)
            {
                if (ephemeral) cache.Remove(k);
                entry = cache.Find(k,fingerprint,Now);
                if (entry == null && !ephemeral && !pending.TryGetValue((k,fingerprint), out flight))
                    pending[(k,fingerprint)] = flight = new(() => Fetch(k,fingerprint));
            }
            entry ??= await (flight?.Value ?? Fetch(k,fingerprint));
            if (!avatar)
            {
                var after = await Validate();
                if (!Truthy(after?["ok"]) || (string)after["fingerprint"] != fingerprint)
                    return Reject((string)after?["error"] ?? "media-changed");
                ephemeral |= Truthy(after["ephemeral"]);
            }
            lock (gate)
            {
                if (ephemeral) cache.Remove(k);
                else if (entry.Error == null) cache.Add(k,entry,Now);
            }
            return entry;
        }
        catch { lock (gate) cache.Remove(k); throw; }
        finally
        {
            if (flight != null)
                lock (gate)
                    if (pending.TryGetValue((k,fingerprint),out var current) && current == flight)
                        pending.Remove((k,fingerprint));
        }
    }

    public async Task<HttpResponseMessage> Get(Uri uri, string range, string ifNoneMatch)
    {
        var parts = uri.AbsolutePath.Split('/');
        int index = 0;
        string kind = parts switch
        {
            ["", "api", "avatars", _] => "avatar",
            ["", "api", "stickers", _] => "sticker",
            ["", "api", "quote-thumbnails", _] => "quote",
            ["", "api", "attachments" or "previews", _, var n] when int.TryParse(n,System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture,out index) => parts[2]=="attachments" ? "attachment" : "preview",
            _ => null
        };
        if (kind == null || parts[3].Length == 0) return null;
        var key = new Key(kind,Uri.UnescapeDataString(parts[3]),index,kind=="attachment" && BridgeReadApi.Query(uri,"thumb")=="1");
        var data = await Load(key);
        if (data.Error != null)
        {
            int code = kind=="avatar" ? 404 : data.Error switch { "too-large" => 413, "pending" or "no-path" => 409, _ => 404 };
            return new BridgeReply(code,new JsonObject { ["error"]=data.Error }).ToHttp();
        }
        return Serve(data.Data,data.Type,key.Tag,range,ifNoneMatch);
    }

    internal static HttpResponseMessage Serve(byte[] data, string type, string tag, string range, string ifNoneMatch)
    {
        string etag = "\"" + Regex.Replace(tag,@"[^a-zA-Z0-9_.:-]","_") + "-" + data.Length + "\"";
        int start=0, count=data.Length;
        var status = HttpStatusCode.OK;
        ContentRangeHeaderValue contentRange = null;
        if (ifNoneMatch==etag) { status=HttpStatusCode.NotModified; count=0; }
        else if (Regex.Match(range ?? "",@"\Abytes=([0-9]*)-([0-9]*)\z") is { Success:true } m)
        {
            static int Number(string text) => int.TryParse(text,out int n) ? n : int.MaxValue;
            var left = m.Groups[1].Value;
            var right = m.Groups[2].Value;
            start = left=="" ? Math.Max(0,data.Length-(right=="" ? 0 : Number(right))) : Number(left);
            int end = left=="" || right=="" ? data.Length-1 : Math.Min(data.Length-1,Number(right));
            if (start>end)
            {
                status=HttpStatusCode.RequestedRangeNotSatisfiable;
                contentRange=new(data.Length);
                start=count=0;
            }
            else
            {
                status=HttpStatusCode.PartialContent;
                count=end-start+1;
                contentRange=new(start,end,data.Length);
            }
        }
        var response = new HttpResponseMessage(status) { Content=new ByteArrayContent(data,start,count) };
        response.Headers.ETag = new(etag);
        response.Headers.CacheControl = new() { NoStore=true };
        response.Headers.AcceptRanges.Add("bytes");
        response.Headers.Add("Content-Security-Policy","sandbox; default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'");
        var h = response.Content.Headers;
        h.ContentRange=contentRange;
        h.ContentType=MediaTypeHeaderValue.TryParse(type,out var media) ? media : new("application/octet-stream");
        h.ContentDisposition=new(Regex.IsMatch(h.ContentType.MediaType,
            @"\A(image/(png|jpeg|gif|webp|avif|bmp)|audio/(mpeg|mp4|ogg|wav|x-wav|webm|aac|flac)|video/(mp4|webm|ogg))\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant) ? "inline" : "attachment");
        return response;
    }
}
