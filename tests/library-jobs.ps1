$ErrorActionPreference='Stop'
$source=Get-Content (Join-Path $PSScriptRoot '../tools/prepare-signal-node.cjs') -Raw -Encoding UTF8
$pump=[regex]::Match($source,'(?ms)^    function Pump-LibraryJobs \{.*?^    \}').Value
if (!$pump) { throw 'Missing Pump-LibraryJobs' }
. ([scriptblock]::Create($pump))
function Write-Log($message) {}
function Send-Json($res,$body,$code) { $script:status=$code }
foreach ($mode in 'timeout','start-error','success') {
    $status=$null
    $p=[Diagnostics.Process]::new()
    $p.StartInfo.FileName=if ($mode -eq 'start-error') { Join-Path $env:TEMP ([guid]::NewGuid().ToString()) } else { 'powershell.exe' }
    $p.StartInfo.Arguments=if ($mode -eq 'success') { '-NoProfile -Command "Write-Output ''{\"ok\":true}''"' } else { '-NoProfile -Command "Start-Sleep 10"' }
    $p.StartInfo.UseShellExecute=$false
    $p.StartInfo.CreateNoWindow=$true
    $p.StartInfo.RedirectStandardInput=$true
    $p.StartInfo.RedirectStandardOutput=$true
    $p.StartInfo.RedirectStandardError=$true
    $job=@{process=$p;res=$null;stdout=$null;deadline=$null;bytes=[byte[]]@()}
    $script:libraryQueue=@($job)
    Pump-LibraryJobs
    if ($mode -eq 'timeout') {
        $job.deadline=$null
        Pump-LibraryJobs
        if (!$job.deadline -or $p.HasExited -or !$libraryQueue.Count) { throw 'Pending process released early' }
        $job.deadline=[datetime]::UtcNow.AddSeconds(-1)
    } elseif ($mode -eq 'success' -and $libraryQueue.Count) {
        if (!$p.WaitForExit(5000)) { $p.Kill(); throw 'Fixture timeout' }
    }
    Pump-LibraryJobs
    if ($libraryQueue.Count -or (($status -eq 500) -ne ($mode -ne 'success'))) { throw "Unexpected job outcome: $mode $status" }
    Write-Output "PASS library job $mode"
}
