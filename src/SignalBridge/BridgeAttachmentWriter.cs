using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// 照 signalwebapp-main/src/attachment-writer.js 搬：
// 从 Signal 桌面版原生发送模块里按稳定字段名找加密附件写入函数，不选中会话、不改原生输入框。
internal static class BridgeAttachmentWriter
{
    static readonly Regex UpgradeAwait = new(@"\bawait\s+([A-Za-z_$][\w$]*)\s*\(\s*\{", RegexOptions.CultureInvariant);
    static readonly Regex OutgoingType = new(@"\btype\s*:\s*(['""`])outgoing\1", RegexOptions.CultureInvariant);
    static readonly Regex ConversationField = new(@"\bconversationId\s*:", RegexOptions.CultureInvariant);
    static readonly Regex AttachmentsField = new(@"\battachments\s*:", RegexOptions.CultureInvariant);
    static readonly Regex WriterBindingRx = new(@"\bwriteNewAttachmentData\s*:\s*([A-Za-z_$][\w$]*)(?=\s*[,}])", RegexOptions.CultureInvariant);
    static readonly Regex WriterRefRx = new(@"\bwriteNewAttachmentData\s*:\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,3})(?=\s*[,}])", RegexOptions.CultureInvariant);
    static readonly Regex WriterNameRx = new(@"^writeNewAttachmentData(?:\$?\d+)?$", RegexOptions.CultureInvariant);
    static readonly Regex UpgradeNameRx = new(@"^upgradeMessageSchema(?:\$?\d+)?$", RegexOptions.CultureInvariant);
    static readonly Regex DigitsOnly = new(@"^\d+$", RegexOptions.CultureInvariant);
    static readonly Regex GlobalScope = new(@"^Global", RegexOptions.CultureInvariant);
    static readonly Regex MigrationsName = new(@"migrations", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    internal sealed record WriterReference(string Binding, string[] Properties);

    internal static string NativeUpgradeBinding(string source)
    {
        source ??= "";
        var found = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match match in UpgradeAwait.Matches(source))
        {
            int start = match.Index + match.Length - 1;
            int depth = 0, end = -1;
            char quote = '\0';
            bool escaped = false;
            for (int i = start; i < source.Length; i++)
            {
                char ch = source[i];
                if (quote != '\0')
                {
                    if (escaped) escaped = false;
                    else if (ch == '\\') escaped = true;
                    else if (ch == quote) quote = '\0';
                    continue;
                }
                if (ch is '"' or '\'' or '`') { quote = ch; continue; }
                if (ch == '{') depth++;
                if (ch == '}' && --depth == 0) { end = i + 1; break; }
            }
            if (end < 0) continue;
            string obj = source[start..end];
            if (OutgoingType.IsMatch(obj) && ConversationField.IsMatch(obj) && AttachmentsField.IsMatch(obj))
                found.Add(match.Groups[1].Value);
        }
        return found.Count == 1 ? found.First() : null;
    }

