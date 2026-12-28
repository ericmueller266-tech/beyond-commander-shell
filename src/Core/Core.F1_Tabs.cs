using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal sealed class PagePointer { public long epoch; public string target; public nint focus; public long at; }

// main.js 第 1480~2000 行：分身列表、受控窗口状态、snapshot、摆放、输入法唤醒
internal static partial class Core
{
    static readonly HashSet<string> deleting = new();   // 正在后台删除的分身：列表里马上消失
    static (string root, long until, List<string> names)? profileListing;

    static List<string> listProfiles()
    {
        string root = profilesRoot();
        if (profileListing == null || profileListing.Value.root != root || Now >= profileListing.Value.until)
        {
            // R66：每次刷新界面都要列一遍分身文件夹：30 秒内用上次列的；新建 / 删除时立刻重列
            profileListing = (root, Now + 30000, ChromeProfiles.List(root));
        }
        return profileListing.Value.names.Where(n => !deleting.Contains(n)).ToList();
    }

    // ------------------------------------------------------------ 受控窗口
    public static MainForm mainWin;
    public static nint hostHwnd;
    static HostRectIn hostRect;
    public static bool overlay;
    // R24：锁屏。锁着时当作“界面整个盖住了浏览器”。overlay = 弹窗盖着（界面报上来的）或者锁着
    static bool modalOverlay;
    public static AppLock appLock;

    static void initAppLock()
    {
        appLock = new AppLock(Path.Combine(ROOT, "lock.json"), on =>
        {
            overlay = on || modalOverlay;
            desktopPet?.SuspendPet(on);
            googleWindow?.Suspend(on);
            if (on) { WarnCard.Dismiss(); UnreadCard.Dismiss(); ReplyCard.HideForLock(); finishMenu(null); }
            layout(); push();
            // 浏览器藏起来以后，按键要有地方去：交给指挥舱界面（只在指挥舱本来就在前台时）
            if (on) { try { if (mainWin != null && !mainWin.IsDestroyed && mainWin.IsFocused) mainWin.FocusWeb(); } catch { } }
            else refocusSoon();   // R36：解锁后把焦点还给网页
        });
        overlay = appLock.Locked;   // 设了锁：一启动就是锁着的
    }

    // R36：弹窗关掉 / 解锁以后，指挥舱在前台、鼠标不在侧栏上，就把焦点还给正在用的那个窗口
    static void refocusSoon(int ms = 150)
    {
        long from = Now;
        setTimeout(() =>
        {
            var t = activeTab();
            if (hostKeyAt >= from) return;   // 这期间你已经在指挥舱界面里打字了
            if (t != null && !overlay && !themeSyncBusy && !quitting && mainWin != null && !mainWin.IsDestroyed && mainWin.IsFocused && cursorInHost()) activate(t);
        }, ms);
    }

    static bool themeSyncBusy;
    static readonly List<Tab> tabs = new();
    static readonly List<Tab> pending = new();
    static int? activeId;
    static int seq;
    static long selectionEpoch;
    static WindowGroup windowGroup;
    static PlacementQueue placementQueue;
    static long hostLayoutEpoch;
    static bool awaitingHostRect;
    static long awaitingHostRectAt;
    static int? pendingActivationId;

    static JsonObject wsState(string key, Dictionary<string, Tab> open, HashSet<string> starting)
    {
        if (open.TryGetValue(key, out var t)) return new JsonObject { ["state"] = "open", ["tabId"] = t.id, ["unread"] = t.unread, ["patchHealth"] = t.frozen ? "" : (t.patchHealth ?? ""), ["frozen"] = t.frozen };   // R60：冻着的窗口补丁查不到是正常的
        if (starting.Contains(key)) return new JsonObject { ["state"] = "starting", ["tabId"] = null };
        if (releasedKeys.Contains(key)) return new JsonObject { ["state"] = "released", ["tabId"] = null };   // 释放成独立窗口了，在指挥舱外面跑
        return new JsonObject { ["state"] = "closed", ["tabId"] = null, ["restored"] = restoredKeys.Contains(key) };
    }

    static JsonObject merge(JsonObject a, JsonObject b) { foreach (var (k, v) in b.ToList()) { b.Remove(k); a[k] = v; } return a; }

