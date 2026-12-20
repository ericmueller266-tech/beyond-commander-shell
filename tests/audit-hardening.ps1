$ErrorActionPreference = 'Stop'
# Exercise the actual resume block with a reassigned port, without starting Signal.
$source = Get-Content "$PSScriptRoot/../installer/Update-RunningBridge.ps1" -Raw -Encoding UTF8
$start = $source.IndexOf('    foreach ($name in $saved.accounts)')
$end = $source.IndexOf('    [IO.File]::Delete($journal)', $start)
$saved = @{accounts=@('Account1')}
$state = @{accounts=@(@{name='Account1';webPort=8001});bridgeVersion='old'}
function Send-Panel($route,$body) { $script:started = $route }
function Get-State {
    if ($script:started -ne '/api/start') { throw 'state fetched before start' }
    @{accounts=@(@{name='Account1';webPort=8002});bridgeVersion='new'}
}
function Invoke-RestMethod([switch]$UseBasicParsing,$Uri,$MaximumRedirection,$TimeoutSec) {
    $script:probe=$Uri
    @{build='new'}
}
function Start-Sleep { throw 'unexpected retry' }
& ([scriptblock]::Create($source.Substring($start,$end-$start)))
if ($probe -ne 'http://127.0.0.1:8002/api/build') { throw "wrong probe $probe" }
'PASS updated bridge port'

# Run the production hash/promotion block on small fixtures.
$core = Get-Content "$PSScriptRoot/../src/Core/Core.C_Engines.cs" -Raw -Encoding UTF8
$start = $core.IndexOf('string pending = dest + ".pending"')
$end = $core.IndexOf('return;', $start)
$code = $core.Substring($start,$end-$start).Replace('hy.abort.Token','System.Threading.CancellationToken.None')
Add-Type "using System; using System.IO; public static class AuditDownload {
    public static async System.Threading.Tasks.Task Verify(string dest,string expected) { $code }
}"
$file = [IO.Path]::GetTempFileName()
try {
    [IO.File]::WriteAllText($file,'old')
    [IO.File]::WriteAllText("$file.pending",'invalid')
    $failed=$false
    try { [AuditDownload]::Verify($file,('0'*64)).GetAwaiter().GetResult() } catch { $failed=$true }
    if (!$failed -or (Test-Path "$file.pending") -or [IO.File]::ReadAllText($file) -ne 'old') { throw 'bad download promoted' }
    [IO.File]::WriteAllText("$file.pending",'valid')
    [void][AuditDownload]::Verify($file,(Get-FileHash "$file.pending").Hash).GetAwaiter().GetResult()
    if ([IO.File]::ReadAllText($file) -ne 'valid') { throw 'good download discarded' }
    'PASS staging, hash failure cleanup and promotion'
} finally {
    [IO.File]::Delete($file)
    [IO.File]::Delete("$file.pending")
}
