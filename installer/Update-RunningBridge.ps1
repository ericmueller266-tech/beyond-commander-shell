param(
    [Parameter(Mandatory)][ValidateSet('Prepare','Resume','Rollback')][string]$Phase,
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][string]$ErrorFile
)
$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}
$Directory = [IO.Path]::GetFullPath($Directory)
$panel = Join-Path $Directory 'SignalPanel.ps1'
$base = 'http://127.0.0.1:7790'
$session = (Get-Process -Id $PID).SessionId
$settings = Join-Path $env:LOCALAPPDATA 'SignalWebPanel'
$journal = Join-Path $settings 'commander-upgrade.json'
function Read-Json($file) { Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json }
function Find-Panel {
    $pattern = '(?i)\s-file\s+(?:"' + [regex]::Escape($panel) + '"|' + [regex]::Escape($panel) + ')(?:\s+-SkipAutoStart)?\s*$'
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe' AND SessionId=$session" | Where-Object { $_.CommandLine -match $pattern }
}
function Get-State { Invoke-RestMethod -UseBasicParsing "$base/api/state" -TimeoutSec 12 -MaximumRedirection 0 }
function Send-Panel($route,$body) {
    $headers = @{Origin=$base;'X-Signal-Panel'='1'}
    $token = Join-Path $settings 'panel-token'
    if (Test-Path -LiteralPath $token) { $headers.Authorization = 'Bearer ' + [IO.File]::ReadAllText($token).Trim() }
    Invoke-RestMethod -UseBasicParsing ($base+$route) -Method Post -Headers $headers -MaximumRedirection 0 -TimeoutSec 20 -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress))) | Out-Null
}
function Find-Nodes($root,$hasPanel) {
    $scriptPath = Join-Path $root 'signalwebapp-main\src\server.js'
    $pattern = '(?i)\s(?:"' + [regex]::Escape($scriptPath) + '"|' + [regex]::Escape($scriptPath) + ')(?:\s|$)'
    $bundled = Join-Path $Directory 'bundled\node\node.exe'
    $records = Join-Path $root 'runtime.json'
    if (!(Test-Path -LiteralPath $records)) { return }
    $rows = @(Read-Json $records)
    foreach ($item in @(Get-CimInstance Win32_Process -Filter "Name='node.exe' AND SessionId=$session")) {
        if ($item.CommandLine -notmatch $pattern -or (!$hasPanel -and $item.ExecutablePath -ne $bundled)) { continue }
        $row = $rows | Where-Object { $_.bridgePid -eq $item.ProcessId } | Select-Object -First 1
        if (!$row -or !$row.name) { throw '有网页桥正在启动，尚未登记账号，请稍后重试。' }
        $proc = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if (!$proc) { continue }
        if ($row.bridgeStartedUtc -and [long]$row.bridgeStartedUtc -ne $item.CreationDate.ToUniversalTime().Ticks) { throw '网页桥账号进程已变化，请重试。' }
        if ($proc.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssfff') -ne $item.CreationDate.ToUniversalTime().ToString('yyyyMMddHHmmssfff')) { throw '网页桥进程已重启，请重试。' }
        [pscustomobject]@{ Process=$proc; Name=[string]$row.name }
    }
}
function Prepare {
    if (!(Test-Path -LiteralPath $panel)) { return }
    $existing = @(Find-Panel)
    if ($existing.Count -gt 1) { throw '有多个账号面板正在启动，请稍后重试。' }
    $before = $null
    if ($existing.Count) {
        $before = Get-State
        if (!$before.storageRoot -or !$before.panelBuild -or !($before.PSObject.Properties.Name -contains 'accounts')) { throw '无法确认旧账号面板身份。' }
        if (@($before.pending | Where-Object { $_ }).Count -or @($before.accounts | Where-Object starting).Count) { throw '有账号正在启动，请稍后重试。' }
        $root = $before.storageRoot
    } else {
        if (Get-NetTCPConnection -LocalPort 7790 -State Listen -ErrorAction SilentlyContinue) { throw '7790 端口由另一面板或程序占用，无法确认属于本次安装目录。' }
        $root = Join-Path $env:USERPROFILE 'signalwebapp'
        $pointer = Join-Path $settings 'storage-location.json'
        if (Test-Path -LiteralPath $pointer) { $root = (Read-Json $pointer).root }
    }
    $nodes = @(Find-Nodes $root ($existing.Count -eq 1))
    if (!$existing.Count -and !$nodes.Count) { return }
    if (Test-Path -LiteralPath (Join-Path $settings 'storage-location.json.migration-lock')) { throw '账号存储迁移中，请稍后重试。' }
    $names = @(@($before.accounts | Where-Object running | ForEach-Object name) + @($nodes | ForEach-Object Name) + @($saved.accounts) | Where-Object { $_ } | Sort-Object -Unique)
    $record = @{ directory=$Directory; accounts=$names }
    [void][IO.Directory]::CreateDirectory($settings)
    $tmp = $journal + '.tmp'
    [IO.File]::WriteAllText($tmp, ($record | ConvertTo-Json -Compress))
    if ([IO.File]::Exists($journal)) { [IO.File]::Replace($tmp,$journal,($journal+'.bak')); [IO.File]::Delete($journal+'.bak') } else { [IO.File]::Move($tmp,$journal) }
    if ($existing.Count) {
        $old = Get-Process -Id $existing[0].ProcessId
        try { Send-Panel '/api/exit' @{} } catch {
            if ([int]$_.Exception.Response.StatusCode -notin @(401,403,500) -or $old.HasExited) { throw }
            $confirmed = @(Find-Panel)
            if ($confirmed.Count -ne 1 -or $confirmed[0].ProcessId -ne $old.Id -or $confirmed[0].CreationDate -ne $existing[0].CreationDate) { throw }
            $old.Kill()
        }
        if (!$old.WaitForExit(20000)) { throw '旧账号面板未退出，请重试。' }
    }
    foreach ($node in $nodes) {
        if (!$node.Process.HasExited) { $node.Process.Kill(); if (!$node.Process.WaitForExit(8000)) { throw '旧账号网页桥仍在运行。' } }
    }
}
function Resume {
    if (!$saved) { return }
    $archive = Join-Path $Directory 'signalwebapp-main.zip'
    $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    $panelHash = (Get-FileHash -LiteralPath $panel -Algorithm SHA256).Hash
    $existing = @(Find-Panel)
    if (!$existing.Count) {
        $process = Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-STA -NoProfile -ExecutionPolicy Bypass -File "'+$panel+'" -SkipAutoStart') -WorkingDirectory $Directory -WindowStyle Hidden -PassThru
    }
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    do {
        if ($process -and $process.HasExited) { throw '新版账号面板提前退出。请检查网页桥的 panel.log。' }
        try { $state = Get-State } catch { $state = $null }
        if ($state) { break }
        Start-Sleep -Milliseconds 400
    } while ([DateTime]::UtcNow -lt $deadline)
    $legacyRollback = $Phase -eq 'Rollback' -and $process -and !$process.HasExited -and !$state.panelFileHash
    if (!$state -or (!$legacyRollback -and $state.panelFileHash -ne $panelHash) -or !$state.bridgeReady -or $state.bridgeError) { throw ('账号面板或网页桥未就绪。' + $state.bridgeError) }
    $stamp = Join-Path $state.storageRoot 'signalwebapp-main\.bridge-stamp'
    if (!(Test-Path -LiteralPath $stamp) -or [IO.File]::ReadAllText($stamp).Trim() -ne $hash) { throw '运行目录与本次安装的网页桥内容不一致。' }
    foreach ($name in $saved.accounts) {
        $account = $state.accounts | Where-Object { $_.name -ceq $name } | Select-Object -First 1
        if (!$account) { throw '待恢复的账号已不在面板中，请检查账号列表。' }
        if (!$account.running -and !$account.starting) { Send-Panel '/api/start' @{name=$name} }
    }
    foreach ($name in $saved.accounts) {
        $account = $state.accounts | Where-Object { $_.name -ceq $name } | Select-Object -First 1
        $deadline = [DateTime]::UtcNow.AddSeconds(90)
        do {
            try { $build = Invoke-RestMethod -UseBasicParsing ('http://127.0.0.1:' + [int]$account.webPort + '/api/build') -MaximumRedirection 0 -TimeoutSec 2 } catch { $build = $null }
            if ($state.bridgeVersion -and $build.build -eq $state.bridgeVersion) { break }
            Start-Sleep -Milliseconds 500
        } while ([DateTime]::UtcNow -lt $deadline)
        if (!$build -or $build.build -ne $state.bridgeVersion) { throw '账号网页桥尚未报告新版，恢复记录已保留。' }
    }
    [IO.File]::Delete($journal)
}
try {
    $saved = if (Test-Path -LiteralPath $journal) { Read-Json $journal }
    if ($saved -and $saved.directory -ne $Directory) { throw '另一安装目录的账号面板正在更新。' }
    if ($Phase -eq 'Prepare') { Prepare } else { Resume }
    exit 0
} catch {
    [IO.File]::WriteAllText($ErrorFile,$_.Exception.Message,(New-Object Text.UTF8Encoding($true)))
    exit 1
}
