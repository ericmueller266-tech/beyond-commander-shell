using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 客户跟进按浏览器保存同步基线。只将已确认的本地变更合入 crm-hub.json。
internal static partial class Core
{
    internal const string CRM_DATA_KEY = "gm:crm:wa-crm-data";
    static string crmHubPath() => Path.Combine(ROOT, "crm-hub.json");
    static readonly string[] CRM_FIELDS = { "name", "phone", "job", "platformId", "email", "notes", "timezone", "city", "siteLabel" };
    static bool crmObj(JsonNode v) => v is JsonObject;
    static string crmKey(JsonNode v) => v == null ? "null" : v.ToJsonString(J.Opts);
    static bool crmEq(JsonNode a, JsonNode b) => crmKey(a) == crmKey(b);

    static string jsStr(JsonNode v) => v == null ? "" : (J.Str(v) ?? "");   // String(x ?? '')

    // 旧记录没有显式编号时，校验和三方合并必须使用与 bt-store.js 相同的派生编号。
    static bool TryCrmRecord(JsonNode row, out string id, out double time, out string content)
    {
        id = content = null;
        time = 0;
        if (row is not JsonObject record || !J.IsStr(record["content"])) return false;
        content = J.Str(record["content"]);
        if (string.IsNullOrWhiteSpace(content)) return false;
        var stamp = record["time"];
        if (J.IsNum(stamp) && double.IsFinite(J.Num(stamp))) time = J.Num(stamp);
        id = J.Truthy(record["id"]) ? J.Str(record["id"]) : $"{Js.Num(time)}:{content.Length}:{Js.Slice(content, 0, 24)}";
        return true;
    }

    // 和补丁里 bt-store.js 的 contact() 一样的规整，两边比较才对得上
    static JsonObject crmNorm(JsonNode v)
    {
        var src = crmObj(v) ? v : new JsonObject();
        var output = new JsonObject { ["records"] = new JsonArray() };
        foreach (var k in CRM_FIELDS) output[k] = jsStr(J.Get(src, k));
        // 键的顺序跟 JS 一样：records 在最前，然后是各字段
        var seen = new HashSet<string>();
        var recs = new List<JsonObject>();
        foreach (var r in J.Items(J.Get(src, "records")))
        {
            if (!TryCrmRecord(r, out string id, out double time, out string content) || !seen.Add(id)) continue;
            var rec = new JsonObject { ["id"] = id, ["time"] = time, ["content"] = content };
            var ea = J.Get(r, "editedAt");
            if (J.IsNum(ea) && double.IsFinite(J.Num(ea))) rec["editedAt"] = J.Num(ea);
            recs.Add(rec);
        }
        // sort((a, b) => b.time - a.time)：稳定排序
        var sorted = recs.Select((r, i) => (r, i)).OrderByDescending(x => J.Num(x.r["time"])).ThenBy(x => x.i).Select(x => x.r).ToList();
        output["records"] = new JsonArray(sorted.Cast<JsonNode>().ToArray());
        return output;
    }

    // 冲突就当一条普通跟进记录存着，旧版补丁和导出也能看到
    static void crmConflict(JsonObject contact, string kind, string field, JsonArray variants)
    {
        string content = new JsonObject { ["kind"] = kind, ["field"] = field, ["variants"] = variants }.ToJsonString(J.Opts);
        ulong hash = 0xcbf29ce484222325UL;
        foreach (var r in content.EnumerateRunes()) hash = unchecked((hash ^ (ulong)r.Value) * 0x100000001b3UL);
        string id = "sync-conflict:" + hash.ToString("x");
        var records = contact["records"] as JsonArray;
        if (!records.Any(r => J.Str(J.Get(r, "id")) == id)) records.Insert(0, new JsonObject { ["id"] = id, ["time"] = (double)Now, ["content"] = content });
    }

    static JsonArray Arr(params JsonNode[] items) => new JsonArray(items.Select(x => x?.DeepClone()).ToArray());

