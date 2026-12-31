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
