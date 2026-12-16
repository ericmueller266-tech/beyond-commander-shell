param([string]$PanelPath)
$ErrorActionPreference='Stop'
$panel=(Resolve-Path $PanelPath).Path
$tree=[Management.Automation.Language.Parser]::ParseFile($panel,[ref]$null,[ref]$null)
foreach ($name in 'Get-View','Get-BridgeStatus','Get-AccountNumber') {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if (!$fn) { throw "Missing $name" }
    . ([scriptblock]::Create($fn.Extent.Text))
}
$dir=Split-Path $panel
$library=Get-ChildItem "$dir\precompiled\SignalPanel-*.dll" | Where-Object {
    [Reflection.Assembly]::LoadFrom($_.FullName).GetType('BeyondSignalStatusBatch')
} | Select-Object -First 1
if (!$library) {throw 'missing precompiled status helper'}
$script:bridgeViews=@{}
$script:accountErrors=@{}
$script:pending=@()
function Get-Accounts { $script:rowsForTest }
function Update-TranscriptionCheck {}
function Find-Signal { 'test' }
function Find-Node { 'test' }
function Get-Settings { @{} }
function Test-BridgeReady { $true }
function Test-Autostart { $false }
function Get-GiphyKey { '' }
$script:rowsForTest=@()
$i=0
foreach($port in ($env:BEYOND_MOCK_PORTS -split ',')) {
    $i++
    $script:rowsForTest+=[pscustomobject]@{name="Account$i";webPort=[int]$port;cdpPort=8000+$i}
}
$view=Get-View
$statuses=@($view.accounts | ForEach-Object {$_.status}) -join ','
if ($statuses -ne 'disconnected,ready,linking,disconnected,disconnected,disconnected,ready') {throw "wrong statuses $statuses"}
if ($view.accounts[1].lan -ne 'abc' -or $view.accounts[3].lan) {throw 'status leakage'}
'PASS native bridge status order, timeout, linking, wrong profile, malformed status and redirect'
