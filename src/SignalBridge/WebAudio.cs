using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// Called only through the panel's existing WebAudio gate. No second listener or token file.
internal sealed class WebAudio : IAsyncDisposable
{
    const int Limit = 25 * 1024 * 1024;
    sealed class Row(string scope, string fingerprint, string audio, int size, long expires)
    {
        internal readonly string Scope = scope, Fingerprint = fingerprint;
        internal readonly long Expires = expires;
        internal readonly int Size = size;
        internal string Audio = audio;
    }
    readonly ConcurrentDictionary<string, Row> records = new();
    readonly SemaphoreSlim serial = new(1, 1);
    readonly CancellationTokenSource closing = new();
    readonly BridgeSpeech speech;
    readonly Func<long> now;
    readonly Task cleanup;
    int queued;

    internal WebAudio(string root, string bundled, BridgeSpeech.Runner runner = null, Func<long> clock = null)
    {
        now = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        speech = new(root, bundled, "web", Source, runner);
        cleanup = Cleanup();
    }
    Task<JsonNode> Source(string cid, string mid, int index, bool bytes)
    {
        if (!records.TryGetValue(mid, out var row) || row.Expires <= now())
            throw new BridgeSpeech.Fault("语音任务已失效，请重新转写");
        var result = new JsonObject { ["ok"]=true, ["conversationId"]="web", ["messageId"]=mid,
            ["index"]=0, ["size"]=row.Size, ["fingerprint"]=row.Fingerprint, ["ephemeral"]=true, ["expiresAt"]=row.Expires };
        if (bytes) result["base64"] = Interlocked.Exchange(ref row.Audio, null) ?? throw new BridgeSpeech.Fault("请重新选择这条语音后转写");
        return Task.FromResult<JsonNode>(result);
    }
    static string Route(string mid) => "/api/conversations/web/messages/" + mid + "/transcription/0";
    async Task Clear(string mid)
    {
        if (records.TryRemove(mid, out var row))
        {
            Interlocked.Exchange(ref row.Audio, null);
            await speech.Handle(Route(mid), "DELETE", default);
        }
    }
    async Task Cleanup()
    {
        var ct = closing.Token;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                await serial.WaitAsync(ct);
                try { foreach (var p in records) if (p.Value.Expires <= now()) await Clear(p.Key); }
                finally { serial.Release(); }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }
    public async ValueTask DisposeAsync()
    {
        closing.Cancel();
        await cleanup;
        await serial.WaitAsync();
        try
        {
            await speech.CloseAsync();
            records.Clear();
        }
        finally { serial.Release(); closing.Dispose(); }
    }
    static BridgeReply Error(string message) => new(400, new JsonObject { ["error"]=message });
    static BridgeReply Result(BridgeReply reply) => new(reply.Status >= 400 ? 400 : 200, reply.Body);
    internal async Task<BridgeReply> Request(JsonObject input, CancellationToken token)
    {
        if (Interlocked.Increment(ref queued) > 200)
        {
            Interlocked.Decrement(ref queued);
            return Error("转写请求较多，请稍后重试");
        }
        try
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, closing.Token);
            await serial.WaitAsync(linked.Token);
            try { return await Execute(input, linked.Token); }
            finally { serial.Release(); }
        }
        finally { Interlocked.Decrement(ref queued); }
    }
    async Task<BridgeReply> Execute(JsonObject input, CancellationToken ct)
    {
        string Field(string key) => input?[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
        var op = Field("op");
        if (op is "status" or "install" or "cancel-install")
        {
            const string route = "/api/transcription/";
            if (op == "install") return Result(await speech.Handle(route+"install", "POST", ct));
            if (op == "cancel-install") await speech.Handle(route+"install", "DELETE", ct);
            return Result(await speech.Handle(route+"status", "GET", ct));
        }
        if (op is not ("read" or "start" or "cancel")) return Error("转写操作无效");
        string scope = Field("scope"), id = Field("messageId");
        if (!Regex.IsMatch(scope ?? "", @"\A[a-f0-9]{64}\z") || id is not { Length: >0 and <=600 } || id.Any(c=>c<' '))
            return Error("转写消息身份无效");
        var mid = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(scope + ":" + id)));
        BridgeReply View(JsonNode body)
        {
            body["outputLanguage"]="en";
            body["messageId"]=id;
            return new(200, body);
        }
        records.TryGetValue(mid,out var row);
        if (row != null && (row.Expires <= now() || op=="cancel")) { await Clear(mid); row=null; }
        if (op != "start" && row == null) return View(new JsonObject { ["state"]="idle" });
        if (op == "start")
        {
            var audio = Field("audio");
            if (string.IsNullOrEmpty(audio) || audio.Length > (Limit+2)/3*4 || audio.Length%4 != 0 ||
                audio.AsSpan().ContainsAny(" \t\r\n")) return Error("语音为空、格式无效或超过 25 MB");
            if (!Regex.IsMatch(Field("contentType") ?? "", @"\A(?:audio/[a-z0-9.+-]+|application/ogg)(?:;[^\r\n]{0,100})?\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant))
                return Error("请选择语音消息");
            byte[] bytes;
            try { bytes = Convert.FromBase64String(audio); }
            catch (FormatException) { return Error("语音为空、格式无效或超过 25 MB"); }
            if (bytes.Length is 0 or >Limit) return Error("语音为空或超过 25 MB");
            var fingerprint = Convert.ToHexString(SHA256.HashData(bytes));
            if (row?.Fingerprint == fingerprint)
            {
                var current = await speech.Handle(Route(mid),"GET",ct);
                if ((string)current.Body["state"] is "working" or "done") return View(current.Body);
            }
            if (row != null) await Clear(mid);
            if (records.Count >= 200) return Error("临时语音结果较多，请清除不用的结果后再试");
            if (records.Values.Select(r=>r.Scope).Append(scope).Distinct().Count()>100) return Error("本地转写窗口过多，请关闭不用的工作区后重试");
            records[mid] = new(scope,fingerprint,audio,bytes.Length,now()+1800000);
        }
        try
        {
            var result = await speech.Handle(Route(mid),op=="start"?"POST":"GET",ct);
            if (result.Status < 400) return View(result.Body);
            if (op=="start") await Clear(mid);
            return Result(result);
        }
        catch
        {
            if (op=="start") await Clear(mid);
            throw;
        }
    }
}
