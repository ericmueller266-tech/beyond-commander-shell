# Setup's step that takes over running Signal accounts before files are replaced (installer/Update-RunningBridge.ps1),
# run exactly like setup and the uninstaller run it: Windows PowerShell 5.1, -File, its own error file.
#  1. Two accounts running (runtime.json is a JSON array): both are recorded to reopen after setup and both bridges stop.
#     Windows PowerShell 5.1 hands a JSON array over as one object; this stopped setup with
#     "Cannot convert System.Object[] to System.Int64" whenever two or more accounts were running.
#  2. After an uninstall: SignalPanel.ps1 is gone but a bridge still runs from this folder. Setup must still stop it
#     (it used to skip, and replacing bundled\node\node.exe then failed with "DeleteFile failed; code 5").
#  3. Uninstall (-Phase Stop): every node.exe started from this folder stops (runtime record or not), nothing is
#     recorded for a later resume, and node.exe from anywhere else is left alone.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'upgrade-account-identity.ps1')
$script = (Resolve-Path 'installer/Update-RunningBridge.ps1').Path
$ps51 = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$node = (Get-Command node -ErrorAction Stop).Source
# A long path: node's ExecutablePath is reported with long names, so an 8.3 temp path (C:\Users\RUNNER~1) would not match
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$base = Join-Path $tempRoot ('bt-bridge-upgrade-' + [Guid]::NewGuid().ToString('N'))
$dir = Join-Path $base 'Commander\Signal-web'
$local = Join-Path $base 'LocalAppData'
$userProfile = Join-Path $base 'Profile'
$storage = Join-Path $base 'storage'
$settings = Join-Path $local 'SignalWebPanel'
$journal = Join-Path $settings 'commander-upgrade.json'
$server = Join-Path $storage 'signalwebapp-main\src\server.js'
$bundled = Join-Path $dir 'bundled\node\node.exe'
$savedLocal = $env:LOCALAPPDATA; $savedProfile = $env:USERPROFILE
$started = New-Object System.Collections.ArrayList
$script:fails = 0
function Check($ok, $name) { if ($ok) { Write-Host "PASS $name" } else { Write-Host "FAIL $name"; $script:fails++ } }
function Start-Node($exe, $arguments) {
    $p = Start-Process $exe -ArgumentList $arguments -WindowStyle Hidden -PassThru
    [void]$started.Add($p)
    $p
}
function Start-Bridge { Start-Node $bundled ('"' + $server + '"') }
function Row($name, $p) {
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)"
    [pscustomobject]@{ name = $name; signalPid = 0; bridgePid = $p.Id; bridgeStartedUtc = [string]$cim.CreationDate.ToUniversalTime().Ticks }
}
function Save-Runtime($rows) { [IO.File]::WriteAllText((Join-Path $storage 'runtime.json'), (ConvertTo-Json -InputObject @($rows) -Depth 4)) }
function Run-Step($phase) {
    $err = Join-Path $base ('error-' + $phase + '.txt')
    if (Test-Path -LiteralPath $err) { Remove-Item -LiteralPath $err -Force }
    $env:LOCALAPPDATA = $local; $env:USERPROFILE = $userProfile
    try {
        $p = Start-Process $ps51 -ArgumentList ('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '" -Phase ' + $phase + ' -Directory "' + $dir + '" -ErrorFile "' + $err + '"') -WindowStyle Hidden -PassThru
        if (!$p.WaitForExit(90000)) { $p.Kill(); throw "$phase step did not finish" }
    } finally { $env:LOCALAPPDATA = $savedLocal; $env:USERPROFILE = $savedProfile }
    [pscustomobject]@{ Code = $p.ExitCode; Error = $(if (Test-Path -LiteralPath $err) { [IO.File]::ReadAllText($err) } else { '' }) }
}
function Stopped($p) { $p.Refresh(); $p.HasExited -or $p.WaitForExit(3000) }
function Recorded { if (Test-Path -LiteralPath $journal) { @((Get-Content -LiteralPath $journal -Raw -Encoding UTF8 | ConvertFrom-Json).accounts) -join ',' } else { '' } }

try {
    New-Item -ItemType Directory -Force -Path (Split-Path $bundled), (Split-Path $server), $settings, $userProfile | Out-Null
    Copy-Item -LiteralPath $node -Destination $bundled
    [IO.File]::WriteAllText($server, 'setInterval(() => {}, 1000);')
    [IO.File]::WriteAllText((Join-Path $settings 'storage-location.json'), (@{ version = 1; root = $storage } | ConvertTo-Json))

    # 1. Upgrade with two accounts running
    [IO.File]::WriteAllText((Join-Path $dir 'SignalPanel.ps1'), '# installed panel (fixture)')
    $a = Start-Bridge; $b = Start-Bridge
    Start-Sleep -Milliseconds 800
    Save-Runtime @((Row 'Alice' $a), (Row 'Bob' $b))
    $r = Run-Step 'Prepare'
    Check ($r.Code -eq 0) ('two accounts running: setup step succeeds ' + $r.Error)
    Check ((Recorded) -eq 'Alice,Bob') ('two accounts running: both recorded to reopen after setup (' + (Recorded) + ')')
    Check ((Stopped $a) -and (Stopped $b)) 'two accounts running: both Signal web processes stopped'

    # 2. Reinstall after an uninstall left a Signal web process running from this folder
    Remove-Item -LiteralPath $journal -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath (Join-Path $dir 'SignalPanel.ps1') -Force
    $c = Start-Bridge
    Start-Sleep -Milliseconds 800
    Save-Runtime @((Row 'Carol' $c))
    $r = Run-Step 'Prepare'
    Check ($r.Code -eq 0) ('after uninstall: setup step succeeds ' + $r.Error)
    Check (Stopped $c) 'after uninstall: the leftover Signal web process stopped'
    Check ((Recorded) -eq 'Carol') ('after uninstall: the account is recorded to reopen after setup (' + (Recorded) + ')')
    $replaced = $true
    try { [IO.File]::Delete($bundled); Copy-Item -LiteralPath $node -Destination $bundled } catch { $replaced = $false }
    Check $replaced 'after uninstall: bundled node.exe can be replaced'

    # 3. Uninstall: stop everything started from this folder, leave other node.exe alone, record nothing
    Remove-Item -LiteralPath $journal -Force -ErrorAction SilentlyContinue
    $d = Start-Bridge
    $e = Start-Node $bundled '-e "setInterval(() => {}, 1000)"'
    $other = Start-Node $node '-e "setInterval(() => {}, 1000)"'
    Start-Sleep -Milliseconds 800
    Save-Runtime @()
    $r = Run-Step 'Stop'
    Check ($r.Code -eq 0) ('uninstall: stop step succeeds ' + $r.Error)
    Check ((Stopped $d) -and (Stopped $e)) 'uninstall: every node.exe started from this folder stopped'
    $other.Refresh()
    Check (!$other.HasExited) 'uninstall: node.exe from elsewhere left alone'
    Check (!(Test-Path -LiteralPath $journal)) 'uninstall: nothing recorded for a later resume'
} finally {
    foreach ($p in $started) { try { if (!$p.HasExited) { $p.Kill() } } catch {} }
    Start-Sleep -Milliseconds 500
    Remove-Item -LiteralPath $base -Recurse -Force -ErrorAction SilentlyContinue
}
if ($script:fails) { throw "$($script:fails) check(s) failed" }
Write-Host 'PASS Signal web takeover: several accounts, reinstall after uninstall, uninstall'
