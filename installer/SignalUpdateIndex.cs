// Loaded by the Windows PowerShell 5.1 panel as a precompiled .NET Framework DLL.
// Only classifies the existing read-only update snapshot. Never opens a process.
using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

public sealed class BeyondUpdateIndex
{
    private static readonly Regex Bridge = new Regex(
        @"(?:^|\s)--signal-panel-account=(Account[0-9]+)(?=\s|$)", RegexOptions.IgnoreCase);
    private static readonly Regex Flag = new Regex("--user-data-dir", RegexOptions.IgnoreCase);
    private static readonly Regex DirectoryArg = new Regex(
        @"(?:^|\s)(?:""--user-data-dir=([^""]+)""|--user-data-dir(?:=|\s+)(?:""([^""]+)""|([^\s""]+)))(?=\s|$)",
        RegexOptions.IgnoreCase);
    private readonly HashSet<string> bridges = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> folders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private readonly List<string> unquoted = new List<string>();

    public void AddBridge(string command)
    {
        if (String.IsNullOrEmpty(command)) return;
        foreach (Match m in Bridge.Matches(command)) bridges.Add(m.Groups[1].Value);
    }

    public void AddMain(string command)
    {
        if (String.IsNullOrEmpty(command) || Flag.Matches(command).Count != 1) return;
        Match m = DirectoryArg.Match(command);
        if (!m.Success) return;
        if (m.Groups[3].Success)
        {
            // Preserve the original panel's handling of old, unquoted paths with spaces.
            unquoted.Add(command);
            folders.Add(m.Groups[3].Value);
        }
        else folders.Add(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value);
    }

    public bool HasBridge(string account) { return bridges.Contains(account); }

    public bool HasMain(string folder)
    {
        if (String.IsNullOrEmpty(folder)) return false;
        if (folders.Contains(folder)) return true;
        if (unquoted.Count == 0 || !Regex.IsMatch(folder, @"\s")) return false;
        string pattern = @"(?:^|\s)--user-data-dir(?:=|\s+)" + Regex.Escape(folder) + @"(?=\s|$)";
        foreach (string command in unquoted)
            if (Regex.IsMatch(command, pattern, RegexOptions.IgnoreCase)) return true;
        return false;
    }
}
