using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeSpeech
{
    internal async Task<JsonObject> FormatMedia(JsonObject source, string format, JsonNode input, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        CancellationTokenSource linked;
        try { lock (sync) linked = LinkStopLocked(ct); }
        catch (Fault e) { throw new BridgeMediaFormatException("media-conversion", e.Message); }
        using (linked)
            return await BridgeMediaFormat.FormatMediaAsync(source, format, ResolveMediaEncoder, input, linked.Token);
    }
}
