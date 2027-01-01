using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // ------------------------------------------------------------ 浏览器标题栏拖动 / 缩放联动（原 lock-browser-drag.ps1）
    // R67 C#：钩子放在守护小进程里跑（同一个 exe 带 --guard，见 Guard.cs），它同时守着嵌进来的浏览器窗口：
    // 指挥舱万一崩溃 / 被结束，它把窗口恢复成普通窗口。这里负责启动它、读它报上来的每一行、把窗口清单发给它。
    static Process browserDragGuard; static readonly List<long> dragGuardRestarts = new();
    static BlockingCollection<string> guardQ; static ManualResetEventSlim guardDrained; static Thread guardSender;
    static bool guardEverReady;
    static volatile string guardSnap = "";   // 最近一份窗口清单（崩溃时指挥舱自己也按它先救一次窗口）
    static string guardSent = "";
    static nint gestureHwnd;

    static void refocusAfterGesture()
    {
        nint hwnd = gestureHwnd; gestureHwnd = 0;
        var t = activeTab();
        if(t==null||hwnd==0||t.hwnd!=hwnd)return;
        var revision=selectionEpoch;
        var target=t.navActive;
        var pointer=t.pagePointer;
        setTimeout(()=>{
            if(quitting||overlay||themeSyncBusy||away()||gestureHwnd!=0||activeTab()!=t||
               revision!=selectionEpoch||t.hwnd!=hwnd||t.navActive!=target||t.pagePointer!=pointer||
               t.addressEditing||t.shellEditing||composingInPage(t)||!W.IsWindowVisible(hwnd)||
               !WindowIntent.InFront(hostHwnd,hwnd,W.GetForegroundWindow()))return;
            activate(t);
        },0);
    }

    static bool returnPageFocus(Tab t, PagePointer intent, bool afterToolbar = false)
    {
        if (composingInPage(t) || intent == null || t.pagePointer != intent || intent.epoch != selectionEpoch || activeTab() != t ||
            t.navActive != intent.target || t.addressEditing || t.shellEditing || t.mode != "child" || t.parked || t.deferred ||
            quitting || overlay || themeSyncBusy || away() ||
            W.GetParent(t.hwnd) != hostHwnd || !W.IsWindowVisible(t.hwnd)) return false;
        nint fg = W.GetForegroundWindow();
        if (fg != hostHwnd && fg != t.hwnd) return false;
        nint focused() => W.ForegroundFocus();
        nint before = focused();
        if (focusInsideBrowser(t, before))
        {
            nint it = win32.inputTarget(t, before); nint target = it != 0 ? it : before;
            if (target != before)
            {
                if (!responsive(t.hwnd, 25) || focused() != before || W.GetForegroundWindow() != fg) return false;
                W.SetFocus(target);
                if (focused() != target) return false;
            }
            intent.focus = target; return true;
        }
        if (fg != hostHwnd) return false;
        if (before != 0 && before != hostHwnd && !isOwnUi(before)) return false;
        if (!afterToolbar && (!W.GetCursorPos(out var point) || !ownsPoint(t, point.x, point.y))) return false;
        if (!responsive(t.hwnd, 25) || !WindowIntent.StillTypingHere(hostHwnd, W.GetForegroundWindow(), before, focused()) ||
            intent != t.pagePointer || activeTab() != t || t.lifted || t.liftBusy) return false;
        var remembered = t.editorFocusV;
        nint saved = intent.focus != 0 ? intent.focus : (remembered != null && remembered.Value.target == t.navActive && win32.pid(remembered.Value.hwnd) == remembered.Value.pid ? remembered.Value.hwnd : 0);
        if (saved != 0 && saved != t.hwnd && W.IsWindow(saved) && W.IsWindowVisible(saved) && W.IsChild(t.hwnd, saved)) { nint it2 = win32.inputTarget(t, saved); W.SetFocus(it2 != 0 ? it2 : saved); }
        else win32.focus(t.hwnd);
        nint actual = focused();
        nint at2 = win32.inputTarget(t, actual);
        if (!focusInsideBrowser(t, actual) || (at2 != 0 ? at2 : actual) != actual) { noteInputShortcut(t, "page-focus-unavailable"); return false; }
        intent.focus = actual;
        return true;
    }

    static void onBrowserPointer(Tab t, W.POINT point, long at, bool retry = true)
    {
        if (activeTab() != t || t.mode != "child" || overlay || themeSyncBusy || away() || t.deferred || t.parked ||
            at < t.shellIntentAt || at < (t.pagePointer?.at ?? 0) || at < t.pickedAt || Now - at > 1200) return;
        nint fg = W.GetForegroundWindow();
        if (fg != hostHwnd && fg != t.hwnd)
        {
            // 真正的点击可能比 Windows 激活指挥舱还早到
            if (retry) setTimeout(() => onBrowserPointer(t, point, at, false), 40);
            return;
        }
        if (!ownsPoint(t, point.x, point.y)) return;
        t.addressEditing = false; t.shellEditing = false;
        var intent = new PagePointer { epoch = selectionEpoch, target = t.navActive, focus = 0, at = at };
        t.pagePointer = intent;
        clearTimeout(t.inputWakeTimer);
        mainWin.Send("pagePointer", new JsonObject { ["tabId"] = t.id, ["epoch"] = hostLayoutEpoch, ["at"] = at });
        void settle(bool again)
        {
            if (intent != t.pagePointer || activeTab() != t || intent.epoch != selectionEpoch) return;
            nint before = W.ForegroundFocus();
            if (returnPageFocus(t, intent))
            {
                if (intent.focus != 0 && W.IsWindow(intent.focus)) t.editorFocusV = (t.navActive, intent.focus, win32.pid(intent.focus));
                // 鼠标点击已经把键盘焦点放好了：再激活一次会打断选字、快捷键、输入法拼字
                if (!focusInsideBrowser(t, before) && (W.GetAsyncKeyState(1) & 0x8000) == 0 && W.GetForegroundWindow() == hostHwnd) markActive(t);
            }
            else if (again) setTimeout(() => settle(false), 120);
        }
        setTimeout(() => settle(true), 30);
    }

    static readonly Regex GBEGIN = new(@"^BEGIN (\d+) (2|1[0-7]) (-?\d+) (-?\d+)$"), GPOINT = new(@"^(POINT|END) (-?\d+) (-?\d+)$"), GFOCUS = new(@"^FOCUS (\d+) (-?\d+) (-?\d+) (\d+)$");
    static readonly Regex GGESTURE = new("^(BEGIN|POINT|END|CANCEL)( |$)"), GMINPRESS = new(@"^MINPRESS \d+$");

    static void interruptGuardGesture()
    {
        // 守护进程接手后不再按鼠标松开轮询。丢失 END 时只收尾它的拖动，不重放焦点请求。
        windowGroup?.Cancel();
        gestureHwnd = 0;
        if (hostGesture && hostGestureGuard)
        {
            try { hostGestureEnd(); }
            catch (Exception e) { log("guard gesture end", e.GetType().Name); }
        }
    }

    static void startBrowserDragGuard()
    {
        if (hostHwnd == 0 || browserDragGuard != null || quitting) return;
        void clearGesture() => windowGroup?.Cancel();
        void handleGesture(string line)
        {
            var match = GBEGIN.Match(line);
            if (match.Success)
            {
                nint hwnd = (nint)long.Parse(match.Groups[1].Value); var tab = activeTab();
                if (windowGroup == null || themeSyncBusy || away() || tab == null || tab.hwnd != hwnd || !W.IsWindow(hwnd)) return;
                W.GetWindowRect(hostHwnd, out var rc);
                var minimum = mainWin.MinimumSize;   // 已经是物理像素
                bool accepted = windowGroup.Begin(new GroupMember { hwnd = hwnd, pid = win32.pid(hwnd) },
                    new Rc(rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top),
                    new W.POINT { x = int.Parse(match.Groups[3].Value), y = int.Parse(match.Groups[4].Value) }, int.Parse(match.Groups[2].Value),
                    (minimum.Width, minimum.Height));
                if (accepted) { try { hostGestureStart("guard"); } catch { } if (WindowIntent.InFront(hostHwnd, hwnd, W.GetForegroundWindow())) mainWin.Activate(); gestureHwnd = hwnd; log("host gesture begin", hwnd, match.Groups[2].Value); }   // R59
                return;
            }
            var m2 = GPOINT.Match(line);
            if (m2.Success && windowGroup != null)
            {
                var point = new W.POINT { x = int.Parse(m2.Groups[2].Value), y = int.Parse(m2.Groups[3].Value) };
                if (m2.Groups[1].Value == "END") { if (windowGroup.End(point)) { log("host gesture end"); rememberWindow(); } try { hostGestureEnd(); } catch { } refocusAfterGesture(); }
                else windowGroup.Point(point);
            }
            else if (line == "CANCEL") { clearGesture(); try { hostGestureEnd(); } catch { } refocusAfterGesture(); }
        }
        void onLine(string line)
        {
            if (line == "READY") { guardEverReady = true; log("drag guard ready"); }
            else if (line == "GUARD READY") log("guard ready");
            else if (line == "HOOKS GAVE UP") toast("浏览器拖动/缩放联动已停止，当前仍使用位置恢复。", "warn");
            else if (GGESTURE.IsMatch(line)) { try { handleGesture(line); } catch (Exception e) { interruptGuardGesture(); log("host gesture error", e.Message); } }
            else if (GMINPRESS.IsMatch(line))
            {
                var t = activeTab();
                if (t != null && long.TryParse(line[9..], out var hwnd) && t.hwnd == (nint)hwnd && !overlay && !away()) { t.nativeMinEpoch = selectionEpoch; t.nativeMinUntil = Now + 1500; }
            }
            else if (line.StartsWith("INPUTSTATE ", StringComparison.Ordinal)) observeBrowserInputState(line);
            else if (line.StartsWith("INPUTCHORD ", StringComparison.Ordinal)) observeInputShortcut(line);
            else if (line == "INPUTREADY") log("input shortcut observer ready");
            else if (line.StartsWith("FOCUS ", StringComparison.Ordinal))
            {
                var hit = GFOCUS.Match(line); var t = activeTab();
                if (hit.Success && t != null && long.TryParse(hit.Groups[1].Value, out var hwnd) && t.hwnd == (nint)hwnd &&
                    int.TryParse(hit.Groups[2].Value, out int x) && int.TryParse(hit.Groups[3].Value, out int y) &&
                    long.TryParse(hit.Groups[4].Value, out long tick)) onBrowserPointer(t, new W.POINT { x = x, y = y }, tick);
            }
            else if (line.StartsWith("ERROR", StringComparison.Ordinal))
            {
                if (line.StartsWith("ERROR drag guard stopped:", StringComparison.Ordinal)) interruptGuardGesture();
                log("drag guard native error", Js.Slice(line, 5, 205));
            }
        }
        Process p;
        try
        {
            var psi = new ProcessStartInfo(Paths.EXE)
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = ROOT,
                RedirectStandardInput = true, RedirectStandardOutput = true,
                StandardInputEncoding = new UTF8Encoding(false), StandardOutputEncoding = new UTF8Encoding(false),
            };
            psi.ArgumentList.Add("--guard"); psi.ArgumentList.Add(Environment.ProcessId.ToString()); psi.ArgumentList.Add(((long)hostHwnd).ToString());
            p = Process.Start(psi) ?? throw new Exception("没有启动");
        }
        catch (Exception e) { log("guard start failed", e.Message); guardRetry(); return; }
        browserDragGuard = p;
        var q = new BlockingCollection<string>(new ConcurrentQueue<string>(), 512);
        var drained = new ManualResetEventSlim(false);
        guardQ = q; guardDrained = drained;
        // 发：单独一条线程写，守护进程卡住也不会卡住界面
        var input = p.StandardInput;
        guardSender = new Thread(() =>
        {
            try { foreach (var s in q.GetConsumingEnumerable()) { input.Write(s); input.Write('\n'); input.Flush(); } }
            catch { }
            drained.Set();
        }) { IsBackground = true, Name = "guard-send" };
        guardSender.Start();
        // 收：一行一个事件，排到界面线程处理；卡顿记录（鼠标钩子晚了多久）直接记
        var output = p.StandardOutput;
        new Thread(() =>
        {
            try
            {
                string line;
                while ((line = output.ReadLine()) != null)
                {
                    if (line.StartsWith("HOOKLAG ", StringComparison.Ordinal)) { if (double.TryParse(line.AsSpan(8), NumberStyles.Float, CultureInfo.InvariantCulture, out var ms)) Perf.Hook(ms); continue; }
                    string l = line;
                    // 退出回调与读线程分别排队，忽略已经退出的守护进程留下的 BEGIN 等事件。
                    Js.Post(() => { if (browserDragGuard == p) onLine(l); });
                }
            }
            catch { }
        }) { IsBackground = true, Name = "guard-read" }.Start();
        ObserveProcessExit(p, child => Js.Post(() => onGuardExit(child)));
        guardSync(true);
    }

    // 进程可能已经退出，开启通知前就要挂好回调。
    static void ObserveProcessExit(Process process, Action<Process> onExit)
    {
        if (process.HasExited) { onExit(process); return; }
        process.Exited += (_, _) => onExit(process);
        process.EnableRaisingEvents = true;
    }

    // 守护进程没了：不是在退出就重启它（R16：10 分钟内 3 次都不行才提示）
    static void onGuardExit(Process p)
    {
        int code = -1; try { code = p.ExitCode; } catch { }
        if (browserDragGuard != p) { try { p.Dispose(); } catch { } return; }
        browserDragGuard = null;
        var q = guardQ; guardQ = null; try { q?.CompleteAdding(); } catch { }
        var sender = guardSender; guardSender = null;
        var drained = guardDrained; guardDrained = null;
        _ = Task.Run(() => { sender?.Join(); drained?.Dispose(); q?.Dispose(); });
        try { p.Dispose(); } catch { }
        interruptGuardGesture();
        log("drag guard exit", code);
        if (quitting) return;
        guardRetry();
    }

    static void guardRetry()
    {
        long now = Now; dragGuardRestarts.RemoveAll(x => now - x >= 600000);
        if (dragGuardRestarts.Count < 3)
        {
            dragGuardRestarts.Add(now);
            int delay = 3000 * dragGuardRestarts.Count;
            log("drag guard restart in", delay);
            setTimeout(() => { if (!quitting && browserDragGuard == null) startBrowserDragGuard(); }, delay);
            return;
        }
        toast(guardEverReady ? "浏览器拖动/缩放联动已停止，当前仍使用位置恢复。" : "浏览器拖动/缩放联动未启动，当前仍使用位置恢复。请发送日志排查。", "warn");
    }

    static bool guardSend(string line)
    {
        var q = guardQ;
        try { return q != null && q.TryAdd(line); }
        catch (InvalidOperationException) { return false; }
    }

    // 开始退出：先停钩子（守护进程继续守着窗口）
    static void stopBrowserDragGuard() => guardSend("HOOKS OFF");

    // 把“嵌进来的窗口原来什么样”发给守护进程（变了才发）。每半秒一次 + 加窗口时
    static readonly StringBuilder guardBuffer = new(1024);
    static void guardSync(bool force = false)
    {
        var at = away() ? null : activeTab();
        var sb = guardBuffer.Clear();
        foreach (var t in tabs)
        {
            if (t.hwnd == 0) continue;
            var hr = t.home ?? new Rc(120, 120, 1280, 800);
            if (sb.Length > 0) sb.Append(';');
            sb.Append((long)t.hwnd).Append(',').Append(t.windowPid != 0 ? t.windowPid : win32.pid(t.hwnd)).Append(',').Append(t.style).Append(',').Append(t.exstyle).Append(',')
              .Append(hr.x).Append(',').Append(hr.y).Append(',').Append(hr.w).Append(',').Append(hr.h).Append(',')
              .Append(t == at ? "a" : "-").Append(t.lifted ? "l" : "").Append(t.parked ? "p" : "").Append(t.deferred ? "h" : "").Append(t.mode == "dock" ? "d" : "").Append(t.ordinary ? "o" : "")
              .Append(',').Append(t.type);
        }
        if (!force && guardSnap == guardSent && sb.Equals(guardSnap.AsSpan())) return;
        string snap = sb.ToString();
        guardSnap = snap;
        if (guardQ == null || (!force && snap == guardSent)) return;
        if (guardSend("SET " + snap)) guardSent = snap;
    }

    // 正常退出的最后一步：告诉守护进程收工（还有没关掉的窗口就让它在指挥舱退出后恢复），等它收到
    static void guardFinish()
    {
        var q = guardQ; var drained = guardDrained;
        if (q == null) return;
        try
        {
            guardSync(true);
            if (guardSent != guardSnap || q.Count >= q.BoundedCapacity - 1)
            {
                while (q.TryTake(out _)) { }
                if (guardSend("SET " + guardSnap)) guardSent = guardSnap;
            }
            guardSend(guardSnap == "" ? "BYE" : "EXIT");
            q.CompleteAdding();
            drained?.Wait(600);
        }
        catch { }
    }
}
