using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 2001~2440 行：激活、停放、响应探测、layout、保持嵌入、选择、加窗口、关窗口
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
            if (!x.hideAfterSwitch && W.IsWindowVisible(x.hwnd))
            {
                handoffForegroundToHost(x.hwnd);
                W.ShowWindow(x.hwnd, W.SW.HIDE);
            }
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

    // 工作区快照可能落后于窗口接管。这里只选择已有记录，过期点击不能重新启动已经关闭的环境。
    static bool selectStarting(string key)
    {
        if (quitting || string.IsNullOrEmpty(key)) return false;
        var open = tabs.FirstOrDefault(t => t.key == key && isBrowserTab(t));
        if (open != null) { select(open.id, true, sendSelection); return true; }
        var starting = pending.FirstOrDefault(t => t.key == key && isBrowserTab(t));
        if (starting == null) return false;
        // 静默启动时的窗口可能仍然隐藏。选择意图改变后，查找窗口仍须包含原本隐藏的候选。
        starting.hidden |= starting.quiet;
        starting.quiet = false;
        starting.selectionEpoch = ++selectionEpoch;
        if (starting.launchIntent is { } intent) { intent.quiet = false; intent.epoch = selectionEpoch; }
        return true;
    }

    static void select(int? id, bool byUser = false, Action publish = null)
    {
        if (tooDeep("select", () => select(id, byUser, publish))) return;   // R68 C#
        publish ??= push;
        if (byUser) selectionEpoch++;
        var chosen = id == null ? null : tabs.FirstOrDefault(t => t.id == id);
        if (chosen != null && (byUser || chosen.id != activeId)) UnreadCard.Dismiss(chosen);
        int? nextId = chosen?.id;
        if (nextId != activeId && downloadMenu != null) finishMenu(null);
        if (byUser && chosen != null && nextId == activeId)
        {
            // 正在摆放的那次显示完会给焦点
            if (awaitingHostRect || chosen.pendingReveal) { pendingActivationId = nextId; return; }
            if (chosen.wantShown == true && !chosen.deferred && !chosen.parked && W.IsWindowVisible(chosen.hwnd))
            {
                pendingActivationId = null;
                activate(chosen);
                return;
            }
        }
        windowGroup?.Cancel(); placementQueue?.Clear();
        // Hide the previous account immediately. Delay detachment briefly on
        // fast switches to avoid rebuilding browser and host composition surfaces.
        var leaving=activeTab();
        if(nextId!=activeId && leaving!=null && leaving.OwnsWindow) {
            leaving.hideAfterSwitch=false;
            if(leaving.lifted)showTab(leaving,false);
            if(leaving.mode=="child" && !leaving.lifted && !leaving.parked)
                leaving.parkRetryAt=Math.Max(leaving.parkRetryAt,Now+1300);
        }
        if (nextId != activeId) { if (chosen != null) { chosen.addressEditing = false; chosen.shellEditing = false; } hostLayoutEpoch++; awaitingHostRect = nextId != null; awaitingHostRectAt = Now; }
        activeId = nextId;
        pendingActivationId = byUser ? activeId : null;
        var target = activeTab();
        if (target != null && byUser) { target.selectAt = Now; target.pickedAt = target.selectAt; target.busyUntil = 0; target.busyTries = 0; }
        // R14：点开的窗口如果正在后台换主题，让它先停下、马上显示
        yieldThemePrep(target);
        layout(); publish();
        kickThemePrep(1200);                      // 刚切走的窗口藏起来了：稍后在后台把它的主题补上
        var cur = activeTab();
        if (cur != null && isWsKey(cur.key) && config.lastActive != cur.key) { config.lastActive = cur.key; saveNav(); }   // 下次启动恢复后停在这个窗口
        if (byUser && !awaitingHostRect && !(activeTab()?.pendingReveal ?? false)) { pendingActivationId = null; activate(activeTab()); }
        // Do not shrink then expand a healthy docked window on every switch.
        // Geometry repair remains in keepEmbedded().
    }

    // 窗口原来在桌面上的位置：放回桌面时用；在屏幕外 / 太小就用默认位置
    static Rc homeRect(W.RECT rc)
    {
        int w = rc.right - rc.left, h = rc.bottom - rc.top;
        return rc.left > -10000 && rc.top > -10000 && w >= 400 && h >= 300 ? new Rc(rc.left, rc.top, w, h) : new Rc(120, 120, 1280, 800);
    }

    static void addTab(Tab p, nint hwnd)
    {
        // 启动中的最后一次点击可以接管静默恢复，但过时请求不能抢走选择
        if (p.launchIntent != null) { p.quiet = p.launchIntent.quiet; p.selectionEpoch = p.launchIntent.epoch; }
        if (tabs.Any(t => t.hwnd == hwnd || (!string.IsNullOrEmpty(p.key) && t.key == p.key))) { log("duplicate window ignored", p.type, p.key, hwnd); return; }
        // AdsPower 客户端自己的界面一律用停靠方式；浏览器窗口（Chrome 分身 / ADS 环境）用子窗口
        string mode = p.type is "chrome" or "ads" or "bit" or SdType ? "child" : p.type is "adsui" or "signal" ? "dock" : (config.embedMode == "child" ? "child" : "dock");
        W.GetWindowRect(hwnd, out var rc);
        uint wpid = p.pid != 0 ? p.pid : (p.child != null ? (uint)p.child.Pid : 0);
        uint actualPid = win32.pid(hwnd);
        if (actualPid == 0 || (wpid != 0 && wpid != actualPid)) return;
        wpid = actualPid;
        var t = new Tab
        {
            id = ++seq, type = p.type, ordinary = p.ordinary, name = dispName(p.key, p.name), key = p.key, hwnd = hwnd, windowPid = wpid, mode = mode,
            home = homeRect(rc), style = win32.style(hwnd), exstyle = win32.exstyle(hwnd), pipe = p.pipe, child = p.child, cdp = p.cdp, userId = p.userId, bitId = p.bitId, port = p.port, unread = 0,
        };
        bool selectedLaunch = !p.quiet && (p.selectionEpoch == null || p.selectionEpoch == selectionEpoch);
        // 弹窗开着时新开的窗口（刚加完窗口马上点设置 / 再点“添加窗口”）：也先不嵌进来，藏着待在屏幕外（启动时就在屏幕外），
        // 浏览器启动中自己再显示一次也看不见；弹窗关了照常嵌进来、显示。以前当场嵌进显示区，它一自己显示就盖住弹窗
        if (!selectedLaunch || themeSyncBusy || overlay)
        {
            // 后台恢复或落后于用户点击的启动，只登记并隐藏；用户选中之前不 SetParent、不显示、不激活
            handoffForegroundToHost(hwnd);
            W.ShowWindowAsync(hwnd, W.SW.HIDE); t.deferred = true; t.wantShown = false;
            if (overlay && selectedLaunch) log("tab deferred under dialog", p.type);
        }
        else if (mode == "dock") win32.dock(hwnd, hostHwnd); else win32.embed(hwnd, hostHwnd);
        if (t.type == SdType && !t.deferred) { t.topH = measureTopH(t); }
        t.launchRecord = p;
        t.freshWorkbench = p.freshWorkbench;
        tabs.Add(t);
        holdNewWindow(t);
        guardSync();   // R67 C#：新嵌进来的窗口马上告诉守护进程
        if (themeSyncBusy || ((t.cdp ?? t.pipe) is Cdp ntc && nativeThemePreparing.Contains(ntc))) guardThemeActivation(t);
        rememberOpen(t.key);
        // 启动时恢复的窗口在后台打开，不抢画面
        if (selectedLaunch) select(t.id, true);
        else push();
        log("tab", t.type, mode, hwnd, win32.title(hwnd), selectedLaunch ? "" : "(background)");
        if (t.type != SdType && (selectedLaunch || !string.IsNullOrEmpty(p.patchError))) toast($"「{t.name}」{(t.ordinary ? "窗口已打开" : "已就绪")}" + (!string.IsNullOrEmpty(p.patchError) ? $"，但翻译补丁没装上：{p.patchError}" : ""), !string.IsNullOrEmpty(p.patchError) ? "warn" : "ok");
    }

    // byUser：用户手动关的才从“下次自动打开”里去掉；退出程序时关掉的保留，下次启动恢复。
    // 外部窗口要保留接管记录直到能归还。工作区浏览器仍先隐藏，再到后台关闭。
    static async Task closeTab(Tab t, bool byUser = true)
    {
        if (t == null) return;
        if (byUser) await CapturePinnedUrls(t);
        Rc back = t.type is "capture" or "adsui" ? t.home : null;
        if (back != null && t.OwnsWindow)
        {
            var handle = t.hwnd;
            var pid = t.windowPid;
            bool responsiveNow = await untilResponsive(handle, 4000);
            if (!tabs.Contains(t) || handle != t.hwnd || pid != t.windowPid) return;
            if (!responsiveNow && t.OwnsWindow)
            {
                log("release deferred: window not responding", t.type);
                if (byUser) toast("外部窗口暂时没有响应，请等它恢复后再关闭。", "warn");
                return;
            }
        }
        if (t.lifted) { if (W.IsHungAppWindow(t.hwnd)) log("ime lift", "lower skipped: not responding", t.type); else lowerNow(t, "close"); }
        if(t.type==SdType){await SdRelease(t,false);return;}
        if (activeId == t.id) windowGroup?.Cancel();
        placementQueue?.Remove(t.hwnd);
        try { t.cdp?.Close(); } catch { }
        int i = tabs.IndexOf(t); if (i < 0) return;
        tabs.RemoveAt(i);
        if (byUser) forgetOpen(t.key);
        if (activeId == t.id) activeId = null;
        bool alive() => W.IsWindow(t.hwnd) && t.windowPid != 0 && t.windowPid == win32.pid(t.hwnd);
        if (alive() && back == null)
        {
            handoffForegroundToHost(t.hwnd);
            W.ShowWindowAsync(t.hwnd, 0);
        }
        if (back == null)
        {
            layout(); push();
            await sleep(0);
        }
        try
        {
            // R25：外部窗口要原样还回去；退出时挂在指挥舱下面的浏览器要先解开（不然跟着指挥舱一起被销毁）
            bool mustDetach = back == null && quitting && !t.parked;
            bool ready = back == null && alive() && (mustDetach ? await untilResponsive(t.hwnd, 4000) : responsive(t.hwnd, 50));
            if (ready) unclip(t);
            if (alive())
            {
                if (back != null) timedNative("release window", () =>
                {
                    if (t.clipKey != "") { W.SetWindowRgn(t.hwnd, 0, true); t.clipKey = ""; }
                    if (t.mode == "dock") win32.undock(t.hwnd, t.style, t.exstyle, back);
                    else win32.release(t.hwnd, t.style, t.exstyle, back);
                });
                else if (mustDetach && ready) timedNative("detach window", () => { if (t.mode == "dock") win32.undock(t.hwnd, t.style, t.exstyle, null); else win32.detach(t.hwnd, t.style, t.exstyle); });
                else if (mustDetach) log("detach skipped: window not responding", t.type);
            }
            if (t.ordinary || t.type == "signal") { if (alive() && t.windowPid == win32.pid(t.hwnd)) win32.close(t.hwnd); }
            else if (t.type == "chrome") { try { await t.pipe.Send("Browser.close", new { }, 8000); } catch { if (alive()) win32.close(t.hwnd); } }
            else if (t.type == "ads") { try { await ads("/api/v1/browser/stop", Q(("user_id", t.userId))); } catch { if (alive()) win32.close(t.hwnd); } }
            else if (t.type == "bit") { try { await bit.close(t.bitId); } catch { if (alive()) win32.close(t.hwnd); } }
        }
        catch (Exception e) { log("close", e.Message); }
        if (back != null) layout();
        push();
    }

    static void vanish(Tab t, bool publish = true)
    {
        if(t.type==SdType && sdLinks.TryGetValue(t.key,out var sd))Js.Fire(SdDisconnect(t.key,sd));
        if (activeId == t.id) windowGroup?.Cancel();
        placementQueue?.Remove(t.hwnd);
        log("window removed", t.type, t.name, t.hwnd, "exists", W.IsWindow(t.hwnd));
        // 窗口被用户在浏览器里自己关掉了
        int i = tabs.IndexOf(t); if (i < 0) return;
        // 窗口消失后进程仍可能驻留，不能依赖对端主动断开 WebSocket。
        t.cdp?.Close();
        tabs.RemoveAt(i); forgetOpen(t.key);
        if (activeId == t.id) activeId = null;
        if (publish) { layout(); push(); }
    }
}
