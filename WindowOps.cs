using System;
using System.Text;

namespace BeyondShell;

// 停靠模型（照 Electron 版 main.js 的 win32.dock / placeDock / clip 搬）：
// 把浏览器窗口变成指挥舱“拥有”的弹出窗口（owned popup），贴在显示区上。
// owned popup 永远在拥有者上面、跟着一起最小化、不进任务栏，而且是真正的顶层窗口 —— 输入法能正常挂上去。
internal static class WindowOps
{
    // 变成 owned popup，挂到 host 名下。返回原来的 style / exstyle，关闭时好还原。
    public static (long style, long ex) Dock(IntPtr child, IntPtr host)
    {
        long savedStyle = Native.Style(child), savedEx = Native.ExStyle(child);

        Native.ShowWindow(child, Native.SW_HIDE);
        if (Native.IsZoomed(child) || Native.IsIconic(child))
        {
            Native.ShowWindow(child, Native.SW_SHOWNOACTIVATE);
            Native.ShowWindow(child, Native.SW_HIDE);
        }

        long st = (savedStyle & ~(Native.WS_CHILD | Native.WS_CAPTION | Native.WS_THICKFRAME |
                                  Native.WS_SYSMENU | Native.WS_MINIMIZEBOX | Native.WS_MAXIMIZEBOX)) | Native.WS_POPUP;
        Native.SetStyle(child, st);
        Native.SetExStyle(child, savedEx & ~Native.WS_EX_APPWINDOW);   // 不进任务栏 / Alt+Tab
        Native.SetOwner(child, host);                                   // 归属指挥舱
        Native.SetWindowPos(child, IntPtr.Zero, 0, 0, 0, 0,
            Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_FRAMECHANGED | Native.SWP_NOMOVE | Native.SWP_NOSIZE);

        return (savedStyle, savedEx);
    }

    // 贴到显示区（host 的客户区，屏幕坐标），并用窗口区域把自带顶栏那一截裁掉。
    // 做法：窗口整体上移 topInset，顶栏推到显示区上沿之外；再用 region 只留下网页那块。
    public static void PlaceAndClip(IntPtr child, Native.RECT hostScreen, int topInset)
    {
        int w = Math.Max(50, hostScreen.Right - hostScreen.Left);
        int h = Math.Max(50, hostScreen.Bottom - hostScreen.Top);

        Native.SetWindowPos(child, IntPtr.Zero, hostScreen.Left, hostScreen.Top - topInset, w, h + topInset,
            Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_ASYNCWINDOWPOS);

        // region 坐标相对窗口左上角：只保留 [topInset, topInset+h) 这一段（网页），裁掉顶栏
        IntPtr rgn = Native.CreateRectRgn(0, topInset, w, topInset + h);
        Native.SetWindowRgn(child, rgn, true);   // 设进去之后 region 归系统管，不用自己删
    }

    public static void Show(IntPtr child, bool on)
    {
        Native.ShowWindowAsync(child, on ? Native.SW_SHOWNA : Native.SW_HIDE);
    }

    // 解除停靠、还原样式。back 有值就放回桌面显示；否则挪到屏幕外（随后关闭）。
    public static void Undock(IntPtr child, long savedStyle, long savedEx)
    {
        if (!Native.IsWindow(child)) return;
        Native.ShowWindow(child, Native.SW_HIDE);
        Native.SetWindowRgn(child, IntPtr.Zero, true);
        Native.SetOwner(child, IntPtr.Zero);
        Native.SetParent(child, IntPtr.Zero);
        // 去掉“最小化/最大化/子窗口”这些状态位，交给 ShowWindow 处理
        long st = (savedStyle & ~(Native.WS_VISIBLE | Native.WS_MINIMIZE | Native.WS_MAXIMIZE | Native.WS_CHILD));
        Native.SetStyle(child, st);
        Native.SetExStyle(child, savedEx);
        Native.SetWindowPos(child, IntPtr.Zero, -32000, -32000, 0, 0,
            Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_FRAMECHANGED | Native.SWP_NOSIZE);
    }

    // host 客户区的屏幕矩形
    public static Native.RECT HostScreenRect(IntPtr host)
    {
        Native.GetClientRect(host, out Native.RECT c);
        var tl = new Native.POINT { X = c.Left, Y = c.Top };
        Native.ClientToScreen(host, ref tl);
        return new Native.RECT { Left = tl.X, Top = tl.Y, Right = tl.X + (c.Right - c.Left), Bottom = tl.Y + (c.Bottom - c.Top) };
    }

    // 启动后找这个进程的主顶层窗口（Chrome_WidgetWin_*、可见、无拥有者、有标题）
    public static IntPtr FindTopWindow(uint pid)
    {
        IntPtr found = IntPtr.Zero;
        Native.EnumWindows((h, _) =>
        {
            if (Native.PidOf(h) == pid && Native.IsWindowVisible(h) &&
                Native.GetWindow(h, Native.GW_OWNER) == IntPtr.Zero &&
                Native.ClassOf(h).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) &&
                Native.HasTitle(h))
            {
                found = h;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // 浏览器自带顶栏（标签页那条）有多高：网页内容区离窗口顶上多高
    public static int MeasureTopInset(IntPtr chrome)
    {
        if (!Native.GetWindowRect(chrome, out Native.RECT cr)) return 0;
        IntPtr content = FindContent(chrome);
        if (content == IntPtr.Zero || !Native.GetWindowRect(content, out Native.RECT rr)) return 0;
        int inset = rr.Top - cr.Top;
        return inset > 0 && inset < 400 ? inset : 0;
    }

    private static IntPtr FindContent(IntPtr chrome)
    {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        Native.EnumChildWindows(chrome, (h, _) =>
        {
            if (Native.ClassOf(h) == "Chrome_RenderWidgetHostHWND" && Native.GetWindowRect(h, out Native.RECT r))
            {
                long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
                if (area > bestArea) { bestArea = area; best = h; }
            }
            return true;
        }, IntPtr.Zero);
        return best;
    }
}
