using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

// 指挥舱主窗口（照 Electron 的 mainWin：frame:false、可改大小）。
// 里面铺一个 WebView2 显示原来的界面；嵌进来的浏览器是这个窗口的子窗口，叠在界面上面。
internal sealed class MainForm : Form
{
    public WebView2 Web;
    public bool UiReady;
    public CoreWebView2Environment Env;
    CoreWebView2 messageSource;
    TaskCompletionSource<bool> firstRender;
    bool destroyed;
    Icon windowIcon;
    string loadedIconPath;
    FormWindowState lastState;
    public bool LastVisibleMaximized { get; private set; }

    public MainForm(int width, int height, bool dark)
    {
        Text = "出海指挥舱";
        FormBorderStyle = FormBorderStyle.Sizable;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.None;
        Size = new Size(width, height);
        MinimumSize = new Size(Scale(520), Scale(360));
        DoubleBuffered = true;
        ResizeRedraw = true;
        SetSurfaceTheme(dark);
        ShowInTaskbar = true;
        RefreshWindowIcon();

        Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(Web);
        lastState = WindowState;
    }

    bool resizing;
    Bitmap backdrop;
    int backdropVersion;
    double verticalPosition = .5;

    internal void SetSurfaceTheme(bool dark)
    {
        BackColor = dark ? Color.FromArgb(20, 27, 42) : Color.FromArgb(232, 238, 247);
        if(Web!=null && !Web.IsDisposed)Web.DefaultBackgroundColor=BackColor;
    }

    internal void SetResizing(bool value)
    {
        if(resizing==value)return;
        resizing=value;
        Send("resizing",value);
    }

    internal async Task CacheBackdrop(string jpeg, double position)
    {
        int version=++backdropVersion;
        verticalPosition=Math.Clamp(position,0,100)/100;
        backdrop?.Dispose();
        backdrop=null;
        Invalidate();
        if(string.IsNullOrEmpty(jpeg)||jpeg.Length>3000000)return;
        try{
            var bitmap=await Task.Run(()=>{
                using var stream=new MemoryStream(Convert.FromBase64String(jpeg));
                using var source=new Bitmap(stream);
                if(source.Width>1600 || source.Height>1600)return null;
                return new Bitmap(source);
            });
            if(version!=backdropVersion||IsDestroyed||Disposing){bitmap?.Dispose();return;}
            backdrop=bitmap;
            Invalidate();
        }catch(Exception e){Log.Write("wallpaper fallback",e.GetType().Name);}
    }

    internal void PaintSurface(Graphics g,Rectangle bounds)
    {
        using var fill=new SolidBrush(BackColor);
        g.FillRectangle(fill,bounds);
        if(backdrop==null || Core.appLock?.Locked==true || bounds.Width<=0 || bounds.Height<=0)return;
        double scale=Math.Max((double)bounds.Width/backdrop.Width,(double)bounds.Height/backdrop.Height);
        int w=Math.Clamp((int)Math.Round(bounds.Width/scale),1,backdrop.Width);
        int h=Math.Clamp((int)Math.Round(bounds.Height/scale),1,backdrop.Height);
        var crop=new Rectangle((backdrop.Width-w)/2,(int)((backdrop.Height-h)*verticalPosition),w,h);
        var state=g.Save();
        try{
            g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode=System.Drawing.Drawing2D.PixelOffsetMode.Half;
            g.CompositingMode=System.Drawing.Drawing2D.CompositingMode.SourceCopy;
            g.DrawImage(backdrop,bounds,crop,GraphicsUnit.Pixel);
        }finally{g.Restore(state);}
    }

    protected override void OnPaintBackground(PaintEventArgs e) => PaintSurface(e.Graphics,ClientRectangle);

    protected override void Dispose(bool disposing)
    {
        if(disposing){backdropVersion++;backdrop?.Dispose();backdrop=null;}
        base.Dispose(disposing);
    }

    int Scale(int v) => (int)Math.Round(v * (DeviceDpi / 96.0));

    internal string DisplayName { get; private set; } = "出海指挥舱";
    int titleUnread;
    internal void SetDisplayName(string name) { DisplayName = name; SetTitleUnread(titleUnread); Core.RefreshNotificationCards(); }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int RegisterWindowMessage(string name);
    static readonly int TaskbarCreated = RegisterWindowMessage("TaskbarCreated");
    static readonly int TaskbarButtonCreated = RegisterWindowMessage("TaskbarButtonCreated");

