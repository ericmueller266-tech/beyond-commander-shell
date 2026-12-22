using System.Globalization;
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
    public static Action OnHealthDirty;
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
        try { var it = Health.Mon.FromLog(line); if (it != null && it.level != "info") OnHealthDirty?.Invoke(); } catch { }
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

// R58 指挥舱体检：日志里的异常事件顺手记进体检（只在内存里）。照 health.js
internal sealed class HealthIssue
{
    public string kind, level, text, detail;
    public long first, last;
    public int count;
}

internal sealed class Health
{
    public static Health Mon = new();

    sealed record Rule(System.Text.RegularExpressions.Regex re, string kind, Func<System.Text.RegularExpressions.Match, string> level, Func<System.Text.RegularExpressions.Match, string> text);
    static Rule R(string re, string kind, string level, string text) => new(new(re), kind, _ => level, _ => text);
    static Rule R(string re, string kind, Func<System.Text.RegularExpressions.Match, string> level, Func<System.Text.RegularExpressions.Match, string> text) => new(new(re), kind, level, text);
    static Rule R(string re, string kind, string level, Func<System.Text.RegularExpressions.Match, string> text) => new(new(re), kind, _ => level, text);

    static double StallMs(System.Text.RegularExpressions.Match match) =>
        double.TryParse(match.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var ms) && double.IsFinite(ms) ? ms : 0;

    static readonly Rule[] LOG_RULES =
    {
        R(@"^main thread stall ([0-9]+)", "stall", m => StallMs(m) >= 2000 ? "bad" : "warn", m => "指挥舱卡住了 " + (StallMs(m) / 1000).ToString("0.0", CultureInfo.InvariantCulture) + " 秒（界面没反应）"),
        R(@"^child process gone \S+ (?!clean-exit)", "crash", "bad", "指挥舱内部有个进程崩溃了（已自动恢复）"),
        R(@"^(uncaught|unhandled rejection)", "error", "warn", "程序里出了一个错误（已拦下，没影响使用的话可以不管）"),
        R(@"^input wake (failed|gave up)", "input", "warn", "切到窗口后，网页输入框没接上输入法"),
        R(@"^ime typing on commander no-field", "ime-frame", "warn", "按键落在了指挥舱自己身上、没进网页（左上角小框就是这种时候出现）"),
        R(@"^hy exit", "hy", "warn", "本地混元翻译停止了（重启指挥舱会再启动）"),
        R(@"^hy error", "hy", "warn", "本地混元翻译出错"),
        R(@"^background saver (?!ready|saving|deep|normal|trim|unavailable)", "saver", "warn", "后台省电出错"),
        R(@"^background saver unavailable", "saver", "info", "后台省电在这台电脑上用不了"),
        R(@"^reload failed page", "reload", "info", "有网页没加载出来，已自动重新加载"),
        R(@"^unpark waits: window not responding", "hung", "bad", "有个浏览器窗口没响应"),
        R(@"^page crashed .* gave up", "page-crash", "bad", "有个网页 10 分钟里崩溃了 3 次以上，不再自动刷新（多半是电脑内存不够，关掉几个不用的窗口）"),
        R(@"^page crashed .* reload \d+", "page-crash", "warn", "有个网页崩溃了，已自动刷新（内存紧张时容易出现）"),
        R(@"^browser window gone (ads|bit)", "gone", "warn", "有个 ADS / 比特浏览器窗口自己关掉了（可能是浏览器崩溃）"),
        R(@"^ui unresponsive", "ui", "warn", "指挥舱界面有一阵没反应"),
        R(@"^ui process gone (?!clean-exit)", "ui", "bad", "指挥舱界面崩溃了（已自动重新加载）"),
        R(@"^ui reload gave up", "ui", "bad", "指挥舱界面 5 分钟内崩溃了 3 次，不再自动重新加载，请重启指挥舱"),
        R(@"^restore \S+:\S+ ", "restore", "warn", "启动时有窗口没恢复成功（可以在左边点它重新打开）"),
        R(@"^slow reveal \S+ (\d+)", "slow", "info", m => "切换窗口慢（" + m.Groups[1].Value + " 毫秒）"),
    };

    readonly List<HealthIssue> issues = new();
    const int max = 200;
    const long mergeMs = 60000;

    public static int Rank(string l) => l switch { "info" => 1, "warn" => 2, "bad" => 3, _ => 0 };

    public HealthIssue Add(string kind, string level, string text, string detail = "")
    {
        lock (issues)
        {
            long t = Js.Now;
            var prev = issues.FirstOrDefault(x => x.kind == kind && x.text == text && t - x.last < mergeMs);
            if (prev != null) { prev.last = t; prev.count++; if (!string.IsNullOrEmpty(detail)) prev.detail = detail; if (Rank(level) > Rank(prev.level)) prev.level = level; return prev; }
            var it = new HealthIssue { kind = kind, level = level, text = text, first = t, last = t, count = 1, detail = detail ?? "" };
            issues.Add(it); if (issues.Count > max) issues.RemoveRange(0, issues.Count - max);
            return it;
        }
    }

    public HealthIssue FromLog(string line)
    {
        foreach (var r in LOG_RULES)
        {
            var m = r.re.Match(line); if (!m.Success) continue;
            return Add(r.kind, r.level(m), r.text(m));
        }
        return null;
    }

    // 最近 windowMs 里最严重的一级（给侧栏的小圆点用）
    public string Level(long windowMs = 10 * 60000)
    {
        lock (issues)
        {
            long t = Js.Now; string best = "ok";
            foreach (var x in issues) if (t - x.last <= windowMs && x.kind != "mark" && Rank(x.level) > Rank(best)) best = x.level;
            return best;
        }
    }

    public List<HealthIssue> List() { lock (issues) { var l = issues.ToList(); l.Reverse(); return l; } }
    public void Clear() { lock (issues) issues.Clear(); }
    static string Iso(long ms) => DateTimeOffset.FromUnixTimeMilliseconds(ms).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'");
    public List<object> ExportSafe() { lock (issues) return issues.Select(x => (object)new { kind = x.kind, level = x.level, first = Iso(x.first), last = Iso(x.last), count = x.count }).ToList(); }
}
