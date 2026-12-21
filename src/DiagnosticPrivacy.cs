using System.Text.RegularExpressions;

namespace BeyondShell;

// Free text can contain an entire editor, a translated reply or a remote
// exception quoting both. Never copy a substring into a diagnostic sink.
internal static class DiagnosticPrivacy
{
    internal static string Summary(string value) =>
        $"[已隐藏 {value?.Length ?? 0} 字{(Regex.IsMatch(value ?? "", @"[\u3400-\u9fff]") ? " 含中文" : "")}]";

    internal static string Panel(string line)
    {
        string kind = line switch
        {
            "panel started (C#)" or "panel exited" => line,
            _ when line.StartsWith("runtime.json 内容损坏", StringComparison.Ordinal) => "runtime.json 内容损坏",
            _ when line.StartsWith("accounts.json 内容损坏", StringComparison.Ordinal) => "accounts.json 内容损坏",
            _ when line.StartsWith("accounts.json", StringComparison.Ordinal) && line.Contains("完好副本恢复") => "accounts.json 完好副本恢复",
            _ when line.StartsWith("resolve bridge", StringComparison.Ordinal) => "resolve bridge",
            _ when line.StartsWith("auto-start accounts", StringComparison.Ordinal) => "auto-start accounts",
            _ when line.StartsWith("快捷方式更新失败", StringComparison.Ordinal) => "快捷方式更新失败",
            _ => "panel"
        };
        return kind + " " + Summary(line);
    }
}
