# Explicit update operation. Never kills Signal or an arbitrary process.
$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$ReportPath = Join-Path $Here 'signal-update-report.txt'
$Expected = '2.5.5-beyond-media.43'
$Prefix = 'http://127.0.0.1:7790'
$Report = New-Object System.Collections.Generic.List[string]
function Log-Line([string]$Text) {
    $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $Text
    $Report.Add($line)
    Write-Host $line
    [IO.File]::WriteAllLines($ReportPath, $Report.ToArray(), (New-Object Text.UTF8Encoding($true)))
}
function Panel-Get {
    Invoke-RestMethod -UseBasicParsing -Uri ($Prefix + '/api/state') -TimeoutSec 20
}
function Panel-Post([string]$Route, $Body) {
    $json = $Body | ConvertTo-Json -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    $headers = @{Origin=$Prefix;'X-Signal-Panel'='1'}
    $tokenPath = Join-Path $env:LOCALAPPDATA 'SignalWebPanel\panel-token'
    if (Test-Path -LiteralPath $tokenPath) { $headers.Authorization = 'Bearer ' + [IO.File]::ReadAllText($tokenPath).Trim() }
    Invoke-RestMethod -UseBasicParsing -Uri ($Prefix + $Route) -MaximumRedirection 0 -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 20
}
try {
    Log-Line '开始更新并检查 Signal（media.43）。不会读取聊天内容和 API Key。'
    $panel = Join-Path $Here 'SignalPanel.ps1'
    $tokens = $null; $parseErrors = $null
    [void][Management.Automation.Language.Parser]::ParseFile($panel,[ref]$tokens,[ref]$parseErrors)
    if ($parseErrors.Count -gt 0) { throw '新的账号面板文件已损坏，没有开始更新。请重新运行出海指挥舱安装包。' }
    $archive = Join-Path $Here 'signalwebapp-main.zip'
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw '缺少 Signal 网页服务安装包（signalwebapp-main.zip），请重新运行出海指挥舱安装包。' }
    # Validate the staged release before asking a running panel to exit.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stage = Join-Path ([IO.Path]::GetTempPath()) ('SignalUpdate_' + [Guid]::NewGuid().ToString('N'))
    [IO.Compression.ZipFile]::ExtractToDirectory($archive,$stage)
    $source = Join-Path $stage 'signalwebapp-main'
    $version = [string]((Get-Content -Raw -Encoding UTF8 (Join-Path $source 'package.json') | ConvertFrom-Json).version)
    if ($version -ne $Expected) { throw ('Signal 网页服务安装包的版本不对：' + $version + '。请重新运行出海指挥舱安装包。') }
    $node = Join-Path $Here 'bundled\node\node.exe'
    if (-not (Test-Path -LiteralPath $node)) {
        $command = Get-Command node.exe -ErrorAction SilentlyContinue
        if (-not $command) { throw '缺少运行组件（Node.js 22 或更高），请重新运行出海指挥舱安装包。' }
        $node = $command.Source
    }
    $validation = & $node (Join-Path $source 'scripts\validate-bundle.mjs') 2>&1
    if ($LASTEXITCODE -ne 0) { throw '安装包校验没通过，正在运行的账号没有被改动。请重新运行出海指挥舱安装包。' }
    $check = & $node (Join-Path $source 'src\server.js') --self-test 2>&1
    if ($LASTEXITCODE -ne 0) { throw '网页服务自检没通过，正在运行的账号没有被改动。' }
    Log-Line ('安装包校验通过：' + $version)
    $before = $null
    try { $before = Panel-Get } catch {}
    $restart = @()
    if ($before) {
        if (-not $before.storageRoot -or -not ($before.PSObject.Properties.Name -contains 'accounts')) { throw '7790 端口上运行的不是 Signal 账号面板，没有停止任何程序。' }
        if (@($before.pending).Count -gt 0) { throw '有账号正在启动，请等启动完成后再运行一次。' }
        $restart = @($before.accounts | Where-Object { $_.running -eq $true } | ForEach-Object { [string]$_.name })
        Log-Line ('找到正在运行的账号面板，之前在运行的账号：' + $restart.Count + ' 个')
        Panel-Post '/api/exit' @{} | Out-Null
        $stopped = $false
        for ($i=0;$i -lt 60;$i++) {
            Start-Sleep -Milliseconds 250
            try { $null = Invoke-RestMethod -UseBasicParsing -Uri ($Prefix + '/api/state') -TimeoutSec 1 } catch { $stopped=$true;break }
        }
        if (-not $stopped) { throw '旧的账号面板没有退出（没有强制结束任何程序）。请退出出海指挥舱后再试一次。' }
        Start-Sleep -Milliseconds 500
    }
    $powershell = Join-Path $PSHOME 'powershell.exe'
    Start-Process -FilePath $powershell -ArgumentList @('-STA','-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('"' + $panel + '"'),'-SkipAutoStart') -WorkingDirectory $Here | Out-Null
    $after = $null
    for ($i=0;$i -lt 90;$i++) {
        Start-Sleep -Milliseconds 500
        try { $after=Panel-Get;break } catch {}
    }
    if (-not $after) { throw '新的账号面板没有启动成功。请把 Signal 数据目录里的 panel.log 发给客服。' }
    Log-Line ('账号面板版本：' + [string]$after.panelBuild + '；网页服务版本：' + [string]$after.bridgeVersion)
    if ($after.panelBuild -ne 'signal-panel-media17' -or $after.bridgeVersion -ne $Expected -or $after.bridgeError) { throw '版本核对没通过，更新可能没有成功。请把 Signal 数据目录里的 panel.log 发给客服。' }
    foreach ($name in $restart) {
        Panel-Post '/api/start' @{name=$name} | Out-Null
    }
    Log-Line ('已重新启动之前在运行的账号：' + $restart.Count + ' 个')
    # Verify each actual account service, not just package.json on disk.
    foreach ($name in $restart) {
        $account = @($before.accounts | Where-Object { $_.name -ceq $name }) | Select-Object -First 1
        $confirmed = $false
        for ($i=0;$i -lt 60;$i++) {
            try {
                $build = Invoke-RestMethod -UseBasicParsing -Uri ('http://127.0.0.1:' + [int]$account.webPort + '/api/build') -TimeoutSec 2
                if ($build.build -eq $Expected) { $confirmed=$true;break }
            } catch {}
            Start-Sleep -Milliseconds 500
        }
        Log-Line ('账号 ' + $name + ' 已用上新版本：' + $(if ($confirmed) { '是' } else { '否' }))
        if (-not $confirmed) { throw '有账号还没用上新版本。发消息前请先在账号面板里检查，并保留这份报告。' }
    }
    Log-Line '更新已验证：完成。请在每个 Signal 聊天页按 Ctrl+F5 刷新一次，左下角的版本号应显示 Signal media.43。'
    Log-Line '如果发出的消息一直显示“未确认”，点左下角的版本号导出 signal-diagnostic.json，发给客服。'
    exit 0
} catch {
    Log-Line ('更新未验证：' + $_.Exception.Message)
    Log-Line '没有删除任何账号数据。请保留这份报告，发给客服排查。'
    exit 1
} finally {
    # Only this run\'s temporary validation directory is removed.
    if ($stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}
