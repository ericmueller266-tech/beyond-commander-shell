param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WindowProbe {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetStyle(IntPtr hwnd, int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongW", SetLastError=true)] public static extern int SetStyle(IntPtr hwnd, int index, int style);
    [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW", SetLastError=true)] public static extern IntPtr SetOwner(IntPtr hwnd, int index, IntPtr owner);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    public static void Dock(IntPtr hwnd, IntPtr host, int x, int y, int width, int height) {
        int original = GetStyle(hwnd, -16);
        SetStyle(hwnd, -16, (original & ~0x40C40000) | unchecked((int)0x80000000));
        SetOwner(hwnd, -8, host);
        int error = Marshal.GetLastWin32Error();
        if (GetWindow(hwnd, 4) != host) throw new InvalidOperationException("SetOwner failed: " + error);
        if (!SetWindowPos(hwnd, IntPtr.Zero, x, y, width, height, 0x34))
            throw new InvalidOperationException("SetWindowPos failed: " + Marshal.GetLastWin32Error());
        if (!GetWindowRect(hwnd, out var rect) || rect.left != x || rect.top != y ||
            rect.right - x != width || rect.bottom - y != height)
            throw new InvalidOperationException("Signal bounds differ from the host viewport");
    }
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
}
'@
$account = [guid]::NewGuid().ToString('N')
$marker = Join-Path $env:APPDATA "BeyondCommanderNative/accounts/account-$account/commander-window.txt"
$start = [Diagnostics.ProcessStartInfo]::new((Resolve-Path $Executable).Path)
$start.UseShellExecute = $false
$start.Environment['BEYOND_SIGNAL_ACCOUNT'] = $account
$previousDpi = [WindowProbe]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
$form = [Windows.Forms.Form]::new()
$officialKeys = @('HKCU:\Software\Classes\sgnl\shell\open\command', 'HKCU:\Software\Classes\signalcaptcha\shell\open\command')
function Read-OfficialHandlers {
    foreach ($key in $officialKeys) { if (Test-Path $key) { [string](Get-Item $key).GetValue('') } else { '<unregistered>' } }
}
$beforeHandlers = @(Read-OfficialHandlers)
$child = $null
try {
    $form.ClientSize = [Drawing.Size]::new(1200, 820)
    $form.Show()
    $child = [Diagnostics.Process]::Start($start)
    $deadline = [datetime]::UtcNow.AddSeconds(100)
    $window = [IntPtr]::Zero
    while ([datetime]::UtcNow -lt $deadline) {
        [Windows.Forms.Application]::DoEvents()
        if (Test-Path $marker) {
            $parts = ([IO.File]::ReadAllText($marker)).Split(' ')
            $candidate = [IntPtr]::new([long]$parts[1])
            [uint32]$owner = 0
            [void][WindowProbe]::GetWindowThreadProcessId($candidate, [ref]$owner)
            if ($owner -eq $child.Id -and [WindowProbe]::IsWindowVisible($candidate)) {
                $window = $candidate
                break
            }
        }
        Start-Sleep -Milliseconds 200
    }
    if ($window -eq [IntPtr]::Zero) { throw 'Packaged Signal did not publish a visible main window' }
    if ((Read-OfficialHandlers) -join '|' -ne ($beforeHandlers -join '|')) { throw 'Fork changed official Signal protocol handlers' }
    $viewport = $form.RectangleToScreen($form.ClientRectangle)
    [WindowProbe]::Dock($window, $form.Handle, $viewport.X, $viewport.Y, $viewport.Width, $viewport.Height)
    $form.Left += 16
    $form.Width += 32
    $viewport = $form.RectangleToScreen($form.ClientRectangle)
    [WindowProbe]::Dock($window, $form.Handle, $viewport.X, $viewport.Y, $viewport.Width, $viewport.Height)
} finally {
    if ($child -and !$child.HasExited) { $child.Kill($true); $child.WaitForExit() }
    $form.Dispose()
    [void][WindowProbe]::SetThreadDpiAwarenessContext($previousDpi)
}