    static JsonObject snapshot()
    {
        if (appLock?.Locked == true) return LockedSnapshot();
        var open = new Dictionary<string, Tab>(); var starting = new HashSet<string>(pending.Select(p => p.key ?? ""));
        foreach (var t in tabs) if (!open.ContainsKey(t.key ?? "")) open[t.key ?? ""] = t;
        var added = new HashSet<string>(config.adsWorkspaces.Select(a => a.userId));
        var bitAdded = new HashSet<string>(config.bitWorkspaces.Select(b => b.id));
        var ordinaryChrome = new HashSet<string>(config.ordinaryChrome);
        JsonNode iconOf(string key) => config.icons.TryGetValue(key, out var ic) ? J.Node(ic) : null;
        string groupOf(string key) => config.groupOf.TryGetValue(key, out var g) ? g : null;
        string get(Dictionary<string, string> d, string key) => d.TryGetValue(key, out var v) ? v : "";
        var workspaces = new JsonArray();
        foreach (var n in listProfiles())
        {
            string key = "chrome:" + n.ToLowerInvariant();
            workspaces.Add(merge(new JsonObject { ["key"] = key, ["type"] = "chrome", ["name"] = n, ["ordinary"] = ordinaryChrome.Contains(key), ["alias"] = get(config.aliases, key), ["note"] = get(config.notes, key), ["icon"] = iconOf(key), ["group"] = groupOf(key) }, wsState(key, open, starting)));
        }
        foreach (var a in config.adsWorkspaces)
        {
            string key = "ads:" + a.userId;
            workspaces.Add(merge(new JsonObject { ["key"] = key, ["type"] = "ads", ["name"] = a.name != "" ? a.name : ("环境 " + a.serial), ["alias"] = get(config.aliases, key), ["serial"] = a.serial, ["userId"] = a.userId, ["note"] = get(config.notes, key), ["icon"] = iconOf(key), ["group"] = groupOf(key) }, wsState(key, open, starting)));
        }
        foreach (var b in config.bitWorkspaces)
        {
            string key = "bit:" + b.id;
            workspaces.Add(merge(new JsonObject { ["key"] = key, ["type"] = "bit", ["name"] = b.name != "" ? b.name : ("比特环境 " + b.seq), ["alias"] = get(config.aliases, key), ["seq"] = b.seq, ["bitId"] = b.id, ["remark"] = b.remark, ["note"] = get(config.notes, key), ["icon"] = iconOf(key), ["group"] = groupOf(key) }, wsState(key, open, starting)));
        }
        if(SdProfiles!=null)foreach(var pair in SdProfiles){
            string key=pair.Key;
            if(!key.StartsWith(SdPrefix,StringComparison.Ordinal))continue;
            if(sdLaunches.ContainsKey(key))starting.Add(key);
            workspaces.Add(merge(new JsonObject { ["key"]=key,["type"]=SdType,["name"]="信号桌面端 · "+J.Str(pair.Value),["alias"]=get(config.aliases,key),["note"]=get(config.notes,key),["icon"]=iconOf(key),["group"]=groupOf(key) },wsState(key,open,starting)));
        }
        var hl = Health.Mon.List();
        var bgLevels = new JsonObject();
        if (bgSaver != null) foreach (var t in tabs.Where(t => !string.IsNullOrEmpty(t.key))) bgLevels[t.key] = bgSaver.levelOf(t.windowPid);
        return new JsonObject
        {
            ["engines"] = new JsonObject
            {
                ["chrome"] = engines.chrome != "", ["chromePath"] = engines.chrome, ["ads"] = engines.ads, ["adsBase"] = engines.adsBase, ["adsUrl"] = config.adsUrl ?? "", ["adsInstalled"] = engines.adsInstalled,
                ["bit"] = engines.bit, ["bitBase"] = bit.Base, ["bitInstalled"] = engines.bitInstalled, ["signal"] = engines.signal,
                ["adsListError"] = adsListError, ["bitListError"] = bitListError,   // R67 C#
                ["signalHealth"] = new JsonObject { ["label"] = signalHealth.label, ["ready"] = signalHealth.ready }, ["hy"] = J.Node(hyState()),
            },
            ["workspaces"] = workspaces,
            ["mutedBrowsers"] = J.Node(config.mutedBrowsers), ["autoLaunch"] = J.Node(config.autoLaunch),
            ["lightStartup"] = lightStartup, ["greenMode"] = greenGlobal, ["greenOverrides"] = J.Get(config.extra, "greenOverrides")?.DeepClone() as JsonObject ?? new JsonObject(),
            ["health"] = new JsonObject { ["level"] = Health.Mon.Level(), ["n"] = hl.Count(x => x.kind != "mark" && x.level != "info" && Now - x.last < 600000) },
            ["bgModes"] = J.Node(config.bgModes ?? new Dictionary<string, string>()), ["bgSaver"] = config.bgSaver != false, ["bgSaverReady"] = bgSaver != null, ["bgLevels"] = bgLevels,
            ["groups"] = J.Node(config.groups),
            ["sidebarOrder"] = J.Node(config.sidebarOrder),
            ["external"] = new JsonArray(tabs.Where(t => !isWsKey(t.key)).Select(t => (JsonNode)new JsonObject { ["id"] = t.id, ["type"] = t.type, ["name"] = t.name, ["unread"] = t.unread }).ToArray()),
            ["unreadTotal"] = unreadTotal,
            ["adsAll"] = new JsonArray(adsList.Take(100).Select(r => (JsonNode)new JsonObject { ["id"] = adsUserId(r), ["name"] = J.S(r, "name"), ["serial"] = adsSerial(r), ["group"] = J.S(r, "group_name"), ["added"] = added.Contains(adsUserId(r)) }).ToArray()),
            ["bitAll"] = new JsonArray(bitList.Take(500).Select(b => { var o = J.Node(b).AsObject(); o["added"] = bitAdded.Contains(b.id); return (JsonNode)o; }).ToArray()),
            ["downloadFolder"] = config.downloadFolder, ["profilesRoot"] = profilesRoot(),
            ["navMode"] = navShown(activeTab()), ["activeId"] = activeId, ["shownId"] = shownId(), ["layoutEpoch"] = hostLayoutEpoch, ["hasKey"] = config.adsKey != "", ["locked"] = appLock.Locked, ["lock"] = J.Node(appLock.Info()),
            ["hasBitKey"] = config.bitKey != "", ["bitUrl"] = config.bitUrl ?? "", ["embedding"] = true, ["restoreOnStart"] = config.restoreOnStart != false, ["noticeVersion"] = config.noticeVersion, ["adsServiceMode"] = config.adsServiceMode == true,
            ["roundWindow"] = config.roundWindow != false, ["compatDisplay"] = config.compatDisplay == true, ["compatDisplayOn"] = COMPAT_DISPLAY, ["embedMode"] = config.embedMode, ["theme"] = config.theme,
        };
    }

