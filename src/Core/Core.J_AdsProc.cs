using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 3296~3519 行：进程列表、AdsPower 随指挥舱启动 / 退出、把它的主界面压成最小化
internal static partial class Core
{
    // R66：直接在指挥舱里读进程列表（和后台省电用的同一份，1 秒内共用）；读不了才退回 tasklist
    static async Task<List<(uint pid, string name)>> processList()
    {
        try { var rows = bgSaver?.snapshot(1000); if (rows != null && rows.Count > 0) return rows.Select(r => (r.pid, (r.exe ?? "").ToLowerInvariant())).ToList(); } catch { }
        string output = await run("tasklist", new[] { "/FO", "CSV", "/NH" });
        var list = new List<(uint, string)>();
        foreach (var line in Regex.Split(output, "\r?\n")) { var m = Regex.Match(line, "^\"([^\"]+)\",\"(\\d+)\""); if (m.Success) list.Add((uint.Parse(m.Groups[2].Value), m.Groups[1].Value.ToLowerInvariant())); }
        return list;
    }

    static async Task<List<uint>> adsPids() => (await processList()).Where(r => r.name.StartsWith("adspower", StringComparison.Ordinal)).Select(r => r.pid).ToList();

    // AdsPower 装在哪：记过的路径 → 正在运行的进程 → 卸载信息 → 常见安装位置。找到就记进 config.json
    static async Task<string> findAdsExe()
    {
        if (!string.IsNullOrEmpty(config.adsExe) && exists(config.adsExe)) return config.adsExe;
        string fromProc = "";
        try
        {
            foreach (var pid in await adsPids())
            {
                string img = W.ProcessImage(pid);
                if (img != "") { fromProc = img; break; }
            }
        }
        catch { }
        string fromReg = "";
        if (fromProc == "")
        {
            foreach (var (hive, view) in new[] { (Microsoft.Win32.RegistryHive.CurrentUser, Microsoft.Win32.RegistryView.Registry64), (Microsoft.Win32.RegistryHive.LocalMachine, Microsoft.Win32.RegistryView.Registry64), (Microsoft.Win32.RegistryHive.LocalMachine, Microsoft.Win32.RegistryView.Registry32) })
            {
                if (fromReg != "") break;
                try
                {
                    using var bk = Microsoft.Win32.RegistryKey.OpenBaseKey(hive, view);
                    using var un = bk.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall");
                    if (un == null) continue;
                    foreach (var sub in un.GetSubKeyNames())
                    {
                        using var e = un.OpenSubKey(sub);
                        if (e?.GetValue("DisplayName") is not string dn || !dn.Contains("AdsPower", StringComparison.OrdinalIgnoreCase)) continue;
                        if (e.GetValue("DisplayIcon") is string icon)
                        {
                            string i = icon.Split(',')[0].Trim('"');
                            if (i.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(i)) { fromReg = i; break; }
                        }
                        if (e.GetValue("InstallLocation") is string loc && Directory.Exists(loc))
                        {
                            var f = Directory.EnumerateFiles(loc, "AdsPower*.exe").FirstOrDefault(x => !Regex.IsMatch(Path.GetFileName(x), "uninst", RegexOptions.IgnoreCase));
                            if (f != null) { fromReg = f; break; }
                        }
                    }
                }
                catch { }
            }
        }
        string outp = fromProc != "" ? fromProc : fromReg;
        var bases = new[] { Environment.GetEnvironmentVariable("PROGRAMFILES"), Environment.GetEnvironmentVariable("PROGRAMFILES(X86)"), string.IsNullOrEmpty(Environment.GetEnvironmentVariable("LOCALAPPDATA")) ? null : Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "Programs") }.Where(b => !string.IsNullOrEmpty(b));
        string exe = new[] { outp }.Concat(bases.SelectMany(b => new[] { Path.Combine(b, "AdsPower Global", "AdsPower Global.exe"), Path.Combine(b, "AdsPower", "AdsPower.exe") }))
            .FirstOrDefault(f => !string.IsNullOrEmpty(f) && f.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !Regex.IsMatch(f, "uninst", RegexOptions.IgnoreCase) && exists(f)) ?? "";
        if (exe != "" && exe != config.adsExe) { config.adsExe = exe; saveConfig(); log("ads exe", exe); }
        return exe;
    }

    // 指挥舱启动时：AdsPower 没开就替你打开；主界面一出来就最小化，不挡着指挥舱
    static Task adsBoot;
    static bool adsLaunchedByCommander, adsServiceOwned;
    static Process adsServiceChild;
    static uint adsHiddenLaunchPid;

    static async Task ensureAdsReady(bool quiet = false)
    {
        if (engines.ads) return;
        if (adsBoot == null)
        {
            adsBoot = Boot();
            async Task Boot()
            {
                // R68 C#：先让出去（照比特那边）。下面要是当场就做完 / 当场出错，finally 会在 adsBoot = Boot() 赋值之前把它清空，
                // 赋值再把这个已经结束的任务存回去：以后每次都直接拿这个旧结果（旧的错），再也不重新启动 AdsPower
                await Task.Yield();
                try
                {
                    if (quitting) return;
                    await startAdsWithCommander(quiet);
                    if (quitting) return;
                    engines.ads = await findAds();
                    if (engines.ads) await loadAdsList();
                    push();
                }
                finally { adsBoot = null; }
            }
        }
        await adsBoot;
    }

    // 把 AdsPower 主界面压成最小化，持续一段时间（它启动时、启动环境时会自己弹出来好几次）
    static long adsMinUntil, adsUserAt; static bool adsMinBusy, adsLoginWait;
    static async Task keepAdsMinimizedAsync(int ms)
    {
        if (!adsLaunchedByCommander || adsServiceChild != null) return;
        adsMinUntil = Math.Max(adsMinUntil, Now + ms);
        if (adsMinBusy) return; adsMinBusy = true;
        try
        {
            nint h = 0; uint ownerPid = 0; long nextNativeLookup = 0, nextProcessLookup = 0;
            while (Now < adsMinUntil)
            {
                if (Now - adsUserAt < 60000 || adsLoginWait) break;
                if (h != 0 && (!W.IsWindow(h) || win32.pid(h) != ownerPid)) h = 0;
                long now = Now;
                if (now >= nextNativeLookup)
                {
                    uint hint = ownerPid != 0 ? ownerPid : adsHiddenLaunchPid;
                    nint candidate = hint > 0 ? await adsClientWindow(true, new List<uint> { hint }) : 0;
                    if (candidate != 0) { h = candidate; ownerPid = win32.pid(h); }
                    if (h == 0 && now >= nextProcessLookup)
                    {
                        nextProcessLookup = now + 2500;
                        h = await adsClientWindow(true); ownerPid = h != 0 ? win32.pid(h) : 0;
                    }
                    nextNativeLookup = now + (h != 0 ? 1000 : 150);
                }
                if (Now >= adsMinUntil || Now - adsUserAt < 60000 || adsLoginWait) break;
                if (h != 0 && W.IsWindow(h) && win32.pid(h) == ownerPid)
                {
                    guardAdsActivation(h);
                    if (W.IsWindowVisible(h) && !W.IsHungAppWindow(h)) { W.ShowWindowAsync(h, 0); log("ads hidden to tray"); }
                }
                await sleep(150);
            }
        }
        finally { adsMinBusy = false; releaseAdsActivationGuards(); }
    }
    static void keepAdsMinimized(int ms) => Js.Fire(keepAdsMinimizedAsync(ms));

    // 隐藏启动 AdsPower（照 launch-hidden.ps1：CreateProcessW + SW_HIDE + CREATE_NO_WINDOW）
    static async Task<uint> launchAdsHidden(string exe)
    {
        uint pid = HiddenLaunch.Start(exe);
        if (pid == 0) throw new Exception("AdsPower 隐藏启动失败，请手动打开 AdsPower 后重试。");
        log("ads hidden launch pid", pid);
        return pid;
    }

    // 暂时不让 AdsPower 客户端自己抢到前台（不动浏览器网页）
    static readonly Dictionary<nint, (uint pid, bool noactivate)> adsActivationGuards = new();
    static void guardAdsActivation(nint hwnd)
    {
        if (!adsLaunchedByCommander || adsActivationGuards.ContainsKey(hwnd)) return;
        var saved = setNoActivate(hwnd);                 // R25：AdsPower 正忙（刚启动）时不去改，下一轮再加
        if (saved != null) adsActivationGuards[hwnd] = (saved.Value.pid, saved.Value.had);
    }
    static void releaseAdsActivationGuards()
    {
        foreach (var (hwnd, saved) in adsActivationGuards.ToList())
        {
            if (!W.IsWindow(hwnd) || win32.pid(hwnd) != saved.pid) continue;
            if (!saved.noactivate) clearNoActivate(hwnd, saved.pid);   // 正忙：稍后再放开
        }
        adsActivationGuards.Clear();
    }

    // 启动后两分钟里，前台窗口换了就记一笔（只记句柄、进程号、窗口类）
    static void traceStartupForeground()
    {
        nint previous = -1;
        long until = Now + 120000;
        JsTimer timer = null;
        timer = setInterval(() =>
        {
            if (Now >= until || quitting) { timer.Clear(); return; }
            nint hwnd = W.GetForegroundWindow();
            if (hwnd == previous) return;
            previous = hwnd;
            log("startup foreground", hwnd, "pid", hwnd != 0 ? win32.pid(hwnd) : 0, "class", hwnd != 0 ? win32.cls(hwnd) : "none");
        }, 100);
    }

    static List<string> adsServiceLaunchArgs(string key, string endpoint)
    {
        string credential = (key ?? "").Trim();
        if (credential == "") throw new Exception("无界面服务需要 API Key，请先在指挥舱设置里填写，不要把 Key 发到聊天中。");
        int port = 50325;
        if (!string.IsNullOrEmpty(endpoint))
        {
            Uri u; try { u = new Uri(endpoint); } catch { throw new Exception("AdsPower API 地址格式无效。"); }
            if (!new[] { "127.0.0.1", "localhost", "local.adspower.net", "[::1]", "::1" }.Contains(u.Host) || u.Scheme != "http") throw new Exception("无界面服务启动需要本机 HTTP API 地址。");
            port = u.Port;
        }
        return new List<string> { "--headless=true", "--api-key=" + credential, "--api-port=" + port };
    }

    static async Task launchAdsService(string exe)
    {
        var args = adsServiceLaunchArgs(config.adsKey, config.adsUrl);
        Process child;
        try
        {
            var psi = new ProcessStartInfo { FileName = exe, WorkingDirectory = Path.GetDirectoryName(exe), UseShellExecute = false, CreateNoWindow = true };
            foreach (var a in args) psi.ArgumentList.Add(a);
            child = Process.Start(psi) ?? throw new Exception();
        }
        catch { throw new Exception("AdsPower 无界面服务进程启动失败。"); }
        adsServiceChild = child; adsServiceOwned = true;
        child.Exited += (_, _) => Js.Post(() =>
        {
            using var exited = child;
            int code = 0; try { code = child.ExitCode; } catch { }
            log("ads service exit", child.Id, "code", code, "signal", null);
            if (adsServiceChild == child) { adsServiceChild = null; engines.ads = false; push(); }
        });
        log("ads service launch pid", child.Id); // 不记命令行：里面有 API Key
        child.EnableRaisingEvents = true;
    }

    static async Task startAdsWithCommander(bool quiet = false)
    {
        if ((await adsPids()).Count > 0) { Js.Fire(Js.Catch(findAdsExe(), "")); return; }   // 已经开着：记下路径
        string exe = await findAdsExe();
        if (quitting) return;
        if (exe == "") { log("ads exe not found"); if (!quiet) toast("没找到 AdsPower 程序，没法自动启动。手动打开一次 AdsPower，下次就能自动启动了。", "warn"); return; }
        bool service = config.adsServiceMode == true;
        try { if (service) await launchAdsService(exe); else adsHiddenLaunchPid = await launchAdsHidden(exe); }
        catch (Exception e) { log("ads hidden launch failed", e.Message); toast(e.Message, "warn"); return; }
        adsLaunchedByCommander = true;
        log("ads launch mode", service ? "service" : "gui-hidden"); toast(service ? "正在启动 AdsPower 无界面服务…" : "正在启动 AdsPower…");
        if (!service) keepAdsMinimized(90000);                 // 一出来就最小化，启动期间它再弹出来也压回去
        bool askedLogin = false;
        for (int i = 0; i < 90; i++)
        {
            await sleep(1000);
            if (quitting) return;
            if (service && adsServiceChild == null) { toast("ADS 无界面服务已退出，请检查 API Key、服务权限及 ADS 版本；不会自动切回图形客户端。", "warn"); return; }
            if (await findAds())
            {
                engines.ads = true; await loadAdsList(); push(); log("ads ready after", i + 1, "s");
                if (!service && askedLogin) { adsLoginWait = false; keepAdsMinimized(15000); }   // 登录完了：再压回去
                else if (!service) adsMinUntil = Now + 15000;                                    // 就绪后再守 15 秒
                toast("AdsPower 已就绪。", "ok"); return;
            }
            if (i == 20 && !askedLogin && !quiet && !service)
            {
                askedLogin = true; adsLoginWait = true; releaseAdsActivationGuards();
                nint h = await adsClientWindow(true);
                if (h != 0) { W.ShowWindowAsync(h, W.SW.RESTORE); W.SetForegroundWindow(h); }
                toast("AdsPower 还没就绪，可能需要登录：请在 AdsPower 窗口里登录。", "warn");
            }
        }
        toast("AdsPower 90 秒内没有就绪，ADS 环境暂时打不开。登录 AdsPower 后在设置里点“重新检测”。", "warn");
    }

    // 指挥舱退出时：先确认刚关掉的环境都存好、关上了，再结束 AdsPower 自己的进程
    static int adsLocalActiveFails;
    static async Task<HashSet<string>> adsOpenIds()
    {
        if (adsLocalActiveFails >= 2) return null;               // 连着两次问不了：当作这个版本不支持
        try
        {
            var d = await ads("/api/v1/browser/local-active");
            if (J.Get(d, "list") is not JsonArray list) throw new Exception("unexpected local-active reply");
            adsLocalActiveFails = 0;
            return new HashSet<string>(list.Select(x => J.Get(x, "user_id") == null ? "" : J.Str(J.Get(x, "user_id"))).Where(s => s != ""));
        }
        catch (Exception e) { if (++adsLocalActiveFails >= 2) log("ads local-active unavailable", e.Message); return null; }
    }

    static async Task<bool> waitAdsEnvsClosed(List<string> userIds, int limitMs = 15000)
    {
        var left = new HashSet<string>(userIds.Where(x => !string.IsNullOrEmpty(x)));
        if (left.Count == 0 || !engines.ads) return true;
        long until = Now + limitMs;
        while (left.Count > 0 && Now < until)
        {
            var open = await adsOpenIds();
            if (open != null) { foreach (var id in left.ToList()) if (!open.Contains(id)) left.Remove(id); if (left.Count > 0) await sleep(800); continue; }
            foreach (var id in left.ToList())
            {
                if (Now >= until) break;
                // 只有明确返回“已关闭”才算关好
                try { var d = await ads("/api/v1/browser/active", Q(("user_id", id))); if (J.S(d, "status").ToLowerInvariant() is "inactive" or "closed") left.Remove(id); }
                catch { }
            }
            if (left.Count > 0) await sleep(800);
        }
        if (left.Count > 0) log("ads envs still closing", string.Join(",", left));
        return left.Count == 0;
    }

    static async Task quitAds(List<string> stoppedIds = null)
    {
        stoppedIds ??= new List<string>();
        if (!adsLaunchedByCommander) return;
        if (stoppedIds.Count > 0)
        {
            if (!await waitAdsEnvsClosed(stoppedIds)) { log("ads quit skipped: profile close not confirmed"); return; }
            // R33：环境关上以后 AdsPower 还要在后台存一会儿：等 8 秒
            await sleep(8000);
        }
        // R26：你自己在 AdsPower 里另外开着的环境还在运行：不结束 AdsPower
        var others = engines.ads ? await adsOpenIds() : null;
        if (others == null) { log("ads quit skipped: unknown open profiles"); return; }
        if (others.Count > 0) { log("ads quit skipped: other environments still running", others.Count); return; }
        if (adsServiceOwned)
        {
            var child = adsServiceChild;
            try { if (child != null && !child.HasExited) await run("taskkill", new[] { "/PID", child.Id.ToString(), "/F" }, 8000); }
            catch (InvalidOperationException) { }
            return;
        }
        var pids = await adsPids(); if (pids.Count == 0) return;
        log("ads quit", string.Join(",", pids));
        await run("taskkill", new[] { "/F" }.Concat(pids.SelectMany(p => new[] { "/PID", p.ToString() })).ToList(), 8000);
    }
}

// 隐藏启动一个图形程序（不弹窗口）：照 launch-hidden.ps1
internal static class HiddenLaunch
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public nint lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public nint hProcess, hThread; public int dwProcessId, dwThreadId; }
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string app, StringBuilder cmd, nint pa, nint ta, bool inherit, uint flags, nint env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

    public static uint Start(string exe, params string[] args)
    {
        try
        {
            string full = Path.GetFullPath(exe);
            if (!File.Exists(full) || !full.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return 0;
            var si = new STARTUPINFO { cb = Marshal.SizeOf<STARTUPINFO>(), dwFlags = 1 /* STARTF_USESHOWWINDOW */, wShowWindow = 0 /* SW_HIDE */ };
            var cmd = new StringBuilder(ChromeProc.Quote(full));
            foreach (var a in args) cmd.Append(' ').Append(ChromeProc.Quote(a));
            if (!CreateProcessW(full, cmd, 0, 0, false, 0x08000000 /* CREATE_NO_WINDOW */, 0, Path.GetDirectoryName(full), ref si, out var pi)) return 0;
            W.CloseHandle(pi.hThread); W.CloseHandle(pi.hProcess);
            return (uint)pi.dwProcessId;
        }
        catch { return 0; }
    }
}
