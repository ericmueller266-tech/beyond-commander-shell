using System.Text;

namespace BeyondShell;

// 写盘要“真的写进磁盘”再替换原文件。
// 只写进系统缓存（File.WriteAllText / WriteAllBytes）就改名替换的话，断电、强制关机、蓝屏之后，
// 文件可能变成“长度对、内容全是 0 字节”——之后再读就是坏文件（Signal 面板报“无效的 JSON 基元”就是这种）。
// 这里：先写临时文件并 WriteThrough + Flush(true) 落盘，再替换；keepBak 时把被替换的旧文件留成 .bak（上一份完好的）。
internal static class DurableFile
{
    // Short sharing violations during a rename are common on Windows.
    internal static void RetryIo(Action action, CancellationToken ct = default)
    {
        for (int attempt = 0; ; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            try { action(); return; }
            catch (Exception e) when (attempt < 4 && e is IOException or UnauthorizedAccessException)
            {
                int delay = 40 << attempt;
                if (ct.CanBeCanceled) ct.WaitHandle.WaitOne(delay);
                else Thread.Sleep(delay);
            }
        }
    }

    static readonly object[] commitLocks = Enumerable.Range(0, 64).Select(_ => new object()).ToArray();
    // 仅当文件系统不支持替换时才允许分步提交。共享冲突、权限或空间不足必须保留旧备份。
    internal static bool UnsupportedReplace(Exception error) => error is PlatformNotSupportedException ||
        (error is IOException && OperatingSystem.IsWindows() && (error.HResult & 0xffff) is 1 or 50 or 120);

    public static void Write(string path, byte[] data, bool keepBak = false)
        => Commit(path, output => output.Write(data), keepBak);

    // 删除分身时取消该实例尚未提交的写入。临时文件仍在后台写，只有最终替换和取消互斥。
    internal sealed class PendingWrites
    {
        readonly object gate = new();
        bool cancelled;
        public void Cancel() { lock (gate) cancelled = true; }
        internal void IfActive(Action commit)
        {
            lock (gate) { if (!cancelled) commit(); }
        }
        public void Write(string path, byte[] bytes) => Commit(path, output => output.Write(bytes), true, this);
    }

    static void Commit(string path, Action<FileStream> write, bool keepBak, PendingWrites pending = null)
    {
        string dir = Path.GetDirectoryName(Path.GetFullPath(path));
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        string tmp = Path.Combine(dir, ".beyond-" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, FileOptions.WriteThrough))
            {
                write(fs);
                fs.Flush(true);
            }
            var index = (uint)StringComparer.OrdinalIgnoreCase.GetHashCode(Path.GetFullPath(path)) % commitLocks.Length;
            lock (commitLocks[index])
            {
                if (pending == null) Replace();
                else pending.IfActive(Replace);
            }
            void Replace()
            {
                if (keepBak && File.Exists(path))
                {
                    try { RetryIo(() => File.Replace(tmp, path, path + ".bak", true)); return; }
                    catch (Exception e) when (UnsupportedReplace(e)) { }
                    PublishFallback(tmp, path);
                    return;
                }
                RetryIo(() => File.Move(tmp, path, true));
            }
        }
        finally
        {
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
        }
    }

    // 不支持原子替换时先发布备份。界面线程只提交已在后台复制的文件，由异步保存队列负责重试。
    internal static void PublishFallback(string tmp, string path, string stagedBackup = null)
    {
        void Move(Action action)
        {
            if (stagedBackup == null) RetryIo(action);
            else action();
        }
        string backup = stagedBackup ?? tmp + ".bak.tmp";
        try
        {
            if (stagedBackup == null) RetryIo(() => File.Copy(path, backup, true));
            string previous = backup + ".previous";
            bool retained = File.Exists(path + ".bak");
            if (retained) Move(() => File.Move(path + ".bak", previous));
            try
            {
                Move(() => File.Move(backup, path + ".bak", true));
                Move(() => File.Move(tmp, path, true));
            }
            catch
            {
                // 若外部锁也挡住回退，保留 .previous 供恢复，不能在 finally 里清掉。
                if (retained) Move(() => File.Move(previous, path + ".bak", true));
                throw;
            }
            if (retained) { try { File.Delete(previous); } catch { } }
        }
        finally
        {
            if (stagedBackup == null) { try { File.Delete(backup); } catch { } }
        }
    }

    public static void WriteText(string path, string text, bool keepBak = false) =>
        Write(path, new UTF8Encoding(false).GetBytes(text ?? ""), keepBak);

    // 复制一个文件（安装 / 同步用）：同样先落盘再替换
    public static void Copy(string src, string dst)
    {
        using var input = new FileStream(src, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 65536, FileOptions.SequentialScan);
        Commit(dst, output => input.CopyTo(output), false);
    }

    // 断电留下的坏文件：空文件，或者内容全是 0 字节
    public static bool IsBlank(byte[] raw)
    {
        if (raw == null || raw.Length == 0) return true;
        foreach (byte b in raw) if (b != 0 && b != (byte)' ' && b != (byte)'\t' && b != (byte)'\r' && b != (byte)'\n') return false;
        return true;
    }
    public const string BLANK_REASON = "文件是空的或内容全是 0 字节（通常是断电或强制关机时没写完）";
    internal sealed class BlankException : IOException { public BlankException() : base(BLANK_REASON) { } }
}
