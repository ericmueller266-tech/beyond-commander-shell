using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 5406~5638 行：比特浏览器（BitBrowser）
// 和 AdsPower 同一套：环境固定在左侧；打开时在屏幕外启动、收进指挥舱，不弹窗、不抢焦点；未读、主题、翻译补丁；
// 随指挥舱启动客户端（藏到托盘），退出时先确认环境已经关好、数据存好，才结束客户端。接口细节在 Modules/BitBrowser.cs。
internal static partial class Core
{
    static readonly BitBrowser bit = new(() => config, a => log(a), () => processList());
    static string normalizeBitUrl(string u) => BitBrowser.normalizeUrl(u);

    static List<BitProfile> bitList = new();
    static Task bitBoot;
    static bool bitLaunchedByCommander, bitLoginWait, bitHideBusy;
    static uint bitHiddenLaunchPid;
    static long bitUserAt, bitHideUntil;
    sealed class BitTask { public Task task; public LaunchIntent launchIntent; }
    static readonly Dictionary<string, BitTask> bitOpening = new();

    static string bitListError = "";   // R67 C#：读环境列表失败的原因
    static async Task loadBitList()
    {
        bitList = new List<BitProfile>();
        bitListError = "";
        if (!engines.bit) return;
        try
        {
            var raw = await bit.listAll();
            bitList = raw.Select(BitBrowser.profileOf).Where(b => b.id != "").ToList();
            log("bit list", raw.Count, "environments", bitList.Count, "with id");
        }
        catch (Exception e) { bitListError = e.Message; log("bit list", e.Message); }
        syncBitWorkspaces();
    }

    static void syncBitWorkspaces()
    {
        if (bitList.Count == 0) return;
        bool changed = false;
        var ids = new HashSet<string>(bitList.Select(b => b.id));
        var keep = config.bitWorkspaces.Where(b => ids.Contains(b.id) || tabs.Any(t => t.key == "bit:" + b.id)).ToList();   // 比特浏览器里删掉的环境，这里也去掉（开着的除外）
        if (keep.Count != config.bitWorkspaces.Count) { config.bitWorkspaces = keep; changed = true; }
        foreach (var w in config.bitWorkspaces)
        {
            var r = bitList.FirstOrDefault(x => x.id == w.id);
            if (r != null && (r.name != w.name || r.seq != w.seq || r.remark != w.remark)) { w.name = r.name; w.seq = r.seq; w.remark = r.remark; changed = true; }
        }
        if (changed) saveConfig();
    }

    static void addBitWorkspace(string id, string name, string seq = "", string remark = "")
    {
        id ??= "";
        if (!config.bitWorkspaces.Any(b => b.id == id)) { config.bitWorkspaces.Add(new BitWs { id = id, name = name ?? "", seq = seq ?? "", remark = remark ?? "" }); saveConfig(); }
    }

    static Task openBit(string id, string name, bool quiet = false, bool workbench = false)
    {
        string key = id ?? "";
        long epoch = quiet ? selectionEpoch : ++selectionEpoch;
        if (bitOpening.TryGetValue(key, out var running))
        {
            if (!quiet) { running.launchIntent.quiet = false; running.launchIntent.epoch = epoch; }
            return running.task;
        }
        var launchIntent = new LaunchIntent { quiet = quiet, epoch = epoch };
        var entry = new BitTask { launchIntent = launchIntent };
        bitOpening[key] = entry;
        entry.task = Run();
        return entry.task;
        async Task Run()
        {
            await Task.Yield();
            try { await openBitImpl(key, name, quiet, workbench, launchIntent); }
            finally { bitOpening.Remove(key); }
        }
    }

