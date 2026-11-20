using System.Diagnostics;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 卡顿记录（只为找“点了之后反应慢”）：
//  - 界面线程上每段代码跑了多久（慢的记下是哪一段）
//  - 排到界面线程的活等了多久才轮到（队列积压）、定时器晚了多久
//  - 界面发来的请求：路上走了多久、处理了多久
//  - 界面页面自己卡了多久（页面里测好报上来）
//  - 系统鼠标消息进到拖动保护时已经晚了多久
//  - 浏览器调试连接每 10 秒来了多少条消息
// 每 10 秒汇总一次，只有慢的时候才写日志（以 "perf " 开头），平时什么都不写。
internal static class Perf
{
    sealed class Agg { public int n; public double max, sum; }
    static readonly object gate = new();
    static readonly Dictionary<string, Agg> slow = new(), ipcRun = new(), ipcWait = new();
    static readonly Dictionary<string, int> cdp = new(), calls = new();
    sealed class SendAgg { public int n; public long bytes; public double ms; }
    static readonly Dictionary<string, SendAgg> sends = new();
    static int callTotal, sendTotal;
    static double queueMax, lateMax, pageLag, hookLag;
    static string queueWhat = "", lateWhat = "";
    static int posts, cdpTotal, hookLagCount;

    public static double Ms(long t0) => (Stopwatch.GetTimestamp() - t0) * 1000.0 / Stopwatch.Frequency;

    static readonly Regex NESTED = new(@"[+.]([^+.\[\],]+)\]*$");
    // 一段代码叫什么：普通方法 / lambda 用“类.方法”，await 之后的后续用 async 方法的名字。不是指挥舱自己的代码（框架内部）返回 ""
    public static string Name(Delegate fn, object state = null)
    {
        try
        {
            if (state is Delegate inner && inner != fn) fn = inner;
            var m = fn.Method;
            if (m.Name == "MoveNext" && fn.Target != null)
            {
                string t = fn.Target.GetType().ToString();
                if (!t.Contains("BeyondShell")) return "";
                var hit = NESTED.Match(t);
                return hit.Success ? hit.Groups[1].Value : t;
            }
            var type = m.DeclaringType;
            if (type == null || !(type.FullName ?? "").StartsWith("BeyondShell", StringComparison.Ordinal)) return "";
            return type.Name + "." + m.Name;
        }
        catch { return ""; }
    }

    static void Add(Dictionary<string, Agg> d, string key, double ms)
    {
        if (!d.TryGetValue(key, out var a)) d[key] = a = new Agg();
        a.n++; a.sum += ms; if (ms > a.max) a.max = ms;
    }

    public static void Ran(string what, double ms) { if (ms < 60) return; lock (gate) Add(slow, what, ms); }
    public static void Queued(string what, double ms) { lock (gate) { posts++; if (ms > queueMax) { queueMax = ms; queueWhat = what; } } }
    public static void Late(string what, double ms) { lock (gate) { if (ms > lateMax) { lateMax = ms; lateWhat = what; } } }
    public static void Ipc(string c, double waitMs, double runMs) { lock (gate) { if (waitMs >= 150) Add(ipcWait, c, waitMs); if (runMs >= 150) Add(ipcRun, c, runMs); } }
    public static void Cdp(string method) { lock (gate) { cdpTotal++; cdp[method] = cdp.TryGetValue(method, out var n) ? n + 1 : 1; } }
    // 界面请求 / 发给界面的消息各多少条（查“你来我往停不下来”的循环）
    public static void Called(string c) { lock (gate) { callTotal++; calls[c] = calls.TryGetValue(c, out var n) ? n + 1 : 1; } }
    public static void Sent(string ch, int bytes, double ms)
    {
        lock (gate)
        {
            sendTotal++;
            if (!sends.TryGetValue(ch, out var a)) sends[ch] = a = new SendAgg();
            a.n++; a.bytes += bytes; a.ms += ms;
        }
    }
    public static void Page(double ms) { lock (gate) pageLag = Math.Max(pageLag, ms); }
    public static void Hook(double ms) { lock (gate) { hookLag = Math.Max(hookLag, ms); hookLagCount++; } }

    static long R(double v) => (long)Math.Round(v);

    public static void Flush(double windowSec)
    {
        var lines = new List<string>();
        lock (gate)
        {
            if (queueMax >= 150 || lateMax >= 150) lines.Add($"perf ui queue max {R(queueMax)} ms ({queueWhat}) timer late max {R(lateMax)} ms ({lateWhat}) posts {posts}");
            foreach (var (k, a) in slow.OrderByDescending(x => x.Value.max).Take(6)) lines.Add($"perf slow {k} x{a.n} max {R(a.max)} ms total {R(a.sum)} ms");
            foreach (var (k, a) in ipcWait.OrderByDescending(x => x.Value.max).Take(6)) lines.Add($"perf ipc wait {k} x{a.n} max {R(a.max)} ms");
            foreach (var (k, a) in ipcRun.OrderByDescending(x => x.Value.max).Take(6)) lines.Add($"perf ipc slow {k} x{a.n} max {R(a.max)} ms");
            if (pageLag >= 150) lines.Add($"perf page lag max {R(pageLag)} ms");
            if (hookLagCount > 0) lines.Add($"perf input hook late max {R(hookLag)} ms x{hookLagCount}");
            if (cdpTotal >= windowSec * 40) lines.Add($"perf cdp {cdpTotal} msgs: " + string.Join(", ", cdp.OrderByDescending(x => x.Value).Take(6).Select(x => x.Key + " " + x.Value)));
            if (callTotal >= windowSec * 8) lines.Add($"perf ipc calls {callTotal}: " + string.Join(", ", calls.OrderByDescending(x => x.Value).Take(6).Select(x => x.Key + " " + x.Value)));
            long sendBytes = sends.Values.Sum(x => x.bytes);
            if (sendTotal >= windowSec * 8 || sendBytes >= 2_000_000) lines.Add($"perf ui sends {sendTotal} ({sendBytes / 1024} KB): " + string.Join(", ", sends.OrderByDescending(x => x.Value.bytes).Take(6).Select(x => $"{x.Key} {x.Value.n} {x.Value.bytes / 1024}KB {R(x.Value.ms)}ms")));
            slow.Clear(); ipcRun.Clear(); ipcWait.Clear(); cdp.Clear(); calls.Clear(); sends.Clear(); callTotal = sendTotal = 0;
            queueMax = lateMax = pageLag = hookLag = 0; queueWhat = lateWhat = ""; posts = cdpTotal = hookLagCount = 0;
        }
        foreach (var l in lines) Log.Write(l);
    }
}

// 界面线程的 SynchronizationContext：照常交给 WinForms，只多记一下排队和运行时间（await 之后的后续也算在内）
internal sealed class TimedContext : SynchronizationContext
{
    readonly SynchronizationContext inner;
    public TimedContext(SynchronizationContext inner) { this.inner = inner; }

    public override void Post(SendOrPostCallback d, object state)
    {
        long at = Stopwatch.GetTimestamp();
        inner.Post(s =>
        {
            double waited = Perf.Ms(at);
            long t0 = Stopwatch.GetTimestamp();
            try { d(s); }
            finally
            {
                double ran = Perf.Ms(t0);
                string what = waited >= 150 || ran >= 60 ? Perf.Name(d, s) : "";
                Perf.Queued(what, waited);
                if (ran >= 60 && what != "") Perf.Ran(what, ran);
            }
        }, state);
    }

    public override void Send(SendOrPostCallback d, object state) => inner.Send(d, state);
    public override SynchronizationContext CreateCopy() => this;
}
