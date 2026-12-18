namespace BeyondShell.SignalBridge;

internal static partial class JsLowerMap
{
    static readonly Dictionary<int, string> Map = Rows.ToDictionary(r => r.CodePoint, r => r.Lower);

    // 单独一个码位的小写（不含词尾 Σ 的上下文规则）；没有变化时返回 null
    public static string Lower(int codePoint) => Map.TryGetValue(codePoint, out string l) ? l : null;
}
