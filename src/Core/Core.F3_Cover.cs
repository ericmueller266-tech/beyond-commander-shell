namespace BeyondShell;

// 弹窗（设置、添加窗口……）、伸进显示区的菜单、锁屏盖着显示区时，浏览器窗口一律不许露出来（DialogCover.cs 里有为什么）。
// 以前只在弹窗打开那一刻把浏览器藏一次：浏览器刚打开的那几秒自己又显示出来，就一直盖在弹窗上。现在：
// 1）弹窗开着时界面层排在所有嵌入窗口上面（layoutCore 里排一次，维护循环和监视器发现被挤下去就再排）；
// 2）弹窗开着时新开的窗口先不嵌进来（addTab）；
// 3）弹窗开着时有我们的窗口冒出来：监视器当场、维护循环每 0.05 秒兜底，藏回去。
// 换主题期间不管（换主题在遮罩下面自己显示浏览器取色，结束时照常摆好）。浮起来的独立窗口由 imeLiftTick 藏（它本来就管）。
internal static partial class Core
{
    static ShowWatcher coverWatcher;

    static nint uiLayerHwnd()
    {
        try { var w = mainWin?.Web; return w != null && !mainWin.IsDestroyed && w.IsHandleCreated ? w.Handle : 0; }
        catch { return 0; }
    }

    static void coverWithUi()
    {
        try { DialogCover.RaiseUi(hostHwnd, uiLayerHwnd()); }
        catch (Exception e) { log("dialog cover", "raise", e.Message); }
    }

    static bool coverWanted() => overlay && !themeSyncBusy && !quitting && hostHwnd != 0;

    static void coverWatch(bool on)
    {
        on = on && coverWanted();
        if (on == (coverWatcher?.Running ?? false)) return;
        if (!on) { coverWatcher?.Stop(); return; }
        coverWatcher ??= new ShowWatcher(onCoverEvent);
        if (!coverWatcher.Start()) log("dialog cover", "watch unavailable");
    }

    // 有窗口显示出来 / 叠放顺序变了（系统事件，在界面线程上）：是指挥舱或我们的窗口才处理
    static void onCoverEvent(nint hwnd)
    {
        if (!coverWanted()) return;
        if (hwnd != hostHwnd && !tabs.Any(t => t.hwnd == hwnd)) return;
        keepUnderDialog();
    }

    // 弹窗开着：界面层排回最上面，冒出来的窗口藏回去（维护循环每一圈、监视器一有动静都调）
    static void keepUnderDialog()
    {
        if (!coverWanted()) return;
        coverWithUi();
        long now = Now;
        foreach (var x in tabs)
        {
            if (x.lifted || x.liftBusy || !x.OwnsWindow) continue;
            if (!DialogCover.HideShown(x.hwnd, ref x.coverHideAt, now)) continue;
            x.wantShown = false;
            if (now - x.coverLogAt > 10000)
            {
                x.coverLogAt = now;
                log("dialog cover", "hide stray", x.type, x.mode, x.deferred ? "deferred" : x.parked ? "parked" : activeTab() == x ? "active" : "background");
            }
        }
    }
}
