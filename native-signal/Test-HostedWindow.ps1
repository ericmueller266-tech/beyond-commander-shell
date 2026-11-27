param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WindowProbe {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr SetParent(IntPtr hwnd, IntPtr parent);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
}
'@
$account = [guid]::NewGuid().ToString('N')
$marker = Join-Path $env:APPDATA "BeyondCommanderNative/accounts/account-$account/commander-window.txt"
$start = [Diagnostics.ProcessStartInfo]::new((Resolve-Path $Executable).Path)
$start.UseShellExecute = $false
$start.Environment['BEYOND_SIGNAL_ACCOUNT'] = $account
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
    [void][WindowProbe]::SetParent($window, $form.Handle)
    if ([WindowProbe]::GetParent($window) -ne $form.Handle) { throw 'Could not embed packaged Signal window' }
    [void][WindowProbe]::SetParent($window, [IntPtr]::Zero)
} finally {
    if ($child -and !$child.HasExited) { $child.Kill($true); $child.WaitForExit() }
    $form.Dispose()
}
