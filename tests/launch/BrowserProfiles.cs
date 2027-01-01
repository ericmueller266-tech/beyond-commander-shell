using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Win32.SafeHandles;

namespace BeyondShell;

internal static partial class Core
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share, nint sa, uint disposition, uint flags, nint template);

    [DllImport("kernel32.dll")]
    static extern unsafe bool GetFileInformationByHandle(SafeFileHandle handle, uint* words);

    static unsafe void CheckProfileIdentity()
    {
        var root = Directory.CreateTempSubdirectory("profile-id-").FullName;
        try
        {
            using var handle = CreateFileW(root, 0x80, 7, 0, 3, 0x02000000, 0);
            // BY_HANDLE_FILE_INFORMATION 内的 FILETIME 由两个 DWORD 构成，独立按原生布局核对。
            uint* words = stackalloc uint[13];
            if (handle.IsInvalid || !GetFileInformationByHandle(handle, words))
                throw new Exception("Failed to read temporary profile identity");
            string expected = $"{words[7]:x}:{((ulong)words[11] << 32 | words[12]):x}";
            if (ChromeProfiles.DirId(root) != expected)
                throw new Exception("Profile volume or file index does not match Win32");
        }
        finally { Directory.Delete(root); }
    }

    static void CheckMenuRequests()
    {
        var saved = (menuRequest, menuDone, menuAt);
        try
        {
            menuRequest = 2;
            menuDone = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
            menuAt = (20, 30);
            var size = new JsonObject { ["k"] = "size", ["request"] = 2 };
            var pick = new JsonObject { ["k"] = "pick", ["request"] = 1, ["id"] = "old" };
            if (!currentMenuReply(size) || currentMenuReply(pick) || currentMenuReply(new JsonObject()))
                throw new Exception("Wrong menu request accepted");
            finishMenu(null);
            if (currentMenuReply(size) || menuAt != null) throw new Exception("Dismissed menu accepted delayed resize");
        }
        finally { (menuRequest, menuDone, menuAt) = saved; }
    }

    static void CheckBrowserMemory()
    {
        var saved = (res.mem, res.memAt);
        const int mb = 1 << 20;
        static double Total() => memoryRanking().Sum(t => res.mem[t.windowPid].priv);
        try
        {
            foreach (int count in new[] { 1, 5, 10, 20 })
            {
                res.mem = new();
                res.memAt = Now;
                var fixture = Enumerable.Range(0, count).Select(i => new Tab
                {
                    type = "chrome", key = $"chrome:synthetic-{i}", windowPid = (uint)(1 + i / 2)
                }).ToList();
                tabs.AddRange(fixture);
                try
                {
                    foreach (var t in fixture) res.mem[t.windowPid] = new MemInfo { priv = 10 * mb };
                    if (memoryRanking().Count != (count + 1) / 2 ||
                        Total() != (count + 1) / 2 * 10 * mb)
                        throw new Exception("Shared process was counted more than once");
                }
                finally { foreach (var t in fixture) tabs.Remove(t); }
                if (Total() != 0 || memoryRanking().Count != 0) throw new Exception("Closed browser remained in the total");
            }
        }
        finally { (res.mem, res.memAt) = saved; }
    }

    static async Task CheckEarlyProcessExit()
    {
        var start = new ProcessStartInfo(Environment.ProcessPath) { UseShellExecute = false, CreateNoWindow = true };
        if (Path.GetFileNameWithoutExtension(start.FileName).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
            start.ArgumentList.Add(typeof(Core).Assembly.Location);
        start.ArgumentList.Add("--exit-fixture");
        using var child = Process.Start(start);
        if (!child.WaitForExit(10000) || child.ExitCode != 0) throw new Exception("Child exit fixture failed");
        var done = new TaskCompletionSource<Process>(TaskCreationOptions.RunContinuationsAsynchronously);
        ObserveProcessExit(child, p => done.TrySetResult(p));
        if (await done.Task.WaitAsync(TimeSpan.FromSeconds(5)) != child)
            throw new Exception("Early child exit went to the wrong owner");
    }

    static void CheckClientOwnership()
    {
        string name = "BeyondClient-" + Guid.NewGuid().ToString("N");
        using var done = new EventWaitHandle(false, EventResetMode.ManualReset, name);
        var exe = Environment.ProcessPath;
        string[] args = Path.GetFileNameWithoutExtension(exe).Equals("dotnet", StringComparison.OrdinalIgnoreCase)
            ? [typeof(Core).Assembly.Location, "--client-fixture", name] : ["--client-fixture", name];
        using var own = HiddenLaunch.Start(exe, args) ?? throw new Exception("Cannot start owned client fixture");
        using var other = HiddenLaunch.Start(exe, args) ?? throw new Exception("Cannot start second client fixture");
        var previous = (adsServiceChild, adsGuiChild);
        try
        {
            adsServiceChild = null;
            adsGuiChild = own;
            StopAdsClient(other);
            if (!HiddenLaunch.Live(other) || !HiddenLaunch.Live(own)) throw new Exception("Client ownership mismatch");
            StopAdsClient(own);
            if (!own.WaitForExit(5000) || HiddenLaunch.Live(own)) throw new Exception("Owned client remained active");
            StopAdsClient(own);
            if (!HiddenLaunch.Live(other)) throw new Exception("Reopened client terminated");
        }
        finally
        {
            (adsServiceChild, adsGuiChild) = previous;
            done.Set();
        }
        if (!other.WaitForExit(5000) || other.ExitCode != 0) throw new Exception("Unrelated client did not exit normally");
        Console.WriteLine("PASS 只结束本次启动的客户端，不接管同名进程");
    }

    static async Task CheckStartingSelection()
    {
        var prior = (config, activeId, activeSlot, selectionEpoch, hostLayoutEpoch, awaitingHostRect,
            awaitingHostRectAt, pendingActivationId, Js.UiSched, themePrepTimer, themePrepAt, appLock);
        var opened = new Tab { id = 8101, type = "chrome", key = "chrome:opened", pendingReveal = true };
        var loading = new[] { "chrome", "ads", "bit" }.Select(type => new Tab
        {
            type = type, key = type + ":loading", quiet = true,
            launchIntent = type == "chrome" ? null : new LaunchIntent { quiet = true }
        }).ToList();
        static async Task<bool> Pick(string key) =>
            await HandleIpc("selectStarting", new A(new JsonArray(key))) is true;
        config = new Config { lastActive = opened.key };
        Js.UiSched = TaskScheduler.Default;
        themePrepTimer = null;
        appLock = null;
        registerIpc1();
        pending.AddRange(loading);
        tabs.Add(opened);
        try
        {
            foreach (var item in loading)
            {
                var before = selectionEpoch;
                if (!await Pick(item.key) || !await Pick(item.key) || selectionEpoch != before + 2 ||
                    item.quiet || !item.hidden || item.selectionEpoch != selectionEpoch ||
                    item.launchIntent is { } intent && (intent.quiet || intent.epoch != selectionEpoch) ||
                    pending.Count(p => p.key == item.key) != 1)
                    throw new Exception("后台恢复时重复选择未命中同一启动记录 " + item.type);
            }
            if (loading.Count(p => p.selectionEpoch == selectionEpoch) != 1)
                throw new Exception("多个启动记录同时持有最新选择");
            await HandleIpc("select", new A(new JsonArray(opened.id)));
            if (activeTab() != opened || loading.Any(p => p.selectionEpoch == selectionEpoch))
                throw new Exception("启动中的窗口仍能抢走后来选中的窗口");
            if (!await Pick(loading[0].key) || !await Pick(opened.key) || activeTab() != opened ||
                loading[0].selectionEpoch == selectionEpoch)
                throw new Exception("点击送达前已完成的窗口没有接管选择");
            long epoch = selectionEpoch;
            if (await Pick("chrome:expired") || epoch != selectionEpoch || pending.Count != loading.Count)
                throw new Exception("过时点击重启了已关闭的工作区或干扰了当前选择");
            await CheckDataPageOwnership(opened);
        }
        finally
        {
            tabs.Remove(opened);
            foreach (var item in loading) pending.Remove(item);
            clearTimeout(themePrepTimer);
            (config, activeId, activeSlot, selectionEpoch, hostLayoutEpoch, awaitingHostRect,
                awaitingHostRectAt, pendingActivationId, Js.UiSched, themePrepTimer, themePrepAt, appLock) = prior;
        }
        Console.WriteLine("PASS 后台恢复、连续选择、已接管与过期点击");
    }

    static async Task CheckIndependentNavigation()
    {
        var prior = (config, Js.UiSched, hostLayoutEpoch);
        config = new Config { ownBar = true };
        Js.UiSched = TaskScheduler.Default;
        var old = new Tab { id = 8301, type = "chrome", nativeBar = true };
        var current = new Tab { id = 8302, type = "chrome", nativeBar = true, navActive = "ready" };
        int held = 0, historyRequests = 0;
        bool fallback = false, switchDuringViewport = false;
        old.pipe = new Cdp(raw => held = (int)JsonNode.Parse(raw)["id"]);
        current.pipe = new Cdp(raw =>
        {
            var msg = JsonNode.Parse(raw);
            object result;
            switch (J.S(msg, "method"))
            {
                case "Target.getTargets":
                    result = new { targetInfos = new[] { "slow", "ready" }.Select(targetId =>
                        new { targetId, type = "page", title = targetId, url = "about:blank" }) };
                    break;
                case "Target.attachToTarget":
                    result = new { sessionId = J.S(msg["params"], "targetId") };
                    break;
                case "Runtime.evaluate":
                    if (!fallback && J.S(msg, "sessionId") == "slow") return;
                    if (switchDuringViewport && J.S(msg["params"], "expression") != "document.visibilityState")
                        hostLayoutEpoch++;
                    result = new { result = new { value = fallback && J.S(msg, "sessionId") == "ready" ? "hidden" : "visible" } };
                    break;
                case "Page.getNavigationHistory":
                    historyRequests++;
                    result = new { currentIndex = 0 };
                    break;
                default: throw new Exception("意外顶栏请求");
            }
            current.pipe.Receive(J.Stringify(new { id = (int)msg["id"], result }));
        });
        try
        {
            var stale = navRead(old);
            hostLayoutEpoch++;
            var fresh = navRead(current);
            // 当前页的模拟回执均同步送达。旧窗口与后台标签不应是显示顶栏的前提。
            if (!fresh.IsCompletedSuccessfully || J.S(await fresh, "active") != "ready" || stale.IsCompleted)
                throw new Exception("已确认可见的当前页仍在等待其他窗口或后台标签");
            old.pipe.Receive(J.Stringify(new { id = held, result = new { targetInfos = Array.Empty<object>() } }));
            if (await stale != null || current.navActive != "ready") throw new Exception("迟到的旧窗口回执改变了当前顶栏");
            current.navSig = null;
            fallback = true;
            if (J.S(await navRead(current), "active") != "slow" || historyRequests != 2)
                throw new Exception("首选页被隐藏后没有切换到唯一可见的标签");
            switchDuringViewport = true;
            if (await navRead(current) != null || historyRequests != 2)
                throw new Exception("已经切窗仍在等待旧页的导航历史");
        }
        finally
        {
            old.pipe.Close();
            current.pipe.Close();
            (config, Js.UiSched, hostLayoutEpoch) = prior;
        }
        Console.WriteLine("PASS 已确认的当前页不等后台标签，迟到回执无效");
    }

    static void CheckBitLoginPrompt()
    {
        var previous = (bitLoginWait, SynchronizationContext.Current);
        try
        {
            using var client = new Form { Text = "BitBrowser fixture", ShowInTaskbar = false };
            nint hwnd = client.Handle;
            foreach (bool quiet in new[] { true, false })
            {
                bitLoginWait = false;
                int queries = 0;
                var requests = new List<nint>();
                Task<List<uint>> Clients()
                {
                    queries++;
                    return Task.FromResult(new List<uint> { (uint)Environment.ProcessId });
                }
                // 使用真实隐藏窗口校验筛选，只记录恢复请求，不操作输入桌面的前台。
                PromptBitLogin(quiet, Clients, requests.Add).GetAwaiter().GetResult();
                if (quiet ? bitLoginWait || queries != 0 || requests.Count != 0
                          : !bitLoginWait || queries != 1 || !requests.SequenceEqual(new[] { hwnd }))
                    throw new Exception($"比特登录窗口请求异常 quiet={quiet} queries={queries} requests={requests.Count}");
                if (W.IsWindowVisible(hwnd)) throw new Exception("比特登录检查不应显示测试窗口");
            }
        }
        finally
        {
            bitLoginWait = previous.bitLoginWait;
            SynchronizationContext.SetSynchronizationContext(previous.Current);
        }
        Console.WriteLine("PASS 比特后台启动不打扰前台，手动启动请求恢复登录窗口一次");
    }

    static async Task CheckTabRestoreOwnership()
    {
        foreach (string key in new[] { "ads:restore-fixture", "bit:restore-fixture" })
        {
            const int port = 32101;
            var urls = new List<string> { "https://example.test/A", "https://example.test/B" };
            var opened = new List<string>();
            bool Current() => OwnsReleasedTabs(key, port, urls);
            Task<bool> Open(string url) { opened.Add(url); return Task.FromResult(true); }
            releasedKeys.Add(key);
            releasedUrls[key] = urls;
            releasedPorts[key] = port;
            try
            {
                if (await RestoreCurrentTabs(urls, Current, () => Task.FromResult(new List<string> { urls[0] }), Open) != 1 ||
                    !opened.SequenceEqual(new[] { urls[1] })) throw new Exception("正常恢复应只补开缺少的网页");
                opened.Clear();
                var list = new TaskCompletionSource<List<string>>(TaskCreationOptions.RunContinuationsAsynchronously);
                var restoring = RestoreCurrentTabs(urls, Current, () => list.Task, Open);
                releasedPorts.Remove(key);
                list.SetResult(new());
                if (await restoring != 0 || opened.Count != 0) throw new Exception("收回期间旧的列表回执仍能补开网页");
                releasedPorts[key] = port;
                int count = await RestoreCurrentTabs(urls, Current, () => Task.FromResult(new List<string>()), url => {
                    releasedUrls[key] = new(urls);
                    return Open(url);
                });
                if (count != 1 || !opened.SequenceEqual(new[] { urls[0] })) throw new Exception("端口已被新窗口复用，旧任务仍继续补开网页");
            }
            finally { releasedKeys.Remove(key); releasedUrls.Remove(key); releasedPorts.Remove(key); }
        }
        Console.WriteLine("PASS AdsPower 与比特补开缺失标签，收回与端口复用后取消旧任务");
    }

    static async Task CheckReleaseHandoff()
    {
        const string key = "chrome:transfer-fixture";
        var root = Directory.CreateTempSubdirectory("release-fixture-");
        var prior = (config, profileListing, Js.UiSched, themeSyncBusy);
        config = new Config { profilesRoot = root.FullName };
        Js.UiSched = TaskScheduler.Default;
        themeSyncBusy = true;
        try
        {
            // 档案清单为空，关闭回执暂扣。只有真的进入了收回流程才会误删释放状态。
            // 绝对路径指向新空目录内不存在的程序，失败回滚后同一个窗口必须还能重试。
            for (int round = 0; round < 2; ++round)
            {
                var closing = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
                var t = new Tab { id = 8821, type = "chrome", key = key, dir = root.FullName,
                    executable = Path.Combine(root.FullName, "missing.exe"), pipe = new Cdp(raw =>
                    {
                        var msg = J.Parse(raw);
                        if (J.S(msg, "method") == "Browser.close") closing.TrySetResult((int)msg["id"]);
                    }) };
                tabs.Add(t);
                try
                {
                    var moving = releaseWs(key);
                    int id = await closing.Task.WaitAsync(TimeSpan.FromSeconds(3));
                    if (moving.IsCompleted || tabs.Contains(t) || !releasedKeys.Contains(key))
                        throw new Exception("未进入等待关闭回执的释放阶段");
                    if (round == 0) await reclaimWs(key);
                    else if (openByKey(key) is Task click) await click;
                    bool preserved = releasedKeys.Contains(key);
                    t.pipe.Receive(J.Stringify(new { id, result = new { } }));
                    try { await moving; throw new Exception("不存在的模拟程序不应启动成功"); }
                    catch (Exception e) when (e.Message.Contains("没能在外面重新打开")) { }
                    if (!preserved) throw new Exception("释放未完成，收回命令已提前消费独立窗口状态");
                    if (releasedKeys.Contains(key)) throw new Exception("释放失败仍显示独立窗口");
                }
                finally { tabs.Remove(t); t.pipe.Close(); }
            }
        }
        finally
        {
            releasedKeys.Remove(key);
            (config, profileListing, Js.UiSched, themeSyncBusy) = prior;
            root.Delete();
        }
        Console.WriteLine("PASS 释放期间的右键收回、侧栏点击、失败回滚与重试");
    }

    static async Task CheckChromeRecovery()
    {
        const string key="chrome:recovery-fixture";
        var saved=config;
        string token="BeyondRecovery-"+Guid.NewGuid().ToString("N");
        using var done=new EventWaitHandle(false,EventResetMode.ManualReset,token);
        // 同目录下的测试启动器仅等待退出事件。绝不启动浏览器或接入现有分身。
        string launcher=Path.ChangeExtension(typeof(Core).Assembly.Location,".exe");
        string fixture=Path.Combine(AppContext.BaseDirectory,"chrome.exe");
        string dir=Path.Combine(Path.GetTempPath(),"fixture profile "+Guid.NewGuid().ToString("N"));
        File.Copy(launcher,fixture,false);
        try
        {
            config=new Config();
            using var owner=HiddenLaunch.Start(fixture,"--client-fixture",token,"--user-data-dir="+dir)
                ?? throw new Exception("Could not start isolated profile fixture");
            try
            {
                if (await chromePidForProfile(dir)!=owner.Id) throw new Exception("Fixture PID was not uniquely recognized");
                if (await adoptRunningChrome(dir,"recovery-fixture",key,false,selectionEpoch) ||
                    pending.Any(p=>p.key==key))
                    throw new Exception("Protected Chrome accepted a window without an injection pipe");
                config.extra["greenMode"]=true;
                if (!await adoptRunningChrome(dir,"recovery-fixture",key,true,selectionEpoch) ||
                    pending.Single(p=>p.key==key).pid!=owner.Id)
                    throw new Exception("Green mode lost its existing external profile");
                var recovered=pending.Single(p=>p.key==key);
                int writes=0;
                void Switch(JsonObject change) => SaveGreenMode(change,()=>writes++);
                void RequireRestart(JsonObject change)
                {
                    string before=config.Serialize();
                    try { Switch(change); throw new Exception("Unmanaged Chrome reported protected"); }
                    catch (InvalidOperationException e) when (e.Message.Contains("绿色")) { }
                    if (writes!=0 || before!=config.Serialize() || !greenFor(key))
                        throw new Exception("Failed green mode change persisted");
                }
                RequireRestart(new JsonObject { ["global"]=false });
                pending.Remove(recovered);
                tabs.Add(recovered);
                RequireRestart(new JsonObject { ["key"]=key, ["value"]=false });
                Switch(new JsonObject { ["key"]="chrome:other", ["value"]=false });
                if (writes!=1 || greenFor("chrome:other") || !greenFor(key))
                    throw new Exception("Unrelated window's mode was blocked");
                tabs.Remove(recovered);
                Switch(new JsonObject { ["global"]=false });
                if (writes!=2 || greenFor(key)) throw new Exception("Mode change blocked after closing the external window");
                if (!HiddenLaunch.Live(owner)) throw new Exception("Recovery interfered with the other process");
            }
            finally
            {
                done.Set();
                if (!owner.WaitForExit(5000) || owner.ExitCode!=0) throw new Exception("Profile fixture failed to exit normally");
            }
        }
        finally
        {
            pending.RemoveAll(p=>p.key==key);
            tabs.RemoveAll(p=>p.key==key);
            config=saved;
            File.Delete(fixture);
        }
        Console.WriteLine("PASS 受保护分身不接管无管道的 Chrome，绿色模式仍能收回同目录窗口");
    }

    static async Task CheckBitOpenReceipt()
    {
        const string id = "fixture-receipt";
        var saved = (config, engines.bit, bit.Base);
        // 只对接本轮隔离的回环端口。跳过客户端发现，避免探测用户配置或默认端口。
        var address = typeof(BitBrowser).GetField("baseUrl",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
        using var api = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        api.Start();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        try
        {
            address.SetValue(bit, "http://" + api.LocalEndpoint);
            engines.bit = true;
            config = new Config { bitWorkspaces = [new BitWs { id = id }] };
            async Task Check(string receipt, int expected, bool accepted = false)
            {
                int count = 0;
                var open = openBit(id, "fixture", quiet: true);
                while (!open.IsCompleted)
                {
                    using var wait = CancellationTokenSource.CreateLinkedTokenSource(timeout.Token);
                    var next = api.AcceptTcpClientAsync(wait.Token).AsTask();
                    if (await Task.WhenAny(open, next) == open)
                    {
                        wait.Cancel();
                        try { (await next).Dispose(); } catch (OperationCanceledException) { }
                        break;
                    }
                    using var client = await next;
                    using var stream = client.GetStream();
                    using var reader = new StreamReader(stream, System.Text.Encoding.ASCII);
                    if (await reader.ReadLineAsync(timeout.Token) != "POST /browser/open HTTP/1.1")
                        throw new Exception("Unexpected BitBrowser API call");
                    int size = 0;
                    while (await reader.ReadLineAsync(timeout.Token) is { Length: > 0 } line)
                        if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            size = int.Parse(line[15..]);
                    if (size <= 0 || size > 65536) throw new Exception("Unexpected fixture payload size");
                    if (await reader.ReadBlockAsync(new char[size].AsMemory(), timeout.Token) != size)
                        throw new Exception("Incomplete fixture payload");
                    count++;
                    var reply = $"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {receipt.Length}\r\n\r\n{receipt}";
                    await stream.WriteAsync(System.Text.Encoding.ASCII.GetBytes(reply), timeout.Token);
                }
                await open;
                var owner = pending.SingleOrDefault(p => p.bitId == id);
                if (count != expected || accepted != (owner != null) || (accepted && owner.pidHint != 123))
                    throw new Exception($"BitBrowser response {receipt} caused {count} open requests, expected {expected}");
            }
            await Check("""{"success":false,"msg":"unsupported args"}""", 3);
            await Check("{}", 1);
            await Check("null", 1);
            await Check("""{"success":"true"}""", 1);
            await Check("""{"success":true}""", 1);
            await Check("""{"success":true,"data":{"pid":123}}""", 1, true);
        }
        finally
        {
            (config, engines.bit) = (saved.config, saved.bit);
            address.SetValue(bit, saved.Base);
            pending.RemoveAll(p => p.bitId == id);
        }
        Console.WriteLine("PASS BitBrowser retries opening only after an explicit rejection");
    }

    static void CheckRetiredThemeWindows()
    {
        var saved = (config, SynchronizationContext.Current);
        try
        {
            config = new Config();
            foreach (var (gone, originallyGuarded) in new[] { (true, false), (false, false), (false, true) })
            {
                using var page = new Form { ShowInTaskbar = false };
                var tab = new Tab { type = "chrome", key = "chrome:theme-fixture", hwnd = page.Handle,
                    windowPid = (uint)Environment.ProcessId };
                if (originallyGuarded) W.SetExStyle(tab.hwnd, W.ExStyle(tab.hwnd) | WS_EX_NOACTIVATE);
                tab.pipe = new Cdp(raw => tab.pipe.Receive(J.Stringify(new { id = (int)J.Parse(raw)["id"], result = new { } })));
                tabs.Add(tab);
                try
                {
                    // 后台主题准备和用户关窗交错，晚到的完成通知只能看见剩余标签。
                    guardThemeActivation(tab);
                    if (!themeActivationGuards.ContainsKey(tab.hwnd) || (W.ExStyle(tab.hwnd) & WS_EX_NOACTIVATE) == 0)
                        throw new Exception("Theme activation fixture was not guarded");
                    if (gone) { page.Dispose(); vanish(tab, false); }
                    else closeTab(tab, false).GetAwaiter().GetResult();
                    releaseThemeActivationFor(tab.pipe);
                    if (tabs.Contains(tab) || themeActivationGuards.ContainsKey(tab.hwnd) ||
                        (!gone && (!tab.OwnsWindow || ((W.ExStyle(tab.hwnd) & WS_EX_NOACTIVATE) != 0) != originallyGuarded)))
                        throw new Exception($"Removed window retained its theme activation guard, gone={gone}, originallyGuarded={originallyGuarded}");
                }
                finally
                {
                    tabs.Remove(tab);
                    themeActivationGuards.Remove(tab.hwnd);
                    tab.pipe.Close();
                }
            }
        }
        finally
        {
            config = saved.config;
            SynchronizationContext.SetSynchronizationContext(saved.Current);
        }
        Console.WriteLine("PASS closed and vanished windows release theme activation guards");
    }

    static async Task CheckBrowserProfiles()
    {
        CheckBitLoginPrompt();
        CheckRetiredThemeWindows();
        await CheckBitOpenReceipt();
        await CheckChromeRecovery();
        await CheckReleaseHandoff();
        await CheckTabRestoreOwnership();
        await CheckIndependentNavigation();
        await CheckStartingSelection();
        await CheckEarlyProcessExit();
        CheckClientOwnership();
        CheckProfileIdentity();
        CheckMenuRequests();
        CheckBrowserMemory();
        const string dir = @"D:\Test Profiles\客户";
        string launch = "chrome.exe " + ChromeProc.Quote("--user-data-dir=" + dir);
        string sibling = "chrome.exe " + ChromeProc.Quote("--user-data-dir=" + dir + " A");
        if (ChromePid([(1u, sibling), (2u, launch)], dir) != 2 ||
            ChromePid([(1u, sibling)], dir) != 0 ||
            ChromePid([(1u, launch), (2u, launch)], dir) != 0 ||
            BrowserProfileDir("SunBrowser.exe --user-data-dir=\"" + dir + "\" --test") != dir ||
            BrowserProfileDir("BitBrowser.exe " + ChromeProc.Quote("--user-data-dir=" + dir)) != dir ||
            BrowserProfileDir(launch + " --type=renderer") != "" ||
            BrowserProfileDir(launch + " --user-data-dir=x") != "" ||
            BrowserProfileDir("chrome.exe -- --user-data-dir=D:\\Test") != "")
            throw new Exception("Browser process profile mismatch");

        string[] open = ["https://web.telegram.org/k/#111", "https://example.test/Team?user=A", "https://example.test/"];
        string[] missing = ["https://web.telegram.org/k/#112", "https://example.test/team?user=A", "https://example.test/Team?user=a"];
        if (!MissingTabs(open.Concat(missing).Concat(missing).Append("https://EXAMPLE.test"), open).SequenceEqual(missing))
            throw new Exception("Releasing and reclaiming must preserve distinct conversations without reopening duplicates");

        const string local = "http://[::1]:54345";
        if (loopbackBase(local) != local || normalizeBitUrl("[::1]:54345") != local ||
            normalizeBitUrl("54345") != BitBrowser.DEFAULT_URL || loopbackBase("http://example.invalid") != "")
            throw new Exception("Local browser endpoint mismatch");

        foreach (var response in new[] {
            """{"list":[{"user_id":"env"},null]}""",
            """{"list":[{"user_id":"env"},{"name":"missing"}]}""",
            """{"list":[{"user_id":"env"},{"user_id":"env"}]}""", "{}" })
        {
            try { ReadAdsList(J.Parse(response)); throw new Exception("Malformed AdsPower page accepted"); }
            catch (InvalidDataException) { }
            try { ActiveAdsIds(J.Parse(response)); throw new Exception("Malformed activity treated as closed"); }
            catch (InvalidDataException) { }
        }
        if (ReadAdsList(J.Parse("""{"list":[{"user_id":"env"},{"user_id":2}]}""")).Count != 2)
            throw new Exception("Valid AdsPower page rejected");

        if (ActiveAdsIds(J.Parse("""{"list":[]}""")).Count != 0 ||
            !ActiveAdsIds(J.Parse("""{"list":[{"user_id":"env"},{"user_id":2}]}""")).SetEquals(["env", "2"]))
            throw new Exception("Valid AdsPower activity mismatch");
        var inventory = J.Parse("""
            [{"type":"page","title":"(１２) News"},{"type":"page","title":"[٣+] Message"},
             {"type":"page","title":"(555) 123-4567"},{"type":"page","title":"(4) Other"}]
            """);
        if (await targetUnread(inventory) != 19 || SdTitleCount("(１４) Signal") != 14)
            throw new Exception("Localized title disrupted unread counts");
        if (SdTitleCount("Signal (１４)") != 14 || SdTitleCount("Signal (٣١+)") != 31 ||
            SdTitleCount("Signal (１２３４５６７)") != 1234567 || SdTitleCount("Signal (１２３４５６７８)") != 0 ||
            SdTitleCount("Signal (１２) draft") != 0)
            throw new Exception("Localized Signal suffix did not respect the unread badge format");

        static Task<JsonNode> Page(int page, int rows, int? total = null)
        {
            var items = new JsonArray();
            for (int i = 0; i < rows; ++i)
                items.Add(new JsonObject { ["id"] = $"id{page * 100 + i}" });
            var data = new JsonObject { ["list"] = items };
            if (total != null) data["totalNum"] = total.ToString();
            return Task.FromResult<JsonNode>(data);
        }
        var full = await BitBrowser.ReadProfiles(p => Page(p, p == 0 ? 100 : 1));
        if (!full.complete || full.profiles.Count != 101 || full.profiles[^1].id != "id100")
            throw new Exception("Missing totalNum lost second page");
        var exact = await BitBrowser.ReadProfiles(p => p == 0 ? Page(p, 100, 100) : throw new Exception("Redundant read"));
        if (!exact.complete || exact.profiles.Count != 100) throw new Exception("Exact page incomplete");
        var truncated = await BitBrowser.ReadProfiles(p => Page(p, 100, 5001));
        var duplicate = await BitBrowser.ReadProfiles(p => Page(0, 100));
        var shortPage = await BitBrowser.ReadProfiles(p => Page(p, 1, 2));
        var malformed = await BitBrowser.ReadProfiles(p => Task.FromResult(J.Parse("""{"list":[{"id":"id0"},null]}""")));
        var savedConfig = config;
        var savedList = bitList;
        var savedAds = adsList;
        try
        {
            config = new Config();
            foreach (string type in new[] { "ads", "bit" })
            {
                int closed = 0;
                var failed = new Tab { type = type, key = type + ":fixture", cdp = new Cdp(_ => {}) { onClose = () => closed++ } };
                pending.Add(failed);
                if (ExpireLaunch(failed)?.Contains("无法确认") != true || pending.Contains(failed) ||
                    !failed.cdp.Closed || ExpireLaunch(failed) != null || closed != 1)
                    throw new Exception("Timed-out connection retained, repeated or falsely reported as stopped");
                var current = new Tab { type = type, key = failed.key, cdp = new Cdp(_ => {}) { onClose = () => closed++ } };
                tabs.Add(current);
                vanish(current, false);
                if (!current.cdp.Closed || tabs.Contains(current) || closed != 2)
                    throw new Exception("Lost window left browser connection active");
            }
            config.adsWorkspaces = [
                new AdsWs { userId = "b", name = "second" },
                new AdsWs { userId = "fixture" },
                new AdsWs { userId = "a", name = "first" }
            ];
            adsList = ReadAdsList(J.Parse("""{"list":[{"user_id":"a","name":"first"},{"user_id":"b","name":"second"}]}"""));
            var opening = new Tab { key = "ads:fixture", type = "ads" };
            pending.Add(opening);
            try
            {
                syncAdsWorkspaces();
                if (!config.adsWorkspaces.Select(a => a.userId).SequenceEqual(["fixture","a","b"]))
                    throw new Exception("AdsPower order or pending workspace lost");
            }
            finally { pending.Remove(opening); }
            foreach (var result in new[] { truncated, duplicate, shortPage, malformed })
            {
                if (result.complete || result.profiles.Count == 0) throw new Exception("Incomplete profile page status");
                config = new Config { bitWorkspaces = [new BitWs { id = "id0" }, new BitWs { id = "outside" }] };
                bitList = result.profiles;
                syncBitWorkspaces(result.complete);
                if (config.bitWorkspaces.Count != 2) throw new Exception("Removed a workspace after incomplete sync");
            }
        }
        finally { config = savedConfig; bitList = savedList; adsList = savedAds; }
        Console.WriteLine("PASS Chrome identity, menu scope, shared memory, unread counts, browser cleanup, AdsPower and BitBrowser lists");
    }
}
