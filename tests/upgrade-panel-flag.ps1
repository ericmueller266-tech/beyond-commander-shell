$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ('panel-rollback-' + [guid]::NewGuid().ToString('N'))
$app = Join-Path $root 'app'
$flag = Join-Path $app 'Signal-web\panel-cs1.flag'
$scriptFile = Join-Path $root 'Save-UpgradeFiles.ps1'
try {
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $flag))
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\installer\Save-UpgradeFiles.ps1') -Destination $scriptFile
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
} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
}
