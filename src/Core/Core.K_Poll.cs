using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 3520~3840 行：50ms 维护循环、焦点诊断、捕获外部窗口、浏览器标题栏拖动联动、点网页后把焦点还给网页
internal static partial class Core
{
    static bool scanning; static long parkedSweepAt = long.MinValue / 2, revealRetryAt, hostRectAskAt, hostRectAskFor = -1, parkSweepAt; static bool findErrLogged;
    static long pollTick;

    // R56c：只记录、不动焦点。左上角小框出现时，按的键是不是落在了指挥舱自己身上
    static long hostTypingAt;
    static void traceHostTyping(JsonNode input)
    {
        try
        {
            if (J.Truthy(J.Get(input, "control")) || J.Truthy(J.Get(input, "alt")) || J.Truthy(J.Get(input, "meta")) || Now - hostTypingAt < 3000) return;
            hostTypingAt = Now;
            string ime = J.Str(J.Get(input, "key")) == "Process" || J.Truthy(J.Get(input, "isComposing")) ? "ime" : "key";
            var t = activeTab(); nint f = W.ForegroundFocus();
            string where = f == 0 ? "none" : f == hostHwnd ? "frame" : "ui";
            bool editing = J.Truthy(J.Get(input, "editable"));
            log("ime typing on commander", editing ? "in-field" : "no-field", ime, where, t != null ? "tab " + t.type : "home", t != null && t.shellEditing ? "shell-editing" : "");
        }
        catch { }
    }

    // R55c：诊断“左上角小拼音框”：指挥舱在前台时，键盘焦点每换一次地方就记一行 focus owner
    static string focusTraceLast = ""; static int focusTraceCount; static long focusTraceMinute;
    sealed class FocusRec { public long at; public string where, tab; }
    static readonly List<FocusRec> focusHistory = new();   // R58：体检里看最近几次焦点去了哪

    static string focusWhere(Tab t)
    {
        nint f = W.ForegroundFocus();
        if (f == 0) return "none";
        if (f == hostHwnd) return "commander-frame";
        if (t != null && focusInsideBrowser(t, f)) return "browser " + t.type + " " + win32.cls(f);
        if (W.IsChild(hostHwnd, f) && win32.pid(f) == (uint)Environment.ProcessId) return "commander-ui " + win32.cls(f);
        return "other " + win32.cls(f) + (W.IsChild(hostHwnd, f) ? " child-of-commander" : "");
    }

    static string focusText(string where)
    {
        if (string.IsNullOrEmpty(where)) return "指挥舱不在最前面";
        if (where == "none") return "没有任何地方拿着键盘";
        if (where == "commander-frame") return "在指挥舱窗口上（不在任何输入框里）";
        if (where.StartsWith("browser "))
        {
            string kind = where.Split(' ')[1];
            return "在网页里（" + (kind switch { "chrome" => "谷歌分身", "ads" => "ADS 环境", "bit" => "比特环境", _ => kind }) + "）";
        }
        if (where.StartsWith("commander-ui")) return "在指挥舱的界面里";
        return "在别的窗口里" + (where.Contains("child-of-commander") ? "（嵌在指挥舱里的）" : "");
    }

    static void traceFocusOwner()
    {
        try
        {
            if (hostHwnd == 0 || mainWin == null || mainWin.IsDestroyed) return;
            var t = activeTab(); nint fgw = W.GetForegroundWindow();
            if (fgw != hostHwnd && !(t != null && t.lifted && fgw == t.hwnd)) { focusTraceLast = ""; return; }
            string where = fgw == hostHwnd ? focusWhere(t) : "browser " + t.type + " lifted";
            if (where == focusTraceLast) return;
            focusTraceLast = where;
            focusHistory.Add(new FocusRec { at = Now, where = where, tab = t != null ? t.type : "" }); if (focusHistory.Count > 12) focusHistory.RemoveAt(0);
            long minute = Now / 60000;
            if (minute != focusTraceMinute) { focusTraceMinute = minute; focusTraceCount = 0; }
            if (++focusTraceCount <= 30) log("focus owner", where, t != null && t.shellEditing ? "shell-editing" : "");
        }
        catch { }
    }

    static void startPoll() => setInterval(pollOnce, 50);

