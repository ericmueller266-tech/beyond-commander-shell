using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 照 patch-health.js：MV3 补丁后台闲着会休眠（正常）。只有扩展清单能证明补丁被关掉 / 不见了（后台睡着时也能查）。
internal sealed class PatchMonitor
{
    sealed class Rec { public long due; public string status = "starting", previous = ""; public int count; public bool alerted, everReady; }
    readonly ConditionalWeakTable<Tab, Rec> records = new();
    readonly Func<Tab, Task<string>> inspector;
    readonly Func<Tab, bool> isCurrent, shown, sleeping;
    readonly Action<Tab, string, string> changed;
    bool busy;

    // R80：补丁改为指挥舱直接注入网页。inspector 看这个环境里打开的聊天网页是不是都注入好了、中文发送保护在不在：
    //   ready = 都好了；enabled = 没有打开聊天网页（没什么可查）；partial = 有聊天网页没注入好；unknown = 还在搬旧数据 / 连不上
    public PatchMonitor(Func<Tab, Task<string>> inspector, Func<Tab, bool> isCurrent, Action<Tab, string, string> changed, Func<Tab, bool> shown = null, Func<Tab, bool> sleeping = null)
    {
        this.inspector = inspector; this.isCurrent = isCurrent; this.changed = changed;
        this.shown = shown ?? (_ => true); this.sleeping = sleeping ?? (_ => false);
    }

    Rec rec(Tab t) => records.TryGetValue(t, out var r) ? r : null;

    public void watch(Tab tab) => records.AddOrUpdate(tab, new Rec { due = Js.Now + 15000, status = "starting", previous = "", count = 0, alerted = false });

    void accept(Tab tab, Rec r, string value)
    {
        if (value is "ready" or "enabled") r.everReady = true;
        r.count = r.previous == value ? r.count + 1 : 1;
        r.previous = value;
        bool unknown = value == "unknown" && r.everReady;
        if (unknown && r.count < 5) return;
        bool bad = value is "partial" or "offline" || unknown;
        if ((bad || value == "unknown") && r.count < 2) return;
        if (r.alerted && value == "enabled") return;
        if (value == r.status) return;
        r.status = value;
        string alert = "";
        if (bad && !r.alerted)
        {
            alert = "的发送保护未确认。请暂停发送，保存草稿后右键此窗口选择「重新载入补丁」。";
            r.alerted = true;
        }
        else if (r.alerted && value == "ready") { alert = "的补丁已恢复。"; r.alerted = false; }
        changed(tab, value, alert);
    }

    // 修过之后马上再查一次
    public void RecheckSoon(Tab t, int ms) { var r = rec(t); if (r != null) { r.due = Js.Now + ms; r.count = 0; } }

    public async Task tick(IList<Tab> tabsIn)
    {
        if (busy) return;
        var tabs = tabsIn.Where(t => !t.ordinary && (t.type is "chrome" or "ads" or "bit")).ToList();
        long time = Js.Now;
        foreach (var t in tabs) if (rec(t) == null) watch(t);
        foreach (var t in tabs) { var r = rec(t); if (r != null && shown(t) && r.due - time > 20000) r.due = time + 3000; }
        var due = tabs.Where(t => rec(t) is Rec r && r.due <= time).OrderBy(t => rec(t).due).Take(3).ToList();
        if (due.Count == 0) return;
        busy = true;
        try
        {
            await Task.WhenAll(due.Select(async tab =>
            {
                var r = rec(tab);
                if (!shown(tab) && sleeping(tab)) { r.due = Js.Now + 60000; return; }
                string value;
                try { value = await inspector(tab); } catch { value = "unknown"; }
                if (!isCurrent(tab) || rec(tab) != r) return;
                accept(tab, r, value);
                bool retry = r.count == 1 && value is "partial" or "offline" or "unknown";
                r.due = Js.Now + (retry ? 6000 : shown(tab) ? 15000 : 120000);
            }));
        }
        finally { busy = false; }
    }
}
