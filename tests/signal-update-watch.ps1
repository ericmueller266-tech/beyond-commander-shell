param([string]$PanelPath,[switch]$Legacy)
if (!$Legacy -and !('BeyondUpdateIndex' -as [type])) {
    Add-Type -Path (Join-Path $PSScriptRoot '../installer/SignalUpdateIndex.cs')
}
if (!$Legacy) {
    $probe = [BeyondUpdateIndex]::new()
    $probe.AddMain('Signal.exe "--user-data-dir=C:\Test A"')
    $probe.AddMain('Signal.exe --user-data-dir C:\Test B --test')
    $probe.AddMain('Signal.exe --user-data-dir=C:\Duplicate --user-data-dir=C:\Other')
    $probe.AddBridge('node.exe --signal-panel-account=Account11')
    if (!$probe.HasMain('c:\test a') -or !$probe.HasMain('C:\Test B') -or $probe.HasMain('C:\Duplicate') -or
        !$probe.HasBridge('Account11') -or $probe.HasBridge('Account1')) { throw 'update index mismatch' }
}
# 官方 Signal 自动更新后自动恢复（BT_SIGNAL_UPDATE_WATCH_V1）
$ErrorActionPreference='Stop'
$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $PanelPath).Path,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
$standalone = (Split-Path -Leaf $PanelPath) -eq 'SignalUpdateWatch.ps1'
if ($standalone) {
    function Test-SignalProcess($p,$dir) { $p.CommandLine.Contains('--user-data-dir="' + $dir + '"') }
}
foreach ($name in 'Test-SignalProcess','Watch-SignalUpdate') {
    if ($standalone -and $name -eq 'Test-SignalProcess') { continue }
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if (!$fn) { throw "Missing $name" }
    . ([scriptblock]::Create($fn.Extent.Text))
}
if (!$standalone -and $tree.Extent.Text -notmatch '(?m)^\s+Update-SignalParking\r?\n\s+Watch-SignalUpdate\r?$') { throw 'Watch-SignalUpdate is not called from the panel loop' }
$exe='C:\Users\u\AppData\Local\Programs\signal-desktop\Signal.exe'
$accounts=@(
    [pscustomobject]@{name='Account1';dataDir='D:\signaldata\Account1';webPort=7801},
    [pscustomobject]@{name='Account2';dataDir='D:\signaldata\Account2';webPort=7802},
    [pscustomobject]@{name='Account3';dataDir='D:\signaldata\Account3';webPort=7803})
function Find-Signal { $exe }
function Get-Accounts { $accounts }
function Get-CimInstance { [CmdletBinding()] param($ClassName,$Filter) $script:procs }
function Get-SignalUpdateStamp($path) { $script:stamp }
function Test-SignalInstallerRunning { $script:installing }
function Start-OfficialClient($account,$signal) { if ($signal -ne $exe) { throw 'wrong exe' }; $script:started+=$account.name; 900 }
function Update-Runtime($name,$row) {}
function Update-StartPending {}
function Write-Log($m) { $script:logs+=$m }
function Stop-Process { [CmdletBinding()] param($Id,[switch]$Force) $script:killed+=$Id }
function Get-BridgeStatus($a) { if ($a.name -eq 'Account1') { 'disconnected' } else { 'ready' } }
function Signal($id,$dir,[datetime]$at) {
    $cmd = if ($dir) { "`"$exe`" --remote-debugging-address=127.0.0.1 --user-data-dir=`"$dir`" --remote-debugging-port=0" } else { "`"$exe`" --updated" }
    [pscustomobject]@{Name='Signal.exe';ProcessId=$id;ExecutablePath=$exe;CommandLine=$cmd;CreationDate=$at}
}
function Bridge($name) { [pscustomobject]@{Name='node.exe';ProcessId=700;CommandLine="node.exe server.js --signal-panel-account=$name";CreationDate=$t0} }
function Tick([int]$sec) { $script:updClock=$t0.AddSeconds($sec); Watch-SignalUpdate }
function Reset {
    foreach ($v in 'updLive','updBridge','updProfiles','updNext','updExe','updExeAt','updStamp','updPending','updDefaultAt','updClock') { Set-Variable -Scope script -Name $v -Value $null }
    $script:started=@(); $script:killed=@(); $script:logs=@(); $script:startQueue=@(); $script:startWorker=$null; $script:accountErrors=@{}; $script:installing=$false
}
$WorkerAccount=$null
$t0=[datetime]::UtcNow

