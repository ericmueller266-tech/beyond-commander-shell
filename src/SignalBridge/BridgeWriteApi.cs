using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal interface IBridgeWriter
{
    void Recover();
    Task<JsonNode> SetNote(JsonNode id, JsonNode note);
    Task<JsonNode> SetNickname(JsonNode id, JsonNode value);
    Task<JsonNode> SetContactAction(JsonNode id, JsonNode value);
    Task<JsonNode> NewConversation(JsonNode type, JsonNode value);
    Task<JsonNode> MarkRead(JsonNode id);
    Task<JsonNode> SendTyping(JsonNode id, JsonNode isTyping);
}

// Account scoped. The caller enforces local/LAN access before dispatch and passes an unbuffered request body.
internal sealed class BridgeWriteApi(IBridgeWriter bridge, LocalNotesStore notes, Action conversationsChanged)
{
    readonly SemaphoreSlim noteWrites = new(1, 1);
    static BridgeReply Error(int status, string message) => new(status, new JsonObject { ["error"] = message });

    internal static async Task<JsonNode> ReadBody(Stream stream, int limit, CancellationToken cancel)
    {
        using var data = new MemoryStream();
        byte[] buffer = new byte[Math.Min(16384, limit + 1)];
        while (true)
        {
            int n = await stream.ReadAsync(buffer.AsMemory(0, Math.Min(buffer.Length, limit + 1 - (int)data.Length)), cancel);
            if (n == 0) break;
            if (data.Length + n > limit) throw new BridgeHttpException("内容超过单次保存容量，未保存，也未截断", 413);
            data.Write(buffer, 0, n);
        }
        if (data.Length == 0) return new JsonObject();
        try { return Parse(Utf8.GetString(data.GetBuffer(), 0, (int)data.Length)); }
        catch (JsonException) { throw new BridgeHttpException("invalid JSON", 400); }
    }

    static string ContactError(JsonObject input)
    {
        if (!IsString(input?["value"], out string value) || value.Length > 128) return "请输入手机号或完整用户名";
        value = JsTrim(value);
        IsString(input["type"], out string type);
        if (type == "e164")
        {
            string digits = new(value.Where(c => !IsJsWhite(c) && c is not ('(' or ')' or '-')).ToArray());
            return Regex.IsMatch(digits, @"\A\+[1-9][0-9]{6,14}\z") ? null : "手机号需包含国家区号，例如 +8613812345678";
        }
        if (type == "username")
            return Regex.IsMatch(value, @"\A@?[a-zA-Z0-9_]{1,64}\.[0-9]{2,12}\z") ? null : "请输入完整 Signal 用户名，例如 example.12（不是昵称）";
        return "请选择手机号或用户名";
    }

    static string NicknameError(JsonNode body)
    {
        if (body is not (JsonObject or JsonArray)) return "昵称格式不正确";
        foreach (string key in new[] { "givenName", "familyName" })
        {
            if (!IsString((body as JsonObject)?[key], out string text)) return "昵称必须是文字";
            text = JsTrim(text);
            if (text.Any(c => c < 32 || c == 127)) return "昵称不能包含换行或控制字符";
            if (Utf8.GetByteCount(text) > 128 || StringInfo.ParseCombiningCharacters(text).Length > 26)
                return "名字和姓氏各限 26 个字符、128 字节";
        }
        return null;
    }

    static JsonObject ContactAction(JsonObject body)
    {
        if (body == null) throw new BridgeHttpException("操作参数无效", 400);
        IsString(body["action"], out string action);
        var op = new JsonObject { ["action"] = action };
        switch (action)
        {
            case "archive" or "block" or "pin":
                if (body["enabled"] is not JsonValue v || !v.TryGetValue<bool>(out var enabled))
                    throw new BridgeHttpException("操作状态必须是布尔值", 400);
                op["enabled"] = enabled;
                break;
            case "accept": break;
            case "disappear" when IsNumber(body["seconds"], out double s) && s is 0 or 30 or 300 or 3600 or 28800 or 86400 or 604800 or 2419200:
                op["seconds"] = s;
                break;
            case "mute" when (IsNumber(body["duration"], out double d) && d is 0 or 3600 or 28800 or 604800)
                || (IsString(body["duration"], out string name) && name == "forever"):
                op["duration"] = body["duration"].DeepClone();
                break;
            default: throw new BridgeHttpException("不支持的联系人操作", 400);
        }
        return op;
    }

