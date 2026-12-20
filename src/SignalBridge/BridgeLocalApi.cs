using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// Local API boundary only. The web server must supply the transport peer, never a forwarded address.
internal sealed class BridgeLocalApi : IDisposable
{
    BridgeReply ClearTranslations()
    {
        vault.Clear();
        return new(200, new JsonObject { ["ok"] = true });
    }

    readonly int port, cdpPort;
    readonly BridgeReadApi reads;
    readonly BridgeWriteApi writes;
    readonly BridgeEvents events;
    readonly BridgeMedia media;
    readonly BridgeFollowup followup;
    readonly BridgeLibraries libraries;
    readonly BridgeLink link;
    readonly BridgeTranslation translation = new();
    readonly TranslationVault vault;
    readonly BridgeSpeech speech;
    readonly BridgeGiphy gifs;
    readonly BridgeAdultGifs adultGifs;
    readonly BridgePreview previews=new();
    readonly BridgeLocalInfo info = new();
    readonly BridgeSendApi send;
    readonly SignalBridge bridge;
    readonly Func<JsonObject> lanView;
    readonly Func<JsonObject, CancellationToken, Task<JsonObject>> lanConfigure;
    readonly Func<CancellationToken, Task<JsonObject>> lanFirewall;
    JsonObject lastSend;
    int closed;

    public BridgeLocalApi(int port,SignalBridge bridge,string work,string label,string build,Func<JsonObject> lanView,
        Func<JsonObject, CancellationToken, Task<JsonObject>> lanConfigure = null,
        Func<CancellationToken, Task<JsonObject>> lanFirewall = null)
    {
        this.port=port;
        this.bridge=bridge;
        this.lanView=lanView;
        this.lanConfigure=lanConfigure;
        this.lanFirewall=lanFirewall;
        cdpPort=bridge.Cdp.Port;
        vault = new TranslationVault(Path.Combine(work, "..", "translation-vault", cdpPort.ToString()));
        speech=new BridgeSpeech(Path.Combine(work,"..","transcription-data"),
            Environment.GetEnvironmentVariable("SIGNAL_BUNDLED_TRANSCRIPTION"),cdpPort.ToString(),
            (cid,mid,index,bytes)=>bridge.TranscriptionSource(cid,mid,index,bytes));
        var contacts=new ContactStore(Path.Combine(work,"contacts-v1",cdpPort.ToString()));
        var notes=new LocalNotesStore(Path.Combine(work,"notes.json"),Path.Combine(work,"notes-v2",cdpPort.ToString()));
        events=new BridgeEvents(bridge);
        reads=new BridgeReadApi(bridge,cdpPort,contacts,notes,lanView,label,build,
            DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'",System.Globalization.CultureInfo.InvariantCulture),
            ()=>Volatile.Read(ref lastSend));
        writes=new BridgeWriteApi(bridge,notes,()=>events.Signal(new JsonObject { ["type"]="conversations" }));
        media=new BridgeMedia(bridge);
        followup=new BridgeFollowup(bridge,cdpPort,contacts,events.Signal);
        libraries=new BridgeLibraries(contacts);
        link = new BridgeLink(() => bridge.RecoveryPaused, () => bridge.Cdp.IsConnected, () => bridge.Status == "ready",
            (expression, ct) => bridge.Cdp.Evaluate(expression, retryOnContextLoss: false, timeoutMs: 5000, ct: ct));
        send=new BridgeSendApi(bridge,RecordSend);
        gifs=new BridgeGiphy(work,bridge,RecordSend);
        adultGifs=new BridgeAdultGifs(work,bridge,RecordSend,gifs.Key,previews.Diagnostics,translation.TranslateLocalAsync,speech.ResolveMediaEncoder);
        bridge.InstallAttachmentWriter ??= (cdp, cid) => BridgeAttachmentWriter.Install(cdp, cid, s => bridge.AttachmentProbeStage = s);
        bridge.StatusChanged+=OnStatus;
    }

