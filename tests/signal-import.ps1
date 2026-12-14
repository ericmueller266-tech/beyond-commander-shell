param([string]$PanelPath)
# 导入其他方式多开的 Signal（BT_IMPORT_ACCOUNT_V1）：找得到、导入不复制、从列表移除时不删资料
$ErrorActionPreference='Stop'
$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $PanelPath).Path,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'Test-SignalProcess','Test-SignalProfileDir','Get-SignalArgDir','Find-ExternalProfiles','Import-ExternalAccount','New-Account','Remove-Account') {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if (!$fn) { throw "Missing $name" }
    . ([scriptblock]::Create($fn.Extent.Text))
}
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('bt-import-'+[guid]::NewGuid().ToString('N'))
$env:APPDATA=Join-Path $tmp 'Roaming'
$DataRoot=Join-Path $tmp 'panel\data'; $Root=Join-Path $tmp 'panel'; $PanelPort=7790
$default=Join-Path $env:APPDATA 'Signal'; $other=Join-Path $tmp 'multi open\No2'; $managed=Join-Path $DataRoot 'Account1'; $empty=Join-Path $tmp 'not-signal'
foreach ($d in $default,$other,$managed,$empty) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
foreach ($d in $default,$other,$managed) { Set-Content -LiteralPath (Join-Path $d 'config.json') -Value '{}' }
$script:accounts=@([pscustomobject]@{name='Account1';dataDir=$managed;cdpPort=9223;webPort=7701})
$script:procs=@()
function Get-Accounts { $script:accounts }
function Save-Accounts($items) { $script:accounts=@($items) }
function Read-JsonList($p) { @() }
function As-Int($v) { [int]$v }
function Get-NetTCPConnection { [CmdletBinding()] param($State) @() }
function Get-CimInstance { [CmdletBinding()] param($ClassName,$Filter) $script:procs }
function Stop-One($n) { $script:stopped+=$n }
function Write-Log($m) {}
function Stop-ExternalSignal($d) { $script:closed+=$d; $script:procs=@() }
$script:stopped=@(); $script:closed=@()
try {
    $script:procs=@([pscustomobject]@{Name='Signal.exe';ProcessId=11;CommandLine="`"C:\Signal\Signal.exe`" --user-data-dir=`"$other`""},
                    [pscustomobject]@{Name='Signal.exe';ProcessId=12;CommandLine="`"C:\Signal\Signal.exe`" --user-data-dir=`"$managed`" --remote-debugging-port=0"},
                    [pscustomobject]@{Name='Signal.exe';ProcessId=13;CommandLine="`"C:\Signal\Signal.exe`" --type=renderer --user-data-dir=`"$empty`""})
    $found=@(Find-ExternalProfiles)
    $paths=@($found | ForEach-Object { $_.dataDir })
    if ($paths -notcontains $other) { throw "running multi-open profile not found: $($paths -join ' | ')" }
    if ($paths -notcontains $default) { throw 'default profile not found' }
    if ($paths -contains $managed) { throw 'listed an account the panel already manages' }
    if ($paths -contains $empty) { throw 'listed a folder that is not a Signal profile' }
    if (-not ($found | Where-Object { $_.dataDir -eq $other }).running) { throw 'running state lost' }
    if (-not ($found | Where-Object { $_.dataDir -eq $default }).isDefault) { throw 'default flag lost' }

    $threw=$false; try { $null=Import-ExternalAccount ([pscustomobject]@{dataDir=$other;close=$false}) } catch { $threw=$true }
    if (-not $threw) { throw 'imported a running Signal without consent to close it' }
    $name=Import-ExternalAccount ([pscustomobject]@{dataDir=$other;close=$true})
    if ($script:closed -notcontains $other) { throw 'did not close the running Signal before import' }
    $row=$script:accounts | Where-Object { $_.name -eq $name }
    if (-not $row -or $row.dataDir -ne $other -or $row.imported -ne $true -or $row.autoStart -ne $false) { throw "bad imported row: $($row | ConvertTo-Json -Compress)" }
    if (Test-Path -LiteralPath (Join-Path $DataRoot $name)) { throw 'created a new data folder for an imported account' }
    if (@(Find-ExternalProfiles | Where-Object { $_.dataDir -eq $other }).Count) { throw 'imported profile still offered' }

    Remove-Account $name $name
    if (@($script:accounts | Where-Object { $_.name -eq $name }).Count) { throw 'imported account not removed from list' }
    if (-not (Test-Path -LiteralPath (Join-Path $other 'config.json'))) { throw 'removing an imported account deleted the customer data' }
    'PASS signal import'
} finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
