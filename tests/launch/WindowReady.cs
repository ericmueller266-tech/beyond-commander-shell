using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // STA 的托管等待可能继续派发跨线程消息，无法复现真正停泵的窗口。
    [System.Runtime.InteropServices.DllImport("kernel32.dll", EntryPoint = "WaitForSingleObject")]
    static extern uint WaitWithoutPumping(Microsoft.Win32.SafeHandles.SafeWaitHandle handle, uint ms);

    static async Task CheckExternalRelease(bool hidden, bool embedded)
    {
        var ready = new TaskCompletionSource<(nint host, nint page)>(TaskCreationOptions.RunContinuationsAsynchronously);
        var resumed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resume = new ManualResetEvent(false);
        var worker = new Thread(() =>
        {
            try
            {
                using var owner = new Form();
                using var page = new Form { ShowInTaskbar = false, StartPosition = FormStartPosition.Manual,
                    Bounds = new Rectangle(-30000, -30000, 320, 240) };
                if (embedded)
                {
                    W.SetStyle(page.Handle, (win32.style(page.Handle) & ~WS_POPUP) | WS_CHILD);
                    W.SetParent(page.Handle, owner.Handle);
                }
                else W.SetOwner(page.Handle, owner.Handle);
                ready.SetResult((owner.Handle, page.Handle));
                // 独立消息队列停在这里，只有测试失败时才依赖看门狗解开同步窗口调用。
                if (WaitWithoutPumping(resume.SafeWaitHandle, 12000) != 0)
                    resumed.TrySetException(new Exception("外部窗口归还阻塞了调用线程"));
                page.BeginInvoke((Action)(() => resumed.TrySetResult()));
                Application.Run();
            }
            catch (Exception ex) { ready.TrySetException(ex); resumed.TrySetException(ex); }
        }) { IsBackground = true };
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
        var oldActive = activeId;
        var tab = new Tab { id = 801, type = "capture", mode = embedded ? "child" : "dock", key = "capture:test",
            windowPid = (uint)Environment.ProcessId, home = new Rc(-30000, -30000, 320, 240) };
        try
        {
            var (host, page) = await ready.Task.WaitAsync(TimeSpan.FromSeconds(5));
            tab.hwnd = page;
            nint Parent() => embedded ? W.GetParent(page) : W.GetWindow(page, 4);
            Task Release()
            {
                if (!hidden) return closeTab(tab);
                dropHidden(tab);
                return Task.CompletedTask;
            }
            tab.style = win32.style(page) & ~WS_CHILD;
            tab.exstyle = win32.exstyle(page);
            tabs.Add(tab);
            activeId = tab.id;
            if (Parent() != host) throw new Exception("未建立停靠窗口");
            if (responsive(page, 50)) throw new Exception("停泵的窗口仍在响应");
            await Release();
            if (resumed.Task.IsCompleted || !tabs.Contains(tab) || activeId != tab.id || Parent() != host)
                throw new Exception("无响应时丢失了接管状态或同步等待了外部窗口");
            resume.Set();
            await resumed.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await Release();
            if (tabs.Contains(tab) || activeId == tab.id || !W.IsWindow(page) || Parent() != 0 || W.IsWindowVisible(page) == hidden)
                throw new Exception("外部窗口恢复后未归还到桌面");
            Console.WriteLine($"PASS {tab.mode} hidden={hidden} 无响应外部窗口保留接管，恢复后重试归还");
        }
        finally
        {
            resume.Set();
            if (tab.OwnsWindow) W.PostMessageW(tab.hwnd, 0x0012, 0, 0);
            tabs.Remove(tab);
            activeId = oldActive;
            if (!worker.Join(TimeSpan.FromSeconds(5))) throw new Exception("外部窗口线程未退出");
        }
    }

    static void CheckGestureWhenBusy(Cdp background = null, string route = null)
    {
        var prior = (mainWin, hostHwnd, activeId, Js.UiSched, SynchronizationContext.Current);
        using var resume = new ManualResetEvent(false);
        var ready = new TaskCompletionSource<nint>(TaskCreationOptions.RunContinuationsAsynchronously);
        var resumed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var host = new MainForm(800, 640, false) { ShowInTaskbar = false };
        var tab = new Tab { id = 802, type = "chrome", key = "chrome:gesture", lifted = true, windowPid = (uint)Environment.ProcessId };
        var worker = new Thread(() =>
        {
            try
            {
                using var page = new Form { ShowInTaskbar = false, StartPosition = FormStartPosition.Manual,
                    Bounds = new Rectangle(-30000, -30000, 320, 240) };
                W.SetOwner(page.Handle, hostHwnd);
                if (route != "reveal") W.ShowWindow(page.Handle, W.SW.SHOWNA);
                ready.SetResult(page.Handle);
                if (WaitWithoutPumping(resume.SafeWaitHandle, 4000) != 0)
                    resumed.TrySetException(new Exception("拖动主窗同步等待了无响应的浏览器"));
                page.BeginInvoke((Action)(() => resumed.TrySetResult()));
                Application.Run();
            }
            catch (Exception ex) { ready.TrySetException(ex); resumed.TrySetException(ex); }
        }) { IsBackground = true };
        worker.SetApartmentState(ApartmentState.STA);
        hostHwnd = host.Handle;
        mainWin = host;
        Js.UiSched = TaskScheduler.FromCurrentSynchronizationContext();
        worker.Start();
        try
        {
            tab.hwnd = ready.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
            tabs.Add(tab);
            activeId = tab.id;
            bool Floating() => tab.OwnsWindow && tab.lifted && W.IsWindowVisible(tab.hwnd) && W.GetWindow(tab.hwnd, GW_OWNER) == hostHwnd;
            if (route is "reveal" or "rapid")
            {
                // 首次显示没有先前的隐藏请求。快速切回则要等相同队列里的最后一次显示。
                tab.mode = "dock"; tab.lifted = false; tab.pipe = background;
                bool Docked() => tab.OwnsWindow && W.GetWindow(tab.hwnd, GW_OWNER) == hostHwnd;
                if (!Docked() || W.IsWindowVisible(tab.hwnd) != (route == "rapid") || responsive(tab.hwnd, 50))
                    throw new Exception("未建立停泵的停靠窗口");
                var before = W.GetForegroundWindow();
                var elapsed = System.Diagnostics.Stopwatch.StartNew();
                if (route == "rapid")
                {
                    showTab(tab, false);
                    showTab(tab, true);
                    showTab(tab, false);
                }
                showTab(tab, true);
                elapsed.Stop();
                Console.WriteLine($"background tick download={background.newDownload} route={route} elapsed={elapsed.ElapsedMilliseconds} watchdog={resumed.Task.IsCompleted} foreground={W.GetForegroundWindow()==before}");
                if (elapsed.ElapsedMilliseconds >= 1000 || resumed.Task.IsCompleted || W.GetForegroundWindow() != before)
                    throw new Exception("停靠窗口恢复显示阻塞工作台或抢占前台");
                resume.Set();
                if (!SpinWait.SpinUntil(() => {
                    Application.DoEvents();
                    return resumed.Task.IsCompletedSuccessfully && W.IsWindowVisible(tab.hwnd) && responsive(tab.hwnd, 25);
                }, 3000) || !Docked() || W.GetForegroundWindow() != before || tab.wantShown != true)
                    throw new Exception("恢复后停靠窗口的最终状态、归属或前台不符");
                return;
            }
            if (!Floating() || responsive(tab.hwnd, 50)) throw new Exception("未建立停泵的浮起窗口");
            nint foreground = W.GetForegroundWindow();
            if (route == "theme")
            {
                tab.pipe = background;
                var elapsed = System.Diagnostics.Stopwatch.StartNew();
                prepareThemeWindow(tab);
                elapsed.Stop();
                Console.WriteLine($"background tick download={background.newDownload} route={route} elapsed={elapsed.ElapsedMilliseconds} watchdog={resumed.Task.IsCompleted} foreground={W.GetForegroundWindow()==foreground}");
                if (elapsed.ElapsedMilliseconds >= 1000 || resumed.Task.IsCompleted || !DockOwner() ||
                    W.GetForegroundWindow() != foreground) throw new Exception("切换主题时等待了停泵的浏览器");
                bool DockOwner() => tab.OwnsWindow && tab.lifted && W.GetWindow(tab.hwnd, GW_OWNER) == hostHwnd;
                resume.Set();
                if (!SpinWait.SpinUntil(() => {
                    Application.DoEvents();
                    return resumed.Task.IsCompletedSuccessfully && !W.IsWindowVisible(tab.hwnd);
                }, 3000) || !DockOwner()) throw new Exception("恢复后没有隐藏主题遮罩下的窗口");
                showTab(tab, true);
                if (!SpinWait.SpinUntil(() => { Application.DoEvents(); return Floating(); }, 1000))
                    throw new Exception("主题窗口没有重新显示");
                prepareThemeWindow(tab);
                if (!tab.OwnsWindow || tab.lifted || W.IsWindowVisible(tab.hwnd) || W.GetParent(tab.hwnd) != hostHwnd ||
                    W.GetForegroundWindow() != foreground) throw new Exception("恢复后主题切换未正常收回窗口");
                return;
            }
            if (background != null)
            {
                // The workspace switched away while this browser was still visible.
                // A blocked UI thread would never get to release the test worker.
                tab.pipe = background;
                activeId = null;
                if (route == "dock") { tab.mode = "dock"; tab.lifted = false; }
                void Hide()
                {
                    switch (route)
                    {
                        case "direct": case "dock": showTab(tab, false); break;
                        case "monitor": imeLiftTick(); break;
                        case "park": parkTab(tab); break;
                        default: throw new ArgumentOutOfRangeException(nameof(route));
                    }
                }
                void State(string stage) => Console.WriteLine($"window state {stage} visible={Convert.ToInt32(W.IsWindowVisible(tab.hwnd))} owner={Convert.ToInt32(W.GetWindow(tab.hwnd, GW_OWNER) == hostHwnd)} foreground={Convert.ToInt32(W.GetForegroundWindow()==foreground)} own={Convert.ToInt32(tab.OwnsWindow)}");
                var elapsed = System.Diagnostics.Stopwatch.StartNew();
                Hide();
                elapsed.Stop();
                Console.WriteLine($"background tick download={background.newDownload} route={route} elapsed={elapsed.ElapsedMilliseconds} watchdog={resumed.Task.IsCompleted} foreground={W.GetForegroundWindow()==foreground}");
                if (elapsed.ElapsedMilliseconds >= 1000 || resumed.Task.IsCompleted || W.GetForegroundWindow() != foreground)
                    throw new Exception("Background browser blocked workspace or changed foreground");
                // Consecutive monitor ticks must not pile up work on a stalled queue.
                elapsed.Restart();
                for (int i = 0; i < 8; i++) imeLiftTick();
                if (elapsed.ElapsedMilliseconds >= 1000 || resumed.Task.IsCompleted || W.GetForegroundWindow() != foreground)
                    throw new Exception("Repeated maintenance blocked the workspace");
                if (tab.pendingHideWindow != tab.hwnd)
                    throw new Exception("No hide request queued before browser recovery");
                resume.Set();
                // 显隐时跨线程窗口可能向 owner 回发消息。只在停泵计时结束后
                // 恢复宿主的消息循环，隐藏与重新显示都必须在原时限内完成。
                if (!SpinWait.SpinUntil(() => { Application.DoEvents(); return resumed.Task.IsCompleted; }, 5000))
                    throw new Exception("Browser did not resume after release");
                resumed.Task.GetAwaiter().GetResult();
                Hide();
                bool ownerDispatched = false;
                host.BeginInvoke((Action)(() => ownerDispatched = true));
                bool hidden = SpinWait.SpinUntil(() => {
                    Application.DoEvents();
                    return ownerDispatched && !W.IsWindowVisible(tab.hwnd);
                }, 1000);
                State("hidden");
                if (!hidden || W.IsWindowVisible(tab.hwnd) || !tab.OwnsWindow ||
                    W.GetWindow(tab.hwnd, GW_OWNER) != hostHwnd || W.GetForegroundWindow() != foreground)
                    throw new Exception($"Background recovery failed: route={route}, ownerDispatched={ownerDispatched}, hidden={hidden}");
                activeId = tab.id;
                showTab(tab, true);
                // 异步显示期间目标窗口会向 owner 发消息。让宿主照常派发，
                // 停泵期间的计时及前台断言不使用这个循环。
                bool shown = SpinWait.SpinUntil(() => {
                    Application.DoEvents();
                    return route == "dock"
                        ? tab.OwnsWindow && tab.mode == "dock" && W.IsWindowVisible(tab.hwnd) && W.GetWindow(tab.hwnd, GW_OWNER) == hostHwnd
                        : Floating();
                }, 1000);
                State("reopen");
                if (!shown || tab.wantShown != true || W.GetForegroundWindow() != foreground)
                    throw new Exception("Reopening the recovered browser failed or stole foreground");
                return;
            }
            var timer = System.Diagnostics.Stopwatch.StartNew();
            hostGestureStart("guard");
            timer.Stop();
            Console.WriteLine($"gesture elapsed={timer.ElapsedMilliseconds}ms lifted={tab.lifted} hidden={tab.gestureHidden} resumed={resumed.Task.IsCompleted}");
            if (timer.ElapsedMilliseconds >= 1000 || !hostGesture || gestureOwner != tab || !Floating() || tab.gestureHidden || resumed.Task.IsCompleted ||
                W.GetForegroundWindow() != foreground) throw new Exception("拖动被阻塞或改变了无响应窗口的归属、前台和可见性");
            hostGestureEnd();
            if (hostGesture || gestureOwner != null || !Floating()) throw new Exception("拖动结束后无响应窗口状态异常");
            resume.Set();
            resumed.Task.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
            hostGestureStart("guard");
            if (tab.lifted || !tab.gestureHidden || W.IsWindowVisible(tab.hwnd) || W.GetParent(tab.hwnd) != hostHwnd ||
                W.GetForegroundWindow() != foreground) throw new Exception("窗口恢复后未正常收回并遮挡");
            if (route == "guard-exit") CheckInterruptedDrag(tab);
            else hostGestureEnd();
            if (hostGesture || tab.gestureHidden) throw new Exception("拖动标记未复位");
            // 拖动结束会先投递恢复动作，再排一次布局。测试宿主不可见，
            // 这次布局应当隐藏自己的窗口，不能等到下一场景换了宿主才执行。
            bool drained = false;
            setTimeout(() => setTimeout(() => drained = true, 0), 0);
            if (!SpinWait.SpinUntil(() => {
                Application.DoEvents();
                return drained && !layoutQueued && tab.wantShown == false && !W.IsWindowVisible(tab.hwnd);
            }, 1000) || W.GetForegroundWindow() != foreground)
                throw new Exception("拖动结束后的布局未在原窗口内完成或改变了前台");
            Console.WriteLine("PASS 拖动跳过停泵窗口，恢复响应后正常收回并保留前台");
        }
        finally
        {
            resume.Set();
            if (hostGesture) hostGestureEnd();
            if (tab.OwnsWindow) W.PostMessageW(tab.hwnd, 0x0012, 0, 0);
            tabs.Remove(tab);
            (mainWin, hostHwnd, activeId, Js.UiSched, var context) = prior;
            SynchronizationContext.SetSynchronizationContext(context);
            if (!worker.Join(TimeSpan.FromSeconds(5))) throw new Exception("拖动测试线程未退出");
        }
    }

    static void CheckInterruptedDrag(Tab tab)
    {
        // 模拟守护进程来不及发送 END 就退出。只启动测试程序的立即退出入口，不安装全局钩子。
        if (browserDragGuard != null || guardQ != null || dragGuardRestarts.Count != 0)
            throw new Exception("测试需要独立的拖动守护状态");
        string exe = Environment.ProcessPath;
        string[] args = Path.GetFileNameWithoutExtension(exe).Equals("dotnet", StringComparison.OrdinalIgnoreCase)
            ? [typeof(Core).Assembly.Location, "--exit-fixture"] : ["--exit-fixture"];
        using var current = HiddenLaunch.Start(exe, args);
        using var old = HiddenLaunch.Start(exe, args);
        if (!current.WaitForExit(5000) || !old.WaitForExit(5000) || current.ExitCode != 0 || old.ExitCode != 0)
            throw new Exception("守护退出场景未就绪");
        try
        {
            // 使重试次数达到上限，防止测试中启动真正的钩子进程。
            dragGuardRestarts.AddRange(new[] { Now, Now, Now });
            browserDragGuard = current;
            gestureHwnd = tab.hwnd;
            onGuardExit(old);
            if (!hostGesture || !tab.gestureHidden || gestureOwner != tab || gestureHwnd != tab.hwnd)
                throw new Exception("旧进程退出误清理了当前的拖动");
            onGuardExit(current);
            if (hostGesture || tab.gestureHidden || gestureOwner != null || gestureHwnd != 0)
                throw new Exception($"守护退出未结束拖动 active={hostGesture} hidden={tab.gestureHidden} owner={gestureOwner != null} hwnd={gestureHwnd != 0}");
            Console.WriteLine("PASS 拖动守护意外退出时按进程归属恢复窗口");
        }
        finally
        {
            browserDragGuard = null;
            gestureHwnd = 0;
            dragGuardRestarts.Clear();
        }
    }

    static void CheckBackgroundAfterDownload(bool completed, string route)
    {
        var dir = Directory.CreateTempSubdirectory("workspace-download-");
        var connection = new Cdp(_ => throw new Exception("Unexpected transport")) { downloadFolder = dir.FullName };
        try
        {
            if (completed)
            {
                string guid = Guid.NewGuid().ToString("D"), name = "sample download";
                string path = Path.Combine(dir.FullName, guid);
                File.WriteAllText(path, "fixture");
                // Complete the background save before attaching the paused window to this connection.
                Task.Run(async () =>
                {
                    await DownloadEvent(connection, "Browser.downloadWillBegin", J.Node(new { guid, suggestedFilename = name }));
                    await DownloadEvent(connection, "Browser.downloadProgress", J.Node(new { guid, state = "completed", filePath = path }));
                }).GetAwaiter().GetResult();
                var item = connection.recentDownloads.Single();
                if (!connection.newDownload || item.State != "completed" || item.Path != Path.Combine(dir.FullName, name) ||
                    File.ReadAllText(item.Path) != "fixture") throw new Exception("Temporary download not ready");
            }
            CheckGestureWhenBusy(connection, route);
            Console.WriteLine($"PASS responsive workspace through paused browser download={completed} route={route}");
        }
        finally { connection.Close(); dir.Delete(true); }
    }

    static async Task CheckNavClose()
    {
        var prior = (config, activeId, activeSlot, navTimer, Js.UiSched);
        var t = new Tab { id = 8654, type = "chrome", key = "chrome:close" };
        var ids = new List<string> { "A", "B" };
        var sent = new List<string>();
        int held = 0;
        bool reject = false, switchAway = false;
        Task<object> Close(string id) => navAction("close", new JsonObject { ["tabId"] = t.id, ["value"] = id });
        t.pipe = new Cdp(raw => {
            var msg = JsonNode.Parse(raw);
            int id = (int)msg["id"];
            if (J.S(msg, "method") == "Target.getTargets")
            {
                if (switchAway) activeId = null;
                var targetInfos = ids.Select(targetId => new { type = "page", targetId, url = "about:blank" }).ToArray();
                t.pipe.Receive(J.Stringify(new { id, result = new { targetInfos } }));
                return;
            }
            if (J.S(msg, "method") != "Target.closeTarget") throw new Exception("unexpected tab command");
            sent.Add(J.S(msg["params"], "targetId"));
            if (sent.Count == 1) { held = id; return; }
            t.pipe.Receive(J.Stringify(new { id, result = new { success = !reject } }));
        });
        config = new Config { ownBar = true };
        Js.UiSched = TaskScheduler.Default;
        navTimer = null;
        tabs.Add(t);
        activeId = t.id;
        try
        {
            // 指挥舱的关闭按钮和鼠标中键可以在第一条关闭回执送达之前分别触发。
            var first = Close("A");
            var last = Close("B");
            var duplicate = Close("A");
            Console.WriteLine($"tab close attempts={sent.Count} firstHeld={held != 0}");
            if (held == 0 || !sent.SequenceEqual(new[] { "A" })) throw new Exception("所有标签均收到关闭命令或重复关闭");
            t.pipe.Receive(J.Stringify(new { id = held, result = new { success = true } }));
            if (await first is not true || await last is not false || await duplicate is not false)
                throw new Exception("并发关闭返回状态错误");
            if (await Close("B") is not false || sent.Count != 1) throw new Exception("尚未消失的标签被当作保留页");
            ids.Remove("A");
            if (await Close("B") is not false || sent.Count != 1) throw new Exception("最后一页被关");
            ids.Add("C");
            switchAway = true;
            if (await Close("B") is not false || sent.Count != 1) throw new Exception("切走后仍关闭旧窗口标签");
            switchAway = false; activeId = t.id;
            reject = true;
            try { await Close("B"); throw new InvalidOperationException("没有报告关闭失败"); }
            catch (Exception e) when (e.Message == "浏览器未能关闭这个标签页。") { }
            reject = false;
            if (await Close("B") is not true || !sent.SequenceEqual(new[] { "A", "B", "B" }))
                throw new Exception("明确拒绝后未能手动重试");
            Console.WriteLine("PASS concurrent tab close keeps the last page and retries rejected commands");
        }
        finally
        {
            clearTimeout(navTimer);
            t.pipe.Close(); tabs.Remove(t);
            (config, activeId, activeSlot, navTimer, Js.UiSched) = prior;
        }
    }

    static void CheckResourceChoice()
    {
        var prior = (resourceCpu, resourceCpuAt, highCpuSamples, resourceApprovedAt, resourceAsking, SynchronizationContext.Current);
        using var reply = new System.Windows.Forms.Timer { Interval = 20 };
        var answer = DialogResult.No;
        int shown = 0;
        bool reentered = false, wrongDefault = false;
        reply.Tick += (_, _) =>
        {
            var dialog = Application.OpenForms.OfType<BrandDialog>().FirstOrDefault(d =>
                d.Visible && d.Text.StartsWith("电脑资源紧张", StringComparison.Ordinal));
            if (dialog == null) return;
            reply.Stop();
            shown++;
            wrongDefault |= dialog.AcceptButton is not BrandButton { DialogResult: DialogResult.No };
            reentered |= resourceOkToOpen("chrome:nested");
            dialog.ButtonsUi.Single(b => b.DialogResult == answer).PerformClick();
        };
        bool Request(string key)
        {
            resourceCpu = 95;
            resourceCpuAt = Now;
            highCpuSamples = 3;
            reply.Start();
            try { return resourceOkToOpen(key); }
            finally { reply.Stop(); }
        }
        try
        {
            resourceApprovedAt = 0;
            bool first = Request("chrome:one");
            bool second = Request("chrome:two");
            Console.WriteLine($"resource declined first={first} second={second} dialogs={shown}");
            if (first || second || shown != 2) throw new Exception("拒绝打开后另一请求未再次确认");
            answer = DialogResult.Yes;
            if (!Request("chrome:two") || shown != 3 || !Request("chrome:three") || shown != 3)
                throw new Exception("明确同意后未沿用一分钟内的选择");
            resourceApprovedAt -= 61000;
            answer = DialogResult.No;
            if (Request("chrome:four") || shown != 4 || reentered || wrongDefault)
                throw new Exception("提示到期、重入或默认选择异常");
            Console.WriteLine("PASS resource decline never grants another open");
        }
        finally
        {
            (resourceCpu, resourceCpuAt, highCpuSamples, resourceApprovedAt, resourceAsking) =
                (prior.resourceCpu, prior.resourceCpuAt, prior.highCpuSamples, prior.resourceApprovedAt, prior.resourceAsking);
            SynchronizationContext.SetSynchronizationContext(prior.Current);
        }
    }

    static async Task CheckWindowReady()
    {
        var prior = (Js.UiSched, config);
        Js.UiSched = TaskScheduler.Default;
        config = new Config { ownBar = true };
        CheckResourceChoice();
        CheckGestureWhenBusy();
        CheckGestureWhenBusy(route: "guard-exit");
        foreach (string route in new[] { "monitor", "direct", "park", "dock", "reveal", "rapid", "theme" })
        {
            // 每次重建独立窗口与线程，覆盖定时巡检和恢复显示先后到达的情况。
            for (int i = 0; i < (route == "monitor" ? 5 : 1); i++)
            {
                CheckBackgroundAfterDownload(false, route);
                CheckBackgroundAfterDownload(true, route);
            }
        }
        var t = new Tab { id = 1, type = "chrome", navReady = true, navActive = "selected" };
        var seen = new List<string>();
        bool switchDuringRead = false;
        bool newIntent = false;
        int scans = 0;
        object Row(string id, string url) => new { type = "page", targetId = id, url };
        var targets = new List<object> { Row("slow", "https://slow.invalid"), Row("selected", "https://done.invalid") };
        t.pipe = new Cdp(raw =>
        {
            var msg = JsonNode.Parse(raw);
            string sid = J.S(msg, "sessionId");
            object result;
            switch (J.S(msg, "method"))
            {
                case "Target.getTargets": scans++; result = new { targetInfos = targets }; break;
                case "Target.attachToTarget": result = new { sessionId = J.S(msg["params"], "targetId") }; break;
                case "Runtime.evaluate":
                    seen.Add(sid);
                    if (switchDuringRead) t.navActive = "slow";
                    if (newIntent) t.navIntent++;
                    result = new { result = new { value = sid == "selected" } };
                    break;
                default: throw new Exception("unexpected window command");
            }
            t.pipe.Receive(J.Stringify(new { id = (int)msg["id"], result }));
        });
        try
        {
            if (!await pagesPainted(t, Now, 0) || !seen.SequenceEqual(new[] { "selected" }))
                throw new Exception("后台标签挡住了已经画好的当前页，探测顺序 " + string.Join(",", seen));
            if (scans != 1) throw new Exception("同一轮重复读取标签列表");
            t.navActive = "slow";
            if (await pagesPainted(t, Now, 0)) throw new Exception("未画好的当前页提前显示");
            t.navActive = "selected";
            switchDuringRead = true;
            if (await pagesPainted(t, Now, 0)) throw new Exception("切页后的旧结果仍能解除遮罩");
            switchDuringRead = false;
            t.navActive = "selected";
            newIntent = true;
            if (await pagesPainted(t, Now, 0)) throw new Exception("下一次选择尚未完成时不能接受上一页结果");
            newIntent = false;
            t.navActive = "closed";
            if (await pagesPainted(t, Now, 0)) throw new Exception("目标消失后误用其他标签的结果");
            t.navReady = false;
            int before = scans;
            if (await pagesPainted(t, Now, 0) || scans != before) throw new Exception("顶栏定位前重复扫描了后台页面");
            t.ordinary = true;
            seen.Clear();
            if (await pagesPainted(t, Now, 0) || !seen.Contains("slow")) throw new Exception("原生顶栏无法确认当前页时放宽了保护");
            targets.RemoveAt(0);
            if (!await pagesPainted(t, Now, 0)) throw new Exception("原生顶栏已就绪仍被阻塞");
            foreach (bool embedded in new[] { false, true })
            {
                await CheckExternalRelease(hidden: false, embedded);
                await CheckExternalRelease(hidden: true, embedded);
            }
            await CheckNavClose();
        }
        finally
        {
            t.pipe.Close();
            (Js.UiSched, config) = prior;
        }
        Console.WriteLine("PASS 独立加载、当前页等待、切换、关闭和原生顶栏");
    }
}
