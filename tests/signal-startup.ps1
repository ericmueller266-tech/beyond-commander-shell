param([string]$PanelPath)
$ErrorActionPreference='Stop'
$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $PanelPath).Path,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'As-Int','Test-SignalProcess','Wait-ExistingSignal') {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    . ([scriptblock]::Create($fn.Extent.Text))
}
function Get-NetTCPConnection($LocalPort,$State) { if ($script:owner) { [pscustomobject]@{OwningProcess=$script:owner} } }
function Get-CimInstance($class,$Filter) { $script:child; $script:main }
function Test-Url($url) { $script:calls++; return $script:calls -gt 1 }
function Start-Sleep($Milliseconds) { if (++$script:sleeps -gt 4) { throw 'too many retries' } }
$a=[pscustomobject]@{dataDir='C:\My Data\Account2';cdpPort=9223}
$exe='C:\Signal.exe'
$main=[pscustomobject]@{Name='Signal.exe';ProcessId=32;ExecutablePath=$exe;CommandLine='Signal.exe --user-data-dir="C:\My Data\Account2" --remote-debugging-port=9223'}
$child=$main.PSObject.Copy()
$child.ProcessId=33
$child.CommandLine+=' --type=renderer'
$owner=32
$calls=$sleeps=0
if ((Wait-ExistingSignal $a $exe) -ne 32 -or $calls -ne 2) { throw 'delayed startup' }
function Mismatch {
    try { Wait-ExistingSignal $a $exe; throw 'unexpected acceptance' }
    catch { if ($_.Exception.Message -notlike '*9223*不匹配*') { throw } }
    if ($script:calls -ne 2) { throw 'probed wrong listener' }
}
$owner=33
Mismatch
$owner=99
Mismatch
$owner=32
$main.CommandLine=$main.CommandLine.Replace('Account2','Account20')
Mismatch
$main.CommandLine=$main.CommandLine.Replace('Account20','Account2').Replace('9223','9224')
Mismatch
'PASS delayed response, renderer, foreign listener, directory prefix, port mismatch'
