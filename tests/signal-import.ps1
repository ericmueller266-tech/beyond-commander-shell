param([string]$PanelPath)
# 导入其他方式多开的 Signal（BT_IMPORT_ACCOUNT_V1）：找得到、导入不复制、从列表移除时不删资料
$ErrorActionPreference='Stop'
& node (Join-Path $PSScriptRoot 'win/panel-records.mjs') $PanelPath
if ($LASTEXITCODE) { throw 'Prepared storage tool regression' }
& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File (Join-Path $PSScriptRoot 'signal-panel-store.ps1') -PreparedPanel $PanelPath
if ($LASTEXITCODE) { throw 'Prepared account store regression' }
$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $PanelPath).Path,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'Test-SignalProcess','Test-SignalProfileDir','Get-SignalArgDir','Get-ExternalSignalDir','Get-ExternalOwners','Stop-ExternalSignal','Find-ExternalProfiles','Import-ExternalAccount','Test-SignalBridgeData','New-Account','Remove-Account') {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if (!$fn) { throw "Missing $name" }
    . ([scriptblock]::Create($fn.Extent.Text))
}
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('bt-import-'+[guid]::NewGuid().ToString('N'))
$oldAppData=$env:APPDATA
$env:APPDATA=Join-Path $tmp 'Roaming'
$DataRoot=Join-Path $tmp 'panel\data'; $Root=Join-Path $tmp 'panel'; $PanelPort=7790
$default=Join-Path $env:APPDATA 'Signal'; $other=Join-Path $tmp 'multi open\No2'; $managed=Join-Path $DataRoot 'Account1'; $empty=Join-Path $tmp 'not-signal'
$linked=Join-Path $tmp 'shortcut only'
foreach ($d in $default,$other,$managed,$linked,$empty) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
foreach ($d in $default,$other,$managed,$linked) { Set-Content -LiteralPath (Join-Path $d 'config.json') -Value '{}' }
$script:accounts=@([pscustomobject]@{name='Account1';dataDir=$managed;cdpPort=9223;webPort=7701})
$script:procs=@()
# Known folders are not redirected by APPDATA. Never enumerate real desktop or Start menu links.
function Get-ChildItem {
    [CmdletBinding()]param($LiteralPath,$Filter,[switch]$Recurse,$Depth)
    if ($Filter -ne '*.lnk') { throw 'Unexpected shortcut scan' }
    Get-Item -LiteralPath (Join-Path $tmp 'fixture.lnk')
}
function Get-Accounts { $script:accounts }
function Save-Accounts($items) { $script:accounts=@($items) }
$script:retired=@()
function Read-JsonList($p) { $script:retired }
function Write-JsonList($p,$items) { $script:retired=@($items) }
function As-Int($v) { [int]$v }
function Get-NetTCPConnection { [CmdletBinding()] param($State) @() }
function Get-CimInstance { [CmdletBinding()] param($ClassName,$Filter) $script:procs }
function Stop-One($n) { $script:stopped+=$n }
function Write-Log($m) {}
$script:created=Get-Date
$script:exitOk=$false
function Get-Process {
    [CmdletBinding()]param($Id)
    if ($Id -ne 11) { throw "wrong account $Id" }
    $proc=[pscustomobject]@{ProcessName='Signal';Path='C:\Signal\Signal.exe';StartTime=$script:created}
    $proc | Add-Member ScriptMethod CloseMainWindow { $script:closed+=11; return $true }
    $proc | Add-Member ScriptMethod WaitForExit { param($timeout)
        if ($script:exitOk) { $script:procs=@($script:procs | Where-Object ProcessId -ne 11) }
        return $script:exitOk
    }
    $proc | Add-Member ScriptMethod Dispose {}
    return $proc
}
function Stop-Process { throw 'unexpected forced stop' }
$script:stopped=@(); $script:closed=@()
try {
    $lnk=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $tmp 'fixture.lnk'))
    $lnk.TargetPath=Join-Path $tmp 'Signal.exe'
    $lnk.Arguments='--user-data-dir="' + $linked + '"'
    $lnk.Save()
    $script:procs=@([pscustomobject]@{Name='Signal.exe';ProcessId=11;CreationDate=$script:created;ExecutablePath='C:\Signal\Signal.exe';CommandLine="`"C:\Signal\Signal.exe`" `"--user-data-dir=$other`""},
                    [pscustomobject]@{Name='Signal.exe';ProcessId=12;CommandLine="`"C:\Signal\Signal.exe`" --user-data-dir=`"$managed`" --remote-debugging-port=0"},
                    [pscustomobject]@{Name='Signal.exe';ProcessId=13;CommandLine="`"C:\Signal\Signal.exe`" --type=renderer --user-data-dir=`"$empty`""})
    $found=@(Find-ExternalProfiles)
    $paths=@($found | ForEach-Object { $_.dataDir })
    if ($paths -notcontains $other) { throw "running multi-open profile not found: $($paths -join ' | ')" }
    $fromLink=@($found | Where-Object { $_.dataDir -eq $linked })
    if ($fromLink.Count -ne 1 -or $fromLink[0].source -ne 'shortcut:fixture' -or $fromLink[0].running) { throw 'Isolated shortcut missing or duplicated' }
    if ($paths.Count -ne 3) { throw 'Unexpected external profiles' }
    if ($paths -notcontains $default) { throw 'default profile not found' }
    if ($paths -contains $managed) { throw 'listed an account the panel already manages' }
    if ($paths -contains $empty) { throw 'listed a folder that is not a Signal profile' }
    if (-not ($found | Where-Object { $_.dataDir -eq $other }).running) { throw 'running state lost' }
    if (-not ($found | Where-Object { $_.dataDir -eq $default }).isDefault) { throw 'default flag lost' }

    $threw=$false; try { $null=Import-ExternalAccount ([pscustomobject]@{dataDir=$other;close=$false}) } catch { $threw=$true }
    if (-not $threw) { throw 'imported a running Signal without consent to close it' }
    foreach ($arg in @(('--user-data-dir="'+$other+'"'), ('"--user-data-dir='+$other+'"'), ('--user-data-dir "'+$other+'"'))) {
        if (!(Test-SignalProcess ([pscustomobject]@{Name='Signal.exe';CommandLine=('Signal.exe '+$arg)}) $other)) {throw 'owner mismatch'}
        if ((Get-SignalArgDir ('Signal.exe '+$arg)) -ne $other) { throw "missed path: $arg" }
    }
    foreach ($arg in @('--user-data-dir=', '--user-data-dir="broken', '--user-data-dir=relative', '--user-data-dir=C:\A --user-data-dir=C:\B')) {
        if ($null -ne (Get-ExternalSignalDir ([pscustomobject]@{CommandLine="Signal.exe $arg"}))) { throw "invalid profile treated as default: $arg" }
    }
    if ((Get-ExternalSignalDir ([pscustomobject]@{CommandLine='Signal.exe --updated'})) -ne $default) { throw 'default profile missed' }
    $threw=$false; try { $null=Import-ExternalAccount ([pscustomobject]@{dataDir=$other;close=$true}) } catch { $threw=$true }
    if (!$threw -or $script:accounts.Count -ne 1 -or $script:closed.Count -ne 1) { throw 'tray-only client must not be imported' }
    $script:procs[0].CreationDate=$script:created.AddSeconds(-2)
    $threw=$false; try { Stop-ExternalSignal $other } catch { $threw=$true }
    if (!$threw -or $script:closed.Count -ne 1) { throw 'reused process id was not rejected' }
    $script:procs[0].CreationDate=$script:created
    $script:exitOk=$true
    $name=Import-ExternalAccount ([pscustomobject]@{dataDir=$other;close=$true})
    if ($script:closed.Count -ne 2 -or $script:procs.Count -ne 2) { throw 'did not close the running Signal before import' }
    $row=$script:accounts | Where-Object { $_.name -eq $name }
    if (-not $row -or $row.dataDir -ne $other -or $row.imported -ne $true -or $row.autoStart -ne $false) { throw "bad imported row: $($row | ConvertTo-Json -Compress)" }
    if (Test-Path -LiteralPath (Join-Path $DataRoot $name)) { throw 'created a new data folder for an imported account' }
    if (@(Find-ExternalProfiles | Where-Object { $_.dataDir -eq $other }).Count) { throw 'imported profile still offered' }

    Remove-Account $name $name
    if($script:retired.Count -ne 1 -or $script:retired[0].cdpPort -ne $row.cdpPort){throw 'port not retired'}
    $next=New-Account
    if($next -eq $name -or $row.webPort -in $script:accounts.webPort -or $row.cdpPort -in $script:accounts.cdpPort){throw 'identity reused'}
    if (@($script:accounts | Where-Object { $_.name -eq $name }).Count) { throw 'imported account not removed from list' }
    if (-not (Test-Path -LiteralPath (Join-Path $other 'config.json'))) { throw 'removing an imported account deleted the customer data' }
    'PASS signal import'
} finally { $env:APPDATA=$oldAppData; Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
