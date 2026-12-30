using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// 客户跟进资料（照 signalwebapp-main/src/contact-store.js 逐条搬，文件格式完全一样，新旧版本可以来回切换）
// 每个联系人一个文件：<目录>\<sha256(联系人标识) 十六进制>.json = {revision, fields, records, updatedAt[, migratedFrom]}
// Node 是单线程；这里网页请求是并行的，读-改-写整个过程加锁
internal sealed class ContactStore
{
    public string Directory { get; }
    readonly object gate = new();
    readonly Dictionary<string, (string Zone, double Revision)> zoneIndex = new();
    readonly Dictionary<string, string> zoneFileNames = new();
    Task zoneLoad;

    internal const int FieldLimit = 2000, RecordLimit = 10000, RecordIdLimit = 100, ContentLimit = 100000;
    internal static readonly string[] FieldNames = { "name", "phone", "job", "platformId", "email", "city", "timezone" };
    static readonly Regex ContactFile = new("^[0-9a-f]{64}\\.json$", RegexOptions.CultureInvariant);

    public ContactStore(string directory) { Directory = directory; }

    // public/contact-identity.js 的 stableContactKey
    public static string StableContactKey(JsonNode contact)
    {
        if (contact is not JsonObject c) return "";
        if (JsCompat.Truthy(c["isGroup"]) && JsCompat.Truthy(c["groupId"])) return "group:" + JsCompat.JsString(c["groupId"]);
        if (JsCompat.Truthy(c["serviceId"])) return "aci:" + JsCompat.JsString(c["serviceId"]);
        return JsCompat.Truthy(c["username"]) ? "user:" + JsCompat.JsLower(JsCompat.JsString(c["username"])) : "";
    }

    void RememberZone(string filename, JsonNode contact)
    {
        if (!JsCompat.IsInteger(contact?["revision"]) || !JsCompat.IsNumber(contact["revision"], out double revision) || revision < 0 || revision > 9007199254740991) return;
        lock (gate)
        {
            if (zoneIndex.TryGetValue(filename, out var old) && old.Revision > revision) return;
            string zone = JsCompat.IsString(contact["fields"]?["timezone"], out string z) ? z : "";
            zoneIndex[filename] = (zone, revision);
        }
    }

    public Task LoadTimeZones()
    {
        lock (gate)
        {
            zoneLoad ??= ReadStoredZones().ContinueWith(t =>
            {
                if (t.IsFaulted) { lock (gate) zoneLoad = null; System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(t.Exception.GetBaseException()).Throw(); }
            }, TaskScheduler.Default);
            return zoneLoad;
        }
    }

    async Task ReadStoredZones()
    {
        string[] files;
        try { files = System.IO.Directory.GetFiles(Directory).Select(Path.GetFileName).ToArray(); }
        catch (DirectoryNotFoundException) { return; }
        var queue = new System.Collections.Concurrent.ConcurrentStack<string>(files.Where(f => ContactFile.IsMatch(f)));
        async Task Read()
        {
            while (queue.TryPop(out string name))
            {
                lock (gate) if (zoneIndex.ContainsKey(name)) continue;
                try { RememberZone(name, JsCompat.Parse(await File.ReadAllTextAsync(Path.Combine(Directory, name), JsCompat.Utf8))); }
                catch { }   // 坏文件在跟进面板里照样报读取错误
            }
        }
        await Task.WhenAll(Enumerable.Range(0, Math.Min(4, queue.Count)).Select(_ => Task.Run(Read)));
    }

    public (string Zone, double Revision)? TimelineZone(JsonNode contact)
    {
        lock (gate)
        {
            if (zoneIndex.Count == 0) return null;
            foreach (string key in new[] { StableContactKey(contact), JsCompat.IsString(contact?["id"], out string id) ? id : null })
            {
                if (string.IsNullOrEmpty(key) || key.Length > 256) continue;
                if (!zoneFileNames.TryGetValue(key, out string file))
                {
                    file = Path.GetFileName(FileFor(key));
                    if (zoneFileNames.Count >= 8192) zoneFileNames.Clear();
                    zoneFileNames[key] = file;
                }
                if (zoneIndex.TryGetValue(file, out var zone)) return zone;
            }
            return null;
        }
    }

