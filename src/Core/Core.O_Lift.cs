using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 4246~4404 行：R59 输入法兼容模式——正在看的浏览器“浮起来”
// 浏览器作为指挥舱的子窗口时，Windows 不把它当成正在用的窗口，输入法时好时坏（只能打英文 / 左上角弹小框）。
// 现在：正在看的那个浏览器，在你点进网页后变成一个“归属指挥舱”的独立窗口，严丝合缝盖在显示区上
// （跟着指挥舱最小化、永远在指挥舱上面、不进任务栏和 Alt+Tab），Windows 把它当正常浏览器，输入法就正常。
internal static partial class Core
{
    static bool liftWanted(Tab t) => t != null && t.mode == "child" && (t.type is "chrome" or "ads" or "bit" || (t.type==SdType && !sdChanging.Contains(t.key) && !t.signalRecovering && sdLinks.TryGetValue(t.key,out var sd) && sd.chat && sd.ctx>0));   // R59f：固定打开
    static Tab gestureOwner;
    static int gestureGeneration;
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

    static bool liftNow(Tab t) => changeLift(t, true);

    static bool lowerNow(Tab t, string why)
    {
        if (t == null || !t.lifted) return true;
        bool ok = changeLift(t, false);
        if (ok) log("ime lift", "lower", t.type, why ?? "");
        return ok;
    }

    static bool changeLift(Tab t, bool up)
    {
        if (t == null || !t.OwnsWindow || hostHwnd == 0 || !W.IsWindow(hostHwnd) ||
            !W.GetWindowRect(t.hwnd, out var rect)) return false;
        nint h = t.hwnd;
        long style = W.Style(h), exStyle = W.ExStyle(h);
        bool child = (style & WS_CHILD) != 0;
        nint parent = child ? W.GetParent(h) : 0, owner = child ? 0 : W.GetWindow(h, W.GW_OWNER);
        var origin = new W.POINT { x = rect.left, y = rect.top };
        var previous = origin;
        if (child && !W.ScreenToClient(parent, ref previous)) return false;
        if (!up && !W.ScreenToClient(hostHwnd, ref origin)) return false;
        string phase = up ? "lift" : "lower";
        bool applied = false;
        // 换父窗口的那一下，窗口会先按旧坐标出现在错的地方（浮起时：在显示区里的坐标被当成屏幕坐标，跑到屏幕左上角；
        // 放回时反过来），然后才挪到位。集成显卡、笔记本上这一帧会被画出来，看到指挥舱外面闪一下。
        // 换之前先把窗口剪成看不见（不隐藏：隐藏会让浏览器停画、焦点和输入法状态也会变），挪好位置、剪好顶栏再露出来
        nint hidden = W.CreateRectRgn(0, 0, 0, 0);
        bool cloaked = hidden != 0 && W.SetWindowRgn(h, hidden, false) != 0;
        if (!cloaked && hidden != 0) W.DeleteObject(hidden);
        if (cloaked) t.clipKey = "lift-hidden";
        try
        {
            if (!up)
            {
                handoffForegroundToHost(h);
                W.SetOwner(h, 0);
            }
            W.SetStyle(h, up ? (style & ~WS_CHILD) | WS_POPUP : (style & ~WS_POPUP) | WS_CHILD);
            timedNative(phase + " parent", () => W.SetParent(h, up ? 0 : hostHwnd));
            nint after = 0;
            if (up)
            {
                W.SetOwner(h, hostHwnd);
                W.SetExStyle(h, exStyle & ~WS_EX_APPWINDOW);
                after = WorkspaceAnchor();
            }
            bool positioned = timedNative(phase + " position", () => W.SetWindowPos(h, after, origin.x, origin.y,
                rect.right - rect.left, rect.bottom - rect.top, W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER | W.SWP.FRAMECHANGED |
                (up && !WindowIntent.InFront(hostHwnd,h,W.GetForegroundWindow()) ? W.SWP.NOZORDER : 0u)));
            if (!positioned || !t.OwnsWindow) return false;
            long mode = W.Style(h) & (WS_CHILD | WS_POPUP);
            applied = up ? mode == WS_POPUP && W.GetWindow(h, W.GW_OWNER) == hostHwnd && (W.ExStyle(h) & WS_EX_APPWINDOW) == 0
                         : mode == WS_CHILD && W.GetParent(h) == hostHwnd;
            if (applied)
            {
                t.lifted = up;
                if (up) t.liftedAt = Now; else t.lowerAt = Now;
                // 已经在新位置了：马上换回正常的剪裁（剪掉原生顶栏 / 边框；不用剪的就整个露出来）
                if (cloaked && W.GetWindowRect(h, out var now)) clip(t, now);
            }
            return applied;
        }
        finally
        {
            // Keep a managed browser clipped if it is too busy for the first resize.
            // Retry with the latest layout after the transition, never reveal the native toolbar.
            if(cloaked&&t.clipKey=="lift-hidden"&&t.OwnsWindow){
                if(topInset(t)>0&&isBrowserTab(t)){
                    t.settled=false;
                    setTimeout(()=>{if(!quitting&&tabs.Contains(t)&&t.OwnsWindow&&activeTab()==t)scheduleLayout();},120);
                }else W.SetWindowRgn(h,0,true);
            }
            if (!applied || t.clipKey == "lift-hidden") t.clipKey = "";
            if (!applied && t.OwnsWindow)
            {
                if ((W.Style(h) & WS_CHILD) == 0)
                {
                    handoffForegroundToHost(h);
                    W.SetOwner(h, 0);
                }
                W.SetStyle(h, style);
                W.SetParent(h, parent);
                if (!child) W.SetOwner(h, owner);
                W.SetExStyle(h, exStyle);
                W.SetWindowPos(h, 0, previous.x, previous.y, rect.right - rect.left, rect.bottom - rect.top,
                    W.SWP.NOACTIVATE | W.SWP.NOZORDER | W.SWP.FRAMECHANGED);
                t.lifted = (W.Style(h) & WS_CHILD) == 0 && W.GetWindow(h, W.GW_OWNER) == hostHwnd;
                t.liftFailAt = Now;
                log("ime lift", phase, "failed", t.type);
            }
        }
    }