    void OnStatus(string status)
    {
        if (status!="ready" || bridge.OnlineContext==null) send.Invalidate();
    }

    void RecordSend(JsonNode result)
    {
        bool ok=result?["ok"] is JsonValue v && v.TryGetValue<bool>(out var success) && success;
        var raw=(result?["code"] ?? result?["error"])?.ToString() ?? "";
        string[] allowed=["attachment-writer-unavailable","attachment-prepare-failed","blocked-chinese",
            "recipient-mismatch","interface-unsupported","view-once-unsupported","context-lost","disconnected","timeout","native-error","unconfirmed"];
        var code=ok ? "local-confirmed" : allowed.FirstOrDefault(x=>raw.Contains(x,StringComparison.Ordinal)) ??
            (raw.Contains("version-incompatible",StringComparison.Ordinal) ? "interface-unsupported" : "other-error");
        var sendInfo=new JsonObject { ["at"]=DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'",System.Globalization.CultureInfo.InvariantCulture),
            ["ok"]=ok, ["code"]=code };
        if (result?["stage"]?.ToString() is "connect" or "entry" or "schema-alias" or "writer-alias" or "writer-found" or "ready")
            sendInfo["stage"]=result["stage"].DeepClone();
        Volatile.Write(ref lastSend,sendInfo);
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref closed,1)!=0) return;
        bridge.StatusChanged-=OnStatus;
        send.Invalidate();
        events.Dispose();
        speech.Dispose();
    }

    static BridgeReply Error(int code, string error) => new(code, new JsonObject { ["error"] = error });

    internal bool Allowed(IPAddress remote, string host, string origin, string site)
    {
        if (remote?.IsIPv4MappedToIPv6 == true) remote = remote.MapToIPv4();
        if (remote == null || !IPAddress.IsLoopback(remote)) return false;
        string authority = host?.ToLowerInvariant();
        if (authority != "127.0.0.1:" + port && authority != "localhost:" + port) return false;
        return !string.Equals(site, "cross-site", StringComparison.OrdinalIgnoreCase)
            && (string.IsNullOrEmpty(origin) || origin == "http://" + authority);
    }

    static readonly HashSet<string> ExtensionMediaRoutes = new(StringComparer.Ordinal)
    {
        "/api/picker/search", "/api/picker/file", "/api/picker/ping",
        "/api/adult-gif/search", "/api/adult-gif/recent", "/api/adult-gif/preview"
    };

    internal bool ExtensionMediaAllowed(IPAddress remote, string method, string rawPath, string host, string origin, string site, string mediaHeader)
    {
        if (remote?.IsIPv4MappedToIPv6 == true) remote = remote.MapToIPv4();
        if (remote == null || !IPAddress.IsLoopback(remote)) return false;
        if (method != "GET" || !string.Equals(host, "127.0.0.1:" + port, StringComparison.OrdinalIgnoreCase) || mediaHeader != "1") return false;
        string route = (rawPath ?? "").Split('?', 2)[0];
        if (!ExtensionMediaRoutes.Contains(route)) return false;
        return (string.IsNullOrEmpty(origin) && !string.Equals(site, "cross-site", StringComparison.OrdinalIgnoreCase))
            || origin == "chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc";
    }

    public async Task<HttpResponseMessage> Dispatch(IPAddress remote, string method, string path,
        string host, string origin, string site, string profile, Stream body, CancellationToken token,
        string range = null, string ifNoneMatch = null, string account = null, string binding = null, string contentType = null, string mediaHeader = null, bool lanAuth = false)
    {
        token.ThrowIfCancellationRequested();
        ObjectDisposedException.ThrowIf(Volatile.Read(ref closed)!=0,this);
        BridgeReply reply;
        bool extensionMedia = !lanAuth && ExtensionMediaAllowed(remote, method, path, host, origin, site, mediaHeader);
        if (!lanAuth && !extensionMedia && !Allowed(remote, host, origin, site))
            reply = Error(403, "local-origin-required");
        else if (path == null || !path.StartsWith("/api/", StringComparison.Ordinal)
            || !Uri.TryCreate("http://127.0.0.1:" + port + path, UriKind.Absolute, out var uri))
            reply = Error(400, "bad-url");
        else
        {
            try
            {
                if (method == "GET" && uri.AbsolutePath == "/api/events") return Protect(events.Response());
                if (method == "GET" && uri.AbsolutePath == "/api/adult-gif/preview")
                    return Protect(await previews.Get(BridgeReadApi.Query(uri,"url"),range,token));
                if (!lanAuth && uri.AbsolutePath == "/api/lan")
                {
                    if (method == "GET") return Protect(new BridgeReply(200, lanView?.Invoke() ?? new JsonObject { ["enabled"] = false }).ToHttp());
                    if (method == "POST" && lanConfigure != null)
                    {
                        JsonObject cfgBody;
                        try { cfgBody = await BridgeWriteApi.ReadBody(body, 4096, token) as JsonObject; }
                        catch (BridgeHttpException) { return Protect(Error(400, "invalid-body").ToHttp()); }
                        return Protect(new BridgeReply(200, await lanConfigure(cfgBody ?? new JsonObject(), token)).ToHttp());
                    }
                }
                if (!lanAuth && uri.AbsolutePath == "/api/lan/firewall" && method == "POST" && lanFirewall != null)
                    return Protect(new BridgeReply(200, await lanFirewall(token)).ToHttp());
                if (lanAuth && uri.AbsolutePath is "/api/link-device" or "/api/translation-diagnostic")
                    return Protect(Error(403, "local-only").ToHttp());
                if (await adultGifs.Handle(uri,method,extensionMedia,lanAuth,body,token) is { } adult)
                    return Protect(adult.ToHttp());
                if (await followup.Handle(uri,method,lanAuth,profile,account,binding,body,token) is { } detail)
                    return Protect(detail);
                if (await gifs.Handle(uri,method,body,token,lanAuth) is { } gif)
                    return Protect(gif.ToHttp());
                if (await speech.Handle(uri.AbsolutePath,method,token,lanAuth) is { } transcript)
                    return Protect(transcript.ToHttp());
                reply = method switch
                {
                    _ when uri.AbsolutePath == "/api/translation-models" => await BridgeModels.Handle(uri, method, token),
                    "POST" when uri.AbsolutePath == "/api/translate" => await translation.Post(body, token, lanAuth ? null : vault),
                    "POST" when !lanAuth && uri.AbsolutePath == "/api/translation-cache/clear" &&
                        contentType?.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) == true => ClearTranslations(),
                    "POST" when !lanAuth && uri.AbsolutePath == "/api/translation-diagnostic" => await translation.Diagnose(body,token),
                    _ when !lanAuth && uri.AbsolutePath == "/api/link-device" => await link.Handle(method, body, token),
                    "GET" when uri.AbsolutePath is "/api/weather" or "/api/local-info" =>
                        await info.Get(uri.AbsolutePath == "/api/local-info", BridgeReadApi.Query(uri, "city"), token),
                    "GET" => await reads.Get(uri, lanAuth, profile),
                    "POST" => await libraries.Post(uri.AbsolutePath,remote,lanAuth,contentType,body,token)
                        ?? await writes.Post(uri, lanAuth, body, token) ?? await send.Post(uri,lanAuth,body,token),
                    _ => null
                };
                if (reply == null && method == "GET" && await media.Get(uri,range,ifNoneMatch) is { } file)
                    return Protect(file);
                reply ??= Error(404, "not-found");
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                if (method=="POST" && Regex.IsMatch(uri.AbsolutePath, @"^/api/conversations/[^/]+/send(?:-gif|-adult-gif)?$"))
                    RecordSend(new JsonObject { ["error"]=ex.Message });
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