    // 同一段操作里多处都会要求刷新界面：合并成一次，在这段操作做完时立刻发出
    static bool pushQueued;
    static void sendState() { pushQueued = false; if (!themeSyncBusy && mainWin != null && !mainWin.IsDestroyed) mainWin.Send("state", snapshot()); }
    static void push() { if (pushQueued) return; pushQueued = true; Js.Post(sendState); }

    static void sendSelection()
    {
        if (pushQueued || mainWin == null || mainWin.IsDestroyed || themeSyncBusy || appLock.Locked) { push(); return; }
        mainWin.Send("selection", new JsonObject { ["activeId"] = activeId, ["shownId"] = shownId(), ["layoutEpoch"] = hostLayoutEpoch, ["navMode"] = navShown(activeTab()) });
    }

    public static void toast(string text, string kind = "info")
    {
        log(text);
        if(mainWin==null || quitting)return;
        if(Js.OnUi)DeliverNotice(text,kind);
        else Js.Post(()=>DeliverNotice(text,kind));
    }

    static Rc physicalRect()
    {
        if (hostRect == null || mainWin == null) return null;
        double scale = mainWin.ScaleFactor * mainWin.ZoomFactor;
        int left=R(hostRect.x*scale), top=R(hostRect.y*scale);
        return new Rc(left,top,Math.Max(1,R((hostRect.x+hostRect.w)*scale)-left),Math.Max(1,R((hostRect.y+hostRect.h)*scale)-top));
    }
    static int R(double v) => (int)Math.Round(v, MidpointRounding.AwayFromZero);

    // The 50 ms window monitor calls this repeatedly. Validate the slot on every
    // lookup so removal/reorder cannot leave a stale Tab reference behind.
    static int activeSlot;
    static Tab activeTab()
    {
        if (activeId is not int id) return null;
        if ((uint)activeSlot < (uint)tabs.Count && tabs[activeSlot].id == id) return tabs[activeSlot];
        for (int i=0;i<tabs.Count;i++)
            if (tabs[i].id == id) { activeSlot=i; return tabs[i]; }
        return null;
    }

