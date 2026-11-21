using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 4246~4404 行：R59 输入法兼容模式——正在看的浏览器“浮起来”
// 浏览器作为指挥舱的子窗口时，Windows 不把它当成正在用的窗口，输入法时好时坏（只能打英文 / 左上角弹小框）。
// 现在：正在看的那个浏览器，在你点进网页后变成一个“归属指挥舱”的独立窗口，严丝合缝盖在显示区上
// （跟着指挥舱最小化、永远在指挥舱上面、不进任务栏和 Alt+Tab），Windows 把它当正常浏览器，输入法就正常。
internal static partial class Core
{
    static bool liftWanted(Tab t) => t != null && t.mode == "child" && (t.type is "chrome" or "ads" or "bit");   // R59f：固定打开
    static bool hostGestureGuard, hostGesture; static long hostGestureEndAt; static JsTimer hostGestureTimer; static int coverSeq;
    static (int id, Action done)? coverWait;

    // R59b：显示区里放“窗口载入中”的动画，浏览器在后面换好、摆好再露出来
    static string grabCover() => "loading";

    // 把加载动画交给界面，等它真的画出来（最多 150 毫秒）
    static Task<bool> showCover(string url)
    {
        int id = ++coverSeq;
        try { mainWin.Send("imeCover", url != null ? new JsonObject { ["id"] = id, ["url"] = url } : null); } catch { return Task.FromResult(false); }
        if (url == null) return Task.FromResult(true);
        var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        JsTimer tm = null;
        tm = setTimeout(() => { coverWait = null; tcs.TrySetResult(false); }, 150);
        coverWait = (id, () => { clearTimeout(tm); coverWait = null; tcs.TrySetResult(true); });
        return tcs.Task;
    }

    static void clearCover(int ms = 0) { int id = coverSeq; setTimeout(() => { if (coverSeq == id) { try { mainWin.Send("imeCover", null); } catch { } } }, ms); }

    // 子窗口 → 独立窗口（同样的位置、大小、剪裁）
    static bool liftNow(Tab t)
    {
        if (!W.GetWindowRect(t.hwnd, out var rc)) return false;
        W.SetStyle(t.hwnd, (win32.style(t.hwnd) & ~WS_CHILD) | WS_POPUP);
        W.SetParent(t.hwnd, 0);
        W.SetOwner(t.hwnd, hostHwnd);
        W.SetExStyle(t.hwnd, win32.exstyle(t.hwnd) & ~WS_EX_APPWINDOW);
        // 叠放顺序：紧贴在指挥舱上面，不能放到所有程序最上面
        nint prev = W.GetWindow(hostHwnd, GW_HWNDPREV);
        for (int i = 0; prev != 0 && i < 64 && (prev == t.hwnd || tabs.Any(x => x.hwnd == prev)); i++) prev = W.GetWindow(prev, GW_HWNDPREV);
        nint after = prev != 0 && (win32.exstyle(prev) & WS_EX_TOPMOST) == 0 ? prev : 0;
        W.SetWindowPos(t.hwnd, after, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED);
        t.lifted = true; t.liftedAt = Now; t.clipKey = "";
        return true;
    }

    // 独立窗口 → 子窗口（关窗口、停放、退出、换主题之前一定先换回来）
    static void lowerNow(Tab t, string why)
    {
        if (t == null || !t.lifted) return;
        t.lifted = false; t.lowerAt = Now; t.clipKey = "";
        try
        {
            if (!W.IsWindow(t.hwnd)) return;
            W.GetWindowRect(t.hwnd, out var rc);
            var o = new W.POINT(); W.ClientToScreen(hostHwnd, ref o);
            W.SetOwner(t.hwnd, 0);
            W.SetStyle(t.hwnd, (win32.style(t.hwnd) & ~WS_POPUP) | WS_CHILD);
            W.SetParent(t.hwnd, hostHwnd);
            W.SetWindowPos(t.hwnd, 0, rc.left - o.x, rc.top - o.y, rc.right - rc.left, rc.bottom - rc.top, W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED);
            log("ime lift", "lower", t.type, why ?? "");
        }
        catch (Exception e) { log("ime lift", "lower failed", t.type, e.Message); }
    }

    static async Task liftSwap(Tab t, bool up, string why)
    {
        if (t == null || t.liftBusy || !W.IsWindow(t.hwnd) || (up ? t.lifted : !t.lifted)) return;
        if (!responsive(t.hwnd, 40)) { t.liftFailAt = Now; return; }
        t.liftBusy = true;
        try
        {
            bool visible = W.IsWindowVisible(t.hwnd);
            const bool covered = false;   // R59e：只有拖动 / 缩放指挥舱时才显示加载动画，其他时候直接换
            if (up && (activeTab() != t || overlay || themeSyncBusy || hostGesture || away())) return;
            bool focusWasIn = focusInsideBrowser(t, W.ForegroundFocus());
            if (up) { if (!liftNow(t)) { t.liftFailAt = Now; log("ime lift", "lift failed", t.type); } else log("ime lift", "lift", t.type, why ?? ""); }
            else lowerNow(t, why);
            if (visible)
            {
                if (t.lifted) placeLiftedNow(t);
                if (covered) W.ShowWindow(t.hwnd, W.SW.SHOWNA);
                if (t.lifted && focusWasIn && W.GetForegroundWindow() == hostHwnd) W.SetForegroundWindow(t.hwnd);
            }
        }
        catch (Exception e) { t.liftFailAt = Now; log("ime lift", "swap failed", e.Message); clearCover(0); }
        finally { t.liftBusy = false; }
    }

