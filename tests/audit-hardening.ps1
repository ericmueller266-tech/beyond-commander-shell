$ErrorActionPreference = 'Stop'
# No request may reach a replacement account, even when its port changes after launch.
$source = Get-Content "$PSScriptRoot/../installer/Update-RunningBridge.ps1" -Raw -Encoding UTF8
$helper = $source.IndexOf('function Get-ResumeAccount(')
$resume = $source.IndexOf('function Resume {',$helper)
. ([scriptblock]::Create($source.Substring($helper,$resume-$helper)))
$start = $source.IndexOf('    $verified = @(foreach ($name in $saved.accounts)', $resume)
$end = $source.IndexOf('    [IO.File]::Delete($journal)', $start)
$launch = [scriptblock]::Create($source.Substring($start,$end-$start))
$profileRow = @{name='Account1';dataDir='D:\Fixture';cdpPort=9001;webPort=8001}
$saved = @{accounts=@('Account1');profiles=@($profileRow)}
$state = @{accounts=@($profileRow.Clone());bridgeVersion='old'}
function Send-Panel($route,$body) {
    if ($body.expectedProfile.webPort -ne 8001) { throw 'missing launch profile' }
    $script:started = $route
}
function Get-State {
    if ($script:started -ne '/api/start') { throw 'state fetched before start' }
    $script:reads++
    $next = $profileRow.Clone()
    $next.webPort = $port
    @{accounts=@($next);bridgeVersion='new'}
}
function Invoke-RestMethod([switch]$UseBasicParsing,$Uri,$MaximumRedirection,$TimeoutSec) {
    if ($Uri -match ':0/') { $script:zeroProbe=$true; throw 'invalid port' }
    $script:probe=$Uri
    @{build='new'}
}
function Start-Sleep { throw 'unexpected retry' }
foreach ($port in 0,8002,8001) {
    $script:reads = 0
    $script:probe = $script:started = $null
    $blocked = $false
    try { & $launch } catch {
        if ($_.Exception.Message -notlike '无法确认升级前的 Signal 账号资料*') { throw }
        $blocked = $true
    }
    if ($zeroProbe -or $reads -ne 1 -or $blocked -ne ($port -ne 8001)) { throw "unexpected decision for $port" }
    if ($blocked -and $probe) { throw "probed replacement $probe" }
    if (!$blocked -and $probe -ne 'http://127.0.0.1:8001/api/build') { throw "wrong probe $probe" }
}
'PASS verified bridge port, zero and reassigned port rejected'

# Run the production hash/promotion block on small fixtures.
$core = Get-Content "$PSScriptRoot/../src/Core/Core.LocalModel.cs" -Raw -Encoding UTF8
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
