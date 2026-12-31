using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 后台写 config.json：照 idle-config-save.js。重要设置照旧同步保存，并让还没写完的后台快照作废
internal sealed partial class IdleConfigSaver
{
    partial void BeforeFlush();
    readonly string file;
    readonly Func<string> serialize;
    readonly Action<Exception> onError;
    readonly Action onWritten;
    readonly int delayMs;
    long generation;
    bool pending;
    JsTimer timer;
    Task running;
    int serial;

    public IdleConfigSaver(string file, Func<string> serialize, Action<Exception> onError, Action onWritten, int delayMs = 500)
    { this.file = file; this.serialize = serialize; this.onError = onError; this.onWritten = onWritten; this.delayMs = delayMs; }

    void Clear() { timer?.Clear(); timer = null; }

    async Task Write()
    {
        long token = generation; string data = serialize(); string suffix = ".idle-" + Environment.ProcessId + "-" + (++serial);
        string temp = file + suffix + ".tmp", backup = file + suffix + ".bak"; bool hasBackup = false;
        try
        {
            bool same = await Task.Run(() =>
            {
                // 只把不可变快照带到后台。同步刷盘可能长时间等待设备，不能占用界面消息循环。
                var bytes = Encoding.UTF8.GetBytes(data);
                try
                {
                    if (new FileInfo(file).Length == bytes.Length && File.ReadAllBytes(file).AsSpan().SequenceEqual(bytes)) return true;
                }
                catch (IOException) { }
                using var fs = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None);
                fs.Write(bytes);
                BeforeFlush();
                fs.Flush(true);
                return false;
            });
            if (token != generation) return;
            if (same) { try { onWritten(); } catch { } return; }
            try { await Task.Run(() => File.Copy(file, backup, true)); hasBackup = true; }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
            // 版本检查和改名之间不再 await：之后的同步保存一定不会被排着队的后台改名盖掉
            if (token != generation) return;
            if (hasBackup) File.Move(backup, file + ".bak", true);
            File.Move(temp, file, true);
            try { onWritten(); } catch { }
        }
        finally
        {
            foreach (var p in new[] { temp, backup }) { try { if (File.Exists(p)) File.Delete(p); } catch { } }
        }
    }

    public Task Flush()
    {
        Clear(); if (running != null) return running;
        // R68 C#：没东西要写时 Run 当场就做完了，它的 finally（running = null）比这里的赋值还早：
        // 不能把已经结束的任务存回 running，不然以后每次 Flush 都直接拿它、再也不写
        var t = Run();
        running = t.IsCompleted ? null : t;
        return t;
        async Task Run()
        {
            int retries = 0;
            try
            {
                while (pending)
                {
                    pending = false;
                    long version = generation;
                    try { await Write(); retries = 0; }
                    catch (IOException) when (version == generation && retries < 3)
                    {
                        pending = true;
                        await Task.Delay(100 << retries++);
                    }
                }
            }
            finally { running = null; }
        }
    }

    public void Schedule()
    {
        generation++; pending = true; Clear();
        timer = Js.SetTimeout(() => { timer = null; Flush().ContinueWith(t => { if (t.IsFaulted) Js.Post(() => onError(t.Exception.GetBaseException())); }); }, delayMs);
    }

    public void Cancel() { generation++; pending = false; Clear(); }
}
