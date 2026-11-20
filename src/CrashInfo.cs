using System.Globalization;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace BeyondShell;

// R67 C#：查“上次为什么突然退出了”。
//  - 指挥舱开着时，程序目录里有一个 commander.running（正常退出时删掉）。下次打开还在，说明上次不是正常退出的（崩溃 / 卡死后被关掉 / 被结束）。
//  - 这时去 Windows 的“应用程序”事件日志里找上次指挥舱的崩溃 / 卡死记录（.NET 异常的完整报错、出错的模块、Windows 错误报告），抄进 commander.log。
//    不用你自己去翻“事件查看器”，把 commander.log 发过来就能看到原因。只读，不改任何东西。
internal static class CrashInfo
{
    static string MarkerPath => Path.Combine(Paths.ROOT, "commander.running");

    public static string Previous() { try { return File.Exists(MarkerPath) ? File.ReadAllText(MarkerPath).Trim() : null; } catch { return null; } }
    public static void Mark(string text) { try { File.WriteAllText(MarkerPath, text); } catch { } }
    public static void Clear() { try { File.Delete(MarkerPath); } catch { } }

    // 标记里记的启动时间（UTC）；读不出来就当两天前
    public static DateTime StartedAt(string marker)
    {
        var m = Regex.Match(marker ?? "", @"started (\S+)");
        return m.Success && DateTime.TryParse(m.Groups[1].Value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var t) ? t : DateTime.UtcNow.AddDays(-2);
    }

    [DllImport("wevtapi.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern nint EvtQuery(nint session, string path, string query, int flags);
    [DllImport("wevtapi.dll", SetLastError = true)] static extern bool EvtNext(nint resultSet, int count, [Out] nint[] events, int timeout, int flags, out int returned);
    [DllImport("wevtapi.dll", SetLastError = true)] static extern bool EvtRender(nint context, nint fragment, int flags, int bufferSize, nint buffer, out int used, out int props);
    [DllImport("wevtapi.dll")] static extern bool EvtClose(nint handle);
    const int EvtQueryChannelPath = 0x1, EvtQueryReverseDirection = 0x200, EvtRenderEventXml = 1;

    // 从 since 起（往前多看 2 分钟）应用程序日志里和指挥舱有关的崩溃 / 卡死记录，新的在前，最多 max 条
    public static List<string> Events(DateTime sinceUtc, int max = 6)
    {
        var output = new List<string>();
        string exe = Path.GetFileName(Paths.EXE);
        long span = (long)Math.Clamp((DateTime.UtcNow - sinceUtc).TotalMilliseconds + 120000, 600000, 7.0 * 86400000);
        string query = "*[System[(Provider[@Name='Application Error'] or Provider[@Name='.NET Runtime'] or Provider[@Name='Application Hang'] or Provider[@Name='Windows Error Reporting']) and TimeCreated[timediff(@SystemTime) <= " + span + "]]]";
        nint rs = 0;
        try { rs = EvtQuery(0, "Application", query, EvtQueryChannelPath | EvtQueryReverseDirection); }
        catch (Exception e) { output.Add("event log unavailable: " + e.Message); return output; }
        if (rs == 0) { output.Add("event log query failed, error " + Marshal.GetLastWin32Error()); return output; }
        try
        {
            var events = new nint[16];
            int scanned = 0;
            while (output.Count < max && scanned < 300 && EvtNext(rs, events.Length, events, 3000, 0, out int got) && got > 0)
            {
                for (int i = 0; i < got; i++)
                {
                    try
                    {
                        scanned++;
                        if (output.Count >= max) continue;
                        string xml = Render(events[i]);
                        if (xml == null) continue;
                        if (xml.IndexOf(exe, StringComparison.OrdinalIgnoreCase) < 0 && xml.IndexOf("BeyondShell", StringComparison.OrdinalIgnoreCase) < 0) continue;
                        output.Add(Summary(xml));
                    }
                    catch { }
                    finally { EvtClose(events[i]); }
                }
            }
        }
        finally { EvtClose(rs); }
        return output;
    }

    static string Render(nint ev)
    {
        EvtRender(0, ev, EvtRenderEventXml, 0, 0, out int used, out _);   // 先问要多大
        if (used <= 0 || used > 4 << 20) return null;
        nint buf = Marshal.AllocHGlobal(used);
        try { return EvtRender(0, ev, EvtRenderEventXml, used, buf, out _, out _) ? Marshal.PtrToStringUni(buf) : null; }
        finally { Marshal.FreeHGlobal(buf); }
    }

    static string Pick(string xml, string re) { var m = Regex.Match(xml, re); return m.Success ? m.Groups[1].Value : "?"; }

    // 一条记录压成一行：来源 编号 时间：各项数据（.NET 的报错是一整段带调用栈的文字，换行换成 ⏎）
    static string Summary(string xml)
    {
        string provider = Pick(xml, "<Provider Name=['\"]([^'\"]+)['\"]"), id = Pick(xml, "<EventID[^>]*>(\\d+)</EventID>"), time = Pick(xml, "SystemTime=['\"]([^'\"]+)['\"]");
        var data = Regex.Matches(xml, "<Data(?:\\s+Name=['\"][^'\"]*['\"])?>([^<]*)</Data>")
            .Select(m => WebUtility.HtmlDecode(m.Groups[1].Value).Trim())
            .Where(s => s.Length > 0);
        string text = string.Join(" | ", data).Replace("\r\n", "\n").Replace('\r', '\n').Replace("\n", " ⏎ ");
        if (text.Length > 3000) text = text[..3000] + " …";
        return $"{provider} {id} at {time}: {text}";
    }
}
