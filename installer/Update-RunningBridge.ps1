param(
    [Parameter(Mandatory)][ValidateSet('Prepare','Resume','Rollback','Stop')][string]$Phase,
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
$shellExe = Join-Path (Split-Path -Parent $Directory) '出海指挥舱.exe'
$base = 'http://127.0.0.1:7790'
$session = (Get-Process -Id $PID).SessionId
$settings = Join-Path $env:LOCALAPPDATA 'SignalWebPanel'
$journal = Join-Path $settings 'commander-upgrade.json'
# Windows PowerShell 5.1 的 ConvertFrom-Json 把整个 JSON 数组当成“一个对象”交出来：@(Read-Json runtime.json) 会变成
# 只有一项、这一项又是整个数组。两个以上 Signal 账号开着时，下面按进程号找到的“那一行”其实是所有行，
# 取 bridgeStartedUtc 得到一串值，安装就停在“无法将 System.Object[] 转换为 System.Int64”。这里把数组展开成一行一项。
function Read-Json($file) {
    $value = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($value -is [System.Array]) { foreach ($one in $value) { $one } } else { $value }
}
function Find-Panel {
    $nativeArgs = '^(?:"' + [regex]::Escape($shellExe) + '"|' + [regex]::Escape($shellExe) + ')\s+--signal-panel(?:\s+--skip-auto-start)?\s*$'
    Get-CimInstance Win32_Process -Filter "Name='出海指挥舱.exe' AND SessionId=$session" | Where-Object {
        $_.ExecutablePath -eq $shellExe -and $_.CommandLine -match $nativeArgs
    }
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
    foreach ($item in @(Get-CimInstance Win32_Process -Filter "(Name='node.exe' OR Name='出海指挥舱.exe') AND SessionId=$session")) {
        $isNode = ($item.Name -ieq 'node.exe') -and ($item.CommandLine -match $pattern) -and ($hasPanel -or $item.ExecutablePath -eq $bundled)
        $isNativeBridge = ($item.Name -ieq '出海指挥舱.exe') -and ($item.ExecutablePath -eq $shellExe) -and ($item.CommandLine -match '(?:^|\s)--signal-bridge(?:\s|$)')
        if (!$isNode -and !$isNativeBridge) { continue }
        $row = $rows | Where-Object { $_ -and $_.bridgePid -eq $item.ProcessId } | Select-Object -First 1
        # An unregistered worker is not evidence of an account launch. Never infer
        # ownership from server.js alone. Stop-BundledNode handles this install only.
        if (!$row -or !$row.name) { continue }
        $proc = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if (!$proc) { continue }
        $started = @($row.bridgeStartedUtc)[0]
        if ($started -and [long]$started -ne $item.CreationDate.ToUniversalTime().Ticks) { throw 'Signal 账号刚刚重新启动过，请再试一次。' }
        if ($proc.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssfff') -ne $item.CreationDate.ToUniversalTime().ToString('yyyyMMddHHmmssfff')) { throw 'Signal 账号刚刚重新启动过，请再试一次。' }
        [pscustomobject]@{ Process=$proc; Name=[string]$row.name }
    }
}
# 升级前：先接管这个文件夹里正在运行的 Signal 账号面板和 Signal 网页端，记下在运行的账号，装完再打开。
# 以前这个文件夹里没有 SignalPanel.ps1 就直接跳过（以为没装过）。可卸载完它们还在后台跑着（文件删了，进程还在），
# 重装时网页端一直占着 bundled\node\node.exe，安装停在“DeleteFile failed; code 5 拒绝访问”。现在照样找、照样停。
function Prepare {
    $existing = @(Find-Panel)
    if ($existing.Count -gt 1) { throw '有好几个 Signal 账号面板正在启动，请稍等一会儿再试。' }
    $before = $null
    if ($existing.Count) {
        $deadline = [DateTime]::UtcNow.AddSeconds(45)
        do {
            $before = Get-State
            if (!@($before.pending | Where-Object { $_ }).Count -and !@($before.accounts | Where-Object starting).Count) { break }
            Start-Sleep -Milliseconds 900
        } while ([DateTime]::UtcNow -lt $deadline)
        if (!$before.storageRoot -or !$before.panelBuild -or !($before.PSObject.Properties.Name -contains 'accounts')) { throw '认不出正在运行的 Signal 账号面板。请先在电脑右下角托盘里退出 Signal 账号面板，再重新安装。' }
        if (@($before.pending | Where-Object { $_ }).Count -or @($before.accounts | Where-Object starting).Count) { throw '有 Signal 账号正在启动，请等它启动完再重试。' }
        $root = $before.storageRoot
    } else {
        # 只在这里已经装着面板时才查端口（全新安装 / 卸载后重装时不拦：那时 7790 上的是别处的程序，跟这次安装无关）
        if ((Test-Path -LiteralPath $panel) -and (Get-NetTCPConnection -LocalPort 7790 -State Listen -ErrorAction SilentlyContinue)) { throw 'Signal 账号面板要用的 7790 端口被别的程序占着（可能是装在别的位置的指挥舱）。请先退出它，再重新安装。' }
        $root = Join-Path $env:USERPROFILE 'signalwebapp'
        $pointer = Join-Path $settings 'storage-location.json'
        if (Test-Path -LiteralPath $pointer) { $root = (Read-Json $pointer).root }
    }
    $nodes = @(Find-Nodes $root ($existing.Count -eq 1))
    if (!$existing.Count -and !$nodes.Count) { Stop-BundledNode; return }
    if (Test-Path -LiteralPath (Join-Path $settings 'storage-location.json.migration-lock')) { throw 'Signal 账号资料正在搬到新位置，请等搬完再安装。' }
    $names = @(@($before.accounts | Where-Object running | ForEach-Object name) + @($nodes | ForEach-Object Name) + @($saved.accounts) | Where-Object { $_ } | Sort-Object -Unique)
    # Keep just the identity fields. A retry must not rebind an interrupted
    # restore to a different profile that later appeared under the same name.
    $rows = $before.accounts
    $config = Join-Path $root 'accounts.json'
    if (!$existing.Count -and (Test-Path -LiteralPath $config -PathType Leaf)) { $rows = @(Read-Json $config) }
    $profiles = @(foreach ($name in $names) {
        $matchesForName = @($rows | Where-Object { $_.name -ceq $name })
        if ($saved.accounts -ccontains $name) {
            $prior = @($saved.profiles | Where-Object { $_.name -ceq $name })
            if ($prior.Count -eq 1) { $matchesForName = $prior }
            elseif ($matchesForName.Count -ne 1 -or !$matchesForName[0].running) { continue }
        }
        if ($matchesForName.Count -ne 1) { continue }
        $row = $matchesForName[0]
        [pscustomobject]@{name=$name; dataDir=$row.dataDir; cdpPort=$row.cdpPort; webPort=$row.webPort}
    })
    $record = @{ directory=$Directory; accounts=$names; profiles=$profiles; nativePanel=($existing.Count -eq 1 -and $existing[0].ExecutablePath -eq $shellExe) }
    [void][IO.Directory]::CreateDirectory($settings)
    $tmp = $journal + '.tmp'
    [IO.File]::WriteAllText($tmp, ($record | ConvertTo-Json -Depth 4 -Compress))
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
    Stop-BundledNode
}
# 面板和各账号的网页端都停了以后，还在用这个文件夹里 bundled\node\node.exe 的（面板留下的辅助进程等）也停掉：
# 不然这个文件替换不了，安装停在“DeleteFile failed; code 5”。只认这个文件夹里的 node.exe，别处的 Node.js 不碰
function Stop-BundledNode {
    $bundled = Join-Path $Directory 'bundled\node\node.exe'
    foreach ($item in @(Get-CimInstance Win32_Process -Filter "(Name='node.exe' OR Name='出海指挥舱.exe') AND SessionId=$session")) {
        $isBundledNode = ($item.Name -ieq 'node.exe') -and ($item.ExecutablePath -eq $bundled)
        $isNativeBridge = ($item.Name -ieq '出海指挥舱.exe') -and ($item.ExecutablePath -eq $shellExe) -and ($item.CommandLine -match '(?:^|\s)--signal-bridge(?:\s|$)')
        if (!$isBundledNode -and !$isNativeBridge) { continue }
        $proc = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if (!$proc -or $proc.HasExited) { continue }
        if ($proc.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssfff') -ne $item.CreationDate.ToUniversalTime().ToString('yyyyMMddHHmmssfff')) { continue }
        if ($isBundledNode -and $proc.Path -ne $bundled) { continue }
        if ($isNativeBridge -and $proc.Path -ne $shellExe) { continue }
        try { $proc.Kill() } catch { if (!$proc.HasExited) { throw } }
        if (!$proc.WaitForExit(8000)) { throw '指挥舱自带的网页服务没有及时退出，请重试。' }
    }
}
function Get-ResumeAccount($state, $name) {
    $prior = @($saved.profiles | Where-Object { $_.name -ceq $name })
    $current = @($state.accounts | Where-Object { $_.name -ceq $name })
    if (!$name -or $prior.Count -ne 1 -or $current.Count -ne 1 -or
        !$prior[0].dataDir -or $prior[0].dataDir -cne $current[0].dataDir -or
        [int]$prior[0].cdpPort -le 0 -or [int]$prior[0].cdpPort -ne [int]$current[0].cdpPort -or
        [int]$prior[0].webPort -le 0 -or [int]$prior[0].webPort -ne [int]$current[0].webPort) {
        throw '无法确认升级前的 Signal 账号资料，已暂停自动恢复。请在账号面板核对后重试。'
    }
    return $current[0]
}
function Resume {
    if (!$saved) { return }
    $archive = Join-Path $Directory 'signalwebapp-main.zip'
    $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    $nativePanel = ($Phase -eq 'Resume' -or $saved.nativePanel) -and (Test-Path -LiteralPath (Join-Path $Directory 'panel-cs1.flag')) -and (Test-Path -LiteralPath $shellExe)
    $expectedPanel = if ($nativePanel) { $shellExe } else { $panel }
    $panelHash = (Get-FileHash -LiteralPath $expectedPanel -Algorithm SHA256).Hash
    $existing = @(Find-Panel)
    if (!$existing.Count -and $nativePanel) {
        $process = Start-Process -FilePath $shellExe -ArgumentList '--signal-panel --skip-auto-start' -WorkingDirectory $Directory -WindowStyle Hidden -PassThru
    } elseif (!$existing.Count) {
        $process = Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-STA -NoProfile -ExecutionPolicy RemoteSigned -File "'+$panel+'" -SkipAutoStart') -WorkingDirectory $Directory -WindowStyle Hidden -PassThru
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
    if (!$nativePanel -and $state.nodeOk -eq $false) { throw '旧版 Signal 面板缺少 Node.js，无法恢复账号。' }
    $stamp = Join-Path $state.storageRoot 'signalwebapp-main\.bridge-stamp'
    if (!(Test-Path -LiteralPath $stamp) -or [IO.File]::ReadAllText($stamp).Trim() -ne $hash) { throw '正在运行的 Signal 网页端和这次安装的文件对不上。' }
    # Check the whole list before issuing the first launch request.
    $verified = @(foreach ($name in $saved.accounts) { Get-ResumeAccount $state $name })
    foreach ($account in $verified) {
        if (!$account.running -and !$account.starting) {
            $expected = @{name=$account.name; dataDir=$account.dataDir; cdpPort=$account.cdpPort; webPort=$account.webPort}
            Send-Panel '/api/start' @{name=$account.name; expectedProfile=$expected}
        }
    }
    foreach ($name in $saved.accounts) {
        $deadline = [DateTime]::UtcNow.AddSeconds(90)
        do {
            $state = Get-State
            $account = Get-ResumeAccount $state $name
            $build = $null
            if ([int]$account.webPort -le 0) { Start-Sleep -Milliseconds 500; continue }
            try { $build = Invoke-RestMethod -UseBasicParsing ('http://127.0.0.1:' + [int]$account.webPort + '/api/build') -MaximumRedirection 0 -TimeoutSec 2 } catch { $build = $null }
            if ($state.bridgeVersion -and $build.build -eq $state.bridgeVersion) { break }
            Start-Sleep -Milliseconds 500
        } while ([DateTime]::UtcNow -lt $deadline)
        if (!$build -or $build.build -ne $state.bridgeVersion) { throw 'Signal 账号已经在重新启动，但还没换上新版网页端，可以再等一会儿重试。' }
    }
    [IO.File]::Delete($journal)
}
# 卸载：先停掉这个文件夹里的 Signal 账号面板和 Signal 网页端，卸载才删得掉它们占着的文件（以前卸载后它们还在后台跑，
# bundled\node\node.exe 删不掉，重装时报“DeleteFile failed; code 5”）。尽力而为：哪一步不行就直接结束进程，不拦卸载。
function Stop-All {
    foreach ($item in @(Find-Panel)) {
        $old = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if (!$old) { continue }
        # 先请它正常退出（只在 7790 端口确实是它在听时才发，不能把别处的面板关掉）
        $listening = @(Get-NetTCPConnection -LocalPort 7790 -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $old.Id }).Count
        if ($listening) { try { Send-Panel '/api/exit' @{} } catch {} }
        if (!$old.WaitForExit($(if ($listening) { 15000 } else { 0 }))) { try { $old.Kill() } catch {}; [void]$old.WaitForExit(5000) }
    }
    Stop-BundledNode
}
try {
    if ($Phase -eq 'Stop') { Stop-All; exit 0 }
    $saved = if (Test-Path -LiteralPath $journal) { Read-Json $journal }
    if ($saved -and $saved.directory -ne $Directory) { throw '装在别的位置的指挥舱正在更新 Signal 账号面板，请等它装完再试。' }
    if ($Phase -eq 'Prepare') { Prepare } else { Resume }
    exit 0
} catch {
    [IO.File]::WriteAllText($ErrorFile,$_.Exception.Message,(New-Object Text.UTF8Encoding($true)))
    exit 1
}