    internal void SetTitleUnread(int count)
    {
        if (IsDisposed || Disposing || !IsHandleCreated) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(() => SetTitleUnread(count)); }
            catch (InvalidOperationException) when (IsDisposed || Disposing || !IsHandleCreated) { }
            return;
        }
        Text = count > 0 ? $"({count}) {DisplayName}" : DisplayName;
        if (titleUnread == count) return;
        titleUnread = count;
        RefreshOverlay();
    }

    void RefreshOverlay()
    {
        if (!IsHandleCreated || IsDisposed) return;
        try { Taskbar.SetOverlay(Handle, titleUnread); }
        catch (Exception e) { Log.Write("badge", e.GetType().Name); }
    }

    internal void RefreshWindowIcon() => RefreshWindowIcon(
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BeyondCommander", "Appearance"),
        Path.Combine(Paths.UI_DIR, "icon.ico"));

    internal void RefreshWindowIcon(string directory,string defaultIcon)
    {
        string marker = Path.Combine(directory, "window-icon.txt");
        string selected = defaultIcon;
        try
        {
            if (File.Exists(marker))
            {
                string leaf = File.ReadAllText(marker).Trim();
                if (System.Text.RegularExpressions.Regex.IsMatch(leaf, @"\Aicon-[a-fA-F0-9]{64}\.ico\z") &&
                    File.Exists(Path.Combine(directory, leaf))) selected = Path.Combine(directory, leaf);
            }
            if (selected == loadedIconPath || !File.Exists(selected)) return;
            using var stream = File.OpenRead(selected);
            using var fromFile = new Icon(stream);
            var next = (Icon)fromFile.Clone();
            var previous = windowIcon;
            Icon = windowIcon = next;
            loadedIconPath = selected;
            Core.RefreshTrayAppearance();
            previous?.Dispose();
        }
        catch (Exception ex) { Log.Write("window icon", ex.GetType().Name); }
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.Style &= ~(int)W.WS_CAPTION;
            cp.Style |= 0x02000000; // WS_CLIPCHILDREN: parent erases must not paint over WebView2.
            return cp;
        }
    }

    public bool IsDestroyed => destroyed || IsDisposed;
    public bool IsMinimized => WindowState == FormWindowState.Minimized;
    public bool IsMaximized => WindowState == FormWindowState.Maximized;
    public bool IsFocused => !IsDestroyed && WindowIntent.InFront(Handle, 0, W.GetForegroundWindow());
    public double ZoomFactor { get { try { return Web?.ZoomFactor ?? 1; } catch { return 1; } } }

    // DPI 缩放（照 screen.getDisplayMatching(bounds).scaleFactor）
    public double ScaleFactor { get { try { return W.GetDpiForWindow(Handle) / 96.0; } catch { return DeviceDpi / 96.0; } } }

    protected override void OnHandleDestroyed(EventArgs e) { destroyed = true; base.OnHandleDestroyed(e); }

    // ---- 界面
    // displayArgs：显示方式对应的启动参数（Core.displayArgs()：兼容模式不用显卡 / 默认不走直接合成）
    public async Task InitWebAsync(string displayArgs)
    {
        // 右键菜单小窗口藏着时也不降速（照 Electron 的 backgroundThrottling:false），下次打开马上就能出来
        string args = "--disable-features=msWebOOUI,msPdfOOUI --disable-pinch --disable-background-timer-throttling --disable-renderer-backgrounding";
        if (!string.IsNullOrEmpty(displayArgs)) args += " " + displayArgs;
        var opts = new CoreWebView2EnvironmentOptions(args);
        Directory.CreateDirectory(Paths.WebViewData);
        Env ??= await CoreWebView2Environment.CreateAsync(null, Paths.WebViewData, opts).WaitAsync(TimeSpan.FromSeconds(30));
        await Web.EnsureCoreWebView2Async(Env).WaitAsync(TimeSpan.FromSeconds(30));
        var core = Web.CoreWebView2;
        try{core.Profile.DefaultDownloadFolderPath=Core.DownloadFolder();}catch{Log.Write("UI downloads unavailable");}
        var s = core.Settings;
        bool dev = File.Exists(Path.Combine(Paths.ROOT, "devtools.on"));
        s.AreDefaultContextMenusEnabled = dev;
        s.AreDevToolsEnabled = dev;
        s.AreBrowserAcceleratorKeysEnabled = dev;
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsPinchZoomEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsBuiltInErrorPageEnabled = true;
        s.AreHostObjectsAllowed = false;
        core.SetVirtualHostNameToFolderMapping("beyond.ui", Paths.UI_DIR, CoreWebView2HostResourceAccessKind.Deny);
        await core.AddScriptToExecuteOnDocumentCreatedAsync(Bridge.Shim).WaitAsync(TimeSpan.FromSeconds(15));
        messageSource = core;
        firstRender = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var rendered = firstRender;
        var navigation = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        core.WebMessageReceived += OnWebMessage;
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            string url = e.Uri ?? "";
            if (url.StartsWith("http:", StringComparison.OrdinalIgnoreCase) || url.StartsWith("https:", StringComparison.OrdinalIgnoreCase)) Core.OpenExternal(url);
        };
        core.NavigationStarting += (_, e) =>
        {
            if (!TrustedUi.IsPage(e.Uri,"index.html")) { e.Cancel = true; Log.Write("ui navigation blocked"); }
        };
        core.NavigationCompleted += (_, e) =>
        {
            if (core != messageSource) return;
            if (!e.IsSuccess || e.HttpStatusCode >= 400)
            {
                navigation.TrySetException(new IOException($"指挥舱首页加载失败，HTTP {e.HttpStatusCode}，{e.WebErrorStatus}"));
                return;
            }
            navigation.TrySetResult(true);
        };
        core.ProcessFailed += (_, e) => {
            if (core != messageSource) return;
            EndTopResize();
            if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited)
                rendered.TrySetException(new IOException("首页进程已退出"));
            Core.OnUiProcessFailed(e.ProcessFailedKind.ToString(), e.ExitCode);
        };
        core.Navigate("https://beyond.ui/index.html");
        await navigation.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await rendered.Task.WaitAsync(TimeSpan.FromSeconds(20));
        UiReady = true;
        Core.OnUiLoaded();
    }

    // 界面的浏览器进程整个没了：控件不能再用，换一个新的
    public async Task RecreateWebAsync(string displayArgs)
    {
        messageSource = null;
        Env = null;
        try { Controls.Remove(Web); Web.Dispose(); } catch { }
        UiReady = false;
        Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(Web);
        Web.SendToBack();
        await InitWebAsync(displayArgs);
    }

    public void Reload() { try { Web?.CoreWebView2?.Reload(); } catch (Exception e) { Log.Write("ui reload", e.Message); } }

    public async Task<string> ExecJs(string script)
    {
        try { return Web?.CoreWebView2 == null ? null : await Web.CoreWebView2.ExecuteScriptAsync(script); }
        catch { return null; }
    }

    // 任务栏闪一下（照 flashFrame）
    [StructLayout(LayoutKind.Sequential)] struct FLASHWINFO { public uint cbSize; public nint hwnd; public uint dwFlags, uCount, dwTimeout; }
    [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO fi);
    bool taskbarFlashing;
    public void FlashFrame(bool on)
    {
        if (IsDestroyed || taskbarFlashing == on) return;
        taskbarFlashing = on;
        var fi = new FLASHWINFO { cbSize = (uint)Marshal.SizeOf<FLASHWINFO>(), hwnd = Handle, dwFlags = on ? 0x2u | 0xCu /* FLASHW_TRAY | FLASHW_TIMERNOFG */ : 0u, uCount = on ? uint.MaxValue : 0, dwTimeout = 0 };
        try { FlashWindowEx(ref fi); } catch { }
    }

    // 鼠标进到浏览器时，给界面发一个“鼠标挪到显示区中间”，把悬停提示清掉（照 sendInputEvent mouseMove）
    public void SendMouseMove(double cssX, double cssY)
    {
        try
        {
            nint web = Web?.Handle ?? 0; if (web == 0) return;
            nint target = 0;
            W.EnumChildWindows(web, (h, _) => { if (W.Cls(h) == "Chrome_RenderWidgetHostHWND") { target = h; return false; } return true; }, 0);
            if (target == 0) return;
            double k = ScaleFactor * ZoomFactor;
            var p = new W.POINT { x = (int)Math.Round(cssX * k), y = (int)Math.Round(cssY * k) };
            W.ClientToScreen(Handle, ref p); W.ScreenToClient(target, ref p);
            W.PostMessageW(target, 0x0200 /* WM_MOUSEMOVE */, 0, (nint)(((p.y & 0xffff) << 16) | (p.x & 0xffff)));
        }
        catch { }
    }
    // 把键盘焦点给界面网页（照 Electron 的 webContents.focus()：已经在网页里就什么都不做）。
    // R68 C#：WinForms 的 Focus() 会先把焦点挪到控件自己的窗口、再由 WebView2 交还给网页，网页里正在用的输入框会收到一次 blur + focus。
    // 点地址栏时：界面报“开始编辑” → 这里 Focus() → 地址栏 blur 再 focus → 界面又报“开始编辑” → …… 一秒来回几十次
    // （日志里 10 秒 nav / inputOwner 各几百次，界面跟着一直重画顶栏）。焦点已经在网页里就不再动它
    public void FocusWeb()
    {
        try
        {
            if (Web == null || Web.IsDisposed || !Web.IsHandleCreated) return;
            nint web = Web.Handle, f = W.ForegroundFocus();
            if (f != 0 && (f == web || W.IsChild(web, f))) return;
            Web.Focus();
        }
        catch { }
    }

    // webContents.send(ch, v)
    public void Send(string ch, object v)
    {
        if (IsDestroyed || Web?.CoreWebView2 == null) return;
        try
        {
            long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
            var msg = new JsonObject { ["ev"] = ch, ["v"] = J.Node(v) };
            string json = msg.ToJsonString(J.Opts);
            Web.CoreWebView2.PostWebMessageAsJson(json);
            Perf.Sent(ch, json.Length, Perf.Ms(t0));
        }
        catch (Exception e) { Log.Write("ui send", ch, e.Message); }
    }

    void Reply(long id, string documentId, object v)
    {
        if (IsDestroyed || Web?.CoreWebView2 == null) return;
        try { Web.CoreWebView2.PostWebMessageAsJson(new JsonObject { ["r"] = id, ["documentId"] = documentId, ["v"] = J.Node(v) }.ToJsonString(J.Opts)); }
        catch (Exception e) { Log.Write("ui reply", e.Message); }
    }

    async void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var capturedSource = messageSource;
        if(sender != messageSource || !TrustedUi.IsPage(e.Source,"index.html"))return;
        JsonNode m;
        try { m = JsonNode.Parse(e.WebMessageAsJson); } catch { return; }
        string c = J.Str(J.Get(m, "c"));
        if (c == "__uiReady" && !UiReady)
        {
            firstRender.TrySetResult(true);
            return;
        }
        var args = new A(J.Get(m, "a") as JsonArray);
        if (c == "__backdrop") { await CacheBackdrop(args.Str(0),args.N0(1)); return; }
        if (c == "__resizeTop") { ResizeTop(args); return; }
        if (c == "__drag") { StartDrag(args.S(0)); return; }
        if (c == "__key") { Core.OnHostKey(args[0]); return; }
        if (c == "__perf") { Perf.Page(args.N0(0)); return; }
        Perf.Called(c ?? "?");
        long id = (long)J.N0(m, "id");
        string documentId = J.S(m, "documentId");
        // 卡顿记录：界面发出请求到这里收到用了多久、处理用了多久
        double sent = J.Num(J.Get(m, "t"));
        double waited = double.IsFinite(sent) ? Math.Max(0, Js.Now - sent) : 0;
        long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        object result = null;
        try { result = await Core.HandleIpc(c, args); }
        catch (Exception ex) { Log.Write("ipc", c, ex.Message); }
        if (ReferenceEquals(capturedSource, messageSource)) Reply(id, documentId, result);
        Perf.Ipc(c ?? "?", waited, Perf.Ms(t0));
    }

    int? resizePointer;
    Rectangle resizeOrigin;
    double resizeScale;
    string resizeEdge;

    void ResizeTop(A args)
    {
        int pointer = (int)args.N0(1);
        string action = args.S(0);
        if (action == "begin")
        {
            if (WindowState != FormWindowState.Normal || resizePointer.HasValue) return;
            resizePointer = pointer;
            resizeOrigin = Bounds;
            resizeScale = ScaleFactor;
            resizeEdge = args.S(2);
            Core.OnEnterSizeMove();
            return;
        }
        if (resizePointer != pointer || action is not ("move" or "end")) return;
        if (WindowState == FormWindowState.Normal)
        {
            int dx = (int)Math.Round(args.N0(2) * resizeScale), dy = (int)Math.Round(args.N0(3) * resizeScale);
            int top = Math.Min(resizeOrigin.Top + dy, resizeOrigin.Bottom - MinimumSize.Height);
            int left = resizeEdge == "top-left" ? Math.Min(resizeOrigin.Left + dx, resizeOrigin.Right - MinimumSize.Width) : resizeOrigin.Left;
            int right = resizeEdge == "top-right" ? Math.Max(resizeOrigin.Right + dx, resizeOrigin.Left + MinimumSize.Width) : resizeOrigin.Right;
            var target = Rectangle.FromLTRB(left, top, right, resizeOrigin.Bottom);
            if (Bounds != target) Bounds = target;
        }
        if (action == "end") EndTopResize();
    }

    void EndTopResize()
    {
        if (!resizePointer.HasValue) return;
        resizePointer = null;
        Core.OnExitSizeMove();
    }

    void StartDrag(string how)
    {
        if (how == "dbl") { ToggleMaximize(); return; }
        try
        {
            if (!W.GetCursorPos(out var pointer)) return;
            nint at = (ushort)pointer.x | ((int)(ushort)pointer.y << 16);
            W.ReleaseCapture();
            // Leave the WebView2 callback before Windows enters its modal sizing loop.
            W.PostMessageW(Handle, W.WM_NCLBUTTONDOWN, W.HTCAPTION, at);
        }
        catch { }
    }

    // 最小化 / 最大化 / 还原：先让浮起来的浏览器回到指挥舱里面（Core.OnHostStateChanging），它就跟着指挥舱一起缩放、一起出现，
    // 不会留在原地、露在指挥舱外面，或者还原后过一会儿才冒出来。直接用系统的 ShowWindow：
    // “还原”回到最小化之前的样子（之前是最大化就还是最大化），不像 WindowState = Normal 那样把最大化也丢了。
    public void ToggleMaximize() { if (IsMaximized) Unmaximize(); else Maximize(); }
    public void Minimize() { if (IsDestroyed || IsMinimized) return; Core.OnHostStateChanging("min"); W.ShowWindow(Handle, W.SW.MINIMIZE); }
    public void Maximize() { if (IsDestroyed || IsMaximized) return; Core.OnHostStateChanging("max"); W.ShowWindow(Handle, W.SW.MAXIMIZE); }
    public void Unmaximize() { if (IsDestroyed || !IsMaximized) return; Core.OnHostStateChanging("restore"); W.ShowWindow(Handle, W.SW.RESTORE); }
    public void RestoreWin() { if (!IsDestroyed && IsMinimized) W.ShowWindow(Handle, W.SW.RESTORE); }
    public void ShowInactive() { if (!Visible) { W.ShowWindow(Handle, W.SW.SHOWNOACTIVATE); Visible = true; } }

    // ---- 无边框（照 frame:false）：把标题栏去掉，左右下保留系统的透明拖拽边（Aero 贴边照常）
    const int WM_NCCALCSIZE = 0x0083, WM_GETMINMAXINFO = 0x0024, WM_MOVING = 0x0216, WM_SIZING = 0x0214,
        WM_QUERYENDSESSION = 0x0011, WM_ENDSESSION = 0x0016, WM_WTSSESSION_CHANGE = 0x02B1, WM_POWERBROADCAST = 0x0218,
        WM_DISPLAYCHANGE = 0x007E, WM_DPICHANGED = 0x02E0;

    [StructLayout(LayoutKind.Sequential)]
    struct MINMAXINFO { public W.POINT reserved, maxSize, maxPosition, minTrackSize, maxTrackSize; }
    [StructLayout(LayoutKind.Sequential)]
    struct WINDOWPOS { public nint hwnd, after; public int x, y, cx, cy; public uint flags; }
    const int WM_WINDOWPOSCHANGING = 0x0046;
    const int SC_MINIMIZE = 0xF020, SC_MAXIMIZE = 0xF030, SC_RESTORE = 0xF120;
    const uint SWP_STATECHANGED = 0x8000;   // 系统内部用的标记：这次挪动是最小化 / 最大化 / 还原

    [DllImport("wtsapi32.dll")] static extern bool WTSRegisterSessionNotification(nint hwnd, int flags);
    [DllImport("wtsapi32.dll")] static extern bool WTSUnRegisterSessionNotification(nint hwnd);

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(nint window, int attribute, ref uint value, int size);

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try { WTSRegisterSessionNotification(Handle, 0); } catch { }
        // Windows 11 DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE。旧版系统忽略不支持的属性。
        uint noBorder = 0xfffffffe;
        DwmSetWindowAttribute(Handle, 34, ref noBorder, sizeof(uint));
        // 让系统重新按新的边框算一次
        W.SetWindowPos(Handle, 0, 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOZORDER | W.SWP.FRAMECHANGED | W.SWP.NOACTIVATE);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg != 0 && (m.Msg == TaskbarCreated || m.Msg == TaskbarButtonCreated))
            RefreshOverlay();
        switch (m.Msg)
        {
            case 0x0084: // WM_NCHITTEST: the custom caption leaves sizing to this window.
                if (!W.IsZoomed(Handle) && W.GetWindowRect(Handle,out var bounds))
                {
                    long packed = (long)m.LParam;
                    int x = unchecked((short)packed), y = unchecked((short)(packed >> 16));
                    uint dpi = W.GetDpiForWindow(Handle);
                    int edge = Math.Max(4,W.GetSystemMetricsForDpi(33,dpi)+W.GetSystemMetricsForDpi(92,dpi));
                    bool top=y<bounds.top+edge, bottom=y>=bounds.bottom-edge;
                    if((top||bottom)&&x>=bounds.left&&x<bounds.right&&y>=bounds.top&&y<bounds.bottom)
                    {
                        bool left=x<bounds.left+edge,right=x>=bounds.right-edge;
                        m.Result=top?(left?13:right?14:12):(left?16:right?17:15);
                        return;
                    }
                }
                break;
            case WM_GETMINMAXINFO:
                {
                    base.WndProc(ref m);
                    var info = new W.MONITORINFO { cbSize = (uint)Marshal.SizeOf<W.MONITORINFO>() };
                    if (W.GetMonitorInfoW(W.MonitorFromWindow(m.HWnd, 2), ref info))
                    {
                        var limits = Marshal.PtrToStructure<MINMAXINFO>(m.LParam);
                        limits.maxPosition = new W.POINT { x = info.rcWork.left - info.rcMonitor.left, y = info.rcWork.top - info.rcMonitor.top };
                        limits.maxSize = new W.POINT { x = info.rcWork.right - info.rcWork.left, y = info.rcWork.bottom - info.rcWork.top };
                        Marshal.StructureToPtr(limits, m.LParam, false);
                    }
                    return;
                }
            case WM_NCCALCSIZE:
                {
                    // Both message forms begin with the proposed client RECT.
                    if (!W.IsZoomed(m.HWnd))
                    {
                        var client = Marshal.PtrToStructure<W.RECT>(m.LParam);
                        uint dpi = W.GetDpiForWindow(m.HWnd);
                        int padding = W.GetSystemMetricsForDpi(92, dpi);
                        int side = W.GetSystemMetricsForDpi(32, dpi) + padding;
                        client.left += side;
                        client.right -= side;
                        client.bottom -= W.GetSystemMetricsForDpi(33, dpi) + padding;
                        Marshal.StructureToPtr(client, m.LParam, false);
                    }
                    m.Result = 0;
                    return;
                }
            case (int)W.WM_INPUTLANGCHANGE:
                base.WndProc(ref m);
                Core.OnInputLangChange((long)m.WParam, (long)m.LParam);
                return;
            // 任务栏点一下、Win+↓、任务栏缩略图菜单……系统要最小化 / 最大化 / 还原指挥舱：动之前先把浮起来的浏览器收回来
            case (int)W.WM_SYSCOMMAND:
                {
                    int sc = (int)((long)m.WParam & 0xFFF0);
                    if (sc == SC_MINIMIZE) Core.OnHostStateChanging("min");
                    else if (sc == SC_MAXIMIZE) Core.OnHostStateChanging("max");
                    else if (sc == SC_RESTORE && IsMaximized) Core.OnHostStateChanging("restore");
                }
                break;
            // 兜底：别的途径（显示桌面、Win+M 等）改状态时也一样
            case WM_WINDOWPOSCHANGING:
                if (m.LParam != 0)
                {
                    var wp = Marshal.PtrToStructure<WINDOWPOS>(m.LParam);
                    if ((wp.flags & SWP_STATECHANGED) != 0) Core.OnHostStateChanging("state");
                }
                break;
            case (int)W.WM_ENTERSIZEMOVE:
                Core.OnEnterSizeMove();
                break;
            case (int)W.WM_EXITSIZEMOVE:
                Core.OnExitSizeMove();
                break;
            case WM_MOVING:
            case WM_SIZING:
                Core.OnWillMoveOrResize();
                break;
            case WM_QUERYENDSESSION:
                m.Result = Core.BackupProtected ? 0 : 1;
                return;
            case WM_ENDSESSION:
                if (m.WParam != 0) Core.OnSessionEnd();
                if (((long)m.LParam & 1) != 0) { m.Result = 0; return; } // Installer restart: let shutdown finish and save workspaces.
                break;
            case WM_WTSSESSION_CHANGE:
                if ((int)m.WParam == 7 /*WTS_SESSION_LOCK*/) Core.OnSystemLock();
                break;
            case WM_POWERBROADCAST:
                if ((int)m.WParam == 4 /*PBT_APMSUSPEND*/) Core.OnSuspend();
                else if ((int)m.WParam == 0x12 /*PBT_APMRESUMEAUTOMATIC*/ || (int)m.WParam == 7 /*PBT_APMRESUMESUSPEND*/) Core.OnResume();
                break;
            case 0x0312 /* WM_HOTKEY */:
                Core.OnHotKey((int)m.WParam);
                return;
            case WM_DISPLAYCHANGE:
            case WM_DPICHANGED:
                base.WndProc(ref m);
                Core.OnDisplayMetricsChanged();
                return;
        }
        base.WndProc(ref m);
    }

    protected override void OnResize(EventArgs e)
    {
        // Fill newly exposed strips before DockStyle.Fill expands the child HWND.
        if(resizing && !IsMinimized && Web is {IsHandleCreated:true,IsDisposed:false} &&
           (ClientSize.Width>Web.Width || ClientSize.Height>Web.Height)){
            using var graphics=CreateGraphics();
            graphics.ExcludeClip(Web.Bounds);
            PaintSurface(graphics,ClientRectangle);
        }
        base.OnResize(e);
        if(!IsMinimized && Web is { IsDisposed:false } && Web.IsHandleCreated){
            if(Web.Bounds!=ClientRectangle)Web.Bounds=ClientRectangle;
            if(resizing)W.InvalidateRect(Web.Handle,0,false);
        }
        if (WindowState != FormWindowState.Minimized) LastVisibleMaximized = IsMaximized;
        if (WindowState != lastState)
        {
            var prev = lastState; lastState = WindowState;
            Core.OnWindowStateChanged(prev, WindowState);
        }
        Core.OnHostMovedOrResized(true);
    }

    protected override void OnMove(EventArgs e) { base.OnMove(e); Core.OnHostMovedOrResized(false); }
    protected override void OnDeactivate(EventArgs e) { EndTopResize(); base.OnDeactivate(e); }
    protected override void OnActivated(EventArgs e) { base.OnActivated(e); RefreshWindowIcon(); Core.OnMainFocus(); }
    protected override void OnVisibleChanged(EventArgs e) { base.OnVisibleChanged(e); Core.OnHostMovedOrResized(false); }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (Core.BackupProtected) { e.Cancel = true; return; }
        if (!Core.quitting)
        {
            e.Cancel = true;
            RestoreWin();
            Send("askQuit", null);
            return;
        }
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        try { WTSUnRegisterSessionNotification(Handle); } catch { }
        base.OnFormClosed(e);
        windowIcon?.Dispose();
    }
}
