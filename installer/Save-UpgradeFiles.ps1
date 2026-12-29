# Save only installed program files. Account storage is outside these paths.
param([Parameter(Mandatory)][string]$App, [switch]$Restore)
$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}
$App = [IO.Path]::GetFullPath($App)
if ($App.Length -gt 3) { $App = $App.TrimEnd('\') }
$backup = Join-Path $PSScriptRoot 'previous-app'
$index = Join-Path $PSScriptRoot 'previous-files.json'
function Check-Path([string]$path) {
    if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Cannot replace a linked program path: $path"
    }
}
function Save-ProgramFile([string]$relative) {
    $source = Join-Path $App $relative
    if (!(Test-Path -LiteralPath $source)) { return }
    Check-Path $source
    if (Test-Path -LiteralPath $source -PathType Container) {
        foreach ($child in Get-ChildItem -LiteralPath $source -Force) {
            $next = Join-Path $relative $child.Name
            if ($next -in @('Signal-web\bundled\node','Signal-web\bundled\repair')) { continue }
            Save-ProgramFile $next
        }
        return
    }
    $copy = Join-Path $backup $relative
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $copy))
    [IO.File]::Copy($source,$copy,$true)
    $hash = (Get-FileHash -LiteralPath $copy).Hash
    if (!$hash -or $hash -ne (Get-FileHash -LiteralPath $source).Hash) { throw "Backup mismatch: $relative" }
    [pscustomobject]@{name=$relative;hash=$hash}
}
Check-Path $App
if (!$Restore) {
    $files = foreach ($item in @('出海指挥舱.exe','BeyondGuard.dll','Signal-web','resources\app','uninstall\Update-RunningBridge.ps1','uninstall\Restore-Previous.ps1')) {
        Save-ProgramFile $item
    }
    [IO.File]::WriteAllText($index,(ConvertTo-Json -InputObject @($files) -Compress))
    exit 0
}
$saved = [IO.File]::ReadAllText($index) | ConvertFrom-Json
# Check every file needed for rollback before replacing any installed component.
$restoreFiles = foreach ($item in $saved) {
    $target = [IO.Path]::GetFullPath((Join-Path $App $item.name))
    if (!$target.StartsWith($App.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid backup path' }
    $path = $target
    while ($path -ne $App) {
        if (Test-Path -LiteralPath $path) {
            Check-Path $path
            # A directory at the leaf or a file above it would fail midway through the copy loop.
            $isFile = $path -eq $target
            if (($isFile -and [IO.Directory]::Exists($path)) -or (!$isFile -and [IO.File]::Exists($path))) {
                throw "Rollback path type conflict: $path"
            }
        }
        $path = Split-Path -Parent $path
    }
    if ([IO.File]::Exists($target) -and (Get-FileHash -LiteralPath $target).Hash -eq $item.hash) { continue }
    $source = [IO.Path]::GetFullPath((Join-Path $backup $item.name))
    if (!$source.StartsWith($backup+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid backup source' }
    Check-Path $backup
    for ($path = $source; $path -ne $backup; $path = Split-Path -Parent $path) { Check-Path $path }
    if (!$item.hash -or (Get-FileHash -LiteralPath $source).Hash -ne $item.hash) { throw "Backup mismatch: $($item.name)" }
    # A readable target may deny writes. Detect existing locks before the first copy, without truncating the file.
    if ([IO.File]::Exists($target)) {
        $probe = [IO.File]::Open($target, 'Open', 'Write', 'ReadWrite, Delete')
        $probe.Dispose()
    }
    [pscustomobject]@{ Source=$source; Target=$target; Hash=$item.hash }
}
# A legacy panel has no native marker. Keep it only when it was in the backup.
$marker = 'Signal-web\panel-cs1.flag'
$removeMarker = $saved.name -notcontains $marker -and (Test-Path -LiteralPath (Join-Path $App $marker) -PathType Leaf)
if ($removeMarker) {
    Check-Path (Join-Path $App 'Signal-web')
    Check-Path (Join-Path $App $marker)
    # A reader can allow writes but deny deletion. Remove the selector after all
    # file checks and before any legacy program file can be installed under it.
    [IO.File]::Delete((Join-Path $App $marker))
}
foreach ($file in $restoreFiles) {
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $file.Target))
    [IO.File]::Copy($file.Source,$file.Target,$true)
    if ((Get-FileHash -LiteralPath $file.Target).Hash -ne $file.Hash) { throw "Restore mismatch: $($file.Target)" }
}
