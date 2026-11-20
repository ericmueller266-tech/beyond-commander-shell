using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 3117~3296 行：去掉浏览器右上角的 最小化 / 最大化 / 关闭（剪掉那块，指挥舱在那里画同色的底）
internal static partial class Core
{
    const int CAP_W = 46 * 3;                     // 96 DPI 下三个按钮的总宽
    static long capAt; static string capFillKey = "";
    static JsonObject themeCaption;

    static void sendCapFill(JsonObject f)
    {
        if (themeSyncBusy) { themeCaption = f; return; }
        string key = f != null ? f.ToJsonString(J.Opts) : "";
        if (key == capFillKey || mainWin == null || mainWin.IsDestroyed) return;
        capFillKey = key; mainWin.Send("capFill", f);
    }

    static bool clipWanted(Tab t) => (t.type is "chrome" or "ads" or "bit" or "capture") && win32.cls(t.hwnd).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal);
    static bool hasRgn(nint h) { nint r = W.CreateRectRgn(0, 0, 0, 0); try { return W.GetWindowRgn(h, r) != 0; } finally { W.DeleteObject(r); } }
    static bool ownsPoint(Tab t, int x, int y) { nint h = W.WindowFromPoint(new W.POINT { x = x, y = y }); return h == t.hwnd || (h != 0 && W.IsChild(t.hwnd, h)); }
    static int colorDist(uint a, uint b) => (int)(Math.Abs((int)(a & 255) - (int)(b & 255)) + Math.Abs((int)((a >> 8) & 255) - (int)((b >> 8) & 255)) + Math.Abs((int)((a >> 16) & 255) - (int)((b >> 16) & 255)));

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

    // 每一列：从顶上那一行的颜色开始往下看，连续 3 个像素都变了，就是标签栏的下沿
    static int scanCapH(Func<int, int, uint> read, int[] cols, int yTop, int yMin, int yMax)
    {
        int best = 0;
        foreach (int x in cols)
        {
            uint top = read(x, yTop); if (top == 0xFFFFFFFF) continue;
            int runN = 0;
            for (int y = yMin; y <= yMax; y++)
            {
                if (colorDist(read(x, y), top) > 24) { if (++runN >= 3) { best = Math.Max(best, y - 2); break; } }
                else runN = 0;
            }
        }
        return best;
    }

    static int measureCapH(Tab t, W.RECT rc, double k)
    {
        int cw = R(CAP_W * k);
        int[] cols = { rc.right - Math.Max(2, R(3 * k)), rc.right - R(cw / 2.0), rc.right - cw + R(4 * k) };
        int yTop = R(2 * k), yMin = R(24 * k), yMax = R(72 * k);
        if (!cols.All(x => ownsPoint(t, x, rc.top + yTop) && ownsPoint(t, x, rc.top + yMax))) return 0;   // 被别的窗口挡着，量不准
        int best;
        int left = cols.Min(); var img = grabScreen(left, rc.top, cols.Max() - left + 1, yMax + 1);
        if (img != null) best = scanCapH((x, y) => img.px(x - left, y), cols, yTop, yMin, yMax);
        else
        {
            nint dc = W.GetDC(0);
            try { best = scanCapH((x, y) => W.GetPixel(dc, x, rc.top + y), cols, yTop, yMin, yMax); }
            finally { W.ReleaseDC(0, dc); }
        }
        return best >= R(30 * k) ? best : 0;      // 太小说明量偏了：先不剪，过一会儿再量
    }

    static void unclip(Tab t)
    {
        if (t == null || string.IsNullOrEmpty(t.clipKey) || !W.IsWindow(t.hwnd) || !responsive(t.hwnd, 30)) return;
        timedNative("unclip", () => W.SetWindowRgn(t.hwnd, 0, true)); t.clipKey = "";
    }

    // R42：原生顶栏藏起来时：窗口上面那一截（顶栏）整条剪掉
    static bool topClip(Tab t, int ww, int wh, int H)
    {
        int l = t.inL, rr = t.inR, bb = t.inB; string key = $"top:{ww},{wh},{H},{l},{rr},{bb}";
        if (key == t.clipKey && hasRgn(t.hwnd)) return true;
        if (!responsive(t.hwnd, 30)) return false;
        nint rgn = W.CreateRectRgn(l, H, ww - rr, wh - bb);
        if (timedNative("clip", () => W.SetWindowRgn(t.hwnd, rgn, true)) != 0) { t.clipKey = key; return true; }
        W.DeleteObject(rgn); log("clip failed", t.type); return false;
    }

    static (int cw, int ch)? clip(Tab t, W.RECT rc, double k, bool measure = true)
    {
        int ww = rc.right - rc.left, wh = rc.bottom - rc.top, l = t.inL, rr = t.inR, bb = t.inB;
        int topH = topInset(t); if (topH != 0) { topClip(t, ww, wh, topH); return null; }
        // R16：拖到另一块缩放不同的屏幕 / 改了系统缩放：按缩放比例换算
        if (t.capH != null && t.capH != 0 && t.capK != 0 && Math.Abs(t.capK - k) > 0.01)
        {
            int h = R(t.capH.Value * k / t.capK);
            log("caption rescale dpi", t.type, R(t.capK * 96), R(k * 96), t.capH, h);
            t.capH = h; t.capK = k; t.capColorAt = 0;
        }
        if ((t.capH == null || t.capH == 0) && measure)
        {
            int m = measureCapH(t, rc, k);
            if (m != 0) { t.capH = m; t.capK = k; log("caption height", t.type, m, "dpi", R(k * 96)); }
            else if (++t.capTries > 12) { t.capH = R(42 * k); t.capK = k; log("caption height fallback", t.type); }   // 一直量不出来：按 Chrome 标签栏常见高度
        }
        // 标签栏高度还没量出来：先只剪左边框（R19），右上角等量好了再剪
        bool cut = t.capH != null && t.capH != 0;
        if (!cut && l == 0 && rr == 0 && bb == 0) return null;
        int cw = cut ? R(CAP_W * k) + 2 : 0, ch = cut ? t.capH.Value : 0;
        string key = $"{ww},{wh},{cw},{ch},{l},{rr},{bb}";
        if (key != t.clipKey || !hasRgn(t.hwnd))
        {   // 浏览器改大小时会把区域重置掉：重新剪
            if (!responsive(t.hwnd, 30)) return null;           // R25：正忙先不剪，下一轮再剪
            nint full = W.CreateRectRgn(l, 0, ww - rr, wh - bb);
            if (cut) { nint c = W.CreateRectRgn(ww - cw, 0, ww, ch); W.CombineRgn(full, full, c, 4 /* RGN_DIFF */); W.DeleteObject(c); }
            if (timedNative("clip", () => W.SetWindowRgn(t.hwnd, full, true)) != 0) t.clipKey = key; else { W.DeleteObject(full); log("clip failed", t.type); return null; }
        }
        return cut ? (cw, ch) : null;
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

    static void updateCaption(bool force = false, bool duringTheme = false)
    {
        if (themeSyncBusy && !duringTheme) return;
        if (mainWin == null || mainWin.IsDestroyed) return;
        if (!force && Now - capAt < 250) return;
        if (tooDeep("caption", null)) return;   // R68 C#
        capAt = Now;
        var t = activeTab();
        if (t == null || (overlay && !duringTheme) || away() || !W.IsWindow(t.hwnd) || !W.IsWindowVisible(t.hwnd) || W.IsHungAppWindow(t.hwnd) || !clipWanted(t)) { sendCapFill(null); return; }
        W.GetWindowRect(t.hwnd, out var rc);
        if (isFullscreen(t.hwnd, rc)) { unclip(t); sendCapFill(null); return; }   // 网页全屏：整个窗口都要显示
        double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
        var c = clip(t, rc, k); if (c == null) { sendCapFill(null); return; }
        // 底色：取剪口左边一点的标签栏颜色。只在切换窗口、激活状态变、切主题时读，平时 6 秒确认一次
        bool fgNow = W.GetForegroundWindow() == hostHwnd; long now = Now;
        bool fresh = t.revealedAt != 0 && t.capColorAt - t.revealedAt < 1500 && now - t.capColorAt > 400;
        bool needColor = duringTheme || string.IsNullOrEmpty(t.capColorS) || fresh || t.capFgB != fgNow || t.capTheme != config.theme || now - t.capColorAt > 6000;
        int sx = rc.right - c.Value.cw - R(4 * k), sy = rc.top + R(2 * k);
        if (needColor && ownsPoint(t, sx, sy))
        {
            // R66：复查（已经有颜色了）改到后台线程读；第一次 / 换主题时照旧当场读
            var reader = duringTheme || string.IsNullOrEmpty(t.capColorS) ? null : captionReader();
            if (reader != null)
            {
                if (!reader.busy)
                {
                    var tab = t; string theme = config.theme; bool fg = fgNow;
                    Js.Fire(Read());
                    async Task Read()
                    {
                        var res = await reader.read(sx, sy);
                        if (res.code != "sampled" || quitting || activeTab() != tab || themeSyncBusy) return;
                        string before = tab.capColorS; applyCapPixel(tab, res.pixel, fg, theme);
                        if (tab.capColorS != before) updateCaption(true);   // 颜色变了马上补一次底色
                    }
                }
            }
            else
            {
                long t0 = Now;
                nint dc = W.GetDC(0);
                uint px = 0xFFFFFFFF;
                try { px = W.GetPixel(dc, sx, sy); if (px != 0xFFFFFFFF) { t.capColorS = hexColor(px); t.capColorAt = Now; t.capFgB = fgNow; t.capTheme = config.theme; } }
                finally { W.ReleaseDC(0, dc); long ms = Now - t0; if (ms >= 150) log("slow native", "caption pixel", ms, "ms"); }
                if (px != 0xFFFFFFFF) checkShownTheme(t, px);
            }
        }
        var r = physicalRect(); if (r == null) { sendCapFill(null); return; }
        double s = mainWin.ScaleFactor * mainWin.ZoomFactor;
        var o = new W.POINT { x = r.x, y = r.y }; W.ClientToScreen(hostHwnd, ref o);     // 显示区左上角在屏幕上的位置
        static double q(double v) => Math.Round(v * 100) / 100;
        sendCapFill(new JsonObject { ["x"] = q((rc.right - c.Value.cw - o.x) / s), ["y"] = q((rc.top - o.y) / s), ["w"] = q(c.Value.cw / s), ["h"] = q(c.Value.ch / s), ["color"] = !string.IsNullOrEmpty(t.capColorS) ? t.capColorS : "#dee1e6" });
    }
}
