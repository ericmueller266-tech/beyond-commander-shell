using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 照 patch-health.js：MV3 补丁后台闲着会休眠（正常）。只有扩展清单能证明补丁被关掉 / 不见了（后台睡着时也能查）。
internal sealed class PatchMonitor
{
    sealed class Rec { public long due; public string status = "starting", previous = ""; public int count; public bool alerted, everReady, noInventory, seenInInventory; public Cdp conn; public string evidence = ""; }
    readonly ConditionalWeakTable<Tab, Rec> records = new();
    readonly string extensionId, workerURL, workerCheck;
    readonly Func<Tab, Cdp> connection;
    readonly Func<Tab, bool> isCurrent, shown, sleeping;
    readonly Action<Tab, string, string> changed;
    bool busy;

    public PatchMonitor(string extensionId, Func<Tab, Cdp> connection, Func<Tab, bool> isCurrent, Action<Tab, string, string> changed, Func<Tab, bool> shown = null, Func<Tab, bool> sleeping = null)
    {
        this.extensionId = extensionId; this.connection = connection; this.isCurrent = isCurrent; this.changed = changed;
        this.shown = shown ?? (_ => true); this.sleeping = sleeping ?? (_ => false);
        workerURL = "chrome-extension://" + extensionId + "/background/worker.js";
        workerCheck = "(() => {\n    if (chrome.runtime.id !== " + J.Stringify(extensionId) + ") return 'unknown';\n    if (!globalThis.__btStore || !chrome.runtime.onMessage.hasListeners()) return 'partial';\n    return globalThis.btPatchPagesNeedAttention?.() ? 'partial' : 'ready';\n  })()";
    }

    Rec rec(Tab t) => records.TryGetValue(t, out var r) ? r : null;

    public void watch(Tab tab) => records.AddOrUpdate(tab, new Rec { due = Js.Now + 18000, status = "starting", previous = "", count = 0, alerted = false });

    async Task<string> inspect(Tab tab, Rec record)
    {
        var conn = connection(tab);
        if (conn == null) return "unknown";
        if (conn != record.conn) { record.conn = conn; record.noInventory = false; }
        bool? installed = null;
        if (!record.noInventory)
        {
            try
            {
                var result = await conn.Send("Extensions.getExtensions", new { }, 2200);
                if (J.Get(result, "extensions") is JsonArray exts)
                {
                    var ext = exts.FirstOrDefault(x => J.Str(J.Get(x, "id")) == extensionId);
                    if (ext != null) record.seenInInventory = true;
                    // 记下扩展清单里看到的样子（停用原因等），方便查为什么装不上；不含网页内容
                    record.evidence = ext != null ? "listed " + ext.ToJsonString() : "not listed (" + exts.Count + " extensions)";
                    if (ext != null && J.IsFalse(J.Get(ext, "enabled"))) return "offline";
                    installed = ext != null && J.IsTrue(J.Get(ext, "enabled")) ? true : ext != null ? (bool?)null : false;
                }
            }
            catch (Exception err)
            {
                if (Regex.IsMatch(err.Message ?? "", "method.*not found|wasn't found|not allowed|not available|not supported|requires.*flag|not enabled", RegexOptions.IgnoreCase)) record.noInventory = true;
            }
        }
        var response = await conn.Send("Target.getTargets", new { filter = new[] { new { type = "service_worker" } } }, 2200);
        var worker = J.Items(J.Get(response, "targetInfos")).FirstOrDefault(x => J.Str(J.Get(x, "type")) == "service_worker" && J.Str(J.Get(x, "url")) == workerURL);
        if (worker == null)
        {
            if (installed == true) return "enabled";
            if (installed == false && (record.seenInInventory || (tab.type == "chrome" && !tab.ordinary))) return "offline";
            // 厂商可能统一装了打包好的扩展，不在“已加载的解压扩展”清单里
            return "unknown";
        }
        string sessionId = J.Str(J.Get(await conn.Send("Target.attachToTarget", new { targetId = J.Str(J.Get(worker, "targetId")), flatten = true }, 2200), "sessionId"));
        try
        {
            var result = await conn.Send("Runtime.evaluate", new { expression = workerCheck, returnByValue = true }, 2200, sessionId);
            string state = J.Str(J.At(result, "result", "value"));
            return state is "ready" or "partial" ? state : "unknown";
        }
        finally { await Js.Catch(conn.Send("Target.detachFromTarget", new { sessionId }, 1500)); }
    }

    void accept(Tab tab, Rec r, string value)
    {
        // R59：补丁后台闲着会自己休眠，这时查不到 = “待确认”。确认过正常的窗口，休眠后不再改口成“待确认”
        if (value is "ready" or "enabled") r.everReady = true;
        if (value == "unknown" && r.everReady) { r.previous = value; return; }
        r.count = r.previous == value ? r.count + 1 : 1;
        r.previous = value;
        bool bad = value is "partial" or "offline";
        if ((bad || value == "unknown") && r.count < 2) return;
        if (r.alerted && value == "enabled") return;
        if (value == r.status) return;
        r.status = value;
        string alert = "";
        if (bad && !r.alerted)
        {
            alert = value == "offline" ? "的补丁未启用。请在这个分身的扩展管理页检查 Beyond 翻译补丁。" : "的补丁有部分功能未就绪。请刷新对应聊天页，仍异常时检查扩展。";
            r.alerted = true;
        }
        else if (r.alerted && value == "ready") { alert = "的补丁已恢复。"; r.alerted = false; }
        changed(tab, value, alert);
    }

    public string Evidence(Tab t) => rec(t)?.evidence ?? "";
    // 修过之后马上再查一次
    public void RecheckSoon(Tab t, int ms) { var r = rec(t); if (r != null) { r.due = Js.Now + ms; r.count = 0; } }

    public async Task tick(IList<Tab> tabsIn)
    {
        if (busy) return;
        // 普通 Chrome 由用户在扩展管理页检查，没有检测连接，也不占每轮两个名额。
        var tabs = tabsIn.Where(t => !t.ordinary && (t.type is "chrome" or "ads" or "bit")).ToList();
        long time = Js.Now;
        foreach (var t in tabs) if (rec(t) == null) watch(t);
        // 切回来正在看的窗口：如果下次检查排得很远（后台时 5 分钟一次），提前到几秒后
        foreach (var t in tabs) { var r = rec(t); if (r != null && shown(t) && r.due - time > 60000) r.due = time + 3000; }
        var due = tabs.Where(t => rec(t) is Rec r && r.due <= time).OrderBy(t => rec(t).due).Take(2).ToList();
        if (due.Count == 0) return;
        busy = true;
        try
        {
            await Task.WhenAll(due.Select(async tab =>
            {
                var r = rec(tab);
                // R64：在后台睡着的窗口（冻结 / 深度静默）不去叫醒它，过一分钟再看
                if (!shown(tab) && sleeping(tab)) { r.due = Js.Now + 60000; return; }
                string value;
                try { value = await inspect(tab, r); } catch { value = "unknown"; }
                if (!isCurrent(tab) || rec(tab) != r) return;
                accept(tab, r, value);
                bool retry = r.count == 1 && ((value is "partial" or "offline") || (value == "unknown" && !r.everReady));
                r.due = Js.Now + (retry ? 10000 : (r.everReady && !shown(tab)) ? 300000 : 60000);
            }));
        }
        finally { busy = false; }
    }
}
