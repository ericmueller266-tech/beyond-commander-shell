using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 4155~4250 行：R58 指挥舱体检（每 5 秒量一次内存、CPU、浏览器窗口有没有响应）
internal static partial class Core
{
    [StructLayout(LayoutKind.Sequential)]
    struct MEMORYSTATUSEX { public uint dwLength, dwMemoryLoad; public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual; }
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX m);
    [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

    static (ulong free, ulong total) memNow()
    {
        var m = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        return GlobalMemoryStatusEx(ref m) ? (m.ullAvailPhys, m.ullTotalPhys) : (0UL, 0UL);
    }

    // 整台电脑的 CPU（照 health.js 的 cpuSampler：两次之间的差）
    static (long idle, long total)? cpuPrev;
    static int? healthCpu()
    {
        if (!GetSystemTimes(out long idle, out long kernel, out long user)) return null;
        long total = kernel + user;   // kernel 里已经含 idle
        int? r = cpuPrev != null && total > cpuPrev.Value.total ? (int)Math.Round(100 * (1 - (double)(idle - cpuPrev.Value.idle) / (total - cpuPrev.Value.total))) : null;
        cpuPrev = (idle, total); return r;
    }

    // 仅统计宿主进程，不包含 WebView2 和外部浏览器。
    static (TimeSpan cpu, long at)? appCpuPrev;
    static int? appCpuNow()
    {
        try
        {
            using var me = Process.GetCurrentProcess();
            var cpu = me.TotalProcessorTime;
            long at = Now;
            int? r = appCpuPrev != null && at > appCpuPrev.Value.at ? (int)Math.Round((cpu - appCpuPrev.Value.cpu).TotalMilliseconds * 100.0 / (at - appCpuPrev.Value.at) / Math.Max(1, Environment.ProcessorCount)) : null;
            appCpuPrev = (cpu, at); return r;
        }
        catch { return null; }
    }

    sealed class HealthNow { public (ulong free, ulong total, double pct)? mem; public int? cpu, appCpu; public List<string> hung = new(); public long at; }
    static readonly HealthNow healthNow = new();
    static int healthCpuHigh, healthAppHigh; static string healthLevelSent = "ok";
    static readonly long appStartedAt = Js.Now;

    static void healthSample()
    {
        try
        {
            var (free, total) = memNow(); double pct = total > 0 ? (double)free / total : 1;
            healthNow.mem = (free, total, pct);
            if (pct < 0.08) Health.Mon.Add("memory", "bad", "电脑内存快满了（只剩 " + (free / 1073741824.0).ToString("0.0") + " GB）——这时最容易整机卡死，可以关掉几个不用的窗口");
            else if (pct < 0.15) Health.Mon.Add("memory", "warn", "电脑内存紧张（只剩 " + (free / 1073741824.0).ToString("0.0") + " GB）");
            var cpu = healthCpu(); healthNow.cpu = cpu;
            healthCpuHigh = cpu != null && cpu >= 90 ? healthCpuHigh + 1 : 0;
            if (healthCpuHigh == 3) Health.Mon.Add("cpu", "warn", "电脑 CPU 连续 15 秒以上满载（" + cpu + "%）");
            var appCpu = appCpuNow(); healthNow.appCpu = appCpu;
            healthAppHigh = appCpu != null && appCpu >= 25 ? healthAppHigh + 1 : 0;
            if (healthAppHigh == 3) Health.Mon.Add("app-cpu", "warn", "指挥舱自己占 CPU 偏高（" + appCpu + "%）");
            healthNow.hung = new List<string>();
            foreach (var t in tabs) if (W.IsWindow(t.hwnd) && W.IsHungAppWindow(t.hwnd)) { string n = !string.IsNullOrEmpty(t.name) ? t.name : t.type; healthNow.hung.Add(n); Health.Mon.Add("hung", "bad", "「" + n + "」没响应（卡住了）"); }
            healthNow.at = Now;
            string lv = Health.Mon.Level();
            if (lv != healthLevelSent || healthDirty) { healthLevelSent = lv; healthDirty = false; try { push(); } catch { } }
        }
        catch { /* 体检本身出错不影响别的 */ }
    }

    // R61：“桌面突然黑一秒”最常见的原因是显卡驱动被 Windows 重置（系统日志 Display 4101）。每 10 分钟查一次最近 2 天的
    sealed class GpuReset { public long at; public List<string> list = new(); public bool busy; }
    static readonly GpuReset gpuReset = new();
    static async Task checkGpuResets()
    {
        if (gpuReset.busy || Now - gpuReset.at < 600000) return;
        gpuReset.busy = true;
        try
        {
            // 直接读系统日志，不再开 PowerShell 跑 Get-WinEvent（每 10 分钟一次，杀毒软件会一直看到可疑的 PowerShell）
            string output = await Task.Run(() =>
            {
                var sb = new System.Text.StringBuilder();
                try
                {
                    var q = new System.Diagnostics.Eventing.Reader.EventLogQuery("System", System.Diagnostics.Eventing.Reader.PathType.LogName,
                        "*[System[(EventID=4101) and TimeCreated[timediff(@SystemTime) <= 172800000]]]") { ReverseDirection = true };
                    using var reader = new System.Diagnostics.Eventing.Reader.EventLogReader(q);
                    for (int n = 0; n < 50; n++)
                    {
                        using var ev = reader.ReadEvent();
                        if (ev == null) break;
                        if (ev.TimeCreated is DateTime t) sb.AppendLine(t.ToUniversalTime().ToString("o"));
                    }
                }
                catch { }
                return sb.ToString();
            });
            gpuReset.at = Now;
            var list = Regex.Split(output, "\r?\n").Select(x => x.Trim()).Where(x => Regex.IsMatch(x, @"^\d{4}-\d\d-\d\dT")).Take(50).ToList();
            var fresh = list.Where(x => !gpuReset.list.Contains(x)).ToList();
            gpuReset.list = list;
            foreach (var x in fresh)
                if (DateTimeOffset.TryParse(x, out var when) && when.ToUnixTimeMilliseconds() > appStartedAt)
                { Health.Mon.Add("gpu-reset", "bad", "显卡驱动被 Windows 重置了一次（屏幕会黑一下）。多半是显卡负担太重或驱动老：可以更新显卡驱动，或在设置里把背景改成静止"); log("gpu reset", x); healthDirty = true; }
        }
        finally { gpuReset.busy = false; }
    }

    static string gbStr(double n) => (n / 1073741824.0).ToString("0.0") + " GB";

    // 多开前检查资源：用户手动打开一个还没开的浏览器时，内存或 CPU 已经很紧张就先问一句（多开把电脑拖死 = 卡顿、掉线）。
    // 每个浏览器大约要 0.5~1 GB 内存。返回 false = 用户选择先不打开。
    static long resourceApprovedAt; static bool resourceAsking;
    static bool resourceOkToOpen(string key)
    {
        try
        {
            if (resourceAsking) return false;   // 弹窗还开着时又点了别的浏览器：先不开，等用户回答
            if (quitting || tabs.Any(t => t.key == key) || pending.Any(p => p.key == key)) return true;   // 已经开着 / 正在开：只是切过去
            var (free, total) = memNow();
            double pct = total > 0 ? (double)free / total : 1;
            int? cpu = healthNow.at > 0 && Now - healthNow.at < 15000 ? healthNow.cpu : null;
            bool memLow = total > 0 && (pct < 0.15 || free < 1610612736UL);   // 剩不到 15% 或不到 1.5 GB
            bool cpuHigh = cpu != null && cpu >= 90 && healthCpuHigh >= 2;   // 连续 10 秒以上满载才算
            if (!memLow && !cpuHigh) return true;
            // 只有明确同意后才复用一分钟。拒绝、关闭和系统时间回拨均须重新确认。
            if (resourceApprovedAt > 0 && Now - resourceApprovedAt is >= 0 and < 60000) return true;
            int open = tabs.Count(t => t.type is "chrome" or "ads" or "bit");
            string why = memLow ? "内存只剩 " + gbStr(free) + "（约 " + Math.Round(pct * 100) + "%）" : "CPU 已经满载（" + cpu + "%）";
            log("resource warn on open", key, why, "open", open);
            resourceAsking = true;
            resourceApprovedAt = 0;
            DialogResult r;
            try
            {
                r = BrandDialog.Show(mainWin,
                "现在" + why + "，已经开着 " + open + " 个浏览器。\n\n再开一个浏览器（大约还要 0.5~1 GB 内存）可能会卡顿、掉线，甚至整台电脑卡死。建议先关掉几个暂时不用的浏览器或其他大型程序。\n\n仍然要打开吗？",
                "电脑资源紧张", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2, new[] { "仍然打开", "先不打开" });
            }
            finally { resourceAsking = false; }
            if (r == DialogResult.Yes) resourceApprovedAt = Now;
            log("resource warn answer", key, r == DialogResult.Yes ? "open" : "skip");
            return r == DialogResult.Yes;
        }
        catch (Exception e) { log("resource check", e.Message); return true; }   // 检查本身出错不挡用户
    }

    static (string level, string text) patchCheck(IEnumerable<Tab> openTabs, IEnumerable<Tab> openingTabs)
    {
        static bool browser(Tab t) => t.type is "chrome" or "ads" or "bit";
        static string state(Tab t)
        {
            if (t.ordinary) return "manual";
            if (t.frozen && (t.patchHealth is not ("partial" or "offline"))) return "paused";
            return t.patchHealth switch
            {
                null or "" or "starting" => "starting",
                "ready" or "enabled" or "offline" or "partial" => t.patchHealth,
                _ => "unknown"
            };
        }

        var windows = openTabs.Where(browser).Select(t => (tab: t, status: state(t)))
            .Concat(openingTabs.Where(browser).Select(t => (tab: t, status: "starting")))
            .DistinctBy(w => w.tab.key)
            .ToLookup(w => w.status, w => string.IsNullOrWhiteSpace(w.tab.name) ? w.tab.type : w.tab.name);
        if (windows.Count == 0) return ("ok", "尚未打开浏览器工作区。");

        var notes = new List<string>();
        void list(string status, string label)
        {
            if (windows.Contains(status)) notes.Add(label + string.Join("、", windows[status]) + "。");
        }
        list("offline", "扩展未启用，请检查扩展管理页：");
        list("partial", "部分功能未就绪，请刷新聊天页：");
        list("unknown", "暂时无法确认：");
        list("starting", "等待首次检测：");
        list("manual", "普通 Chrome 请在扩展管理页手动确认：");
        list("paused", "窗口冻结，恢复后再检测：");
        if (windows.Contains("enabled")) notes.Add($"已确认启用 {windows["enabled"].Count()} 个，后台就绪状态待确认。");
        if (windows.Contains("ready")) notes.Add($"翻译补丁已就绪 {windows["ready"].Count()} 个。");

        bool failed = windows.Contains("offline") || windows.Contains("partial");
        bool unverified = windows.Contains("unknown") || windows.Contains("starting") || windows.Contains("manual");
        return (failed ? "bad" : unverified ? "warn" : "ok", string.Join(" ", notes));
    }

    static object healthSnapshot()
    {
        var checks = new List<object>();
        var m = healthNow.mem;
        if (m != null) checks.Add(new { id = "mem", name = "电脑内存", level = m.Value.pct < 0.08 ? "bad" : m.Value.pct < 0.15 ? "warn" : "ok", text = "可用 " + gbStr(m.Value.free) + " / 共 " + gbStr(m.Value.total) + (m.Value.pct < 0.15 ? "。内存不够时最容易整机卡死，关掉几个不用的窗口或程序" : ""), fix = m.Value.pct < 0.15 ? "taskmgr" : "" });
        checks.Add(new { id = "cpu", name = "CPU", level = healthNow.cpu >= 90 ? "warn" : "ok", text = "整台电脑 " + (healthNow.cpu?.ToString() ?? "…") + "%，其中指挥舱自己 " + (healthNow.appCpu?.ToString() ?? "…") + "%（浏览器窗口另算）", fix = healthNow.cpu >= 90 ? "taskmgr" : "" });
        int open = tabs.Count(t => t.type is "chrome" or "ads" or "bit");
        checks.Add(new { id = "win", name = "浏览器窗口", level = healthNow.hung.Count > 0 ? "bad" : "ok", text = healthNow.hung.Count > 0 ? "没响应：" + string.Join("、", healthNow.hung) : "开着 " + open + " 个，都有响应" });
        var t0 = activeTab();
        string fw = hostHwnd != 0 && W.GetForegroundWindow() == hostHwnd ? focusWhere(t0) : "";
        checks.Add(new { id = "focus", name = "键盘焦点", level = "ok", text = "现在：" + focusText(fw) + "（打开体检时焦点在体检窗口上是正常的，看下面的“最近焦点”）" });
        var bl = bgSaver != null ? tabs.GroupBy(x => x.key ?? "").Select(g => bgSaver.levelOf(g.Last().windowPid)).ToList() : new List<string>();
        checks.Add(new { id = "saver", name = "后台省电", level = "ok", text = bgSaver == null ? "这台电脑上用不了" : config.bgSaver == false ? "已关闭" : "开着：" + bl.Count(x => x == "saving") + " 个窗口在省电，" + bl.Count(x => x == "deep") + " 个深度静默", fix = bgSaver != null && config.bgSaver != false ? "saverOff" : "" });
        { var lt = activeTab(); checks.Add(new { id = "imelift", name = "输入法兼容", level = "ok", text = lt == null ? "现在在首页" : lt.lifted ? "当前浏览器是独立窗口，输入法按正常浏览器处理" : "当前浏览器还是子窗口（点进网页后会换成独立窗口）" }); }
        {
            var patch = patchCheck(tabs, pending);
            checks.Add(new { id = "patch", name = "补丁状态", level = patch.level, text = patch.text });
        }
        {
            int c(string k) => trHealth.counts.Count(x => x.kind == k && Now - x.at < 1800000);
            int leak = c("leak"), site = c("site"), fail = c("fail"), blocked = c("blocked");
            checks.Add(new
            {
                id = "translate", name = "翻译补丁", level = leak > 0 || site > 0 ? "bad" : fail > 0 ? "warn" : "ok",
                text = (leak > 0 ? "中文发出去了 " + leak + " 条；" : "") + (site > 0 ? "网站改版禁止发送 " + site + " 次；" : "") + (fail > 0 ? "翻译失败 " + fail + " 次；" : "") + (blocked > 0 ? "拦下中文 " + blocked + " 次；" : "") +
                    (leak > 0 || site > 0 || fail > 0 || blocked > 0 ? "（最近 30 分钟，具体哪个窗口看下面“最近发生的”）" : "最近 30 分钟没有翻译失败，也没有中文发出去"),
            });
        }
        {
            var ranked = memoryRanking();
            double sum = ranked.Sum(t => res.mem[t.windowPid].priv);
            checks.Add(new
            {
                id = "bmem", name = "浏览器内存", level = res.guardOn ? "bad" : "ok",
                text = res.memAt == 0 ? "还没量（每 30 秒量一次）" : (res.guardOn ? "内存快满，已让后台窗口紧急让出内存。" : "") + "浏览器窗口一共占 " + gb(sum) + (ranked.Count > 0 ? "；最多的：" + string.Join("、", ranked.Take(5).Select(t => "「" + (!string.IsNullOrEmpty(t.name) ? t.name : t.type) + "」" + gb(res.mem[t.windowPid].priv))) : ""),
            });
            int frozen = tabs.Count(t => t.frozen); if (frozen > 0) checks.Add(new { id = "frozen", name = "冻结的窗口", level = "warn", text = frozen + " 个深度静默的窗口已冻结，网页脚本和实时消息可能暂停（切回后解冻）" });
        }
        string gpuLast = "";
        if (gpuReset.list.Count > 0 && DateTimeOffset.TryParse(gpuReset.list[0], out var g0)) gpuLast = g0.ToLocalTime().ToString("yyyy/M/d HH:mm:ss");
        checks.Add(new { id = "gpu", name = "显卡驱动", level = gpuReset.list.Count > 0 ? "warn" : "ok", text = gpuReset.at == 0 ? "还没查（打开指挥舱 1 分钟后查）" : gpuReset.list.Count > 0 ? "最近 2 天被 Windows 重置过 " + gpuReset.list.Count + " 次（屏幕黑一下就是这个），最近一次 " + gpuLast + "。可以更新显卡驱动，或在设置里把背景改成静止" : "最近 2 天没有被重置过" });
        {
            bool installed = hy.installed, running = hy.running, starting = hy.starting;
            checks.Add(new { id = "hy", name = "本地混元翻译", level = installed && !running && !starting ? "warn" : "ok", text = !installed ? "没下载（用的是在线翻译）" : running ? (hy.busy ? "运行中，正在翻译" : "运行中") : starting ? "正在启动" : "没在运行" + (!string.IsNullOrEmpty(hy.error) ? "：" + hy.error : "") });
        }
        int stalls = Health.Mon.List().Where(x => x.kind == "stall" && Now - x.last < 600000).Sum(x => x.count);
        checks.Add(new { id = "stall", name = "指挥舱卡顿", level = stalls > 0 ? "warn" : "ok", text = stalls > 0 ? "最近 10 分钟卡住过 " + stalls + " 次" : "最近 10 分钟没有卡住" });
        return new
        {
            checks, level = Health.Mon.Level(), performance=comfortMode,
            gallery=desktopPet?.Gallery(),
            embedded=tabs.Count(t=>isBrowserTab(t) && t.OwnsWindow),
            disconnected=tabs.Count(t=>isBrowserTab(t) && (!t.OwnsWindow || navConn(t)==null)),
            issues = Health.Mon.List().Take(80).Select(x => new { x.kind, x.level, x.text, x.detail, x.first, x.last, x.count }).ToList(),
            focus = focusHistory.AsEnumerable().Reverse().Select(f => new { at = f.at, text = focusText(f.where) }).ToList(),
        };
    }

    // Ctrl+Alt+D：小框出现、输入法不对的那一刻按一下
    static bool healthMark(string how)
    {
        try
        {
            nint fg = W.GetForegroundWindow(); var t = activeTab();
            string where = hostHwnd != 0 && fg == hostHwnd ? focusWhere(t) : "";
            string fgText = fg == 0 ? "没有" : fg == hostHwnd ? "指挥舱" : (t != null && W.IsChild(hostHwnd, fg)) ? "指挥舱里的浏览器" : "别的程序";
            log("user mark", how, where != "" ? where : "commander-not-foreground", t != null ? "tab " + t.type : "home");
            Health.Mon.Add("mark", "info", "你记下了这一刻：最前面的是" + fgText + "；键盘焦点" + focusText(where), string.Join(" → ", focusHistory.Skip(Math.Max(0, focusHistory.Count - 4)).Select(f => focusText(f.where))));
            healthDirty = true; try { push(); } catch { }
            return true;
        }
        catch { return false; }
    }
}
