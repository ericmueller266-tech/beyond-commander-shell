// 托盘账号编号（SignalTrayPresenter）、Signal 窗口停车（BtSignalPark）、Signal 更新检查（BeyondUpdateIndex）：
// 取自 build-523 SignalPanel.ps1 的内嵌 C#。恢复登录窗口复用同一组窗口 API。
using Accessibility;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System;

namespace BeyondShell.SignalPanel;


// Paint just the number. Explorer and Signal retain the icon, unread artwork,
// callback window and context menu. No synthetic tray clicks are needed.

// Account matching stays in the panel. A separate STA tracks Explorer and
// repaints the number overlay independently of panel request handling.
internal sealed class SignalTrayPresenter : IDisposable
{
    readonly int pid;
    readonly string number;
    readonly string dataDir;
    volatile bool disposed;
    public bool IsDisposed { get { return disposed; } }
    public SignalTrayPresenter(int pid, string number) : this(pid, number, null) {}
    public SignalTrayPresenter(int pid, string number, string dataDir)
    {
        this.pid = pid;
        this.number = number;
        this.dataDir = dataDir;
        Post(delegate(TrayLoop loop) { if (!disposed) loop.Add(this); });
    }
    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        Post(delegate(TrayLoop loop) { loop.Remove(this); });
    }
    public static void Shutdown()
    {
        lock (gate) {
            if (starting) Post(delegate(TrayLoop loop) { Application.ExitThread(); });
        }
    }

    static readonly object gate = new object();
    static readonly Queue<Action<TrayLoop>> waiting = new Queue<Action<TrayLoop>>();
    static TrayLoop ready;
    static bool starting;
    static void Post(Action<TrayLoop> action)
    {
        lock (gate) {
            if (ready != null) { ready.BeginInvoke(action, ready); return; }
            waiting.Enqueue(action);
            if (starting) return;
            starting = true;
            var thread = new Thread(Run);
            thread.Name = "Signal account tray";
            thread.IsBackground = true;
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
        }
    }
    static void Run()
    {
        using (var loop = new TrayLoop()) {
            loop.Visible = false;
            IntPtr dispatcherHandle = loop.Handle;
            lock (gate) {
                ready = loop;
                while (waiting.Count != 0) loop.BeginInvoke(waiting.Dequeue(), loop);
            }
            Application.Run();
            lock (gate) { ready = null; starting = false; }
        }
    }

    sealed class TrayLoop : Control
    {
        delegate void ShellEvent(IntPtr hook, uint kind, IntPtr hwnd, int obj, int child, uint thread, uint time);
        [DllImport("user32")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, ShellEvent callback, uint pid, uint thread, uint flags);
        [DllImport("user32")] static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("user32", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string type, string title);
        [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
        [DllImport("user32")] static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder type, int count);
        readonly Dictionary<SignalTrayPresenter, AccountTrayBadge> badges = new Dictionary<SignalTrayPresenter, AccountTrayBadge>();
        readonly Dictionary<SignalTrayPresenter, AccountTrayIcon> icons = new Dictionary<SignalTrayPresenter, AccountTrayIcon>();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        readonly ShellEvent callback;
        IntPtr visibility, foreground;
        uint explorer;
        int retry;
        bool queued;
        bool wasOpen;
        internal TrayLoop()
        {
            callback = OnShellEvent;
            timer.Tick += delegate {
                if (retry == 0) {
                    BindExplorer();
                    bool open = IsWindowVisible(FindWindow("NotifyIconOverflowWindow",null)) ||
                        IsWindowVisible(FindWindow("TopLevelWindowForOverflowXamlIsland",null));
                    if (open != wasOpen) { wasOpen = open; Wake(); return; }
                }
                // An opening flyout can be visible before Explorer publishes its icon rectangles.
                bool retryLookup = retry == 2;
                if (retry > 0) --retry;
                timer.Interval = retry > 0 ? 40 : visibility == IntPtr.Zero ? 200 : 450;
                PaintBadges(retryLookup);
            };
        }
        internal void Add(SignalTrayPresenter account)
        {
            badges.Add(account, new AccountTrayBadge(account.pid, account.number));
            icons.Add(account, new AccountTrayIcon(account.pid, account.number, account.dataDir));
            BindExplorer();
            Wake();
        }
        internal void Remove(SignalTrayPresenter account)
        {
            AccountTrayBadge badge;
            if (badges.TryGetValue(account, out badge)) { badges.Remove(account); badge.Dispose(); }
            AccountTrayIcon icon;
            if (icons.TryGetValue(account, out icon)) { icons.Remove(account); icon.Dispose(); }
            if (badges.Count == 0) { timer.Stop(); Unbind(); }
        }
        void Unbind()
        {
            if (visibility != IntPtr.Zero) UnhookWinEvent(visibility);
            if (foreground != IntPtr.Zero) UnhookWinEvent(foreground);
            visibility = foreground = IntPtr.Zero;
            explorer = 0;
        }
        void BindExplorer()
        {
            uint pid;
            GetWindowThreadProcessId(FindWindow("Shell_TrayWnd", null), out pid);
            if (pid == explorer && visibility != IntPtr.Zero && foreground != IntPtr.Zero) return;
            Unbind();
            if (pid == 0) return;
            explorer = pid;
            // OUTOFCONTEXT, SKIPOWNPROCESS. Only Explorer publishes events to this listener.
            visibility = SetWinEventHook(0x8002, 0x8004, IntPtr.Zero, callback, pid, 0, 2);
            foreground = SetWinEventHook(3, 3, IntPtr.Zero, callback, pid, 0, 2);
        }
        void OnShellEvent(IntPtr hook, uint kind, IntPtr hwnd, int obj, int child, uint thread, uint time)
        {
            if (queued || badges.Count == 0 || hwnd == IntPtr.Zero || child != 0 || (obj != 0 && obj != -4)) return;
            var type = new StringBuilder(80);
            GetClassName(GetAncestor(hwnd, 2), type, type.Capacity);
            QueueShellRefresh(type.ToString());
        }
        void QueueShellRefresh(string surface)
        {
            switch (surface) {
                case "Shell_TrayWnd": case "Shell_SecondaryTrayWnd":
                case "NotifyIconOverflowWindow": case "TopLevelWindowForOverflowXamlIsland":
                    queued = true;
                    BeginInvoke((Action)delegate { queued = false; if (badges.Count != 0) Wake(); });
                    break;
            }
        }
        void Wake()
        {
            retry = 4;
            timer.Interval = 30;
            timer.Start();
            PaintBadges(true);
        }
        void PaintBadges(bool changed)
        {
            foreach (var pair in new List<KeyValuePair<SignalTrayPresenter, AccountTrayBadge>>(badges)) {
                var item = pair.Value;
                if (item.IsDisposed) continue;
                AccountTrayIcon icon;
                // 托盘图标本身画上了账号编号：不再另外叠一个编号小窗
                if (icons.TryGetValue(pair.Key, out icon) && icon.Refresh(changed)) { item.HideBadge(); continue; }
                if (changed) item.ShellChanged();
                item.RefreshPosition();
            }
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing) {
                timer.Dispose(); Unbind();
                foreach (var badge in badges.Values) badge.Dispose();
                badges.Clear();
                foreach (var icon in icons.Values) icon.Dispose();
                icons.Clear();
            }
            base.Dispose(disposing);
        }
    }
}

