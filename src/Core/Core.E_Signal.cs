using System.IO.Compression;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 1398~1479 行：R41 Signal 网页桥同步到旁边的 Beyond Translator、R40 Signal 账号自动启动、refreshEngines
internal static partial class Core
{
    static readonly string[] SIGNAL_PANEL_SET = { "SignalPanel.ps1", "panel.html", "start-hidden.vbs", "update-and-check.ps1", "更新并检查.bat", "打开账户面板.bat", "account-delete.mjs", "storage-migrate.mjs",
        "bt-audio-panel.ps1", "bt-workspaces.ps1", "bt-channel-library.cjs", "bt-signal.html", "bt-signal.js", "bt-signal.css", "bt-logo.png", "bt-tray.ico", "install-voice-runtime.ps1", "安装语音运行库.bat" };

    // 从 zip 里读一个小文本文件（不解压整个包）
    static string zipReadText(string file, string name)
    {
        using var z = ZipFile.OpenRead(file);
        var e = z.GetEntry(name) ?? throw new Exception("not found in zip: " + name);
        using var s = e.Open(); using var r = new StreamReader(s, new UTF8Encoding(false));
        return r.ReadToEnd();
    }

    static int bridgeVersionOf(string zip)
    {
        try
        {
            var j = JsonNode.Parse(Regex.Replace(zipReadText(zip, "signalwebapp-main/package.json"), "^﻿", ""));
            var m = Regex.Match(J.S(j, "version"), @"media\.(\d+)$"); return m.Success ? int.Parse(m.Groups[1].Value) : 0;
        }
        catch { return 0; }
    }

    static int panelBuildOf(string file)
    {
        try { var m = Regex.Match(File.ReadAllText(file, Encoding.UTF8), @"panelBuild = 'signal-panel-media(\d+)'"); return m.Success ? int.Parse(m.Groups[1].Value) : 0; }
        catch { return 0; }
    }

    sealed class SyncResult { public int copied; public List<string> files; public (int bridge, int panel) mine, theirs; public string backup; }

