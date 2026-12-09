using System.Diagnostics;

namespace BeyondShell;

// 右键「释放窗口」：把这个浏览器从指挥舱里拿出来，变成桌面上一个普通的独立窗口（翻译、发送保护、客户跟进这些补丁都不在上面跑）。
// 做法：先照常在指挥舱里关掉它，再不经过指挥舱重新打开（谷歌分身用电脑上的 Chrome 直接打开这个分身文件夹；ADS / 比特用它们自己的接口打开，指挥舱不接管）。
// 「收回指挥舱」（或在左侧直接点它）：先把外面那个关掉，再照常在指挥舱里打开，补丁全部回来。客户跟进、翻译设置这些资料一直存在指挥舱里，不会丢。
internal static partial class Core
{
    static readonly HashSet<string> releasedKeys = new(StringComparer.Ordinal);

    static void registerIpcRelease()
    {
        h("releaseWs", a => releaseWs(a.Str(0)));
        h("reclaimWs", a => reclaimWs(a.Str(0)));
    }

    static object openByKey(string key)
    {
        if (releasedKeys.Contains(key)) return reclaimWs(key);   // 释放到外面的：收回来（先关外面那个，再照常打开）
        return openByKeyNow(key);
    }

    static object openByKeyNow(string key)
    {
        if (!resourceOkToOpen(key)) return null;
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

    // ADS / 比特：等它自己说这个环境已经关了（最多 15 秒）
    static async Task adsWaitClosed(string userId)
    {
        for (int i = 0; i < 30; i++)
        {
            try { var d = await ads("/api/v1/browser/active", Q(("user_id", userId))); if (J.S(d, "status").ToLowerInvariant() is "inactive" or "closed" or "") return; }
            catch { return; }
            await sleep(500);
        }
    }

    static async Task<object> releaseWs(string key)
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
        releasedKeys.Add(key);   // 先记上：关掉的这一下不当成“浏览器自己退出了”去自动重开
        log("release window", type, name);
        await closeTab(t, true);
        try
        {
            if (type == "chrome")
            {
                if (!await waitProcessExit(pid, 12000) && await chromePidForProfile(dir) != 0) throw new Exception("指挥舱里的这个分身还没关干净，请稍等几秒再试。");
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = false, ArgumentList = { "--user-data-dir=" + dir, "--profile-directory=" + lastProfileDir(dir), "--restore-last-session", "--no-first-run", "--no-default-browser-check" } })?.Dispose();
            }
            else if (type == "ads")
            {
                await adsWaitClosed(userId);
                await ads("/api/v1/browser/start", Q(("user_id", userId)));
            }
            else
            {
                await sleep(2000);
                await bit.open(bitId, null);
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
                    if (!await waitProcessExit(pid, 15000)) { toast("外面那个「" + dispName(key, n) + "」还开着（可能有没关的对话框），请先把它关掉再点。", "warn"); return null; }
                }
            }
            else if (key.StartsWith("ads:", StringComparison.Ordinal))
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
        return openByKeyNow(key);
    }
}
