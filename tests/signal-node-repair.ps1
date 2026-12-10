param([Parameter(Mandatory)][string]$PreparedPanel)
$ErrorActionPreference = 'Stop'
$bundle = (Resolve-Path $PreparedPanel).Path
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $bundle 'SignalPanel.ps1'), [ref]$null, [ref]$null)
foreach ($name in 'Repair-BundledNode','Invoke-NodeVersion','Test-NodeCandidate','Find-Node') {
    $fn = $ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name}, $true)
    . ([scriptblock]::Create($fn.Extent.Text))
}
$Here = Join-Path ([IO.Path]::GetTempPath()) ('signal-node-test-' + [Guid]::NewGuid().ToString('N'))
try {
    $repairs = [IO.Directory]::CreateDirectory((Join-Path $Here 'bundled\repair')).FullName
    $backup = Join-Path $repairs 'node.bin'
    Copy-Item (Join-Path $bundle 'bundled\repair\node.bin') $backup
    $target = Join-Path $Here 'bundled\node\node.exe'
    foreach ($case in 'missing','damaged','healthy') {
        if ($case -eq 'damaged') { [IO.File]::WriteAllText($target,'corrupt') }
        $script:nodeSelected = $null
        if ((Find-Node) -ne $target -or $script:nodeVersion -notmatch '^v22\.') { throw "repair failed: $case $script:nodeDiagnostic" }
        if ((& $target -p '6 * 7') -ne '42') { throw 'Recovered node failed to run JS' }
    }
    [IO.File]::WriteAllText($target,'bad')
    [IO.File]::WriteAllText($backup,'bad')
    try { Repair-BundledNode $target; throw 'accepted damaged backup' } catch { if ($_.Exception.Message -notlike '*校验失败*') { throw } }
    if ([IO.File]::ReadAllText($target) -ne 'bad') { throw 'Overwrote target on failed verification' }
    $script:attempts = @()
    function Invoke-NodeVersion($candidate,$timeoutMs) {
        $script:attempts += $timeoutMs
        if ($timeoutMs -eq 5000) { throw [TimeoutException]::new('slow') }
        return 'v22.23.3'
    }
    if ((Test-NodeCandidate 'test') -ne 'v22.23.3' -or ($script:attempts -join ',') -ne '5000,15000') { throw 'timeout retry failed' }
    function Invoke-NodeVersion($candidate,$timeoutMs) { throw [UnauthorizedAccessException]::new('denied') }
    try { Test-NodeCandidate 'test'; throw 'ignored execution failure' } catch [UnauthorizedAccessException] {}
    Write-Output 'PASS missing, damaged, healthy, corrupt backup, timeout retry and execution denial'
} finally {
    if ([IO.Directory]::Exists($Here) -and [IO.Path]::GetDirectoryName($Here).TrimEnd('\') -eq [IO.Path]::GetTempPath().TrimEnd('\') -and [IO.Path]::GetFileName($Here) -match '^signal-node-test-[0-9a-f]{32}$') { [IO.Directory]::Delete($Here,$true) }
}