    static async Task liftSwap(Tab t, bool up, string why)
    {
        if (t == null || t.liftBusy || !t.OwnsWindow || (up ? t.lifted : !t.lifted)) return;
        if (!responsive(t.hwnd, 40)) { t.liftFailAt = Now; return; }
        t.liftBusy = true;
        try
        {
            bool visible = W.IsWindowVisible(t.hwnd);
            const bool covered = false;   // R59e：只有拖动 / 缩放指挥舱时才显示加载动画，其他时候直接换
            if (up && (activeTab() != t || overlay || themeSyncBusy || hostGesture || away())) return;
            bool focusWasIn = focusInsideBrowser(t, W.ForegroundFocus());
            if (up && (composingInPage(t) || !focusWasIn || W.GetForegroundWindow()!=hostHwnd || t.shellEditing || t.addressEditing)) return;
            if (up) { clearTimeout(t.inputWakeTimer); if (!liftNow(t)) { t.liftFailAt = Now; log("ime lift", "lift failed", t.type); } else log("ime lift", "lift", t.type, why ?? ""); }
            else if (!lowerNow(t, why)) return;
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
        if (!t.OwnsWindow) return;
        var r = frame ?? physicalRect(); if (r == null) return;
        var f = embedFrame(t, r); var o = new W.POINT(); W.ClientToScreen(hostHwnd, ref o);
        if (t.type==SdType || topInset(t) != 0) topClip(t, f.w, f.h, topInset(t));
        W.SetWindowPos(t.hwnd, 0, f.x + o.x, f.y + o.y, Math.Max(50, f.w), Math.Max(50, f.h), W.SWP.NOZORDER | W.SWP.NOOWNERZORDER | W.SWP.NOACTIVATE | W.SWP.ASYNC);
        t.liftExpectR = new Rc(f.x + o.x, f.y + o.y, Math.Max(50, f.w), Math.Max(50, f.h));
    }

    // 维护：浮起来的窗口被拖走 / 被最大化了就拉回；剪裁被浏览器自己清掉了就补上
    static void keepLifted(Tab t)
    {
        if (t.liftBusy || awaitingHostRect || t.pendingReveal || t.gestureHidden) return;
        if(t.type==SdType){
            if(t.signalRecovering||sdChanging.Contains(t.key))return;
            if(t.wantShown==true&&(!W.IsWindowVisible(t.hwnd)||W.IsIconic(t.hwnd))){Js.Fire(SdRecoverTray(t));return;}
        }
        if (!W.IsWindowVisible(t.hwnd)) { if (!overlay && !away() && !themeSyncBusy) { var r = physicalRect(); if (r != null) placeTab(t, r, true); } return; }   // 该显示却藏着：再摆一次、显示
        if (!W.GetWindowRect(t.hwnd, out var rc)) return;
        if (isFullscreen(t.hwnd, rc)) return;
        if (W.IsZoomed(t.hwnd) || W.IsIconic(t.hwnd)) { W.ShowWindow(t.hwnd, W.SW.SHOWNOACTIVATE); placeLiftedNow(t); return; }
        // 浏览器浮起后仍需复测原生顶栏高度。
        // 首次显示时窗口可能还藏着，或者调试连接尚未就绪，沿用估值会露出标签栏和地址栏。
        // 提示条或书签栏出现时高度也会变化，需按新的测量结果重新摆放。
        if (t.type!=SdType && refreshTopH(t)) { placeLiftedNow(t); return; }
        var e = t.liftExpectR;
        if(e!=null){
            int width=rc.right-rc.left,height=rc.bottom-rc.top;
            bool crop=isBrowserTab(t)&&clipWanted(t);
            if(Math.Abs(rc.left-e.x)>1||Math.Abs(rc.top-e.y)>1||width<e.w||height<e.h||
                (!crop&&(width>e.w+1||height>e.h+1))){placeLiftedNow(t);return;}
            if(crop&&(width>e.w||height>e.h)){topClip(t,e.w,e.h,topInset(t));return;}
        }
        if ((t.inL != 0 || t.inR != 0 || t.inB != 0 || topInset(t) != 0) && clipWanted(t)) clip(t, rc);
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
                    hideOwnedWindow(x);
                    if (!x.hideAfterSwitch && !x.hideLogged) { x.hideLogged = true; log("ime lift", "hide stray", x.type); }
                }
                bool hidden = !W.IsWindowVisible(x.hwnd);
                if (hidden) x.pendingHideWindow = 0;
                if (x == t || hidden) x.hideAfterSwitch = false;
            }
        if (t == null || !t.OwnsWindow) return;
        if (t.lifted)
        {
            if (themeSyncBusy) return;   // R61：换主题时由换主题那边在遮罩盖好以后统一换回
            if (W.GetForegroundWindow() == t.hwnd) t.fgAt = now;   // 你最近在这个网页里（拖完指挥舱把键盘还给它）
            if (!overlay && !away() && W.IsWindowVisible(t.hwnd)) keepLifted(t);
            return;
        }
        if (!liftWanted(t) || composingInPage(t) || t.liftBusy || overlay || themeSyncBusy || away() || hostGesture || awaitingHostRect || t.pendingReveal || t.parked || t.deferred ||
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
    static long signalRestoreEpoch;
    // A visible child may still be underneath the workspace after taskbar restore.
    static void RestoreSignalSurface(Tab tab,nint parent)
    {
        var h=tab.hwnd;
        if(tab.type!=SdType||tab.mode!="child"||tab.lifted||tab.liftBusy||tab.parked||tab.deferred||
           tab.gestureHidden||!tab.OwnsWindow||parent==0||W.GetParent(h)!=parent||
           (W.Style(h)&WS_CHILD)==0||!W.IsWindowVisible(h)||W.IsIconic(h)||W.IsIconic(parent))return;
        if(W.GetWindow(parent,GW_CHILD)!=h)win32.raise(h);
        // RDW_INVALIDATE | RDW_ALLCHILDREN, asynchronous, no focus or page reload.
        W.RedrawWindow(h,0,0,0x0001|0x0080);
    }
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

    static void ScheduleSignalRestore(Tab t, bool afterDrag=false)
    {
        var activation=selectionEpoch;var hwnd=t.hwnd;var restore=++signalRestoreEpoch;
        bool placed=false;
        foreach(int delay in new[]{80,380,1100,2400})setTimeout(()=>{
            if(restore!=signalRestoreEpoch||activation!=selectionEpoch||hwnd!=t.hwnd)return;
            if(quitting || activeTab()!=t || away() || overlay || appLock?.Locked==true ||
               sdChanging.Contains(t.key) || !t.OwnsWindow || !sdLinks.ContainsKey(t.key) ||
               themeSyncBusy || awaitingHostRect || hostGesture || t.liftBusy || t.gestureHidden ||
               t.parked || t.deferred || t.signalRecovering)return;
            bool missing=!W.IsWindowVisible(hwnd)||W.IsIconic(hwnd);
            if(afterDrag && delay>=1100 && missing){
                Js.Fire(SdRecoverTray(t));
                return;
            }
            if(!placed || t.pendingReveal || missing || string.IsNullOrEmpty(t.clipKey)){
                t.clipKey="";t.settled=false;
                if(!afterDrag || missing)t.wantShown=false;
                if(W.IsIconic(hwnd))W.ShowWindowAsync(hwnd,(int)W.SW.SHOWNOACTIVATE);
                layout();
                placed=true;
            }
            if(!t.pendingReveal&&t.wantShown==true)RestoreSignalSurface(t,hostHwnd);
        },delay);
    }

    static void HideGestureSurface(Tab t)
    {
        t.gestureHidden=true;
        handoffForegroundToHost(t.hwnd);
        if(t.type==SdType){
            // Keep Electron visible to the compositor. Discard queued pre-drag placement.
            signalRestoreEpoch++;
            placementQueue?.Remove(t.hwnd);
            SdMask(t);
        }else{
            W.ShowWindow(t.hwnd,W.SW.HIDE);
        }
    }

    static void EndGestureSurface(Tab t)
    {
        if(t.gestureHidden && t.type==SdType){
            t.clipKey="";
            t.settled=false;
        }
        t.gestureHidden=false;
        t.gestureRefocus=false;
    }

    // 状态变完了（OnWindowStateChanged 调）：把键盘还给网页；从最小化回来时把正在看的浏览器从省电 / 冻结里叫醒
    static void afterHostStateChanged(FormWindowState prev, FormWindowState now)
    {
        var t = activeTab();
        if (now == FormWindowState.Minimized) { signalRestoreEpoch++; hostStateRefocus = null; return; }
        if (prev == FormWindowState.Minimized && t != null)
        {
            // A minimize clears the placement queue, including any unfinished reveal.
            if(t.type==SdType)ScheduleSignalRestore(t);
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
            BeginResizeMode();
            gestureOwner = t; gestureGeneration++;
            hostGesture = true; hostGestureGuard = how == "guard"; log("ime lift", "gesture start", how);
            t.gestureRefocus = Now - t.fgAt < 1500;
            // 换父窗口和隐藏都会同步等浏览器处理消息。忙时保留原有归属，让拖动结束后的布局接手。
            if (!t.liftBusy && t.OwnsWindow && W.IsWindowVisible(t.hwnd) && responsive(t.hwnd, 30))
            {
                string url = grabCover();
                // 先挂回子窗口，避免隐藏前台独立窗口时系统激活其他程序。
                if (lowerNow(t, "gesture") && url != null && t.OwnsWindow)
                {
                    Js.Fire(showCover(url));
                    HideGestureSurface(t);
                }
            }
        }
        // R59h：只认松手：鼠标左键放开、系统报移动结束
    }

    static void hostGestureEnd()
    {
        clearTimeout(hostGestureTimer);
        if (!hostGesture) return;
        hostGesture = false; hostGestureEndAt = Now; log("ime lift", "gesture end");
        // 拖动期间可能收到切换账号请求。先同步清掉原窗口的隐藏标记，再按当前选择恢复。
        var t = gestureOwner;
        gestureOwner = null;
        int generation = gestureGeneration;
        bool hidden = t?.gestureHidden == true;
        bool refocus = t?.gestureRefocus == true;
        if (t != null) {
            EndGestureSurface(t);
            if(hidden && t.type==SdType && activeTab()==t && t.OwnsWindow)
                ScheduleSignalRestore(t, afterDrag:true);
        }
        FinishResizeMode();
        setTimeout(() =>
        {
            if (generation != gestureGeneration || quitting) return;
            if (hidden && activeTab() == t && t.OwnsWindow && !overlay && !away() &&
                (t.type!=SdType || (!sdChanging.Contains(t.key) && !themeSyncBusy && !awaitingHostRect && appLock?.Locked!=true)))
            {
                try { var r = physicalRect(); if (r != null) placeTab(t, r, true); else scheduleLayout(); }
                catch { scheduleLayout(); }
                if (refocus) setTimeout(() => {
                    if (!quitting && generation == gestureGeneration && activeTab() == t && t.OwnsWindow &&
                        t.lifted && !overlay && !away() && W.IsWindowVisible(t.hwnd) &&
                        W.GetForegroundWindow() == hostHwnd) W.SetForegroundWindow(t.hwnd);
                }, 150);
            }
            else if (hidden) scheduleLayout();
            clearCover(150);
        }, 0);
    }
}
