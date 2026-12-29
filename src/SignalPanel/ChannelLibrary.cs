using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 统一翻译通道库（translation-channels-v1.json）。照 Signal-web\bt-channel-library.cjs 逐条搬：
// 校验规则、报错文字、版本号规则、磁盘格式（含 Venice 兼容写法）、目录锁都一样，
// 旧版 Node 程序和这里可以交替读写同一个文件。原来面板每次请求都要起一个 node.exe，现在直接在面板里做。
internal sealed class ChannelLibraryException : Exception
{
    public readonly int Status;
    public ChannelLibraryException(string message, int status = 400) : base(message) { Status = status; }
}

internal static class JsonNum
{
    // 数字节点取 double：不管它是解析出来的还是代码里放进去的 int/long
    public static double Num(this JsonNode n)
    {
        if (n is JsonValue v)
        {
            if (v.TryGetValue(out double d)) return d;
            if (v.TryGetValue(out long l)) return l;
            if (v.TryGetValue(out int i)) return i;
        }
        throw new InvalidOperationException("not a number");
    }
}

internal static class ChannelLibrary
{
    // A second writer in this panel must not open owner.json during lock cleanup.
    // Keep the directory lock for other panels and legacy processes.
    static readonly object[] Writers = Enumerable.Range(0, 32).Select(_ => new object()).ToArray();
    const int MaxBytes = 2 * 1024 * 1024;
    const string VeniceDiskId = "custom:9bc76618-58d8-4a58-a6a7-c4187f542379";
    static readonly HashSet<string> Builtins = new(StringComparer.Ordinal) { "openai", "anthropic", "gemini", "deepl", "groq", "openrouter", "deepseek", "together", "fireworks", "mistral", "cohere", "venice" };
    static readonly Regex CustomId = new("^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOptions.IgnoreCase);
    const long MaxSafe = 9007199254740991;

    static ChannelLibraryException Failure(string message, int status = 400) => new(message, status);

    // ---- JS 语义的小工具 ----
    static bool IsString(JsonNode n, out string s) { s = null; return n is JsonValue v && v.GetValueKind() == JsonValueKind.String && v.TryGetValue(out s); }
    static bool IsObject(JsonNode n) => n is JsonObject;
    // JS 真假：null/undefined、false、0、NaN、"" 是假
    static bool Truthy(JsonNode n)
    {
        if (n == null) return false;
        if (n is JsonValue v)
            return v.GetValueKind() switch
            {
                JsonValueKind.False or JsonValueKind.Null => false,
                JsonValueKind.Number => v.Num() != 0 && !double.IsNaN(v.Num()),
                JsonValueKind.String => v.GetValue<string>().Length > 0,
                _ => true,
            };
        return true;
    }
    static JsonNode Or(JsonNode n, string fallback) => Truthy(n) ? n : JsonValue.Create(fallback);
    static bool SafeInt(JsonNode n, out long value)
    {
        value = 0;
        if (n is not JsonValue v || v.GetValueKind() != JsonValueKind.Number) return false;
        double d = v.Num();
        if (d != Math.Floor(d) || Math.Abs(d) > MaxSafe) return false;
        value = (long)d;
        return true;
    }
    static bool IsNull(JsonNode n, JsonObject parent, string key) => parent.ContainsKey(key) && n == null;
    // JS 的 String.prototype.trim：去掉两端空白（含全角空格、BOM 等）
    static string JsTrim(string s) => s.Trim().Trim('﻿');
    static int Utf8Length(JsonNode n) => Encoding.UTF8.GetByteCount(n.ToJsonString(PanelPaths.Compact));

    public static bool ValidId(JsonNode id) => IsString(id, out string s) && (Builtins.Contains(s) || CustomId.IsMatch(s));

    static string Text(JsonNode value, int max, string label, bool empty = true)
    {
        if (!IsString(value, out string s) || s.Length > max || Regex.IsMatch(s, "[\u0000-\u001f\u007f]") || (!empty && JsTrim(s).Length == 0)) throw Failure(label + "格式不正确");
        return JsTrim(s);
    }

    public static JsonObject Profile(string id, JsonNode value)
    {
        if (!ValidId(JsonValue.Create(id)) || value is not JsonObject p) throw Failure("通道标识或配置无效");
        bool custom = id.StartsWith("custom:", StringComparison.Ordinal);
        var outp = new JsonObject
        {
            ["name"] = Text(Or(p["name"], id == "venice" ? "Venice AI（威尼斯）" : ""), 60, "名称"),
            ["key"] = Text(Or(p["key"], ""), 4096, "密钥"),
            ["model"] = Text(Or(p["model"], ""), 200, "模型"),
            ["apiFormat"] = Or(p["apiFormat"], "chat").DeepClone(),
            ["baseUrl"] = custom ? Text(Or(p["baseUrl"], ""), 2048, "接口地址", false) : "",
            ["addressMode"] = Or(p["addressMode"], "auto").DeepClone(),
            ["authMode"] = Or(p["authMode"], "auto").DeepClone(),
        };
        string model = (string)outp["model"];
        if (model.Length > 0 && Regex.IsMatch(model, @"\s")) throw Failure("模型 ID 不能包含空格");
        string[] formats = custom ? new[] { "chat", "responses", "anthropic", "gemini" } : id == "openai" ? new[] { "chat", "responses" } : new[] { "chat" };
        if (!IsString(outp["apiFormat"], out string fmt) || !formats.Contains(fmt)) throw Failure("通道协议无效");
        if (!IsString(outp["addressMode"], out string am) || !(am is "auto" or "full") ||
            !IsString(outp["authMode"], out string au) || !(au is "auto" or "none" or "bearer" or "api-key" or "x-api-key" or "x-goog-api-key"))
            throw Failure("认证或地址类型无效");
        if (custom) CheckCustomUrl((string)outp["baseUrl"]);
        return outp;
    }

    // new URL(...) 的检查：公网域名 HTTPS，不带账号密码、#、端口外的 IPv6，查询参数只能有 api-version
    static void CheckCustomUrl(string text)
    {
        if (!Uri.TryCreate(text, UriKind.Absolute, out var u) || !Regex.IsMatch(text, @"^[A-Za-z][A-Za-z0-9+.\-]*:")) throw Failure("接口地址无效");
        string host = u.IdnHost.ToLowerInvariant();
        bool bad = u.Scheme != "https" || u.UserInfo.Length > 0 || u.Fragment.Length > 1 || !host.Contains('.') ||
                   Regex.IsMatch(host, @"^(localhost|.*\.(local|lan|internal))$", RegexOptions.IgnoreCase) || Regex.IsMatch(host, @"^[\d.]+$") ||
            System.Net.IPAddress.TryParse(host.TrimEnd('.'), out _) || Uri.CheckHostName(host) == UriHostNameType.IPv4 ||
                   u.HostNameType == UriHostNameType.IPv6 || host.Contains(':');
        if (bad) throw Failure("自定义地址须为公网域名 HTTPS");
        string query = u.Query.TrimStart('?');
        if (query.Length == 0) return;
        foreach (string pair in query.Split('&'))
        {
            if (pair.Length == 0) continue;
            int eq = pair.IndexOf('=');
            string k = Uri.UnescapeDataString((eq < 0 ? pair : pair[..eq]).Replace('+', ' '));
            string v = eq < 0 ? "" : Uri.UnescapeDataString(pair[(eq + 1)..].Replace('+', ' '));
            if (k != "api-version" || !Regex.IsMatch(v, @"^[-\w.]{1,100}$", RegexOptions.ECMAScript)) throw Failure("接口查询参数仅支持 api-version");
        }
    }

    static JsonNode FromDisk(JsonNode value)
    {
        if (value is not JsonObject o || o["items"] is not JsonArray items) return value;
        var copy = (JsonObject)o.DeepClone();
        var mapped = new JsonArray();
        foreach (var row in items)
        {
            if (row is JsonObject r && IsString(r["id"], out string id) && id == VeniceDiskId && r["profile"] is JsonObject pr &&
                IsString(pr["baseUrl"], out string bu) && bu == "https://api.venice.ai/api/v1" && IsString(pr["apiFormat"], out string af) && af == "chat")
            {
                var nr = (JsonObject)r.DeepClone();
                nr["id"] = "venice";
                var np = (JsonObject)pr.DeepClone();
                np["baseUrl"] = ""; np["addressMode"] = "auto"; np["authMode"] = "auto";
                nr["profile"] = np;
                mapped.Add(nr);
            }
            else mapped.Add(row?.DeepClone());
        }
        copy["items"] = mapped;
        return copy;
    }

    static JsonObject ToDisk(JsonObject value)
    {
        var items = new JsonArray();
        foreach (var row in (JsonArray)value["items"])
        {
            var r = (JsonObject)row.DeepClone();
            if ((string)r["id"] == "venice")
            {
                r["id"] = VeniceDiskId;
                var p = (JsonObject)r["profile"];
                p["name"] = Truthy(p["name"]) ? p["name"].DeepClone() : "Venice AI（威尼斯）";
                p["baseUrl"] = "https://api.venice.ai/api/v1"; p["addressMode"] = "auto"; p["authMode"] = "bearer";
            }
            items.Add(r);
        }
        if (items.Select(r => (string)r["id"]).Distinct(StringComparer.Ordinal).Count() != items.Count) throw Failure("Venice 兼容通道标识已被其他配置占用，原数据保留", 409);
        var copy = (JsonObject)value.DeepClone();
        copy["items"] = items;
        return copy;
    }

    public static JsonObject Normalize(JsonNode value)
    {
        if (value is not JsonObject v || !(v["version"] is JsonValue ver && ver.GetValueKind() == JsonValueKind.Number && ver.Num() == 1) ||
            !SafeInt(v["revision"], out long revision) || revision < 0 || v["items"] is not JsonArray items || items.Count > 200)
            throw Failure("统一通道库格式异常，已停止写入，请保留原文件", 409);
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var outItems = new JsonArray();
        foreach (var row in items)
        {
            if (row is not JsonObject r || !ValidId(r["id"]) || ids.Contains((string)r["id"]) || !SafeInt(r["revision"], out long rr) || rr < 1 || rr > revision)
                throw Failure("统一通道库条目异常，已停止写入", 409);
            string id = (string)r["id"];
            ids.Add(id);
            outItems.Add(new JsonObject { ["id"] = id, ["revision"] = rr, ["profile"] = Profile(id, r["profile"]) });
        }
        var result = new JsonObject { ["version"] = 1, ["revision"] = revision, ["items"] = outItems };
        if (Utf8Length(result) > MaxBytes) throw Failure("统一通道库超过 2 MB");
        return result;
    }

    public static JsonObject Read(string file)
    {
        if (!File.Exists(file)) return new JsonObject { ["version"] = 1, ["revision"] = 0, ["items"] = new JsonArray() };
        if (new FileInfo(file).Length > MaxBytes) throw Failure("统一通道库文件过大，未覆盖", 409);
        JsonNode data;
        try
        {
            // 保存任意一条通道都会轮换整份备份，不能用替代字符修补损坏的 UTF-8。
            var raw = new UTF8Encoding(false, true).GetString(File.ReadAllBytes(file));
            data = JsonNode.Parse(raw.StartsWith('\uFEFF') ? raw[1..] : raw);
            CheckFields(data);
        }
        catch { throw Failure("统一通道库无法读取，未覆盖，请保留原文件", 409); }
        return Normalize(FromDisk(data));

        // JsonObject 延迟构建属性表，重复字段要在规范化丢弃未知内容之前发现。
        static void CheckFields(JsonNode node)
        {
            if (node is JsonObject fields)
                foreach (var pair in fields) CheckFields(pair.Value);
            else if (node is JsonArray rows)
                foreach (var row in rows) CheckFields(row);
        }
    }

    static void ValidateRequest(JsonNode request)
    {
        if (request is not JsonObject r || !IsString(r["op"], out string op) || !(op is "read" or "status" or "mutate")) throw Failure("统一库操作无效");
        if (Utf8Length(r) > MaxBytes) throw Failure("保存内容过大", 413);
        if (op != "mutate") return;
        var ids = new HashSet<string>(StringComparer.Ordinal);
        if (r["changes"] is not JsonArray changes || changes.Count < 1 || changes.Count > 200) throw Failure("请选择需要保存的通道");
        foreach (var c in changes)
        {
            if (c is not JsonObject co || !ValidId(co["id"]) || ids.Contains((string)co["id"]) || !SafeInt(co["baseRevision"], out long br) || br < 0) throw Failure("保存条目标识无效");
            ids.Add((string)co["id"]);
            if (!IsNull(co["profile"], co, "profile")) Profile((string)co["id"], co["profile"]);
        }
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
    static extern bool CreateDirectoryW(string lpPathName, IntPtr lpSecurityAttributes);

    static bool TryCreateExclusiveDirectory(string dir)
    {
        if (OperatingSystem.IsWindows())
        {
            if (CreateDirectoryW(dir, IntPtr.Zero)) return true;
            int err = System.Runtime.InteropServices.Marshal.GetLastWin32Error();
            if (err == 183 /* ERROR_ALREADY_EXISTS */) return false;
            throw new IOException("CreateDirectory failed with error " + err);
        }
        if (Directory.Exists(dir) || File.Exists(dir)) return false;
        Directory.CreateDirectory(dir);
        return true;
    }

    public static JsonNode Execute(string file, JsonNode request, Action beforeWrite = null)
    {
        ValidateRequest(request);
        var req = (JsonObject)request;
        string op = (string)req["op"];
        if (op != "mutate")
        {
            var data = Read(file);
            return op == "status" ? new JsonObject { ["version"] = data["version"].DeepClone(), ["revision"] = data["revision"].DeepClone(), ["count"] = ((JsonArray)data["items"]).Count } : data;
        }
        var gate = Writers[StringComparer.OrdinalIgnoreCase.GetHashCode(Path.GetFullPath(file)) & 31];
        if (!Monitor.TryEnter(gate, 2000)) throw Failure("统一通道库正在保存，请稍后重试", 423);
        try { return Mutate(file, req, beforeWrite); }
        finally { Monitor.Exit(gate); }
    }

    static JsonNode Mutate(string file, JsonObject req, Action beforeWrite)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        string lockDir = file + ".lock";
        bool owned = false;
        for (int i = 0; i < 20; i++)
        {
            try
            {
                if (!TryCreateExclusiveDirectory(lockDir)) throw new IOException("EEXIST");
                try
                {
                    File.WriteAllText(Path.Combine(lockDir, "owner.json"), "{\"pid\":" + Environment.ProcessId + ",\"time\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "}");
                }
                catch
                {
                    try { Directory.Delete(lockDir, true); } catch { }
                    throw;
                }
                owned = true;
                break;
            }
            catch (IOException)
            {
                try
                {
                    // Serialize stale-owner checks so a second cleaner cannot move a new owner's lock.
                    using var cleanup = new FileStream(lockDir + ".cleanup", FileMode.OpenOrCreate,
                        FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
                    JsonObject owner = null;
                    try
                    {
                        using var stream = new FileStream(Path.Combine(lockDir, "owner.json"), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
                        owner = JsonNode.Parse(stream) as JsonObject;
                    }
                    catch (FileNotFoundException) { }
                    catch (JsonException) { }
                    bool staleLock = owner?["time"] is JsonValue time && time.TryGetValue<long>(out long created) &&
                        owner["pid"] is JsonValue pid && pid.TryGetValue<int>(out int process) && process > 0
                        ? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - created > 120000 && !PanelPaths.ProcessAlive(process)
                        : DateTime.UtcNow - Directory.GetLastWriteTimeUtc(lockDir) > TimeSpan.FromSeconds(120);
                    if (staleLock)
                    {
                        string stale = lockDir + ".stale-" + Guid.NewGuid().ToString("N");
                        Directory.Move(lockDir, stale);
                        try { Directory.Delete(stale, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                        continue;
                    }
                }
                catch { }
                Thread.Sleep(100);
            }
        }
        if (!owned) throw Failure("统一通道库正在保存，请稍后重试", 423);
        string temp = null;
        try
        {
            var old = Read(file);
            var items = new List<(string id, JsonObject row)>();
            foreach (JsonObject row in (JsonArray)old["items"]) items.Add(((string)row["id"], row));
            var changes = ((JsonArray)req["changes"]).Cast<JsonObject>().ToList();
            foreach (var c in changes)
            {
                long current = items.Where(x => x.id == (string)c["id"]).Select(x => (long)x.row["revision"].Num()).FirstOrDefault();
                if (current != (long)c["baseRevision"].Num()) throw Failure("这个通道已在其他窗口修改，请重新载入后再保存", 409);
            }
            long revision = (long)old["revision"].Num() + 1;
            if (revision > MaxSafe) throw Failure("版本编号已超出范围");
            foreach (var c in changes)
            {
                string id = (string)c["id"];
                int at = items.FindIndex(x => x.id == id);
                if (IsNull(c["profile"], c, "profile")) { if (at >= 0) items.RemoveAt(at); continue; }
                var row = new JsonObject { ["id"] = id, ["revision"] = revision, ["profile"] = Profile(id, c["profile"]) };
                if (at >= 0) items[at] = (id, row); else items.Add((id, row));   // Map.set：已有的留在原位置，新的放最后
            }
            var next = Normalize(new JsonObject { ["version"] = 1, ["revision"] = revision, ["items"] = new JsonArray(items.Select(x => (JsonNode)x.row.DeepClone()).ToArray()) });
            temp = file + "." + Guid.NewGuid() + ".tmp";
            using (var fs = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
            {
                var disk = Normalize(ToDisk(next));
                string json = disk.ToJsonString(PanelPaths.Indented).Replace("\r\n", "\n") + "\n";
                // 读取上限按实际文件字节数计算。缩进超限时使用已通过 Normalize 校验的紧凑表示。
                if (Encoding.UTF8.GetByteCount(json) > MaxBytes) json = disk.ToJsonString(PanelPaths.Compact);
                fs.Write(Encoding.UTF8.GetBytes(json));
                fs.Flush(true);
            }
            beforeWrite?.Invoke();
            if (File.Exists(file)) File.Copy(file, file + ".last-good", true);
            File.Move(temp, file, true);
            temp = null;
            return next;
        }
        finally
        {
            if (temp != null) try { File.Delete(temp); } catch { }
            try { Directory.Delete(lockDir, true); } catch { }
        }
    }

    // 面板接口的回复：和原来 node 程序输出的 {ok,value} / {ok:false,status,error} 转成 HTTP 的规则一样
    public static (int status, JsonNode body) Handle(string file, string payload)
    {
        try
        {
            if (!Path.IsPathFullyQualified(file)) throw Failure("统一库路径无效");
            var value = Execute(file, JsonNode.Parse(payload));
            return (200, value);
        }
        catch (ChannelLibraryException e)
        {
            int code = e.Status is 400 or 409 or 413 or 423 ? e.Status : 500;
            return (code, new JsonObject { ["error"] = e.Message });
        }
        catch
        {
            return (500, new JsonObject { ["error"] = "统一通道库保存失败，原数据保留" });
        }
    }
}