    // 浮起来的窗口按显示区摆（屏幕坐标），叠放顺序不动
    static void placeLiftedNow(Tab t, Rc frame = null)
    {
        var r = frame ?? physicalRect(); if (r == null) return;
        var f = embedFrame(t, r); var o = new W.POINT(); W.ClientToScreen(hostHwnd, ref o);
        if (topInset(t) != 0) topClip(t, f.w, f.h, topInset(t));
        W.SetWindowPos(t.hwnd, 0, f.x + o.x, f.y + o.y, Math.Max(50, f.w), Math.Max(50, f.h), W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.ASYNC);
        t.liftExpectR = new Rc(f.x + o.x, f.y + o.y, Math.Max(50, f.w), Math.Max(50, f.h));
    }

    // 维护：浮起来的窗口被拖走 / 被最大化了就拉回；剪裁被浏览器自己清掉了就补上
    static void keepLifted(Tab t)
    {
        if (t.liftBusy || awaitingHostRect || t.pendingReveal || t.gestureHidden) return;
        if (!W.IsWindowVisible(t.hwnd)) { if (!overlay && !away() && !themeSyncBusy) { var r = physicalRect(); if (r != null) placeTab(t, r, true); } return; }   // 该显示却藏着：再摆一次、显示
        if (!W.GetWindowRect(t.hwnd, out var rc)) return;
        if (isFullscreen(t.hwnd, rc)) return;
        if (W.IsZoomed(t.hwnd) || W.IsIconic(t.hwnd)) { W.ShowWindow(t.hwnd, W.SW.SHOWNOACTIVATE); placeLiftedNow(t); return; }
        // R68：浮起来的窗口也接着量原生顶栏多高（以前只有子窗口量，Electron 版也一样）。
        // 第一次显示时没量出来（浏览器还藏着 / 调试接口还没连上），0.8 秒后先显示了；可它一显示就浮起来，之后再也不量，
        // 浏览器自己的标签栏和地址栏就一直露在指挥舱自己的顶栏下面（新电脑上第一次开 ADS 就是这样）。网页里冒出提示条、书签栏时也一样要重新摆
        if (refreshTopH(t)) { placeLiftedNow(t); return; }
        var e = t.liftExpectR;
        if (e != null && (Math.Abs(rc.left - e.x) > 2 || Math.Abs(rc.top - e.y) > 2 || Math.Abs(rc.right - rc.left - e.w) > 2 || Math.Abs(rc.bottom - rc.top - e.h) > 2)) { placeLiftedNow(t); return; }
        if ((t.inL != 0 || t.inR != 0 || t.inB != 0 || topInset(t) != 0) && clipWanted(t)) clip(t, rc, (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0, false);
    }

    // 每一圈（0.05 秒）看一眼：该浮起的浮起，该放回的放回
    static void imeLiftTick()
    {
        if (hostHwnd == 0 || mainWin == null || mainWin.IsDestroyed) return;
        long now = Now; var t = activeTab();
        if (hostGesture && !hostGestureGuard && (W.GetAsyncKeyState(0x01) & 0x8000) == 0) hostGestureEnd();   // R59h：松手才结束
        // R59g：切走的窗口不再换回子窗口，就以“藏起来的独立窗口”待着；换主题时才全部换回去
        foreach (var x in tabs) if (x.lifted && !x.liftBusy && x.OwnsWindow)
            {
                // 不该露出来的独立窗口自己冒出来了：马上藏回去
                if ((x != t || overlay) && W.IsWindowVisible(x.hwnd))
                {
                    if (x.hideAfterSwitch && x != t && t != null && !overlay && !away() && now - x.hideAfterSwitchAt < 1000 &&
                        !(W.IsWindowVisible(t.hwnd) && !t.pendingReveal && now - t.revealedAt >= 180)) continue;   // 新窗口还没露出来 / 刚露出来：旧的再挡一会儿
                    W.ShowWindow(x.hwnd, W.SW.HIDE);
                    if (!x.hideAfterSwitch && !x.hideLogged) { x.hideLogged = true; log("ime lift", "hide stray", x.type); }
                }
                if (x == t || !W.IsWindowVisible(x.hwnd)) x.hideAfterSwitch = false;
            }
        if (t == null || !t.OwnsWindow) return;
        if (t.lifted)
        {
            if (themeSyncBusy) return;   // R61：换主题时由换主题那边在遮罩盖好以后统一换回
            if (W.GetForegroundWindow() == t.hwnd) t.fgAt = now;   // 你最近在这个网页里（拖完指挥舱把键盘还给它）
            if (!overlay && !away() && W.IsWindowVisible(t.hwnd)) keepLifted(t);
            return;
        }
        if (!liftWanted(t) || t.liftBusy || overlay || themeSyncBusy || away() || hostGesture || awaitingHostRect || t.pendingReveal || t.parked || t.deferred ||
            t.addressEditing || t.shellEditing || now - hostGestureEndAt < 250 || now - t.placedAt < 300 || now - t.lowerAt < 600 || now - t.liftFailAt < 5000 ||
            !W.IsWindowVisible(t.hwnd) || W.GetForegroundWindow() != hostHwnd) return;
        if (!focusInsideBrowser(t, W.ForegroundFocus())) return;   // 你点进网页 / 切过来焦点给到网页之后才浮起
        Js.Fire(liftSwap(t, true, "focus"));
    }

    // R67 C#：指挥舱要最小化 / 最大化 / 还原了（系统发的、自己按钮点的都走这里，在状态变之前调）。
    // 浮起来的浏览器是单独的窗口，不会跟着指挥舱的动画一起缩放：最大化时它停在原来的大小、还原时它露在指挥舱外面、
    // 从最小化还原时它要等指挥舱出来以后才冒出来。先把它收回指挥舱里面当子窗口，就和指挥舱是一体的；
    // 变完以后照常摆好，你点进网页时再浮起来（输入法照常）。浏览器正忙就不动它（不能让指挥舱跟着卡住）。
    static Tab hostStateRefocus;
    public static void OnHostStateChanging(string kind)
    {
        try
        {
            if (quitting || mainWin == null || mainWin.IsDestroyed || themeSyncBusy) return;
            var t = activeTab();
            if (t == null || !t.lifted || t.liftBusy || !W.IsWindow(t.hwnd)) return;
            if (!responsive(t.hwnd, 30)) { log("host state", kind, "browser busy, left floating"); return; }
            bool typing = W.GetForegroundWindow() == t.hwnd;   // 你正在网页里：变完把键盘还给它
            lowerNow(t, "host " + kind);
            hostStateRefocus = typing && kind != "min" ? t : null;
        }
        catch (Exception e) { log("host state", kind, e.Message); }
    }

    // 状态变完了（OnWindowStateChanged 调）：把键盘还给网页；从最小化回来时把正在看的浏览器从省电 / 冻结里叫醒
    static void afterHostStateChanged(FormWindowState prev, FormWindowState now)
    {
        var t = activeTab();
        if (now == FormWindowState.Minimized) { hostStateRefocus = null; return; }
        if (prev == FormWindowState.Minimized && t != null)
        {
            try { bgSaver?.wake(t); } catch { }
            if (t.frozen) Js.Fire(Js.Catch(setFrozen(t, false)));
        }
        var r = hostStateRefocus; hostStateRefocus = null;
        if (r != null && r == t)
            setTimeout(() => { if (activeTab() == r && !r.lifted && !overlay && !away() && W.GetForegroundWindow() == hostHwnd) activate(r); }, 60);
    }

    // 拖动 / 缩放指挥舱：一开始就盖上加载动画，浏览器先藏起来；松手后摆好再露出来
    // how：'press' 系统开始移动 / 改大小，'move' 已经在动，'guard' 拖动助手接管（由它报松手）
    static void hostGestureStart(string how = "move")
    {
        var t = activeTab();
        if (!hostGesture && how != "guard" && (W.GetAsyncKeyState(0x01) & 0x8000) == 0) return;   // 没按着鼠标（键盘移动等）：不盖
        if (t == null || !(t.lifted || liftWanted(t)) || mainWin.IsMaximized) return;
        if (!hostGesture)
        {
            hostGesture = true; hostGestureGuard = how == "guard"; log("ime lift", "gesture start", how);
            t.gestureRefocus = Now - t.fgAt < 1500;
            if (W.IsWindowVisible(t.hwnd) && !t.liftBusy)
            {
                string url = grabCover();
                if (url != null) { Js.Fire(showCover(url)); W.ShowWindow(t.hwnd, W.SW.HIDE); t.gestureHidden = true; }
                if (t.lifted) lowerNow(t, "gesture");
            }
        }
        // R59h：只认松手：鼠标左键放开、系统报移动结束
    }

    static void hostGestureEnd()
    {
        clearTimeout(hostGestureTimer);
        if (!hostGesture) return;
        hostGesture = false; hostGestureEndAt = Now; log("ime lift", "gesture end");
        var t = activeTab();
        setTimeout(() =>
        {
            if (t != null && t.gestureHidden)
            {
                t.gestureHidden = false;
                if (activeTab() == t && !overlay && !away()) { try { var r = physicalRect(); if (r != null) placeTab(t, r, true); } catch { } }   // R59c：按新位置摆好再露出来
                // 拖之前你在网页里打字：松手后把键盘还给网页
                if (t.gestureRefocus) setTimeout(() => { if (activeTab() == t && t.lifted && W.IsWindowVisible(t.hwnd) && W.GetForegroundWindow() == hostHwnd) W.SetForegroundWindow(t.hwnd); }, 150);
            }
            clearCover(150);   // 松手就撤
        }, 0);
    }
}
