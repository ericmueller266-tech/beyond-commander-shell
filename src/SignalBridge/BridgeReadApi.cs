using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

// Per-account, after the HTTP host's authorization checks. Null means another handler owns the route.
internal interface IBridgeReader
{
    string Status { get; }
    bool LoginAvailable { get; }
    JsonNode DesktopNetwork { get; }
    JsonObject SyncDiagnostics();
    Task<JsonNode> Ping();
    Task<JsonNode> ListConversations(JsonNode opts);
    Task<JsonNode> GetMessages(string id, JsonNode opts);
    Task<JsonNode> GetNickname(JsonNode id);
}

internal sealed record BridgeReply(int Status, JsonNode Body, string Profile = null)
{
    public HttpResponseMessage ToHttp()
    {
        var response = new HttpResponseMessage((System.Net.HttpStatusCode)Status)
        {
            Content = new StringContent(Stringify(Body), Utf8, "application/json")
        };
        response.Headers.CacheControl = new() { NoStore = true };
        if (Profile != null) response.Headers.Add("X-Commander-Profile", Profile);
        return response;
    }
}

internal sealed class BridgeReadApi(IBridgeReader bridge, int port, ContactStore contacts, LocalNotesStore notes,
    Func<JsonObject> lanView, string accountLabel, string build, string startedAt, Func<JsonNode> lastSend)
{
    JsonObject lastRead;
    static BridgeReply Error(int status, string error) => new(status, new JsonObject { ["error"] = error });

    internal static string Query(Uri url,string key)
    {
        // URLSearchParams.get is case-sensitive and takes the first occurrence.
        foreach (var pair in url.Query.TrimStart('?').Split('&'))
        {
            var fields = pair.Split('=', 2);
            if (System.Net.WebUtility.UrlDecode(fields[0]) == key)
                return fields.Length == 1 ? "" : System.Net.WebUtility.UrlDecode(fields[1]);
        }
        return null;
    }

    public async Task<BridgeReply> Get(Uri url, bool lan, string profile)
    {
        string path = url.AbsolutePath;
        string Param(string key) => Query(url,key);
        switch (path)
        {
            case "/api/status": return await Status(Param("light") == "1", lan);
            case "/api/build": return new(200, new JsonObject {
                ["build"] = build, ["serverStartedAt"] = startedAt, ["lastSend"] = lastSend()?.DeepClone(),
                ["lastRead"] = Volatile.Read(ref lastRead)?.DeepClone(), ["sync"] = bridge.SyncDiagnostics() });
            case "/api/workspace": return new(200, new JsonObject { ["account"] = contacts.Identity(),
                ["accountLabel"] = string.IsNullOrEmpty(accountLabel) ? "Signal 账号" : accountLabel });
            case "/api/conversations": return await Conversations(Param("archived") == "1",
                Param("notePreviews") == "1", JsLower(JsTrim(Param("search") ?? "")));
        }
        if (path.Split('/') is not ["", "api", "conversations", { Length: > 0 } encoded, var action]) return null;
        string id = Uri.UnescapeDataString(encoded);
        switch (action)
        {
            case "nickname":
                var result = await bridge.GetNickname(id);
                return new(Truthy(result?["ok"]) ? 200 : 422, result);
            case "note":
                try { return new(200, new JsonObject { ["note"] = notes.Read(id) }); }
                catch (BridgeHttpException e) when (e.StatusCode == 409)
                {
                    return new(409, new JsonObject { ["error"] = "notes-file-invalid", ["message"] = e.Message });
                }
            case "peek": return await Peek(id, Param("desktop"), Param("limit"), lan, profile);
            case "messages": return await Messages(id, Param("older") == "1", Param("limit"));
            default: return null;
        }
    }

    async Task<BridgeReply> Status(bool light, bool lan)
    {
        bool full = !light && bridge.Status == "ready";
        JsonObject ping = null;
        if (full)
        {
            try { ping = await bridge.Ping() as JsonObject; }
            catch (OperationCanceledException) { throw; }
            catch { full = false; }
        }
        var body = new JsonObject {
            ["status"] = bridge.Status, ["desktop"] = bridge.DesktopNetwork?.DeepClone(),
            ["synchronization"] = bridge.SyncDiagnostics(), ["cdpPort"] = port, ["me"] = null };
        if (full)
        {
            if (Truthy(ping?["me"])) body["me"] = ping["me"].DeepClone();
            if (ping?.ContainsKey("conversationCount") == true) body["conversationCount"] = ping["conversationCount"]?.DeepClone();
            body["preferredReactions"] = Truthy(ping?["preferredReactions"]) ? ping["preferredReactions"].DeepClone() : new JsonArray();
        }
        else
        {
            body["loginAvailable"] = bridge.LoginAvailable;
            if (!lan) body["lan"] = lanView()?.DeepClone();
        }
        return new(200, body);
    }

    async Task<BridgeReply> Conversations(bool archived, bool previews, string search)
    {
        var list = bridge.ListConversations(new JsonObject { ["includeArchived"] = archived });
        string warning = null;
        try { await contacts.LoadTimeZones(); }
        catch { warning = "聊天时区暂时无法读取，稍后重试。"; }
        var matches = new JsonArray();
        foreach (var entry in (await list).AsArray())
        {
            var c = entry.DeepClone().AsObject();
            var clock = contacts.TimelineZone(c);
            if (clock is { } z) c["chatClock"] = new JsonObject { ["zone"] = z.Zone, ["revision"] = z.Revision };
            else c.Remove("chatClock");
            try
            {
                string note = notes.Read((string)c["id"], previews && search.Length == 0);
                string title = c.ContainsKey("title") ? JsString(c["title"]) : "undefined";
                if (search.Length != 0 && !JsLower(title + " " + note).Contains(search, StringComparison.Ordinal)) continue;
                c["note"] = previews ? LocalNotesStore.NotePreview(note) : note;
            }
            catch (BridgeHttpException e)
            {
                warning = e.Message;
                if (search.Length != 0) continue;
                c["note"] = "";
            }
            matches.Add(c);
        }
        return new(200, new JsonObject { ["conversations"] = matches, ["notesWarning"] = warning });
    }

    static JsonObject MessageOptions(bool older, string raw)
    {
        var options = new JsonObject { ["older"] = older };
        string digits = JsTrim(raw ?? "");
        int limit = 0;
        for (int i = digits.StartsWith('+') ? 1 : 0; i < digits.Length; i++)
        {
            char ch = digits[i];
            if (!char.IsAsciiDigit(ch)) break;
            limit = Math.Min(20000, limit * 10 + ch - '0');
            if (limit == 20000) break;
        }
        if (limit > 0) options["limit"] = limit;
        return options;
    }

    async Task<BridgeReply> Messages(string id, bool older, string raw)
    {
        var options = MessageOptions(older, raw);
        JsonNode data;
        try { data = await bridge.GetMessages(id, options); }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            var failure = (e as BridgeOperationException)?.ReadDiagnostic ?? ReadDiagnostic.Of(e, "bridge");
            data = new JsonObject { ["error"] = "message-read-failed", ["diagnostic"] = failure.DeepClone() };
        }
        bool failed = Truthy((data as JsonObject)?["error"]);
        var read = new JsonObject { ["at"] = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"), ["ok"] = !failed };
        if (!failed)
        {
            Volatile.Write(ref lastRead, read);
            return new(200, data);
        }
        var diagnostic = data["diagnostic"] as JsonObject ?? ReadDiagnostic.Of(new Exception(JsString(data["error"])), "bridge");
        foreach (string key in new[] { "stage", "errorType", "code", "frames" })
            if (diagnostic.ContainsKey(key)) read[key] = diagnostic[key]?.DeepClone();
        Volatile.Write(ref lastRead, read);
        return new(503, new JsonObject { ["error"] = "message-read-failed", ["code"] = "message-read-failed",
            ["message"] = ReadDiagnostic.Label(diagnostic) });
    }

    async Task<BridgeReply> Peek(string id, string mode, string limit, bool lan, string profile)
    {
        var opts = new JsonObject { ["peek"] = true };
        if (mode == null) return new(200, await bridge.GetMessages(id, opts));
        if (lan || profile != port.ToString() || !Regex.IsMatch(id, @"\A[a-fA-F0-9-]{36}\z"))
            return Error(403, "account mismatch");
        if (mode == "older")
        {
            opts = MessageOptions(true, limit);
            if (opts.ContainsKey("limit")) opts["fullWindow"] = true;
        }
        else if (mode == "restore") opts = new JsonObject { ["restore"] = true };
        else if (mode == "newest") opts = new JsonObject();
        else opts["loadedOnly"] = mode == "history";
        if(mode is "older" or "newest" or "restore") opts["desktopExport"]=true;
        var data = await bridge.GetMessages(id, opts) as JsonObject;
        if ((string)data?["error"] == "load-failed") return Error(503, "history unavailable");
        if ((string)data?["error"] == "message-format-failed") return Error(422, "history format");
        if (Truthy(data?["error"]) || (string)data?["conversation"]?["id"] != id || data["messages"] is not JsonArray messages ||
            messages.Any(m => m is not JsonObject || (string)m["conversationId"] != id)) return Error(409, "conversation changed");
        var rows = new JsonArray();
        var removed = new JsonArray();
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        foreach (var m in messages)
        {
            if (Truthy(m["isViewOnce"]) || Truthy(m["deletedForEveryone"]) || Truthy(m["isErased"]) ||
                (Truthy(m["expiresAt"]) && (!IsNumber(m["expiresAt"], out double expires) || expires <= now)))
            {
                if (mode is "older" or "newest" or "restore" or "history" && m["id"] is JsonValue value && value.TryGetValue<string>(out var keyId) && keyId.Length > 0)
                    removed.Add(keyId);
                continue;
            }
            var row = new JsonObject();
            foreach (string key in new[] { "id", "text", "direction", "timestamp", "authorTitle", "expiresAt" })
                if (m.AsObject().ContainsKey(key)) row[key] = m[key]?.DeepClone();
            row["attachment"] = m["attachments"] is JsonArray { Count: > 0 };
            rows.Add(row);
        }
        var body = new JsonObject { ["id"] = id, ["messages"] = rows, ["older"] = Truthy(data["hasOlder"]) };
        if (removed.Count > 0) body["removedIds"] = removed;
        if (data.ContainsKey("oldestLoaded")) body["oldest"] = data["oldestLoaded"]?.DeepClone();
        return new(200, body, profile);
    }
}