    static void pollOnce()
    {
        if (scanning || hostHwnd == 0) return;
        // R55：省 CPU：你在用别的程序、或者指挥舱最小化着，而且没有窗口正在打开 / 等着显示时，改成 0.25 秒一次
        pollTick++;
        if (pollTick % 5 != 0 && mainWin != null && !mainWin.IsDestroyed && pending.Count == 0 && !awaitingHostRect && !(activeTab()?.pendingReveal ?? false) && (away() || !mainWin.IsFocused)) return;
        scanning = true;
        try
        {
            // 这一轮所有在等窗口的启动，一次扫完（includeHidden：后台恢复的 / 已经藏起来的也算）
            var wanted = new Dictionary<uint, bool>();
            // R66：只剩后台恢复的窗口在等时，找窗口改成 0.2 秒一次
            bool quietOnly = pending.Count > 0 && pending.All(p => p.quiet);
            if (!quietOnly || pollTick % 4 == 0)
                foreach (var p in pending) if (p.pid != 0 && !quitting && !(p.nextEmbedTry != 0 && Now < p.nextEmbedTry)) wanted[p.pid] = (wanted.TryGetValue(p.pid, out var had) && had) || p.quiet || p.stowed;
            Dictionary<uint, nint> windows;
            try { windows = win32.mainWindowsOf(wanted); }
            catch (Exception e) { windows = new(); if (!findErrLogged) { findErrLogged = true; log("find windows", e.Message); } }
            foreach (var p in pending.ToList())
            {
                if (Now > p.deadline)
                {
                    drop(p);
                    if (p.ordinary) { toast("普通 Chrome 的窗口没有按时出现。可以检查桌面后重新打开。", "warn"); continue; }
                    // 我们自己启动的 Chrome 窗口一直没出现：把它关掉，别让它在屏幕外隐形地占着这个分身
                    if (p.type == "chrome" && p.child != null && !p.child.HasExited)
                    {
                        var c = p.child;
                        if (p.pipe != null) Js.Fire(Js.Catch(p.pipe.Send("Browser.close", new { }, 3000)));
                        setTimeout(() => { if (!c.HasExited) { try { c.Kill(); log("killed stuck chrome", p.name, c.Pid); } catch { } } }, 4000);
                    }
                    if (p.type == "bit" && !string.IsNullOrEmpty(p.bitId)) Js.Fire(Js.Catch(bit.close(p.bitId)));   // 比特环境窗口一直没出现：通过接口关掉
                    toast($"「{p.name}」的窗口没有出现，已放弃并关掉它，可以再点一次。", "warn");
                    continue;
                }
                if (p.type == "ads" && p.pid == 0 && Now >= p.nextScan) { p.nextScan = Now + 1500; scheduleAdsPid(p); }
                if (p.type == "bit" && p.pid == 0 && p.pidHint != 0 && Now - p.started > 3000) p.pid = p.pidHint;   // 调试连接没给进程号：用比特浏览器返回的
                if (!pending.Contains(p) || quitting || p.pid == 0) continue;
                nint h = windows.TryGetValue(p.pid, out var hh) ? hh : 0;
                if (h == 0 || W.IsHungAppWindow(h)) continue;
                if (p.nextEmbedTry != 0 && Now < p.nextEmbedTry) continue;
                try { addTab(p, h); drop(p); }
                catch (Exception e)
                {
                    p.nextEmbedTry = Now + 2000;
                    log("pending embed failed", p.type, p.pid, h, e.Message);
                    if (!p.embedWarned) { p.embedWarned = true; toast(e.Message, "warn"); }
                }
            }
            long tickAt = Now; var selected = activeTab();
            bool sweepParked = tickAt - parkedSweepAt >= 500;
            if (sweepParked) parkedSweepAt = tickAt;
            bool removed = false;
            var gone = new List<string>();
            foreach (var t in tabs.ToList())
            {
                if (!sweepParked && t != selected && t.parked && !t.deferred) continue;
                if (!W.IsWindow(t.hwnd))
                {
                    vanish(t, false); removed = true;
                    // R66：ADS / 比特的浏览器窗口自己没了：多半是浏览器崩溃或被客户端关掉
                    if (!quitting && (t.type is "ads" or "bit")) { log("browser window gone", t.type); gone.Add(!string.IsNullOrEmpty(t.name) ? t.name : t.type); }
                }
                else if (t.deferred && W.IsWindowVisible(t.hwnd)) W.ShowWindowAsync(t.hwnd, W.SW.HIDE);
            }
            if (removed) { layout(); push(); }
            if (gone.Count > 0) toast((gone.Count == 1 ? $"「{gone[0]}」的窗口" : $"「{string.Join("」「", gone.Take(3))}」{(gone.Count > 3 ? "等 " + gone.Count + " 个" : "")}窗口") + "关掉了。如果不是你关的，可能是浏览器崩溃了，在左边点它可以重新打开。", "warn");
            traceFocusOwner();
            imeLiftTick();   // R59
            updateCaption();
            clearHoverWhenInBrowser();
            retryNoActivate();
            checkStuckNoActivate();
            var at = activeTab();
            if (at != null && !overlay && !themeSyncBusy && !away())
            {
                long now = Now;
                if (awaitingHostRect)
                {
                    // R14：界面迟迟没报显示区位置：再推一次状态让界面重报
                    if (now - awaitingHostRectAt > 700 && now - hostRectAskAt > 700)
                    {
                        hostRectAskAt = now;
                        if (hostRectAskFor != hostLayoutEpoch) { hostRectAskFor = hostLayoutEpoch; log("host rect re-ask"); }
                        push();
                    }
                }
                else if (W.IsHungAppWindow(at.hwnd)) { }   // 浏览器正忙：先不动它
                else if (at.deferred || at.parked || (at.pendingReveal && now - at.pendingRevealAt > 700))
                {
                    // R14：该显示却还没显示：自己再摆一次。R16：忙着的按退避间隔再试
                    if (now - revealRetryAt > 250 && now >= at.busyUntil) { revealRetryAt = now; layout(); }
                }
                else if (at.mode == "dock") keepDocked(at);
                else
                {
                    // 界面层偶尔会盖到嵌入窗口上面：发现不在最上层就提回来（R59d：浮起来的不能这样提）
                    if (!at.lifted && !at.liftBusy && W.GetWindow(hostHwnd, GW_CHILD) != at.hwnd) win32.raise(at.hwnd);
                    keepEmbedded(at);
                }
            }
            // R16：切走时正忙、没停放成的后台窗口，每 0.5 秒补一次
            if (!themeSyncBusy && Now - parkSweepAt > 500)
            {
                parkSweepAt = Now;
                var pendingPark = tabs.FirstOrDefault(x => x != at && x.parkPending && !x.parked && !x.deferred && !(x.parkRetryAt > parkSweepAt) && W.IsWindow(x.hwnd));
                if (pendingPark != null) parkTab(pendingPark);
            }
        }
        catch (Exception e) { log("poll", e.ToString()); }
        scanning = false;
    }