    internal static string NativeWriterBinding(string source)
    {
        source ??= "";
        var found = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match m in WriterBindingRx.Matches(source)) found.Add(m.Groups[1].Value);
        return found.Count == 1 ? found.First() : null;
    }

    internal static WriterReference NativeWriterReference(string source)
    {
        source ??= "";
        var unique = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match m in WriterRefRx.Matches(source)) unique.Add(m.Groups[1].Value);
        if (unique.Count != 1) return null;
        string[] parts = unique.First().Split('.');
        string binding = parts[0];
        string[] props = parts.Skip(1).ToArray();
        if (binding == "this" || props.Any(x => x is "constructor" or "prototype" or "__proto__")) return null;
        return new WriterReference(binding, props);
    }

    internal static async Task<bool> Install(CdpClient cdp, string conversationId, Action<string> setStage = null)
    {
        setStage?.Invoke("connect");
        await cdp.WhenReady();
        if (JsCompat.Truthy(await cdp.Evaluate("typeof window.__sbAttachmentWriter === 'function'")))
        {
            setStage?.Invoke("ready");
            return true;
        }
        string group = "sb-attachment-writer-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "-" + Guid.NewGuid().ToString("N")[..10];
        Task<JsonNode> Send(string method, JsonObject p) => cdp.Send(method, p, 8000);
        Task<JsonNode> Props(string objectId) => Send("Runtime.getProperties", new JsonObject
        {
            ["objectId"] = objectId, ["ownProperties"] = true, ["generatePreview"] = false
        });
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var queue = new LinkedList<(string Id, string Kind)>();
        try
        {
            var root = await Send("Runtime.evaluate", new JsonObject
            {
                ["expression"] = $"window.ConversationController.get({JsCompat.Stringify(JsonValue.Create(conversationId))})?.enqueueMessageForSend",
                ["contextId"] = cdp.IsolatedContextId,
                ["returnByValue"] = false,
                ["objectGroup"] = group
            });
            var entry = root?["result"] as JsonObject;
            string entryId = (string)entry?["objectId"];
            if (string.IsNullOrEmpty(entryId) || (string)entry["type"] != "function") return false;
            setStage?.Invoke("entry");
            queue.AddLast((entryId, "entry"));
            string writer = null;
            for (int attempt = 0; queue.Count > 0 && attempt < 12 && writer == null; attempt++)
            {
                var (id, kind) = queue.First.Value;
                queue.RemoveFirst();
                if (!seen.Add(id)) continue;
                var fn = await Props(id) as JsonObject;
                var internals = fn?["internalProperties"] as JsonArray;
                string target = internals?.OfType<JsonObject>()
                    .FirstOrDefault(p => (string)p["name"] == "[[TargetFunction]]")?["value"]?["objectId"]?.ToString();
                if (!string.IsNullOrEmpty(target)) { queue.AddFirst((target, kind)); continue; }
                var code = await Send("Runtime.callFunctionOn", new JsonObject
                {
                    ["objectId"] = id,
                    ["functionDeclaration"] = "function(){return Function.prototype.toString.call(this);}",
                    ["returnByValue"] = true
                });
                string source = (string)code?["result"]?["value"] ?? "";
                string upgradeAlias = kind == "entry" ? NativeUpgradeBinding(source) : null;
                var writerRef = kind == "schema" ? NativeWriterReference(source) : null;
                string writerAlias = writerRef is { Properties.Length: 0 } ? writerRef.Binding : null;
                if (upgradeAlias != null) setStage?.Invoke("schema-alias");
                if (writerRef != null) setStage?.Invoke("writer-alias");
                string scopesId = internals?.OfType<JsonObject>()
                    .FirstOrDefault(p => (string)p["name"] == "[[Scopes]]")?["value"]?["objectId"]?.ToString();
                if (string.IsNullOrEmpty(scopesId)) continue;
                var list = (await Props(scopesId))?["result"] as JsonArray ?? new JsonArray();
                foreach (var scope in list.OfType<JsonObject>().Where(p => DigitsOnly.IsMatch((string)p["name"] ?? "")).Take(12))
                {
                    string scopeObjId = (string)scope["value"]?["objectId"];
                    string scopeDesc = (string)scope["value"]?["description"] ?? "";
                    if (string.IsNullOrEmpty(scopeObjId) || GlobalScope.IsMatch(scopeDesc)) continue;
                    var bindings = (await Props(scopeObjId))?["result"] as JsonArray ?? new JsonArray();
                    foreach (var binding in bindings.OfType<JsonObject>())
                    {
                        string bName = (string)binding["name"] ?? "";
                        var bVal = binding["value"] as JsonObject;
                        string bType = (string)bVal?["type"];
                        string bObjId = (string)bVal?["objectId"];
                        if (writerRef is { Properties.Length: > 0 } && bName == writerRef.Binding && !string.IsNullOrEmpty(bObjId))
                        {
                            var pathArr = new JsonArray(writerRef.Properties.Select(p => (JsonNode)p).ToArray());
                            var resolved = await Send("Runtime.callFunctionOn", new JsonObject
                            {
                                ["objectId"] = bObjId,
                                ["functionDeclaration"] = "function(path){let value=this;for(const key of path)value=value?.[key];return value;}",
                                ["arguments"] = new JsonArray(new JsonObject { ["value"] = pathArr }),
                                ["returnByValue"] = false,
                                ["objectGroup"] = group
                            });
                            if ((string)resolved?["result"]?["type"] == "function")
                            {
                                writer = (string)resolved["result"]["objectId"];
                                break;
                            }
                        }
                        if ((WriterNameRx.IsMatch(bName) || bName == writerAlias) && bType == "function" && !string.IsNullOrEmpty(bObjId))
                        {
                            writer = bObjId;
                            break;
                        }
                        if ((UpgradeNameRx.IsMatch(bName) || bName == upgradeAlias) && bType == "function" && !string.IsNullOrEmpty(bObjId))
                            queue.AddLast((bObjId, "schema"));
                        if (MigrationsName.IsMatch(bName) && bType == "object" && !string.IsNullOrEmpty(bObjId))
                        {
                            var value = await Send("Runtime.callFunctionOn", new JsonObject
                            {
                                ["objectId"] = bObjId,
                                ["functionDeclaration"] = "function(){return this.writeNewAttachmentData || this.upgradeMessageSchema;}",
                                ["returnByValue"] = false,
                                ["objectGroup"] = group
                            });
                            if ((string)value?["result"]?["type"] == "function")
                            {
                                string desc = (string)value["result"]["description"] ?? "";
                                var direct = await Send("Runtime.callFunctionOn", new JsonObject
                                {
                                    ["objectId"] = bObjId,
                                    ["functionDeclaration"] = "function(){return this.writeNewAttachmentData;}",
                                    ["returnByValue"] = false,
                                    ["objectGroup"] = group
                                });
                                if ((string)direct?["result"]?["type"] == "function") writer = (string)direct["result"]["objectId"];
                                else if (desc.Contains("upgradeMessageSchema", StringComparison.Ordinal))
                                    queue.AddLast(((string)value["result"]["objectId"], "schema"));
                            }
                        }
                        if (writer != null) break;
                    }
                    if (writer != null) break;
                }
            }
            if (writer == null) return false;
            setStage?.Invoke("writer-found");
            var installed = await Send("Runtime.callFunctionOn", new JsonObject
            {
                ["objectId"] = entryId,
                ["functionDeclaration"] = "function(writer){globalThis.__sbAttachmentWriter=writer;return true;}",
                ["arguments"] = new JsonArray(new JsonObject { ["objectId"] = writer }),
                ["returnByValue"] = true
            });
            if (installed?["exceptionDetails"] != null) return false;
            bool ready = JsCompat.Truthy(await cdp.Evaluate("typeof window.__sbAttachmentWriter === 'function'"));
            if (ready) setStage?.Invoke("ready");
            return ready;
        }
        catch { return false; }
        finally
        {
            try { await Send("Runtime.releaseObjectGroup", new JsonObject { ["objectGroup"] = group }); } catch { }
        }
    }
}
