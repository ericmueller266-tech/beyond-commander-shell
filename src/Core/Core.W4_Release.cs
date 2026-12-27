using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 右键「释放窗口」：把这个浏览器从指挥舱里拿出来，变成桌面上一个普通的独立窗口（翻译、发送保护、客户跟进这些补丁都不在上面跑）。
// 做法：先照常在指挥舱里关掉它，再不经过指挥舱重新打开（谷歌分身用电脑上的 Chrome 直接打开这个分身文件夹；ADS / 比特用它们自己的接口打开，指挥舱不接管）。
// 「收回指挥舱」（或在左侧直接点它）：先关闭独立窗口，再按当前绿色模式设置启动，客户资料与翻译设置保存在指挥舱里。
internal static partial class Core
{
    static readonly HashSet<string> releasedKeys = new(StringComparer.Ordinal);
    // 关闭旧窗口时已向侧栏发送 released，此时独立窗口可能尚未启动。
    // 释放和收回按工作区互斥，避免同一分身同时被独立窗口和指挥舱打开。
    static readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte> transferring = new();

    static void registerIpcRelease()
    {
        h("releaseWs", a => releaseWs(a.Str(0)));
        h("reclaimWs", a => reclaimWs(a.Str(0)));
    }

    static object openByKey(string key)
    {
        if (releasedKeys.Contains(key)) return reclaimWs(key);   // 释放到外面的：收回来（先关外面那个，再照常打开）
        return selectStarting(key) ? null : openByKeyNow(key);
    }

    static object openByKeyNow(string key)
    {
        if (!resourceOkToOpen(key)) return null;
        if(key.StartsWith(SdPrefix,StringComparison.Ordinal))return SdOpen(key);
        if (key.StartsWith("chrome:", StringComparison.Ordinal)) { var n = listProfiles().FirstOrDefault(x => "chrome:" + x.ToLowerInvariant() == key); if (n != null) return openChrome(n); toast("找不到这个分身。", "warn"); return null; }
        if (key.StartsWith("ads:", StringComparison.Ordinal)) { var ad = config.adsWorkspaces.FirstOrDefault(x => "ads:" + x.userId == key); return ad != null ? openAds(ad.userId, ad.name != "" ? ad.name : ("环境 " + ad.serial)) : null; }
        if (key.StartsWith("bit:", StringComparison.Ordinal)) { var b = config.bitWorkspaces.FirstOrDefault(x => "bit:" + x.id == key); return b != null ? openBit(b.id, b.name != "" ? b.name : ("比特环境 " + b.seq)) : null; }
        return null;
    }

    static async Task<bool> waitProcessExit(uint pid, int ms)
    {
        if (pid == 0) return true;
        try { using var p = Process.GetProcessById((int)pid); return await Task.Run(() => p.WaitForExit(ms)); }
        catch (ArgumentException) { return true; }   // 已经退出
        catch (Exception e) { log("release wait", e.Message); return false; }
    }

    // 释放或收回 ADS 环境时给客户端留出关闭时间。轮询次数有限，接口异常时提前结束等待。
    static async Task adsWaitClosed(string userId)
    {
        for (int i = 0; i < 30; i++)
        {
            try { var d = await ads("/api/v1/browser/active", Q(("user_id", userId))); if (J.S(d, "status").ToLowerInvariant() is "inactive" or "closed" or "") return; }
            catch { return; }
            await sleep(500);
        }
    }

