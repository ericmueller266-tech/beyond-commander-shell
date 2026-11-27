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
    public static void Embed(IntPtr hwnd, IntPtr host) {
        int original = GetStyle(hwnd, -16);
        // Match win32.embed: a former top-level popup must become a child before SetParent.
        int style = (original & ~unchecked((int)0x80C40000)) | 0x40000000;
        SetStyle(hwnd, -16, style);
        SetParent(hwnd, host);
        int error = Marshal.GetLastWin32Error();
        if (GetParent(hwnd) != host || (GetStyle(hwnd, -16) & 0x40000000) == 0)
            throw new InvalidOperationException("SetParent failed, Win32 error " + error);
        SetParent(hwnd, IntPtr.Zero);
        SetStyle(hwnd, -16, original);
    }
    [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SetParent(IntPtr hwnd, IntPtr parent);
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
$child = $null
try {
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
    [WindowProbe]::Embed($window, $form.Handle)
} finally {
    if ($child -and !$child.HasExited) { $child.Kill($true); $child.WaitForExit() }
    $form.Dispose()
    [void][WindowProbe]::SetThreadDpiAwarenessContext($previousDpi)
}