    // 正在看的窗口已经摆好、露出来了。界面据此撤掉垫在显示区下面的“窗口载入中”动画：
    // 以前只要开着浏览器，动画就一直垫在下面，点进网页（浏览器换成独立窗口）、最小化再还原的那一两帧浏览器没画出来，动画就闪一下
    static int? shownId() { var t = activeTab(); return t != null && !t.pendingReveal && t.revealedAt != 0 ? t.id : null; }

    // 显示区在屏幕上的位置（物理像素）：停靠模式用屏幕坐标，子窗口用指挥舱窗口内坐标
    static Rc targetRect(Tab t)
    {
        var r = physicalRect(); if (r == null || t.mode != "dock") return r;
        var p = new W.POINT { x = r.x, y = r.y }; W.ClientToScreen(hostHwnd, ref p);
        // targetRect is the visible viewport. embedFrame already moves the clipped menu above it.
        return new Rc(p.x, p.y, r.w, r.h);
    }

    // 前台顶层窗口消失时，Windows 可能激活下层的其他应用。只交还当前托管窗口的前台。
    static void handoffForegroundToHost(nint hwnd)
    {
        if (hwnd != 0 && hostHwnd != 0 && !W.IsIconic(hostHwnd) &&
            W.IsWindowVisible(hostHwnd) && W.GetForegroundWindow() == hwnd)
            W.SetForegroundWindow(hostHwnd);
    }

    // 刚停泵的窗口还不会被系统标为无响应。隐藏请求交给目标队列，
    // 在它恢复之前，维护计时器不再为同一个窗口重复排队。
    static void hideOwnedWindow(Tab t)
    {
        var h = t.hwnd;
        if (t.pendingHideWindow == h && !responsive(h, 1)) return;
        if (t.hwnd != h || !t.OwnsWindow) return;
        handoffForegroundToHost(h);
        if (W.ShowWindowAsync(h, W.SW.HIDE)) t.pendingHideWindow = h;
    }

    static void showTab(Tab t, bool on)
    {
        if (!t.OwnsWindow) return;
        if(t.type==SdType){
            if(on)t.signalTrayArmed=false;
            else SdMask(t);
        }
        t.wantShown = on;
        // 快速切回时，显示请求也必须排在先前的隐藏之后。
        bool pendingHide = t.pendingHideWindow == t.hwnd;
        if (on) t.pendingHideWindow = 0;
        if (!on && (t.lifted || t.mode == "dock")) hideOwnedWindow(t);
        else if (on && t.mode == "dock" && !pendingHide)
        {
            // 正常停靠窗要先显示再交接前台。目标停泵时只投递显示请求，不能让工作台等它恢复。
            var h = t.hwnd;
            bool ready = responsive(h, 25);
            if (!t.OwnsWindow || t.hwnd != h || t.wantShown != true) return;
            if (ready) W.ShowWindow(h, W.SW.SHOWNA);
            else win32.show(h, true);
        }
        else win32.show(t.hwnd, on);
    }

    static void placeTab(Tab t, Rc r, bool reveal = false)
    {
        if (reveal) { t.pendingReveal = true; t.pendingRevealAt = Now; }
        if (placementQueue == null) return;
        placementQueue.Set(new GroupMember { hwnd = t.hwnd, pid = t.windowPid, tab = t, epoch = hostLayoutEpoch, reveal = t.pendingReveal }, r);
    }

    sealed class SwitchStat { public long at; public long ms; public int moves; public bool pre; }