    static JsonObject crmApply3(JsonNode h, JsonNode b, JsonNode c)
    {
        JsonObject output = crmNorm(h), bse = crmNorm(b), cur = crmNorm(c);
        foreach (var key in CRM_FIELDS)
        {
            string cv = J.Str(cur[key]), bv = J.Str(bse[key]), ov = J.Str(output[key]);
            if (cv == bv || ov == cv) continue;
            if (ov != bv) crmConflict(output, "field", key, Arr(ov, cv));
            else output[key] = cv;
        }
        Dictionary<string, JsonNode> records(JsonObject x) { var m = new Dictionary<string, JsonNode>(); foreach (var r in (JsonArray)x["records"]) { string id = J.Str(r["id"]); m[id] = r; } return m; }
        var liveOrder = ((JsonArray)output["records"]).Select(r => J.Str(r["id"])).ToList();
        var live = records(output); var before = records(bse); var after = records(cur);
        var conflicts = new List<(string id, JsonArray versions)>();
        var allIds = before.Keys.Concat(after.Keys).Distinct().ToList();
        foreach (var id in allIds)
        {
            before.TryGetValue(id, out var was); after.TryGetValue(id, out var incoming); live.TryGetValue(id, out var existing);
            if (crmEq(was, incoming) || crmEq(existing, incoming)) continue;
            if (crmEq(existing, was))
            {
                if (incoming != null) { if (!live.ContainsKey(id)) liveOrder.Add(id); live[id] = incoming; }
                else { live.Remove(id); liveOrder.Remove(id); }
            }
            else
            {
                if (existing == null && incoming != null) { liveOrder.Add(id); live[id] = incoming; }
                conflicts.Add((id, Arr(existing != null ? J.Get(existing, "content") : null, incoming != null ? J.Get(incoming, "content") : null)));
            }
        }
        output["records"] = new JsonArray(liveOrder.Where(live.ContainsKey).Select(id => live[id].DeepClone()).ToArray());
        foreach (var (id, versions) in conflicts) crmConflict(output, "record", id, versions);
        return crmNorm(output);
    }

    internal static JsonObject crmUnion(JsonNode h, JsonNode c) => crmApply3(h, new JsonObject(), c);

    // 一个浏览器的改动并进中转：base = 上次同步完它应有的样子，cur = 现在读到的；first = 第一次同步（只合并，不删）
    static bool crmMergeBrowser(JsonObject hub, JsonObject bse, JsonObject cur, bool first)
    {
        bool changed = false;
        foreach (var k in bse.Select(x => x.Key).Concat(cur.Select(x => x.Key)).Distinct().ToList())
        {
            JsonObject b = J.Truthy(J.Get(bse, k)) ? crmNorm(J.Get(bse, k)) : null, c = J.Truthy(J.Get(cur, k)) ? crmNorm(J.Get(cur, k)) : null;
            if (!first && crmEq(b, c)) continue;
            JsonObject h = J.Truthy(J.Get(hub, k)) ? crmNorm(J.Get(hub, k)) : null; JsonObject next;
            if (first) next = c != null ? (h != null ? crmUnion(h, c) : c) : h;
            else if (c == null)
            {
                next = h == null || crmEq(h, b) ? null : crmNorm(h);
                if (next != null) crmConflict(next, "delete", "", new JsonArray());
            }                                                   // 这个浏览器里删掉了这个客户
            else if (b == null) next = h != null ? crmUnion(h, c) : c;   // 新加的
            else
            {
                next = h != null ? crmApply3(h, b, c) : crmNorm(c);
                if (h == null) crmConflict(next, "delete", "", new JsonArray());
            }                                                   // 改过的
            if (crmEq(next, h)) continue;
            if (next != null) hub[k] = next; else hub.Remove(k);
            changed = true;
        }
        return changed;
    }

    sealed class CrmSyncState
    {
        public CrmBaselines baselines;
        public readonly CrmWriter writer = new();
        public JsonObject hub; public bool busy; public int saveFailures; public double nextSaveAt;
        public Dictionary<string, string> sig = new(); public Dictionary<string, double> pushed = new(); public HashSet<string> loggedErr = new();
    }
    static readonly CrmSyncState crmSync = new();

