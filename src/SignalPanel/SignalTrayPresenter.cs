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