    static void initWindowGroup()
    {
        uint hostPid = (uint)Environment.ProcessId;
        windowGroup = new WindowGroup(
            member => !quitting && W.IsWindow(hostHwnd) && win32.pid(hostHwnd) == hostPid &&
                activeTab() != null && activeTab().hwnd == member.hwnd && W.IsWindow(member.hwnd) &&
                win32.pid(member.hwnd) == member.pid && W.GetParent(member.hwnd) == hostHwnd,
            frame =>
            {
                if (mainWin.IsDestroyed || mainWin.IsMinimized || mainWin.IsMaximized) return;
                W.SetWindowPos(hostHwnd, 0, frame.x, frame.y, frame.w, frame.h, W.SWP.NOZORDER | W.SWP.NOACTIVATE | W.SWP.ASYNC);
            },
            e => log("window group apply error", e.Message));
        placementQueue = new PlacementQueue(
            member => !quitting && tabs.Contains(member.tab) && activeTab() == member.tab &&
                !awaitingHostRect && member.epoch == hostLayoutEpoch && !member.tab.parked && !member.tab.deferred && !overlay && !themeSyncBusy && !away() && !(member.reveal && held(member.tab)) &&
                member.tab.hwnd==member.hwnd && member.tab.OwnsWindow && member.pid != 0 && W.IsWindow(member.hwnd) && win32.pid(member.hwnd) == member.pid,
            (member, frame) =>
            {
                var tab = member.tab;
                if (tab.topMeasuring) return;
                ApplyGlass(tab);
                tab.placedAt = Now;
                if (tab.switchStatObj is SwitchStat st0 && !member.reveal && tab.placedAt - st0.at < 1500) st0.moves++;
                // 先摆好当前窗口。输入焦点稳定后由 imeLiftTick 切换父窗口，避免每次快速选择都同步重挂。
                timedNative("placement " + tab.type + " " + member.epoch, () =>
                {
                    if (tab.mode == "dock" && tab.type == SdType){
                        var bounds=embedFrame(tab,frame);
                        topClip(tab,bounds.w,bounds.h,topInset(tab));
                        win32.placeDock(member.hwnd,bounds);
                    }
                    else if (tab.mode == "dock") win32.placeDock(member.hwnd, frame);
                    else if (tab.lifted) placeLiftedNow(tab, frame);
                    else
                    {
                        var f = embedFrame(tab, frame);
                        int inset = topInset(tab);
                        if (inset != 0 || tab.type == SdType) topClip(tab, f.w, f.h, inset);
                        win32.place(member.hwnd, f);
                    }
                });
                clearTimeout(tab.sizeCheckTimer);
                tab.sizeCheckTimer = setTimeout(() =>
                {
                    if (activeTab() == tab && member.epoch == hostLayoutEpoch && !awaitingHostRect && !overlay && !away() && tab.OwnsWindow){
                        checkSize(tab, frame);
                        if(tab.mode=="dock" && tab.type==SdType && !sdChanging.Contains(tab.key))keepDocked(tab);
                    }
                }, 200);
                if (member.reveal && tab.clipKey == "measuring" && !topMeasureWanted(tab) && topInset(tab)==0) unclip(tab);
                if (member.reveal && topMeasureWanted(tab))
                {   // 还没量过原生顶栏：先在看不见的状态下量，量完再走下面的显示流程（显示区一直是加载动画）
                    timedNative("measure " + member.epoch, () => topMeasureInPlace(tab));
                    return;
                }
                if (member.reveal)
                {
                    bool firstShow = tab.revealedAt == 0;
                    tab.pendingReveal = false;
                    tab.revealedAt = Now;
                    if (tab.selectAt != 0 && tab.revealedAt - tab.selectAt > 400) log("slow reveal", tab.type, tab.revealedAt - tab.selectAt, "ms");
                    // R54：每次切窗口都记一行“switch”
                    {
                        var st = new SwitchStat { at = tab.revealedAt, ms = tab.selectAt != 0 ? tab.revealedAt - tab.selectAt : -1, moves = 0, pre = tab.prewarmAt != 0 && tab.revealedAt - tab.prewarmAt < 15000 };
                        tab.switchStatObj = st;
                        setTimeout(() => { if (tab.switchStatObj == st) { log("switch", tab.type, "reveal", st.ms, "ms", "moves", st.moves, "wake", !string.IsNullOrEmpty(tab.inputWakeSkip) ? tab.inputWakeSkip : (tab.inputWakeOkAt >= st.at ? "ok" : "-"), "pre", st.pre ? "yes" : "no"); tab.switchStatObj = null; } }, 1500);
                    }
                    tab.selectAt = 0;
                    if (tab.lifted && !hostGesture && (W.GetForegroundWindow()==hostHwnd || tabs.Any(x=>x.hwnd==W.GetForegroundWindow() && x.OwnsWindow)))
                    {   // R59h：新的独立窗口放到还没藏的旧窗口上面
                        var old = tabs.FirstOrDefault(o => o != tab && o.lifted && o.OwnsWindow && W.IsWindowVisible(o.hwnd));
                        if (old != null && W.GetWindow(old.hwnd, GW_OWNER) == hostHwnd &&
                            W.GetWindow(member.hwnd, GW_OWNER) == hostHwnd)
                        {
                            var above = W.GetWindow(old.hwnd, GW_HWNDPREV);
                            // 不借用置顶窗口的层级，也不改变主窗口相对其他程序的位置。
                            if (above != member.hwnd && (above==0 || ((above==hostHwnd || above==WorkspaceAnchor() || tabs.Any(x=>x.hwnd==above && x.OwnsWindow)) && (W.ExStyle(above)&WS_EX_TOPMOST)==0)))
                            {
                                timedNative("z-order " + member.epoch, () => W.SetWindowPos(member.hwnd, above,
                                    0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOACTIVATE |
                                    W.SWP.NOOWNERZORDER | W.SWP.ASYNC));
                            }
                        }
                    }
                    // R19：显示之前先把左边那圈边框剪掉
                    var clipRect = new W.RECT { left = 0, top = 0, right = frame.w + tab.inL + tab.inR, bottom = frame.h + topInset(tab) + tab.inB };
                    bool wantClip = tab.type == SdType || (tab.inL != 0 || tab.inR != 0 || tab.inB != 0 || topInset(tab) != 0) && clipWanted(tab);
                    if (firstShow && tab.mode != "dock" && !tab.lifted)
                    {
                        // 新窗口第一次露出来：浏览器刚从隐藏变可见、又刚改了大小，第一帧还没画好时那块是黑的（“刚创建时有黑边”）。
                        // 先用空区域显示（浏览器在画、屏幕上看不见），等它按新大小画好再露出来；这期间加载动画一直盖着
                        nint hidden = W.CreateRectRgn(0, 0, 0, 0);
                        if (hidden != 0 && timedNative("paint first " + member.epoch, () => W.SetWindowRgn(tab.hwnd, hidden, false)) != 0) tab.clipKey = "first-paint";
                        else if (hidden != 0) W.DeleteObject(hidden);
                        timedNative("show " + member.epoch, () => showTab(tab, true));
                        nudgeVisibility(tab);
                        setTimeout(() =>
                        {
                            if (quitting || !tabs.Contains(tab) || !tab.OwnsWindow || tab.clipKey != "first-paint") { Js.Post(sendSelection); return; }
                            if(activeTab()!=tab||overlay||away()||awaitingHostRect){
                                tab.pendingReveal=true;Js.Post(sendSelection);return;
                            }
                            if(isBrowserTab(tab)&&clipWanted(tab)&&targetRect(tab) is {} latest){
                                var bounds=embedFrame(tab,latest);
                                topClip(tab,bounds.w,bounds.h,topInset(tab));
                            }else if (wantClip) clip(tab, clipRect); else unclip(tab);
                            Js.Post(sendSelection);   // 画好了：撤掉加载动画
                        }, 260);
                    }
                    else
                    {
                        if (wantClip) clip(tab, clipRect);
                        timedNative("show " + member.epoch, () => showTab(tab, true));
                        Js.Post(sendSelection);   // 告诉界面：这个窗口露出来了，撤掉下面的加载动画
                        nudgeVisibility(tab);
                    }
                    if (pendingActivationId == tab.id) { pendingActivationId = null; if (hostKeyAt < tab.pickedAt) timedNative("activate " + member.epoch, () => activate(tab)); }   // R36：点完左侧马上在搜索框里打字的，不抢焦点
                }
            },
            e => log("window placement error", e.Message));
    }

