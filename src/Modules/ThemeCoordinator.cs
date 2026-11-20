using System.Text.Json.Nodes;

namespace BeyondShell;

// 照 theme-coordinator.js：一次切换主题的总时限覆盖每一步（界面一直不回也不会卡死）。回调在每次 await 之后先看 signal
internal sealed class ThemeOpts
{
    public long deadline; public AbortCtl signal; public long serial;
    public void check() { if (signal.Aborted) throw signal.Reason; }
}

internal sealed class ThemeCoordinator
{
    readonly Func<ThemeOpts, Task> begin;
    readonly Func<string, ThemeOpts, Task<JsonObject>> apply;
    readonly Func<string, JsonObject, ThemeOpts, Task> present;
    readonly Func<Exception, Task> end;
    readonly long limitMs;
    long serial; (string mode, long serial)? next; bool running; AbortCtl round;
    sealed class Waiter { public string mode; public long serial; public TaskCompletionSource<JsonObject> tcs; }
    List<Waiter> waiters = new();

    public ThemeCoordinator(Func<ThemeOpts, Task> begin, Func<string, ThemeOpts, Task<JsonObject>> apply, Func<string, JsonObject, ThemeOpts, Task> present, Func<Exception, Task> end, long limitMs = 25000)
    { this.begin = begin; this.apply = apply; this.present = present; this.end = end; this.limitMs = limitMs; }

    static async Task<T> guarded<T>(Func<ThemeOpts, Task<T>> fn, ThemeOpts o)
    {
        o.check();
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        Action abort = () => tcs.TrySetException(o.signal.Reason);
        o.signal.OnAbort(abort);
        try
        {
            await Task.Yield();
            o.check();
            var work = fn(o);
            _ = work.ContinueWith(w => { if (w.IsFaulted) tcs.TrySetException(w.Exception.GetBaseException()); else if (w.IsCanceled) tcs.TrySetCanceled(); else tcs.TrySetResult(w.Result); }, TaskScheduler.Default);
            return await tcs.Task;
        }
        catch (Exception e) when (!tcs.Task.IsCompleted) { tcs.TrySetException(e); throw; }
        finally { o.signal.Off(abort); }
    }
    static Task guarded(Func<ThemeOpts, Task> fn, ThemeOpts o) => guarded<bool>(async x => { await fn(x); return true; }, o);

    async Task drain()
    {
        if (running || next == null) return;
        running = true;
        var controller = new AbortCtl(); long deadline = Js.Now + limitMs;
        var timer = Js.SetTimeout(() => controller.Abort(new Exception("theme-transition-timeout")), limitMs);
        var options = new ThemeOpts { deadline = deadline, signal = controller };
        JsonObject completed = null; Exception failure = null; long handled = 0;
        try
        {
            await guarded(begin, options);
            while (next != null)
            {
                var job = next.Value; next = null; handled = job.serial;
                round = new AbortCtl();
                var current = round;
                Action abort = () => current.Abort(controller.Reason);
                controller.OnAbort(abort);
                var context = new ThemeOpts { deadline = deadline, serial = job.serial, signal = current };
                try
                {
                    options.check();
                    var result = await guarded(opt => apply(job.mode, opt), context);
                    if (next != null) continue;
                    await guarded(opt => present(job.mode, result, opt), context);
                    completed = (JsonObject)result.DeepClone(); completed["scheme"] = job.mode; completed["serial"] = job.serial;
                }
                catch (Exception)
                {
                    if (next == null || controller.Aborted) throw;
                }
                finally
                {
                    current.Abort(new Exception("theme-round-finished"));
                    controller.Off(abort);
                    if (round == current) round = null;
                }
            }
        }
        catch (Exception error)
        {
            failure = error;
            handled = Math.Max(handled, next?.serial ?? 0); next = null;
        }
        finally
        {
            timer.Clear();
            controller.Abort(failure ?? new Exception("theme-transition-finished"));
            // end() 同步把遮罩收掉；这时所有旧回调的 signal 都已经作废
            try { await end(failure); } catch (Exception e) { failure ??= e; }
            running = false;
            var resolved = waiters.Where(item => item.serial <= handled).ToList();
            waiters = waiters.Where(item => item.serial > handled).ToList();
            foreach (var item in resolved)
            {
                if (failure != null) item.tcs.TrySetException(failure);
                else
                {
                    var r = completed != null ? (JsonObject)completed.DeepClone() : new JsonObject();
                    r["superseded"] = item.mode != J.Str(completed?["scheme"]);
                    item.tcs.TrySetResult(r);
                }
            }
            if (next != null) Js.Post(() => Js.Fire(drain()));
        }
    }

    public Task<JsonObject> request(string value)
    {
        string mode = value == "dark" ? "dark" : "light"; long ticket = ++serial;
        next = (mode, ticket);
        round?.Abort(new Exception("theme-superseded"));
        var tcs = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        waiters.Add(new Waiter { mode = mode, serial = ticket, tcs = tcs });
        Js.Post(() => Js.Fire(drain()));
        return tcs.Task;
    }

    public bool busy => running || next != null;
}