    static async Task openBitImpl(string id, string name, bool quiet, bool workbench, LaunchIntent intent)
    {
        if (!engines.bit) await ensureBitReady(quiet);
        if (!engines.bit) { toast("比特浏览器本地接口不可用：请确认客户端已打开并登录、“本地 API”已开启（接口地址和 API Key 可在设置里改）。", "warn"); return; }
        string key = "bit:" + id;
        var open = tabs.FirstOrDefault(t => t.key == key);
        if (open != null) { if (!(intent.quiet || intent.epoch != selectionEpoch)) select(open.id, true); return; }
        var starting = pending.FirstOrDefault(p => p.key == key);
        if (starting != null) { if (!intent.quiet) { starting.quiet = false; starting.selectionEpoch = intent.epoch; starting.launchIntent = intent; } return; }
        var r = bitList.FirstOrDefault(x => x.id == id);
        addBitWorkspace(id, name, r?.seq ?? "", r?.remark ?? "");
        if (!quiet) toast($"正在启动比特浏览器环境「{name}」…");
        Js.Fire(keepBitHidden(20000));   // 比特浏览器启动环境时可能把自己的主界面弹出来：这段时间里替你藏回托盘
        try
        {
            // 有的比特浏览器版本会拒绝附加的启动参数（整个环境就打不开）：被明确拒绝时依次少带一些再试 ——
            // 逐步去掉可选参数，最后只请求完整补丁。窗口停放仍由已有连接处理。
            var quietArgs = quiet ? new[] { "--start-minimized" } : Array.Empty<string>();
            // R80：补丁由指挥舱直接注入网页。只有旧扩展里的数据还没搬过来的环境，这一次还带上扩展（搬完就不再带）
            // 绿色模式（只多开）的环境一律不带扩展（同 ADS）
            var ext = patchMigrated(key) || greenFor(key) ? Array.Empty<string>() : new[] { $"--load-extension={Path.Combine(Paths.APP_DIR, "send-guard")},{PATCH_DIR}" };
            var silent = ext.Length > 0 ? new[] { "--silent-debugger-extension-api" } : Array.Empty<string>();
            var tries = new List<string[]>
            {
                quietArgs.Concat(ext).Concat(silent).Concat(QuietBrowserOptions(key)).Concat(new[] { "--proxy-bypass-list=<-loopback>", "--window-position=-32000,-32000" }).ToArray(),
                quietArgs.Concat(ext).Concat(QuietBrowserOptions(key)).Concat(new[] { "--proxy-bypass-list=<-loopback>", "--window-position=-32000,-32000" }).ToArray(),
                ext,
            };
            JsonNode data = null; int level = 0;
            for (; level < tries.Count; level++)
            {
                try { data = await bit.open(id, tries[level]); break; }
                catch (BitError e)
                {   // 只有比特浏览器明确拒绝才降级；连不上之类的直接报错
                    log("bit open rejected", level);
                    if (level == tries.Count - 1) throw new Exception("比特浏览器没能打开这个环境：" + Friendly.Why(e) + "。请在比特浏览器里把这个环境的内核更新到最新版后再试。");
                }
            }
            if (data == null) throw new Exception("比特浏览器没有接受启动请求。请在比特浏览器里把这个环境的内核更新到最新版后再试。");
            if (level > 0) log("bit open fell back", level);
            var portMatch = Regex.Match(J.S(data, "http"), @":(\d{2,5})(?:/|$)");   // “127.0.0.1:端口” 或 “http://127.0.0.1:端口/”
            int port = portMatch.Success ? int.Parse(portMatch.Groups[1].Value) : 0;
            // 进程号先从调试连接问浏览器要（最准）；3 秒内没拿到，再用比特浏览器返回的进程号
            double pidHint = J.N0(data, "pid");
            var pend = new Tab { type = "bit", name = name, key = key, bitId = id, pid = 0, pidHint = pidHint > 0 && pidHint < uint.MaxValue ? (uint)pidHint : 0, started = Now, port = port, deadline = Now + 60000, nextScan = 0, quiet = quiet, selectionEpoch = intent.epoch, launchIntent = intent };
            pend.freshWorkbench = workbench;
            pending.Add(pend); push();
            string wsUrl = J.IsStr(J.Get(data, "ws")) ? J.Str(J.Get(data, "ws")) : "";
            if (wsUrl != "") Js.Fire(ConnectWs());
            async Task ConnectWs()
            {
                try
                {
                    var c = await wsCdp(wsUrl);
                    var owned = tabs.FirstOrDefault(t => t.launchRecord == pend);
                    if (quitting || (!pending.Contains(pend) && owned == null)) { c.Close(); return; }
                    pend.navRetryUrl = wsUrl; pend.cdp = c; Js.Fire(stowAdsWindow(c, pend, name)); Js.Fire(Js.Catch(followTheme(c, name, false)));
                    var t2 = tabs.FirstOrDefault(x => x.launchRecord == pend); if (t2 != null) t2.cdp = c;
                    foreach (var ms in ADS_TIDY_AT) setTimeout(() => Js.Fire(tidyAdsTabs(c, name)), ms);
                }
                catch (Exception e) { pend.navRetryUrl = wsUrl; log("bit cdp", e.Message); }
            }
            if (workbench) Js.Fire(Js.Catch(openWorkbenchTab(port, name), e => log("workbench tab", e.Message)));   // 新建的环境：进去就是工作台
        }
        catch (Exception e) { toast("比特浏览器环境没能打开：" + Friendly.Why(e), "warn"); push(); }
    }

