using System.Runtime.InteropServices;

namespace BeyondShell;

// 弹窗（设置、添加窗口……）、伸进显示区的菜单、锁屏盖着显示区时，浏览器窗口一律不许露出来。
// 浏览器（谷歌分身、ADS、比特）刚打开的那几秒会自己再显示一次窗口（Chrome 的 Show()：ShowWindow + 排到最上面）：
// 指挥舱刚把它藏好，它又亮出来，盖在弹窗上一直不走（刚加完窗口马上点设置 / 再点“添加窗口”时最容易碰到）。
// 这里三样东西（只用 Win32，不碰指挥舱的状态，单独拿出来在 Windows 上实测）：
// - RaiseUi：界面层排到所有嵌入窗口上面。浏览器就算自己显示出来，也在界面下面，挡不住弹窗。
//   只改指挥舱自己窗口的叠放顺序，不用等浏览器回应（浏览器正忙也当场生效）。
// - HideShown：露出来的窗口再藏回去（不等对方回应；对方还没处理完的不重复发）。
// - ShowWatcher：弹窗开着时监视“有窗口显示出来 / 叠放顺序变了”，一有动静当场处理，不用等下一圈维护（0.05 秒）。
internal static class DialogCover
{
    public static bool UiOnTop(nint host, nint ui) => host != 0 && ui != 0 && W.GetWindow(host, W.GW_CHILD) == ui;

    // 返回 true：这次排了（本来就在最上面时什么也不做）
    public static bool RaiseUi(nint host, nint ui)
    {
        if (host == 0 || ui == 0 || W.GetParent(ui) != host || UiOnTop(host, ui)) return false;
        return W.SetWindowPos(ui, 0 /* HWND_TOP */, 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOACTIVATE);
    }

    // 返回 true：这次发了“藏起来”。lastAt：上次发的时间（对方正忙、还没藏掉时 retryMs 之内不重复发）
    public static bool HideShown(nint hwnd, ref long lastAt, long now, long retryMs = 250, Action<nint> beforeHide = null)
    {
        if (hwnd == 0 || !W.IsWindowVisible(hwnd)) return false;
        if (lastAt != 0 && now - lastAt < retryMs) return false;
        lastAt = now;
        beforeHide?.Invoke(hwnd);
        W.ShowWindowAsync(hwnd, W.SW.HIDE);
        return true;
    }
}

// 别的程序的窗口“显示出来了 / 叠放顺序变了”（系统事件，跨进程）。回调在装它的线程上跑（那个线程要有消息循环）。
internal sealed class ShowWatcher : IDisposable
{
    delegate void WinEventProc(nint hook, uint ev, nint hwnd, int idObject, int idChild, uint thread, uint time);
    [DllImport("user32.dll")] static extern nint SetWinEventHook(uint min, uint max, nint module, WinEventProc proc, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(nint hook);
    const uint EVENT_OBJECT_SHOW = 0x8002, EVENT_OBJECT_REORDER = 0x8004;
    const uint WINEVENT_OUTOFCONTEXT = 0, WINEVENT_SKIPOWNPROCESS = 2;   // 自己的程序排界面层时不会再叫回来

    readonly WinEventProc proc;   // 一直拿着：回调期间不能被回收
    readonly Action<nint> onEvent;
    readonly Func<nint,bool> tracked;
    readonly System.Windows.Forms.Timer settle = new() { Interval = 100 };
    readonly HashSet<nint> pending = new();
    nint hook;

    public ShowWatcher(Action<nint> onEvent, Func<nint,bool> tracked)
    {
        this.onEvent = onEvent;
        this.tracked = tracked;
        proc = Callback;
        settle.Tick += (_, _) => {
            settle.Stop();
            var windows = pending.ToArray();
            pending.Clear();
            foreach (var hwnd in windows)
                try { if (Running && tracked(hwnd)) onEvent(hwnd); } catch { }
        };
    }
    public bool Running => hook != 0;

    public bool Start()
    {
        if (hook == 0) hook = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_REORDER, 0, proc, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
        return hook != 0;
    }

    public void Stop()
    {
        settle.Stop();
        pending.Clear();
        if (hook == 0) return;
        UnhookWinEvent(hook); hook = 0;
    }

    void Callback(nint h, uint ev, nint hwnd, int idObject, int idChild, uint thread, uint time)
    {
        if (ev == EVENT_OBJECT_SHOW && (idObject != 0 /* OBJID_WINDOW */ || idChild != 0)) return;   // 光标、插入符这些不管
        if (ev != EVENT_OBJECT_SHOW && ev != EVENT_OBJECT_REORDER) return;
        try {
            if (!Running || !tracked(hwnd)) return;
            onEvent(hwnd);
            // A browser can raise its HWND after SHOW has already been delivered.
            // Windows may attribute the subsequent reorder to our own parent and filter it out.
            pending.Add(hwnd);
            if (Running && !settle.Enabled) settle.Start();
        } catch { }   // 系统回调里不能抛异常
    }

    public void Dispose() { Stop(); settle.Dispose(); }
}