// 托盘图标的深色标签最多放两位账号编号，悬停提示保留完整编号。
// 未读数从这个账号的 Signal 日志里读（Signal 每次改托盘图标都会记“setting unread count to N”），画成右上角红点；
// 读不到未读数就不换图标（只改提示文字），免得把 Signal 自己的未读提醒盖掉。
// 只改已有的图标（NIM_MODIFY），不新建托盘图标，点击、右键菜单仍然是 Signal 自己的。
internal sealed class AccountTrayIcon : IDisposable
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NotifyData {
        public int size; public IntPtr window; public uint id; public uint flags; public uint callback; public IntPtr icon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string tip;
        public uint state, stateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string info;
        public uint version;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string infoTitle;
        public uint infoFlags; public Guid guid; public IntPtr balloonIcon;
    }
    [DllImport("shell32", CharSet = CharSet.Unicode)] static extern bool Shell_NotifyIcon(uint message, ref NotifyData data);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr previous, string type, string title);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32")] static extern bool DestroyIcon(IntPtr icon);
    [DllImport("user32")] static extern uint GetDpiForSystem();
    const uint Modify = 1, IconFlag = 2, TipFlag = 4, ShowTip = 0x80;
    readonly int pid;
    readonly string number;
    readonly string logs;
    IntPtr host, current;
    uint id;
    int unread = -1, shown = -2;
    long logStamp = -1;
    DateTime nextSearch, nextLog, nextAssert;
    bool disposed;
    public AccountTrayIcon(int pid, string number, string dataDir)
    {
        this.pid = pid;
        this.number = number ?? "";
        logs = string.IsNullOrEmpty(dataDir) ? null : System.IO.Path.Combine(dataDir, "logs");
    }
    string Tip { get { return "Signal · 账号 " + number + (unread > 0 ? "（" + unread + " 条未读）" : ""); } }
    NotifyData Data(uint flags)
    {
        var d = new NotifyData();
        d.size = Marshal.SizeOf(typeof(NotifyData)); d.window = host; d.id = id; d.flags = flags | ShowTip; d.tip = Tip;
        d.info = ""; d.infoTitle = "";
        return d;
    }
    bool Find()
    {
        int owner;
        if (host != IntPtr.Zero && IsWindow(host) && GetWindowThreadProcessId(host, out owner) != 0 && owner == pid) return true;
        host = IntPtr.Zero;
        if (DateTime.UtcNow < nextSearch) return false;
        nextSearch = DateTime.UtcNow.AddSeconds(3);
        IntPtr w = IntPtr.Zero;
        while ((w = FindWindowEx(IntPtr.Zero, w, "Electron_NotifyIconHostWindow", null)) != IntPtr.Zero) {
            GetWindowThreadProcessId(w, out owner);
            if (owner != pid) continue;
            host = w;
            // Electron 的托盘图标编号从 2 开始，关掉再打开托盘会用下一个编号。只改提示文字来探测，找到就是它
            for (uint candidate = 2; candidate < 66; candidate++) {
                id = candidate;
                var probe = Data(TipFlag);
                if (Shell_NotifyIcon(Modify, ref probe)) { shown = -2; return true; }
            }
            host = IntPtr.Zero;
        }
        // 没找到（Signal 关了托盘图标、还在启动）：15 秒后再找，别一直挨个试
        nextSearch = DateTime.UtcNow.AddSeconds(15);
        return false;
    }
    // Signal 的日志：logs 文件夹里最新的 .log，读最后一段，找最后一次“setting unread count to N”
    void ReadUnread()
    {
        if (logs == null || DateTime.UtcNow < nextLog) return;
        nextLog = DateTime.UtcNow.AddSeconds(2);
        try {
            if (!System.IO.Directory.Exists(logs)) { unread = -1; return; }
            var files = new System.IO.DirectoryInfo(logs).GetFiles("*.log");
            Array.Sort(files, delegate(System.IO.FileInfo a, System.IO.FileInfo b) { return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc); });
            long stamp = files.Length == 0 ? 0 : files[0].LastWriteTimeUtc.Ticks ^ files[0].Length;
            if (stamp == logStamp) return;
            logStamp = stamp;
            int found = -1;
            for (int i = 0; i < files.Length && i < 3 && found < 0; i++) found = LastUnread(files[i].FullName);
            if (found >= 0) unread = found;
        } catch (Exception) { }
    }
    public static int LastUnread(string file)
    {
        using (var stream = new System.IO.FileStream(file, System.IO.FileMode.Open, System.IO.FileAccess.Read, System.IO.FileShare.ReadWrite | System.IO.FileShare.Delete)) {
            long start = Math.Max(0, stream.Length - 256 * 1024);
            stream.Seek(start, System.IO.SeekOrigin.Begin);
            var bytes = new byte[stream.Length - start];
            int read = 0, n;
            while (read < bytes.Length && (n = stream.Read(bytes, read, bytes.Length - read)) > 0) read += n;
            var text = Encoding.UTF8.GetString(bytes, 0, read);
            const string marker = "setting unread count to ";
            int at = text.LastIndexOf(marker, StringComparison.Ordinal);
            if (at < 0) return -1;
            int value = 0, digits = 0;
            for (int i = at + marker.Length; i < text.Length && digits < 7 && char.IsDigit(text[i]); i++, digits++) value = value * 10 + (text[i] - '0');
            return digits == 0 ? -1 : value;
        }
    }
    // 托盘图标：底图就是 Signal 官方的程序图标（从正在运行的 Signal.exe 取），只在角落加东西区分：
    //   右下角深色小标签写账号编号（最多两位），有未读时右上角一个带白边的红点。取不到官方图标时退回成蓝色圆底。
    // 面板直接编译本文件。供 Windows PowerShell 5.1 Add-Type 使用的版本在 installer/SignalTrayPresenter.cs。
    System.Drawing.Bitmap baseIcon; bool baseTried;
    System.Drawing.Bitmap BaseIcon()
    {
        if (baseTried) return baseIcon;
        baseTried = true;
        try {
            using (var p = System.Diagnostics.Process.GetProcessById(pid)) {
                string exe = p.MainModule.FileName;
                using (var ic = System.Drawing.Icon.ExtractAssociatedIcon(exe)) if (ic != null) baseIcon = ic.ToBitmap();
            }
        } catch { }
        return baseIcon;
    }
    public static System.Drawing.Bitmap Draw(string number, int unread, int size) { return Draw(number, unread, size, null); }
    public static System.Drawing.Bitmap Draw(string number, int unread, int size, System.Drawing.Image official)
    {
        var bitmap = new System.Drawing.Bitmap(size, size, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        using (var g = System.Drawing.Graphics.FromImage(bitmap)) {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.Clear(System.Drawing.Color.Transparent);
            if (official != null) g.DrawImage(official, new System.Drawing.Rectangle(0, 0, size, size));
            else using (var blue = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(255, 0x3A, 0x76, 0xF0))) g.FillEllipse(blue, 0, 0, size - 1, size - 1);
            float ring = Math.Max(1f, size * 0.06f);
            // 右下角编号标签
            string label = (number ?? "").Length > 2 ? number.Substring(number.Length - 2) : (number ?? "");
            if (label.Length > 0) {
                float bh = size * 0.56f;
                using (var font = new System.Drawing.Font("Segoe UI", bh * 0.80f, System.Drawing.FontStyle.Bold, System.Drawing.GraphicsUnit.Pixel))
                using (var format = new System.Drawing.StringFormat(System.Drawing.StringFormat.GenericTypographic)) {
                    float tw = g.MeasureString(label, font, 100, format).Width;
                    float bw = Math.Max(bh, tw + bh * 0.42f), x = size - bw, y = size - bh;
                    using (var outline = RoundRect(x - ring, y - ring, bw + ring, bh + ring, (bh + ring) / 2))
                    using (var white = new System.Drawing.SolidBrush(System.Drawing.Color.White)) g.FillPath(white, outline);
                    using (var pill = RoundRect(x, y, bw, bh, bh / 2))
                    using (var dark = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(255, 0x11, 0x18, 0x27))) g.FillPath(dark, pill);
                    format.Alignment = format.LineAlignment = System.Drawing.StringAlignment.Center;
                    g.DrawString(label, font, System.Drawing.Brushes.White, new System.Drawing.RectangleF(x, y + bh * 0.02f, bw, bh), format);
                }
            }
            // 右上角未读红点
            if (unread > 0) {
                float dot = size * 0.36f;
                using (var white = new System.Drawing.SolidBrush(System.Drawing.Color.White)) g.FillEllipse(white, size - dot - ring, 0f, dot + ring, dot + ring);
                using (var red = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(255, 0xEF, 0x44, 0x44))) g.FillEllipse(red, size - dot - ring / 2, ring / 2, dot, dot);
            }
        }
        return bitmap;
    }
    static System.Drawing.Drawing2D.GraphicsPath RoundRect(float x, float y, float w, float h, float r)
    {
        var p = new System.Drawing.Drawing2D.GraphicsPath();
        float d = Math.Min(r * 2, Math.Min(w, h));
        p.AddArc(x, y, d, d, 180, 90); p.AddArc(x + w - d, y, d, d, 270, 90);
        p.AddArc(x + w - d, y + h - d, d, d, 0, 90); p.AddArc(x, y + h - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }
    // true：图标已经换成带编号的（不需要再叠编号小窗）
    public bool Refresh(bool shellChanged)
    {
        if (disposed || !Find()) return false;
        ReadUnread();
        var now = DateTime.UtcNow;
        if (unread < 0) {
            if (shown != -1 || shellChanged || now >= nextAssert) { var tip = Data(TipFlag); Shell_NotifyIcon(Modify, ref tip); shown = -1; nextAssert = now.AddSeconds(5); }
            return false;
        }
        // Signal 改未读数时会换回自己的图标；5 秒内（或看到新的未读数时）再换回来
        if (shown != unread || shellChanged || now >= nextAssert) {
            if (shown != unread || current == IntPtr.Zero) {
                uint dpi = 96;
                try { dpi = GetDpiForSystem(); } catch (EntryPointNotFoundException) { }
                using (var bitmap = Draw(number, unread, (int)Math.Max(16, Math.Round(16.0 * dpi / 96)), BaseIcon())) {
                    var next = bitmap.GetHicon();
                    if (current != IntPtr.Zero) DestroyIcon(current);
                    current = next;
                }
            }
            var data = Data(IconFlag | TipFlag);
            data.icon = current;
            if (!Shell_NotifyIcon(Modify, ref data)) { host = IntPtr.Zero; return false; }
            shown = unread;
            nextAssert = now.AddSeconds(5);
        }
        return true;
    }
    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        if (current != IntPtr.Zero) { DestroyIcon(current); current = IntPtr.Zero; }
        if (baseIcon != null) { baseIcon.Dispose(); baseIcon = null; }
    }
}

