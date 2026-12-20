using System.Collections.Generic;
using System.Threading;

// Account matching stays in the panel. A separate STA follows Explorer while the
// PowerShell thread is serving requests. Only the existing number window is painted.
public sealed class SignalTrayPresenter : IDisposable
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
            if (ready != null) { try { ready.BeginInvoke(action, ready); } catch (InvalidOperationException) { } return; }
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

// 每个 Signal 账号的托盘图标画上自己的编号（不同颜色），鼠标停上去显示“Signal · 账号 N”。
// 未读数从这个账号的 Signal 日志里读（Signal 每次改托盘图标都会记“setting unread count to N”），画成右上角红点；
// 读不到未读数就不换图标（只改提示文字），免得把 Signal 自己的未读提醒盖掉。
// 只改已有的图标（NIM_MODIFY），不新建托盘图标，点击、右键菜单仍然是 Signal 自己的。
public sealed class AccountTrayIcon : IDisposable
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
    // （这里会被 Windows PowerShell 5.1 的 Add-Type 编译：只能用 C# 5 写法）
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

