using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// 和 Node 版 new Intl.DateTimeFormat('zh-CN', {timeZone}) 判断时区是否有效的结果一致：
// - 时区名（含 PRC、US/Pacific 这类旧别名），大小写不敏感
// - UTC 偏移：±HH、±HHMM、±HH:MM（时 00–23，分 00–59；减号也可以是 U+2212）
internal static partial class TimeZoneNames
{
    // Names 位于生成的分部类中，字段初始化顺序会随编译文件顺序变化。
    static readonly HashSet<string> Set;
    static TimeZoneNames() => Set = new(Names, StringComparer.OrdinalIgnoreCase);
    // .NET 的 $ 会在末尾换行前命中，导致网页桥拒绝的偏移仍被本机保存并推进资料修订号。
    static readonly Regex Offset = new(@"\A[+\u2212-](?:[01][0-9]|2[0-3])(?::?[0-5][0-9])?\z", RegexOptions.CultureInvariant);

    public static bool IsValid(string zone) => !string.IsNullOrEmpty(zone) && (Set.Contains(zone) || Offset.IsMatch(zone));
    public static IReadOnlyCollection<string> All => Names;
}
