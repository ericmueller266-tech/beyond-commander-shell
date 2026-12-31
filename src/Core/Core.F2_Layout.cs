using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static void activate(Tab t, int tries = 0, long? fromIn = null)
    {
        long from = fromIn ?? Now;
        if (tooDeep("activate", () => activate(t, tries, from))) return;   // R68 C#
        // 切回时记录激活需求。输入法组词、编辑宿主控件或前台已交给其他应用时不能强抢焦点。
        if (composingInPage(t)) return;
        if (t != null && tries == 0) t.needActivation = true;
        if (t != null && tries == 0) { try { bgSaver?.wake(t); } catch { } if (t.frozen) Js.Fire(setFrozen(t, false)); }   // R55 / R60
        navSoon(80);
        if (t == null || !t.OwnsWindow || activeTab()!=t || hostGesture || away() || t.addressEditing || t.shellEditing || overlay || themeSyncBusy) return;
        nint fg = W.GetForegroundWindow();
        if (fg == 0 || (fg != hostHwnd && !tabs.Any(x => x.hwnd == fg && x.OwnsWindow))) return;
        if (t.lifted) { if (fg != t.hwnd && !t.liftBusy) W.SetForegroundWindow(t.hwnd); return; }   // R59：浮起来的直接让它当前台窗口
        if (t.mode != "dock")
        {
            var intent = t.pagePointer;
            if (intent != null && intent.focus != 0 && intent.epoch == selectionEpoch && intent.target == t.navActive &&
                W.ForegroundFocus() == intent.focus && focusInsideBrowser(t, intent.focus) &&
                (win32.inputTarget(t, intent.focus) is nint it && it != 0 ? it : intent.focus) == intent.focus) return;
            // 给焦点前要等目标窗口响应。繁忙时只做有限次延迟重试，防止旧请求打断后续输入。
            string target = t.navActive; long pickedAt = t.pickedAt;
            nint beforeProbe = W.ForegroundFocus();
            if (!responsive(t.hwnd, 40)) { if (tries < 12) setTimeout(() => { if (activeTab() == t && t.navActive == target && t.pickedAt == pickedAt && hostKeyAt < from) activate(t, tries + 1, from); }, 150); return; }
            if (W.GetForegroundWindow() != fg || W.ForegroundFocus()!=beforeProbe || composingInPage(t) || activeTab()!=t || t.shellEditing || t.addressEditing || t.liftBusy) return;
            long focusStart = Now;
            timedNative("focus", () =>
            {
                var saved = t.editorFocusV;
                if (saved != null && saved.Value.target == t.navActive && saved.Value.hwnd != t.hwnd && W.IsWindow(saved.Value.hwnd) &&
                    W.IsWindowVisible(saved.Value.hwnd) && W.IsChild(t.hwnd, saved.Value.hwnd) && win32.pid(saved.Value.hwnd) == saved.Value.pid &&
                    !focusInsideBrowser(t, W.ForegroundFocus()))
                {
                    nint it2 = win32.inputTarget(t, saved.Value.hwnd);
                    W.SetFocus(it2 != 0 ? it2 : saved.Value.hwnd);
                }
                else win32.focus(t.hwnd);
            });
            if (Now - focusStart >= 100)
            {
                // 浏览器正忙已经占了一阵：先让排着的点击 / 输入处理完，再做输入法握手
                long epoch = selectionEpoch;
                clearTimeout(t.inputWakeTimer);
                t.inputWakeTimer = setTimeout(() =>
                {
                    if (activeTab() == t && selectionEpoch == epoch && t.navActive == target && hostKeyAt < from && !t.addressEditing && !t.shellEditing) ensureInputWake(t, "focus");
                }, 16);
                return;
            }
            ensureInputWake(t, "focus");   // R31 / R35
            return;
        }
        if (fg == t.hwnd) return;
        if (fg == hostHwnd || tabs.Any(x => x.hwnd == fg)) W.SetForegroundWindow(t.hwnd);
    }

    static bool away() => mainWin == null || mainWin.IsDestroyed || mainWin.IsMinimized || !mainWin.Visible;
    static bool minimizedOnly() => mainWin != null && !mainWin.IsDestroyed && mainWin.Visible && mainWin.IsMinimized && !workspaceTray.Hidden();

    // R67 C#：计时器精度。Windows 默认 15.6 毫秒一跳（setTimeout(16) 实际 31 毫秒、0.05 秒的维护循环实际 0.0625 秒）；
    // Electron（Chromium）在前台时用 1 毫秒。指挥舱显示着时也用 1 毫秒，最小化 / 收到托盘时还给系统
    [System.Runtime.InteropServices.DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
    [System.Runtime.InteropServices.DllImport("winmm.dll")] static extern uint timeEndPeriod(uint ms);
    static bool fineTimerOn;
    static void fineTimers(bool on)
    {
        if (on == fineTimerOn) return;
        fineTimerOn = on;
        try { if (on) timeBeginPeriod(1); else timeEndPeriod(1); } catch { }
    }

    // 只让正在显示的那一个挂在指挥舱下面，其它的停放成隐藏的独立窗口（共用输入队列会互相拖慢）
    static long parkProbeUntil;
    static void parkTab(Tab x)
    {
        if (x == null || !x.OwnsWindow) return;
        // R59g：独立窗口不用停放：藏起来就行
        if (x.lifted)
        {
            if (!x.hideAfterSwitch && W.IsWindowVisible(x.hwnd)) hideOwnedWindow(x);
            x.parkPending = false;
            return;
        }
        if (x == null || x.deferred || x.mode != "child" || x.parked || !W.IsWindow(x.hwnd)) return;
        // R16：正忙的先不停放，由维护循环稍后补上
        long now = Now;
        bool busy = now < x.parkRetryAt || now < parkProbeUntil;
        if (!busy && !responsive(x.hwnd, 25))
        {
            busy = true; x.parkRetryAt = Now + 500; parkProbeUntil = Now + 250;
            if (!x.parkLogged) { x.parkLogged = true; log("park waits: window busy", x.type); }
        }
        if (busy) { x.parkPending = true; return; }
        try { timedNative("park", () => win32.park(x.hwnd)); x.pagePointer = null; x.parked = true; x.parkPending = false; x.parkLogged = false; x.parkRetryAt = 0; x.settled = false; }
        catch (Exception e) { x.parkRetryAt = Now + 1000; log("park", e.Message); }
    }

    // R14：点了就显示；浏览器正忙时仍不去动它：维护循环会在它缓过来后自动再放一次
    static void unparkTab(Tab x)
    {
        if (x != null && (x.deferred || x.parked) && W.IsWindow(x.hwnd) && !readyFor(x))
        {
            if (!x.hungLogged) { x.hungLogged = true; log(W.IsHungAppWindow(x.hwnd) ? "unpark waits: window not responding" : "unpark waits: window busy", x.type); }
            return;
        }
        if (x != null) x.hungLogged = false;
        if (x != null && x.deferred)
        {
            if (!W.IsWindow(x.hwnd) || W.IsHungAppWindow(x.hwnd)) return;
            if (x.mode == "dock") win32.dock(x.hwnd, hostHwnd); else timedNative("embed", () => win32.embed(x.hwnd, hostHwnd, topInset(x)));
            x.deferred = false; x.clipKey = "";
        }
        if (x == null || !x.parked || !W.IsWindow(x.hwnd) || W.IsHungAppWindow(x.hwnd)) return;
        try { timedNative("embed", () => win32.embed(x.hwnd, hostHwnd, topInset(x))); x.parked = false; x.clipKey = ""; }
        catch (Exception e) { log("unpark", e.Message); throw; }
    }

    // R16：浏览器能不能马上回应：先发一个空消息问一下，几十毫秒内没回就先不碰它
    static bool responsive(nint hwnd, int ms = 40)
    {
        if (W.IsHungAppWindow(hwnd)) return false;
        try { return W.SendMessageTimeoutW(hwnd, W.WM_NULL, 0, 0, W.SMTO_ABORTIFHUNG, (uint)ms, out _) != 0; }
        catch { return true; }
    }

    // R25：改别的程序窗口的样式、父窗口、给它焦点，都要等那个窗口处理完消息才返回：做了超过 0.15 秒的记一笔
    static string lastNative = ""; static long longestNativeMs; static long stallTick = Js.Now;
    static T timedNative<T>(string label, Func<T> fn)
    {
        long t0 = Now;
        try { return fn(); }
        finally
        {
            long ms = Now - t0;
            if (ms > longestNativeMs) { lastNative = label; longestNativeMs = ms; }
            if (ms >= 150) log("slow native", label, ms, "ms");
        }
    }
    static void timedNative(string label, Action fn) => timedNative<bool>(label, () => { fn(); return true; });

    // 单次窗口探测是有时限的同步调用，两次探测之间异步等待，避免持续占用界面线程。
    static async Task<bool> untilResponsive(nint hwnd, int ms)
    {
        long until = Now + ms;
        for (; ; )
        {
            if (!W.IsWindow(hwnd)) return false;
            if (responsive(hwnd, 50)) return true;
            if (Now >= until) return false;
            await sleep(150);
        }
    }

    // “不抢焦点”标记（WS_EX_NOACTIVATE）放开时窗口正忙：记下来，维护循环里每 0.4 秒再试
    static readonly Dictionary<nint, uint> noActivateLater = new();
    static readonly List<nint> noActivateOrder = new();
    static void noActSet(nint h, uint pid) { if (!noActivateLater.ContainsKey(h)) noActivateOrder.Add(h); noActivateLater[h] = pid; }
    static void noActDel(nint h) { noActivateLater.Remove(h); noActivateOrder.Remove(h); }

    static bool clearNoActivate(nint hwnd, uint pid)
    {
        if (!W.IsWindow(hwnd) || win32.pid(hwnd) != pid || (win32.exstyle(hwnd) & WS_EX_NOACTIVATE) == 0) { noActDel(hwnd); return true; }
        if (!responsive(hwnd, 20)) { noActSet(hwnd, pid); return false; }
        noActDel(hwnd);
        timedNative("clear noactivate", () => W.SetExStyle(hwnd, win32.exstyle(hwnd) & ~WS_EX_NOACTIVATE));
        return true;
    }
    static long noActivateRetryAt;
    // 兜底：正在看的浏览器不在切主题，却还带着“不可激活”标记 —— 清掉并记日志
    static long stuckCheckAt;
    static void checkStuckNoActivate()
    {
        if (themeSyncBusy || overlay || Now < stuckCheckAt) return;
        stuckCheckAt = Now + 500;
        var t = activeTab();
        if (t == null || t.hwnd == 0 || !(t.type is "chrome" or "ads" or "bit") || !W.IsWindow(t.hwnd) || !W.IsWindowVisible(t.hwnd)) return;
        if ((win32.exstyle(t.hwnd) & WS_EX_NOACTIVATE) == 0) return;
        uint pid = win32.pid(t.hwnd);
        themeActivationGuards.Remove(t.hwnd);
        if (clearNoActivate(t.hwnd, pid)) log("stuck noactivate cleared", t.type, t.name);
    }
    static void retryNoActivate()
    {
        if (noActivateLater.Count == 0 || Now < noActivateRetryAt) return;
        noActivateRetryAt = Now + 400;
        // 失败的排到后面，一个卡住的环境不会饿死别的；一轮最多问 3 个
        foreach (var hwnd in noActivateOrder.Take(3).ToList())
        {
            uint pid = noActivateLater[hwnd];
            noActDel(hwnd);
            clearNoActivate(hwnd, pid);
        }
    }
    // 加“不抢焦点”标记。返回 null：窗口正忙，没加；否则返回要记下的原状态
    static (uint pid, bool had)? setNoActivate(nint hwnd)
    {
        if (noActivateLater.TryGetValue(hwnd, out uint previousPid))
        {
            noActDel(hwnd);
            if (win32.pid(hwnd) == previousPid && (win32.exstyle(hwnd) & WS_EX_NOACTIVATE) != 0) return (previousPid, false);
        }
        if (!responsive(hwnd, 20)) return null;
        long ex = win32.exstyle(hwnd); bool had = (ex & WS_EX_NOACTIVATE) != 0;
        if (!had) timedNative("set noactivate", () => W.SetExStyle(hwnd, ex | WS_EX_NOACTIVATE));
        return (win32.pid(hwnd), had);
    }

    // 没回应的窗口：隔一会儿再问（0.25 秒，再不行 0.5 秒）
    static void busyBackoff(Tab x) { x.busyTries = Math.Min(x.busyTries + 1, 2); x.busyUntil = Now + 250 * x.busyTries; }
    static bool readyFor(Tab x, int ms = 40)
    {
        if (Now < x.busyUntil) return false;
        if (responsive(x.hwnd, ms)) { x.busyTries = 0; x.busyUntil = 0; return true; }
        busyBackoff(x); return false;
    }

    // R68 C#：layout 里面又（经别的函数）当场调回 layout：正常最多套一两层。套到 6 层就是兜不住的循环了：
    // 不再往里套，记一笔（带调用链），16 毫秒后再摆一次；栈快用完时（tooDeep）也一样
    static int layoutDepth; static bool layoutRetryQueued; static long layoutNestLogAt;
    static void layout()
    {
        if (layoutDepth >= 6 || tooDeep("layout", null))
        {
            if (Now - layoutNestLogAt > 10000)
            {
                layoutNestLogAt = Now;
                string chain = "";
                try { chain = string.Join(" < ", new System.Diagnostics.StackTrace(1, false).GetFrames().Take(16).Select(f => f.GetMethod()?.Name ?? "?")); } catch { }
                log("layout re-entered", layoutDepth, chain);
            }
            if (!layoutRetryQueued) { layoutRetryQueued = true; setTimeout(() => { layoutRetryQueued = false; layout(); }, 16); }
            return;
        }
        layoutDepth++;
        try { layoutCore(); }
        finally { layoutDepth--; }
    }

    static void layoutCore()
    {
        // 切主题期间由主题事务管显示，改大小 / 状态的消息不能把窗口重新嵌回或停放
        if (themeSyncBusy) return;
        var t = activeTab();
        // 后台窗口已经藏好的不再重复发“隐藏”
        foreach (var x in tabs) if (x != t)
            {
                // R59h：切窗口时，上一个（独立窗口）先别藏：等新窗口真的画出来再藏
                if (x.lifted && t != null && !overlay && !away() && W.IsWindowVisible(x.hwnd)) { if (!x.hideAfterSwitch) { x.hideAfterSwitch = true; x.hideAfterSwitchAt = Now; } x.wantShown = false; }
                else if (x.wantShown != false || W.IsWindowVisible(x.hwnd)) showTab(x, false);
                if (!x.parked && !x.deferred && x.mode == "child") x.parkPending = true;
            }
        if (t == null || overlay || away() || awaitingHostRect)
        {
            // R67 C#：只是最小化（不是收到托盘）：正在看的浏览器不去藏它——子窗口本来就跟着指挥舱看不见，独立窗口由系统跟着藏、跟着回来。
            // 以前这里把它藏掉，还原时指挥舱先出来、浏览器要等重新摆一遍才露出来（一闪空白）
            if (t != null && !(minimizedOnly() && !overlay && !awaitingHostRect)) showTab(t, false);
            if (overlay) { coverWithUi(); coverWatch(true); }   // 弹窗盖着：界面层排到浏览器上面，浏览器自己冒出来也挡不住弹窗
            return;
        }
        // R59i：拖动期间这里不碰它，松手后统一摆好、显示
        if (hostGesture && t.gestureHidden) return;
        var r = targetRect(t); if (r == null) return;
        try { unparkTab(t); }
        catch (Exception e) { showTab(t, false); if (activeId == t.id) activeId = null; log("embed failed", t.type, t.hwnd, e.Message); toast(e.Message, "warn"); push(); return; }
        if (t.deferred || t.parked) return;
        if (topGate(t)) return;   // R45：先量好原生顶栏多高再显示
        if (held(t) && (t.wantShown != true || !W.IsWindowVisible(t.hwnd))) return;   // 等网页好了再露出来（Core.F4_Hold.cs），显示区先放加载动画
        bool reveal = t.wantShown != true || t.clipKey=="sd-hidden" || t.pendingReveal || !W.IsWindowVisible(t.hwnd) || pendingActivationId == t.id;
        placeTab(t, r, reveal);
    }

    static string rcJson(W.RECT rc) => $"{{\"left\":{rc.left},\"top\":{rc.top},\"right\":{rc.right},\"bottom\":{rc.bottom}}}";
    static string rJson(Rc r) => $"{{\"x\":{r.x},\"y\":{r.y},\"w\":{r.w},\"h\":{r.h}}}";

    // 有的程序有最小窗口尺寸：只保留诊断
    static void checkSize(Tab t, Rc r)
    {
        W.GetWindowRect(t.hwnd, out var rc);
        bool tooBig = (rc.right - rc.left) > r.w + t.inL + t.inR + 4 || (rc.bottom - rc.top) > r.h + topInset(t) + t.inB + 4;
        if (tooBig == t.tooBig) return;
        t.tooBig = tooBig; log("size", t.type, rcJson(rc), rJson(r));
    }

    // 停靠的窗口被拖离就立刻拉回
    static void keepDocked(Tab t)
    {
        if (sdChanging.Contains(t.key) || hostGesture || awaitingHostRect || t.pendingReveal || activeTab()!=t || !t.OwnsWindow || away() || overlay || themeSyncBusy) return;
        if (glassAlpha!=t.glassAlpha) ApplyGlass(t);
        var want = targetRect(t); if (want == null) return;
        if (!W.IsWindowVisible(t.hwnd))
        {
            // 程序自己把窗口藏起来了（比如在 AdsPower 里点了关闭 → 缩到托盘）：从指挥舱拿掉
            if (t.type is "adsui" or "capture") { if (t.hiddenSince == null || t.hiddenSince == 0) t.hiddenSince = Now; if (Now - t.hiddenSince > 800) dropHidden(t); return; }
            placeTab(t, want, true); return;
        }
        t.hiddenSince = 0;
        if (W.IsIconic(t.hwnd) || W.IsZoomed(t.hwnd)) { W.ShowWindow(t.hwnd, W.SW.SHOWNOACTIVATE); placeTab(t, want); return; }
        W.GetWindowRect(t.hwnd, out var rc);
        int w = rc.right - rc.left, h = rc.bottom - rc.top;
        var originalTarget=want;
        if(t.type==SdType){
            var visible=want;
            want=embedFrame(t,visible);
            topClip(t,want.w,want.h,topInset(t));
        }
        bool off = Math.Abs(rc.left - want.x) > 2 || Math.Abs(rc.top - want.y) > 2 || w < want.w - 2 || h < want.h - 2 || ((w > want.w + 2 || h > want.h + 2) && !t.tooBig);
        if (!off) { t.settled = true; return; }
        if (isFullscreen(t.hwnd, rc)) return;   // 网页全屏不拦
        // 位置对、只是大小差几个像素：同一个目标 1.5 秒内只摆一次
        bool posOk = Math.Abs(rc.left - want.x) <= 2 && Math.Abs(rc.top - want.y) <= 2;
        string key = $"{want.x},{want.y},{want.w},{want.h}";
        if (posOk && t.lastFixV != null && t.lastFixV.Value.key == key && Now - t.lastFixV.Value.at < 1500) return;
        if (posOk && t.lastFixV != null && t.lastFixV.Value.key == key && !t.sizeLogged) { t.sizeLogged = true; log("size settle", t.type, rcJson(rc), key); }
        t.lastFixV = (key, Now);
        placeTab(t, originalTarget);
    }

    // 让停靠窗口按现在的大小整块重画：先小 1 像素、再改回来
    static void repaint(Tab t)
    {
        if (t == null || t.mode != "dock" || !t.OwnsWindow || activeTab()!=t || away() || overlay || themeSyncBusy || awaitingHostRect) return;
        var handle=t.hwnd; var epoch=selectionEpoch;
        var r = targetRect(t); if (r == null) return;
        if(hostGesture || !W.IsWindowVisible(handle) || W.IsIconic(handle))return;
        // 避免先把窗口缩小一像素。切换时取消延迟回调也不会留下白边。
        W.InvalidateRect(handle,0,false);
        setTimeout(() => {
            if(hostGesture || epoch!=selectionEpoch || t.hwnd!=handle || !t.OwnsWindow || activeTab()!=t || away() || overlay || themeSyncBusy || awaitingHostRect)return;
            var current=targetRect(t);if(current==null)return;
            placeTab(t,current);t.lastFixV=($"{current.x},{current.y},{current.w},{current.h}",Now);
        }, 40);
    }

    // 子窗口被拖离原位、被最大化/最小化：放回显示区
    static void keepEmbedded(Tab t)
    {
        if (hostGesture || !t.OwnsWindow || activeTab()!=t || away() || overlay || themeSyncBusy) return;
        if (glassAlpha!=t.glassAlpha) ApplyGlass(t);
        if (t.lifted) { keepLifted(t); return; }   // R59
        if (t.liftBusy || t.gestureHidden) return;
        if (awaitingHostRect || t.pendingReveal) return;
        if(t.type==SdType){
            if(t.signalRecovering||sdChanging.Contains(t.key))return;
            if(t.wantShown==true&&(!W.IsWindowVisible(t.hwnd)||W.IsIconic(t.hwnd))){
                Js.Fire(SdRecoverTray(t));return;
            }
        }
        if (t.type is "chrome" or "ads" or "bit" or SdType && !t.deferred && !t.parked &&
            (W.GetParent(t.hwnd) != hostHwnd || (win32.style(t.hwnd) & WS_CHILD) == 0) && readyFor(t))
        {
            try { win32.embed(t.hwnd, hostHwnd, topInset(t)); t.clipKey = ""; t.settled = false; log("embed repaired", t.type, t.hwnd); }
            catch (Exception e) { showTab(t, false); if (activeId == t.id) activeId = null; log("embed repair failed", t.type, t.hwnd, e.Message); toast(e.Message, "warn"); push(); return; }
        }
        var r = physicalRect(); if (r == null) return;
        if (!W.IsWindowVisible(t.hwnd))
        {
            if (t.type is "adsui" or "capture") { if (t.hiddenSince == null || t.hiddenSince == 0) t.hiddenSince = Now; if (Now - t.hiddenSince > 800) dropHidden(t); return; }
            placeTab(t, r, true); return;
        }
        t.hiddenSince = 0;
        if (W.IsIconic(t.hwnd) || W.IsZoomed(t.hwnd))
        {
            // 浏览器被最大化（双击了标签栏空白处）→ 最大化 / 还原整个指挥舱；被最小化 → 最小化指挥舱
            bool zoomed = W.IsZoomed(t.hwnd), iconic = W.IsIconic(t.hwnd);
            W.ShowWindow(t.hwnd, W.SW.SHOWNOACTIVATE); placeTab(t, r);
            if (zoomed && clipWanted(t)) { if (mainWin.IsMaximized) mainWin.Unmaximize(); else mainWin.Maximize(); }
            else if (iconic && clipWanted(t) && t.nativeMinEpoch == selectionEpoch && Now < t.nativeMinUntil)
            {
                t.nativeMinUntil = 0; log("host minimize from browser caption"); mainWin.Minimize();
            }
            return;
        }
        var o = new W.POINT(); W.ClientToScreen(hostHwnd, ref o);
        W.GetWindowRect(t.hwnd, out var rc);
        int x = rc.left - o.x, y = rc.top - o.y, w = rc.right - rc.left, h = rc.bottom - rc.top;
        if (isFullscreen(t.hwnd, rc)) return;   // 网页全屏铺满显示器：不拉回
        if (refreshTopH(t)) { placeTab(t, r); return; }   // R42：网页内容区的位置变了：重新摆
        var want = embedFrame(t, r);
        if (Math.Abs(x - want.x) > 1 || Math.Abs(y - want.y) > 1 || w < want.w - 1 || h < want.h - 1) { placeTab(t, r); return; }
        if(isBrowserTab(t)&&clipWanted(t)&&(w> want.w||h> want.h)){
            // Chromium enforces a minimum size. Clip to the requested viewport instead of fighting it.
            topClip(t,want.w,want.h,topInset(t));return;
        }
        // R19：左边框剪掉了没有（浏览器偶尔会自己把窗口区域重置掉）：没剪就当场补上
        if (t.type == SdType || (t.inL != 0 || t.inR != 0 || t.inB != 0 || topInset(t) != 0) && clipWanted(t)) clip(t, rc);
        t.settled = true;
    }

    static bool isFullscreen(nint hwnd, W.RECT rc)
    {
        var mi = new W.MONITORINFO { cbSize = (uint)System.Runtime.InteropServices.Marshal.SizeOf<W.MONITORINFO>() };
        if (!W.GetMonitorInfoW(W.MonitorFromWindow(hwnd, 2), ref mi)) return false;
        var m = mi.rcMonitor;
        return rc.left <= m.left && rc.top <= m.top && rc.right >= m.right && rc.bottom >= m.bottom;
    }

    static void dropHidden(Tab t)
    {
        // 后续维护轮次会重试。先确认窗口能处理消息，再解除接管并同步恢复样式。
        if (t.OwnsWindow && !responsive(t.hwnd, 30)) return;
        if (activeId == t.id) windowGroup?.Cancel();
        placementQueue?.Remove(t.hwnd);
        int i = tabs.IndexOf(t); if (i < 0) return;
        tabs.RemoveAt(i);
        if (activeId == t.id) activeId = null;
        try
        {
            if (t.OwnsWindow)
            {
                if (t.mode == "dock") W.SetOwner(t.hwnd, 0); else W.SetParent(t.hwnd, 0);
                W.SetStyle(t.hwnd, win32.savedStyle(t.style, t.hwnd));
                W.SetExStyle(t.hwnd, t.exstyle);
                W.SetWindowPos(t.hwnd, 0, 0, 0, 0, 0, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED | W.SWP.NOMOVE | W.SWP.NOSIZE);
            }
        }
        catch (Exception e) { log("dropHidden", e.Message); }
        layout(); push();
        toast($"「{t.name}」自己关到后台了，已从指挥舱拿掉。需要时再点一次。");
    }

    // 鼠标位置（换算成界面坐标，CSS 像素，和 hostRect 一样）
    static (double x, double y, double w, double h)? cursorInClient()
    {
        if (mainWin == null || mainWin.IsDestroyed) return null;
        W.GetCursorPos(out var c);
        var o = new W.POINT(); W.ClientToScreen(hostHwnd, ref o);
        W.GetClientRect(hostHwnd, out var cr);
        double k = mainWin.ScaleFactor * mainWin.ZoomFactor; if (k <= 0) k = 1;
        return ((c.x - o.x) / k, (c.y - o.y) / k, cr.right / k, cr.bottom / k);
    }

    static bool cursorInHost()
    {
        if (hostRect == null || mainWin == null) return false;
        var c = cursorInClient(); if (c == null) return false;
        var (x, y, _, _) = c.Value;
        return x >= hostRect.x && y >= hostRect.y && x < hostRect.x + hostRect.w && y < hostRect.y + hostRect.h;
    }

    // 鼠标一进入浏览器（别的程序的窗口），指挥舱收不到“鼠标离开”：进入时给界面发一个“鼠标挪到显示区中间”
    static bool mouseWasInBrowser;
    static void clearHoverWhenInBrowser()
    {
        if (mainWin == null || mainWin.IsDestroyed) return;
        var t = activeTab();
        bool inside = t != null && !overlay && !away() && cursorInHost();
        // 按着鼠标时不发：拖侧栏宽窄时鼠标也会进到浏览器这边
        bool pressed = (W.GetAsyncKeyState(0x01) & 0x8000) != 0;
        if (inside && !mouseWasInBrowser && hostRect != null && !pressed) mainWin.SendMouseMove(hostRect.x + hostRect.w / 2, hostRect.y + hostRect.h / 2);
        mouseWasInBrowser = inside;
    }

    static bool cursorInSide()
    {
        if (hostRect == null || mainWin == null) return false;
        var c = cursorInClient(); if (c == null) return false;
        var (x, y, _, h) = c.Value;
        return x < hostRect.x && y >= 0 && y < h && x >= 0;
    }

    // 指挥舱被激活时（任务栏点回来、Alt+Tab），鼠标在网页区域就把焦点交给网页
    static void refocus()
    {
        var t = activeTab();
        if (t == null || overlay || themeSyncBusy) return;
        if (cursorInHost()) activate(t);
    }

}
