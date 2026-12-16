namespace BeyondShell;

// Share overlapping reads only. A write or a new connection starts a new generation.
// A late completion cannot evict a newer request for the same key.
internal sealed class SharedReads<TKey,T>
{
    readonly Dictionary<TKey,Task<T>> pending = new();
    public void Invalidate() { lock(pending) pending.Clear(); }

    public Task<T> Read(TKey key, Func<Task<T>> read)
    {
        lock (pending)
        {
            if (pending.TryGetValue(key,out var existing) && !existing.IsCompleted) return existing;
            var task = read();
            if (task.IsCompleted) return task;
            pending[key] = task;
            _ = Forget(key,task);
            return task;
        }
    }

    async Task Forget(TKey key, Task<T> task)
    {
        try { await task.ConfigureAwait(false); }
        catch { /* Each caller handles its own error. */ }
        finally
        {
            lock (pending)
                if (pending.TryGetValue(key,out var current) && current == task) pending.Remove(key);
        }
    }
}
