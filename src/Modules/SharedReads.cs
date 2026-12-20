namespace BeyondShell;

// Share overlapping reads only. A write or a new connection starts a new generation.
// A late completion cannot evict a newer request for the same key.
internal sealed class SharedReads<TKey,T>
{
    readonly Dictionary<TKey,Task<T>> pending = new();
    public void Invalidate() { lock(pending) pending.Clear(); }

    public Task<T> Read(TKey key, Func<Task<T>> read)
    {
        var source = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (pending)
        {
            if (pending.TryGetValue(key,out var existing) && !existing.IsCompleted) return existing;
            pending[key] = source.Task;
        }
        Task<T> task;
        try { task = read(); }
        catch (Exception ex) { task = Task.FromException<T>(ex); }
        // Only callers arriving while the factory runs need the placeholder.
        lock (pending)
            if (pending.TryGetValue(key, out var current) && current == source.Task) pending[key] = task;
        _ = Complete();
        return task;

        async Task Complete()
        {
            try { source.TrySetResult(await task.ConfigureAwait(false)); }
            catch (OperationCanceledException ex) { source.TrySetCanceled(ex.CancellationToken); }
            catch (Exception ex)
            {
                source.TrySetException(ex);
                _ = source.Task.Exception;
            }
            finally
            {
                lock (pending)
                    if (pending.TryGetValue(key,out var current) && current == task) pending.Remove(key);
            }
        }
    }
}