internal sealed class AccountTrayBadge : Form {
    [StructLayout(LayoutKind.Sequential)]
    struct Identifier { public int size; public IntPtr window; public uint id; public Guid guid; }
    [StructLayout(LayoutKind.Sequential)]
    struct TrayBounds { public int left, top, right, bottom; }
    [DllImport("shell32")] static extern int Shell_NotifyIconGetRect(ref Identifier key, out TrayBounds bounds);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr previous, string type, string title);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr window,uint flags);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr window,uint command);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder name,int length);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("oleacc")] static extern int AccessibleObjectFromPoint(Point point,
        [MarshalAs(UnmanagedType.Interface)] out IAccessible accessible, out object child);
    const string HostClass = "Electron_NotifyIconHostWindow";
    readonly int pid;
    readonly string number;
    IntPtr host;
    uint iconId;
    DateTime nextSearch;
    DateTime nextCheck;
    Point checkedPoint;
    IntPtr checkedSurface;
    bool isSignalItem;
    Rectangle last;
    // Explorer can raise its overflow flyout without changing a single icon's bounds.
    // A visible topmost badge can therefore be completely behind the flyout.
    static bool CoveredByTray(IntPtr badge, IntPtr tray) {
        IntPtr above=badge;
        for(int i=0;i<256;i++) {
            above=GetWindow(above,3); // GW_HWNDPREV: the next window above us
            if(above==IntPtr.Zero)return false;
            if(above==tray)return true;
        }
        return false;
    }

    public AccountTrayBadge(int pid,string number) {
        this.pid=pid; this.number=number;
        FormBorderStyle=FormBorderStyle.None; ShowInTaskbar=false; TopMost=true;
        StartPosition=FormStartPosition.Manual; AutoScaleMode=AutoScaleMode.None;
        BackColor=Color.FromArgb(36,78,184); Opacity=0.99; DoubleBuffered=true;
        AccessibleName="Signal #"+number;
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get {
        var cp=base.CreateParams;
        cp.ExStyle |= 0x08000000 | 0x80000 | 0x80 | 0x20; // no activate, layered, tool window, click-through
        return cp;
    }}
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        using var font=new Font("Segoe UI",Math.Max(6,ClientSize.Height-2),FontStyle.Bold,GraphicsUnit.Pixel);
        using var center=StringFormat.GenericTypographic;
        center.Alignment=center.LineAlignment=StringAlignment.Center;
        center.FormatFlags |= StringFormatFlags.NoWrap;
        e.Graphics.TextRenderingHint=BrandText.Hint;
        e.Graphics.DrawString(number,font,Brushes.White,ClientRectangle,center);
    }
    static string ClassOf(IntPtr w) {
        var name=new StringBuilder(100);
        return GetClassName(w,name,name.Capacity)>0?name.ToString():"";
    }
    bool IsSignalButton(IntPtr surface,Point point) {
        if(surface==checkedSurface && point==checkedPoint && DateTime.UtcNow<nextCheck)return isSignalItem;
        checkedSurface=surface;checkedPoint=point;nextCheck=DateTime.UtcNow.AddSeconds(1);
        IAccessible item=null;object child;
        try {
            isSignalItem=AccessibleObjectFromPoint(point,out item,out child)==0 && item!=null &&
                (item.get_accName(child)??"").IndexOf("Signal",StringComparison.OrdinalIgnoreCase)>=0;
        } catch(COMException){isSignalItem=false;}
        finally {if(item!=null && Marshal.IsComObject(item))Marshal.ReleaseComObject(item);}
        return isSignalItem;
    }
    bool Locate(out TrayBounds bounds) {
        bounds=new TrayBounds();
        int owner;
        if(host!=IntPtr.Zero && GetWindowThreadProcessId(host,out owner)!=0 && owner==pid && ClassOf(host)==HostClass){
            var key=new Identifier{size=Marshal.SizeOf(typeof(Identifier)),window=host,id=iconId};
            if(Shell_NotifyIconGetRect(ref key,out bounds)==0)return true;
        }
        if(DateTime.UtcNow<nextSearch)return false;
        nextSearch=DateTime.UtcNow.AddSeconds(3);host=IntPtr.Zero;
        IntPtr w=IntPtr.Zero;
        while((w=FindWindowEx(IntPtr.Zero,w,HostClass,null))!=IntPtr.Zero) {
            GetWindowThreadProcessId(w,out owner);
            if(owner!=pid)continue;
            var key=new Identifier{size=Marshal.SizeOf(typeof(Identifier)),window=w};
            // Electron starts at 2; re-enabling its tray allocates the next ID.
            for(uint id=2;id<66;id++){
                key.id=id;
                int result=Shell_NotifyIconGetRect(ref key,out bounds);
                if(result==0){host=w;iconId=id;return true;}
            }
        }
        return false;
    }
    public void ShellChanged() { nextSearch = nextCheck = DateTime.MinValue; }
    public void HideBadge() { if (Visible) Hide(); }
    public void RefreshPosition() {
        IntPtr previous=IntPtr.Zero;
        try {
            try { previous=SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch(EntryPointNotFoundException){}
            TrayBounds b;
            if(!Locate(out b)||b.right<=b.left||b.bottom<=b.top){if(Visible)Hide();return;}
            var center=new Point((b.left+b.right)/2,(b.top+b.bottom)/2);
            Point sample=new Point(center.X,b.top+(b.bottom-b.top)/4);
            IntPtr surface=GetAncestor(WindowFromPoint(sample),2);
            string type=ClassOf(surface);
            if(type!="Shell_TrayWnd" && type!="Shell_SecondaryTrayWnd" && type!="NotifyIconOverflowWindow" && type!="TopLevelWindowForOverflowXamlIsland"){
                if(Visible)Hide();return;
            }
            // Some shells return the overflow chevron bounds for collapsed icons.
            if((type=="Shell_TrayWnd" || type=="Shell_SecondaryTrayWnd") && !IsSignalButton(surface,sample)){
                if(Visible)Hide();return;
            }
            uint dpi=96;try { dpi=GetDpiForWindow(surface); } catch(EntryPointNotFoundException){}
            int scale=(int)Math.Max(96u,dpi);
            int icon=Math.Min(Math.Min(b.right-b.left,b.bottom-b.top),16*scale/96);
            int height=Math.Min(icon,Math.Max(8,9*scale/96));
            int width=Math.Min(b.right-b.left,Math.Max(height,(number.Length*6+2)*scale/96));
            var rect=new Rectangle(center.X+(icon+1)/2-width,center.Y+(icon+1)/2-height,width,height);
            if(!Visible || last!=rect || CoveredByTray(Handle,surface)) {
                if(!Visible){Bounds=rect;Show();}
                // HWND_TOP explicitly raises the existing topmost window within its band.
                if(SetWindowPos(Handle,IntPtr.Zero,rect.X,rect.Y,rect.Width,rect.Height,0x10))
                    last=rect;
            }
        } finally { if(previous!=IntPtr.Zero)SetThreadDpiAwarenessContext(previous); }
    }
}