    // 主窗口最小化 / 最大化 / 还原（照 mainWin.on('minimize' ...)）
    public static void OnWindowStateChanged(FormWindowState prev, FormWindowState now)
    {
        if (windowGroup == null || placementQueue == null) return;
        void mode(string next) { windowGroup.SetMode(next); placementQueue.Clear(); }
        if (now == FormWindowState.Minimized) { log("host minimized"); mode("minimized"); }
        else if (now == FormWindowState.Maximized) mode("maximized");
        else mode("normal");
        if (mainWin.Visible && now != FormWindowState.Minimized && !quitting) rememberWindow();
        sendMax();
        afterHostStateChanged(prev, now);   // R67 C#
        fineTimers(!away());
        guardSync();
    }

    // R19：Chrome 的窗口左、右、下各带一圈系统边框：摆放时把窗口往左多放出这一圈，再用窗口区域剪掉
    // 同一种浏览器、同一个缩放比例下量到的边框（左 / 右 / 下）：给还没显示过的新窗口先用
    static readonly Dictionary<string, (int l, int r, int b)> lastInsets = new();
    static int measureLeftInset(Tab t)
    {
        int l = win32.leftInset(t.hwnd);
        var eg = win32.edgeInsets(t.hwnd);
        // 还没显示过的浏览器量不到边框（得到 0），第一次显示后才量到真实值（150% 缩放下 ADS 是 11），窗口要再挪一次：
        // 看起来就是新打开的窗口切过去时「跳一下」（日志：frame inset ads 0 -> 11，switch ... moves 2）。
        // 先用同类浏览器上次量到的值，显示后量到的照常更新。
        string insetKey = t.type + "@" + W.GetDpiForWindow(t.hwnd);
        bool browser = t.type is "chrome" or "ads" or "bit";
        if (browser && !lastInsets.ContainsKey(insetKey) && config.navTopH.TryGetValue("inset:" + insetKey + ":l", out int sl) &&
            config.navTopH.TryGetValue("inset:" + insetKey + ":r", out int sr) && config.navTopH.TryGetValue("inset:" + insetKey + ":b", out int sb))
            lastInsets[insetKey] = (sl, sr, sb);   // 上次运行量到、存在设置里的（和顶栏高度存在一起）
        if (browser && l == 0 && eg.r == 0 && eg.b == 0 && t.revealedAt == 0 && lastInsets.TryGetValue(insetKey, out var known)) { l = known.l; eg = (known.r, known.b); }
        else if (browser && (l != 0 || eg.r != 0 || eg.b != 0) && (!lastInsets.TryGetValue(insetKey, out var had) || had != (l, eg.r, eg.b)))
        {
            lastInsets[insetKey] = (l, eg.r, eg.b);
            config.navTopH["inset:" + insetKey + ":l"] = l; config.navTopH["inset:" + insetKey + ":r"] = eg.r; config.navTopH["inset:" + insetKey + ":b"] = eg.b;
            saveNav();
        }
        if (l != 0) win32.lastInL = l;                                  // R20：给还没显示过的浏览器嵌入时参考
        if (l != t.inL) { log("frame inset", t.type, t.inL, "->", l, "dpi", W.GetDpiForWindow(t.hwnd)); t.inL = l; t.clipKey = ""; }
        if (eg.r != t.inR || eg.b != t.inB) { log("frame inset rb", t.type, t.inR + "/" + t.inB, "->", eg.r + "/" + eg.b); t.inR = eg.r; t.inB = eg.b; t.clipKey = ""; }
        return l;
    }
    static Rc withLeftInset(Rc r, int l) => l != 0 ? new Rc(r.x - l, r.y, r.w + l, r.h) : r;
    // R42：原生顶栏藏起来时，窗口再往上挪出顶栏那么高
    static Rc withTopInset(Rc r, int h) => h != 0 ? new Rc(r.x, r.y - h, r.w, r.h + h) : r;
    static Rc withEdgeInsets(Rc r, Tab t) => (t.inR != 0 || t.inB != 0) ? new Rc(r.x, r.y, r.w + t.inR, r.h + t.inB) : r;   // R51
    static Rc embedFrame(Tab t, Rc r) => withTopInset(withEdgeInsets(withLeftInset(r, measureLeftInset(t)), t), topInset(t));

