using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// Local API boundary only. The web server must supply the transport peer, never a forwarded address.
internal sealed class BridgeLocalApi(int port, int cdpPort, BridgeReadApi reads, BridgeWriteApi writes, BridgeEvents events)
{
    static BridgeReply Error(int code, string error) => new(code, new JsonObject { ["error"] = error });

    internal bool Allowed(IPAddress remote, string host, string origin, string site)
    {
        if (remote == null || !IPAddress.IsLoopback(remote)) return false;
        string authority = host?.ToLowerInvariant();
        if (authority != "127.0.0.1:" + port && authority != "localhost:" + port) return false;
        return !string.Equals(site, "cross-site", StringComparison.OrdinalIgnoreCase)
            && (string.IsNullOrEmpty(origin) || origin == "http://" + authority);
    }

    public async Task<HttpResponseMessage> Dispatch(IPAddress remote, string method, string path,
        string host, string origin, string site, string profile, Stream body, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        BridgeReply reply;
        if (!Allowed(remote, host, origin, site))
            reply = Error(403, "local-origin-required");
        else if (path == null || !path.StartsWith("/api/", StringComparison.Ordinal)
            || !Uri.TryCreate("http://127.0.0.1:" + port + path, UriKind.Absolute, out var uri))
            reply = Error(400, "bad-url");
        else
        {
            if (method == "GET" && uri.AbsolutePath == "/api/events") return Protect(events.Response());
            try
            {
                reply = method switch
                {
                    "GET" => await reads.Get(uri, false, profile),
                    "POST" => await writes.Post(uri, false, body, token),
                    _ => null
                };
                reply ??= Error(404, "not-found");
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                bool unavailable = Regex.IsMatch(ex.Message, "Timed out|not connected|not reachable|not found", RegexOptions.IgnoreCase);
                reply = new(unavailable ? 503 : 500, new JsonObject {
                    ["error"] = unavailable ? "signal-unreachable" : "bridge-error",
                    ["message"] = unavailable
                        ? $"Cannot reach Signal Desktop. Make sure it is running with --remote-debugging-port={cdpPort} (run: npm run launch-signal)."
                        : ex is BridgeOperationException ? ex.Message : "操作未完成，请检查桌面端状态。" });
            }
        }
        return Protect(reply.ToHttp());
    }

    static HttpResponseMessage Protect(HttpResponseMessage response)
    {
        response.Headers.Add("X-Frame-Options", "DENY");
        response.Headers.Add("X-Content-Type-Options", "nosniff");
        return response;
    }
}
