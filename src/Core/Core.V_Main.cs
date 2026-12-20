using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 5640~5731 行：托盘、启动（照 app.whenReady 里的顺序）
internal static partial class Core
{
    // The tray is created only when requested, before the host is hidden.
    internal static void RefreshTrayAppearance()
    {
        workspaceTray.RefreshAppearance();
        RefreshNotificationCards();
    }
    static readonly WorkspaceTray workspaceTray = new(() => mainWin, () => quitting, hideTrayMembers, () => layout(), () => Js.Fire(shutdown()), () => toast("系统托盘暂不可用，指挥舱保持打开。", "warn"));
    static void hideTrayMembers()
    {
        windowGroup?.Cancel(); placementQueue?.Clear(); pendingActivationId = null;
        finishMenu(null);
        foreach (var t in tabs)
        {
            if (!t.OwnsWindow) continue;
            if(t.type==SdType)SdMask(t);
            t.wantShown = false;
            handoffForegroundToHost(t.hwnd);
            W.ShowWindowAsync(t.hwnd, W.SW.HIDE);
        }
    }

    // R63 兼容显示模式：有的电脑（显卡驱动 / 显示器）在指挥舱显示着时整个屏幕会黑一下。打开后指挥舱自己的界面不用显卡画
    // （嵌在里面的浏览器是别的程序，不受影响）。只能在启动前定，所以改了要重启指挥舱。
    static bool COMPAT_DISPLAY;

    // R68 显示方式（指挥舱自己的界面，启动时定）：
    //   gpu          默认：和 Electron 版一样，用显卡、走 DirectComposition 直接合成
    //   compat       设置里开了兼容模式：不用显卡（--disable-gpu），最稳，但极光和毛玻璃会关掉、界面动起来慢
    //   gpu-nodcomp  程序目录里放了 display-nodcomp.on：用显卡，但不走直接合成（--disable-direct-composition）
    // build-19、20 曾把 gpu-nodcomp 当默认（想治别人电脑上“其余窗口一起黑一下”）。装上以后用户反映指挥舱变卡，
    // 卡顿记录里指挥舱自己和界面网页都不忙，嫌疑最大的就是这个画面上的改动（还没确认），build-21 先改回默认走直接合成。
    // 黑一下的电脑照旧开兼容模式；gpu-nodcomp 留着在那种电脑上对照试
    static string DISPLAY_MODE = "gpu";
    static string displayArgs() => DISPLAY_MODE switch
    {
        "compat" => "--disable-gpu --disable-gpu-compositing",
        "gpu-nodcomp" => "--disable-direct-composition",
        _ => "",
    };

    static PatchMonitor patchMonitor;
    static Mutex singleInstance;
    static EventWaitHandle showRequest;
    static EventWaitHandle closingSignal;
    const string ClosingEvent = @"Local\BeyondCommanderShell-Closing";
    static void markClosing() => closingSignal ??= new EventWaitHandle(true, EventResetMode.ManualReset, ClosingEvent);

    static bool previousInstanceClosing()
    {
        try { using var marker = EventWaitHandle.OpenExisting(ClosingEvent); return marker.WaitOne(0); }
        catch (WaitHandleCannotBeOpenedException) { return false; }
    }

