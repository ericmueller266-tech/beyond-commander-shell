using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell;

// 补丁的数据（原来存在每个浏览器环境的扩展存储 chrome.storage.local 里）：翻译设置、API Key、客户跟进、缓存……
// 现在由指挥舱按环境分文件保存：<程序目录>\patch-data\<环境>.json（用 Windows DPAPI 加密，见 SecureFile）。只在界面线程里用。
internal sealed class PatchStore
{
    public readonly string key, file;
    readonly JsonObject data;
    JsTimer saveTimer;
    readonly DurableFile.PendingWrites pending = new();
    public bool migrated;          // 旧扩展里的数据已经搬过来了（或者确认没有可搬的）
    public int migrateVersion;     // 2 = 用“打开扩展页面读存储”的方式搬过（build-80 只问扩展后台，后台睡着就当成没有数据，误标“已搬完”）
    public int migrateTries;       // 读不到旧扩展的次数（读不到时先注入保护，下次启动再试；试满几次就不再试）

    static readonly Dictionary<string, PatchStore> all = new();
    public static string Dir => Path.Combine(Paths.ROOT, "patch-data");

    const int HashLength = 24;
    public static string FileFor(string envKey)
    {
        // 文件名只用环境 key 的哈希（key 里可能有不能当文件名的字符）；文件里另存原 key
        string h = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(envKey))).Substring(0, HashLength).ToLowerInvariant();
        return Path.Combine(Dir, h + ".json");
    }
    public static bool Exists(string envKey)
    {
        if (all.ContainsKey(envKey)) return true;
        var file = FileFor(envKey);
        return File.Exists(file) || File.Exists(file + ".bak");
    }

    public static PatchStore For(string envKey)
    {
        if (all.TryGetValue(envKey, out var s)) return s;
        s = new PatchStore(envKey);
        all[envKey] = s;
        return s;
    }

    PatchStore(string envKey)
    {
        key = envKey; file = FileFor(envKey);
        data = new JsonObject();
        bool plain = false, restored = false;
        JsonObject root = null;
        if (File.Exists(file))
        {
            try { root = LoadRoot(file, out plain); }
            catch (Exception e) when (SecureFile.IsContentError(e))
            {
                Log.Write("patch store unreadable", envKey, e.GetType().Name);
                try { root = LoadRoot(file + ".bak", out plain); restored = root != null; }
                catch (Exception e2) when (SecureFile.IsContentError(e2))
                {
                    Log.Write("patch store bak unreadable", envKey, e2.GetType().Name);
                }
                // 移开损坏的主文件，避免下次保存覆盖可用的备份。移不开时不允许从旧资料继续写。
                File.Move(file, file + ".broken-" + Guid.NewGuid().ToString("N"));
                if (restored) Log.Write("patch store restored from bak", envKey);
                else if (!envKey.EndsWith("#bubbles", StringComparison.Ordinal))
                {
                    string msg = e is SecureFile.UnreadableException
                        ? "这个浏览器的翻译设置和客户跟进是在别的电脑或别的 Windows 账号上加密保存的，这里解不开，已重新开始（原文件已留存）。换电脑请用“资料与备份”页导出、再导入。"
                        : "这个浏览器的翻译设置和客户跟进文件损坏了（多半是断电或强制关机），已重新开始（原文件已留存）。可以在设置里点“从备份恢复…”找回最近的自动备份。";
                    Js.SetTimeout(() => Core.toast(msg, "warn"), 0);
                }
            }
        }
        else if (File.Exists(file + ".bak"))
        {
            try { root = LoadRoot(file + ".bak", out plain); restored = root != null; }
            catch (Exception e) when (SecureFile.IsContentError(e)) { Log.Write("patch store bak unreadable", envKey, e.GetType().Name); }
        }
        if (root != null)
        {
            migrated = J.IsTrue(J.Get(root, "migrated"));
            migrateTries = (int)J.N0(root, "migrateTries");
            migrateVersion = (int)J.N0(root, "migrateVersion");
            if (J.Get(root, "items") is JsonObject items)
                foreach (var (k, v) in items.ToList())
                    if (k != RetiredHanMode) data[k] = v?.DeepClone();
        }
        if (envKey.EndsWith("#bubbles", StringComparison.Ordinal)) IndexLegacyBubbles(data);
        if (plain) Log.Write("patch store encrypt legacy", envKey);
        if (plain || restored) Dirty();   // 旧版明文 / 从 .bak 恢复的：马上按新格式写一份
    }

    // build-599 included target, channel signature and context length in each key.
    // Preserve the raw JS escaping and origin. An explicit v2 refresh always wins.
    internal static void IndexLegacyBubbles(JsonObject data)
    {
        foreach (var (key, value) in data.ToList())
        {
            int start = key.IndexOf('\n') + 1;
            if (start == 0 || !key.AsSpan(start).StartsWith("[\"message-v1\",")) continue;
            try
            {
                using var doc = System.Text.Json.JsonDocument.Parse(key[start..]);
                var row = doc.RootElement;
                if (row.GetArrayLength() != 8 || row[1].ValueKind != System.Text.Json.JsonValueKind.String ||
                    string.IsNullOrEmpty(row[1].GetString())) continue;
                var stable = key[..start] + "[\"message-v2\"," + string.Join(",",
                    new[] { 1, 2, 3, 5 }.Select(i => row[i].GetRawText())) + "]";
                if (!data.ContainsKey(stable)) data[stable] = value?.DeepClone();
            }
            catch (System.Text.Json.JsonException) { }
        }
    }

    internal static void ValidateSnapshot(JsonObject root, string file)
    {
        J.Materialize(root);
        ValidateOwner(root, file);
    }

    static void ValidateOwner(JsonObject root, string file)
    {
        // 旧版备份还可能包含未按环境命名的普通 JSON。仅对使用环境哈希的文件强制核对归属。
        var name = Path.GetFileName(file);
        if (name.EndsWith(".bak", StringComparison.OrdinalIgnoreCase)) name = Path.GetFileNameWithoutExtension(name);
        if (name.Length == HashLength + ".json".Length && name.EndsWith(".json", StringComparison.OrdinalIgnoreCase) &&
            name.AsSpan(0, HashLength).IndexOfAnyExcept("0123456789abcdefABCDEF") < 0)
        {
            if (root["items"] is not JsonObject || root["key"] is not JsonValue value ||
                !value.TryGetValue<string>(out var owner) || string.IsNullOrEmpty(owner) ||
                !name.Equals(Path.GetFileName(FileFor(owner)), StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("窗口资料格式或所属环境不匹配");
        }
    }

    static JsonObject LoadRoot(string f, out bool plain, bool scan = false)
    {
        plain = false;
        if (!File.Exists(f)) return null;
        var root = JsonNode.Parse(SecureFile.ReadText(f, out plain)) as JsonObject ?? throw new InvalidDataException("不是有效的补丁数据");
        // 枚举其他窗口时不展开每一条历史消息。正式载入或恢复前才完整验证。
        if (scan) ValidateOwner(root, f);
        else ValidateSnapshot(root, f);
        return root;
    }

    // 旧版按站点放行中文的偏好不再生效，恢复备份或迁移旧扩展也不能把它带回页面。
    const string RetiredHanMode = "bt:hanMode:v1";

    public JsonObject Get(bool allKeys, IEnumerable<string> keys)
    {
        var o = new JsonObject();
        foreach (var k in allKeys ? data.Select(p => p.Key).ToList() : keys)
            if (k != null && data.TryGetPropertyValue(k, out var v) && !o.ContainsKey(k)) o[k] = v?.DeepClone();
        return o;
    }
    // 仅在界面线程调用。并发打开的各个网页必须在第一次异步写盘前就能读到同一个标识。
    internal const string ProfileKey = "bt:chrome:profile-id";
    internal string GetOrCreateProfile()
    {
        if (data[ProfileKey] is JsonNode existing)
        {
            if (existing is not JsonValue value || !value.TryGetValue<string>(out var id))
                throw new InvalidDataException("分身标识无效，已保留原设置。");
            if (!string.IsNullOrEmpty(id)) return id;
        }
        string created = Guid.NewGuid().ToString("D");
        Set(new JsonObject { [ProfileKey] = created });
        return created;
    }

    public List<string> Keys() => data.Select(p => p.Key).ToList();
    public long Bytes(IEnumerable<string> keys) =>
        (keys == null ? data.Select(p => p.Key) : keys).Sum(k => data.TryGetPropertyValue(k, out var v) ? (long)k.Length + (v?.ToJsonString().Length ?? 4) : 0);

    // 注入后台每个页面各有一份队列。环境内的版本号在 UI 线程上随客户表一起更新，
    // 不随数据持久化，重开环境后旧页面持有的快照也不能写回。
    internal string CrmRevision { get; private set; } = Guid.NewGuid().ToString("N");
    // 学习编号和人工修改客户资料互不打断。每次只允许从同一版编号表追加。
    internal const string AliasKey = "bt:wa-lid-alias";
    internal string AliasRevision { get; private set; } = Guid.NewGuid().ToString("N");
    // 资料包会同时改写客户和站点设置。单独保存跟进时，其他页面切换语言不应造成冲突。
    string settingsRevision = Guid.NewGuid().ToString("N");
    internal string PackRevision => CrmRevision + "." + settingsRevision;
    void Changed(JsonObject changes)
    {
        if (changes.Count == 0) return;
        if (changes.ContainsKey(Core.CRM_DATA_KEY) || changes.ContainsKey("bt:crm:trash") || changes.ContainsKey("bt:data:before-import"))
            CrmRevision = Guid.NewGuid().ToString("N");
        if (changes.ContainsKey(AliasKey)) AliasRevision = Guid.NewGuid().ToString("N");
        if (changes.Any(item => item.Key.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal)))
            settingsRevision = Guid.NewGuid().ToString("N");
        Dirty();
    }

    // 返回 chrome.storage.onChanged 的格式：{ key: { oldValue, newValue } }
    public JsonObject Set(JsonObject items, string crmRevision = null, string[] remove = null)
    {
        // applyPack 的导入和撤销总会一并提交清理列表，导入时列表为空。
        string expected = remove != null ? PackRevision : items.Count == 1 && items.ContainsKey(AliasKey) ? AliasRevision : CrmRevision;
        if (crmRevision != null && crmRevision != expected)
            throw new InvalidOperationException(remove == null ? "其他页面刚修改了客户资料，请重新核对后重试。" :
                "其他页面刚修改了客户资料或翻译设置，请重新核对后重试。");
        // 仅同一份资料包快照能在恢复内容的同时清理撤销点和新增站点。
        if (remove != null && (crmRevision == null || remove.Any(k => string.IsNullOrEmpty(k) || items.ContainsKey(k) ||
            (k != "bt:data:before-import" && !k.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal)))))
            throw new InvalidDataException("撤销请求包含无效设置");
        var changes = new JsonObject();
        foreach (var (k, v) in items.ToList())
        {
            if (string.IsNullOrEmpty(k) || k == RetiredHanMode) continue;
            var ch = new JsonObject();
            if (data.TryGetPropertyValue(k, out var old)) ch["oldValue"] = old?.DeepClone();
            ch["newValue"] = v?.DeepClone();
            data[k] = v?.DeepClone();
            changes[k] = ch;
        }
        if (remove != null) RemoveInto(remove, changes);
        Changed(changes);
        return changes;
    }
    void RemoveInto(IEnumerable<string> keys, JsonObject changes)
    {
        foreach (var k in keys)
            if (k != null && data.TryGetPropertyValue(k, out var old))
            {
                changes[k] = new JsonObject { ["oldValue"] = old?.DeepClone() };
                data.Remove(k);
            }
    }
    public JsonObject Remove(IEnumerable<string> keys)
    {
        var changes = new JsonObject();
        RemoveInto(keys, changes);
        Changed(changes);
        return changes;
    }
    public JsonObject Clear() => Remove(Keys());
    // 旧扩展的数据补进来：注入版这段时间里已经写过的键以注入版为准，只补没有的
    public JsonObject SetMissing(JsonObject items)
    {
        var add = new JsonObject();
        foreach (var (k, v) in items.ToList()) if (!data.ContainsKey(k)) add[k] = v?.DeepClone();
        return add.Count > 0 ? Set(add) : new JsonObject();
    }
    public void Touch() => Dirty();
    // 旧扩展里的数据搬进来：旧数据为准（用户原来的翻译设置、API Key），只有客户跟进按客户合并（新版里新记的客户保留）
    public JsonObject MergeLegacy(JsonObject items, string crmKey)
    {
        var put = new JsonObject();
        foreach (var (k, v) in items.ToList())
        {
            if (k == crmKey)
            {
                Core.ValidateCrmTable(v);
                var merged = v.DeepClone().AsObject();
                if (data.TryGetPropertyValue(k, out var cur))
                {
                    Core.ValidateCrmTable(cur);
                    // 临时启用注入期间可能已在同一客户下添加记录。与首次同步一样保留两边的跟进及冲突。
                    foreach (var (id, contact) in cur.AsObject())
                        merged[id] = merged.TryGetPropertyValue(id, out var old)
                            ? Core.crmUnion(contact, old) : contact.DeepClone();
                }
                put[k] = merged;
            }
            else put[k] = v?.DeepClone();
        }
        return put.Count > 0 ? Set(put) : new JsonObject();
    }

    public const int MIGRATE_VERSION = 2;
    public bool Migrated => migrated && migrateVersion >= MIGRATE_VERSION;
    public void MarkMigrated() { migrated = true; migrateVersion = MIGRATE_VERSION; Dirty(); }

    void Dirty()
    {
        retries=0;
        if (Core.quitting) { Save(true); return; }   // 退出过程中：马上写，不留到之后（恢复备份是最后一步）
        if (saveTimer != null) return;
        saveTimer = Js.SetTimeout(() => { saveTimer = null; Save(); }, 1500);
    }

    // 只读：所有环境里以 prefix 开头的条目（AI 排查用来找翻译里已保存的 API 密钥）。
    // 已打开的环境用内存里的最新数据；没打开的直接读文件，读不了就跳过，不登记、不写盘。只在界面线程里用。
    public static List<JsonNode> ReadAll(string prefix)
    {
        var found = new List<JsonNode>();
        var loadedFiles = new HashSet<string>(all.Values.Select(s => s.file), StringComparer.OrdinalIgnoreCase);
        foreach (var s in all.Values)
            foreach (var (k, v) in s.data)
                if (k.StartsWith(prefix, StringComparison.Ordinal) && v != null) found.Add(v.DeepClone());
        if (!Directory.Exists(Dir)) return found;
        foreach (var f in Directory.EnumerateFiles(Dir, "*.json"))
        {
            if (loadedFiles.Contains(f)) continue;
            try
            {
                if (LoadRoot(f, out _, scan:true) is JsonObject root && J.Get(root, "items") is JsonObject items)
                    foreach (var (k, v) in items)
                        if (k.StartsWith(prefix, StringComparison.Ordinal) && v != null) found.Add(v.DeepClone());
            }
            catch { }
        }
        return found;
    }

    // 所有有补丁数据的环境（已打开的 + 磁盘上的文件里记着的原 key），不含气泡历史
    public static List<string> EnvKeys()
    {
        var keys = new HashSet<string>(all.Keys, StringComparer.Ordinal);
        if (Directory.Exists(Dir))
            foreach (var f in Directory.EnumerateFiles(Dir, "*.json"))
            {
                try { if (LoadRoot(f, out _, scan:true) is JsonObject root && J.Str(J.Get(root, "key")) is string k && k.Length > 0) keys.Add(k); }
                catch { }
            }
        return keys.Where(k => !k.Contains('#')).ToList();
    }

    // 谷歌分身被删除：它的补丁数据一起永久删除
    public static void Delete(string envKey)
    {
        foreach (var k in new[] { envKey, envKey + "#bubbles" })
        {
            if (all.Remove(k, out var s))
            {
                if (s.saveTimer != null) { Js.ClearTimeout(s.saveTimer); s.saveTimer = null; }
                s.pending.Cancel();
            }
            string f = FileFor(k);
            try
            {
                foreach (var p in new[] { f, f + ".tmp", f + ".bak" }) File.Delete(p);
                if (Directory.Exists(Dir)) foreach (var p in Directory.EnumerateFiles(Dir, Path.GetFileName(f) + ".broken-*")) File.Delete(p);
            }
            catch (Exception e) { Log.Write("patch store delete failed", k, e.Message); }
        }
    }

    // 序列化在界面线程（数据只在这里改），写盘放到后台线程；同一个文件的写盘按顺序排队
    Task<bool> writing = Task.FromResult(true);
    bool serializationFailed;
    // Only the most recent snapshot may schedule another save. Never replay stale bytes.
    int retries;
    internal async Task<bool> ConfirmSaved()
    {
        if(saveTimer!=null||serializationFailed||writing.IsCompleted&&!writing.IsCompletedSuccessfully||
           writing.IsCompletedSuccessfully&&!writing.Result){
            if(saveTimer!=null)Js.ClearTimeout(saveTimer);
            saveTimer=null;
            Save();
        }
        if(serializationFailed)return false;
        try{return await writing.WaitAsync(TimeSpan.FromSeconds(12));}
        catch(Exception){return false;}
    }
    void RetryLatest(Task<bool> snapshot)
    {
        if(Core.quitting||snapshot!=writing||saveTimer!=null||!all.TryGetValue(key,out var current)||current!=this)return;
        if(snapshot.IsCompletedSuccessfully&&snapshot.Result){retries=0;return;}
        if(retries>=3)return;
        var delay=2000<<retries++;
        saveTimer=Js.SetTimeout(()=>{saveTimer=null;Save();},delay);
    }
    public void Save(bool wait = false)
    {
        string json;
        try
        {
            var head = new JsonObject { ["key"] = key, ["migrated"] = migrated, ["migrateTries"] = migrateTries, ["migrateVersion"] = migrateVersion, ["savedAt"] = Js.IsoNow() }.ToJsonString();
            json = head.Substring(0, head.Length - 1) + ",\"items\":" + data.ToJsonString() + "}";   // 不复制整份数据（缓存多了会有好几 MB）
        }
        catch (Exception e) { serializationFailed = true; Log.Write("patch store save failed", key, e.Message); return; }
        serializationFailed = false;
        string target = file, k = key;
        writing = writing.ContinueWith(_ =>
        {
            try
            {
                // 加密放在后台线程（几 MB 也只要几毫秒）；真正落盘后再替换，旧的一份留成 .bak（见 DurableFile）
                pending.Write(target, SecureFile.Protect(json));
                return true;
            }
            catch (Exception e) { Log.Write("patch store save failed", k, e.Message); return false; }
        }, TaskScheduler.Default);
        _ = writing.ContinueWith(t=>Js.Post(()=>RetryLatest(t)),TaskScheduler.Default);
        if (wait)
        {
            try { if (!writing.Wait(5000)) Log.Write("patch store save timeout", key); }
            catch (Exception e) { Log.Write("patch store wait failed", key, e.Message); }
        }
    }


    // 旧版明文的补丁数据文件就地改成加密的（还没打开过的环境；打开过的在读入时已经改存）
    public static int EncryptLegacyFiles()
    {
        int n = 0;
        try
        {
            if (!Directory.Exists(Dir)) return 0;
            var loaded = new HashSet<string>(all.Values.Select(s => s.file), StringComparer.OrdinalIgnoreCase);
            foreach (var f in Directory.EnumerateFiles(Dir, "*.json"))
            {
                if (loaded.Contains(f)) continue;
                try
                {
                    var raw = File.ReadAllBytes(f);
                    if (DurableFile.IsBlank(raw) || SecureFile.IsProtected(raw)) continue;   // 坏文件不动（打开时再按坏文件处理）
                    string text = SecureFile.Decode(raw, out _);
                    JsonNode.Parse(text);   // 不是完整的 JSON 就不动它（读入时会按损坏处理）
                    DurableFile.Write(f, SecureFile.Protect(text));
                    n++;
                }
                catch (Exception e) { Log.Write("patch store encrypt failed", Path.GetFileName(f), e.Message); }
            }
        }
        catch { }
        return n;
    }

    static Task<bool>[] QueueWrites()
    {
        var writes = new List<Task<bool>>();
        foreach (var store in all.Values)
        {
            if (store.saveTimer != null || store.serializationFailed || (store.writing.IsCompleted && (!store.writing.IsCompletedSuccessfully || !store.writing.Result)))
            {
                if (store.saveTimer != null) Js.ClearTimeout(store.saveTimer);
                store.saveTimer = null;
                store.Save();
            }
            if (store.serializationFailed) writes.Add(Task.FromResult(false));
            writes.Add(store.writing);
        }
        return writes.ToArray();
    }

    public static async Task<bool> FlushForBackup()
    {
        try { return (await Task.WhenAll(QueueWrites()).WaitAsync(TimeSpan.FromSeconds(15)).ConfigureAwait(false)).All(saved => saved); }
        catch (Exception e) { Log.Write("patch backup flush failed", e.GetType().Name); return false; }
    }

    // 最后一次检查必须在界面线程上同步完成。写入任务使用后台调度器，不依赖界面线程。
    // 所有文件共享等待上限，任何一个失败、超时或仍未序列化都禁止开始恢复。
    public static bool FlushAll(int timeoutMs = 5000)
    {
        try
        {
            var writes = Task.WhenAll(QueueWrites());
            return writes.Wait(timeoutMs) && writes.Result.All(saved => saved);
        }
        catch (Exception e) { Log.Write("patch shutdown flush failed", e.GetType().Name); return false; }
    }
}
