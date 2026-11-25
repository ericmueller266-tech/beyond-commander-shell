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
        if (!$row -or !$row.name) { throw '有一个 Signal 账号正在启动，请等它启动完再重试。' }
        $proc = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if (!$proc) { continue }
        if ($row.bridgeStartedUtc -and [long]$row.bridgeStartedUtc -ne $item.CreationDate.ToUniversalTime().Ticks) { throw 'Signal 账号刚刚重新启动过，请再试一次。' }
        if ($proc.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssfff') -ne $item.CreationDate.ToUniversalTime().ToString('yyyyMMddHHmmssfff')) { throw 'Signal 账号刚刚重新启动过，请再试一次。' }
        [pscustomobject]@{ Process=$proc; Name=[string]$row.name }
    }
}
function Prepare {
    if (!(Test-Path -LiteralPath $panel)) { return }
    $existing = @(Find-Panel)
    if ($existing.Count -gt 1) { throw '有好几个 Signal 账号面板正在启动，请稍等一会儿再试。' }
    $before = $null
    if ($existing.Count) {
        $before = Get-State
        if (!$before.storageRoot -or !$before.panelBuild -or !($before.PSObject.Properties.Name -contains 'accounts')) { throw '认不出正在运行的 Signal 账号面板。请先在电脑右下角托盘里退出 Signal 账号面板，再重新安装。' }
        if (@($before.pending | Where-Object { $_ }).Count -or @($before.accounts | Where-Object starting).Count) { throw '有 Signal 账号正在启动，请等它启动完再重试。' }
        $root = $before.storageRoot
    } else {
        if (Get-NetTCPConnection -LocalPort 7790 -State Listen -ErrorAction SilentlyContinue) { throw 'Signal 账号面板要用的 7790 端口被别的程序占着（可能是装在别的位置的指挥舱）。请先退出它，再重新安装。' }
        $root = Join-Path $env:USERPROFILE 'signalwebapp'
        $pointer = Join-Path $settings 'storage-location.json'
        if (Test-Path -LiteralPath $pointer) { $root = (Read-Json $pointer).root }
    }
    $nodes = @(Find-Nodes $root ($existing.Count -eq 1))
    if (!$existing.Count -and !$nodes.Count) { return }
    if (Test-Path -LiteralPath (Join-Path $settings 'storage-location.json.migration-lock')) { throw 'Signal 账号资料正在搬到新位置，请等搬完再安装。' }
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
        if (!$old.WaitForExit(20000)) { throw '旧版 Signal 账号面板没有退出，请再试一次。' }
    }
    foreach ($node in $nodes) {
        if (!$node.Process.HasExited) { $node.Process.Kill(); if (!$node.Process.WaitForExit(8000)) { throw '旧版 Signal 网页端还在运行，没能关掉。' } }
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
        if ($process -and $process.HasExited) { throw '新版 Signal 账号面板一打开就退出了。请把 Signal 账号面板的日志（panel.log）发给客服。' }
        try { $state = Get-State } catch { $state = $null }
        if ($state) { break }
        Start-Sleep -Milliseconds 400
    } while ([DateTime]::UtcNow -lt $deadline)
    $legacyRollback = $Phase -eq 'Rollback' -and $process -and !$process.HasExited -and !$state.panelFileHash
    if (!$state -or (!$legacyRollback -and $state.panelFileHash -ne $panelHash) -or !$state.bridgeReady -or $state.bridgeError) { throw ('Signal 账号面板还没准备好。' + $state.bridgeError) }
    $stamp = Join-Path $state.storageRoot 'signalwebapp-main\.bridge-stamp'
    if (!(Test-Path -LiteralPath $stamp) -or [IO.File]::ReadAllText($stamp).Trim() -ne $hash) { throw '正在运行的 Signal 网页端和这次安装的文件对不上。' }
    foreach ($name in $saved.accounts) {
        $account = $state.accounts | Where-Object { $_.name -ceq $name } | Select-Object -First 1
        if (!$account) { throw '要重新打开的 Signal 账号已经不在账号列表里了，请打开 Signal 账号面板看一下。' }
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
        if (!$build -or $build.build -ne $state.bridgeVersion) { throw 'Signal 账号已经在重新启动，但还没换上新版网页端，可以再等一会儿重试。' }
    }
    [IO.File]::Delete($journal)
}
try {
    $saved = if (Test-Path -LiteralPath $journal) { Read-Json $journal }
    if ($saved -and $saved.directory -ne $Directory) { throw '装在别的位置的指挥舱正在更新 Signal 账号面板，请等它装完再试。' }
    if ($Phase -eq 'Prepare') { Prepare } else { Resume }
    exit 0
} catch {
    [IO.File]::WriteAllText($ErrorFile,$_.Exception.Message,(New-Object Text.UTF8Encoding($true)))
    exit 1
}
