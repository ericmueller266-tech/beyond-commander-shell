using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 按窗口跟踪网页注入状态。连续检查结果用于区分短暂断联和持续异常，避免一次探测失败就报警。
internal sealed class PatchMonitor
{
    sealed class Rec { public long due; public string status = "starting", previous = ""; public int count; public bool alerted, everReady; }
    readonly ConditionalWeakTable<Tab, Rec> records = new();
    readonly Func<Tab, Task<string>> inspector;
    readonly Func<Tab, bool> isCurrent, shown, sleeping;
    readonly Action<Tab, string, string> changed;
    bool busy;

    // inspector 检查当前环境的聊天页。无需检查与实际验证通过是两种不同状态。
    //   ready 表示检查通过，enabled 表示绿色模式或无匹配页，partial 表示有检查未通过，unknown 表示无法判断。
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

    // 换掉记录让在途检查的旧回执失效。保留已发出的告警，只有重新验证通过才能宣布恢复。
    public void RecheckSoon(Tab t, int ms)
    {
        var old = rec(t);
        records.AddOrUpdate(t, new Rec {
            due = Js.Now + ms,
            status = old?.status ?? "starting",
            alerted = old?.alerted ?? false,
            everReady = old?.everReady ?? false
        });
    }

    public async Task tick(IList<Tab> tabsIn)
    {
        if (busy) return;
        var tabs = tabsIn.Where(t => !t.ordinary && (t.type is "chrome" or "ads" or "bit")).ToList();
        long time = Js.Now;
        foreach (var t in tabs) if (rec(t) == null) watch(t);
        // 一批最多检查三个窗口。当前页到期时优先，避免排在几十个后台窗口之后。
        foreach (var t in tabs) { var r = rec(t); if (r != null && r.due - time > 20000 && shown(t)) r.due = time + 3000; }
        var due = tabs.Where(t => rec(t) is Rec r && r.due <= time)
            .OrderByDescending(shown).ThenBy(t => rec(t).due).Take(3).ToList();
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