    static async Task removeBit(string id)
    {
        id ??= "";
        string key = "bit:" + id;
        if (pending.Any(p => p.key == key)) throw new Exception("这个环境正在启动，等它打开后再移除。");
        var t = tabs.FirstOrDefault(x => x.key == key);
        config.bitWorkspaces = config.bitWorkspaces.Where(b => b.id != id).ToList();   // 只是不在左侧显示，比特浏览器里的环境和数据不动
        config.notes.Remove(key); config.groupOf.Remove(key); config.pinnedTabs.Remove(key); config.mutedBrowsers = config.mutedBrowsers.Where(k => k != key).ToList(); config.bgModes?.Remove(key); config.autoLaunch.Remove(key); forgetOpen(key); saveConfig(); push();
        if (t != null) await closeTab(t, true);
    }

    // 新建环境：直接用比特浏览器的接口建（不用去它的界面里点），建好后加进左侧并打开，进去就是工作台
    static async Task<object> createBitProfile(JsonObject opts)
    {
        await ensureBitReady();
        if (!engines.bit) throw new Exception("比特浏览器本地接口不可用，没法新建环境。");
        var proxy = J.Get(opts, "proxy");
        var created = await bit.create(J.Str(J.Get(opts, "name")), J.Str(J.Get(opts, "remark")), J.Truthy(proxy) ? proxy : null);
        addBitWorkspace(created.id, created.name, created.seq, created.remark);
        log("bit profile created", created.id);
        toast($"已在比特浏览器里新建环境「{created.name}」，正在打开…", "ok");
        push();
        Js.Fire(Js.Catch(ReloadList()));
        async Task ReloadList() { await loadBitList(); push(); }
        Js.Fire(openBit(created.id, created.name, workbench: true));
        return new { id = created.id };
    }

    // 客户端主界面（只认标题带“比特浏览器 / BitBrowser”的窗口，绝不碰正在收进指挥舱的环境窗口）
    static List<nint> bitClientWindows(List<uint> pids)
    {
        var output = new List<nint>();
        if (pids == null || pids.Count == 0) return output;
        var set = new HashSet<uint>(pids);
        var ours = new HashSet<uint>(tabs.Concat(pending).Select(x => x.windowPid != 0 ? x.windowPid : x.pid != 0 ? x.pid : x.pidHint));
        W.EnumWindows((h, _) =>
        {
            uint pid = win32.pid(h);
            if (set.Contains(pid) && !ours.Contains(pid) && Regex.IsMatch(win32.title(h), "比特浏览器|BitBrowser", RegexOptions.IgnoreCase) && (win32.exstyle(h) & WS_EX_TOOLWINDOW) == 0) output.Add(h);
            return true;
        }, 0);
        return output;
    }

    static async Task keepBitHidden(long ms)
    {
        if (!bitLaunchedByCommander) return;   // 你自己打开的比特浏览器：不去动它
        bitHideUntil = Math.Max(bitHideUntil, Now + ms);
        if (bitHideBusy) return; bitHideBusy = true;
        try
        {
            var pids = new List<uint>(); long next = 0;
            while (Now < bitHideUntil && !quitting)
            {
                if (Now - bitUserAt < 60000 || bitLoginWait) break;   // 你刚主动打开过 / 正在等你登录：不藏
                if (Now >= next) { next = Now + 2500; pids = await Js.Catch(bit.clientPids(), new List<uint>()); }
                if (Now >= bitHideUntil || Now - bitUserAt < 60000 || bitLoginWait) break;
                foreach (var h in bitClientWindows(pids)) if (W.IsWindowVisible(h) && !W.IsHungAppWindow(h)) { W.ShowWindowAsync(h, W.SW.HIDE); log("bit client hidden to tray"); }
                await sleep(150);
            }
        }
        finally { bitHideBusy = false; }
    }

