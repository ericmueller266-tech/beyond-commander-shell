namespace BeyondShell;

// State belongs to the UI thread. Only the captured, detached write runs in
// the pool. Shutdown can therefore join the same job without pumping UI events.
internal sealed class CrmWriter
{
    public bool Dirty { get; set; }
    public Task<Exception> Pending { get; private set; }

    public Task<Exception> Begin(Func<Action> capture)
    {
        if (Pending != null) return Pending;
        if (!Dirty) return null;
        try
        {
            var save = capture();
            Pending = Task.Run<Exception>(() =>
            {
                try { save(); return null; }
                catch (Exception error) { return error; }
            });
        }
        catch (Exception error) { Pending = Task.FromResult(error); }
        // Any edits after capture must survive completion of this version.
        Dirty = false;
        return Pending;
    }

    public bool Complete(Task<Exception> write)
    {
        if (write != Pending || write == null || !write.IsCompleted) return false;
        Pending = null;
        if (write.Result != null) Dirty = true;
        return true;
    }
}
