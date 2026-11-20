[CmdletBinding(DefaultParameterSetName='Run')]
param(
  [Parameter(Mandatory=$true,ParameterSetName='Run')][int]$OwnerPid,
  [Parameter(Mandatory=$true,ParameterSetName='Run')][long]$HostWindow,
  [Parameter(Mandatory=$true,ParameterSetName='Check')][switch]$SelfTest
)
$ErrorActionPreference = 'Stop'
# Electron decodes the helper output as UTF-8, including localized compiler errors.
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding } catch {}
try {
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CommanderCaptionGuard {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] public struct MouseInfo { public Point point; public uint data, flags, time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct Message { public IntPtr hwnd; public uint message; public UIntPtr wparam; public IntPtr lparam; public uint time; public Point point; public uint privateData; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
  public delegate IntPtr MouseProc(int code, UIntPtr message, IntPtr data);
  [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SetWindowsHookExW(int id, MouseProc proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, UIntPtr message, IntPtr data);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string name);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int size);
  [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SendMessageTimeoutW(IntPtr hwnd, uint message, UIntPtr wparam, IntPtr lparam, uint flags, uint timeout, out UIntPtr result);
  [DllImport("user32.dll")] static extern int GetMessageW(out Message message, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref Message message);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Message message);
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr hwnd, UIntPtr id, uint interval, IntPtr proc);
  [DllImport("user32.dll")] static extern bool KillTimer(IntPtr hwnd, UIntPtr id);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)]
  struct GuiThreadInfo {
    public uint size, flags;
    public IntPtr active, focus, capture, menuOwner, moveSize, caret;
    public Rect caretRect;
  }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
  [DllImport("imm32.dll")] static extern IntPtr ImmGetDefaultIMEWnd(IntPtr hwnd);
  static IntPtr lastBrowser, lastFocus, lastLayout;
  static int lastNative = -1;
  static volatile bool inputProbeAvailable = true;
  static int probeRunning;
  static void ScheduleInputProbe() {
    if (!inputProbeAvailable || System.Threading.Interlocked.CompareExchange(ref probeRunning, 1, 0) != 0) return;
    System.Threading.ThreadPool.QueueUserWorkItem(delegate(object unused) {
      try { ObserveInputMode(); }
      catch (EntryPointNotFoundException) { inputProbeAvailable = false; }
      catch (DllNotFoundException) { inputProbeAvailable = false; }
      catch (Exception) { lastBrowser = IntPtr.Zero; }
      finally { System.Threading.Interlocked.Exchange(ref probeRunning, 0); }
    });
  }
  static bool ChineseLayout(IntPtr layout) { return (layout.ToInt64() & 0x3ff) == 4; }

  // Timer on the existing helper thread. Query only the foreground embedded browser.
  // Never handle keystrokes, inspect drafts, set a language or open an IME.
  static void ObserveInputMode() {
    if (!inputProbeAvailable) return;
    if (GetForegroundWindow() != host) { lastBrowser = IntPtr.Zero; return; }
    var info = new GuiThreadInfo();
    info.size = (uint)Marshal.SizeOf(typeof(GuiThreadInfo));
    if (!GetGUIThreadInfo(0, ref info) || (info.flags & 0x1e) != 0 || info.focus == IntPtr.Zero) {
      lastBrowser = IntPtr.Zero; return;
    }
    IntPtr browser = BrowserUnderHost(info.focus);
    if (browser == IntPtr.Zero) { lastBrowser = IntPtr.Zero; return; }
    uint pid;
    uint tid = GetWindowThreadProcessId(info.focus, out pid);
    if (tid == 0) return;
    IntPtr layout = GetKeyboardLayout(tid);
    if (layout == IntPtr.Zero) return;
    int native = -1;
    if (ChineseLayout(layout)) {
      IntPtr ime = ImmGetDefaultIMEWnd(info.focus);
      UIntPtr opened, conversion;
      const uint WM_IME_CONTROL = 0x0283, IMC_GETOPENSTATUS = 5, IMC_GETCONVERSIONMODE = 1;
      if (ime != IntPtr.Zero && SendMessageTimeoutW(ime, WM_IME_CONTROL, new UIntPtr(IMC_GETOPENSTATUS), IntPtr.Zero, 0x0003, 12, out opened) != IntPtr.Zero) {
        if (opened == UIntPtr.Zero) native = 0;
        else if (SendMessageTimeoutW(ime, WM_IME_CONTROL, new UIntPtr(IMC_GETCONVERSIONMODE), IntPtr.Zero, 0x0003, 12, out conversion) != IntPtr.Zero)
          native = (int)(conversion.ToUInt64() & 1);
      }
    }
    bool same = browser == lastBrowser && info.focus == lastFocus;
    bool changed = !same || layout != lastLayout || (native >= 0 && native != lastNative);
    if (!same || layout != lastLayout || native >= 0) lastNative = native;
    lastBrowser = browser; lastFocus = info.focus; lastLayout = layout;
    if (changed) {
      string roles = "";
      if (ChineseLayout(layout)) {
        string role = "frame";
        if (info.focus != browser) {
          StringBuilder cls = new StringBuilder(96);
          GetClassNameW(info.focus, cls, cls.Capacity);
          role = cls.ToString() == "Chrome_RenderWidgetHostHWND" ? "proxy" : "child";
        }
        string caret = info.caret == IntPtr.Zero ? "none" :
          (info.caret == browser || IsChild(browser, info.caret) ? "inside" : "outside");
        roles = " " + role + " " + caret;
      }
      Console.WriteLine("INPUTSTATE " + browser.ToInt64() + " " + info.focus.ToInt64() + " " +
        unchecked((uint)layout.ToInt64()) + " " + native + " " + (same ? 0 : 1) + roles);
    }
  }
  // Observe a physical Ctrl+Space release only while the commander is in front.
  // Windows and the editor always receive the original key. No text or clipboard access.
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool PostThreadMessageW(uint tid, uint msg, UIntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  const uint ChordMessage = 0x8001;
  delegate void ForegroundProc(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint tid, uint at);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr dll, ForegroundProc cb, uint pid, uint tid, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
  static readonly ForegroundProc foregroundProc = OnForeground;
  static void OnForeground(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint tid, uint at) {
    UpdateShortcutHook();
  }
  static uint guardThread;
  static IntPtr keyHook, chordWindow, chordFocus;
  static bool spaceDown;
  static int modifiers;
  static long keyHookRetry;
  static bool announcedKeys;
  static readonly MouseProc keyProc = OnShortcut;
  // Sided VKs distinguish both Control keys; any Shift/Alt/Windows key vetoes the chord.
  static readonly int[] modifierKeys = { 0xA2, 0xA3, 0xA0, 0xA1, 0xA4, 0xA5, 0x5B, 0x5C };
  static void UpdateShortcutHook() {
    if (GetForegroundWindow() != host) {
      if (keyHook != IntPtr.Zero && UnhookWindowsHookEx(keyHook)) keyHook = IntPtr.Zero;
      chordWindow = IntPtr.Zero; spaceDown = false;
      return;
    }
    if (keyHook != IntPtr.Zero || DateTime.UtcNow.Ticks < keyHookRetry) return;
    modifiers = 0;
    for (int i = 0; i < modifierKeys.Length; i++)
      if (GetAsyncKeyState(modifierKeys[i]) < 0) modifiers |= (1 << i);
    spaceDown = GetAsyncKeyState(0x20) < 0;
    keyHook = SetWindowsHookExW(13, keyProc, GetModuleHandleW(null), 0);
    if (keyHook == IntPtr.Zero) {
      if (keyHookRetry == 0) Console.WriteLine("ERROR input shortcut observer unavailable");
      keyHookRetry = DateTime.UtcNow.AddSeconds(10).Ticks;
    } else {
      keyHookRetry = 0;
      if (!announcedKeys) { announcedKeys = true; Console.WriteLine("INPUTREADY"); }
    }
  }
  static IntPtr EditorWindow(out IntPtr focus) {
    focus = IntPtr.Zero;
    if (GetForegroundWindow() != host) return IntPtr.Zero;
    var info = new GuiThreadInfo(); info.size = (uint)Marshal.SizeOf(typeof(GuiThreadInfo));
    if (!GetGUIThreadInfo(0, ref info) || (info.flags & 0x1e) != 0) return IntPtr.Zero;
    focus = info.focus;
    return BrowserUnderHost(focus);
  }
  // Return 1 to arm on down, 2 to finish on up, -1 to cancel, or 0 to ignore.
  static int ShortcutStep(int vk, bool down, int modifier) {
    if (modifier >= 0) {
      if (down) modifiers |= 1 << modifier; else modifiers &= ~(1 << modifier);
      return modifier >= 2 && down ? -1 : 0;
    }
    if (vk != 0x20) return down ? -1 : 0;
    if (down == spaceDown) return 0;
    spaceDown = down;
    if (!down) return 2;
    return (modifiers & 3) != 0 && (modifiers & ~3) == 0 ? 1 : -1;
  }
  static IntPtr OnShortcut(int code, UIntPtr message, IntPtr data) {
    if (code == 0) try {
      int vk = Marshal.ReadInt32(data), flags = Marshal.ReadInt32(data, 8);
      bool down = (flags & 0x80) == 0;
      if ((flags & 0x10) == 0) {
        int step = ShortcutStep(vk, down, Array.IndexOf(modifierKeys, vk));
        if (step < 0) chordWindow = IntPtr.Zero;
        else if (step == 1) chordWindow = EditorWindow(out chordFocus);
        else if (step == 2 && chordWindow != IntPtr.Zero) {
          IntPtr focus;
          if (EditorWindow(out focus) == chordWindow && (focus == chordFocus || chordFocus == chordWindow))
            PostThreadMessageW(guardThread, ChordMessage, new UIntPtr(unchecked((ulong)chordWindow.ToInt64())), focus);
          chordWindow = IntPtr.Zero;
        }
      }
    } catch { chordWindow = IntPtr.Zero; }
    return CallNextHookEx(keyHook, code, message, data);
  }
  static IntPtr host, hook;
  static uint owner;
  static int gesture;
  static bool suppressRelease;
  static Point origin;
  static long lastPointAt;
  static int OuterEdge(Point point) {
    Rect r; if (!GetWindowRect(host, out r) || IsZoomed(host)) return 0;
    int margin = Math.Max(5, (int)(8 * GetDpiForWindow(host) / 96));
    bool left = point.x >= r.left && point.x < r.left + margin;
    bool right = point.x < r.right && point.x >= r.right - margin;
    bool top = point.y >= r.top && point.y < r.top + margin;
    bool bottom = point.y < r.bottom && point.y >= r.bottom - margin;
    if (top && left) return 13; if (top && right) return 14;
    if (bottom && left) return 16; if (bottom && right) return 17;
    return left ? 10 : right ? 11 : top ? 12 : bottom ? 15 : 0;
  }
  static MouseProc callback = OnMouse;
  static bool HostAlive() {
    uint pid;
    return IsWindow(host) && GetWindowThreadProcessId(host, out pid) != 0 && pid == owner;
  }
  static IntPtr BrowserUnderHost(IntPtr hit) {
    if (hit == IntPtr.Zero) return IntPtr.Zero;
    if (!IsChild(host, hit)) {
      // R59: in IME-compat mode the active browser is a top-level window owned by the host (not a child). Accept it too,
      // but never the commander's own windows (menus etc. are owned by the host as well).
      IntPtr root = GetAncestor(hit, 2 /* GA_ROOT */);
      if (root == IntPtr.Zero || GetWindow(root, 4 /* GW_OWNER */) != host) return IntPtr.Zero;
      uint rootPid; GetWindowThreadProcessId(root, out rootPid);
      if (rootPid == owner) return IntPtr.Zero;
      StringBuilder rootName = new StringBuilder(128);
      GetClassNameW(root, rootName, rootName.Capacity);
      return rootName.ToString().StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) ? root : IntPtr.Zero;
    }
    // Only a direct browser child inside this host; never external browser windows.
    for (int i=0; hit != IntPtr.Zero && hit != host && i<32; i++) {
      IntPtr parent = GetParent(hit);
      if (parent == host) {
        StringBuilder name = new StringBuilder(128);
        GetClassNameW(hit, name, name.Capacity);
        return name.ToString().StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) ? hit : IntPtr.Zero;
      }
      hit = parent;
    }
    return IntPtr.Zero;
  }
  // Keep WM_MOUSEMOVE in the input chain so Windows advances the real cursor.
  // Only swallow the down/up pair delivered in place of the browser's native drag.
  public static bool ConsumeGestureMessage(uint message) {
    return message == 0x0201 || message == 0x0202;
  }
  public static long PointerTime(long utcMs, uint currentTick, uint eventTick) {
    return utcMs - unchecked(currentTick - eventTick);
  }
  static IntPtr OnMouse(int code, UIntPtr message, IntPtr data) {
    if (code < 0) return CallNextHookEx(hook, code, message, data);
    uint kind = message.ToUInt32();
    if (kind == 0x0202 && suppressRelease) { suppressRelease = false; return new IntPtr(1); }
    try {
      if (!HostAlive()) { gesture = 0; return CallNextHookEx(hook, code, message, data); }
      if (gesture != 0 && kind == 0x0201) { gesture = 0; Console.WriteLine("CANCEL"); }
      if (gesture != 0) {
        if (kind == 0x0200 || kind == 0x0202) {
          MouseInfo current = (MouseInfo)Marshal.PtrToStructure(data, typeof(MouseInfo));
          long now = DateTime.UtcNow.Ticks;
          if (kind == 0x0202) {
            gesture = 0;
            Console.WriteLine("END " + current.point.x + " " + current.point.y);
          } else if (now - lastPointAt >= 160000) {
            lastPointAt = now;
            Console.WriteLine("POINT " + current.point.x + " " + current.point.y);
          }
          return ConsumeGestureMessage(kind) ? new IntPtr(1) : CallNextHookEx(hook, code, message, data);
        }
        return CallNextHookEx(hook, code, message, data);
      }
      if (kind != 0x0201) return CallNextHookEx(hook, code, message, data);
      MouseInfo mouse = (MouseInfo)Marshal.PtrToStructure(data, typeof(MouseInfo));
      IntPtr browser = BrowserUnderHost(WindowFromPoint(mouse.point));
      if (browser == IntPtr.Zero) return CallNextHookEx(hook, code, message, data);
      int packed = unchecked((int)((uint)(ushort)mouse.point.x | ((uint)(ushort)mouse.point.y << 16)));
      UIntPtr hit;
      int action = OuterEdge(mouse.point);
      if (action == 0 && SendMessageTimeoutW(browser, 0x0084, UIntPtr.Zero, new IntPtr(packed), 0x0003, 15, out hit) != IntPtr.Zero) {
        int nativeHit = (int)hit.ToUInt64();
        if (nativeHit == 8) { Console.WriteLine("MINPRESS " + browser.ToInt64()); return CallNextHookEx(hook, code, message, data); }
        if (nativeHit == 2 || (nativeHit >= 10 && nativeHit <= 17)) action = nativeHit;
      }
      if (action != 0) {
        // A maximized host has no independently movable/resizable browser frame.
        if (IsZoomed(host)) { suppressRelease = true; return new IntPtr(1); }
        gesture = action; origin = mouse.point; lastPointAt = 0;
        Console.WriteLine("BEGIN " + browser.ToInt64() + " " + action + " " + origin.x + " " + origin.y);
        return new IntPtr(1);
      }
      // Preserve the OS timestamp even when hook delivery is delayed.
      long at = PointerTime((DateTime.UtcNow.Ticks - 621355968000000000L) / 10000L,
                            unchecked((uint)Environment.TickCount), mouse.time);
      Console.WriteLine("FOCUS " + browser.ToInt64() + " " + mouse.point.x + " " + mouse.point.y + " " + at);
    } catch { gesture = 0; /* Fail open if the native host operation fails. */ }
    return CallNextHookEx(hook, code, message, data);
  }
  public static void Run(int pid, long hwnd) {
    if (ConsumeGestureMessage(0x0200) || !ConsumeGestureMessage(0x0201) || !ConsumeGestureMessage(0x0202)) throw new InvalidOperationException("Invalid mouse routing policy");
    host = new IntPtr(hwnd); owner = (uint)pid;
    // Low-level hooks run for every mouse/key event system-wide. Under heavy CPU load from many browsers a
    // normal-priority hook thread can be scheduled late and the cursor stutters everywhere. The helper does
    // almost no work per event, so let it run ahead of the browsers.
    try { System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.AboveNormal; } catch { }
    try { System.Threading.Thread.CurrentThread.Priority = System.Threading.ThreadPriority.Highest; } catch { }
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { SetProcessDPIAware(); }
    if (!HostAlive()) throw new InvalidOperationException("Host window unavailable");
    hook = SetWindowsHookExW(14, callback, GetModuleHandleW(null), 0);
    if (hook == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    UIntPtr timer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 500, IntPtr.Zero);
    if (timer == UIntPtr.Zero) { UnhookWindowsHookEx(hook); throw new InvalidOperationException("Guard timer failed"); }
    // Foreground events close the polling gap on Alt+Tab. The timer also
    // reconciles the observer if Windows did not deliver an event.
    IntPtr foregroundEvents = SetWinEventHook(3, 3, IntPtr.Zero, foregroundProc, 0, 0, 0);
    try {
      guardThread = GetCurrentThreadId();
      UpdateShortcutHook();
      Console.WriteLine("READY");
      Message msg;
      while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0) {
        if (msg.message == 0x0113) { if (!HostAlive()) break;
          UpdateShortcutHook(); ScheduleInputProbe(); }
        else if (msg.message == ChordMessage) {
          IntPtr focus; IntPtr browser = EditorWindow(out focus);
          if (browser != IntPtr.Zero && unchecked((ulong)browser.ToInt64()) == msg.wparam.ToUInt64() && (focus == msg.lparam || msg.lparam == browser))
            Console.WriteLine("INPUTCHORD " + browser.ToInt64() + " " + focus.ToInt64());
        }
        else { TranslateMessage(ref msg); DispatchMessageW(ref msg); }
      }
    } finally { KillTimer(IntPtr.Zero, timer); if (foregroundEvents != IntPtr.Zero) UnhookWinEvent(foregroundEvents); if (keyHook != IntPtr.Zero) UnhookWindowsHookEx(keyHook); UnhookWindowsHookEx(hook); GC.KeepAlive(keyProc); GC.KeepAlive(callback); }
  }
}
'@
if ($SelfTest) {
  if ([CommanderCaptionGuard]::PointerTime(100000, 12, [uint32]::MaxValue) -ne 99987) { throw 'tick wrap failed' }
  if ([CommanderCaptionGuard]::PointerTime(100000, 350, 100) -ne 99750) { throw 'delayed click failed' }
  if ([CommanderCaptionGuard]::ConsumeGestureMessage(512)) { throw 'mouse routing failed' }
  Write-Output 'PASS native input helper compiled and checked'
  return
}
[CommanderCaptionGuard]::Run($OwnerPid, $HostWindow)
} catch { Write-Output ('ERROR ' + $_.Exception.Message.Replace([Environment]::NewLine, ' ')); exit 1 }