    static JsonObject crmHub()
    {
        if (crmSync.hub != null) return crmSync.hub;
        var loaded = ReadCrmHub(crmHubPath(), out bool dirty);
        var baselines = new CrmBaselines(loaded["bases"].AsObject());
        loaded.Remove("bases");
        // A leaf JsonElement can retain the entire source document with every
        // browser's old snapshot. Detach the smaller live table at load time.
        var hub = JsonNode.Parse(loaded.ToJsonString(J.Opts)).AsObject();
        crmSync.baselines = baselines;
        crmSync.writer.Dirty = dirty;
        return crmSync.hub = hub;
    }

    // 规整会过滤无效行及重复编号。必须在改动第一位客户前核对整份快照，
    // 否则一条坏记录就可能被当成用户在另一窗口删除的跟进。
    internal static void ValidateCrmTable(JsonNode table)
    {
        if (table is not JsonObject contacts) throw new InvalidDataException("客户资料格式异常");
        foreach (var (_, value) in contacts) ValidateCrmContact(value);
    }

    static void ValidateCrmContact(JsonNode value)
    {
        if (value is not JsonObject contact) throw new InvalidDataException("客户资料格式异常");
        if (!contact.TryGetPropertyValue("records", out var list)) return;
        if (list is not JsonArray rows) throw new InvalidDataException("跟进记录格式异常");
        if (rows.Count == 0) return;
        var seen = new HashSet<string>();
        foreach (var row in rows)
            if (!TryCrmRecord(row, out string id, out _, out _) || id.Length is 0 or >= 100000 ||
                id is "__proto__" or "prototype" or "constructor" || !seen.Add(id))
                throw new InvalidDataException("客户资料中有无效或重复的跟进记录");
    }

    static JsonObject ReadCrmHub(string main, out bool dirty)
    {
        JsonObject h = null; bool plain = false, fromBak = false, badMain = false;
        foreach (var f in new[] { main, main + ".bak" })
        {
            if (!File.Exists(f)) continue;
            try
            {
                var v = JsonNode.Parse(SecureFile.ReadText(f, out plain));
                J.Materialize(v);
                ValidateCrmTable(J.Get(v, "contacts"));
                h = (JsonObject)v; fromBak = f != main; break;
            }
            catch (Exception e) when (SecureFile.IsContentError(e))
            {
                log("crm hub unreadable", Path.GetFileName(f), e.GetType().Name);
                if (f == main) badMain = true;
                else File.Copy(f, f + ".broken-" + Guid.NewGuid().ToString("N"));
            }
        }
        // 保留损坏原件，不能让下次写入把可用的 .bak 换成坏文件。
        if (badMain) File.Move(main, main + ".broken-" + Guid.NewGuid().ToString("N"));
        if (fromBak) log("crm hub restored from bak");
        dirty = h != null && (fromBak || plain);
        if (h != null && plain) log("crm hub encrypt legacy");   // 旧版明文：下次保存时改成加密
        h ??= new JsonObject { ["v"] = 1, ["rev"] = 0, ["contacts"] = new JsonObject(), ["bases"] = new JsonObject() };
        if (!crmObj(J.Get(h, "bases"))) h["bases"] = new JsonObject();
        // 损坏的比对依据经规整后可能恰好等于主表，不能据此确认删除。
        // 只让受影响的窗口重新做首次合并，保留最新主表及其他窗口的删除语义。
        var bases = h["bases"].AsObject();
        foreach (var (key, table) in bases.ToList())
        {
            try { ValidateCrmTable(table); }
            catch (InvalidDataException)
            {
                bases.Remove(key);
                dirty = true;
            }
        }
        return h;
    }

