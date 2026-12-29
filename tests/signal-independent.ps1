param([Parameter(Mandatory)][string]$PanelPath)
$ErrorActionPreference='Stop'
$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $PanelPath).Path,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'As-Int','Quote-WindowsArgument','ConvertTo-ProxyUrl','Test-SignalProcess','Get-SignalDebugPort','Clear-SignalDebugPort','Get-DesktopView','Start-OfficialClient','Start-DesktopAccount','Start-One','Test-SignalBridgeData','New-Account') {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if (!$fn) { throw "Missing $name" }
    . ([scriptblock]::Create($fn.Extent.Text))
}
# Run the generated panel code with synthetic profiles. No real processes or accounts.
& {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Find-Signal'},$true)
    . ([scriptblock]::Create($fn.Extent.Text))
    function Get-CimInstance {}
    function Get-ItemProperty($LiteralPath,$Path) {
        if ($Path -like 'HKCU:*') { [pscustomobject]@{DisplayName='Signal';InstallLocation='D:\Apps\Signal'} }
    }
    function Test-Path($LiteralPath,$PathType) { $LiteralPath -eq 'D:\Apps\Signal\Signal.exe' }
    function Get-AuthenticodeSignature { [pscustomobject]@{Status='Valid';SignerCertificate=@{Subject="CN=$publisher"}} }
    $publisher='Unknown'
    if (Find-Signal) {throw 'Unexpected publisher accepted'}
    $publisher='Signal Messenger, LLC'
    if ((Find-Signal) -ne 'D:\Apps\Signal\Signal.exe') {throw 'Custom install missed'}
}
$Root=$DataRoot=$Work=$Here=[IO.Path]::GetTempPath()
$exe=Join-Path $Root 'test-signal\Signal.exe'
$a=[pscustomobject]@{name='Account2';dataDir=(Join-Path $Root 'Test Account2');cdpPort=9223;webPort=7701;proxy='socks5://localhost:1234'}
$launches=0
$native=$null
$blocked=7701
$script:startWorker=$null
$initialProxy=$env:HTTPS_PROXY
function Find-Signal { $exe }
function Find-Node { throw 'Node must not be queried' }
function Get-BridgeStatus { throw 'Bridge must not be queried' }
function Get-Accounts { $a }
function Read-JsonList { @() }
function Save-Accounts($list) { $script:created=$list[-1] }
function Get-CimInstance { if ($script:native) { $script:native } }
function Get-NetTCPConnection($LocalPort,$State) { if (!$LocalPort -or $LocalPort -eq $blocked) { [pscustomobject]@{LocalPort=$blocked} } }
function Update-Runtime($name,$row) { $script:runtimeRow=$row }
function New-Item { }
function Invoke-OfficialProcess($info) {
    $FilePath=$info.FileName
    $ArgumentList=$info.Arguments
    if ($FilePath -ne $exe -or $info.EnvironmentVariables['HTTPS_PROXY'] -ne $a.proxy -or $env:HTTPS_PROXY -ne $initialProxy -or !$ArgumentList.Contains($a.dataDir)) {throw 'launch mismatch'}
    $script:launches++
    $script:native=[pscustomobject]@{Name='Signal.exe';ExecutablePath=$exe;CommandLine=$ArgumentList;ProcessId=71}
    return 71
}
function Stop-PidQuiet { $script:killed=$true }
function Expect-Failure($action,$reason) {
    try { & $action; throw 'unexpected success' }
    catch { if (!$_.Exception.Message.Contains($reason)) {throw} }
}
# Missing or invalid storage numbers must stop before choosing any client.
& {
    function Find-Signal { throw 'unexpected client lookup' }
    foreach ($id in $null,0,-1,'broken',65536,9222.5,'9223.2') {
        $invalid = $a.PSObject.Copy()
        $invalid.cdpPort = $id
        Expect-Failure { Start-One $invalid } '账号资料编号无效'
    }
    Expect-Failure { Start-One $a } 'unexpected client lookup'
    'PASS prepared bridge identity checked before client selection'
}
$null=Get-DesktopView
$null=New-Account -DesktopOnly
if ($script:desktopView) {throw 'New account still hidden by previously cached desktop view'}
if ($created.autoStart -or $created.webPort -eq $blocked) {throw 'Desktop account queued web'}
$null=New-Account
if (!$created.autoStart) {throw 'Web default changed'}
$view=Get-DesktopView
if ($view.accounts[0].running -or $view.accounts[0].proxy) {throw 'Invalid desktop view'}
$bad=$a.PSObject.Copy()
$bad.dataDir+='0'
Expect-Failure {Start-DesktopAccount $bad} '账号已变化'
$script:startWorker=@{name=$a.name}
if (!(Start-DesktopAccount $a).pending -or $launches) {throw 'Duplicate during concurrent web start'}
$script:startWorker=@{name='Account3'}
$null=Start-DesktopAccount $a
if ($launches -ne 1 -or $runtimeRow.signalPid -ne 71 -or $runtimeRow.bridgePid -ne 0 -or $env:HTTPS_PROXY -ne $initialProxy) {throw 'desktop launch or proxy restoration failed'}
if (!(Get-DesktopView).accounts[0].running) {throw 'Desktop status depends on web'}
$null=Start-DesktopAccount $a
if ($launches -ne 1) {throw 'Duplicate running profile'}
if (!$native.CommandLine.Contains('--remote-debugging-port=0')) {throw 'Signal must pick its own debugging port'}
$native.CommandLine=$native.CommandLine.Replace(' --remote-debugging-port=0','')
Expect-Failure {Start-DesktopAccount $a} '不同的 Signal'
$native.CommandLine+=' --remote-debugging-port=0'
# Force an exception at the start of bridge preparation with a working native client.
function Find-Node { $script:nodeVersion='v22.0.0'; 'fixture-node' }
function Get-BridgeStatus { 'disconnected' }
function Test-BridgeReady { $true }
function Test-SignalOnDir { $false }
function Stop-One { }
function Test-Url { $true }
function Get-SignalDebugPort { 51234 }
function Get-GiphyKey { throw 'simulated bridge error' }
$blocked=0
$killed=$false
Expect-Failure {Start-One $a} 'simulated bridge error'
if ($killed -or !$runtimeRow -or $runtimeRow.signalPid -ne 71 -or $runtimeRow.bridgePid) {throw 'Bridge failure removed official client'}
$null=Start-DesktopAccount $a
if ($launches -ne 2) {throw 'Did not reuse native client after web failure'}
'PASS native startup without Node or web, self-chosen debugging port, proxy restore, concurrent requests, failed bridge ownership and reuse'
# Production baseline verified by Windows build 464 on GitHub Actions.
