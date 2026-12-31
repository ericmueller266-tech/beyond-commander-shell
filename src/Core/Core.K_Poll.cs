using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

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