    static readonly int[] crmRetryDelays = { 15000, 30000, 60000 };
    static async Task<bool> flushCrm(bool force = false, bool shutdown = false)
    {
        var writer = crmSync.writer;
        while (writer.Pending != null || writer.Dirty)
        {
            if (!force && writer.Pending == null && Now < crmSync.nextSaveAt) return false;
            var write = writer.Begin(() => crmSync.baselines.CaptureSave(crmHub(), crmHubPath()));
            var error = shutdown ? write.GetAwaiter().GetResult() : await write;
            // Backup, sync and shutdown may be waiting for the same snapshot.
            if (!writer.Complete(write))
            {
                if (error != null) return false;
                continue;
            }
            if (error == null)
            {
                if (crmSync.saveFailures > 0) toast("客户跟进已补存到磁盘。", "ok");
                crmSync.saveFailures = 0;
                crmSync.nextSaveAt = 0;
                continue;
            }
            int idx = crmSync.saveFailures++;
            crmSync.nextSaveAt = Now + (idx >= crmRetryDelays.Length ? 300000 : crmRetryDelays[idx]);
            log("crm sync save failed", error is IOException ? "WRITE_FAILED" : error.GetType().Name, crmSync.saveFailures);
            if (crmSync.saveFailures == 1) toast("客户跟进还未写入磁盘，将自动重试。", "warn");
            if (crmSync.saveFailures == crmRetryDelays.Length + 1) alertAction("客户跟进尚未保存", "客户跟进尚未保存，每 5 分钟重试。请检查磁盘空间和目录权限，也可点“立即备份”重试。");
            return false;
        }
        return true;
    }

    static readonly string CRM_SIG_JS = $"(async()=>{{if(!globalThis.__btStore||!globalThis.BTStorage)return '';const r=await chrome.storage.local.get('{CRM_DATA_KEY}');const s=JSON.stringify(r);let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return s.length+':'+h}})()";
    static readonly string CRM_READ_JS = $"chrome.storage.local.get('{CRM_DATA_KEY}')";

    // 没有存储键的环境需要从中转补齐。只有明确写入的空表才代表删除全部客户。
    static JsonObject CrmBrowserTable(JsonNode snapshot, out bool missing)
    {
        if (snapshot is not JsonObject state) throw new InvalidDataException("未能读取客户资料");
        missing = !state.TryGetPropertyValue(CRM_DATA_KEY, out var table);
        if (missing) return new JsonObject();
        ValidateCrmTable(table);
        return table.AsObject();
    }

    static async Task<(string id, string sig)?> crmWorker(Cdp conn)
    {
        // R80：补丁改为直接注入网页，原扩展后台的代码在每个聊天网页的隔离环境里运行：找这个环境里一个已注入的聊天网页
        var p = patchPageFor(conn);
        if (p == null) return null;
        JsonNode r = null; try { r = await patchEval(p, CRM_SIG_JS, 4000); } catch { }
        var sig = J.At(r, "result", "value");
        if (J.IsStr(sig) && J.Str(sig) != "") return (p.sid, J.Str(sig));
        return null;   // 这个环境这会儿没有打开的聊天网页：下一轮再说
    }

    static async Task<JsonNode> crmEval(Cdp conn, string id, string expression)
    {
        var p = patchPages.FirstOrDefault(x => x.cdp == conn && x.sid == id && x.ctx > 0) ?? throw new Exception("聊天网页已关闭");
        var r = await patchEval(p, expression, 8000);
        var ex = J.Get(r, "exceptionDetails");
        if (ex != null) throw new Exception(J.Truthy(J.At(ex, "exception", "description")) ? J.Str(J.At(ex, "exception", "description")) : J.Truthy(J.Get(ex, "text")) ? J.Str(J.Get(ex, "text")) : "evaluate failed");
        return J.At(r, "result", "value");
    }

    static HashSet<string> CrmAcknowledgedSkips(JsonNode result, JsonObject requested)
    {
        if (result is not JsonObject reply || reply["skipped"] is not JsonArray skipped)
            throw new InvalidDataException("未收到客户资料写入确认，将重新核对");
        var keys = new HashSet<string>();
        foreach (var item in skipped)
        {
            if (!J.IsStr(item) || !requested.ContainsKey(J.Str(item)))
                throw new InvalidDataException("客户资料写入确认不匹配，将重新核对");
            keys.Add(J.Str(item));
        }
        return keys;
    }

