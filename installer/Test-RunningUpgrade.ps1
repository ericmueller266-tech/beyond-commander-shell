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
    # A host without the optional bridge still needs the independent file snapshot.
    $partial = Join-Path $root 'Host only'
    [void][IO.Directory]::CreateDirectory((Join-Path $partial 'uninstall'))
    $oldHost = Join-Path $partial '出海指挥舱.exe'
    $oldRestore = Join-Path $partial 'uninstall\Restore-Previous.ps1'
    $busy = Join-Path $partial 'uninstall\Update-RunningBridge.ps1'
    foreach ($name in $oldHost, $oldRestore, $busy) { [IO.File]::WriteAllText($name,'old-host') }
    $held = [IO.File]::Open($busy,'Open','Read','Read')
    try {
        $abortLog = Join-Path $root 'host-only.log'
        $abort = Start-Process $setup -WindowStyle Hidden -ArgumentList ('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $partial + '" /LOG="' + $abortLog + '"') -PassThru
        if (!$abort.WaitForExit(180000) -or $abort.ExitCode -ne 5 -or
            @(Select-String -LiteralPath $abortLog -SimpleMatch 'Save-UpgradeFiles.ps1 exit status 0').Count -ne 2 -or
            [IO.File]::ReadAllText($oldHost) -ne 'old-host' -or [IO.File]::ReadAllText($oldRestore) -ne 'old-host') {
            Get-Content -LiteralPath $abortLog -Tail 50
            throw 'Host-only installation must save and restore on interrupted replacement'
        }
    } finally { $held.Dispose() }
    Write-Host 'PASS interrupted upgrade restored program without Signal-web'
    Install 'initial' $false
    # Renamed main shortcut (what ShortcutAppearance.ps1 -RenameOnly does after the customer renames the commander):
    # an overlay install must not add a second default-named one, and uninstall must not leave the renamed one behind.
    $desktopDir = [Environment]::GetFolderPath('DesktopDirectory')
    $defaultLink = Join-Path $desktopDir '出海指挥舱.lnk'
    $renamedLink = Join-Path $desktopDir '我的指挥舱 测试.lnk'
    if (!(Test-Path -LiteralPath $defaultLink)) { throw 'Initial install did not create the desktop shortcut' }
    # Shell.Application reads the target as Unicode (WScript.Shell returns '' for 出海指挥舱.exe on an English-locale runner)
    function LinkTarget($path) { (New-Object -ComObject Shell.Application).NameSpace((Split-Path $path)).ParseName((Split-Path $path -Leaf)).GetLink.Path }
    $linkTarget = LinkTarget $defaultLink
    $expectedTarget = Join-Path $dir '出海指挥舱.exe'
    if ($linkTarget -ine $expectedTarget) {
        Get-ChildItem -LiteralPath $desktopDir -Filter *.lnk | ForEach-Object { Write-Host ("desktop link: {0} -> {1}" -f $_.Name, (LinkTarget $_.FullName)) }
        throw "Desktop shortcut points somewhere else: '$linkTarget' (expected '$expectedTarget')"
    }
    Move-Item -LiteralPath $defaultLink -Destination $renamedLink
    $appearance = Join-Path $env:LOCALAPPDATA 'BeyondCommander\Appearance'
    [void][IO.Directory]::CreateDirectory($appearance)
    # Marker = the name the commander itself shows (default here), so the fixture commander started below leaves the link alone
    [IO.File]::WriteAllText((Join-Path $appearance 'shortcut-name.txt'),'出海指挥舱')
    $keepFixture = Join-Path $env:LOCALAPPDATA 'BeyondCommander\keep-on-uninstall-fixture.txt'
    [IO.File]::WriteAllText($keepFixture,'customer settings live next to this file')
    foreach ($retired in '更新并检查.bat','update-and-check.ps1') {
        if (Test-Path (Join-Path $bridge $retired)) { throw "Retired Node updater installed: $retired" }
    }
    # Exercise a real mid-copy abort. Keep the original runtime until commit.
    $zip = Join-Path $bridge 'signalwebapp-main.zip'
    $legacyFiles = @($scriptPath, (Join-Path $bridge 'bundled\node\node.exe'), (Join-Path $bridge 'bundled\repair\node.bin'))
    $oldUi = foreach ($asset in 'pet-bunny.webp','pet-cat.webp','pet-dog.webp','pet-library.js','pet-editor.js','fflate.js','fflate.js.LICENSE') {
        $path = Join-Path $dir "resources\app\ui\$asset"
        if (Test-Path -LiteralPath $path) { throw "Retired UI asset in clean install: $asset" }
        $path
    }
    $legacyFiles += $oldUi
    $oldProfile = Join-Path $env:LOCALAPPDATA 'BeyondCommander\pet-state.json'
    if (Test-Path -LiteralPath $oldProfile) { throw 'Unexpected companion profile on clean runner' }
    [IO.File]::WriteAllText($oldProfile,'{"fixture":true}')
    $originalPanel = [IO.File]::ReadAllBytes($scriptPath)
    foreach ($path in $legacyFiles) {
        [void][IO.Directory]::CreateDirectory((Split-Path $path))
        [IO.File]::WriteAllText($path,'rollback-marker')
    }
    # Use a distinct previous archive even when the runner installs the same build twice.
    [IO.File]::WriteAllText($zip,'previous-archive-marker')
    $held = [IO.File]::Open($zip,'Open','Read','Read')
    try {
        $rollbackLog = Join-Path $root 'rollback.log'
        $abort = Start-Process $setup -ArgumentList ('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="' + $dir + '" /LOG="' + $rollbackLog + '"') -PassThru
        if (!$abort.WaitForExit(180000)) { throw 'Locked archive setup timed out' }
        if ($abort.ExitCode -ne 5) {
            Get-Content -LiteralPath $rollbackLog -Tail 45
            throw "Locked bridge archive expected rollback exit 5, got $($abort.ExitCode)"
        }
        if ([IO.File]::ReadAllText($zip) -ne 'previous-archive-marker') { throw 'Locked previous archive changed' }
        if (@(Select-String -LiteralPath $rollbackLog -SimpleMatch 'Save-UpgradeFiles.ps1 exit status 0').Count -lt 2) { throw 'Missing backup or rollback' }
        foreach ($path in $legacyFiles) {
            if ([IO.File]::ReadAllText($path) -ne 'rollback-marker') { throw "Lost previous file during rollback: $path" }
        }
    } finally { $held.Dispose() }
    Copy-Item -LiteralPath 'stage/Signal-web/signalwebapp-main.zip' -Destination $zip -Force
    [IO.File]::WriteAllBytes($scriptPath,$originalPanel)
    foreach ($path in $legacyFiles[1..2]) { [IO.File]::Delete($path) }
    Write-Host 'PASS mid-copy rollback preserved panel and old runtime'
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
    $data = Join-Path $root '账号 data'
    foreach ($path in $storage,$data,$settings) { [void][IO.Directory]::CreateDirectory($path) }
    @{version=1;root=$storage;dataRoot=$data} | ConvertTo-Json | Set-Content (Join-Path $settings 'storage-location.json') -Encoding utf8
    # Stand-in desktop executable records exactly which profile Explorer opens after uninstall.
    $probeDir = Join-Path $env:LOCALAPPDATA 'Programs\signal-desktop'
    $probe = Join-Path $probeDir 'Signal.exe'
    if (Test-Path -LiteralPath $probe) { throw 'Desktop executable fixture already exists' }
    [void][IO.Directory]::CreateDirectory($probeDir)
    $source = Join-Path $root 'probe.cs'
    [IO.File]::WriteAllText($source,'using System; using System.IO; class Probe { static void Main(string[] args) { File.WriteAllLines(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"profile-args.txt"),args); } }')
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/out:$probe" $source
    if ($LASTEXITCODE -ne 0) { throw 'Cannot compile desktop shortcut fixture' }
    $oldCode = [IO.File]::ReadAllText($scriptPath).Replace("panelBuild = 'signal-panel-media19'","panelBuild = 'old-panel-fixture'")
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
    # Only synthetic sentinels inside this disposable installation.
    $activationFiles = foreach ($name in 'license.key','license.key.bak') {
        $path = Join-Path $dir $name
        [IO.File]::WriteAllText($path,"unused fixture $name")
        $path
    }
    $shell = Start-Process (Join-Path $dir '出海指挥舱.exe') -WorkingDirectory $dir -WindowStyle Normal -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    do {
        $lock = $null
        $running = [Threading.Mutex]::TryOpenExisting('Local\BeyondCommanderShell',[ref]$lock)
        if ($lock) { $lock.Dispose() }
        $shell.Refresh()
        if ($shell.MainWindowTitle -match '激活|授权') { throw 'Obsolete file triggered activation' }
        $ready = $running -and $shell.MainWindowTitle -match '^(\(\d+\) )?出海指挥舱$' -and $shell.Responding
        if ($shell.HasExited -or $ready) { break }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($shell.HasExited -or !$ready) { throw "Live commander did not reach its main window with the instance lock (exit $($shell.ExitCode))." }
    # An unregistered C# bridge worker process for this install directory.
    $prevPort = $env:PORT; $prevCdp = $env:SIGNAL_CDP_PORT
    $env:PORT = '17942'; $env:SIGNAL_CDP_PORT = '19242'
    $orphanArgs = '--signal-bridge --work "' + $work + '" --signal-panel-account=Account42'
    $orphan = Start-Process (Join-Path $dir '出海指挥舱.exe') -ArgumentList $orphanArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root 'orphan.stdout') -RedirectStandardError (Join-Path $root 'orphan.stderr')
    $env:PORT = $prevPort; $env:SIGNAL_CDP_PORT = $prevCdp
    if (!(Test-Path (Join-Path $storage 'runtime.json'))) { [IO.File]::WriteAllText((Join-Path $storage 'runtime.json'),'[]') }
    if ($orphan.WaitForExit(600)) { throw "Unregistered C# bridge worker fixture exited early (exit $($orphan.ExitCode))" }
    Install 'overlay' $true
    foreach ($path in $oldUi) {
        if (Test-Path -LiteralPath $path) { throw "Upgrade left retired asset: $path" }
    }
    if ([IO.File]::ReadAllText($oldProfile) -ne '{"fixture":true}') { throw 'Legacy user state lost' }
    foreach ($path in $activationFiles) {
        if ([IO.File]::ReadAllText($path) -cne "unused fixture $([IO.Path]::GetFileName($path))") { throw 'Legacy data changed' }
    }
    Write-Host 'PASS legacy activation files ignored at launch and preserved during upgrade'
    Write-Host 'PASS retired program assets restored on rollback, removed on upgrade with user state intact'
    if (!$orphan.WaitForExit(3000)) { throw 'Overlay left an unregistered C# bridge worker running' }
    if (Test-Path (Split-Path $pak)) { throw 'Upgrade left retired native client files' }
    $after = State
    if (!$old.HasExited -or !$shell.HasExited -or $after.panelBuild -ne 'signal-panel-cs1' -or !$after.bridgeReady -or $after.bridgeVersion -ne '2.5.5-beyond-media.45' -or $after.bridgeError) { throw 'Previous process or version survived the upgrade' }
    if ((Get-FileHash (Join-Path $dir 'BeyondGuard.dll')).Hash -ne (Get-FileHash 'stage/BeyondGuard.dll').Hash) { throw 'Upgraded guard differs from staged guard' }
    if ($after.panelFileHash -ne (Get-FileHash (Join-Path $dir '出海指挥舱.exe')).Hash -or [IO.File]::ReadAllText((Join-Path $work '.bridge-stamp')).Trim() -ne (Get-FileHash (Join-Path $bridge 'signalwebapp-main.zip')).Hash) { throw 'Running session does not match installed files' }
    if (!(Get-Content (Join-Path $work '.tldr-settings.json') -Raw | ConvertFrom-Json).overlayTest) { throw 'Account settings were lost' }
    if (Test-Path (Join-Path $settings 'commander-upgrade.json')) { throw 'Upgrade is still pending' }
    'PASS running commander exited and running panel was replaced, with matching bundle and preserved settings'
    if (!(Test-Path -LiteralPath $renamedLink)) { throw 'Overlay install removed the renamed desktop shortcut' }
    if (Test-Path -LiteralPath $defaultLink) { throw 'Overlay install added a second, default-named desktop shortcut' }
    if (Test-Path -LiteralPath (Join-Path $bridge 'signalwebapp-main.7z')) { throw 'Unused Signal web .7z archive is still installed' }
    'PASS overlay install kept the renamed desktop shortcut without adding a duplicate'

    $profileDir = Join-Path $data 'Account42'
    [void][IO.Directory]::CreateDirectory($profileDir)
    $fixtureAccount = @{name='Account42';dataDir=$profileDir;cdpPort=19242;webPort=17742;autoStart=$false}
    ConvertTo-Json -InputObject @($fixtureAccount) | Set-Content (Join-Path $storage 'accounts.json') -Encoding utf8
    $headers = @{Origin=$base;'X-Signal-Panel'='1';Authorization='Bearer '+[IO.File]::ReadAllText((Join-Path $settings 'panel-token')).Trim()}
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    $deskView = Invoke-RestMethod "$base/api/desktop-state" -Headers $headers
    if (@($deskView.accounts | Where-Object { $_.name -eq 'Account42' -and $_.dataDir -eq $profileDir }).Count -ne 1) { throw 'Desktop inventory lost the original account' }
    $invalid = Invoke-RestMethod "$base/api/desktop-start" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"name":"Account42","dataDir":"invalid","cdpPort":19242}'
    if (!$invalid.error) { throw 'Desktop accepted mismatched profile' }
    $newDesk = Invoke-RestMethod "$base/api/desktop-account" -Method Post -Headers $headers -ContentType 'application/json' -Body '{}'
    $created = @($newDesk.accounts | Where-Object { $_.name -eq $newDesk.addedAccountName })
    if ($created.Count -ne 1 -or $created[0].running -or $created[0].name -eq 'Account42') { throw 'Desktop-only account creation failed' }
    $webView = State
    $peer = @($webView.accounts | Where-Object { $_.name -eq $newDesk.addedAccountName })
    if ($peer.Count -ne 1 -or $peer[0].running -or $peer[0].starting -or $peer[0].autoStart) { throw 'Desktop-only account started the web bridge' }
    'PASS installed desktop-only account inventory, creation, profile verification and no web worker'
    $lnk = Join-Path $desktop 'Signal - Account42.lnk'
    if (Test-Path -LiteralPath $lnk) { throw 'Shortcut fixture already exists' }
    foreach ($attempt in 1..2) {
        $reply = Invoke-RestMethod "$base/api/desktop-shortcut" -Method Post -Headers $headers -ContentType 'application/json' -Body '{"name":"Account42"}'
        if ($reply.fileName -ne 'Signal - Account42.lnk' -or !(Test-Path -LiteralPath $lnk)) { throw 'Missing account shortcut' }
    }
    # Uninstall while the Signal panel and a C# --signal-bridge worker are running: the uninstaller
    # stops both first, so their files are removed and a reinstall does not stop at "DeleteFile failed; code 5".
    $bundledNode = Join-Path $bridge 'bundled\node\node.exe'
    $bundledRepair = Join-Path $bridge 'bundled\repair\node.bin'
    if (Test-Path $bundledNode) { throw 'Bundled node.exe should no longer be installed' }
    if (Test-Path $bundledRepair) { throw 'Bundled repair/node.bin should no longer be installed' }
    $prevPort = $env:PORT; $prevCdp = $env:SIGNAL_CDP_PORT
    $env:PORT = '17943'; $env:SIGNAL_CDP_PORT = '19243'
    $stray = Start-Process (Join-Path $dir '出海指挥舱.exe') -ArgumentList ('--signal-bridge --work "' + $work + '" --signal-panel-account=Account42') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root 'stray.stdout') -RedirectStandardError (Join-Path $root 'stray.stderr')
    $env:PORT = $prevPort; $env:SIGNAL_CDP_PORT = $prevCdp
    $uninstaller = Join-Path $dir 'uninstall\unins000.exe'
    if (!(Test-Path $uninstaller)) { throw 'Uninstaller not found' }
    Start-Process $uninstaller -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' | Out-Null
    $deadline = [DateTime]::UtcNow.AddMinutes(3)
    while ((Test-Path $uninstaller) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 500 }
    if (Test-Path $uninstaller) { throw 'Uninstall did not finish' }
    $stray.Refresh()
    if (!$stray.HasExited) { throw 'A C# --signal-bridge worker survived the uninstall' }
    if (Test-Path (Join-Path $dir '出海指挥舱.exe')) { throw 'The uninstall left 出海指挥舱.exe behind' }
    $panelUp = $true
    try { $null = State } catch { $panelUp = $false }
    if ($panelUp) { throw 'The Signal panel survived the uninstall' }
    $saved = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
    if ($saved.TargetPath -ine $probe -or $saved.WorkingDirectory -ine $probeDir -or !(Test-Path -LiteralPath $profileDir)) { throw 'Uninstall broke standalone Signal target or profile' }
    Start-Process -FilePath $lnk
    $record = Join-Path $probeDir 'profile-args.txt'
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do { Start-Sleep -Milliseconds 150 } until ([IO.File]::Exists($record) -or [DateTime]::UtcNow -gt $deadline)
    $received = [IO.File]::ReadAllLines($record)
    # 快捷方式直接打开官方 Signal 的这个账号，带只听本机的调试端口（Signal 自己挑），之后指挥舱 / 网页端能直接接上（BT_SHORTCUT_DEBUG_PORT_V1）
    if (($received -join '|') -cne "--remote-debugging-address=127.0.0.1|--user-data-dir=$profileDir|--remote-debugging-port=0") { throw ('Shortcut launched with unexpected account or extra arguments: ' + ($received -join ' ')) }
    'PASS desktop shortcut launches its original profile after Commander uninstall'
    if (Test-Path -LiteralPath $renamedLink) { throw 'Uninstall left the renamed commander shortcut on the desktop' }
    if (!(Test-Path -LiteralPath $keepFixture)) { throw 'Uninstall without deleting data removed the commander settings folder' }
    if (Test-Path -LiteralPath (Join-Path $appearance 'shortcut-name.txt')) { throw 'Uninstall kept the shortcut-renamed marker, so a reinstall would not rename again' }
    'PASS uninstall removed the renamed shortcut and kept the customer settings folder'
    Install 'reinstall' $false
    if (Test-Path $bundledNode) { throw 'Reinstall unexpectedly installed bundled node.exe' }
    if (Test-Path $bundledRepair) { throw 'Reinstall unexpectedly installed bundled repair/node.bin' }
    'PASS uninstall stopped the Signal panel and C# Signal bridge first, and a no-Node reinstall went through'
    $exe = Join-Path $dir '出海指挥舱.exe'
    $native = Start-Process $exe -ArgumentList '--signal-panel --skip-auto-start' -WorkingDirectory $bridge -PassThru -WindowStyle Hidden
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    $state = $null
    do {
        if ($native.HasExited) { throw 'Native panel exited before readiness' }
        try { $state = State } catch { Start-Sleep -Milliseconds 400 }
    } while (!$state -and [DateTime]::UtcNow -lt $deadline)
    if ($state.panelBuild -ne 'signal-panel-cs1' -or $state.panelFileHash -ne (Get-FileHash $exe).Hash -or !$state.bridgeReady) { throw 'Native panel did not start from the installed executable' }
    Install 'native-overlay' $true
    $resumed = State
    if (!$native.HasExited -or $resumed.panelBuild -ne 'signal-panel-cs1' -or $resumed.panelFileHash -ne (Get-FileHash $exe).Hash -or !$resumed.bridgeReady) { throw 'Native panel not restored after overlay' }
    if (@($resumed.accounts | Where-Object { $_.name -eq 'Account42' -and $_.dataDir -eq $profileDir }).Count -ne 1) { throw 'Native panel lost profile after upgrade' }
    'PASS native panel upgrade preserved account path and validated running executable'
} finally {
    foreach ($p in @($orphan, $stray, $native, $old, $shell)) {
        if ($p) { try { $p.Refresh(); if (!$p.HasExited) { $p.Kill(); [void]$p.WaitForExit(3000) } } catch {} }
    }
    if ($shell) { Write-Host "Commander fixture: pid $($shell.Id), exited $($shell.HasExited)" }
    if ($storage -and (Test-Path (Join-Path $storage 'panel.log'))) { Get-Content (Join-Path $storage 'panel.log') -Tail 10 }
    try {
        $token = [IO.File]::ReadAllText((Join-Path $settings 'panel-token')).Trim()
        Invoke-RestMethod -Uri "$base/api/exit" -Method Post -Headers @{Origin=$base;'X-Signal-Panel'='1';Authorization="Bearer $token"} -TimeoutSec 5 | Out-Null
    } catch {}
}

