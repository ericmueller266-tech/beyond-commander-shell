using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // 只告诉嵌进来的浏览器“你是激活的”，不动焦点（你刚点中的输入框不受影响）
    static void markActive(Tab t)
    {
        if (t == null || t.hwnd == 0 || t.mode == "dock" || !W.IsWindow(t.hwnd)) return;
        scheduleInputWake(t, "click");
    }

    const uint WM_ACTIVATE = 0x0006; const nuint WA_ACTIVE = 1;
    static long hostKeyAt;   // R36：你最后一次在指挥舱自己的界面里按键的时间

    // R36 诊断：指挥舱和这个浏览器各自的输入语言（0804 = 中文，0409 = 英文）。只在变化时记一条
    static void noteInputLang(Tab t)
    {
        try
        {
            uint tid = W.Tid(t.hwnd);
            static string hex(nint v) => ((long)v & 0xffff).ToString("x4");
            string pair = hex(W.GetKeyboardLayout(0)) + "/" + (tid != 0 ? hex(W.GetKeyboardLayout(tid)) : "----");
            if (t.inputLang != pair) { t.inputLang = pair; log("input lang", t.type, t.name, "host/tab", pair); }
        }
        catch { }
    }

    static bool focusInsideBrowser(Tab t, nint focus) => focus != 0 && (focus == t.hwnd || W.IsChild(t.hwnd, focus));

    static bool wakeInput(Tab t, string why, bool takeFocus = false)
    {
        bool skip(string r) { if (t != null) t.inputWakeSkip = r; return false; }
        if (t == null || t.hwnd == 0 || t.mode == "dock") return skip("unsupported");
        if (composingInPage(t)) return skip("composing");
        if (t.lifted || t.liftBusy) return skip("lifted");   // R59：独立窗口，输入法由 Windows 正常处理
        if (t.addressEditing || t.shellEditing) return skip("address");
        if (overlay || themeSyncBusy) return skip("busy-ui");
        if (!W.IsWindow(t.hwnd)) return skip("gone");
        if (W.GetForegroundWindow() != hostHwnd) return skip("background");                                         // 指挥舱不在前台：不动
        if (!W.IsWindowVisible(t.hwnd)) return skip("hidden");                                                      // 刚切过来还没显示出来：稍后再试
        if (W.GetParent(t.hwnd) != hostHwnd || (win32.style(t.hwnd) & WS_CHILD) == 0) return skip("parked");       // 没嵌着（停放着）
        long now = Now;
        nint readFocus() => W.ForegroundFocus();
        // 系统真正的键盘焦点说了算
        bool acceptOwner(nint current, nint target)
        {
            if (target != current)
            {
                if (!responsive(t.hwnd, 12)) return skip("not-responding");
                if (readFocus() != current || W.GetForegroundWindow() != hostHwnd) return skip("focus-changed");
                timedNative("browser input focus", () => W.SetFocus(target));
                if (readFocus() != target || W.GetForegroundWindow() != hostHwnd) return skip("focus-changed");
            }
            t.inputWakeSkip = "native-focus";
            return true;
        }
        nint originalFocus = readFocus();
        // R54b：切过来 / 指挥舱回到前台后的第一次，一定走下面的激活；之后的小事件才用只放焦点的快捷方式
        bool activationDue = t.needActivation && why != "input-mode";
        nint nativeOwner = win32.inputTarget(t, originalFocus);
        if (nativeOwner != 0 && why != "manual" && !activationDue) return acceptOwner(originalFocus, nativeOwner);
        if (!activationDue && now - t.inputWakeOkAt < 200) return skip("recent");      // 刚接上过：不重复
        if (now - t.inputWakeAt < 200) return skip("cooldown");                         // R36：刚试过但没成：稍后再试
        if (!responsive(t.hwnd, why == "input-mode" ? 12 : 40)) return skip("not-responding");
        if (!WindowIntent.StillTypingHere(hostHwnd,W.GetForegroundWindow(),originalFocus,readFocus()) ||
            t.lifted || t.liftBusy || t.addressEditing || t.shellEditing || activeTab()!=t) return skip("focus-changed");
        originalFocus = readFocus();
        if (!focusInsideBrowser(t, originalFocus))
        {
            // 焦点不在它身上就不能发：它会把焦点抢过去，顺带把自己激活成前台窗口
            if (!takeFocus) return skip("no-focus");
            if (originalFocus != 0 && originalFocus != hostHwnd && !isOwnUi(originalFocus)) return skip("focus-changed");
            if (W.GetForegroundWindow() != hostHwnd) return skip("background");
            timedNative("focus", () => W.SetFocus(t.hwnd));
            originalFocus = readFocus();
            if (!focusInsideBrowser(t, originalFocus)) return skip("no-focus");
        }
        nint owner = win32.inputTarget(t, originalFocus);
        if (owner != 0 && why != "manual" && !activationDue) return acceptOwner(originalFocus, owner);
        if (owner != 0 && owner != originalFocus && !acceptOwner(originalFocus, owner)) return false;
        originalFocus = owner != 0 ? owner : originalFocus;
        t.inputWakeSkip = "";
        t.inputWakeAt = now;
        bool replied = false;
        try
        {
            timedNative("input wake", () =>
            {
                long st = win32.style(t.hwnd);
                try
                {
                    W.SetStyle(t.hwnd, st & ~WS_CHILD);
                    replied = W.SendMessageTimeoutW(t.hwnd, WM_ACTIVATE, WA_ACTIVE, 0, W.SMTO_ABORTIFHUNG, why == "input-mode" || why == "manual" ? 45u : 300u, out _) != 0;
                }
                finally
                {
                    W.SetStyle(t.hwnd, win32.style(t.hwnd) | WS_CHILD);   // 无论如何都放回去
                }
            });
        }
        catch (Exception e) { log("input wake failed", t.type, t.name, e.Message); return false; }
        // 保险：前台、激活的都应该还是指挥舱。万一不是，还原并记日志
        nint fg = W.GetForegroundWindow(), act = W.GetActiveWindow();
        if (fg != hostHwnd && fg != t.hwnd) return skip("background");
        bool returnedFromBrowser = fg == t.hwnd || (fg == hostHwnd && act == t.hwnd);
        if (returnedFromBrowser)
        {
            log("input wake side effect", t.type, t.name, why, fg != hostHwnd ? "foreground" : "active");
            t.returnedFocusAt = Now;
            W.SetForegroundWindow(hostHwnd);
        }
        // 重新激活指挥舱可能把键盘留在它自己的窗口框上：只在是我们这次激活挤走的时候，放回原来的浏览器 HWND
        if (W.GetForegroundWindow() == hostHwnd && focusInsideBrowser(t, originalFocus))
        {
            nint after = readFocus();
            bool ownFrame = after == 0 || after == hostHwnd ||
                (returnedFromBrowser && !focusInsideBrowser(t, after) && isOwnUi(after));
            if (!t.addressEditing && W.IsWindow(originalFocus) && after != originalFocus && (after == t.hwnd || ownFrame))
            {
                // R54e：焦点停在指挥舱窗口框上时打字会在左上角弹小拼音框：放回浏览器
                if (after != t.hwnd && !(returnedFromBrowser && ownFrame && after != hostHwnd && after != 0)) log("ime focus back from frame", t.type, after == hostHwnd ? "host" : after != 0 ? "other" : "none");
                W.SetFocus(originalFocus);
                if (readFocus() != originalFocus) return skip("focus-not-restored");
            }
        }
        // 界面的焦点通知可能在 WM_ACTIVATE 回来以后才到：只在这次手势里复查编辑框
        var intent = t.pagePointer;
        if (returnedFromBrowser && intent != null && intent.epoch == selectionEpoch && intent.target == t.navActive)
        {
            intent.focus = originalFocus;
            setTimeout(() =>
            {
                if (t.pagePointer == intent && intent.epoch == selectionEpoch && activeTab() == t &&
                    !t.shellEditing && !t.addressEditing && hostKeyAt < now && W.GetForegroundWindow() == hostHwnd)
                    returnPageFocus(t, intent);
            }, 32);
        }
        if ((why == "input-mode" || why == "manual") && readFocus() != originalFocus) return skip("focus-changed");
        // 激活后焦点可能延迟落回宿主窗口框。只在原页面和输入意图未变时复查，避免抢走编辑焦点。
        if (replied && activationDue && W.IsWindow(originalFocus) && focusInsideBrowser(t, originalFocus))
        {
            nint target = originalFocus; long from = Now, epoch = selectionEpoch, keyAt = hostKeyAt; string nav = t.navActive;
            int[] steps = { 60, 120, 220, 400 };
            void check(int i)
            {
                if (quitting || activeTab() != t || selectionEpoch != epoch || t.navActive != nav || overlay || themeSyncBusy ||
                    t.lifted || t.liftBusy || t.parked || away() || composingInPage(t) || !focusInsideBrowser(t,target)) return;
                if (t.addressEditing || t.shellEditing || t.shellIntentAt > from || hostKeyAt != keyAt || !W.IsWindow(target)) return;
                if (W.GetForegroundWindow() == hostHwnd)
                {
                    nint f = readFocus();
                    if (f == hostHwnd || f == 0) { W.SetFocus(target); log("ime focus back from frame", t.type, "late", steps[i]); }
                }
                if (i + 1 < steps.Length) setTimeout(() => check(i + 1), steps[i + 1] - steps[i]);
            }
            setTimeout(() => check(0), steps[0]);
        }
        if (!replied) { t.inputWakeSkip = "no-reply"; log("input wake no reply", t.type, t.name, why); }
        else { t.inputWakeOkAt = Now; if (activationDue) { t.needActivation = false; t.inputWakeSkip = "activated"; } noteInputLang(t); }
        if (replied && !t.inputWakeLogged) { t.inputWakeLogged = true; log("input wake ok", t.type, t.name, why); }
        return replied;
    }

    // 仅对可重试的唤醒失败做有限次退避，切页、失去前台或用户已在宿主输入时停止。
    static readonly int[] INPUT_WAKE_RETRY = { 150, 300, 600, 1000, 1600, 2500 };
    static bool ensureInputWake(Tab t, string why, bool takeFocus = false, int tries = 0)
    {
        clearTimeout(t.inputWakeTimer);
        if (wakeInput(t, why, takeFocus)) return true;
        string reason = t.inputWakeSkip;
        if (!WindowIntent.RetryWake(reason)) return false;
        if (tries == 0) t.inputWakeFrom = Now;
        if (tries >= INPUT_WAKE_RETRY.Length) { log("input wake gave up", t.type, t.name, why, reason); return false; }
        string target = t.navActive; long pickedAt = t.pickedAt;
        t.inputWakeTimer = setTimeout(() =>
        {
            if (activeTab() != t || t.navActive != target || t.pickedAt != pickedAt || quitting) return;
            // R36：这期间你在指挥舱自己的界面里打过字：焦点是你要放在那儿的，不再往回拿
            if (hostKeyAt >= t.inputWakeFrom) { log("input wake stopped", t.type, t.name, why, "typing in commander"); return; }
            if (t.lifted || t.liftBusy || t.parked || away() || W.GetForegroundWindow()!=hostHwnd) return;
            ensureInputWake(t, why, takeFocus, tries + 1);
        }, INPUT_WAKE_RETRY[tries]);
        return false;
    }

    static readonly Regex INPUTSTATE = new(@"^INPUTSTATE (\d+) (\d+) (\d+) (-1|0|1) ([01])(?: (frame|proxy|child) (inside|outside|none))?$");
    static void observeBrowserInputState(string line)
    {
        var match = INPUTSTATE.Match(line);
        if (!match.Success) return;
        var t = activeTab(); nint hwnd = (nint)long.Parse(match.Groups[1].Value), focus = (nint)long.Parse(match.Groups[2].Value);
        if (t == null || t.mode != "child" || t.hwnd != hwnd) return;
        long layoutV = long.Parse(match.Groups[3].Value); int native = int.Parse(match.Groups[4].Value); bool initial = match.Groups[5].Value == "1";
        if (match.Groups[6].Success && (layoutV & 0x3ff) == 4)
        {
            string role = match.Groups[6].Value + "/" + match.Groups[7].Value;
            if (role != t.lastImeRole && Now - t.lastImeRoleAt >= 2000) { t.lastImeRole = role; t.lastImeRoleAt = Now; log("ime focus/caret", t.type, role); }
        }
        var old = t.inputModeSampleV;
        t.inputModeSampleV = (focus, layoutV, native);
        if (initial || old == null || old.Value.focus != focus || (layoutV & 0x3ff) != 4) { clearTimeout(t.modeWakeTimer); return; }
        if (native == 0) { clearTimeout(t.modeWakeTimer); return; }
        if (old.Value.layout != layoutV && t.inputLayoutNotice?.layout == layoutV && Now - t.inputLayoutNotice.Value.at < 800) return;
        if (old.Value.layout != layoutV || (old.Value.native != 1 && native == 1)) queueInputModeWake(t, focus);
    }

    static void noteInputShortcut(Tab t, string result)
    {
        if (t.lastShortcutResultS == result) return;
        t.lastShortcutResultS = result;
        log("input shortcut", t.type, result);
    }

    // 输入语言可能在同一个编辑框里切换：延迟的那次只属于这个窗口和这个焦点 HWND，绝不抢焦点
    static void queueInputModeWake(Tab t, nint focus, bool shortcut = false, bool manual = false)
    {
        if (t == null || focus == 0 || !focusInsideBrowser(t, focus)) return;
        if (manual) { clearTimeout(t.shortcutWakeTimer); t.shortcutWakeTimer = null; }
        if (!shortcut && t.shortcutWakeTimer != null && !t.shortcutWakeTimer.Cancelled) return;
        if (shortcut) clearTimeout(t.shortcutWakeTimer); else clearTimeout(t.modeWakeTimer);
        if (shortcut) clearTimeout(t.modeWakeTimer);
        long epoch = selectionEpoch; string target = t.navActive;
        bool eligible() => selectionEpoch == epoch && t.navActive == target && !quitting && !overlay && !themeSyncBusy && activeTab() == t &&
            !t.parked && !t.deferred && W.ForegroundFocus() == focus && W.IsWindowVisible(t.hwnd) &&
            ((t.mode == "child" && W.GetForegroundWindow() == hostHwnd && W.GetParent(t.hwnd) == hostHwnd) ||
             (manual && t.type == "signal" && W.GetWindow(t.hwnd, 4) == hostHwnd && W.GetForegroundWindow() == t.hwnd));
        void setTimer(JsTimer v) { if (shortcut) t.shortcutWakeTimer = v; else t.modeWakeTimer = v; }
        void runAttempt(int attempt)
        {
            setTimer(null);
            if (!eligible() || t.addressEditing || t.shellEditing) { if (shortcut) noteInputShortcut(t, "owner-changed"); return; }
            if (shortcut)
            {
                uint tid = W.Tid(focus);
                if (tid == 0 || ((long)W.GetKeyboardLayout(tid) & 0x3ff) != 4) return;
            }
            bool woke = wakeInput(t, manual ? "manual" : "input-mode", false);
            if (woke) { if (shortcut) noteInputShortcut(t, t.inputWakeSkip == "native-focus" ? "native-focus" : "ack"); return; }
            if (attempt < 2 && t.inputWakeSkip is "recent" or "cooldown" or "not-responding" or "no-reply")
                setTimer(setTimeout(() => runAttempt(attempt + 1), 240));
            else if (shortcut) noteInputShortcut(t, !string.IsNullOrEmpty(t.inputWakeSkip) ? t.inputWakeSkip : "no-ack");
        }
        setTimer(setTimeout(() => runAttempt(0), 0));
    }

    // Ctrl+Space 松开时，HKL 和采样到的输入法标志可能都没变
    static readonly Regex INPUTCHORD = new(@"^INPUTCHORD (\d+) (\d+)$");
    static void observeInputShortcut(string line)
    {
        var match = INPUTCHORD.Match(line);
        if (!match.Success) return;
        var t = activeTab(); nint focus = (nint)long.Parse(match.Groups[2].Value);
        if (t == null || t.hwnd != (nint)long.Parse(match.Groups[1].Value) || !focusInsideBrowser(t, focus) || t.addressEditing || t.shellEditing) return;
        long epoch = selectionEpoch; string target = t.navActive;
        clearTimeout(t.shortcutWakeTimer);
        t.shortcutWakeTimer = setTimeout(() =>
        {
            t.shortcutWakeTimer = null;
            if (activeTab() != t || selectionEpoch != epoch || t.navActive != target || t.addressEditing || t.shellEditing || overlay || themeSyncBusy || quitting ||
                t.mode != "child" || t.parked || t.deferred || W.GetForegroundWindow() != hostHwnd ||
                !W.IsWindowVisible(t.hwnd) || W.GetParent(t.hwnd) != hostHwnd) { noteInputShortcut(t, "owner-changed"); return; }
            nint nowFocused = W.ForegroundFocus();
            if (nowFocused != focus && !(focus == t.hwnd && focusInsideBrowser(t, nowFocused))) { noteInputShortcut(t, "focus-changed"); return; }
            uint tid = W.Tid(nowFocused);
            if (tid == 0 || ((long)W.GetKeyboardLayout(tid) & 0x3ff) != 4) { noteInputShortcut(t, "other-layout"); return; }
            queueInputModeWake(t, nowFocused, true);
        }, 65);
    }

    // 点进网页后等一小会儿（让网页先把焦点放到刚点的输入框上）再接输入法
    static void scheduleInputWake(Tab t, string why, int ms = 120)
    {
        clearTimeout(t.inputWakeTimer);
        long from = Now; string target = t.navActive; long pickedAt = t.pickedAt;
        t.inputWakeTimer = setTimeout(() => { if (activeTab() == t && t.navActive == target && t.pickedAt == pickedAt && hostKeyAt < from) ensureInputWake(t, why, true); }, ms);
    }
}