    static async Task crmSyncTick()
    {
        if (crmSync.busy || quitting) return;
        if (config.crmSync == false) { await flushCrm(); return; }
        crmSync.busy = true;
        try
        {
            var connected = tabs.Where(t => t.type is "chrome" or "ads" or "bit" && !string.IsNullOrEmpty(t.key) && navConn(t) != null).ToList();
            if (connected.Count == 0) return;
            var hub = crmHub(); var seen = new HashSet<string>(); var live = new List<(Tab t, Cdp conn, (string id, string sig) w, JsonObject cur)>();
            var contacts = (JsonObject)hub["contacts"]; var bases = crmSync.baselines;
            foreach (var t in connected)
            {
                if (seen.Contains(t.key)) continue;
                var conn = navConn(t); if (conn == null) continue; seen.Add(t.key);
                try
                {
                    var w = await crmWorker(conn); if (w == null) continue;
                    // 这个浏览器没改过、中转也没变：不用读
                    double rev = J.Num(hub["rev"]);
                    if (crmSync.sig.TryGetValue(t.key, out var s0) && s0 == w.Value.sig && crmSync.pushed.TryGetValue(t.key, out var p0) && p0 == rev && bases.Contains(t.key)) continue;
                    var curN = await crmEval(conn, w.Value.id, CRM_READ_JS);
                    if (quitting || config.crmSync == false) return;
                    if (!tabs.Contains(t) || navConn(t) != conn) continue;
                    var cur = CrmBrowserTable(curN, out bool missing);
                    var previous = missing ? null : bases.Read(t.key);
                    if (crmMergeBrowser(contacts, previous ?? new JsonObject(), cur, previous == null)) { hub["rev"] = rev + 1; crmSync.writer.Dirty = true; }
                    live.Add((t, conn, w.Value, cur));
                }
                catch (Exception e) { if (crmSync.loggedErr.Add(t.key)) log("crm sync read", t.type, e.Message); }
            }
            // Persist all merged edits once before broadcasting to other windows.
            if (!await flushCrm()) return;
            foreach (var (t, conn, w, cur) in live)
            {
                if (quitting || config.crmSync == false) return;
                if (!tabs.Contains(t) || navConn(t) != conn) continue;
                var bse = new JsonObject(); var next = new JsonObject();
                foreach (var k in cur.Select(x => x.Key).Concat(contacts.Select(x => x.Key)).Distinct().ToList())
                {
                    JsonObject c = J.Truthy(J.Get(cur, k)) ? crmNorm(J.Get(cur, k)) : null; JsonNode hh = J.Get(contacts, k);
                    if (!crmEq(c, hh)) { bse[k] = c; next[k] = hh?.DeepClone(); }
                }
                var nb = new JsonObject(); foreach (var (k, v) in cur) nb[k] = crmNorm(v);
                if (next.Count > 0)
                {
                    try
                    {
                        string payload = new JsonObject { ["op"] = "crm-sync", ["base"] = bse, ["next"] = next.DeepClone() }.ToJsonString(J.Opts);
                        var r = await crmEval(conn, w.id, $"globalThis.__btStore.request({payload},'beyond-sync').then(r=>({{skipped:r.skipped,n:Object.keys(r.value||{{}}).length}}))");
                        if (quitting) return;
                        if (!tabs.Contains(t) || navConn(t) != conn) continue;
                        var skipped = CrmAcknowledgedSkips(r, next);
                        foreach (var (k, v) in next.ToList()) if (!skipped.Contains(k)) { if (J.Truthy(v)) nb[k] = v.DeepClone(); else nb.Remove(k); }
                        log("crm sync", t.type, "wrote", next.Count - skipped.Count, skipped.Count > 0 ? "skipped " + skipped.Count : "");
                    }
                    catch (Exception e) { log("crm sync write", t.type, e.Message); continue; }
                    crmSync.sig.Remove(t.key);   // 写过了：下一轮重新读一次确认
                }
                else crmSync.sig[t.key] = w.sig;
                if (bases.Set(t.key, nb)) crmSync.writer.Dirty = true;
                crmSync.pushed[t.key] = J.Num(hub["rev"]);
            }
        }
        catch (Exception e) { log("crm sync", e.Message); }
        finally
        {
            try { if (!quitting) await flushCrm(); }
            finally { crmSync.busy = false; }
        }
    }
}