    const string SdArg="--signal-desktop=";
    static string sdLaunch;
    static bool sdLaunchReady;
    static System.IO.MemoryMappedFiles.MemoryMappedFile sdRequests;
    static bool SdValidShortcut(string key)=>key!=null&&System.Text.RegularExpressions.Regex.IsMatch(key,@"\AsignalDesktop:Account[0-9]{1,10}-[A-F0-9]{16}\z");
    static void SdRequest(bool write)
    {
        try{
            if(sdRequests==null||write&&sdLaunch==null)return;
            using var mutex = new Mutex(false, @"Local\BeyondCommanderShell.SdRequests");
            try { if (!mutex.WaitOne(250)) return; }
            catch (AbandonedMutexException) { }
            try
            {
                using var view=sdRequests.CreateViewAccessor(0,128);
                if(write){
                    byte[] bytes=System.Text.Encoding.ASCII.GetBytes(sdLaunch);
                    view.WriteArray(1,bytes,0,bytes.Length);
                    view.Write(0,(byte)bytes.Length);
                }else{
                    int n=view.ReadByte(0);
                    if(n==0||n>100)return;
                    view.Write(0,(byte)0);
                    var bytes=new byte[n];
                    view.ReadArray(1,bytes,0,n);
                    var key=System.Text.Encoding.ASCII.GetString(bytes);
                    if(SdValidShortcut(key))sdLaunch=key;
                }
            }
            finally { mutex.ReleaseMutex(); }
        }catch{}
    }
    static bool claimInstance()
    {
        showRequest = new EventWaitHandle(false, EventResetMode.AutoReset, SHOW_EVENT);
        singleInstance = new Mutex(false, @"Local\BeyondCommanderShell");
        var deadline = Environment.TickCount64 + 65000;
        do
        {
            try { if (singleInstance.WaitOne(0)) return true; }
            catch (AbandonedMutexException) { return true; }
            if (!previousInstanceClosing())
            {
                SdRequest(true);
                showRequest.Set();
                return false;
            }
            try { if (singleInstance.WaitOne(300)) return true; }
            catch (AbandonedMutexException) { return true; }
        } while (Environment.TickCount64 < deadline);
        BrandDialog.Show("上一次退出还在收尾，请过几秒再打开。如果一直这样，请把程序目录里的 commander.log 发给客服。", "出海指挥舱", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return false;
    }
    const string SHOW_EVENT = @"Local\BeyondCommanderShell-Show";

    [DllImport("user32.dll")] static extern bool RegisterHotKey(nint hwnd, int id, uint mods, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(nint hwnd, int id);
    const int HOTKEY_MARK = 1;
    static void SdActivateShortcut(){
        if(!sdLaunchReady||sdLaunch==null||quitting)return;
        string key=sdLaunch;sdLaunch=null;
        if(SdProfiles?[key]==null){toast("该信号桌面端已从列表移除。","warn");return;}
        Js.Fire(SdOpen(key));
    }

    // 整台电脑多久没有键盘、鼠标操作（秒）：照 powerMonitor.getSystemIdleTime()
    static double systemIdleSeconds()
    {
        var li = new W.LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<W.LASTINPUTINFO>() };
        if (!W.GetLastInputInfo(ref li)) return 0;
        return Math.Floor(unchecked(W.GetTickCount() - li.dwTime) / 1000.0);
    }

    // R24：电脑锁屏或睡眠时自动锁上（在锁屏设置里开关）
    public static void OnSystemLock() { try { appLock?.SystemEvent("system lock"); } catch { } }
    public static void OnSuspend() { log("power suspend"); try { appLock?.SystemEvent("suspend"); } catch { } }
    public static void OnResume() { log("power resume"); stallTick = Now; }
    // R58：Ctrl+Alt+D 记下此刻（小框出现、输入法不对时按，不用点别处）
    public static void OnHotKey(int id) { if (id == HOTKEY_MARK) healthMark("hotkey"); }

    // 同一个文件夹里还有别的指挥舱在跑（旧版，或者改了名留着备用的那一份）：两个一起开会抢同一份设置、同一批浏览器资料
    static bool otherCommanderRunning()
    {
        try
        {
            uint self = (uint)Environment.ProcessId;
            string root = ROOT.TrimEnd('\\');
            foreach (var r in SaverNative.snapshot())
            {
                if (r.pid == self || !r.exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) continue;
                string img = W.ProcessImage(r.pid);
                if (string.IsNullOrEmpty(img) || !string.Equals(Path.GetDirectoryName(img)?.TrimEnd('\\'), root, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(img, Paths.EXE, StringComparison.OrdinalIgnoreCase) || isGuard(r.pid)) continue;
                // Current C# instances arbitrate through the mutex. Check only a legacy Commander executable here.
                try
                {
                    var version = System.Diagnostics.FileVersionInfo.GetVersionInfo(img);
                    if (string.Equals(version.OriginalFilename, "BeyondShell.dll", StringComparison.OrdinalIgnoreCase)) continue;
                    if (version.ProductName == "出海指挥舱" || version.FileDescription == "出海指挥舱" ||
                        string.Equals(Path.GetFileName(img), "出海指挥舱-旧版.exe", StringComparison.OrdinalIgnoreCase)) return true;
                } catch { }
            }
        }
        catch { }
        return false;
    }

    // R67 C#：守护小进程（同一个 exe 带 --guard）不算“另一个指挥舱”：它开着一个带自己进程号的名字
    static bool isGuard(uint pid)
    {
        try { if (Mutex.TryOpenExisting(Guard.MutexPrefix + pid, out var m)) { m.Dispose(); return true; } } catch { }
        return false;
    }

    // 上一个指挥舱意外退出后，它的守护进程可能还在把浏览器窗口放回桌面：等它做完（最多 10 秒），免得和这次启动恢复窗口撞在一起
    static void waitOldGuards()
    {
        try
        {
            uint self = (uint)Environment.ProcessId;
            string root = ROOT.TrimEnd('\\');
            foreach (var r in SaverNative.snapshot())
            {
                if (r.pid == self || !isGuard(r.pid)) continue;
                string img = W.ProcessImage(r.pid);
                if (img == "" || !string.Equals(Path.GetDirectoryName(img)?.TrimEnd('\\'), root, StringComparison.OrdinalIgnoreCase)) continue;
                try { using var p = System.Diagnostics.Process.GetProcessById((int)r.pid); p.WaitForExit(10000); } catch { }
            }
        }
        catch { }
    }

    static void registerIpc()
    {
        registerIpc1(); registerIpc2(); registerIpcTheme(); registerIpcMaint(); registerIpcMenu(); registerIpcAiScan(); registerIpcShortcut(); registerIpcRelease();
    }

    static bool lightStartup;
    static string LaunchRecord=>Path.Combine(ROOT,"commander.starting");
    static void BeginStartup(bool manual)
    {
        lightStartup=manual;
        try{
            int failures=0;
            if(File.Exists(LaunchRecord)&&DateTime.UtcNow-File.GetLastWriteTimeUtc(LaunchRecord)<TimeSpan.FromDays(1))
                int.TryParse(File.ReadAllText(LaunchRecord),out failures);
            lightStartup|=failures>=2;
            DurableFile.WriteText(LaunchRecord,(Math.Clamp(failures,0,10)+1).ToString());
        }catch(Exception ex){log("startup marker",ex.GetType().Name);}
    }
    static void StartupReady(){
        try{File.Delete(LaunchRecord);}catch{}
    }
    public static void Start(string[] args)
    {
        // 重新打开（装了更新、恢复了备份、改了显示模式）：先等上一个退干净
        int at = Array.IndexOf(args ?? Array.Empty<string>(), "--after");
        if (at >= 0 && at + 1 < args.Length && int.TryParse(args[at + 1], out int previous))
        {
            try { using var p = System.Diagnostics.Process.GetProcessById(previous); p.WaitForExit(20000); } catch { }
        }

        // 只开一个：已经开着就把那个叫出来（照 requestSingleInstanceLock / second-instance）
        var option=args?.FirstOrDefault(a=>a.StartsWith(SdArg,StringComparison.Ordinal));
        if(option!=null&&SdValidShortcut(option[SdArg.Length..]))sdLaunch=option[SdArg.Length..];
        try{sdRequests=System.IO.MemoryMappedFiles.MemoryMappedFile.CreateOrOpen(SHOW_EVENT+"-SD",128);}catch{}
        bool owned = false;
        void ReleaseInstance()
        {
            var mutex = Interlocked.Exchange(ref singleInstance, null);
            try { if (owned) mutex?.ReleaseMutex(); }
            finally { mutex?.Dispose(); Interlocked.Exchange(ref sdRequests, null)?.Dispose(); }
        }
        try
        {
        owned = claimInstance();
        if (!owned) return;
        if (otherCommanderRunning())
        {
            BrandDialog.Show("另一个指挥舱正在运行（多半是旧版本）。两个不能同时开，会抢同一份设置和浏览器资料：请先在右下角托盘里退出它，再打开。", "已经有一个指挥舱在运行", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        waitOldGuards();
        try { TrustedUi.Verify(Paths.UI_DIR,typeof(Core).Assembly); }
        catch(Exception e) {
            Log.Write("ui-integrity",e.GetType().Name);
            BrandDialog.Show("关键界面文件缺失、已变更或无法读取。请从正式发布页下载完整安装包覆盖安装，再重新检查。","启动已停止 · 程序文件校验失败",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return;
        }
        // 授权校验（离线，不连服务器）：没有有效授权就弹激活窗口；用户没激活就关掉 = 退出。
        // 还没配内置公钥时 License.Enabled 为 false，这一步直接放行，不影响开发和自测。
        try { if (!LicenseGate.Ensure()) return; }
        catch (Exception e)
        {
            Log.Write("license gate", e.Message);
            BrandDialog.Show("授权没能校验完成。请重新打开指挥舱；如果还是不行，请把程序目录里的 commander.log 发给客服。", "授权校验失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        // R67 C#：流畅度相关的运行时设置
        //  - 垃圾回收尽量不整段停下所有线程（界面线程不会因为回收卡一下）
        //  - 正则缓存调大：代码里直接写的正则有九十多个，默认只缓存 15 个，用一次就重新解析一次
        try { System.Runtime.GCSettings.LatencyMode = System.Runtime.GCLatencyMode.SustainedLowLatency; } catch { }
        Regex.CacheSize = 256;

        Js.Init();
        BeginStartup(args?.Contains("--light-start")==true);
        try { Maint.RecoverRestore(ROOT); initConfig(); }
        catch(Exception ex){
            Log.Write("configuration load",ex.GetType().Name);
            BrandDialog.Show("未能安全读取设置，已停止启动以保护现有资料。请检查安装目录的读写权限，以及 config.json 和 backups 中的备份。","设置恢复",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return;
        }
        if(lightStartup){comfortMode="eco";log("startup recovery","skip session restore for this launch");}
        // 指挥舱风格的系统弹窗：跟着指挥舱的主题、用指挥舱的图标
        BrandTheme.ModeSource = () => config?.theme;
        BrandTheme.Logger = m => log(m);
        try { string ico = Path.Combine(Paths.UI_DIR, "icon.ico"); if (File.Exists(ico)) BrandTheme.AppIcon = new Icon(ico); } catch { }
        try { initAppLock(); }
        catch (Exception e)
        {
            BrandDialog.Show(e.Message, "锁屏设置读不出来", MessageBoxButtons.OK, MessageBoxIcon.Error);
            ReleaseInstance();
            Environment.Exit(1); return;
        }
        Log.OnHealthDirty = () => healthDirty = true;
        COMPAT_DISPLAY = lightStartup || config.compatDisplay == true;
        DISPLAY_MODE = COMPAT_DISPLAY ? "compat" : exists(Path.Combine(ROOT, "display-nodcomp.on")) ? "gpu-nodcomp" : "gpu";
        // R55：后台省电（没在看的浏览器窗口降低优先级，照常收消息）。R56c：电脑卡死后先停掉“让出内存”，只保留降优先级
        try { bgSaver = new BackgroundSaver(a => log(a), () => { try { push(); } catch { } }, deepTrimAfterMs: long.MaxValue); log("background saver", "ready"); }
        catch (Exception e) { log("background saver unavailable", e.Message); }
        registerIpc();
        Js.Fire(Task.Run(RunRepliesPipe));

        // main.js 加载时就开始的几个循环
        startPoll();
        setInterval(healthSample, 5000);
        setTimeout(() => Js.Fire(checkGpuResets()), 60000); setInterval(() => Js.Fire(checkGpuResets()), 600000);
        setInterval(() => Js.Fire(Js.Catch(trHealthTick())), 20000);

        // 第二次打开：把已经开着的叫出来；正在退出的话，退完再重新打开
        var show = showRequest;
        var listener = new Thread(() =>
        {
            while (true)
            {
                try { show.WaitOne(); } catch { return; }
                Js.Post(() => { if (quitting) { relaunchAfterQuit = true; return; } if (!workspaceTray.Restore()) pendingShowRequest = true; SdRequest(false); SdActivateShortcut(); });
            }
        }) { IsBackground = true, Name = "second-instance" };
        listener.Start();

        Log.MainLoaded = true;   // 到这里 main.js 加载完了：之后漏掉的错误只记日志
        Js.Post(() => Js.Fire(WhenReady()));
        Application.Run();
        }
        finally { ReleaseInstance(); }
    }

    static bool pendingShowRequest;

    static async Task WhenReady()
    {
        try { Directory.CreateDirectory(Path.GetDirectoryName(PID_FILE)); File.WriteAllText(PID_FILE, Environment.ProcessId.ToString()); } catch { }
        log("build", BUILD, buildRun()); log("display", DISPLAY_MODE == "compat" ? "compat (no gpu)" : DISPLAY_MODE == "gpu-nodcomp" ? "gpu (no dcomp)" : "gpu");
        // R67 C#：上次不是正常退出的：记下来，并从 Windows 事件日志里把上次的崩溃 / 卡死记录抄进日志（后台查，不拖慢启动）
        string previous = CrashInfo.Previous();
        CrashInfo.Mark($"pid {Environment.ProcessId} started {Js.IsoNow()} build {BUILD} {buildRun()}");
        if (previous != null)
        {
            log("previous run ended unexpectedly", previous);
            var since = CrashInfo.StartedAt(previous);
            Js.Fire(Task.Run(() =>
            {
                var found = CrashInfo.Events(since);
                if (found.Count == 0) Log.Write("previous run crash record", "none in the Windows event log (ended by task manager / power loss / Windows shutdown?)");
                foreach (var line in found) Log.Write("previous run crash record", line);
            }));
        }
        log("path check", "root " + (Paths.NON_ASCII.IsMatch(ROOT) ? "cn" : "ascii"), "temp " + (Paths.NON_ASCII.IsMatch(Environment.GetEnvironmentVariable("TEMP") ?? "") ? "cn" : "ascii"));
        // R25：主线程卡住检测（只记日志）：每秒醒一次，醒晚了 2 秒以上记一笔（电脑睡眠醒来也会晚，旁边会有 power suspend / resume）
        // Offline activation and the pre-start review intentionally wait for user input.
        stallTick=Now;
        setInterval(() =>
        {
            long now = Now, late = now - stallTick - 1000; stallTick = now;
            if (late >= 2000 && !quitting) log("main thread stall", late, "ms", "longest measured native", lastNative != "" ? lastNative : "-", longestNativeMs, "ms", "windows", tabs.Count, "pending", pending.Count);
            lastNative = ""; longestNativeMs = 0;
        }, 1000);
        setInterval(() => { try { appLock.Idle(systemIdleSeconds()); } catch { } }, 15000);   // R24：离开电脑一会儿自动锁上
        setInterval(() => Perf.Flush(10), 10000);   // 卡顿记录：有慢的才写日志（见 Perf.cs）
        traceStartupForeground();
        Js.Fire(CleanUpdateCache());
        try { await createWindow(); if (quitting) return; if (pendingShowRequest) { pendingShowRequest = false; workspaceTray.Restore(); } }
        catch (Exception e)
        {   // 主窗口都建不起来：不留一个看不见的进程在后台
            log("create window failed", e.ToString());
            Log.FlushSync();
            BrandDialog.Show("指挥舱窗口没能打开。请再打开一次；如果还是不行，请把程序目录里的 commander.log 发给客服。\n\n技术信息：" + e.Message, "窗口没能打开", MessageBoxButtons.OK, MessageBoxIcon.Error);
            quitting = true; finishExit(); return;
        }
        try { bool ok = RegisterHotKey(hostHwnd, HOTKEY_MARK, 0x0001 /* ALT */ | 0x0002 /* CONTROL */ | 0x4000 /* NOREPEAT */, 'D'); log("health hotkey", ok ? "ok" : "taken"); } catch { }
        setTimeout(()=>{if(!quitting&&mainWin!=null&&!mainWin.IsDestroyed&&hostRect!=null)StartupReady();},45000);
        startBrowserDragGuard();
        setInterval(() => { if (!quitting) guardSync(); }, 500);   // R67 C#：窗口清单交给守护进程
        setInterval(() => { if (!quitting) Js.Fire(Js.Catch(refreshSignalHealth())); }, 10000);
        setInterval(() => Js.Fire(pollUnread()), 3000);
        setInterval(() => {if(!away()&&!quitting)Js.Fire(navTick());}, 1000);   // R42：自己的顶栏（只读当前显示的那个浏览器）
        // R80：补丁由指挥舱直接注入网页：体检看聊天网页是否都注入好、中文发送保护在不在
        patchMonitor = new PatchMonitor(
            inspector: inspectPatch,
            isCurrent: t => !quitting && tabs.Contains(t),
            changed: (t, status, alert) =>
            {
                // 补丁状态每次变化记一行（只记浏览器类型和状态，不记网址 / 聊天内容），方便从日志查“补丁加载失败”
                log("patch status", t.type, t.patchHealth ?? "-", "->", status);
                // 有问题时顺便记下内核版本
                if (status is "partial" && navConn(t) is Cdp vc) Js.Fire(Js.Catch(logKernel(vc, t.type)));
                t.patchHealth = status;
                push();
                if (!string.IsNullOrEmpty(alert)) toast($"「{t.name}」{alert}", status == "ready" ? "ok" : "warn");
            },
            // R64：没在看的窗口，冻结 / 深度静默的先不查（查一次会把补丁后台叫醒）；确认正常过的、在后台的 5 分钟查一次
            shown: t => !away() && activeTab() == t,
            sleeping: t => t.frozen || (bgSaver != null && bgSaver.levelOf(t.windowPid) == "deep"));
        // R64：启动恢复那一阵先不查补丁、不同步客户跟进（每个都要连进浏览器），等窗口都开好了再查
        setInterval(() => { if (!quitting && !restoringSession) Js.Fire(patchMonitor.tick(tabs)); }, 4000);
        setTimeout(() => Js.Fire(crmSyncTick()), 8000); setInterval(() => { if (!restoringSession) Js.Fire(crmSyncTick()); }, 15000);   // R48：客户跟进跨浏览器同步
        // R55：每 10 秒看一次哪些浏览器窗口在后台：切走 15 秒后降低优先级（常用的不降；深度静默的再低一档）
        setInterval(() =>
        {
            if (bgSaver == null || quitting) return;
            try { bgSaver.setEnabled(config.bgSaver != false, tabs); bgSaver.tick(tabs, away() ? null : activeTab(), config.bgModes ?? new Dictionary<string, string>()); }
            catch (Exception e) { log("background saver", e.Message); }
        }, 10000);
        setTimeout(() => Js.Fire(Js.Catch(resourceTick())), 15000); setInterval(() => Js.Fire(Js.Catch(resourceTick())), 30000);   // R60：资源优化
        setTimeout(autoBackup, 20000); setInterval(autoBackup, 6 * 3600000);   // R51：每天自动备份
        // 本机敏感数据加密：旧版留下的明文（补丁数据、crm-hub.json、最近 7 天的备份）改成 DPAPI 加密（见 SecureFile）。
        // 只在界面线程取活跃工作区状态。备份目录的迁移与备份、恢复共用互斥锁。
        setTimeout(async () =>
        {
            if (quitting) return;
            try
            {
                int live = PatchStore.EncryptLegacyFiles();
                crmHub(); flushCrm(true);
                int old = await Task.Run(() => Maint.encryptLegacyBackups(ROOT));
                if (live + old > 0) log("local data encrypted", "patch-data", live, "backups", old);
            }
            catch (Exception e) { log("local data encrypt failed", e.Message); }
        }, 30000);
        // AdsPower 仅在用户点击环境或设置时启动，避免重启时弹出登录窗口。
        // R65：谷歌分身只要找到 Chrome 就开始恢复，不再等 ADS / 比特的接口检测和环境列表；ADS / 比特那两条线在 restoreSession 里自己等检测做完。
        enginesReady = Js.Catch(refreshEngines(), e => log("refresh", e.ToString()));
        try { if (string.IsNullOrEmpty(engines.chrome)) engines.chrome = await findChrome(); } catch (Exception e) { log("find chrome", e.Message); }
        // 等界面把显示区域的位置报上来，再恢复上次的窗口
        for (int i = 0; i < 50 && !quitting && hostRect == null; i++) await sleep(100);
        if (quitting) return;
        sdLaunchReady=true;
        if(lightStartup){SdActivateShortcut();return;}
        restoringSession = true;
        var restoring = Restore();
        async Task Restore()
        {
            try { await restoreSession(); await SdLaunchSelected(); }
            catch (Exception e) { log("restore", e.ToString()); }
            finally { restoringSession = false; hyRestorePriority(); kickThemePrep(400); }
        }
        SdActivateShortcut();
        scheduleAdsStartup(restoring);
        scheduleBitStartup(restoring);
    }
}