    static SyncResult syncTranslatorSignal(string src = null, string dst = null)
    {
        src ??= Path.Combine(ROOT, "Signal-web"); dst ??= Path.Combine(ROOT, "..", "Beyond Translator", "Signal-web");
        try
        {
            if (!File.Exists(Path.Combine(dst, "SignalPanel.ps1")) || !File.Exists(Path.Combine(src, "SignalPanel.ps1")) || string.Equals(Path.GetFullPath(src), Path.GetFullPath(dst), StringComparison.OrdinalIgnoreCase)) return null;
            var mine = (bridgeVersionOf(Path.Combine(src, "signalwebapp-main.zip")), panelBuildOf(Path.Combine(src, "SignalPanel.ps1")));
            var theirs = (bridgeVersionOf(Path.Combine(dst, "signalwebapp-main.zip")), panelBuildOf(Path.Combine(dst, "SignalPanel.ps1")));
            var files = new List<string>();
            if (mine.Item2 != 0 && mine.Item2 > theirs.Item2) files.AddRange(SIGNAL_PANEL_SET.Where(f => File.Exists(Path.Combine(src, f))));
            if (mine.Item1 != 0 && mine.Item1 > theirs.Item1) files.Add("signalwebapp-main.zip");
            if (files.Count == 0) return new SyncResult { copied = 0, mine = mine, theirs = theirs };
            // 脚本内的版本号是下次启动的判断依据，必须在其依赖全部就位后才更新。
            if (files.Remove("SignalPanel.ps1")) files.Add("SignalPanel.ps1");
            string stamp = DateTime.UtcNow.ToString("yyyyMMddHHmmss"), backup = Path.Combine(dst, "_同步前备份_" + stamp + "-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(backup);
            var applied = new Stack<(string file, string original)>();
            try
            {
                foreach (string f in files)
                {
                    string target = Path.Combine(dst, f), tmp = Path.Combine(backup, f + ".sync-tmp");
                    string original = File.Exists(target) ? Path.Combine(backup, f) : null;
                    try
                    {
                        File.Copy(Path.Combine(src, f), tmp);
                        if (original == null) File.Move(tmp, target);
                        else File.Replace(tmp, target, original);
                        applied.Push((target, original));
                    }
                    finally { try { File.Delete(tmp); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
                }
            }
            catch
            {
                // 回退也可能遇到占用。把已换入的文件留在本轮备份目录，继续恢复其他文件。
                while (applied.TryPop(out var entry))
                {
                    string displaced = Path.Combine(backup, Path.GetFileName(entry.file) + ".interrupted");
                    try
                    {
                        if (entry.original == null) File.Move(entry.file, displaced);
                        else File.Replace(entry.original, entry.file, displaced);
                    }
                    catch (Exception ex) { log("translator signal rollback failed", ex.GetType().Name); }
                }
                throw;
            }
            log("translator signal sync", "copied", files.Count, "bridge", theirs.Item1, "->", files.Contains("signalwebapp-main.zip") ? mine.Item1 : theirs.Item1, "panel", theirs.Item2, "->", files.Count > 1 || !files.Contains("signalwebapp-main.zip") ? mine.Item2 : theirs.Item2, "backup", backup);
            return new SyncResult { copied = files.Count, files = files, mine = mine, theirs = theirs, backup = backup };
        }
        catch (Exception e) { log("translator signal sync failed", e.Message); return null; }
    }

    static bool signalAutoStartDone, translatorSyncDone;

    static readonly SharedReads<string,JsonNode> panelReads = new();
    static async Task<JsonNode> signalPanelCall(string route, string method = "GET", object body = null)
    {
        if (method == "GET" && body == null && route is "/api/state" or "/api/desktop-state" or "/api/desktop-external")
        {
            var result = await panelReads.Read(route, () => PanelRequest(route,method,body));
            return result?.DeepClone();
        }
        if (method == "GET") return await PanelRequest(route,method,body);
        panelReads.Invalidate();
        try { return await PanelRequest(route,method,body); }
        finally { panelReads.Invalidate(); }
    }

    static async Task<JsonNode> PanelRequest(string route, string method, object body)
    {
        var headers = new Dictionary<string, string> { ["Origin"] = "http://127.0.0.1:7790", ["X-Signal-Panel"] = "1" };
        var tokenPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SignalWebPanel", "panel-token");
        if (File.Exists(tokenPath))
        {
            string token = (await File.ReadAllTextAsync(tokenPath)).Trim();
            if (token.Length > 0) headers["Authorization"] = "Bearer " + token;
        }
        string data = null;
        if (body != null) { data = J.Stringify(body); headers["Content-Type"] = "application/json; charset=utf-8"; }
        HttpRes res;
        try { res = await fetch("http://127.0.0.1:7790" + route, method, 20000, headers, data); }
        catch (TaskCanceledException) { throw new Exception("Signal 账号面板正忙，没有及时回应，请稍后再试。"); }
        if (res.status < 200 || res.status >= 300)
        {
            string why = null;
            try { why = J.Str(J.ParseOrThrow(Regex.Replace(res.body ?? "", "^\uFEFF", "")), "error"); } catch { }
            throw new Exception(!string.IsNullOrWhiteSpace(why) ? why : "面板返回 " + res.status);
        }
        try { return J.ParseOrThrow(Regex.Replace(res.body, "^﻿", "")); }
        catch { throw new Exception("面板回的内容读不懂"); }
    }

    // Share startup polling, but let each caller stop waiting independently.
    static readonly SharedReads<int,bool> readyChecks = new();
    static async Task<bool> EnsurePanelReady(int attempts,CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        if (await portOpen(7790)) return true;
        ct.ThrowIfCancellationRequested();
        if (quitting) return false;
        StartSignalPanel();
        for (int i = 0; i < attempts && !quitting; i++)
        {
            ct.ThrowIfCancellationRequested();
            if (await readyChecks.Read(7790, async () =>
            {
                await Task.Delay(500);
                return !quitting && await portOpen(7790);
            }).WaitAsync(ct)) return true;
        }
        return false;
    }

    static async Task signalAutoStart(bool panelWasUp)
    {
        if (signalAutoStartDone) return; signalAutoStartDone = true;
        // 面板是指挥舱这次刚启动的：它自己会拉；等它起来后再核对一遍，漏掉的补上
        for (int i = 0; i < 40 && !quitting && !(await portOpen(7790)); i++) await sleep(1500);
        if (quitting) return;
        if (!panelWasUp) await sleep(6000);
        if (quitting) return;
        Js.Fire(syncSignalKeys("startup"));   // 首页的 AI 密钥同步给 Signal 网页端
        var st = await signalPanelCall("/api/state");
        if (st == null || J.Get(st, "accounts") is not JsonArray accounts) { log("signal auto-start: not the expected panel"); return; }
        var pend = new HashSet<string>(J.Items(J.Get(st, "pending")).Select(x => J.Str(x) ?? "null"));
        bool autoAll = J.IsTrue(J.Get(st, "autoStartAccounts"));
        var want = accounts.Where(a => a != null && J.Truthy(J.Get(a, "name")) && (autoAll || J.IsTrue(J.Get(a, "autoStart"))) && !J.IsTrue(J.Get(a, "running")) && !J.IsTrue(J.Get(a, "starting")) && !pend.Contains(J.Str(J.Get(a, "name")))).ToList();
        var scheduled = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var a in want) {
            if (quitting) return;
            if (!scheduled.Add(J.Str(J.Get(a, "name")))) continue;
            try { await signalPanelCall("/api/start", "POST", new { name = J.Str(J.Get(a, "name")) }); } catch (Exception e) { log("signal auto-start", J.Str(J.Get(a, "name")), "failed", e.Message); } }
        log("signal auto-start", "started", want.Count, "of", accounts.Count, "auto", accounts.Count(a => autoAll || J.IsTrue(J.Get(a, "autoStart"))), "panel was", panelWasUp ? "running" : "launched now");
    }

    static async Task refreshEngines()
    {
        var chromeT = findChrome(); var adsT = findAds(); var bitT = Js.Catch(bit.find(), false);
        await Task.WhenAll(chromeT, adsT, bitT);
        engines.chrome = chromeT.Result; engines.ads = adsT.Result; engines.bit = bitT.Result;
        await loadAdsList();
        await loadBitList();
        Js.Fire(Js.Catch(detectInstalled(), e => log("detect installed", e.Message)));   // 后台查，不拖慢启动
        engines.signal = await portOpen(7790);
        bool panelWasUp = engines.signal;
        Js.Fire(Js.Catch(refreshSignalHealth()));
        if (!translatorSyncDone)
        {
            translatorSyncDone = true; var r = syncTranslatorSignal();
            if (r != null && r.copied > 0) toast("已把 Signal 网页桥同步到 Beyond Translator（media." + r.mine.bridge + "）。翻译器下次启动时生效", "ok");   // R41
        }
        if (!engines.signal) StartSignalPanel();
        Js.Fire(Js.Catch(signalAutoStart(panelWasUp), e => log("signal auto-start failed", e.Message)));   // R40
        Js.Fire(Js.Catch(hyStart(), e => log("hy start", e.Message)));   // R38
        push();
    }
}
