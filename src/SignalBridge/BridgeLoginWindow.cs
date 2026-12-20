using System.Diagnostics;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

// 照 signalwebapp-main/src/login-window.js：每次扫码登录过程只自动拉起一次窗口，不在二维码刷新时反复抢焦点。
internal sealed class BridgeLoginWindow : IDisposable
{
    readonly Func<CancellationToken, Task<JsonObject>> read;
    readonly Func<CancellationToken, Task> show;
    readonly Func<long> now;
    readonly Action<string> report;
    readonly System.Threading.Timer timer;
    readonly CancellationTokenSource shutdown = new();
    int busy, disposed, failures;
    bool shown;
    long retryAt;

    internal BridgeLoginWindow(Func<CancellationToken, Task<JsonObject>> read, Func<CancellationToken, Task> show,
        Func<long> now = null, Action<string> report = null, bool startTimer = false)
    {
        this.read = read;
        this.show = show;
        this.now = now ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        this.report = report ?? (_ => { });
        if (startTimer)
        {
            var token = shutdown.Token;
            timer = new(_ => _ = TickAsync(token), null, TimeSpan.Zero, TimeSpan.FromSeconds(3));
        }
    }

    internal async Task TickAsync(CancellationToken ct = default)
    {
        if (Volatile.Read(ref disposed) != 0 || Interlocked.CompareExchange(ref busy, 1, 0) != 0) return;
        try
        {
            if (Volatile.Read(ref disposed) != 0) return;
            var state = await read(ct);
            string stage = state?["stage"]?.ToString();
            if (stage == "ready")
            {
                shown = false;
                retryAt = 0;
                failures = 0;
                return;
            }
            // 连接/传输异常不代表账号未绑定
            if (stage is not ("qr" or "linking") || shown || now() < retryAt) return;
            retryAt = now() + 15000;
            await show(ct);
            shown = true;
            failures = 0;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch
        {
            if (++failures == 3)
                report("Signal 登录窗口暂未自动显示，可在账号面板开启“启动时显示 Signal 窗口”后重启该账号。");
        }
        finally
        {
            Volatile.Write(ref busy, 0);
            ReleaseIfIdle();
        }
    }

    internal static BridgeLoginWindow StartForBridge(SignalBridge bridge, string work)
    {
        if (!OperatingSystem.IsWindows() || string.IsNullOrEmpty(Environment.GetEnvironmentVariable("SIGNAL_ACCOUNT_DATA_DIR")))
            return null;
        string script = Path.Combine(work, "scripts", "show-login-window.ps1");
        if (!File.Exists(script)) return null;
        string powershell = Path.Combine(Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows",
            "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
        var link = new BridgeLink(() => bridge.RecoveryPaused, () => bridge.Cdp.IsConnected, () => bridge.Status == "ready",
            (expr, ct) => bridge.Cdp.Evaluate(expr, retryOnContextLoss: false, timeoutMs: 5000, ct: ct));
        return new BridgeLoginWindow(
            async ct => (await link.Handle("GET", Stream.Null, ct)).Body as JsonObject,
            ct => RunShowScriptAsync(powershell, script, ct),
            report: msg => Console.Error.WriteLine(msg),
            startTimer: true);
    }

    static async Task RunShowScriptAsync(string powershell, string script, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        var psi = new ProcessStartInfo(powershell)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        psi.ArgumentList.Add("-NoProfile");
        psi.ArgumentList.Add("-NonInteractive");
        psi.ArgumentList.Add("-ExecutionPolicy");
        psi.ArgumentList.Add("Bypass");
        psi.ArgumentList.Add("-File");
        psi.ArgumentList.Add(script);
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("failed to start powershell");
        try
        {
            var o = proc.StandardOutput.BaseStream.CopyToAsync(Stream.Null, timeout.Token);
            var e = proc.StandardError.BaseStream.CopyToAsync(Stream.Null, timeout.Token);
            await proc.WaitForExitAsync(timeout.Token);
            await Task.WhenAll(o, e);
            if (proc.ExitCode != 0) throw new InvalidOperationException("show-login-window exited " + proc.ExitCode);
        }
        finally
        {
            if (!proc.HasExited) { try { proc.Kill(true); } catch { } }
        }
    }

    public void Dispose()
    {
        if (Interlocked.CompareExchange(ref disposed, 1, 0) != 0) return;
        timer?.Dispose();
        try { shutdown.Cancel(); } catch { }
        Volatile.Write(ref disposed, 2);
        ReleaseIfIdle();
    }

    void ReleaseIfIdle()
    {
        if (Volatile.Read(ref busy) == 0 && Interlocked.CompareExchange(ref disposed, 3, 2) == 2)
            shutdown.Dispose();
    }
}