    // 不弹窗口地启动一个程序（照 launch-hidden.ps1）：返回进程号
    static uint launchHiddenExe(string exe, string label)
    {
        uint pid = HiddenLaunch.Start(exe);
        if (pid == 0) throw new Exception($"{label}隐藏启动失败，请手动打开{label}后重试。");
        return pid;
    }

    static async Task startBitWithCommander(bool quiet = false)
    {
        if ((await bit.clientPids()).Count > 0) return;   // 已经开着（你自己打开的）：不动它，退出时也不结束它
        string exe = await bit.findExe();
        if (exe == "") { log("bit exe not found"); if (!quiet) toast("没找到比特浏览器程序，没法自动启动。手动打开一次比特浏览器，下次就能自动启动了。", "warn"); return; }
        if (exe != config.bitExe) { config.bitExe = exe; saveConfig(); log("bit exe", exe); }
        try { bitHiddenLaunchPid = launchHiddenExe(exe, "比特浏览器"); } catch (Exception e) { log("bit hidden launch failed", e.Message); toast(e.Message, "warn"); return; }
        bitLaunchedByCommander = true; log("bit hidden launch pid", bitHiddenLaunchPid);
        if (!quiet) toast("正在启动比特浏览器…");
        Js.Fire(keepBitHidden(90000));
        bool askedLogin = false;
        for (int i = 0; i < 90 && !quitting; i++)
        {
            await sleep(1000);
            if (await bit.find())
            {
                engines.bit = true; await loadBitList(); push(); log("bit ready after", i + 1, "s");
                bitLoginWait = false; Js.Fire(keepBitHidden(15000));
                if (!quiet) toast("比特浏览器已就绪。", "ok");
                return;
            }
            if (i == 20 && !askedLogin)
            {
                askedLogin = true; bitLoginWait = true;
                nint h = bitClientWindows(await Js.Catch(bit.clientPids(), new List<uint>())).FirstOrDefault();
                if (h != 0) { W.ShowWindowAsync(h, W.SW.RESTORE); W.SetForegroundWindow(h); }
                toast("比特浏览器还没就绪，可能需要登录：请在比特浏览器窗口里登录，并确认“本地 API”已开启。", "warn");
            }
        }
        if (!quitting) toast("比特浏览器 90 秒内没有就绪，比特环境暂时打不开。登录后在设置里点“重新检测”。", "warn");
    }

    static async Task ensureBitReady(bool quiet = false)
    {
        if (engines.bit) return;
        bitBoot ??= Boot();
        await bitBoot;
        async Task Boot()
        {
            await Task.Yield();
            try
            {
                engines.bit = await bit.find();
                if (!engines.bit) { await startBitWithCommander(quiet); engines.bit = await bit.find(); }
                if (engines.bit) await loadBitList();
                push();
            }
            finally { bitBoot = null; }
        }
    }

    // 退出：只结束指挥舱自己启动的比特浏览器；先确认关掉的环境都已关好、而且比特浏览器里没有任何环境还在运行
    // （包括你自己在比特浏览器里打开的），确认不了就让它继续开着 —— 宁可多开着，也不冒丢数据的风险。
    static async Task quitBit(List<string> stoppedIds = null)
    {
        if (!bitLaunchedByCommander) return;
        stoppedIds = (stoppedIds ?? new List<string>()).Where(x => !string.IsNullOrEmpty(x)).ToList();
        if (stoppedIds.Count > 0)
        {
            if (!await bit.waitClosed(stoppedIds)) { log("bit quit skipped", "environments not confirmed closed"); return; }
            await sleep(2000);
        }
        JsonNode running;
        try { running = await bit.request("/browser/pids/all", new { }, 8000); } catch (Exception e) { log("bit quit skipped", "running state unknown", e.Message); return; }
        int left = running is JsonObject ro ? ro.Count : running is JsonArray ra ? ra.Count : 0;
        if (left > 0) { log("bit quit skipped", "other environments still running", left); return; }
        var pids = await bit.clientPids(); if (pids.Count == 0) return;
        log("bit quit", string.Join(",", pids));
        await run("taskkill", new[] { "/F" }.Concat(pids.SelectMany(p => new[] { "/PID", p.ToString() })), 8000);
    }

