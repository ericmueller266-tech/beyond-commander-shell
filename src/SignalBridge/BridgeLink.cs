using System.Text.Json.Nodes;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed class BridgeLink(Func<bool> paused, Func<bool> connected, Func<bool> ready, Func<string,CancellationToken,Task<JsonNode>> evaluate)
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
            var result = await evaluate($"({View})({action})", ct);
            if (paused()) return Stage("recovery-required");
            if (!connected()) return Stage("connecting");
            if ((string)result?["stage"] == "ready" && !ready()) return Stage("waiting");
            return new(200, result);
        }
        catch (Exception ex) when (ex is CdpException or System.Net.WebSockets.WebSocketException or ObjectDisposedException)
        {
            ct.ThrowIfCancellationRequested();
            if (paused()) return Stage("recovery-required");
            if (!connected() || ex is not CdpException ||
                ex.Message is "CDP connection closed" or "CDP client closed" or "CDP not connected" ||
                ex.Message.StartsWith("CDP execution context lost", StringComparison.Ordinal) ||
                (ex.Message.StartsWith("CDP error:", StringComparison.Ordinal) &&
                 ex.Message.Contains("context", StringComparison.OrdinalIgnoreCase))) return Stage("connecting");
            if (submit && ex.Message.StartsWith("Signal eval threw: ", StringComparison.Ordinal))
            {
                var line = ex.Message["Signal eval threw: ".Length..].Split('\r','\n')[0];
                if (line.StartsWith("Error: ", StringComparison.Ordinal)) line = line[7..];
                if (line is "登录页面已变化，请重新选择" or "登录表单已变化，请重试")
                    return new(500, new JsonObject { ["error"] = "bridge-error", ["message"] = line });
            }
            throw;
        }
        finally { if (submit) Volatile.Write(ref submitting, 0); }
    }
}
