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

    public static string FileFor(string envKey)
    {
        // 文件名只用环境 key 的哈希（key 里可能有不能当文件名的字符）；文件里另存原 key
        string h = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(envKey))).Substring(0, 24).ToLowerInvariant();
        return Path.Combine(Dir, h + ".json");
    }
    public static bool Exists(string envKey) => all.ContainsKey(envKey) || File.Exists(FileFor(envKey));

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
            catch (Exception e)
            {
                // 文件坏了：先留一份备查（不覆盖），再试上一次保存前的那份（.bak）
                Log.Write("patch store unreadable", envKey, e.Message);
                bool kept = false;
                try { File.Copy(file, file + ".broken-" + DateTime.Now.ToString("yyyyMMddHHmmss"), true); kept = true; } catch { }
                try { root = LoadRoot(file + ".bak", out plain); restored = root != null; }
                catch (Exception e2) { Log.Write("patch store bak unreadable", envKey, e2.Message); }
                if (restored)
                {
                    Log.Write("patch store restored from bak", envKey);
                    // 坏文件已经留了副本：删掉它，下次保存时 .bak 仍是这份完好的（不会被坏文件顶替）
                    if (kept) { try { File.Delete(file); } catch { } }
                }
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
            catch (Exception e) { Log.Write("patch store bak unreadable", envKey, e.Message); }
        }
        if (root != null)
        {
            migrated = J.IsTrue(J.Get(root, "migrated"));
            migrateTries = (int)J.N0(root, "migrateTries");
            migrateVersion = (int)J.N0(root, "migrateVersion");
            if (J.Get(root, "items") is JsonObject items)
                foreach (var (k, v) in items.ToList()) data[k] = v?.DeepClone();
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

    // 读一个补丁数据文件：加密的先解密；空文件 / 全 0 字节 / 不是完整 JSON 都按坏文件抛出
    static JsonObject LoadRoot(string f, out bool plain)
    {
        plain = false;
        if (!File.Exists(f)) return null;
        return JsonNode.Parse(SecureFile.ReadText(f, out plain)) as JsonObject ?? throw new IOException("不是有效的补丁数据");
    }

    internal const string HanKey = "bt:hanMode:v1";
    readonly SemaphoreSlim hanLock = new(1,1);
    JsonObject stagedHan;
    internal static JsonObject MergeHan(JsonObject previous,string host,bool enable)
    {
        var next=previous?.DeepClone() as JsonObject ?? new JsonObject();
        if(enable)next[host]=true;else next.Remove(host);
        return next;
    }
    internal async Task SetHan(string host,bool enable,Func<bool> current,Func<JsonObject,Task<bool>> deliver)
    {
        if(host==null||!await hanLock.WaitAsync(TimeSpan.FromSeconds(8)))throw new IOException("中文保护设置繁忙，请重试。");
        try{
            if(!current()||!all.TryGetValue(key,out var live)||live!=this)throw new IOException("页面已切换，请重试。");
            var previous=data[HanKey] as JsonObject;
            var requested=MergeHan(previous,host,enable);
            // Readers keep the committed value while the encrypted snapshot is in flight.
            bool wasEnabled = previous?[host] is JsonValue flag && flag.TryGetValue<bool>(out var on) && on;
            stagedHan=MergeHan(previous,host,wasEnabled);
            try{
                var changes=Set(new JsonObject{[HanKey]=requested});
                if(!await ConfirmSaved()||!current())throw new IOException("中文保护未保存，请重试。");
                stagedHan=null;
                if(!await deliver(changes))throw new IOException("中文保护未完全同步，请重试。");
            }catch{
                if(all.TryGetValue(key,out live)&&live==this){
                    try {
                        var safe=Set(new JsonObject{[HanKey]=MergeHan(data[HanKey] as JsonObject,host,wasEnabled)});
                        stagedHan=null;
                        var saved=ConfirmSaved();
                        try { await deliver(safe); } catch(Exception e) { Log.Write("han rollback delivery",e.Message); }
                    if (!await saved) Log.Write("han rollback save failed", key);
                    } catch(Exception e) { Log.Write("han rollback",e.Message); }
                }
                throw;
            }finally{stagedHan=null;}
        }finally{hanLock.Release();}
    }

    public JsonObject Get(bool allKeys, IEnumerable<string> keys)
    {
        var o = new JsonObject();
        foreach (var k in allKeys ? data.Select(p => p.Key).ToList() : keys)
            if (k != null && data.TryGetPropertyValue(k, out var v) && !o.ContainsKey(k)) o[k] = (k==HanKey && stagedHan!=null ? stagedHan : v)?.DeepClone();
        return o;
    }
    public List<string> Keys() => data.Select(p => p.Key).ToList();
    public long Bytes(IEnumerable<string> keys) =>
        (keys == null ? data.Select(p => p.Key) : keys).Sum(k => data.TryGetPropertyValue(k, out var v) ? (long)k.Length + (v?.ToJsonString().Length ?? 4) : 0);

    // 返回 chrome.storage.onChanged 的格式：{ key: { oldValue, newValue } }
    public JsonObject Set(JsonObject items)
    {
        var changes = new JsonObject();
        foreach (var (k, v) in items.ToList())
        {
            if (string.IsNullOrEmpty(k)) continue;
            var ch = new JsonObject();
            if (data.TryGetPropertyValue(k, out var old)) ch["oldValue"] = old?.DeepClone();
            ch["newValue"] = v?.DeepClone();
            data[k] = v?.DeepClone();
            changes[k] = ch;
        }
        if (changes.Count > 0) Dirty();
        return changes;
    }
    public JsonObject Remove(IEnumerable<string> keys)
    {
        var changes = new JsonObject();
        foreach (var k in keys)
            if (k != null && data.TryGetPropertyValue(k, out var old)) { changes[k] = new JsonObject { ["oldValue"] = old?.DeepClone() }; data.Remove(k); }
        if (changes.Count > 0) Dirty();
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
            if (k == crmKey && v is JsonObject oldCrm && data.TryGetPropertyValue(k, out var cur) && cur is JsonObject newCrm)
            {
                var merged = (JsonObject)oldCrm.DeepClone();
                foreach (var (ck, cv) in newCrm.ToList()) merged[ck] = cv?.DeepClone();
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
                if (LoadRoot(f, out _) is JsonObject root && J.Get(root, "items") is JsonObject items)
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
                try { if (LoadRoot(f, out _) is JsonObject root && J.Str(J.Get(root, "key")) is string k && k.Length > 0) keys.Add(k); }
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