    // 打开比特浏览器客户端（改代理、指纹）：没开就正常启动，开着就把主界面拿到前面
    static async Task openBitClient()
    {
        bitUserAt = Now; bitHideUntil = 0;
        var pids = await Js.Catch(bit.clientPids(), new List<uint>());
        if (pids.Count > 0)
        {
            nint h = bitClientWindows(pids).FirstOrDefault();
            if (h != 0) { W.ShowWindowAsync(h, W.SW.RESTORE); W.SetForegroundWindow(h); return; }
            toast("比特浏览器已经在运行：请从右下角托盘打开它的窗口。"); return;
        }
        string exe = await bit.findExe();
        if (exe == "") { toast("没找到比特浏览器程序：请手动打开比特浏览器。", "warn"); return; }
        try { Process.Start(new ProcessStartInfo(exe) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) ?? "" })?.Dispose(); }
        catch (Exception e) { log("bit client start", e.Message); }
        toast("正在打开比特浏览器…");
    }

    // 有比特环境时：指挥舱启动后在后台把客户端准备好（点开时不用等）
    static void scheduleBitStartup(Task restoring)
    {
        if (config.bitWorkspaces.Count == 0) return;
        bool started = false;
        void wake() { if (started) return; started = true; if (quitting || engines.bit) return; Js.Fire(Js.Catch(ensureBitReady(true), e => log("bit startup", e.Message))); }
        setTimeout(wake, 8000);
        Js.Fire(After());
        async Task After() { try { await restoring; } catch { } setTimeout(wake, 1500); }
    }

    // 这台电脑装了哪些指纹浏览器（找程序路径；找到会记进设置，下次更快）。
    // 用户群体里有的只用谷歌、有的用 ADS、有的用比特：界面只显示和这个用户相关的（连上了 / 装了 / 列表里有它的环境）。
    static async Task detectInstalled()
    {
        string adsExe = engines.ads ? "running" : (!string.IsNullOrEmpty(config.adsExe) && exists(config.adsExe) ? config.adsExe : await Js.Catch(findAdsExe(), ""));
        string bitExe = engines.bit ? "running" : (!string.IsNullOrEmpty(config.bitExe) && exists(config.bitExe) ? config.bitExe : await Js.Catch(bit.findExe(), ""));
        adsExe ??= ""; bitExe ??= "";
        if (bitExe != "" && bitExe != "running" && bitExe != config.bitExe) { config.bitExe = bitExe; saveConfig(); }
        bool changed = engines.adsInstalled != (adsExe != "") || engines.bitInstalled != (bitExe != "");
        engines.adsInstalled = adsExe != ""; engines.bitInstalled = bitExe != "";
        if (changed) { log("installed", "ads", engines.adsInstalled, "bit", engines.bitInstalled); push(); }
    }

    static void scheduleAdsStartup(Task restoring)
    {
        // 只给列表里有 ADS 环境的用户在后台准备 AdsPower：只用谷歌 / 只用比特的用户不去启动它，也不会弹“没找到 AdsPower”
        if (config.adsWorkspaces.Count == 0 && !(config.lastOpen ?? new List<string>()).Any(k => (k ?? "").StartsWith("ads:", StringComparison.Ordinal))) return;
        bool started = false; var timers = new List<JsTimer>();
        void wake()
        {
            if (started) return; started = true; foreach (var timer in timers) clearTimeout(timer);
            if (quitting || engines.ads) return;
            Js.Fire(Js.Catch(ensureAdsReady(true), e => log("ads startup", e.Message)));
        }
        void later(int ms) => timers.Add(setTimeout(wake, ms));
        later(8000);
        Js.Fire(After());
        async Task After() { try { await restoring; } catch { } if (!started) later(1500); }
    }
}
