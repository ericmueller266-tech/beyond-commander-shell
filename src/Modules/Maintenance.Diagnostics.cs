using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Maint
{
    // ---------- 诊断包：日志、版本、各浏览器状态；不带密钥、PIN、聊天内容、客户资料
    static byte[] tail(string file, long bytes)
    {
        try
        {
            using var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            long n = Math.Min(bytes, fs.Length); var b = new byte[n];
            fs.Seek(fs.Length - n, SeekOrigin.Begin);
            int read = 0; while (read < n) { int k = fs.Read(b, read, (int)(n - read)); if (k <= 0) break; read += k; }
            return b;
        }
        catch { return null; }
    }

    static readonly string[] TECH = { "gpu reset", "hy runtime", "resource", "ime lift", "translate health", "user mark", "ime typing on commander", "background saver", "restore", "focus owner", "ime focus back from frame", "switch", "input wake side effect", "input wake ok", "input wake no reply", "input wake stopped", "input shortcut", "ime focus/caret", "slow reveal", "slow native", "frame inset", "own bar top", "hy exit", "hy error", "reload failed page" };
    static readonly string[] EVENTS = { "main thread stall", "child process gone", "uncaught", "unhandled rejection", "input wake failed", "input wake gave up", "theme transition", "theme front slow", "ads startup", "shutdown", "refresh", "build", "UPDATE VERIFIED", "UPDATE NOT VERIFIED", "更新已验证", "更新未验证" };
    static readonly Regex TIMES = new(@"^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{3}Z)?)[ ]+(.*)$");

    // Never trust event arguments, including multiline errors and old log files.
    internal static string DiagnosticEvent(string rest)
    {
        if (Regex.IsMatch(rest, @"^hy (exit [0-9]{1,10}|start failed -?[0-9]{1,11}|runtime missing(?: [0-9]+)?|starting|port busy|health failed|health timeout|ready)\z"))
            return rest;
        return EVENTS.FirstOrDefault(name => rest == name || rest.StartsWith(name + " ", StringComparison.Ordinal) || rest.StartsWith(name + ".", StringComparison.Ordinal))
            ?? TECH.FirstOrDefault(name => rest == name || rest.StartsWith(name + " ", StringComparison.Ordinal));
    }

    static string diagnosticLog(byte[] buffer)
    {
        if (buffer == null) return null;
        var lines = Regex.Split(Encoding.UTF8.GetString(buffer), "\r?\n").Where(l => l != "").ToList();
        var safe = new List<string>();
        foreach (var line in lines)
        {
            var match = TIMES.Match(line);
            if (!match.Success) continue;
            if (DiagnosticEvent(match.Groups[2].Value) is string ev)
                safe.Add(match.Groups[1].Value + " " + ev);
        }
        return "采样行数 " + lines.Count + "，识别事件 " + safe.Count + "\n" + string.Join("\n", safe.Skip(Math.Max(0, safe.Count - 1500)));
    }

    static JsonObject scalar(JsonNode o, params string[] keys)
    {
        var r = new JsonObject();
        foreach (var k in keys) { var v = J.Get(o, k); if (J.IsTrue(v) || J.IsFalse(v) || (J.IsNum(v) && double.IsFinite(J.Num(v)))) r[k] = v.DeepClone(); }
        return r;
    }

    static JsonObject safeState(JsonNode state)
    {
        var versions = new JsonObject();
        foreach (var k in new[] { "electron", "chrome", "node", "os" })
        {
            var v = J.At(state, "versions", k);
            if (J.IsStr(v) && Regex.IsMatch(J.Str(v), @"^\d+(?:\.\d+){0,4}$")) versions[k] = J.Str(v);
        }
        foreach (var (k, v) in scalar(J.Get(state, "versions"), "dpi").ToList()) versions[k] = v?.DeepClone();
        var tabs = new JsonArray();
        foreach (var t in J.Items(J.Get(state, "tabs")))
        {
            string type = J.Str(J.Get(t, "type"));
            var o = new JsonObject { ["type"] = type is "chrome" or "ads" or "bit" or "adsui" or "capture" or "signal" ? type : "other" };
            foreach (var (k, v) in scalar(t, "parked", "deferred", "topH", "nativeBar", "conn", "themePages").ToList()) o[k] = v?.DeepClone();
            tabs.Add(o);
        }
        var r = new JsonObject { ["versions"] = versions };
        string theme = J.Str(J.Get(state, "theme"));
        if (theme is "light" or "dark") r["theme"] = theme;
        r["engines"] = scalar(J.Get(state, "engines"), "chrome", "ads", "bit", "signal", "adsInstalled", "bitInstalled");
        r["hy"] = scalar(J.Get(state, "hy"), "installed", "running", "busy", "starting", "needRuntime", "progress");
        r["crmSync"] = scalar(J.Get(state, "crmSync"), "contacts", "browsers", "rev");
        r["tabs"] = tabs;
        return r;
    }

    public static byte[] diagnosticZip(string root, JsonObject extra)
    {
        var entries = new List<(string, byte[])>();
        void add(string name, string data) { if (data != null) entries.Add((name, Encoding.UTF8.GetBytes(data))); }
        add("commander.log", diagnosticLog(tail(Path.Combine(root, "commander.log"), 3 * 1024 * 1024)));
        add("commander.1.log", diagnosticLog(tail(Path.Combine(root, "commander.1.log"), 1024 * 1024)));
        try
        {
            var c = JsonNode.Parse(File.ReadAllText(Path.Combine(root, "config.json"), Encoding.UTF8));
            var s = new JsonObject();
            string th = J.Str(J.Get(c, "theme")); if (th is "light" or "dark") s["theme"] = th;
            s["restoreOnStart"] = J.IsTrue(J.Get(c, "restoreOnStart")); s["adsServiceMode"] = J.IsTrue(J.Get(c, "adsServiceMode"));
            s["adsCount"] = J.Get(c, "adsWorkspaces") is JsonArray aw ? aw.Count : 0;
            s["bitCount"] = J.Get(c, "bitWorkspaces") is JsonArray bw ? bw.Count : 0;
            add("设置摘要.json", s.ToJsonString(J.Pretty));
        }
        catch { add("config-读取失败.txt", "无法读取设置。"); }
        add("Signal-update-report.txt", diagnosticLog(tail(Path.Combine(root, "Signal-web", "signal-update-report.txt"), 512 * 1024)));
        add("LocalHY-运行日志.txt", diagnosticLog(tail(Path.Combine(root, "LocalHY", "server.log"), 512 * 1024)));
        var versions = new JsonObject();
        foreach (var key in new[] { "bridge", "panel" })
        {
            var v = J.At(extra, "versions", key);
            if (J.IsNum(v) && J.Num(v) == Math.Floor(J.Num(v))) versions[key] = v.DeepClone();
        }
        static string Version(string value) => Regex.IsMatch(value ?? "", @"^(?:[RrVv]|build-)?\d{1,12}(?:\.\d{1,8}){0,4}\z") ? value : "";
        try { versions["patch"] = Version(J.S(JsonNode.Parse(File.ReadAllText(P(root, "resources/app/patch/manifest.json"), Encoding.UTF8)), "version")); } catch { }
        versions["commander"] = Version(InstalledBuild(root));
        versions["shell"] = Version(J.Str(J.At(extra, "versions", "shell")));
        add("版本.json", versions.ToJsonString(J.Pretty));
        add("状态（已隐藏密钥）.json", safeState(J.Get(extra, "state")).ToJsonString(J.Pretty));
        add("说明.txt", "出海指挥舱诊断包 · " + DateTime.Now.ToString("yyyy/M/d HH:mm:ss") + "\r\n包含：近期日志事件摘要、版本号、设置摘要、各浏览器连接状态。\r\n不包含：聊天内容、客户跟进、浏览器里的账号和 Cookie。\r\n");
        return writeZip(entries);
    }
}
