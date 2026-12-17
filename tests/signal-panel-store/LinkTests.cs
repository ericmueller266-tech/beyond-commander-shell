using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

internal static class LinkTests
{
    internal static async Task Run()
    {
        bool paused = true, connected = false, ready = false;
        int calls = 0;
        var pending = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
        string script = null;
        var link = new BridgeLink(() => paused, () => connected, () => ready, (expression, ct) =>
        {
            script = expression;
            calls++;
            return pending.Task;
        });
        Task<BridgeReply> Get() => link.Handle("GET", Stream.Null, default);
        async Task<BridgeReply> Post(string json)
        {
            using var body = new MemoryStream(Encoding.UTF8.GetBytes(json));
            return await link.Handle("POST", body, default);
        }
        static void Stage(BridgeReply result, string expected)
        {
            if (result.Status != 200 || (string)result.Body["stage"] != expected) throw new Exception("installer stage " + expected);
        }
        Stage(await Get(), "recovery-required");
        paused = false;
        Stage(await Get(), "connecting");
        connected = true;
        if ((await link.Handle("PUT", Stream.Null, default)).Status != 405) throw new Exception("installer method");
        const string valid = """{"index":0,"label":"Confirm","values":["test"],"extra":"ignored"}""";
        foreach (var bad in new[] { "{", "null", valid.Replace("0", "12"), valid.Replace("0", "0.1"),
            valid.Replace("Confirm", ""), valid.Replace("test", new string('a',129)), valid.Replace("[\"test\"]","[false]"),
            valid + new string(' ',4096) })
            if ((await Post(bad)).Status != 400) throw new Exception("invalid installer request accepted");
        if (calls != 0) throw new Exception("unexpected installer evaluation");
        var first = Post(valid);
        Stage(await Post(valid), "waiting");
        if (calls != 1 || script.Contains("ignored") || !script.Contains("Confirm")) throw new Exception("installer duplicate or extra field");
        pending.SetResult(new JsonObject { ["stage"] = "ready" });
        Stage(await first, "waiting");
        ready = true;
        Stage(await Get(), "ready");
        if (!script.EndsWith(")(null)", StringComparison.Ordinal)) throw new Exception("installer read replayed action");
        pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var old = Get();
        connected = false;
        pending.SetResult(new JsonObject { ["stage"] = "qr" });
        Stage(await old, "connecting");
        connected = true;
        foreach (var msg in new[]{"CDP connection closed","CDP execution context lost; operation result unknown"})
        {
            pending = new(TaskCreationOptions.RunContinuationsAsynchronously);
            pending.SetException(new CdpException(msg));
            Stage(await Post(valid), "connecting");
        }
        Console.WriteLine("PASS installer validation, recovery, duplicate submit and disconnect");
    }
}
