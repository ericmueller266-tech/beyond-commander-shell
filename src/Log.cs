using System.Text;

namespace BeyondShell;

// 日志：照 main.js —— 先记在内存里，攒一小批在后台写盘；退出时同步写完；超过 4MB 把旧的改名成 commander.1.log。
internal static class Log
{
    const long LOG_MAX = 4 << 20;
    static readonly object Gate = new();
    static readonly List<string> Buf = new();
    static long size = -1;
    static bool writing, scheduled;
    public static bool MainLoaded;
    static readonly object IoGate = new();
    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    static extern int MessageBoxW(nint hwnd, string text, string title, uint flags);
    static readonly Dictionary<string, int> ErrSeen = new();

    static string LogPath => Paths.LOG_PATH;
    static string LogOld => Paths.LOG_PATH.EndsWith(".log", StringComparison.Ordinal) ? Paths.LOG_PATH[..^4] + ".1.log" : Paths.LOG_PATH + ".1";

    public static void Write(params object[] a)
    {
        string line = string.Join(" ", a.Select(Js.S));
        if(line.Length>4096)line=line[..(char.IsHighSurrogate(line[4095])?4095:4096)]+"…";
        lock (Gate)
        {
            var kind = Maint.DiagnosticEvent(line) ?? "event";
            Buf.Add(Js.IsoNow() + " " + kind + (kind == line ? "" : " " + DiagnosticPrivacy.Summary(line)) + "\n");
            if (Buf.Count > 5000) Buf.RemoveRange(0, Buf.Count - 5000);   // 磁盘一直写不进去时不让内存越攒越多
            if (!scheduled && !writing) { scheduled = true; Later(); }
        }
    }

    internal static void PruneOldLog()
    {
        lock(IoGate)try{
            if(File.Exists(LogOld)&&File.GetLastWriteTimeUtc(LogOld)<DateTime.UtcNow.AddDays(-30))File.Delete(LogOld);
        }catch(IOException){}catch(UnauthorizedAccessException){}
    }
    static void Rotate(long add)
    {
        try
        {
            if (size < 0) { try { size = new FileInfo(LogPath).Exists ? new FileInfo(LogPath).Length : 0; } catch { size = 0; } }
            if (size + add <= LOG_MAX) return;
            File.Move(LogPath, LogOld, true); size = 0;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { size = -1; }
    }

    static string Take()
    {
        lock (Gate)
        {
            if (Buf.Count == 0) return "";
            var s = string.Concat(Buf); Buf.Clear(); return s;
        }
    }

    // 攒 0.2 秒再写一批。用计时器等，不占着后台线程睡觉（以前每次都让一条后台线程干等 0.2 秒）
    static void Later() => Task.Delay(200).ContinueWith(_ => FlushSoon(), TaskScheduler.Default);

    static void FlushSoon()
    {
        lock (Gate) { scheduled = false; if (writing || Buf.Count == 0) return; writing = true; }
        try
        {
            while (true)
            {
                string data = Take();
                if (data.Length == 0) break;
                Append(data);
            }
        }
        finally
        {
            lock (Gate)
            {
                writing = false;
                if (Buf.Count > 0 && !scheduled) { scheduled = true; Later(); }
            }
        }
    }

    public static void FlushSync()
    {
        for (int i = 0; i < 50; i++) { lock (Gate) { if (!writing) break; } Thread.Sleep(20); }
        string data = Take();
        if (data.Length == 0) return;
        Append(data);
    }

    static void Append(string data)
    {
        lock (IoGate)
        try
        {
            var bytes = Encoding.UTF8.GetBytes(data);
            Rotate(bytes.Length);
            using var f = new FileStream(LogPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
            f.Write(bytes);
            if (size >= 0) size += bytes.Length;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { size = -1; }
    }

    // R16：漏掉的异常只记日志；同一条最多记 20 次。启动还没完成就出错：弹框告诉你并退出
    public static void Crash(string kind, Exception e)
    {
        try
        {
            string text = e == null ? "unknown" : e.ToString();
            string head = text.Split('\n')[0];
            if (head.Length > 200) head = head[..200];
            int n;
            lock (ErrSeen)
            {
                if (ErrSeen.Count > 200) ErrSeen.Clear();
                ErrSeen.TryGetValue(head, out n); n++; ErrSeen[head] = n;
            }
            if (n <= 20) Write(kind, n > 1 ? $"(x{n})" : "", text.Length > 2000 ? text[..2000] : text);
            if (n == 1) ThreadPool.QueueUserWorkItem(_ => FlushSoon());
        }
        catch { }
        if (!MainLoaded && kind == "uncaught")
        {
            try { FlushSync(); } catch { }
            string detail = e?.ToString() ?? "";
            if (detail.Length > 1500) detail = detail[..1500];
            string message = "出海指挥舱没能启动。请再打开一次；如果还是打不开，请把程序目录里的 commander.log 发给客服。\n\n技术信息：\n" + detail;
            const string title = "出海指挥舱启动失败";
            void Fallback() { try { MessageBoxW(0, message, title, 0x10); } catch { } }
            try
            {
                var notice = new Thread(() => {
                    try { BrandDialog.Show(message, title, MessageBoxButtons.OK, MessageBoxIcon.Error); }
                    catch { Fallback(); }
                });
                notice.SetApartmentState(ApartmentState.STA);
                notice.Start();
                notice.Join();
            }
            catch { Fallback(); }
            try { Environment.Exit(1); } catch { }
        }
    }
}
