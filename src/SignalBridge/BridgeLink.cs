using System.Text.Json.Nodes;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed class BridgeLink(Func<bool> paused, Func<bool> connected, Func<bool> ready, Func<string,Task<JsonNode>> evaluate)
{
    internal static readonly string View = LoadView();
    static string LoadView()
    {
        using var reader = new StreamReader(typeof(BridgeLink).Assembly.GetManifestResourceStream("Beyond.Signal.NativeLinkView"));
        return reader.ReadToEnd().ReplaceLineEndings("\n").Trim();
    }

    static BridgeReply Stage(string stage) => new(200, new JsonObject { ["stage"] = stage });
    static BridgeReply Error(int status, string error) => new(status, new JsonObject { ["error"] = error });
    int submitting;

    public async Task<BridgeReply> Handle(string method, Stream body, CancellationToken ct)
    {
        bool submit = method == "POST";
        if (!submit && method != "GET") return Error(405, "method-not-allowed");
        string action = "null";
        if (submit)
        {
            JsonObject value;
            try { value = await BridgeWriteApi.ReadBody(body, 4096, ct) as JsonObject; }
            catch (BridgeHttpException e) { return Error(400, e.Message); }
            if (value == null || !IsNumber(value["index"], out var index) || !IsInteger(value["index"]) || index is < 0 or >= 12 ||
                !IsString(value["label"], out var label) || label.Length is 0 or > 160 ||
                value["values"] is not JsonArray { Count: <= 4 } values ||
                values.Any(v => !IsString(v, out var text) || text.Length > 128))
                return Error(400, "无效的登录操作");
            action = Stringify(new JsonObject { ["index"] = (int)index, ["label"] = label, ["values"] = values.DeepClone() });
            if (Interlocked.CompareExchange(ref submitting, 1, 0) != 0) return Stage("waiting");
        }
        try
        {
            ct.ThrowIfCancellationRequested();
            if (paused()) return Stage("recovery-required");
            if (!connected()) return Stage("connecting");
            var result = await evaluate($"({View})({action})");
            if (paused()) return Stage("recovery-required");
            if (!connected()) return Stage("connecting");
            if ((string)result?["stage"] == "ready" && !ready()) return Stage("waiting");
            return new(200, result);
        }
        finally { if (submit) Volatile.Write(ref submitting, 0); }
    }
}