    // ---- 释放 / 收回时恢复开着的网页（ADS、比特：重新打开后开什么，原本看它们自己环境的设置）
    // 关之前记下开着的网页，重新打开后缺哪个补开哪个（已经开着的不重复开）。谷歌分身用 Chrome 自己的「恢复上次的标签页」。
    static readonly Dictionary<string, List<string>> releasedUrls = new();
    static readonly Dictionary<string, int> releasedPorts = new();
    static bool keepUrl(string u) =>
        Regex.IsMatch(u ?? "", "^https?://", RegexOptions.IgnoreCase) && !u.StartsWith(PAGE_HOST, StringComparison.OrdinalIgnoreCase) && !isAdsStartUrl(u);
    // 不同会话可能只差片段、路径大小写或查询参数。只规范化浏览器地址，完整比较各部分。
    static IEnumerable<string> MissingTabs(IEnumerable<string> wanted, IEnumerable<string> open)
    {
        static string Address(string url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.AbsoluteUri : url;
        var seen = new HashSet<string>(open.Select(Address), StringComparer.Ordinal);
        foreach (var url in wanted)
            if (seen.Add(Address(url))) yield return url;
    }
    static async Task<List<string>> openUrls(Cdp c)
    {
        var list = new List<string>();
        if (c == null) return list;
        try
        {
            foreach (var x in J.Items(J.Get(await c.Send("Target.getTargets", new { }, 3000), "targetInfos")))
                if (J.Str(J.Get(x, "type")) == "page" && keepUrl(J.S(x, "url"))) list.Add(J.S(x, "url"));
        }
        catch (Exception e) { log("release tabs read", e.Message); }
        return list.Distinct().Take(20).ToList();
    }
    static async Task<List<string>> openUrls(int port)
    {
        var list = new List<string>();
        if (port == 0) return list;
        try
        {
            var res = await fetch($"http://127.0.0.1:{port}/json/list", "GET", 2500);
            if (res.ok) foreach (var x in J.Items(res.Json())) if (J.Str(J.Get(x, "type")) == "page" && keepUrl(J.S(x, "url"))) list.Add(J.S(x, "url"));
        }
        catch { }
        return list.Distinct().Take(20).ToList();
    }
    // 收回后同一端口可能再次分给相同账号，每次释放独有的标签快照也必须匹配。
    static bool OwnsReleasedTabs(string key, int port, List<string> urls) =>
        releasedKeys.Contains(key) && releasedPorts.GetValueOrDefault(key) == port &&
        ReferenceEquals(releasedUrls.GetValueOrDefault(key), urls);

    static async Task<int> RestoreCurrentTabs(List<string> want, Func<bool> current,
        Func<Task<List<string>>> read, Func<string, Task<bool>> open)
    {
        if (!current()) return 0;
        var have = await read();
        int opened = 0;
        foreach (var url in MissingTabs(want, have))
        {
            if (!current()) break;
            try { if (await open(url)) opened++; } catch { }
        }
        return opened;
    }

    // 等待浏览器恢复标签页后再补开缺项，避免重复打开。轮询间隔不包含接口请求耗时。
    static async Task reopenMissing(int port, List<string> want, string label, Func<bool> owns)
    {
        if (port == 0 || want == null || want.Count == 0) return;
        bool Current() => !quitting && owns();
        for (int i = 0; i < 60 && Current(); i++)
        {
            HttpRes res = null;
            try { res = await fetch($"http://127.0.0.1:{port}/json/list", "GET", 2000); } catch { }
            if (!Current()) return;
            if (res?.ok == true)
            {
                await sleep(2500);   // 浏览器自己恢复的标签页先出来，免得重复开
                int opened = await RestoreCurrentTabs(want, Current, () => openUrls(port),
                    async u => (await fetch($"http://127.0.0.1:{port}/json/new?{Uri.EscapeDataString(u)}", "PUT", 3000)).ok);
                log("reopen tabs", label, opened, "of", want.Count);
                return;
            }
            await sleep(500);
        }
        if (Current()) log("reopen tabs: browser did not come up", label);
    }

    static async Task<object> releaseWs(string key)
    {
        if (!transferring.TryAdd(key, 0)) return null;
        try { return await releaseWindowNow(key); }
        finally { transferring.TryRemove(key, out _); }
    }

    static async Task<object> releaseWindowNow(string key)
    {
        var t = tabs.FirstOrDefault(x => x.key == key);
        if (t == null || !(t.type is "chrome" or "ads" or "bit") || t.ordinary) throw new Exception("只有在指挥舱里打开着的谷歌分身、ADS、比特浏览器可以释放。");
        if (t.type == "chrome" && engines.chrome == "" && string.IsNullOrEmpty(t.executable)) throw new Exception("这台电脑没有检测到谷歌 Chrome。");
        string type = t.type, name = dispName(key, t.name), dir = t.dir, userId = t.userId, bitId = t.bitId, exe = !string.IsNullOrEmpty(t.executable) ? t.executable : engines.chrome;
        uint pid = t.pid != 0 ? t.pid : t.windowPid;
        // 谷歌分身的文件夹：和打开、收回时一样按名字算（以前用的 t.dir 是空的，Chrome 不带分身文件夹启动，
        // 打开的是电脑上平时用的那个 Chrome，不是这个分身。日志：chrome last profile Value cannot be null）
        if (type == "chrome")
        {
            var n = listProfiles().FirstOrDefault(x => "chrome:" + x.ToLowerInvariant() == key);
            if (n != null) dir = Path.Combine(profilesRoot(), n);
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) throw new Exception("找不到这个分身的文件夹，没有释放。");
        }
        var urls = type == "chrome" ? new List<string>() : await openUrls(navConn(t));
        if (!tabs.Contains(t)) return null;
        releasedKeys.Add(key);
        try
        {
            log("release window", type, name);
            await closeTab(t, true);
            if (type == "chrome")
            {
                if (!await waitProcessExit(pid, 12000) && await chromePidForProfile(dir) != 0) throw new Exception("指挥舱里的这个分身还没关干净，请稍等几秒再试。");
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = false, ArgumentList = { "--user-data-dir=" + dir, "--profile-directory=" + lastProfileDir(dir), "--restore-last-session", "--no-first-run", "--no-default-browser-check" } })?.Dispose();
            }
            else
            {
                int port;
                if (type == "ads")
                {
                    await adsWaitClosed(userId);
                    var started = await ads("/api/v1/browser/start", Q(("user_id", userId)));
                    port = (int)J.N0(started, "debug_port");
                }
                else
                {
                    await sleep(2000);
                    var opened = await bit.open(bitId, null);
                    var pm = Regex.Match(J.S(opened, "http"), @":(\d{2,5})(?:/|$)");
                    port = pm.Success ? int.Parse(pm.Groups[1].Value) : 0;
                }
                releasedUrls[key] = urls; releasedPorts[key] = port;
                Js.Fire(Js.Catch(reopenMissing(port, urls, name, () => OwnsReleasedTabs(key, port, urls)), e => log("reopen tabs", e.Message)));
            }
        }
        catch (Exception e)
        {
            releasedKeys.Remove(key); push();
            log("release failed", type, e.Message);
            throw new Exception("没能在外面重新打开「" + name + "」：" + Friendly.Why(e) + "。可以在左侧点它重新打开。");
        }
        push();
        toast("「" + name + "」已释放成独立窗口：这个窗口里没有翻译和发送保护。要用时在左侧点它就收回来，客户跟进等资料都还在。", "ok");
        return true;
    }

    static async Task<object> reclaimWs(string key)
    {
        if (!transferring.TryAdd(key, 0))
        {
            toast("这个窗口正在释放或收回，请稍后再试。");
            return null;
        }
        try
        {
            if (!releasedKeys.Contains(key)) return openByKeyNow(key);
            log("reclaim window", key);
            try
            {
                if (key.StartsWith("chrome:", StringComparison.Ordinal))
                {
                    var n = listProfiles().FirstOrDefault(x => "chrome:" + x.ToLowerInvariant() == key);
                    if (n == null) { releasedKeys.Remove(key); push(); toast("找不到这个分身。", "warn"); return null; }
                    string dir = Path.Combine(profilesRoot(), n);
                    uint pid = await chromePidForProfile(dir);
                    if (pid != 0)
                    {
                        // 外面那个 Chrome：把它的窗口都正常关掉（和点右上角 × 一样，Chrome 会保存好再退出）
                        foreach (var w in win32.topWindows().Where(w => win32.pid(w) == pid)) win32.close(w);
                        if (!await waitProcessExit(pid, 15000)) { alertAction("窗口未收回", "外面那个「" + dispName(key, n) + "」还开着（可能有没关的对话框），请先把它关掉再点。"); return null; }
                    }
                }
                else if (key.StartsWith("ads:", StringComparison.Ordinal) || key.StartsWith("bit:", StringComparison.Ordinal))
                {
                    // 外面开着时可能又开了 / 关了网页：先按现在开着的记下（问不到就用释放时记的）
                    var now = await openUrls(releasedPorts.Remove(key, out var rp) ? rp : 0);
                    if (now.Count > 0) releasedUrls[key] = now;
                }
                if (key.StartsWith("ads:", StringComparison.Ordinal))
                {
                    string id = key[4..];
                    try { await ads("/api/v1/browser/stop", Q(("user_id", id))); } catch { }
                    await adsWaitClosed(id);
                }
                else if (key.StartsWith("bit:", StringComparison.Ordinal))
                {
                    try { await bit.close(key[4..]); } catch { }
                    await sleep(2000);
                }
            }
            catch (Exception e) { log("reclaim close failed", e.Message); }
            releasedKeys.Remove(key); push();
            var result = openByKeyNow(key);
            if (releasedUrls.Remove(key, out var want) && want.Count > 0 && result != null)
                Js.Fire(Js.Catch(reopenAfterReclaim(key, want), e => log("reopen tabs", e.Message)));
            return result;
        }
        finally { transferring.TryRemove(key, out _); }
    }
    // 收回到指挥舱：等这个窗口在指挥舱里打开（拿到调试端口，最多 60 秒），再补开缺的网页
    static async Task reopenAfterReclaim(string key, List<string> want)
    {
        for (int i = 0; i < 120 && !quitting && !releasedKeys.Contains(key); i++)
        {
            var t = tabs.FirstOrDefault(x => x.key == key && x.port != 0);
            if (t != null)
            {
                int port = t.port;
                await reopenMissing(port, want, t.name, () => tabs.Contains(t) && t.port == port && !releasedKeys.Contains(key));
                return;
            }
            await sleep(500);
        }
    }
}
