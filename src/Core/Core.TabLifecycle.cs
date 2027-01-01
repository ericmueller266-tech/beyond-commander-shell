using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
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
        // Queue hiding the previous account immediately. Delay detachment briefly on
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
        releaseTabThemeGuard(t);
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
        tabs.RemoveAt(i);
        releaseTabThemeGuard(t);
        forgetOpen(t.key);
        if (activeId == t.id) activeId = null;
        if (publish) { layout(); push(); }
    }
}
