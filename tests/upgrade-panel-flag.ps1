$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ('panel-rollback-' + [guid]::NewGuid().ToString('N'))
$app = Join-Path $root 'app'
$flag = Join-Path $app 'Signal-web\panel-cs1.flag'
$scriptFile = Join-Path $root 'Save-UpgradeFiles.ps1'
try {
    [void][IO.Directory]::CreateDirectory($app)
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\installer\Save-UpgradeFiles.ps1') -Destination $scriptFile
    $exe = Join-Path $app '出海指挥舱.exe'
    [IO.File]::WriteAllText($exe, 'previous')
    & $scriptFile -App $app
    [IO.File]::WriteAllText($exe, 'partial')
    & $scriptFile -App $app -Restore
    if ([IO.File]::ReadAllText($exe) -ne 'previous' -or (Test-Path -LiteralPath (Join-Path $app 'Signal-web'))) {
        throw 'Host rollback without a Signal installation failed'
    }
    Write-Output 'PASS host restored independently of Signal directory'
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $flag))
    [IO.File]::WriteAllText((Join-Path $app 'Signal-web\panel.html'), 'legacy')
    foreach ($native in @($false,$true)) {
        if ($native) { [IO.File]::WriteAllText($flag, 'original') }
        & $scriptFile -App $app
        [IO.File]::WriteAllText($flag, 'upgrade')
        & $scriptFile -App $app -Restore
        if ([IO.File]::Exists($flag) -ne $native -or ($native -and [IO.File]::ReadAllText($flag) -ne 'original')) {
            throw 'Wrong panel selected after rollback'
        }
    }
    Write-Output 'PASS legacy and native panel rollback'

    $library = Join-Path $app 'BeyondGuard.dll'
    $page = Join-Path $app 'Signal-web\panel.html'
    $savedPage = Join-Path $root 'previous-app\Signal-web\panel.html'
    [IO.File]::WriteAllText($library, 'old')
    & $scriptFile -App $app
    [IO.File]::WriteAllText($library, 'new')
    [IO.File]::WriteAllText($page, 'new page')
    [IO.File]::WriteAllText($savedPage, 'damaged')
    try {
        & $scriptFile -App $app -Restore
        throw 'Damaged rollback accepted'
    } catch {
        if ($_.Exception.Message -notlike 'Backup mismatch:*') { throw }
    }
    if ([IO.File]::ReadAllText($library) -ne 'new' -or [IO.File]::ReadAllText($page) -ne 'new page') {
        throw 'Rollback changed an earlier file before checking the last backup'
    }
    [IO.File]::WriteAllText($savedPage, 'legacy')
    & $scriptFile -App $app -Restore
    if ([IO.File]::ReadAllText($library) -ne 'old' -or [IO.File]::ReadAllText($page) -ne 'legacy') {
        throw 'Rollback retry did not restore all files'
    }
    Write-Output 'PASS rollback preflight and retry'

    # A viewer can still read the last file while denying replacement. A hash check alone misses that lock.
    [IO.File]::WriteAllText($library, 'new')
    [IO.File]::WriteAllText($page, 'new page')
    $reader = [IO.File]::Open($page, 'Open', 'Read', 'Read')
    try {
        $blocked = $false
        try { & $scriptFile -App $app -Restore }
        catch { $blocked = $true }
        if (!$blocked) { throw 'Rollback ignored a locked destination' }
        if ([IO.File]::ReadAllText($library) -ne 'new' -or [IO.File]::ReadAllText($page) -ne 'new page') {
            throw 'Rollback mixed versions before detecting a locked destination'
        }
    } finally { $reader.Dispose() }
    & $scriptFile -App $app -Restore
    if ([IO.File]::ReadAllText($library) -ne 'old' -or [IO.File]::ReadAllText($page) -ne 'legacy') {
        throw 'Rollback after unlocking did not restore all files'
    }
    Write-Output 'PASS locked destination rejected before restoring any file, retry succeeds'

    # A later path can be occupied by the wrong kind of object after an interrupted upgrade.
    $web = Split-Path -Parent $page
    foreach ($collision in @($page,$web)) {
        [IO.File]::WriteAllText($library, 'new')
        if ($collision -eq $page) {
            [IO.File]::Delete($page)
            [void][IO.Directory]::CreateDirectory($page)
        } else {
            [IO.Directory]::Move($web, "$web.hold")
            [IO.File]::WriteAllText($web, 'keep')
        }
        $blocked = $false
        try { & $scriptFile -App $app -Restore }
        catch { $blocked = $true }
        if (!$blocked -or [IO.File]::ReadAllText($library) -ne 'new') {
            throw 'Rollback mixed versions on a file/directory conflict'
        }
        if ($collision -eq $page) {
            [IO.Directory]::Delete($page)
        } else {
            if ([IO.File]::ReadAllText($web) -ne 'keep') { throw 'Rollback removed a conflicting file' }
            [IO.File]::Delete($web)
            [IO.Directory]::Move("$web.hold", $web)
        }
        & $scriptFile -App $app -Restore
        if ([IO.File]::ReadAllText($library) -ne 'old' -or [IO.File]::ReadAllText($page) -ne 'legacy') {
            throw 'Rollback after resolving a path conflict failed'
        }
    }
    Write-Output 'PASS rollback rejects both path conflicts before any copy and can retry'

    # The old program must not be restored while a locked marker still selects the new panel.
    [IO.File]::Delete($flag)
    & $scriptFile -App $app
    [IO.File]::WriteAllText($library, 'new')
    [IO.File]::WriteAllText($page, 'new page')
    [IO.File]::WriteAllText($flag, 'upgrade')
    foreach ($sharing in @('Read', 'ReadWrite')) {
        $reader = [IO.File]::Open($flag, 'Open', 'Read', $sharing)
        try {
            $blocked = $false
            try { & $scriptFile -App $app -Restore }
            catch { $blocked = $true }
            $untouched = [IO.File]::ReadAllText($library) -eq 'new' -and
                [IO.File]::ReadAllText($page) -eq 'new page' -and [IO.File]::ReadAllText($flag) -eq 'upgrade'
            Write-Output "locked panel marker blocked=$blocked untouched=$untouched share=$sharing"
            if (!$blocked -or !$untouched) { throw 'Locked marker left mixed program and panel versions' }
        } finally { $reader.Dispose() }
    }
    # If an ordinary file cannot be replaced, the new panel must remain selected.
    $reader = [IO.File]::Open($page, 'Open', 'Read', 'Read')
    try {
        $blocked = $false
        try { & $scriptFile -App $app -Restore }
        catch { $blocked = $true }
        if (!$blocked -or [IO.File]::ReadAllText($flag) -ne 'upgrade' -or
            [IO.File]::ReadAllText($library) -ne 'new' -or [IO.File]::ReadAllText($page) -ne 'new page') {
            throw 'Failed preflight changed the native panel selection'
        }
    } finally { $reader.Dispose() }
    & $scriptFile -App $app -Restore
    if ([IO.File]::Exists($flag) -or [IO.File]::ReadAllText($library) -ne 'old' -or
        [IO.File]::ReadAllText($page) -ne 'legacy') { throw 'Failed to return to the legacy panel' }
    Write-Output 'PASS locked panel marker stops rollback before copying, retry succeeds'
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
