using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 受保护的 Chrome 分身必须沿用本次启动建立的私有管道，普通模式和绿色模式不依赖发送保护。
internal static partial class Core
{
    sealed class OpenOpts { public bool quiet, restoring, fresh, automatic; public string firstUrl; }   // firstUrl 只来自注册网站或已核对的本机网页桥

    // 只允许恢复仍停留在原地址的本地加载错误页。
    static async Task reloadTarget(Cdp pipe, string targetId, string expected)
    {
        string sessionId = J.Str(J.Get(await pipe.Send("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
        try {
            if(!isLocalUrl(expected))return;
            var info=await pipe.Send("Target.getTargetInfo",new {targetId},3000);
            if(J.Str(J.At(info,"targetInfo","url"))!=expected)return;
            var state=await pipe.Send("Runtime.evaluate",new {expression="location.protocol === 'chrome-error:'",returnByValue=true},2500,sessionId);
            if(J.IsTrue(J.At(state,"result","value")))await pipe.Send("Page.reload", new { }, 5000, sessionId);
        }
        finally { await Js.Catch(pipe.Send("Target.detachFromTarget", new { sessionId }, 3000)); }
    }

    static string[] QuietBrowserOptions(string key)
    {
        var flags=new List<string>{"--disable-features=Translate,TranslateBubbleUI","--disable-translate","--no-default-browser-check"};
        // Preserve browser-managed session state for pinned workspaces. Never copy credentials across profiles.
        if(config.pinnedTabs.TryGetValue(key,out var pins)&&pins.Count>0&&!key.StartsWith("chrome:"))flags.Add("--restore-last-session");
        // Scope suppression to this launch. Never rewrite the user’s site permissions.
        if(config.mutedBrowsers.Contains(key)||(!greenFor(key)&&!config.ordinaryChrome.Contains(key)))
            flags.Add("--disable-notifications");
        return flags.ToArray();
    }

    static bool isBlankUrl(string u) => string.IsNullOrEmpty(u) || u == "about:blank" || Regex.IsMatch(u, @"^chrome://(newtab|new-tab-page)/?$", RegexOptions.IgnoreCase) || Regex.IsMatch(u, "^chrome-search://", RegexOptions.IgnoreCase);

    // 分身里用 Chrome 自己的「添加」建过几个个人资料、又开着「启动时显示」时，单独打开 Chrome 会先弹「谁在使用 Chrome?」。
    // 释放成独立窗口、普通模式打开时直接指定上次用的那个（Local State 里的 profile.last_used，读不到就用 Default）
    static string lastProfileDir(string dir)
    {
        try
        {
            string file = Path.Combine(dir, "Local State");
            if (File.Exists(file))
            {
                string last = J.Str(J.At(System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(file)), "profile", "last_used")) ?? "";
                if (last is not ("" or "." or "..") && last.TrimEnd(' ','.')==last && last.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && Directory.Exists(Path.Combine(dir, last))) return last;
            }
        }
        catch (Exception e) { log("chrome last profile", e.Message); }
        return "Default";
    }

    // 分身名可含空格。只有主进程唯一的完整目录参数能确认归属，不能把「客户 A」认成「客户」。
    static string BrowserProfileDir(string command)
    {
        const string prefix = "--user-data-dir=";
        if (command == null || !command.Contains(prefix, StringComparison.OrdinalIgnoreCase)) return "";
        string dir = null;
        foreach (string arg in W.SplitCommandLine(command).Skip(1))
        {
            if (arg == "--") break;
            if (arg.StartsWith("--type=", StringComparison.OrdinalIgnoreCase) ||
                arg.Equals("--user-data-dir", StringComparison.OrdinalIgnoreCase)) return "";
            if (!arg.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
            if (dir != null) return "";
            dir = arg[prefix.Length..];
        }
        return !string.IsNullOrWhiteSpace(dir) && Path.IsPathFullyQualified(dir) ? dir : "";
    }

    static uint ChromePid(IEnumerable<(uint pid, string cmd)> processes, string dir)
    {
        uint match = 0;
        if (string.IsNullOrWhiteSpace(dir)) return 0;
        foreach (var (pid, cmd) in processes)
        {
            if (!string.Equals(BrowserProfileDir(cmd), dir, StringComparison.OrdinalIgnoreCase)) continue;
            if (match != 0) return 0;
            match = pid;
        }
        return match;
    }

    static Task<uint> chromePidForProfile(string dir) => Task.Run(() => ChromePid(W.CommandLines("chrome.exe"), dir));

    static async Task<bool> adoptRunningChrome(string dir, string name, string key, bool quiet, long? requestEpoch)
    {
        // 旧进程的私有管道不能按 PID 重连，只有明确关闭了发送保护的分身可以沿用该窗口。
        if (!greenFor(key)) return false;
        uint pid = await chromePidForProfile(dir);
        if (pid == 0 || !greenFor(key) || quitting || deleting.Contains(name) ||
            pending.Any(p => p.key == key) || tabs.Any(t => t.key == key)) return false;
        log("adopt running chrome", name, pid);
        pending.Add(new Tab { type = "chrome", name = name, key = key, dir = dir, pid = pid, pipe = null, child = null, deadline = Now + 15000, quiet = quiet, selectionEpoch = requestEpoch, patchError = "" }); push();
        toast($"「{name}」上次没打开完整，一直在后台运行，已经接回来。", "ok");
        return true;
    }

    // Chrome 分身意外退出：崩溃 / 刚打开 10 秒内就退出：提示并自动重开一次；用了一会儿后正常退出：只提示。2 分钟内最多自动重开 1 次
    static readonly Dictionary<string, List<long>> chromeRestarts = new();
    static void recoverChrome(string name, string key, long? code, long aliveMs, bool wasActive)
    {
        bool crashed = code != 0 && code != null;
        string hex = crashed ? " 0x" + ((uint)code.Value).ToString("X") : "";
        if (!crashed && aliveMs > 10000) { toast($"「{dispName(key, name)}」的 Chrome 已关闭。需要时在左侧再点一次。"); return; }
        var recent = (chromeRestarts.TryGetValue(key, out var l) ? l : new List<long>()).Where(at => Now - at < 120000).ToList();
        if (recent.Count >= 1)
        {
            log("chrome restart limit", name, code);
            toast($"「{dispName(key, name)}」的 Chrome 又{(crashed ? "崩溃" : "退出")}了（{code}{hex}），已停止自动重开。可以在左侧再点一次；反复出现请把 commander.log 发过来。", "warn");
            return;
        }
        recent.Add(Now); chromeRestarts[key] = recent;
        long recoveryEpoch = selectionEpoch;
        log("chrome auto restart", name, "code", code, "alive ms", aliveMs);
        toast($"「{dispName(key, name)}」的 Chrome {(crashed ? "崩溃了" : "刚打开就退出了")}（{code}{hex}），正在重新打开…", "warn");
        setTimeout(() =>
        {
            if (!quitting && !tabs.Any(t => t.key == key) && !pending.Any(p => p.key == key))
                Js.Fire(Js.Catch(openChrome(name, new OpenOpts { automatic = true, quiet = !wasActive || selectionEpoch != recoveryEpoch || themeSyncBusy }), e => log("chrome auto restart", e.Message)));
        }, 1500);
    }

    // 返回值：普通 Chrome 恢复时，等窗口接好的那个任务（restoreSession 用）
    static async Task<Task> openChrome(string name, OpenOpts opts = null)
    {
        opts ??= new OpenOpts();
        if (engines.chrome == "") { alertAction("Chrome 分身未打开", "这台电脑没有检测到谷歌 Chrome。", opts.quiet || opts.automatic); return null; }
        if (!validName(name)) { toast("名称不能为空，也不能包含 \\ / : * ? \" < > | 这些字符。", "warn"); return null; }
        string key = "chrome:" + name.ToLowerInvariant();
        var open = tabs.FirstOrDefault(t => t.key == key); if (open != null) { if (!opts.quiet) select(open.id, true); return null; }
        long requestEpoch = opts.quiet ? selectionEpoch : ++selectionEpoch;
        var starting = pending.FirstOrDefault(p => p.key == key);
        if (starting != null)
        {
            if (!opts.quiet) { starting.quiet = false; starting.selectionEpoch = requestEpoch; }
            return null;
        }
        string dir = Path.Combine(profilesRoot(), name);
        if (deleting.Contains(name) || !ChromeProfiles.Identify(profilesRoot(), name))
        {
            if (!opts.quiet) alertAction("Chrome 分身未打开", "找不到可用的 Chrome 分身，请检查保存目录。", opts.automatic);
            return null;
        }
        bool ordinary = config.ordinaryChrome.Contains(key);
        // Chromium 的单例会把这次启动交给已经在跑的别的会话：普通方式下绝不自动接那种窗口
        if (ordinary && W.FindWindowExW(-3, 0, null, dir) != 0)
        {
            alertAction("Chrome 分身未打开", "这个分身已在其他窗口打开。可用“收进外部窗口”，或关闭该分身后再点这里。", opts.quiet || opts.automatic);
            return null;
        }
        if (!ordinary) writeChromeScheme(dir);
        string executable = engines.chrome;
        var args = ordinary ? new List<string> { $"--user-data-dir={dir}", "--profile-directory=" + lastProfileDir(dir) }.Concat(opts.quiet ? new[] { "--start-minimized" } : Array.Empty<string>()).ToList() : new List<string>();
        args.AddRange(QuietBrowserOptions(key));
        if (!ordinary)
        {
            if (opts.quiet) args.Add("--start-minimized");
            args.AddRange(new[]
            {
                $"--user-data-dir={dir}", "--profile-directory="+lastProfileDir(dir), "--remote-debugging-pipe",
                // 带着 --remote-debugging-pipe 时 navigator.webdriver 会变成 true（WhatsApp 扫码关联时提示设备不安全）：这个参数让它恢复成 false
                "--disable-blink-features=AutomationControlled",
                // R81：上一个参数会让 Chrome 顶部弹“您使用的是不受支持的命令行标记……稳定性和安全性会有所下降”（只有用户看得到，网站看不到）。
                // --test-type 是 ChromeDriver 用来关掉这条提示的同一个办法
                "--test-type",
                "--proxy-bypass-list=<-loopback>", "--no-first-run", "--no-default-browser-check",
                "--window-position=-32000,-32000", "--window-size=1280,800",
                "--restore-last-session",   // 不带网址：带了网址 Chrome 就不恢复上次的标签页
            });
            // R80：只有旧扩展数据还没搬过来的分身，这一次还要装扩展（需要这两个参数）；搬完就不带
            if (!patchMigrated(key) && !greenFor(key)) args.AddRange(new[] { "--enable-unsafe-extension-debugging", SILENT_DEBUGGER });
        }
        ChromeProc child;
        long started0 = Now;
        var p = new Tab { type = "chrome", name = name, key = key, ordinary = ordinary, dir = dir, executable = executable, deadline = Now + 40000, patchError = "", quiet = opts.quiet, selectionEpoch = requestEpoch };
        try { child = ChromeProc.Start(executable, args, !ordinary, opts.quiet); }
        catch (Exception e) { alertAction("Chrome 分身未打开", "谷歌 Chrome 分身没能打开：" + Friendly.Why(e), opts.quiet || opts.automatic); return null; }
        p.child = child; p.pid = (uint)child.Pid;
        if (!ordinary) p.pipe = Cdp.ForPipe(child);
        TaskCompletionSource windowHandled = null;
        if (ordinary && opts.restoring) { windowHandled = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously); p.finishRestore = () => windowHandled.TrySetResult(); }
        p.freshWorkbench = opts.fresh && opts.firstUrl==null && !ordinary;
        pending.Add(p); push();
        if (!opts.quiet) toast($"正在启动 Chrome 分身「{name}」…");
        bool exited = false;
        child.Exited += (_, _) =>
        {
            long? code = child.ExitCode;
            log("chrome process exit", name, child.Pid, "code", code, "signal", null);
            exited = true;
            var t = tabs.FirstOrDefault(x => x.child == child);
            if (t != null)
            {
                bool wasActive = activeId == t.id;
                vanish(t);
                if (!quitting && (!ordinary || code != 0)) recoverChrome(name, key, code, Now - started0, wasActive);   // 意外退出：提示，必要时自动重开一次
            }
            if (!drop(p)) return;
            if (ordinary)
            {
                if (!quitting) alertAction("Chrome 分身未打开", "普通 Chrome 窗口没有接入。请检查这个分身是否已经在别处打开。", p.quiet || opts.automatic);
                return;
            }
            // 单例启动可能已交给旧进程，不能把它当成本次受管启动成功。
            Js.Fire(Adopt());
            async Task Adopt()
            {
                if (await adoptRunningChrome(dir, name, key, p.quiet, p.selectionEpoch)) return;
                if (quitting || pending.Any(x => x.key == key) || tabs.Any(t => t.key == key)) return;
                string reason = greenFor(key) ? "未能接入窗口" : "无法确认发送保护";
                alertAction("Chrome 分身未打开", $"「{name}」{reason}。如分身已在别处运行，请先保存草稿、关闭原窗口，再重新打开。", p.quiet || opts.automatic);
            }
        };
        if (ordinary) return windowHandled?.Task;
        // 窗口接入从启动时立即进行，不等待扩展或页面初始化
        long started = Now;
        await sleep(800);
        if (exited || (!pending.Contains(p) && !tabs.Any(t => t.child == child))) return null;
        try
        {
            await p.pipe.Send("Browser.getVersion", new { }, 10000);
            log("chrome ready ms", Now - started);
            // R80：补丁由指挥舱直接注入网页。旧扩展里的数据还没搬过来时，这一次照旧装上扩展（搬完就不再装）
            // 绿色模式（只多开）的分身不装扩展（同 ADS / 比特）
            if (!patchMigrated(key) && !greenFor(key))
            {
                await p.pipe.Send("Extensions.loadUnpacked", new { path = Path.Combine(Paths.APP_DIR, "send-guard") });
                string extId = J.Str(J.Get(await p.pipe.Send("Extensions.loadUnpacked", new { path = PATCH_DIR }), "id"));
                await Js.Catch(p.pipe.Send("Extensions.setStorageItems", new { id = extId, storageArea = "local", values = new Dictionary<string, string> { ["bt:workspace:label"] = "Chrome · " + name } }));
            }
            else PatchStore.For(key).Set(new JsonObject { ["bt:workspace:label"] = "Chrome · " + name });
            p.patchLoaded = true;
            var pages = J.Items(J.Get(await p.pipe.Send("Target.getTargets"), "targetInfos")).Where(x => J.Str(J.Get(x, "type")) == "page").ToList();
            var restored = pages.Where(x => !isBlankUrl(J.S(x, "url"))).ToList();
            if (restored.Count == 0 || opts.firstUrl!=null)
            {
                // 复用已有标签，保留已接入的 HWND；不要创建新窗口后关闭旧窗口
                if (pages.Count > 0 && restored.Count==0)
                {
                    // 先等这个浏览器的网页装好拦截（最多 3 秒），再打开工作台：不然 Chrome 会真的去找 beyond-commander.invalid，先显示“无法访问此网站”
                    for (int i = 0; i < 30 && patchMigrated(key) && !patchPages.Any(pp => pp.cdp == p.pipe && pp.fetchReady); i++) await sleep(100);
                    string sessionId = J.Str(J.Get(await p.pipe.Send("Target.attachToTarget", new { targetId = J.S(pages[0], "targetId"), flatten = true }, 5000), "sessionId"));
                    try { await p.pipe.Send("Page.navigate", new { url = opts.firstUrl ?? HOME_URL }, 10000, sessionId); }
                    finally { await Js.Catch(p.pipe.Send("Target.detachFromTarget", new { sessionId }, 3000)); }
                }
                else await p.pipe.Send("Target.createTarget", new { url = opts.firstUrl ?? HOME_URL, background = opts.firstUrl==null });
            }
            else
            {
                // 补丁会处理已有的网页；保留标签和没发出去的草稿
                log("restored tabs", name, restored.Count);
                setTimeout(() => { if (!exited) Js.Fire(healPages(p.pipe, name, watchMs: 60000)); }, 2500);   // R17
            }
        }
        catch (Exception e)
        {
            p.patchError = p.patchLoaded ? "" : e.Message;
            log("chrome initialization failed", p.patchLoaded ? "tab setup" : "extension setup", e.Message);
            if (!exited && tabs.Any(t => t.child == child)) toast(p.patchLoaded ? $"「{name}」已加载补丁，恢复页面未完成。" : $"「{name}」翻译补丁加载未确认，请检查扩展管理页。", "warn");
        }
        log("chrome initialization ms", Now - started, !string.IsNullOrEmpty(p.patchError) ? "failed" : "ok");
        // 初始化只绑定网页主题
        if (!exited) Js.Fire(Js.Catch(followTheme(p.pipe, name, true), e => log("theme", e.Message)));
        return null;
    }

    static bool drop(Tab p)
    {
        int i = pending.IndexOf(p);
        if (i < 0) return false;
        pending.RemoveAt(i);
        p.finishRestore?.Invoke();
        p.finishRestore = null;
        push(); return true;
    }
}
