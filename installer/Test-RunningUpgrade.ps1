# Runs only on a disposable GitHub Windows runner with no user accounts configured.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable hosted runner required' }
$root = Join-Path $env:RUNNER_TEMP 'Beyond upgrade test'
$dir = Join-Path $root 'Commander'
$bridge = Join-Path $dir 'Signal-web'
$scriptPath = Join-Path $bridge 'SignalPanel.ps1'
$setup = (Resolve-Path 'out/BeyondCommander-Setup.exe').Path
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$base = 'http://127.0.0.1:7790'
$settings = Join-Path $env:LOCALAPPDATA 'SignalWebPanel'
if ((Test-Path $settings) -or (Test-Path $root) -or (Get-NetTCPConnection -LocalPort 7790 -State Listen -ErrorAction SilentlyContinue)) { throw 'Test profile is not empty' }
function Install($name,$closeRunning) {
    Write-Host "Starting install fixture: $name"
    $log = Join-Path $root "$name.log"
    $arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $dir + '" /LOG="' + $log + '"'
    if ($closeRunning) { $arguments += ' /CLOSEAPPLICATIONS' }
    $proc = Start-Process $setup -ArgumentList $arguments -WindowStyle Hidden -PassThru
    if (!$proc.WaitForExit(240000) -or $proc.ExitCode -ne 0) {
        Get-Content $log -Tail 40
        throw "Setup failed during $name"
    }
}
function State { Invoke-RestMethod -Uri "$base/api/state" -TimeoutSec 3 -MaximumRedirection 0 }
try {
    [void][IO.Directory]::CreateDirectory($root)
    Install 'initial' $false
    Write-Host 'Clean install verified; simulating previous-version file lock'
    # Reproduce build-135: a bundled .pak denies delete sharing even without a visible window.
    $pak = Join-Path $dir 'NativeSignal\chrome_100_percent.pak'
    if (Test-Path (Split-Path $pak)) { throw 'Clean install unexpectedly includes native Signal' }
    [void][IO.Directory]::CreateDirectory((Split-Path $pak))
    [IO.File]::WriteAllText($pak,'retired-client-fixture')
    $held = [IO.File]::Open($pak, 'Open', 'Read', 'Read')
    try {
        $blockedLog = Join-Path $root 'blocked-native.log'
        $blocked = Start-Process $setup -ArgumentList ('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $dir + '" /LOG="' + $blockedLog + '"') -PassThru
        if (!$blocked.WaitForExit(120000) -or $blocked.ExitCode -eq 0) { throw 'Setup did not stop before replacing a locked native resource' }
        if (!(Select-String -LiteralPath $blockedLog -SimpleMatch 'Check-NativeSignalUpgrade.ps1 exit status 1' -Quiet)) { throw 'Native lock was not caught during preparation' }
    } finally { $held.Dispose() }
    # The overlay install below must now succeed once the handle is released.
    $storage = Join-Path $root 'storage'
    $data = Join-Path $root 'data'
    foreach ($path in $storage,$data,$settings) { [void][IO.Directory]::CreateDirectory($path) }
    @{version=1;root=$storage;dataRoot=$data} | ConvertTo-Json | Set-Content (Join-Path $settings 'storage-location.json') -Encoding utf8
    $oldCode = [IO.File]::ReadAllText($scriptPath).Replace("panelBuild = 'signal-panel-media18'","panelBuild = 'old-panel-fixture'")
    [IO.File]::WriteAllText($scriptPath,$oldCode,[Text.Encoding]::UTF8)
    Write-Host 'Starting old account panel fixture'
    $old = Start-Process $powershell -ArgumentList ('-NoProfile -STA -ExecutionPolicy Bypass -File "'+$scriptPath+'" -SkipAutoStart') -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $root 'old-panel.stderr') -RedirectStandardOutput (Join-Path $root 'old-panel.stdout')
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    do {
        try { $before = State } catch { $before = $null }
        if ($before -or $old.HasExited) { break }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($before.panelBuild -ne 'old-panel-fixture' -or !$before.bridgeReady -or $before.bridgeError) {
        Get-Content (Join-Path $root 'old-panel.stderr') -Tail 12
        throw "Fixture did not start (exit $($old.ExitCode)): $($before.bridgeError)"
    }
    $work = Join-Path $storage 'signalwebapp-main'
    [IO.File]::WriteAllText((Join-Path $work '.bridge-stamp'),'previous-bundle')
    [IO.File]::WriteAllText((Join-Path $work '.tldr-settings.json'),'{"overlayTest":true}')
    $shell = Start-Process (Join-Path $dir '出海指挥舱.exe') -WorkingDirectory $dir -WindowStyle Normal -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    do {
        $lock = $null
        $running = [Threading.Mutex]::TryOpenExisting('Local\BeyondCommanderShell',[ref]$lock)
        if ($lock) { $lock.Dispose() }
        if ($shell.HasExited -or $running) { break }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($shell.HasExited -or !$running) { throw "Live commander did not acquire its instance lock (exit $($shell.ExitCode))." }
    Install 'overlay' $true
    if (Test-Path (Split-Path $pak)) { throw 'Upgrade left retired native client files' }
    $after = State
    if (!$old.HasExited -or !$shell.HasExited -or $after.panelBuild -ne 'signal-panel-media18' -or $after.bridgeVersion -ne '2.5.5-beyond-media.43' -or $after.bridgeError) { throw 'Previous process or version survived the upgrade' }
    if ($after.panelFileHash -ne (Get-FileHash $scriptPath).Hash -or [IO.File]::ReadAllText((Join-Path $work '.bridge-stamp')).Trim() -ne (Get-FileHash (Join-Path $bridge 'signalwebapp-main.zip')).Hash) { throw 'Running session does not match installed files' }
    if (!(Get-Content (Join-Path $work '.tldr-settings.json') -Raw | ConvertFrom-Json).overlayTest) { throw 'Account settings were lost' }
    if (Test-Path (Join-Path $settings 'commander-upgrade.json')) { throw 'Upgrade is still pending' }
    'PASS running commander exited and running panel was replaced, with matching bundle and preserved settings'

    # Uninstall while the Signal panel and a process started from the bundled node.exe are running: the uninstaller
    # stops both first, so their files are removed and a reinstall does not stop at "DeleteFile failed; code 5".
    $bundledNode = Join-Path $bridge 'bundled\node\node.exe'
    $stray = Start-Process $bundledNode -ArgumentList '-e "setInterval(() => {}, 1000)"' -WindowStyle Hidden -PassThru
    $uninstaller = Join-Path $dir 'uninstall\unins000.exe'
    if (!(Test-Path $uninstaller)) { throw 'Uninstaller not found' }
    Start-Process $uninstaller -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' | Out-Null
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    while ((Test-Path $uninstaller) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 500 }
    if (Test-Path $uninstaller) { throw 'Uninstall did not finish' }
    $stray.Refresh()
    if (!$stray.HasExited) { throw 'A process started from the bundled node.exe survived the uninstall' }
    if (Test-Path $bundledNode) { throw 'The uninstall left bundled node.exe behind' }
    $panelUp = $true
    try { $null = State } catch { $panelUp = $false }
    if ($panelUp) { throw 'The Signal panel survived the uninstall' }
    Install 'reinstall' $false
    if (!(Test-Path $bundledNode)) { throw 'Reinstall did not restore bundled node.exe' }
    'PASS uninstall stopped the Signal panel and Signal web first, and a reinstall went through'
} finally {
    if ($shell) { Write-Host "Commander fixture: pid $($shell.Id), exited $($shell.HasExited)" }
    if ($storage -and (Test-Path (Join-Path $storage 'panel.log'))) { Get-Content (Join-Path $storage 'panel.log') -Tail 10 }
    try {
        $token = [IO.File]::ReadAllText((Join-Path $settings 'panel-token')).Trim()
        Invoke-RestMethod -Uri "$base/api/exit" -Method Post -Headers @{Origin=$base;'X-Signal-Panel'='1';Authorization="Bearer $token"} -TimeoutSec 5 | Out-Null
    } catch {}
}

