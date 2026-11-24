param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CommanderSetupWindow {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr FindWindow(string cls, string caption);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
}
'@
$session = (Get-Process -Id $PID).SessionId
$targets = @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Executable)) -ErrorAction SilentlyContinue |
    Where-Object { $_.SessionId -eq $session -and $_.Path -eq $Executable })
if (!$targets.Count) { exit 0 }
$deadline = [DateTime]::UtcNow.AddSeconds(65)
$requested = @{}
do {
    foreach ($caption in @('Beyond 出海指挥舱','激活 · 出海指挥舱')) {
        $window = [CommanderSetupWindow]::FindWindow($null, $caption)
        if ($window -eq [IntPtr]::Zero) { continue }
        [uint32]$owner = 0
        [void][CommanderSetupWindow]::GetWindowThreadProcessId($window, [ref]$owner)
        $target = $targets | Where-Object { $_.Id -eq $owner -and !$_.HasExited }
        if (!$target -or $requested[$target.Id]) { continue }
        # Existing releases handle ENDSESSION_CLOSEAPP through their workspace shutdown path.
        if ($caption -eq 'Beyond 出海指挥舱') {
            $sent = [CommanderSetupWindow]::PostMessage($window,0x16,[IntPtr]1,[IntPtr]1)
        } else { $sent = [CommanderSetupWindow]::PostMessage($window,0x10,[IntPtr]::Zero,[IntPtr]::Zero) }
        if ($sent) { $requested[$target.Id] = $true }
    }
    if (!@($targets | Where-Object { !$_.HasExited }).Count) { exit 0 }
    Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $deadline)
exit 1
