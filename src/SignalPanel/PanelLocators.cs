using System.Diagnostics;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace BeyondShell.SignalPanel;

internal static class SignalLocator
{
    static readonly Regex UninstallName = new(@"^Signal( Desktop)?( \d.*)?$", RegexOptions.IgnoreCase);
    static readonly Regex OfficialSigner = new(@"(?:^|,\s*)CN=""?(?:Signal Messenger|Open Whisper Systems)(?:,? LLC)?""?(?:,|$)", RegexOptions.IgnoreCase);
    static readonly Regex SignalExePath = new(@"^[A-Za-z]:\\.+\\Signal\.exe$", RegexOptions.IgnoreCase);

    public static string Find(PanelPlaces p)
    {
        var candidates = new List<string>();
        string env = p.Env("SIGNAL_DESKTOP_EXE");
        if (!string.IsNullOrEmpty(env)) candidates.Add(env);
        candidates.Add(Join(p.LocalAppData, @"Programs\signal-desktop\Signal.exe"));
        candidates.Add(Join(p.ProgramFiles, @"Signal\Signal.exe"));
        candidates.Add(Join(p.ProgramFilesX86, @"Signal\Signal.exe"));
        if (p.UseSystem)
        {
            foreach (var proc in Process.GetProcessesByName("Signal"))
                using (proc) candidates.Add(W.ProcessImage((uint)proc.Id));
            foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
                candidates.Add(ReadValue(hive, @"Software\Microsoft\Windows\CurrentVersion\App Paths\Signal.exe", ""));
        }
        foreach (string c in candidates)
        {
            string exe = (c ?? "").Trim().Trim('"');
            if (exe != "" && File.Exists(exe)) return exe;
        }

        // 其他官方安装位置（包括装到别的盘）：必须是 Signal 官方签名的 Signal.exe
        var paths = new List<string>();
        foreach (string baseDir in new[] { p.ProgramFiles, p.ProgramFilesX86, p.LocalAppData })
            if (!string.IsNullOrEmpty(baseDir)) paths.Add(Path.Combine(baseDir, @"signal-desktop\Signal.exe"));
        if (p.UseSystem) paths.AddRange(UninstallPaths());
        foreach (string candidate in paths)
        {
            try
            {
                string exe = Environment.ExpandEnvironmentVariables(candidate);
                if (!SignalExePath.IsMatch(exe) || !File.Exists(exe)) continue;
                if (MsRuntime.IsSignedBy(exe, cert => OfficialSigner.IsMatch(cert.Subject), "Signal 官方", out _)) return exe;
            }
            catch { }
        }

        foreach (string r in new[] { Join(p.LocalAppData, @"Programs\signal-desktop"), Join(p.ProgramFiles, "Signal"), Join(p.ProgramFilesX86, "Signal") })
        {
            if (r == null || !Directory.Exists(r)) continue;
            string hit = FindFile(r, "Signal.exe");
            if (hit != null) return hit;
        }
        return null;
    }

    static IEnumerable<string> UninstallPaths()
    {
        var views = new (RegistryHive hive, RegistryView view)[]
        {
            (RegistryHive.CurrentUser, RegistryView.Registry64),
            (RegistryHive.LocalMachine, RegistryView.Registry64),
            (RegistryHive.LocalMachine, RegistryView.Registry32),   // HKLM\Software\WOW6432Node
        };
        foreach (var (hive, view) in views)
        {
            List<string> found = new();
            try
            {
                using var root = RegistryKey.OpenBaseKey(hive, view);
                using var uninstall = root.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall");
                if (uninstall == null) continue;
                foreach (string name in uninstall.GetSubKeyNames())
                {
                    using var app = uninstall.OpenSubKey(name);
                    if (app == null || !UninstallName.IsMatch(app.GetValue("DisplayName") as string ?? "")) continue;
                    if (app.GetValue("InstallLocation") is string loc && loc != "") found.Add(Path.Combine(loc.Trim('"'), "Signal.exe"));
                    if (app.GetValue("DisplayIcon") is string icon && icon != "") found.Add(Regex.Replace(icon, @",\s*-?\d+$", "").Trim('"'));
                }
            }
            catch { }
            foreach (string f in found) yield return f;
        }
    }

    // Get-ChildItem -Recurse 的顺序：先看本目录的文件，再按名字进子目录
    static string FindFile(string dir, string name)
    {
        try
        {
            string direct = Path.Combine(dir, name);
            if (File.Exists(direct)) return direct;
            foreach (string sub in Directory.GetDirectories(dir).OrderBy(d => d, StringComparer.OrdinalIgnoreCase))
            {
                string hit = FindFile(sub, name);
                if (hit != null) return hit;
            }
        }
        catch { }
        return null;
    }

    static string ReadValue(RegistryKey hive, string key, string name)
    {
        try { using var k = hive.OpenSubKey(key); return k?.GetValue(name) as string; } catch { return null; }
    }

    internal static string Join(string a, string b) => string.IsNullOrEmpty(a) ? null : Path.Combine(a, b);
}

internal sealed class NodeLocator
{
    public const string BundledHash = "9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e";
    readonly PanelPlaces p;
    public string Selected, Version = "", Diagnostic = "";
    DateTime checkedAt;
    public int FirstTimeoutMs = 5000, RetryTimeoutMs = 15000;
    public string ExpectedHash = BundledHash;