internal static class BtSignalPark {
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLong(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    internal static bool RestoreLogin(int pid, long started, string dataDir, string image)
    {
        if (pid <= 0 || started <= 0 || AccountRunner.StartTicks(pid) != started) return false;
        var matches = SignalProcessMatch.MainProcessesFor(dataDir);
        if (matches.Count != 1 || matches[0].Pid != pid ||
            !string.Equals(matches[0].Exe, image, StringComparison.OrdinalIgnoreCase)) return false;
        bool shown = false;
        EnumWindows((window, _) => {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != pid || GetWindow(window, 4) != IntPtr.Zero) return true;
            var name = new StringBuilder(256);
            GetClassName(window, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            if (AccountRunner.StartTicks(pid) != started) return false;
            shown = ShowWindowAsync(window, IsIconic(window) ? 9 : 5);
            if (shown) SetForegroundWindow(window);
            return !shown;
        }, IntPtr.Zero);
        return shown;
    }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    const int GWL_EXSTYLE = -20;
    const long WS_EX_APPWINDOW = 0x00040000L, WS_EX_TOOLWINDOW = 0x00000080L;
    const uint NOSIZE = 0x0001, NOZORDER = 0x0004, NOACTIVATE = 0x0010, FRAMECHANGED = 0x0020, SHOWWINDOW = 0x0040;

    public static IntPtr[] MainWindows(int[] pids) {
        var set = new HashSet<int>(pids);
        var list = new List<IntPtr>();
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!set.Contains((int)pid) || GetWindow(h, 4) != IntPtr.Zero) return true;
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            if (!c.ToString().StartsWith("Chrome_WidgetWin")) return true;
            var t = new StringBuilder(256); GetWindowText(h, t, 256);
            if (t.ToString().IndexOf("Signal", StringComparison.OrdinalIgnoreCase) < 0) return true;
            list.Add(h); return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
    public static bool IsForeground(IntPtr h) { return GetForegroundWindow() == h; }
    public static bool IsMinimized(IntPtr h) { return IsIconic(h); }
    // Show off-screen, behind everything, without activating it or giving it a taskbar button.
    public static long Park(IntPtr h, long knownEx) {
        long ex = knownEx != 0 ? knownEx : GetLong(h, GWL_EXSTYLE).ToInt64();
        SetLong(h, GWL_EXSTYLE, new IntPtr((ex & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW));
        SetWindowPos(h, new IntPtr(1), -32000, -32000, 0, 0, NOSIZE | NOACTIVATE | FRAMECHANGED | SHOWWINDOW);
        return ex;
    }
    // Back on screen as a normal window (the user opened it from the tray).
    public static void Unpark(IntPtr h, long ex, int x, int y) {
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | FRAMECHANGED | SHOWWINDOW);
    }
    // Panel exiting: hand the window back to Signal exactly as a hidden tray window.
    public static void Restore(IntPtr h, long ex, int x, int y) {
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
    }
    public static int[] Size(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[] { r.Right - r.Left, r.Bottom - r.Top }; }
    // A window an older panel parked: visible, not minimized, far off-screen, with the tool-window
    // style the park added. Hand it back as a hidden tray window, centered for the next open.
    public static bool ReleaseIfParked(IntPtr h, int x, int y) {
        if (!IsWindowVisible(h) || IsIconic(h)) return false;
        RECT r; if (!GetWindowRect(h, out r) || r.Left > -30000 || r.Top > -30000) return false;
        long ex = GetLong(h, GWL_EXSTYLE).ToInt64();
        if ((ex & WS_EX_TOOLWINDOW) == 0) return false;
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex & ~WS_EX_TOOLWINDOW));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
        return true;
    }
}

