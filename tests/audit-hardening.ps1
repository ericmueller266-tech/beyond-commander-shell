$ErrorActionPreference = 'Stop'
# Exercise the actual resume block with a reassigned port, without starting Signal.
$source = Get-Content "$PSScriptRoot/../installer/Update-RunningBridge.ps1" -Raw -Encoding UTF8
$start = $source.IndexOf('    foreach ($name in $saved.accounts)')
$end = $source.IndexOf('    [IO.File]::Delete($journal)', $start)
$saved = @{accounts=@('Account1')}
$state = @{accounts=@(@{name='Account1';webPort=8001});bridgeVersion='old'}
function Send-Panel($route,$body) { $script:started = $route }
$script:reads = 0
function Get-State {
    if (++$script:reads -eq 1) { return @{accounts=@(@{name='Account1';webPort=0});bridgeVersion='new'} }
    if ($script:started -ne '/api/start') { throw 'state fetched before start' }
    @{accounts=@(@{name='Account1';webPort=8002});bridgeVersion='new'}
}
function Invoke-RestMethod([switch]$UseBasicParsing,$Uri,$MaximumRedirection,$TimeoutSec) {
    if ($Uri -match ':0/') { $script:zeroProbe=$true; throw 'invalid port' }
    $script:probe=$Uri
    @{build='new'}
}
function Start-Sleep { if ($script:reads -ne 1 -or $script:probe) { throw 'unexpected retry' } }
& ([scriptblock]::Create($source.Substring($start,$end-$start)))
if ($script:zeroProbe -or $reads -ne 2 -or $probe -ne 'http://127.0.0.1:8002/api/build') { throw "wrong probe $probe" }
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
. "$PSScriptRoot/../installer/SignalImport.ps1"
function Find-ExternalProfiles { throw 'unexpected enumeration' }
foreach ($dir in @($null,'   ',"C:\private$([char]0)")) {
    try { Import-ExternalAccount @{dataDir=$dir}; throw 'invalid path accepted' }
    catch { if ($_.Exception.Message -notin @('请选择 Signal 资料文件夹。','Signal 资料文件夹路径无效。')) { throw } }
}
'PASS invalid import paths'