    // R17：显示出来后由指挥舱自己发一个系统事件，Chrome 马上重判窗口有没有被挡住、开始绘制
    // 重绘只发给登记过的浏览器窗口。
    static void nudgeVisibility(Tab t)
    {
        if (t == null || !(t.type is "chrome" or "ads" or "bit")) return;
        clearTimeout(t.nudgeTimer);
        var windowAtStart = t.hwnd;
        var switchAtStart = selectionEpoch;
        int round = 0; bool checkedPages = false;
        void fire()
        {
            t.nudgeTimer = null;
            if (quitting || activeTab() != t || !t.OwnsWindow || t.hwnd != windowAtStart ||
                selectionEpoch != switchAtStart || away()) return;
            if (W.IsWindowVisible(t.hwnd))
            {   // 显示是异步的：真显示出来了再发
                try { W.InvalidateRect(t.hwnd, 0, false); }
                catch (Exception e) { log("visibility nudge", e.Message); }
                // 第二次发完以后看一眼网页：没打开成功的替你刷新
                if (round >= 1 && !checkedPages) { checkedPages = true; Js.Fire(healPages(t.pipe ?? t.cdp, t.name, visibleCheck: true)); }
            }
            if (++round < 3) t.nudgeTimer = setTimeout(fire, round == 1 ? 250 : 900);
        }
        t.nudgeTimer = setTimeout(fire, 60);
    }

