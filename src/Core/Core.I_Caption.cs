using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 3117~3296 行：嵌入窗口的矩形边界和主题颜色检查
internal static partial class Core
{
    static long capAt;
    static string sampledThemeColor;

    static bool clipWanted(Tab t) => (t.type is "chrome" or "ads" or "bit" or "capture") && win32.cls(t.hwnd).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal);
    static bool hasRgn(nint h) { nint r = W.CreateRectRgn(0, 0, 0, 0); try { return W.GetWindowRgn(h, r) != 0; } finally { W.DeleteObject(r); } }
    static bool ownsPoint(Tab t, int x, int y) { nint h = W.WindowFromPoint(new W.POINT { x = x, y = y }); return h == t.hwnd || (h != 0 && W.IsChild(t.hwnd, h)); }

    // 把屏幕上一小块一次性拷出来（BitBlt），返回 { w, h, px(x, y) }。拷不了返回 null
    internal sealed class Grab { public int w, h; public byte[] bits; public uint px(int cx, int cy) { int i = (cy * w + cx) * 4; return (uint)(bits[i + 2] | (bits[i + 1] << 8) | (bits[i] << 16)); } }
    static Grab grabScreen(int x, int y, int w, int h)
    {
        if (w <= 0 || h <= 0 || (long)w * h > 1 << 20) return null;
        long t0 = Now;   // R68 诊断：截屏（GetDC(0)+BitBlt）会和显卡/桌面合成器同步，窗口一多、显卡忙时可能卡住几秒。卡顿排查要能看见它
        nint screenDc = W.GetDC(0); if (screenDc == 0) return null;
        nint memDc = 0, bmp = 0, old = 0;
        try
        {
            memDc = W.CreateCompatibleDC(screenDc); bmp = W.CreateCompatibleBitmap(screenDc, w, h);
            if (memDc == 0 || bmp == 0) return null;
            old = W.SelectObject(memDc, bmp);
            bool copied = W.BitBlt(memDc, 0, 0, w, h, screenDc, x, y, 0x00CC0020 /* SRCCOPY */);
            W.SelectObject(memDc, old); old = 0;              // GetDIBits 要求位图不在任何 DC 里
            if (!copied) return null;
            var info = new byte[44];                          // BITMAPINFOHEADER：32 位、自上而下
            BitConverter.GetBytes(40u).CopyTo(info, 0); BitConverter.GetBytes(w).CopyTo(info, 4); BitConverter.GetBytes(-h).CopyTo(info, 8);
            BitConverter.GetBytes((ushort)1).CopyTo(info, 12); BitConverter.GetBytes((ushort)32).CopyTo(info, 14);
            var bits = new byte[w * h * 4];
            if (W.GetDIBits(memDc, bmp, 0, (uint)h, bits, info, 0 /* DIB_RGB_COLORS */) != h) return null;
            return new Grab { w = w, h = h, bits = bits };   // px() 和 GetPixel 一样返回 0x00BBGGRR
        }
        catch (Exception e) { log("screen grab", e.Message); return null; }
        finally
        {
            try { if (old != 0) W.SelectObject(memDc, old); } catch { }
            try { if (bmp != 0) W.DeleteObject(bmp); } catch { }
            try { if (memDc != 0) W.DeleteDC(memDc); } catch { }
            W.ReleaseDC(0, screenDc);
            long ms = Now - t0; if (ms >= 150) log("slow native", "screen grab", ms, "ms", Js.OnUi ? "(ui thread)" : "(bg thread)");
        }
    }

    static bool sameCaptionWindow(Tab t, long epoch, W.RECT rect, double scale)
    {
        if (quitting || activeTab() != t || hostLayoutEpoch != epoch || !t.OwnsWindow ||
            !W.IsWindowVisible(t.hwnd) || !W.GetWindowRect(t.hwnd, out var current)) return false;
        return current.left == rect.left && current.top == rect.top && current.right == rect.right &&
            current.bottom == rect.bottom && Math.Abs(W.GetDpiForWindow(t.hwnd) / 96.0 - scale) < 0.01;
    }

    static void unclip(Tab t)
    {
        if (t == null || string.IsNullOrEmpty(t.clipKey) || !W.IsWindow(t.hwnd) || !responsive(t.hwnd, 30)) return;
        timedNative("unclip", () => W.SetWindowRgn(t.hwnd, 0, true)); t.clipKey = "";
    }

    // R42：原生顶栏藏起来时：窗口上面那一截（顶栏）整条剪掉
    [System.Runtime.InteropServices.DllImport("gdi32.dll",EntryPoint="EqualRgn")]
    static extern bool SameSignalRegion(nint left,nint right);
    static bool SignalClipMatches(nint hwnd,int l,int top,int right,int bottom,int radius)
    {
        var current=W.CreateRectRgn(0,0,0,0);
        if(current==0)return false;
        try{
            if(W.GetWindowRgn(hwnd,current)==0)return false;
            var expected=BrowserRegion.Create(l,top,right,bottom,radius);
            if(expected==0)return false;
            try{return SameSignalRegion(current,expected);}
            finally{W.DeleteObject(expected);}
        }finally{W.DeleteObject(current);}
    }
    static bool topClip(Tab t, int ww, int wh, int H)
    {
        int l = t.inL, rr = t.inR, bb = t.inB;
        int radius = (H > 0 || t.type == SdType) && mainWin != null && hostRect != null
            ? R(hostRect.radius * mainWin.ScaleFactor * mainWin.ZoomFactor) : 0;
        string key = $"top:{ww},{wh},{H},{l},{rr},{bb},{radius}";
        if (key == t.clipKey && (t.type==SdType
            ? SignalClipMatches(t.hwnd,l,H,ww-rr,wh-bb,radius)
            : hasRgn(t.hwnd))) return true;
        if (!responsive(t.hwnd, 30)) return false;
        // Reuse the existing clip and its cache. Never clear the region on allocation failure.
        nint rgn = BrowserRegion.Create(l,H,ww-rr,wh-bb,radius);
        if (rgn == 0) return false;
        if (timedNative("clip", () => W.SetWindowRgn(t.hwnd, rgn, true)) != 0) { t.clipKey = key; return true; }
        W.DeleteObject(rgn); log("clip failed", t.type); return false;
    }

    static void clip(Tab t, W.RECT rc)
    {
        if (t.type != SdType && topInset(t) == 0 && t.inL == 0 && t.inR == 0 && t.inB == 0) { unclip(t); return; }
        topClip(t, rc.right - rc.left, rc.bottom - rc.top, topInset(t));
    }

    // R66：复查颜色在后台线程读这一个像素（照 caption-pixel-reader.js）
    sealed class CaptionReader
    {
        volatile bool inFlight;
        public bool busy => inFlight;
        public async Task<(string code, uint pixel)> read(int x, int y, int timeoutMs = 400)
        {
            if (inFlight) return ("busy", 0);
            inFlight = true;
            var work = Task.Run(() =>
            {
                nint dc = W.GetDC(0); if (dc == 0) return ("dc-unavailable", 0u);
                try { uint px = W.GetPixel(dc, x, y); return px == 0xFFFFFFFF ? ("read-failed", 0u) : ("sampled", px); }
                finally { W.ReleaseDC(0, dc); }
            });
            _ = work.ContinueWith(_ => inFlight = false, TaskScheduler.Default);
            var done = await Task.WhenAny(work, Task.Delay(timeoutMs));
            if (done != work) return ("read-timeout", 0);
            return await work;
        }
    }
    static CaptionReader capReader;
    static CaptionReader captionReader() => capReader ??= new CaptionReader();

    static string hexColor(uint px) => "#" + (px & 255).ToString("x2") + ((px >> 8) & 255).ToString("x2") + ((px >> 16) & 255).ToString("x2");

    static void applyCapPixel(Tab t, uint px, bool fg, string theme)
    {
        t.capColorS = hexColor(px);
        t.capColorAt = Now; t.capFgB = fg; t.capTheme = theme;
        checkShownTheme(t, px);
    }

    static void updateCaption(bool force = false) => Js.Fire(updateCaptionAsync(force));

    static async Task updateCaptionAsync(bool force, bool duringTheme = false)
    {
        if (themeSyncBusy && !duringTheme) return;
        if (mainWin == null || mainWin.IsDestroyed) return;
        if (!force && Now - capAt < 250) return;
        if (tooDeep("caption", null)) return;   // R68 C#
        capAt = Now;
        var t = activeTab();
        if (t == null || (overlay && !duringTheme) || away() || !t.OwnsWindow || !W.IsWindowVisible(t.hwnd) || W.IsHungAppWindow(t.hwnd) || !clipWanted(t)) return;
        W.GetWindowRect(t.hwnd, out var rc);
        if (isFullscreen(t.hwnd, rc)) { unclip(t); return; }   // 网页全屏：整个窗口都要显示
        double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
        if (topInset(t) != 0 || (!duringTheme && (themeConn(t) is not {} conn || !themePrep.ContainsKey(conn)))) return;
        // 底色：取剪口左边一点的标签栏颜色。只在切换窗口、激活状态变、切主题时读，平时 6 秒确认一次
        bool fgNow = W.GetForegroundWindow() == hostHwnd; long now = Now;
        bool fresh = t.revealedAt != 0 && t.capColorAt - t.revealedAt < 1500 && now - t.capColorAt > 400;
        bool needColor = duringTheme || string.IsNullOrEmpty(t.capColorS) || fresh || t.capFgB != fgNow || t.capTheme != config.theme || now - t.capColorAt > 6000;
        int sx = rc.right - R(144 * k), sy = rc.top + R(2 * k);
        if (!needColor || !ownsPoint(t, sx, sy)) return;
        string theme = config.theme;
        long epoch = hostLayoutEpoch;
        var sample = await captionReader().read(sx, sy);
        if (sample.code != "sampled" || !sameCaptionWindow(t, epoch, rc, k) || away() ||
            duringTheme != themeSyncBusy || (!duringTheme && overlay) || theme != config.theme ||
            fgNow != (W.GetForegroundWindow() == hostHwnd) || !ownsPoint(t, sx, sy)) return;
        applyCapPixel(t, sample.pixel, fgNow, theme);
        if (duringTheme) sampledThemeColor = t.capColorS;
    }
}
