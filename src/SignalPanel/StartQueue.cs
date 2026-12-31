using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 一次只启动一个账号（同时启动多个 Signal 会把电脑卡住）。面板主循环定期调 Pump。
internal sealed class StartQueue
{
    readonly AccountRunner runner;
    readonly List<(string Name, AccountProfile? Expected)> waiting = new();
    readonly object gate = new();
    bool closed;
    (string name, Task task, CancellationTokenSource cts)? current;
    // 读请求并行时也会读它，所以用线程安全的字典
    public readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> AccountErrors = new(StringComparer.OrdinalIgnoreCase);
    public volatile string LastErrorValue = "";
    public string LastError { get => LastErrorValue; set => LastErrorValue = value ?? ""; }

    public StartQueue(AccountRunner runner) { this.runner = runner; runner.Queue = this; }

    public string Starting { get { lock (gate) return current?.name; } }

    // 正在启动的在前，排队的在后
    public List<string> Pending
    {
        get
        {
            lock (gate)
            {
                var list = new List<string>();
                if (current != null) list.Add(current.Value.name);
                list.AddRange(waiting.Select(item => item.Name));
                return list;
            }
        }
    }

    // 已取消、但还没真正结束的启动任务：结束前一直算忙，也不开始下一个
    readonly List<(string name, Task task, CancellationTokenSource cts)> cancelling = new();
    public static int CancelWaitMs = 5000;

    public bool Busy { get { lock (gate) { Reap(); return current != null || waiting.Count > 0 || cancelling.Count > 0; } } }

    public bool IsCancelling(string name) { lock (gate) { Reap(); return cancelling.Any(c => string.Equals(c.name, name, StringComparison.OrdinalIgnoreCase)); } }

    void Reap()
    {
        for (int i = cancelling.Count - 1; i >= 0; i--)
            if (cancelling[i].task.IsCompleted) { cancelling[i].cts.Dispose(); cancelling.RemoveAt(i); }
    }

    public void Enqueue(string name) => Enqueue(name, null);

    public void Enqueue(string name, AccountProfile? expected)
    {
        lock (gate)
        {
            if (closed || string.Equals(current?.name, name, StringComparison.OrdinalIgnoreCase) ||
                waiting.Any(item => string.Equals(item.Name, name, StringComparison.OrdinalIgnoreCase))) return;
            waiting.Add((name, expected));
        }
    }

    // 取消一个账号的排队/启动。旧任务在期限内真正结束才返回 true；
    // 超时返回 false，旧任务留在“取消中”，调用方要报忙碌，不能接着停止/删除/重启
    public bool Cancel(string name) => CancelStarts(name, close: false);
    public bool Shutdown() => CancelStarts(null, close: true);

    bool CancelStarts(string name, bool close)
    {
        bool Matches(string candidate) => close || string.Equals(candidate, name, StringComparison.OrdinalIgnoreCase);
        var tasks = new List<Task>();
        lock (gate)
        {
            if (close) closed = true;
            waiting.RemoveAll(item => Matches(item.Name));
            if (current != null && Matches(current.Value.name))
            {
                current.Value.cts.Cancel();
                cancelling.Add(current.Value);
                current = null;
            }
            Reap();
            tasks.AddRange(cancelling.Where(c => Matches(c.name)).Select(c => c.task));
        }
        if (tasks.Count == 0) return true;
        // 等它把自己启动的进程收拾掉（取消后各处的等待都会马上结束）
        try { Task.WaitAll(tasks.ToArray(), CancelWaitMs); } catch { }
        lock (gate) { Reap(); return !cancelling.Any(c => Matches(c.name)); }
    }

    public void Pump()
    {
        lock (gate)
        {
            Reap();
            if (current != null)
            {
                var (name, task, cts) = current.Value;
                if (!task.IsCompleted) return;
                string error = task.IsFaulted ? ((task.Exception?.InnerException as PanelStoreException)?.PublicMessage ?? "启动失败") : "";
                AccountErrors[name] = error;
                if (error != "") { LastError = name + ": " + error; runner.Log(task.Exception.ToString()); }
                cts.Dispose();
                current = null;
            }
            // 被取消的旧任务还没收尾时不开始新的，免得两轮操作重叠
            if (waiting.Count == 0 || cancelling.Count > 0) return;
            var (next, expected) = waiting[0];
            waiting.RemoveAt(0);
            if (!Regex.IsMatch(next, "^Account[0-9]+$", RegexOptions.IgnoreCase))
            {
                AccountErrors[next] = "无效账户名称";
                LastError = next + ": 无效账户名称";
                return;
            }
            var source = new CancellationTokenSource();
            var run = Task.Run(async () =>
            {
                var account = runner.FindAccount(next) ?? throw new PanelStoreException("账户已从面板移除");
                if (expected is AccountProfile original && AccountProfile.From(account) != original)
                    throw new PanelStoreException("账号资料已变化，请重新选择账号。", userFacing: true);
                await runner.StartOne(account, source.Token);
            });
            current = (next, run, source);
        }
    }
}