# 1. Account1（带网页端）和 Account2（只有桌面端）开着；更新把它们都关了，装完自动打开一个默认资料目录的 Signal
Reset
$stamp='8.37.0|1'
$procs=@((Signal 11 'D:\signaldata\Account1' $t0),(Signal 12 'D:\signaldata\Account2' $t0),(Bridge 'Account1'))
Tick 0
$procs=@((Bridge 'Account1')); $installing=$true; $stamp='8.40.0|2'
Tick 4
if (-not $updPending -or (@($updPending.names) -join ',') -ne 'Account1,Account2' -or (@($updPending.bridges) -join ',') -ne 'Account1') { throw 'did not remember the accounts open before the update' }
Tick 8
$installing=$false; $procs=@((Signal 50 $null $t0.AddSeconds(11)),(Bridge 'Account1'))
$unknown=Signal 54 $null $t0
$unknown.CreationDate=$null
$procs+=$unknown
$foreign=Signal 53 $null $t0.AddSeconds(11)
$foreign.CommandLine='Signal.exe "--user-data-dir=D:\Signal Profiles\Outside"'
$procs+=$foreign
$manual=Signal 55 $null $t0.AddSeconds(12)
$manual.CommandLine='"'+$exe+'"'
$procs+=$manual
$link=Signal 56 $null $t0.AddSeconds(13)
$link.CommandLine='"'+$exe+'" "sgnl://fixture/--updated"'
$procs+=$link
Tick 12
if ($started.Count) { throw 'restarted before the installer settled' }
Tick 22
if ((@($started) -join ',') -ne 'Account1,Account2') { throw "wrong accounts reopened: $started" }
if (55 -in $killed -or 56 -in $killed) { throw 'closed a manually started default Signal during update' }
if ((@($killed) -join ',') -ne '50') { throw 'did not close the default-profile Signal the updater opened' }
$procs=@((Signal 51 'D:\signaldata\Account1' $t0.AddSeconds(22)),(Signal 52 'D:\signaldata\Account2' $t0.AddSeconds(22)),(Bridge 'Account1'))
Tick 40
if ($startQueue.Count) { throw 'restarted the web end too early' }
Tick 70
if ((@($startQueue) -join ',') -ne 'Account1') { throw 'did not restart the web end that failed to reconnect' }
if ($updPending) { throw 'update job not finished' }
Tick 80
if ($started.Count -ne 2 -or $startQueue.Count -ne 1) { throw 'acted twice for one update' }

# 2. 用户自己本来就开着默认资料目录的 Signal：更新后不关它
Reset
$stamp='8.37.0|1'
$procs=@((Signal 11 'D:\signaldata\Account1' $t0),(Signal 40 $null $t0))
Tick 0
$procs=@(); $stamp='8.40.0|2'
Tick 4
$procs=@((Signal 41 $null $t0.AddSeconds(6)))
Tick 20
if ($killed.Count) { throw "closed the user's own default Signal" }
if ((@($started) -join ',') -ne 'Account1') { throw 'did not reopen Account1' }

# 3. 没有账号开着时，Signal 自己更新：什么都不动
Reset
$stamp='8.37.0|1'; $procs=@()
Tick 0
$stamp='8.40.0|2'
Tick 4
$procs=@((Signal 41 $null $t0.AddSeconds(6)))
Tick 20
if ($killed.Count -or $started.Count) { throw 'touched Signal without managed accounts' }

# 4. 版本没变：不动
Reset
$stamp='8.37.0|1'; $procs=@((Signal 11 'D:\signaldata\Account1' $t0))
Tick 0; $procs=@(); Tick 4; Tick 20
if ($updPending -or $started.Count) { throw 'reopened an account the user closed' }
if ($standalone) {
    Reset
    $stamp='8.37.0|1'; $procs=@((Signal 11 'D:\signaldata\Account1' $t0))
    Tick 0
    $stamp='8.40.0|2'; $procs=@((Signal 41 $null $t0.AddSeconds(3)))
    Tick 4
    if (!$updPending -or $updPending.keepDefault) { throw 'default first seen on update tick must not be kept' }
}
# A restored account list can refer to different data under the same display name.
foreach ($stage in 'before','waiting','after-desktop','identifier') {
    Reset
    $stamp='8.37.0|1'
    $accounts[0].dataDir='D:\signaldata\Account1'
    $accounts[0].webPort=7801
    $procs=@((Signal 11 $accounts[0].dataDir $t0),(Signal 12 $accounts[1].dataDir $t0),(Bridge 'Account1'))
    Tick 0
    $procs=@(); $stamp='8.40.0|2'
    if ($stage -eq 'before') { $accounts[0].dataDir='D:\signaldata\Changed' }
    Tick 4
    if ($stage -eq 'waiting') { $accounts[0].dataDir='D:\signaldata\Changed' }
    if ($stage -eq 'identifier') { $accounts[0].webPort=7811 }
    Tick 20
    if ($stage -eq 'after-desktop') { $accounts[0].dataDir='D:\signaldata\Changed' }
    Tick 70
    $expected = if ($stage -eq 'after-desktop') { 'Account1,Account2' } else { 'Account2' }
    Write-Output "update identity $stage restarted=$($started -join ',') queued=$($startQueue -join ',')"
    if (($started -join ',') -ne $expected -or $startQueue.Count) { throw 'Restored a replacement account' }
}
'PASS signal update watch'
