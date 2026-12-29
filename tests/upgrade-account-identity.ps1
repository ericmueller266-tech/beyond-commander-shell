# Isolate the real installer functions from Windows processes, listeners, and the profile.
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path (Join-Path $PSScriptRoot '..\installer\Update-RunningBridge.ps1')).Path
$errors = $null
$tree = [Management.Automation.Language.Parser]::ParseFile($source, [ref]$null, [ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($fn in $tree.EndBlock.Statements | Where-Object { $_ -is [Management.Automation.Language.FunctionDefinitionAst] }) {
    . ([scriptblock]::Create($fn.Extent.Text))
}
function Find-Panel { [pscustomobject]@{ ProcessId = 123; ExecutablePath = $panel } }
function Find-Nodes {}
function Stop-BundledNode {}
function Get-Process {
    $stub = [pscustomobject]@{ Id = 123 }
    $stub | Add-Member ScriptMethod WaitForExit { return $true }
    $stub
}
function Start-Process { throw 'Unexpected process launch' }
function Get-State {
    if ($script:afterStart -and $script:requested.Count -eq 2) { return $script:afterStart }
    $script:fixture
}
function Send-Panel($route, $body) {
    if ($route -eq '/api/start') {
        $script:requested += $body.name
        if ($body.expectedProfile.name -cne $body.name -or !$body.expectedProfile.dataDir -or
            !$body.expectedProfile.cdpPort -or !$body.expectedProfile.webPort) { throw 'Missing identity on launch request' }
    }
    elseif ($route -ne '/api/exit') { throw 'Unexpected panel route' }
}
function Invoke-RestMethod {
    $script:probes++
    [pscustomobject]@{build = 'fixture'}
}
$Directory = Join-Path ([IO.Path]::GetTempPath()) ('upgrade-account-' + [guid]::NewGuid().ToString('N'))
$settings = Join-Path $Directory 'settings'
$journal = Join-Path $settings 'commander-upgrade.json'
$panel = Join-Path $Directory 'SignalPanel.ps1'
$shellExe = Join-Path $Directory 'fixture.exe'
$archive = Join-Path $Directory 'signalwebapp-main.zip'
$work = Join-Path $Directory 'signalwebapp-main'
try {
    [void][IO.Directory]::CreateDirectory($settings)
    [void][IO.Directory]::CreateDirectory($work)
    [IO.File]::WriteAllText($panel, 'panel')
    [IO.File]::WriteAllText($archive, 'archive')
    [IO.File]::WriteAllText((Join-Path $work '.bridge-stamp'), (Get-FileHash -LiteralPath $archive).Hash)
    $failures = 0
    foreach ($Phase in 'Resume','Rollback') {
        foreach ($field in 'dataDir','cdpPort','webPort') {
            $saved = $null
            $script:requested = @()
            $script:fixture = [pscustomobject]@{
                storageRoot = $Directory; panelFileHash = (Get-FileHash -LiteralPath $panel).Hash
                panelBuild = 'fixture'; bridgeReady = $true; nodeOk = $true; bridgeVersion = 'fixture'
                pending = @(); accounts = @(foreach ($n in 1,2) {
                    [pscustomobject]@{name="Account$n"; dataDir="D:\Data\$n"; cdpPort=9200+$n; webPort=7800+$n
                        running=$true; starting=$false; note='original'}
                })
            }
            Prepare
            $saved = Read-Json $journal
            if (($saved.accounts -join ',') -ne 'Account1,Account2') { throw 'Missing upgrade record' }
            if ([IO.File]::ReadAllText($journal).Contains('original')) { throw 'Journal included unrelated data' }
            foreach ($row in $fixture.accounts) { $row.running = $false; $row.note = 'new note' }
            $second = $fixture.accounts[1]
            $old = $second.$field
            $second.$field = if ($field -eq 'dataDir') { 'D:\Other' } else { 9009 }
            $blocked = $false
            try { Resume } catch { $blocked = $true }
            Write-Output "setup identity $Phase $field blocked=$blocked attempts=$($requested.Count)"
            if (!$blocked -or $requested.Count -ne 0 -or ![IO.File]::Exists($journal)) { $failures++; continue }
            Prepare
            $saved = Read-Json $journal
            $blocked = $false
            try { Resume } catch { $blocked = $true }
            if (!$blocked -or $requested.Count -ne 0) { throw 'Repeated prepare rebound a replacement account' }
            $second.$field = $old
            $script:afterStart = $fixture | ConvertTo-Json -Depth 5 | ConvertFrom-Json
            $script:afterStart.accounts[0].$field = if ($field -eq 'dataDir') { 'D:\Replacement' } else { 9010 }
            $script:probes = 0
            $blocked = $false
            try { Resume } catch { $blocked = $true }
            if (!$blocked -or $requested.Count -ne 2 -or $probes -ne 0 -or ![IO.File]::Exists($journal)) {
                throw "Probed a replacement account after launch: $Phase $field"
            }
            $script:afterStart = $null
            $script:requested = @()
            Resume
            if ($probes -ne 2) { throw 'Missing fresh probes after recovery' }
            if (($requested -join ',') -ne 'Account1,Account2' -or [IO.File]::Exists($journal)) { throw 'Failed to resume verified profiles' }
        }
    }
    if ($failures) { throw "Unverified account replacement in $failures cases" }
    Write-Output 'PASS setup verifies every account before restarting any, retry succeeds'
} finally {
    if (Test-Path -LiteralPath $Directory) { Remove-Item -LiteralPath $Directory -Recurse -Force }
}