    async Task<BridgeReply> SaveNote(string id, JsonObject body, CancellationToken cancel)
    {
        if (!IsString(body?["note"], out string text)) return Error(400, "invalid-note");
        await noteWrites.WaitAsync(cancel);
        try
        {
            if (!notes.TrySet(id, text, body.ContainsKey("base"), body["base"]))
                return Error(409, "备注已被其他页面修改，请重新载入后合并");
            bool synced = false;
            string warning = null;
            if (text.Length <= 80)
            {
                try
                {
                    var result = await bridge.SetNote(id, text);
                    synced = (bool?)result?["ok"] == true && (bool?)result?["synced"] == true;
                }
                catch { /* Already saved locally. Never retry an unconfirmed desktop write. */ }
                if (!synced) warning = "本地已保存，桌面端备注未确认同步";
            }
            conversationsChanged();
            return new(200, new JsonObject { ["ok"] = true, ["note"] = text, ["desktopSynced"] = synced, ["syncWarning"] = warning });
        }
        finally { noteWrites.Release(); }
    }

    public async Task<BridgeReply> Post(Uri url, bool lan, Stream stream, CancellationToken cancel)
    {
        if (url.AbsolutePath == "/api/reconnect")
        {
            if (lan) return Error(403, "local-only");
            bridge.Recover();
            return new(202, new JsonObject { ["status"] = "connecting" });
        }
        bool create = url.AbsolutePath == "/api/conversations/new";
        var parts = url.AbsolutePath.Split('/');
        if (!create && parts is not ["", "api", "conversations", { Length: > 0 }, "note" or "nickname" or "contact-action" or "read" or "typing"]) return null;
        string action = create ? "new" : parts[4];
        string id = create ? null : Uri.UnescapeDataString(parts[3]);
        if (action == "read") return new(200, await bridge.MarkRead(id));
        int limit = action switch { "note" => 16 << 20, "nickname" => 2048, "typing" => 1 << 20, _ => 1024 };
        JsonNode raw;
        try { raw = await ReadBody(stream, limit, cancel); }
        catch (BridgeHttpException e)
        {
            if (create) return new(400, new JsonObject { ["ok"] = false, ["error"] = e.Message });
            if (action is "nickname" or "contact-action") return Error(400, e.Message);
            if (e.StatusCode == 413) return new(413, new JsonObject { ["error"] = "body-too-large", ["message"] = e.Message });
            return new(500, new JsonObject { ["error"] = "bridge-error", ["message"] = e.Message });
        }
        cancel.ThrowIfCancellationRequested();
        var body = raw as JsonObject;
        JsonNode result;
        switch (action)
        {
            case "note":
                try { return await SaveNote(id, body, cancel); }
                catch (BridgeHttpException e) when (e.StatusCode == 409)
                { return new(409, new JsonObject { ["error"] = "notes-file-invalid", ["message"] = e.Message }); }
            case "typing":
                if (body?["isTyping"] is not JsonValue v || !v.TryGetValue<bool>(out bool typing))
                    return Error(400, "invalid-typing-state");
                return new(200, await bridge.SendTyping(id, typing));
            case "new":
                if (ContactError(body) is string problem) return new(400, new JsonObject { ["ok"] = false, ["error"] = problem });
                result = await bridge.NewConversation(body["type"], body["value"]);
                break;
            case "nickname":
                if (NicknameError(raw) is string error) return Error(400, error);
                result = await bridge.SetNickname(id, raw);
                break;
            case "contact-action":
                JsonObject op;
                try { op = ContactAction(body); }
                catch (BridgeHttpException e) { return Error(400, e.Message); }
                result = await bridge.SetContactAction(id, op);
                break;
            default: return null;
        }
        bool ok = Truthy(result?["ok"]);
        if (ok && !create) conversationsChanged();
        return new(ok ? 200 : 422, result);
    }
}
