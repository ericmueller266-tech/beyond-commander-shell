using System.Diagnostics;
using System.Text.Json.Nodes;

namespace BeyondShell;

// 主窗口的布局恢复、WebView2 重建与退出前的数据保存。
internal static partial class Core
{
    public static bool quitting;
    static bool relaunchAfterQuit; static string pendingRestore = "";
    static List<long> uiCrashes = new();
    static bool layoutQueued;
    static bool initializingUi, recoveringUi;
    static JsTimer repaintTimer;
    static bool sizeMove, resizeDeferred;
    static void BeginResizeMode()
    {
        clearTimeout(repaintTimer);
        mainWin?.SetResizing(true);
    }

    static void FinishResizeMode()
    {
        if(sizeMove || hostGesture)return;
        mainWin?.SetResizing(false);
        if(!resizeDeferred || quitting || mainWin==null)return;
        resizeDeferred=false;
        fineTimers(!away());
        layout();
        repaint(activeTab());
    }

    static async Task createWindow()
    {
        // R56：第一次打开的大小按屏幕来定：屏幕可用区域的 75%（最大 1440×900、最小 960×640），居中
        var display = Screen.AllScreens.FirstOrDefault(screen => screen.DeviceName == config.windowDisplay) ?? Screen.PrimaryScreen;
        var wa = display?.WorkingArea ?? new Rectangle(0, 0, 1920, 1040);
        double dpiK = 1;
        var monitor = W.MonitorFromPoint(new W.POINT { x = wa.Left + wa.Width / 2, y = wa.Top + wa.Height / 2 }, 2);
        if (W.GetDpiForMonitor(monitor, 0, out var dpi, out _) == 0 && dpi > 0) dpiK = dpi / 96.0;
        int waW = (int)(wa.Width / dpiK), waH = (int)(wa.Height / dpiK);
        double startW = Math.Max(Math.Min(960, waW), Math.Min(1440, R(waW * 0.75)));
        double startH = Math.Max(Math.Min(640, waH), Math.Min(900, R(waH * 0.75)));
        if (config.windowWidthDip > 0 && config.windowHeightDip > 0)
        {
            startW = Math.Clamp(config.windowWidthDip, Math.Min(520, waW), waW);
            startH = Math.Clamp(config.windowHeightDip, Math.Min(360, waH), waH);
        }
        mainWin = new MainForm(R(startW * dpiK), R(startH * dpiK), config.theme == "dark");
        if (!string.IsNullOrEmpty(config.windowDisplay))
        {
            mainWin.StartPosition = FormStartPosition.Manual;
            mainWin.Location = new Point(
                wa.Left + Math.Clamp(R(config.windowLeftDip * dpiK), 0, Math.Max(0, wa.Width - mainWin.Width)),
                wa.Top + Math.Clamp(R(config.windowTopDip * dpiK), 0, Math.Max(0, wa.Height - mainWin.Height)));
        }
        if (config.windowMaximized) mainWin.WindowState = FormWindowState.Maximized;
        hostHwnd = mainWin.Handle;
        initWindowGroup();
        initializingUi = true;
        try { await InitUi(); }
        finally { initializingUi = false; }
        async Task InitUi()
        {
            for (int attempt = 1; ; attempt++)
            {
                try
                {
                    if (attempt == 1) await mainWin.InitWebAsync(displayArgs()); else await mainWin.RecreateWebAsync(displayArgs());
                    if (attempt > 1) log("webview2 init ok on attempt", attempt);
                    return;
                }
                catch (Exception e)
                {
                    log("webview2 init failed", attempt, e.Message);
                    // R68：上一个指挥舱的界面进程（msedgewebview2）可能还没退干净，而且用的是另一种显示方式（更新、改显示模式后重开）：
                    // 同一个数据文件夹不能同时用两种启动参数，等它退完再试两次，不行再报错
                    if (attempt < 3 && !quitting && !mainWin.IsDestroyed) { await sleep(1500 * attempt); continue; }
                    BrandDialog.Show("首页未能打开。请先用正式安装包覆盖修复指挥舱；若仍提示 WebView2 错误，再修复 Microsoft Edge WebView2 Runtime。\n\n技术信息：" + e.Message, "指挥舱启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    quitting = true; finishExit();
                    return;
                }
            }
        }
    }

    // ---- 主窗口事件（MainForm 调过来）
    public static void OnUiLoaded()
    {
        var t = activeTab(); if (t != null) t.addressEditing = false;
        navSent = "";
        try { mainWin.Send("maximized", mainWin.IsMaximized); } catch { }   // R51：界面按这个决定要不要画外圈玻璃边
        if (!mainWin.Visible && !workspaceTray.Hidden()) { W.ShowWindow(hostHwnd, W.SW.SHOWNOACTIVATE); mainWin.Visible = true; }   // ready-to-show → showInactive
        workspaceTray.Show();   // 托盘图标一启动就常驻（重复调用只刷新图标和名字）
        // R67 C#：右键菜单的小窗口提前在后台建好（WebView2 第一次建要几百毫秒，以前第一次右键要等它）
        if (!menuPrewarmed) { menuPrewarmed = true; setTimeout(() => { try { if (!quitting && mainWin != null && !mainWin.IsDestroyed && menuWin == null) ensureMenuWin(); } catch (Exception e) { log("menu prewarm", e.Message); } }, 4000); }
    }
    static bool menuPrewarmed;

    static void sendMax() { try { mainWin.Send("maximized", mainWin.IsMaximized); } catch { } }

    // R16：界面进程崩了：自动重载界面，浏览器不受影响
    public static void OnUiProcessFailed(string reason, int exitCode)
    {
        // R67 C#：界面一时没反应（WebView2 报 RenderProcessUnresponsive）：照 Electron 的 'unresponsive' 只记一笔，不重载。
        // 以前当成崩溃整页重载：电脑忙的时候界面会突然刷新一遍，开着的弹窗、填了一半的字都没了
        if (reason == "RenderProcessUnresponsive") { log("ui unresponsive"); return; }
        log("ui process gone", reason, exitCode);
        if (quitting || mainWin.IsDestroyed || initializingUi || recoveringUi) return;
        if (reason != "RenderProcessExited" && reason != "BrowserProcessExited") return;   // 只有界面本身没了才重载（照 render-process-gone）
        modalOverlay = false; overlay = appLock.Locked;  // 崩溃前开着弹窗的话，会一直以为界面盖着浏览器
        long now = Now; uiCrashes = uiCrashes.Where(x => now - x < 300000).ToList();
        recoveringUi = true;
        if (uiCrashes.Count >= 3)
        {
            var retry = BrandDialog.Show("首页在五分钟内多次退出。是否重新加载指挥舱界面？", "界面恢复",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
            if (retry != DialogResult.Yes) { recoveringUi = false; return; }
            uiCrashes.Clear();
        }
        uiCrashes.Add(now);
        setTimeout(async () =>
        {
            try
            {
                if (quitting || mainWin.IsDestroyed) return;
                log("ui reload"); hostLayoutEpoch++; awaitingHostRect = activeTab() != null; awaitingHostRectAt = Now;
                await mainWin.RecreateWebAsync(displayArgs());
            }
            catch (Exception e)
            {
                log("ui recovery failed", e.Message);
                if (!quitting && !mainWin.IsDestroyed)
                    setTimeout(() => OnUiProcessFailed("BrowserProcessExited", exitCode), 100);
            }
            finally { recoveringUi = false; }
        }, 400 * uiCrashes.Count);
    }

    // R36：before-input-event —— 在指挥舱自己的界面里按键
    public static void OnHostKey(JsonNode input)
    {
        if (input == null || J.Str(J.Get(input, "type")) != "keyDown") return;
        hostKeyAt = Now; traceHostTyping(input);
    }

    public static void OnInputLangChange(long wParam, long lParam)
    {
        if ((lParam & 0x03ff) != 4) return;
        var t = activeTab();
        nint focus = W.ForegroundFocus();
        if (t != null && t.mode == "child" && focusInsideBrowser(t, focus))
        {
            t.inputLayoutNotice = (lParam & 0xffffffffL, Now);
            queueInputModeWake(t, focus);
        }
    }

    static void rememberWindow()
    {
        if (mainWin == null || mainWin.IsDestroyed || navSaver == null || !string.IsNullOrEmpty(pendingRestore)) return;
        var normal = mainWin.WindowState == FormWindowState.Normal ? mainWin.Bounds : mainWin.RestoreBounds;
        if (normal.Width <= 0 || normal.Height <= 0) return;
        var screen = Screen.FromRectangle(normal);
        double scale = Math.Max(1, mainWin.ScaleFactor);
        config.windowDisplay = screen.DeviceName;
        config.windowLeftDip = (normal.Left - screen.WorkingArea.Left) / scale;
        config.windowTopDip = (normal.Top - screen.WorkingArea.Top) / scale;
        config.windowWidthDip = normal.Width / scale;
        config.windowHeightDip = normal.Height / scale;
        config.windowMaximized = mainWin.LastVisibleMaximized;
        saveNav();
    }

    // 拖动、改大小时这些事件一秒几十个：同一轮里只排一次 layout
    static void scheduleLayout()
    {
        if (layoutQueued) return; layoutQueued = true;
        setTimeout(() => { layoutQueued = false; layout(); }, 0);
    }

    public static void OnHostMovedOrResized(bool resized)
    {
        if (mainWin == null) return;
        if(hostGesture || sizeMove){ resizeDeferred=true; return; }
        fineTimers(!away());
        scheduleLayout();
        if (resized) { clearTimeout(repaintTimer); var current=activeTab();long epoch=selectionEpoch;repaintTimer = setTimeout(() => {if(epoch==selectionEpoch && current==activeTab())repaint(current);}, 240); }
    }

    // 标题栏或边框按下时开始遮挡，结束时统一恢复布局。
    public static void OnWillMoveOrResize() { try { if (!hostGesture) hostGestureStart(); } catch (Exception e) { log("ime lift gesture", e.Message); } }
    public static void OnEnterSizeMove() { try { sizeMove=true; BeginResizeMode(); hostGestureStart("press"); } catch (Exception e) { log("ime lift gesture", e.Message); } }
    public static void OnExitSizeMove() { try { sizeMove=false; if(hostGesture)hostGestureEnd(); else FinishResizeMode(); if (mainWin?.Visible == true) rememberWindow(); } catch { } }

    static long displayChange;
    public static void OnDisplayMetricsChanged()
    {
        long stamp=++displayChange;
        setTimeout(()=>{
            if(stamp!=displayChange||quitting||mainWin==null||mainWin.IsDestroyed)return;
            placementQueue?.Clear();windowGroup?.Cancel();
            foreach(var t in tabs){
                t.clipKey="";t.settled=false;t.lastFixV=null;
                if(!isBrowserTab(t))continue;
                t.topHAt=0;t.topCand=null;t.vpInfo=null;
                if(t.OwnsWindow&&navWanted(t)&&!t.nativeBar){
                    int h=measureTopH(t);
                    t.topH=h>0?h:null;
                }
            }
            hostLayoutEpoch++;awaitingHostRect=activeTab()!=null;awaitingHostRectAt=Now;
            push();layout();
        },150);
    }

    public static void OnMainFocus()
    {
        if (mainWin == null) return;
        mainWin.FlashFrame(false);
        var tab = activeTab(); long epoch = selectionEpoch;
        setTimeout(() =>
        {
            if (tab == null || activeTab() != tab || epoch != selectionEpoch || Now - tab.returnedFocusAt < 300) return;
            refocus();
        }, 0);
    }

    public static void OnSessionEnd() => Js.Fire(shutdown());   // Windows 关机 / 注销：不弹确认，直接收尾

    // ---- 退出
    static bool exitFinished;
    static void finishExit()
    {
        if (exitFinished) return;
        exitFinished = true;
        cardWallpaper?.Dispose();
        cardWallpaper = null;
        UnreadCard.Dismiss();
        markClosing();
        stopBrowserDragGuard();
        // R67 C#：正常退出时窗口都已经关掉了。还有没关掉的（45 秒没关完就直接退的那种）：不再收回指挥舱里跟着一起被销毁，
        // 而是放回桌面变成普通窗口（正在看的照常显示，其余最小化到任务栏），浏览器自己的数据不会因为窗口被销毁而来不及保存
        try
        {
            guardSync();
            string left = guardSnap;
            // 就在界面线程上做：子窗口改父窗口时系统可能要和指挥舱窗口打交道，放到别的线程等它会互相等住。卡死的窗口 Rescue 自己会跳过
            if (left != "") foreach (var n in Guard.Rescue(left, 500)) log("quit release", n);
        }
        catch (Exception e) { log("quit release", e.Message); }
        try { bgSaver?.restoreAll(); } catch { }   // R55：把降下来的优先级都恢复
        try { if (navDirty && string.IsNullOrEmpty(pendingRestore)) saveConfig(); } catch { }
        Log.FlushSync();
        try { File.Delete(PID_FILE); } catch { }
        bool crmSaved = flushCrm(true, shutdown: true).GetAwaiter().GetResult();
        if (!crmSaved) BrandDialog.Show("退出前最后一次保存客户跟进没写进磁盘。请检查磁盘剩余空间，以及程序目录能不能写入。" + (!string.IsNullOrEmpty(pendingRestore) ? "这次的“从备份恢复”已取消。" : ""), "客户跟进没能保存", MessageBoxButtons.OK, MessageBoxIcon.Error);
        bool patchesSaved = PatchStore.FlushAll();
        if (!patchesSaved)
        {
            log("patch shutdown flush incomplete");
            if (!string.IsNullOrEmpty(pendingRestore))
                BrandDialog.Show("翻译设置或客户跟进尚未写入磁盘，已取消恢复备份。请检查磁盘空间和目录权限后重试。", "备份没能恢复", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        if (crmSaved && patchesSaved && !string.IsNullOrEmpty(pendingRestore))
        {
            try { var r = Maint.restoreBackup(ROOT, pendingRestore); log("backup restored", pendingRestore, r.restored, "saved current as", Path.GetFileName(r.before)); }
            catch (Exception e) { log("backup restore failed", e.Message); BrandDialog.Show("这次没能从备份恢复：" + Friendly.Why(e) + "。" + (e.Message.StartsWith("恢复中断") ? "" : "\n\n现在的资料没有被改动。可以重新打开指挥舱，在“设置 → 资料与备份 → 从备份恢复…”里再试一次。"), "备份没能恢复", MessageBoxButtons.OK, MessageBoxIcon.Error); }
            Log.FlushSync();
        }
        pendingRestore = "";
        try { workspaceTray.Dispose(); } catch { }
        CrashInfo.Clear();   // 正常退出：下次打开不用查上次为什么退出
        guardFinish();
        Log.FlushSync();
        // 收尾时你又点开了指挥舱 / 装了更新 / 恢复了备份：收完重新打开。新的那个先等这个退干净（照 app.relaunch），不然撞上“只开一个”就直接退了
        if(installOnExit>0 && crmSaved && patchesSaved){
            try{
                Process.Start(new ProcessStartInfo(Paths.EXE){UseShellExecute=false,WorkingDirectory=ROOT,
                    ArgumentList={"--after-update-exit",Environment.ProcessId.ToString(),installOnExit.ToString()}})?.Dispose();
            }catch{BrandDialog.Show("更新未启动，安装包已保留。请重新打开指挥舱重试。");}
        }
        else if (relaunchAfterQuit) { try { Process.Start(new ProcessStartInfo { FileName = Paths.EXE, UseShellExecute = false, WorkingDirectory = ROOT, ArgumentList = { "--after", Environment.ProcessId.ToString() } })?.Dispose(); } catch { } }
        Environment.Exit(0);
    }

    // 正常退出只隐藏主窗并等待浏览器收尾，不保证触发 FormClosed。
    // 独立翻译页此时结束，最小化和收进托盘仍可继续使用。
    static void beginWindowShutdown()
    {
        quitting = true;
        try { googleWindow?.Close(); }
        catch (Exception e) { log("translation window close", e.GetType().Name); }
    }

    // 退出：先把窗口藏起来，关浏览器、关 ADS 环境、关 AdsPower 在后台做；最多 45 秒，到点直接退出
    static async Task shutdown(bool restoring = false)
    {
        if (BackupProtected && !restoring) return;
        if (quitting) return; StartupReady(); markClosing(); beginWindowShutdown();
        WarnCard.Dismiss();
        UnreadCard.Dismiss();
        PatchStore.FlushAll();   // R80：补丁数据马上写盘
        rememberWindow();
        workspaceTray.Dispose();
        foreach (var p in pending.ToList()) p.finishRestore?.Invoke();
        windowGroup?.SetMode("closed"); placementQueue?.Clear();
        themeCurtain?.destroy();
        abortThemePreps("quitting"); themePrep.Clear(); clearTimeout(themePrepTimer); themePrepTimer = null;   // R25
        stopBrowserDragGuard();
        hyStop();   // R38
        try { if (mainWin != null && !mainWin.IsDestroyed) mainWin.Hide(); } catch { }
        var hardStop = setTimeout(() => { log("shutdown: 45s, exit anyway"); finishExit(); }, 45000);
        static bool isAds(Tab x) => x.type == "ads";
        static bool isBit(Tab x) => x.type == "bit";
        var stoppedAds = tabs.Where(isAds).Select(t => t.userId).Concat(pending.Where(isAds).Select(p => p.userId)).ToList();
        var stoppedBit = tabs.Where(isBit).Select(t => t.bitId).Concat(pending.Where(isBit).Select(p => p.bitId)).ToList();
        bool adsStarting = adsOpening.Count != 0 || adsBoot != null;
        var opening = bitOpening.Values.Select(x => x.task).Concat(adsOpening.Values.Select(x => x.task)).ToArray();
        var openingDone = Task.WhenAll(opening.Select(task => Js.Catch(task)));
        var tabsNow = tabs.ToList(); var pendNow = pending.ToList();
        await Task.WhenAll(tabsNow.Select(CapturePinnedUrls));
        await Task.WhenAll(
            Task.WhenAll(tabsNow.Where(t => !isAds(t)).Select(t => Js.Catch(closeTab(t, false)))),   // 谷歌分身、比特环境：同时关
            Task.WhenAll(pendNow.Where(isBit).Select(p => Js.Catch(bit.close(p.bitId)))),
            Task.WhenAll(pendNow.Where(p => p.type == "chrome").Select(async p =>
            {
                if (!p.ordinary) { if (p.pipe != null) await Js.Catch(p.pipe.Send("Browser.close", new { }, 5000)); return; }
                for (int attempt = 0; p.child != null && !p.child.HasExited && attempt < 20; attempt++)
                {
                    nint hwnd = win32.mainWindowOf(p.pid, true);
                    if (hwnd != 0 && win32.pid(hwnd) == p.pid) { win32.close(hwnd); return; }
                    await sleep(150);
                }
            })),
            AdsLane());
        async Task AdsLane()
        {                                                 // ADS：嵌好的和还在打开的，排一队（接口限速）
            foreach (var t in tabsNow.Where(isAds)) await Js.Catch(closeTab(t, false));
            foreach (var p in pendNow.Where(isAds)) await Js.Catch(ads("/api/v1/browser/stop", Q(("user_id", p.userId))));
        }
        // Late launch replies close their environment without publishing a new tab.
        async Task FinishLaunches()
        {
            // The existing shutdown watchdog bounds this wait.
            await openingDone;
            if (!adsStarting) await Js.Catch(quitAds(stoppedAds), e => log("ads quit", e.Message));
        }
        await Task.WhenAll(FinishLaunches(), Js.Catch(quitBit(stoppedBit), e => log("bit quit", e.Message)));
        clearTimeout(hardStop);
        await Js.Catch(navSaver.Flush(), e => log("config idle save", e.Message));
        finishExit();
    }
}
