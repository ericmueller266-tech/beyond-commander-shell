using System;
using System.Runtime.InteropServices;

namespace BeyondShell;

// 嵌窗口要用的几个 Win32 调用。窗口样式是 32 位的值，用 GetWindowLong/SetWindowLong（32 位版）就够，
// 比 GetWindowLongPtr 可靠——后者在 64 位上的导出名容易对不上。
internal static class Native
{
    public const int GWL_STYLE = -16;

    public const uint WS_CHILD      = 0x40000000;
    public const uint WS_POPUP      = 0x80000000;
    public const uint WS_CAPTION    = 0x00C00000;
    public const uint WS_THICKFRAME = 0x00040000;
    public const uint WS_BORDER     = 0x00800000;
    public const uint WS_DLGFRAME   = 0x00400000;

    public const int SW_HIDE = 0;
    public const int SW_SHOW = 5;

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int width, int height, bool repaint);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int cmdShow);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int GetWindowLong(IntPtr hWnd, int index);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern int SetWindowLong(IntPtr hWnd, int index, int newLong);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    // 量浏览器自带顶栏高度要用：找到网页内容区子窗口，比它离窗口顶上多高
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder buf, int max);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
}
