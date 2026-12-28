using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

internal sealed class MediaTests : IBridgeMedia
{
    sealed class Clock : TimeProvider
    {
        public long Ms;
        public override DateTimeOffset GetUtcNow() => DateTimeOffset.FromUnixTimeMilliseconds(Ms);
    }
    int reads, checks;
    bool ephemeral, change;
    string error;
    TaskCompletionSource pending;
    string last, payload = "AQIDBA==";
    public Task<JsonNode> MediaAccess(JsonNode id, JsonNode kind, JsonNode index, bool thumb)
    {
        int sequence = Interlocked.Increment(ref checks);
        return Task.FromResult<JsonNode>(new JsonObject { ["ok"]=error==null, ["error"]=error, ["ephemeral"]=ephemeral,
            ["fingerprint"]=change ? sequence.ToString() : "one" });
    }
    async Task<JsonNode> Fetch(string method)
    {
        Interlocked.Increment(ref reads);
        last=method;
        if (pending!=null) await pending.Task;
        return new JsonObject { ["ok"]=true, ["base64"]=payload, ["contentType"]="image/png" };
    }
    public Task<JsonNode> GetAvatar(JsonNode id) => Fetch("avatar");
    public Task<JsonNode> GetAttachment(JsonNode id, JsonNode index, JsonNode opts) => Fetch((bool)opts["thumbnail"]?"thumb":"attachment");
    public Task<JsonNode> GetPreviewImage(JsonNode id, JsonNode index) => Fetch("preview");
    public Task<JsonNode> GetQuoteThumbnail(JsonNode id) => Fetch("quote");
    public Task<JsonNode> GetSticker(JsonNode id) => Fetch("sticker");

    internal static async Task<int> FailedGifAttempts()
    {
        int count = 0;
        try
        {
            await BridgeMediaFormat.FormatMediaAsync(new JsonObject { ["base64"] = "AA==", ["contentType"] = "video/mp4" },
                "gif", _ => Task.FromResult(Environment.ProcessPath), null, default,
                (_, args, dir, _) =>
                {
                    if (args.Last() != "clip.gif" || !File.Exists(Path.Combine(dir, "source"))) throw new Exception("expected GIF conversion");
                    count++;
                    throw new BridgeMediaFormatException("media-conversion", "fixture");
                });
            throw new Exception("unexpected GIF success");
        }
        catch (BridgeMediaFormatException e) when (e.Message == "fixture") { return count; }
    }

    public static async Task Run()
    {
        static void Check(bool ok,string name)
        {
            if(!ok) throw new Exception("media: "+name);
            Console.WriteLine("PASS media: "+name);
        }
        Check(await FailedGifAttempts() == 1 && !BridgeMediaFormat.Converting, "same GIF encoder is not launched twice after failure");
        foreach (var clip in new JsonObject[] { null, new() { ["start"] = 1, ["end"] = 3 } })
        {
            var attempts = new List<string[]>();
            var result = await BridgeMediaFormat.FormatMediaAsync(new JsonObject { ["base64"] = "AA==", ["contentType"] = "video/webm" },
                "video", _ => Task.FromResult(Environment.ProcessPath), clip, default,
                (_, args, dir, _) =>
                {
                    attempts.Add(args.ToArray());
                    if (args.Contains("libx264")) throw new BridgeMediaFormatException("media-conversion", "encoder not bundled");
                    return File.WriteAllTextAsync(Path.Combine(dir, args.Last()), "fixture");
                });
            Check(attempts.Count == 2 && attempts[0].Contains("libx264") && !attempts[0].Contains("-fpsmax")
                && attempts[1].Contains("h264_mf") && attempts[1][Array.IndexOf(attempts[1], "-fpsmax") + 1] == "60"
                && attempts[1].Contains("-ss") == (clip != null) && result["contentType"].ToString() == "video/mp4",
                "bounded frame rate for WebM fallback, clip=" + (clip != null));
        }
        var source = new MediaTests();
        var clock = new Clock();
        var media = new BridgeMedia(source,clock);
        Task<HttpResponseMessage> Get(string path="attachments/id/0",string range=null,string tag=null) =>
            media.Get(new Uri("http://127.0.0.1/api/"+path),range,tag);
        source.pending=new(TaskCreationOptions.RunContinuationsAsynchronously);
        var first = Get();
        var second = Get(range:"bytes=1-2");
        source.pending.SetResult();
        using var original = await first;
        using var slice = await second;
        Check(source.reads==1 && source.checks==4 && (int)slice.StatusCode==206 &&
            (await slice.Content.ReadAsByteArrayAsync()).SequenceEqual(new byte[]{2,3}),"coalesce bytes, independently revalidate both readers");
        using var suffix=await Get(range:"bytes=-1");
        using var bad=await Get(range:"bytes=4-");
        using var unchanged=await Get(tag:original.Headers.ETag.Tag);
        Check((await suffix.Content.ReadAsByteArrayAsync()).Single()==4 &&
            (int)bad.StatusCode==416 && bad.Content.Headers.ContentRange.ToString()=="bytes */4" &&
            (int)unchanged.StatusCode==304 && source.reads==1 && source.checks==10,"range, suffix, 416 and ETag on validated cache hit");
        source.error="deleted";
        using var gone=await Get(tag:original.Headers.ETag.Tag);
        Check((int)gone.StatusCode==404 && source.reads==1,"revoked message rejects even a matching ETag");
        source.error=null;
        using var reload=await Get();
        clock.Ms=15001;
        source.payload="BAIDBA==";
        using var expired=await Get(tag:reload.Headers.ETag.Tag);
        Check(source.reads==3,"revocation evicts, TTL expires");
        Check((int)expired.StatusCode==200 && expired.Headers.ETag.Tag!=reload.Headers.ETag.Tag &&
            (await expired.Content.ReadAsByteArrayAsync()).SequenceEqual(new byte[]{4,2,3,4}),
            "same-length replacement after cache expiry cannot reuse old ETag");
        source.change=true;
        using var changed=await Get();
        Check((int)changed.StatusCode==404 && (await changed.Content.ReadAsStringAsync()).Contains("media-changed"),"changed during read");
        source.change=false;
        source.ephemeral=true;
        int before=source.reads;
        using var once=await Get();
        using var twice=await Get();
        Check(source.reads==before+2,"ephemeral bytes never cached");
        foreach(var (path,method) in new[]{("avatars/id","avatar"),("attachments/id/0?thumb=1","thumb"),
            ("previews/id/0","preview"),("stickers/id","sticker"),("quote-thumbnails/id","quote")})
        {
            using var reply=await Get(path);
            Check(reply.IsSuccessStatusCode && source.last==method && reply.Headers.CacheControl.NoStore &&
                reply.Content.Headers.ContentDisposition.DispositionType=="inline",path);
        }
        using var untrusted=BridgeMedia.Serve(new byte[1],"text/html","id",null,null);
        Check(untrusted.Content.Headers.ContentDisposition.DispositionType=="attachment" &&
            untrusted.Headers.GetValues("Content-Security-Policy").Single().Contains("sandbox"),"non-media downloads are sandboxed");
    }
}