    // R17：网页没打开成功（Chrome 的“无法访问此网站”页）就替你刷新，只动打开失败的标签
    static bool isLocalUrl(string u) { try { return Regex.IsMatch(new Uri(u).Host, @"^(127\.0\.0\.1|localhost|\[::1\])$", RegexOptions.IgnoreCase); } catch { return false; } }

    sealed class ScanOut { public int total, hidden; public List<JsonNode> failed = new(); }
    static async Task<ScanOut> scanPages(Cdp conn)
    {
        var pages = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 4000), "targetInfos")).Where(x => J.Str(J.Get(x, "type")) == "page" && Regex.IsMatch(J.S(x, "url"), "^https?:", RegexOptions.IgnoreCase)).ToList();
        pages=pages.Where(p=>isLocalUrl(J.S(p,"url"))).ToList();
        var output = new ScanOut { total = pages.Count };
        foreach (var x in pages)
        {
            try
            {
                // R50：用常驻的会话问：断开会把网页的深浅色模拟清掉
                var r = await navCall(conn, J.S(x, "targetId"), "Runtime.evaluate", new { expression = "[location.href, document.visibilityState]", returnByValue = true }, 3000);
                var arr = J.At(r, "result", "value") as JsonArray;
                string href = arr != null && arr.Count > 0 ? J.S(arr[0]) : "", vis = arr != null && arr.Count > 1 ? J.S(arr[1]) : "";
                if (Regex.IsMatch(href, "^chrome-error:", RegexOptions.IgnoreCase)) output.failed.Add(x);
                if (vis == "hidden") output.hidden++;
            }
            catch { }
        }
        return output;
    }

    static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Cdp, object> healState = new();   // "running" 或 上次查的时间（long）

    static Task<int> healPages(Cdp conn, string name, int watchMs = 0, bool visibleCheck = false)
    {
        if (conn == null) return Task.FromResult(0);
        healState.TryGetValue(conn, out var last);
        if (last is string || (watchMs == 0 && Now - (last is long l ? l : 0) < 4000)) return Task.FromResult(0);
        healState.AddOrUpdate(conn, "running");
        long until = Now + watchMs; var tries = new Dictionary<string, int>();
        int cap(JsonNode x) => isLocalUrl(J.S(x, "url")) ? 3 : 0;
        int reloaded = 0; bool first = true;
        return Run();
        async Task<int> Run()
        {
            try
            {
                for (; ; )
                {
                    ScanOut scan;
                    try { scan = await scanPages(conn); } catch { break; }   // 调试连接断了（浏览器关了）
                    if (first && visibleCheck && scan.total > 0 && scan.hidden == scan.total) log("page hidden after reveal", name, scan.total);
                    first = false;
                    bool waiting = false;
                    foreach (var x in scan.failed)
                    {
                        string id = J.S(x, "targetId"), url = J.S(x, "url");
                        int n = tries.TryGetValue(id, out var nn) ? nn : 0; bool local = isLocalUrl(url);
                        if (n >= cap(x)) continue;
                        if (local)
                        {
                            int port = 80; try { var u = new Uri(url); port = u.IsDefaultPort ? (u.Scheme == "https" ? 443 : 80) : u.Port; } catch { }
                            if (!await portOpen(port)) { waiting = true; continue; }
                        }
                        tries[id] = n + 1;
                        try { await reloadTarget(conn, id, url); reloaded++; log("reload failed page", name, local ? new Uri(url).Authority : "web", n + 1); } catch { }
                    }
                    bool more = waiting || scan.failed.Any(x => (tries.TryGetValue(J.S(x, "targetId"), out var c) ? c : 0) < cap(x));
                    if (!more || quitting || Now >= until) break;
                    await sleep(2500);                       // 等刚刷新的页面打开再看
                }
                return reloaded;
            }
            finally { healState.AddOrUpdate(conn, (object)Now); }
        }
    }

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