    // ------------------------------------------------------------ 捕获外部窗口（用户亲手勾选）
    static async Task<List<JsonObject>> captureList()
    {
        var names = new Dictionary<uint, string>();
        foreach (var r in await processList()) names[r.pid] = r.name;
        var managed = new HashSet<nint>(tabs.Select(t => t.hwnd));
        return win32.topWindows()
            .Where(h => !managed.Contains(h) && h != hostHwnd)
            .Select(h => new JsonObject { ["hwnd"] = (long)h, ["title"] = win32.title(h), ["proc"] = names.TryGetValue(win32.pid(h), out var n) ? n : "" })
            .Where(x => J.Str(x["proc"]) is "chrome.exe" or "sunbrowser.exe").ToList();
    }

    // ------------------------------------------------------------ 浏览器标题栏拖动 / 缩放联动（原 lock-browser-drag.ps1，现在在指挥舱里的一条后台线程上跑）
    static Thread browserDragGuard; static readonly List<long> dragGuardRestarts = new();
    static nint gestureHwnd;

    static void refocusAfterGesture()
    {
        nint hwnd = gestureHwnd; gestureHwnd = 0;
        var t = activeTab();
        if (t != null && t.hwnd == hwnd) setTimeout(() => { if (activeTab() == t) activate(t); }, 0);
    }

