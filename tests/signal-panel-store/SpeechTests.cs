using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

static partial class BridgeDiffTests
{
    static async Task SpeechDiff(string src, string driver, string node, string temp)
    {
        string root = Path.Combine(temp, "转写"), bundle = Path.Combine(root, "broken"), current = Path.Combine(root, "runtime-v1");
        const string route = "/api/conversations/test/messages/msg/transcription/0", status = "/api/transcription/status";
        Directory.CreateDirectory(bundle);
        static void Setup(string dir)
        {
            Directory.CreateDirectory(dir);
            foreach (var name in new[] { "whisper-cli.exe", "ffmpeg.exe", "ggml-base.bin" }) File.WriteAllText(Path.Combine(dir, name), "fixture");
            File.WriteAllText(Path.Combine(dir, "ready.json"), """{"whisper":"whisper-cli.exe","ffmpeg":"ffmpeg.exe","model":"ggml-base.bin"}""");
        }
        Setup(current);
        bool ephemeral = false, block = false, fail = false;
        int probes = 0;
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        string fp = "fixture";
        Task<JsonNode> Source(string cid, string mid, int idx, bool bytes) => Task.FromResult<JsonNode>(new JsonObject
        {
            ["ok"] = true,
            ["conversationId"] = cid,
            ["messageId"] = mid,
            ["index"] = idx,
            ["fingerprint"] = fp,
            ["ephemeral"] = ephemeral,
            ["base64"] = bytes ? "AA==" : null,
            ["size"] = 1
        });
        async Task Run(string file, string[] args, string cwd, int seconds, BridgeSpeech.Lease lease, CancellationToken token)
        {
            if (lease == null)
            {
                probes++;
                if (fail && cwd == current) throw new BridgeSpeech.Fault("probe failed");
                return;
            }
            if (block) { entered.TrySetResult(); await Task.Delay(Timeout.Infinite, token); }
            if (file.EndsWith("ffmpeg.exe"))
            {
                byte[] wave = Convert.FromHexString("524946462600000057415645666D74201000000001000100803E0000007D00000200100064617461020000000000");
                File.WriteAllBytes(Path.Combine(cwd, "audio.wav"), wave);
            }
            else File.WriteAllText(Path.Combine(cwd, "transcript.txt"), "hello");
        }
        using var speech = new BridgeSpeech(root, bundle, "9001", Source, Run);
        Task<BridgeReply> Call(string method, string path = route) => speech.Handle(path, method, default);
        async Task Wait()
        {
            for (int i = 0; i < 200 && File.Exists(Path.Combine(root, "worker.lock")); i++) await Task.Delay(20);
            Check(!File.Exists(Path.Combine(root, "worker.lock")), "speech releases lock");
        }
        var view = (await Call("GET", status)).Body;
        Check((bool)view["ready"] && !(bool)view["bundled"] && (string)view["componentPath"] == current, "speech falls back after upgrade");
        await Call("GET", status);
        Check(probes == 2, "speech probe reused");
        fail = true;
        File.AppendAllText(Path.Combine(current, "whisper-cli.exe"), "-replacement");
        Check(!(bool)(await Call("GET", status)).Body["ready"], "speech notices in-place replacement within probe cache lifetime");
        fail = false;
        Setup(current);
        Check((bool)(await Call("GET", status)).Body["ready"], "speech rechecks restored tools");
        var candidate = Path.Combine(root, "candidate");
        Setup(candidate);
        File.WriteAllText(Path.Combine(current, "old"), "keep");
        fail = true;
        try { await speech.Replace(candidate, default); Check(false, "speech accepted failed probe"); }
        catch (BridgeSpeech.Fault) { Check(File.Exists(Path.Combine(current, "old")), "speech rollback"); }
        fail = false;
        Check((await Call("GET", route + "01")).Status == 200, "speech index 1");
        Check((await Call("POST", route + "101")).Status == 409, "speech index bound");
        using (var held = new BridgeSpeech.Lease(root))
            Check((await Call("POST")).Status == 409, "speech cross account lock");
        Check((string)(await Call("POST")).Body["state"] == "working", "speech start");
        await Wait();
        var result = (await Call("GET")).Body;
        Check((string)result["text"] == "hello", "speech conversion");
        var expected = RunNode(node, Path.Combine(Path.GetDirectoryName(driver), "speech-driver.mjs"), src, new(), root, temp);
        var cache = Path.Combine(root, "results", "9001", (string)expected[0] + ".json");
        Check(Same(result, expected[1]) && !File.Exists(cache), "Node reads and clears C# speech result");
        Check(Same((await Call("DELETE")).Body, expected[2]), "speech clear contract");
        ephemeral = true;
        await Call("POST");
        await Wait();
        Check((string)(await Call("GET")).Body["text"] == "hello" && !File.Exists(cache), "speech ephemeral storage");
        fp = "changed";
        Check((string)(await Call("GET")).Body["state"] == "idle", "speech changed attachment");
        block = true;
        await Call("POST");
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await Call("DELETE");
        await Wait();
        Check((string)(await Call("GET")).Body["state"] == "idle" && !File.Exists(cache), "speech cancel");
        block = false;
        await Call("POST");
        await Wait();
        Check((string)(await Call("GET")).Body["state"] == "done", "speech restart after cancellation");
        long clock = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        await using (var web = new WebAudio(root, bundle, Run, () => clock))
        {
            Task<BridgeReply> Audio(string op, char account = 'a', string data = "AA==") =>
                web.Request(new JsonObject { ["op"]=op, ["scope"]=new string(account,64),
                    ["messageId"]="msg:测试", ["audio"]=data, ["contentType"]="audio/ogg;codecs=opus" }, default);
            Check((await Audio("shutdown")).Status == 400, "web audio rejects shutdown");
            Check((await Audio("start",'z')).Status == 400, "web audio rejects invalid scope");
            Check((await Audio("start",'a',"!!!!")).Status == 400, "web audio rejects malformed input");
            Check((string)(await Audio("start")).Body["state"]=="working", "web audio starts");
            await Wait();
            var saved = (await Audio("read")).Body;
            Check((string)saved["text"]=="hello" && (string)saved["messageId"]=="msg:测试" &&
                  (string)saved["outputLanguage"]=="en", "web audio result identity");
            Check((string)(await Audio("read",'b')).Body["state"]=="idle", "web audio scope isolation");
            Check((string)(await Audio("start")).Body["state"]=="done", "web audio duplicate start");
            clock += 1800001;
            Check((string)(await Audio("read")).Body["state"]=="idle", "web audio expires");
            block=true;
            Check((string)(await Audio("start")).Body["state"]=="working", "web audio pending on close");
        }
        Check(!File.Exists(Path.Combine(root,"worker.lock")), "web audio closing drains worker before moving data");
        block=false;
        foreach (var (clip, gif, code) in new[]{
            ("""{"start":1,"end":1.1}""",false,"bad-clip"),
            ("""{"start":0,"end":15.02}""",true,"clip-too-long"),
            ("""{"start":0,"end":61}""",false,"clip-too-long"),
            ("""{"start":"12.25","end":"27.25"}""",true,"ok")})
        {
            string actual = "ok";
            try { BridgeMediaFormat.NormalizeClip(JsonNode.Parse(clip), gif ? "gif" : "video"); }
            catch (BridgeMediaFormatException error) { actual = error.Code; }
            Check(actual == code, "media: clip " + clip);
        }
        var still = new JsonObject { ["contentType"] = "image/gif", ["base64"] = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" };
        try { await speech.FormatMedia(still, "gif", null, default); Check(false, "media accepted single frame"); }
        catch (BridgeMediaFormatException e) { Check(e.Code == "not-animated", "media: reject single frame"); }
        var attempts = new List<bool>();
        await BridgeMediaFormat.EncodeAsync((retry, token) =>
        {
            attempts.Add(retry);
            if (!retry) throw new BridgeMediaFormatException("media-conversion", "first encoder unavailable");
            return Task.CompletedTask;
        }, default);
        Check(attempts.SequenceEqual(new[] { false, true }), "media: one fallback after encoder failure");
        attempts.Clear();
        try
        {
            await BridgeMediaFormat.EncodeAsync((retry, token) =>
            {
                attempts.Add(retry);
                throw new BridgeMediaFormatException("media-conversion", "invalid source");
            }, default);
        }
        catch (BridgeMediaFormatException) { }
        Check(attempts.Count == 2, "media: persistent errors have a bounded retry");
        attempts.Clear();
        try
        {
            await BridgeMediaFormat.EncodeAsync((retry, token) =>
            {
                attempts.Add(retry);
                return BridgeMediaFormat.RunProcessAsync(Environment.ProcessPath, ["--test-hang"], root, token);
            }, default, 500);
            Check(false, "media: timeout missing");
        }
        catch (BridgeMediaFormatException e)
        {
            Check(attempts.Count == 1 && e.Message.Contains("超时"), "media: stop hanging process without retry");
        }
        using (var stopEncode = new CancellationTokenSource())
        {
            attempts.Clear();
            try
            {
                await BridgeMediaFormat.EncodeAsync((retry, token) =>
                {
                    attempts.Add(retry);
                    stopEncode.Cancel();
                    throw new BridgeMediaFormatException("media-conversion", "shutdown");
                }, stopEncode.Token);
                Check(false, "media: ignored caller cancellation");
            }
            catch (OperationCanceledException) { Check(attempts.Count == 1, "media: caller cancellation stops fallback"); }
        }
        Directory.Move(current, current + ".previous");
        Check((bool)(await Call("GET", status)).Body["ready"], "speech previous runtime fallback");
        File.WriteAllText(Path.Combine(current + ".previous", "ready.json"), """{"whisper":"../whisper-cli.exe"}""");
        Check(!(bool)(await Call("GET", status)).Body["ready"], "speech rejects path escape");
        fp = "new";
        Check((await Call("POST")).Status == 409 && !File.Exists(Path.Combine(root,"worker.lock")), "speech releases lease after failed runtime check");
        using (var gateFile = new FileStream(Path.Combine(root, "worker-gate.lock"), FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            var busy = await Call("POST");
            Check(busy.Status == 409 && ((string)busy.Body["error"]).Contains("本地任务锁正在更新"), "speech reports lock contention clearly");
        }
        // Simulate an abandoned legacy gate with no open handle.
        using (BeyondShell.SignalPanel.TranscriptionLock.Acquire(root))
            Check(!File.Exists(Path.Combine(root, "worker-gate.lock")), "account deletion reclaims stale speech gate");
        File.WriteAllText(Path.Combine(root,"worker-gate.lock"),"");
        await Call("POST");
        Check(!File.Exists(Path.Combine(root,"worker-gate.lock")), "speech reclaims stale gate");
        speech.Dispose();
        speech.Dispose();
        Check((await Call("POST")).Status == 409, "speech after dispose returns error without ObjectDisposedException");
    }
}
