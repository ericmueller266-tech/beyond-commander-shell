using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text;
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

    // R67 C#：键盘焦点是不是在指挥舱自己的界面里。Electron 的界面窗口属于指挥舱自己的进程；WebView2 的网页窗口却是
    // msedgewebview2.exe 的（挂在界面控件下面的子窗口）。以前按“同一个进程”认，界面里的焦点全被当成“别的窗口”：
    // 切窗口 / 输入法握手时不把键盘交给网页、被挤到界面上的焦点也不放回网页（打字跑到指挥舱上、左上角冒小框）
    static bool isOwnUi(nint h)
    {
        if (h == 0 || h == hostHwnd) return false;
        nint web = 0; try { if (mainWin != null && !mainWin.IsDestroyed && mainWin.Web != null && mainWin.Web.IsHandleCreated) web = mainWin.Web.Handle; } catch { }
        if (web != 0 && (h == web || W.IsChild(web, h))) return true;
        return W.IsChild(hostHwnd, h) && win32.pid(h) == (uint)Environment.ProcessId;
    }

    static string focusWhere(Tab t)
    {
        nint f = W.ForegroundFocus();
        if (f == 0) return "none";
        if (f == hostHwnd) return "commander-frame";
        if (t != null && focusInsideBrowser(t, f)) return "browser " + t.type + " " + win32.cls(f);
        if (isOwnUi(f)) return "commander-ui " + win32.cls(f);
        return "other " + win32.cls(f) + (W.IsChild(hostHwnd, f) ? " child-of-commander" : "");
    }

    static string focusText(string where)
    {
        if (string.IsNullOrEmpty(where)) return "指挥舱不在最前面";
        if (where == "none") return "没有任何地方拿着键盘";
        if (where == "commander-frame") return "在指挥舱窗口上（不在任何输入框里）";
        if (where.StartsWith("browser ", StringComparison.Ordinal))
        {
            string kind = where.Split(' ')[1];
            return "在网页里（" + (kind switch { "chrome" => "谷歌分身", "ads" => "ADS 环境", "bit" => "比特环境", _ => kind }) + "）";
        }
        if (where.StartsWith("commander-ui", StringComparison.Ordinal)) return "在指挥舱的界面里";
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

    static string ExpireLaunch(Tab p)
    {
        if (!drop(p)) return null;
        p.cdp?.Close();
        if (p.ordinary) return "普通 Chrome 的窗口没有按时出现。可以检查桌面后重新打开。";
        // 仅终止本次启动且仍持有进程句柄的 Chrome。外部客户端的接口结果不能证明窗口已关闭。
        if (p.type == "chrome" && p.child is { HasExited: false } child)
        {
            if (p.pipe != null) Js.Fire(Js.Catch(p.pipe.Send("Browser.close", new { }, 3000)));
            setTimeout(() => { if (!child.HasExited) { child.Kill(); log("killed stuck chrome", p.name, child.Pid); } }, 4000);
        }
        if (p.type == "bit" && !string.IsNullOrEmpty(p.bitId)) Js.Fire(Js.Catch(bit.close(p.bitId)));
        return $"「{p.name}」未能按时接入，无法确认窗口已关闭。请检查浏览器后重试。";
    }

    static readonly List<Tab> pollSnapshot = new();
    static void pollOnce()
    {
        if (scanning || hostHwnd == 0) return;
        // 浮起的浏览器可自行激活，不一定触发工作台的 Activated。
        if (googleWindow != null) AlignGoogleWindow();
        // 后台且没有窗口等候显示时降频，最小化每秒一次，节能模式每半秒一次，其他模式每 250ms 一次。
        pollTick++;
        if (pollTick % (mainWin?.IsMinimized==true?20:comfortMode=="eco"?10:5) != 0 && mainWin != null && !mainWin.IsDestroyed && pending.Count == 0 && !awaitingHostRect && !(activeTab()?.pendingReveal ?? false) && (away() || !mainWin.IsFocused)) return;
        scanning = true;
        try
        {
            // 这一轮所有在等窗口的启动，一次扫完（includeHidden：后台恢复的 / 已经藏起来的也算）
            if (pending.Count != 0)
            {
                var wanted = new Dictionary<uint, bool>();
                // R66：只剩后台恢复的窗口在等时，找窗口改成 0.2 秒一次
                bool quietOnly = pending.Count > 0 && pending.All(p => p.quiet);
                if (!quietOnly || pollTick % 4 == 0)
                    foreach (var p in pending) if (p.pid != 0 && !quitting && !(p.nextEmbedTry != 0 && Now < p.nextEmbedTry)) wanted[p.pid] = (wanted.TryGetValue(p.pid, out var had) && had) || p.quiet || p.hidden || p.stowed;
                Dictionary<uint, nint> windows;
                try { windows = win32.mainWindowsOf(wanted); }
                catch (Exception e) { windows = new(); if (!findErrLogged) { findErrLogged = true; log("find windows", e.Message); } }
                foreach (var p in pending.ToList())
                {
                    if (Now > p.deadline)
                    {
                        if (ExpireLaunch(p) is string warning) toast(warning, "warn");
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
                        if (!p.embedWarned) { p.embedWarned = true; toast(Friendly.HasChinese(e.Message) ? Friendly.Why(e) : "浏览器窗口没能放进指挥舱：" + Friendly.Why(e), "warn"); }
                    }
                }
            }
            long tickAt = Now; var selected = activeTab();
            bool sweepParked = tickAt - parkedSweepAt >= 500;
            if (sweepParked) parkedSweepAt = tickAt;
            bool removed = false;
            List<string> gone = null;
            pollSnapshot.AddRange(tabs);
            foreach (var t in pollSnapshot)
            {
                if (!sweepParked && t != selected && t.parked && !t.deferred) continue;
                if (!t.OwnsWindow)
                {
                    vanish(t, false); removed = true;
                    if(t.type==SdType&&!quitting&&!sdChanging.Contains(t.key))Js.Fire(SdReattach(t.key));
                    // R66：ADS / 比特的浏览器窗口自己没了：多半是浏览器崩溃或被客户端关掉
                    if (!quitting && (t.type is "ads" or "bit")) { log("browser window gone", t.type); (gone ??= new()).Add(!string.IsNullOrEmpty(t.name) ? t.name : t.type); }
                }
                else if (SdRouteTray(t)){selected=activeTab();continue;}
                else if (SdHideBackground(t,selected)) continue;
                else if (t.deferred && W.IsWindowVisible(t.hwnd))
                {
                    handoffForegroundToHost(t.hwnd);
                    W.ShowWindowAsync(t.hwnd, W.SW.HIDE);
                }
            }
            if (removed) { layout(); push(); }
            if (gone != null) toast((gone.Count == 1 ? $"「{gone[0]}」的窗口" : $"「{string.Join("」「", gone.Take(3))}」{(gone.Count > 3 ? "等 " + gone.Count + " 个" : "")}窗口") + "关掉了。如果不是你关的，可能是浏览器崩溃了，在左边点它可以重新打开。", "warn");
            traceFocusOwner();
            imeLiftTick();   // R59
            // 弹窗开着时浏览器不许露出来：监视器跟着弹窗开关；每一圈再兜底查一次（Core.F3_Cover.cs）
            coverWatch(coverWanted());
            if (coverWanted()) keepUnderDialog();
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
                    if (!hostGesture && at.OwnsWindow && W.GetParent(at.hwnd)==hostHwnd && !at.lifted && !at.liftBusy && W.GetWindow(hostHwnd, GW_CHILD) != at.hwnd) win32.raise(at.hwnd);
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
        finally { pollSnapshot.Clear(); scanning = false; }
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
            else if (GGESTURE.IsMatch(line)) { try { handleGesture(line); } catch (Exception e) { clearGesture(); log("host gesture error", e.Message); } }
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
            else if (line.StartsWith("ERROR", StringComparison.Ordinal)) log("drag guard native error", Js.Slice(line, 5, 205));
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
                    Js.Post(() => onLine(l));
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
        windowGroup?.Cancel();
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

    // 后台线程上的异常马上要让指挥舱退出了：子窗口会跟着指挥舱一起被销毁，先把它们放回桌面（最多 4 秒），剩下的交给守护进程
    static int fatalOnce;
    public static void OnFatal()
    {
        if (Interlocked.Exchange(ref fatalOnce, 1) != 0) return;
        try
        {
            Log.Write("fatal: commander is going down, putting browser windows back on the desktop");
            Log.FlushSync();
            string snap = guardSnap;
            if (!string.IsNullOrEmpty(snap))
            {
                List<string> notes = null;
                var th = new Thread(() => { try { notes = Guard.Rescue(snap, 400); } catch { } }) { IsBackground = true, Name = "fatal-rescue" };
                th.Start();
                if (!th.Join(4000)) Log.Write("fatal rescue timed out");
                if (notes != null) foreach (var n in notes) Log.Write("fatal rescue", n);
            }
        }
        catch { }
        try { Log.FlushSync(); } catch { }
    }
}