// Loaded by the Windows PowerShell 5.1 panel as a precompiled .NET Framework DLL.
// Only classifies the existing read-only update snapshot. Never opens a process.

internal sealed class BeyondUpdateIndex
{
    private static readonly Regex Bridge = new Regex(
        @"(?:^|\s)--signal-panel-account=(Account[0-9]+)(?=\s|$)", RegexOptions.IgnoreCase);
    private static readonly Regex Flag = new Regex("--user-data-dir", RegexOptions.IgnoreCase);
    private static readonly Regex DirectoryArg = new Regex(
        @"(?:^|\s)(?:""--user-data-dir=([^""]+)""|--user-data-dir(?:=|\s+)(?:""([^""]+)""|([^\s""]+)))(?=\s|$)",
        RegexOptions.IgnoreCase);
    private readonly HashSet<string> bridges = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> folders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private readonly List<string> unquoted = new List<string>();

    public void AddBridge(string command)
    {
        if (String.IsNullOrEmpty(command)) return;
        foreach (Match m in Bridge.Matches(command)) bridges.Add(m.Groups[1].Value);
    }

    public void AddMain(string command)
    {
        if (String.IsNullOrEmpty(command) || Flag.Matches(command).Count != 1) return;
        Match m = DirectoryArg.Match(command);
        if (!m.Success) return;
        if (m.Groups[3].Success)
        {
            // Preserve the original panel's handling of old, unquoted paths with spaces.
            unquoted.Add(command);
            folders.Add(m.Groups[3].Value);
        }
        else folders.Add(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value);
    }

    public bool HasBridge(string account) { return bridges.Contains(account); }

    public bool HasMain(string folder)
    {
        if (String.IsNullOrEmpty(folder)) return false;
        if (folders.Contains(folder)) return true;
        if (unquoted.Count == 0 || !Regex.IsMatch(folder, @"\s")) return false;
        string pattern = @"(?:^|\s)--user-data-dir(?:=|\s+)" + Regex.Escape(folder) + @"(?=\s|$)";
        foreach (string command in unquoted)
            if (Regex.IsMatch(command, pattern, RegexOptions.IgnoreCase)) return true;
        return false;
    }
}