    public NodeLocator(PanelPlaces places) { p = places; }
    public string BundledNode => Path.Combine(p.Here, @"bundled\node\node.exe");

    readonly object gate = new();
    public string Find() { lock (gate) return FindLocked(); }

    string FindLocked()
    {
        // 30 秒内成功过就直接用；失败的下次刷新再试
        if (Selected != null && (DateTime.UtcNow - checkedAt).TotalSeconds < 30 && File.Exists(Selected)) return Selected;
        Selected = null; Version = ""; Diagnostic = "";
        var problems = new List<string>();
        var candidates = new List<string> { BundledNode };
        string env = p.Env("SIGNAL_NODE_EXE");
        if (!string.IsNullOrEmpty(env)) candidates.Add(env);
        if (p.UseSystem) candidates.AddRange(OnPath("node.exe"));
        candidates.Add(Path.Combine(p.ProgramFiles ?? "", @"nodejs\node.exe"));
        candidates.Add(Path.Combine(p.ProgramFilesX86 ?? "", @"nodejs\node.exe"));
        candidates.Add(Path.Combine(p.LocalAppData ?? "", @"Programs\nodejs\node.exe"));
        string nvm = p.Env("NVM_SYMLINK");
        if (!string.IsNullOrEmpty(nvm)) candidates.Add(Path.Combine(nvm, "node.exe"));

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string candidate in candidates)
        {
            if (string.IsNullOrEmpty(candidate) || !seen.Add(candidate)) continue;
            try
            {
                if (string.Equals(candidate, BundledNode, StringComparison.OrdinalIgnoreCase)) RepairBundled(candidate);
                else if (!File.Exists(candidate)) continue;
                string version = Probe(candidate);
                Selected = candidate; Version = version; checkedAt = DateTime.UtcNow;
                Diagnostic = string.Join("；", problems);
                return candidate;
            }
            catch (Exception e) { problems.Add(candidate + "：" + e.Message); }
        }
        Diagnostic = string.Join("；", problems) + "；未找到可运行的 Node.js 22 或以上版本";
        return null;
    }

    // 包内 node.exe 被杀毒软件删掉或改坏时，从 bundled\repair\node.bin 换回来（校验哈希）
    public void RepairBundled(string target)
    {
        if (File.Exists(target) && Sha256(target) == ExpectedHash) return;
        string backup = Path.Combine(p.Here, @"bundled\repair\node.bin");
        if (!File.Exists(backup)) throw new PanelStoreException("缺少 Node.js 修复副本：" + backup);
        string dir = Path.GetDirectoryName(target);
        Directory.CreateDirectory(dir);
        string temp = Path.Combine(dir, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            File.Copy(backup, temp);
            if (Sha256(temp) != ExpectedHash) throw new PanelStoreException("Node.js 修复副本校验失败");
            try
            {
                if (File.Exists(target)) File.Replace(temp, target, null);
                else File.Move(temp, target);
            }
            catch (IOException)
            {
                // 另一个面板实例同时修好了：只要现在的文件是对的就行
                if (!File.Exists(target) || Sha256(target) != ExpectedHash) throw;
            }
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    // node --version：先等 5 秒，超时（杀毒软件第一次扫描）再等 15 秒
    public string Probe(string candidate)
    {
        try { return RunVersion(candidate, FirstTimeoutMs); }
        catch (TimeoutException) { return RunVersion(candidate, RetryTimeoutMs); }
    }

    static string RunVersion(string candidate, int timeoutMs)
    {
        using var process = new Process();
        process.StartInfo = new ProcessStartInfo(candidate, "--version")
        {
            WorkingDirectory = Path.GetDirectoryName(candidate) ?? "",
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        process.Start();
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeoutMs))
        {
            try { process.Kill(true); process.WaitForExit(1000); } catch { }
            throw new TimeoutException("Node.js 版本检测超时（" + timeoutMs + " ms）");
        }
        string version = stdout.GetAwaiter().GetResult().Trim();
        if (process.ExitCode != 0) throw new PanelStoreException("无法运行，退出码 " + process.ExitCode + " " + stderr.GetAwaiter().GetResult().Trim());
        var m = Regex.Match(version, @"^v([0-9]+)\.[0-9]+\.[0-9]+$", RegexOptions.IgnoreCase);
        if (!m.Success) throw new PanelStoreException("未返回有效 Node.js 版本");
        if (int.Parse(m.Groups[1].Value) < 22) throw new PanelStoreException("当前版本 " + version + "，需要 Node.js 22 或以上");
        return version;
    }

    // Get-Command node.exe -All：按 PATH 顺序列出所有存在的
    static IEnumerable<string> OnPath(string exe)
    {
        foreach (string dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string d = dir.Trim().Trim('"');
            if (d == "") continue;
            string f;
            try { f = Path.GetFullPath(Path.Combine(Environment.ExpandEnvironmentVariables(d), exe)); } catch { continue; }
            if (File.Exists(f)) yield return f;
        }
    }

    internal static string Sha256(string path)
    {
        using var s = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        return Convert.ToHexString(SHA256.HashData(s)).ToLowerInvariant();
    }
}
