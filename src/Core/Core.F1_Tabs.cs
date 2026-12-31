using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal sealed class PagePointer { public long epoch; public string target; public nint focus; public long at; }

// 工作区快照和窗口布局必须使用同一代选择状态。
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

}