    public string Identity()
    {
        System.IO.Directory.CreateDirectory(Directory);
        string f = Path.Combine(Directory, "account-id");
        lock (gate)
        {
            try { return File.ReadAllText(f, JsCompat.Utf8); }
            catch (FileNotFoundException) { }
            string id = Guid.NewGuid().ToString();
            try { using var fs = new FileStream(f, FileMode.CreateNew, FileAccess.Write); fs.Write(JsCompat.Utf8.GetBytes(id)); }
            catch (IOException) when (File.Exists(f)) { return File.ReadAllText(f, JsCompat.Utf8); }
            return id;
        }
    }

    public string FileFor(string id)
    {
        if (string.IsNullOrEmpty(id) || id.Length > 256) throw new BridgeHttpException("联系人标识无效");
        return Path.Combine(Directory, JsCompat.Sha256Hex(id) + ".json");
    }

    static string ReadContactFile(string path)
    {
        string raw = JsCompat.StrictUtf8.GetString(File.ReadAllBytes(path));
        return raw.StartsWith('\ufeff') ? raw[1..] : raw;
    }

    // 旧资料允许缺字段。损坏的记录不能随下一次整表保存被清空，也不能迁移为新主本。
    static bool Valid(JsonNode v)
    {
        if (v is not JsonObject || !JsCompat.IsInteger(v["revision"]) || !JsCompat.IsNumber(v["revision"], out double rev) ||
            rev < 0 || rev > 9007199254740991 || v["fields"] is not JsonObject fields || v["records"] is not JsonArray records) return false;
        foreach (string k in FieldNames)
            if (fields[k] != null && !JsCompat.IsString(fields[k], out _)) return false;
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var row in records)
            if (row is not JsonObject || !JsCompat.IsString(row["id"], out string id) || !ids.Add(id) ||
                !JsCompat.IsString(row["content"], out _) || !JsCompat.IsNumber(row["time"], out double time) || !double.IsFinite(time)) return false;
        return true;
    }

    // 跟进资料以前按 Signal 会话 id 存，现在按联系人的稳定标识存。第一次用时把旧文件复制成新的（旧文件原样留着做备份）
    public void Adopt(string key, string legacyId)
    {
        if (string.IsNullOrEmpty(legacyId) || key == legacyId) return;
        lock (gate)
        {
            string target = FileFor(key);
            if (File.Exists(target)) return;
            string raw;
            try { raw = ReadContactFile(FileFor(legacyId)); }
            catch (FileNotFoundException) { return; }
            catch (DirectoryNotFoundException) { return; }
            catch (System.Text.DecoderFallbackException e) { throw new BridgeHttpException("旧跟进资料无法读取，已阻止迁移", 0, e); }
            JsonNode v;
            try { v = JsCompat.ParseSnapshot(raw); }
            catch (InvalidDataException e) { throw new BridgeHttpException("旧跟进资料无法读取，已阻止迁移", 0, e); }
            if (!Valid(v))
                throw new BridgeHttpException("旧跟进资料无法读取，已阻止迁移");
            System.IO.Directory.CreateDirectory(Directory);
            // {...v, migratedFrom}：原来就有这个键时值换掉、位置不变；没有就加在最后
            var copy = ReplaceKeepingOrder((JsonObject)v, "migratedFrom", legacyId);
            JsCompat.WriteDurable(target, target + "." + Guid.NewGuid() + ".tmp", JsCompat.Utf8.GetBytes(JsCompat.Stringify(copy)), createNew: true);
            RememberZone(Path.GetFileName(target), v);
        }
    }

    static JsonObject ReplaceKeepingOrder(JsonObject src, string key, string value)
    {
        var o = new JsonObject();
        foreach (var kv in src) o[kv.Key] = kv.Key == key ? JsonValue.Create(value) : kv.Value?.DeepClone();
        if (!o.ContainsKey(key)) o[key] = value;
        return o;
    }

    public JsonObject Read(string id)
    {
        lock (gate)
        {
            string raw;
            // Node 版 file(id) 也在 try 里：标识无效时报的是“无法读取”，不是“标识无效”
            try { raw = ReadContactFile(FileFor(id)); }
            catch (FileNotFoundException) { return Empty(); }
            catch (DirectoryNotFoundException) { return Empty(); }
            catch (Exception e) { throw new BridgeHttpException("联系人资料无法读取，已阻止覆盖", 0, e); }
            JsonNode v;
            try { v = JsCompat.ParseSnapshot(raw); } catch (Exception e) { throw new BridgeHttpException("联系人资料无法读取，已阻止覆盖", 0, e); }
            if (!Valid(v)) throw new BridgeHttpException("联系人资料无法读取，已阻止覆盖");
            return (JsonObject)v;
        }
    }

    static JsonObject Empty() => new() { ["revision"] = 0, ["fields"] = new JsonObject(), ["records"] = new JsonArray() };

    // 读写都先锁资料、再锁备注。组合读取不能跨过另一次桌面保存。
    internal JsonObject ReadWithNote(string id, Func<string> readNote)
    {
        lock (gate)
        {
            var result = Read(id);
            result["fields"]["notes"] = readNote();
            return result;
        }
    }

    public JsonObject Write(string id, JsonNode input, Action<Action> withNote = null)
    {
        lock (gate)
        {
            var old = Read(id);
            JsCompat.IsNumber(old["revision"], out double oldRevision);
            if (input == null) throw BridgeHttpException.NullRead("revision");
            // JS 里对数组、字符串、数字取 .revision 都是 undefined：一律当作版本对不上
            var obj = input as JsonObject;
            if (!(JsCompat.IsNumber(obj?["revision"], out double inRevision) && inRevision == oldRevision) || oldRevision >= 9007199254740991)
                throw new BridgeHttpException("资料已被其他页面修改，请重新载入后合并", 409);
            if (obj["fields"] is not JsonObject inputFields) throw new BridgeHttpException("资料字段过长或格式无效");
            var fields = new JsonObject();
            foreach (string k in FieldNames)
            {
                var raw = inputFields[k];
                string v;
                if (raw == null) v = "";
                else if (!JsCompat.IsString(raw, out v) || v.Length > FieldLimit) throw new BridgeHttpException("资料字段过长或格式无效");
                fields[k] = v;
            }
            string tz = (string)fields["timezone"];
            if (tz != "" && !TimeZoneNames.IsValid(tz)) throw new BridgeHttpException("时区无效");
            if (obj["records"] is not JsonArray recs || recs.Count > RecordLimit) throw new BridgeHttpException("跟进记录格式无效或过多");
            var ids = new HashSet<string>(StringComparer.Ordinal);
            var records = new JsonArray();
            foreach (var r in recs)
            {
                if (r == null) throw BridgeHttpException.NullRead("id");
                if (r is not JsonObject ro || !JsCompat.IsString(ro["id"], out string rid) || rid.Length > RecordIdLimit || ids.Contains(rid) ||
                    !JsCompat.IsString(ro["content"], out string content) || content.Length > ContentLimit || !JsCompat.IsNumber(ro["time"], out double time) || !double.IsFinite(time))
                    throw new BridgeHttpException("跟进记录格式无效");
                ids.Add(rid);
                records.Add(new JsonObject { ["id"] = rid, ["content"] = content, ["time"] = time });
            }
            var next = new JsonObject { ["revision"] = oldRevision + 1, ["fields"] = fields, ["records"] = records, ["updatedAt"] = (double)DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
            System.IO.Directory.CreateDirectory(Directory);
            string file = FileFor(id);
            void Commit() => JsCompat.WriteDurable(file, file + "." + Guid.NewGuid() + ".tmp", JsCompat.Utf8.GetBytes(JsCompat.Stringify(next)));
            // 只有资料版本、字段和记录都校验通过，才可以进入备注的提交区。
            if (withNote == null) Commit();
            else withNote(Commit);
            RememberZone(Path.GetFileName(file), next);
            return next;
        }
    }
}