    static bool returnPageFocus(Tab t, PagePointer intent, bool afterToolbar = false)
    {
        if (intent == null || t.pagePointer != intent || intent.epoch != selectionEpoch || activeTab() != t ||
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
        if (before != 0 && before != hostHwnd && !(W.IsChild(hostHwnd, before) && win32.pid(before) == (uint)Environment.ProcessId)) return false;
        if (!afterToolbar && (!W.GetCursorPos(out var point) || !ownsPoint(t, point.x, point.y))) return false;
        if (!responsive(t.hwnd, 25)) return false;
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

    static void startBrowserDragGuard()
    {
        if (hostHwnd == 0 || browserDragGuard != null) return;
        bool ready = false;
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
                if (accepted) { try { hostGestureStart("guard"); } catch { } mainWin.Activate(); gestureHwnd = hwnd; log("host gesture begin", hwnd, match.Groups[2].Value); }   // R59
                return;
            }
            var m2 = GPOINT.Match(line);
            if (m2.Success && windowGroup != null)
            {
                var point = new W.POINT { x = int.Parse(m2.Groups[2].Value), y = int.Parse(m2.Groups[3].Value) };
                if (m2.Groups[1].Value == "END") { if (windowGroup.End(point)) log("host gesture end"); try { hostGestureEnd(); } catch { } refocusAfterGesture(); }
                else windowGroup.Point(point);
            }
            else if (line == "CANCEL") { clearGesture(); try { hostGestureEnd(); } catch { } refocusAfterGesture(); }
        }
        void onLine(string line)
        {
            if (line == "READY") { ready = true; log("drag guard ready"); }
            else if (Regex.IsMatch(line, "^(BEGIN|POINT|END|CANCEL)( |$)")) { try { handleGesture(line); } catch (Exception e) { clearGesture(); log("host gesture error", e.Message); } }
            else if (Regex.IsMatch(line, @"^MINPRESS \d+$"))
            {
                var t = activeTab();
                if (t != null && t.hwnd == (nint)long.Parse(line[9..]) && !overlay && !away()) { t.nativeMinEpoch = selectionEpoch; t.nativeMinUntil = Now + 1500; }
            }
            else if (line.StartsWith("INPUTSTATE ")) observeBrowserInputState(line);
            else if (line.StartsWith("INPUTCHORD ")) observeInputShortcut(line);
            else if (line == "INPUTREADY") log("input shortcut observer ready");
            else if (line.StartsWith("FOCUS "))
            {
                var hit = GFOCUS.Match(line); var t = activeTab();
                if (hit.Success && t != null && t.hwnd == (nint)long.Parse(hit.Groups[1].Value)) onBrowserPointer(t, new W.POINT { x = int.Parse(hit.Groups[2].Value), y = int.Parse(hit.Groups[3].Value) }, long.Parse(hit.Groups[4].Value));
            }
            else if (line.StartsWith("ERROR")) log("drag guard native error", Js.Slice(line, 5, 205));
        }
        // 卡顿记录：鼠标按下这一下进到拖动保护时已经晚了多久（直接记，不用排到界面线程）
        CommanderCaptionGuard.Emit = line =>
        {
            if (line.StartsWith("HOOKLAG ")) { if (double.TryParse(line[8..], out var ms)) Perf.Hook(ms); return; }
            Js.Post(() => onLine(line));
        };
        nint hostAtStart = hostHwnd;
        int threadIdOf = 0;
        var th = new Thread(() =>
        {
            string err = null;
            try { CommanderCaptionGuard.Run(Environment.ProcessId, (long)hostAtStart); }
            catch (Exception e) { err = e.Message; }
            Js.Post(() =>
            {
                clearGesture();
                log("drag guard exit", err ?? "0");
                if (browserDragGuard != null && browserDragGuard.ManagedThreadId == threadIdOf) browserDragGuard = null; else return;
                if (quitting) return;
                // R16：意外退出先自己重启，10 分钟内重启 3 次都不行才提示
                long now = Now; dragGuardRestarts.RemoveAll(x => now - x >= 600000);
                if (dragGuardRestarts.Count < 3)
                {
                    dragGuardRestarts.Add(now);
                    int delay = 3000 * dragGuardRestarts.Count;
                    log("drag guard restart in", delay);
                    setTimeout(() => { if (!quitting && browserDragGuard == null) startBrowserDragGuard(); }, delay);
                    return;
                }
                toast(ready ? "浏览器拖动/缩放联动已停止，当前仍使用位置恢复。" : "浏览器拖动/缩放联动未启动，当前仍使用位置恢复。请发送日志排查。", "warn");
            });
        }) { IsBackground = true, Name = "drag-guard", Priority = ThreadPriority.Highest };
        browserDragGuard = th;
        th.Start();
        threadIdOf = th.ManagedThreadId;
    }

    static void stopBrowserDragGuard()
    {
        var th = browserDragGuard; browserDragGuard = null;
        if (th != null) { try { CommanderCaptionGuard.Stop(); } catch { } }
    }
}
