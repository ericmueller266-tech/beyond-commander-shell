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
    Log-Line 'Signal media.43 update/check started. No message contents or API keys are collected.'
    $panel = Join-Path $Here 'SignalPanel.ps1'
    $tokens = $null; $parseErrors = $null
    [void][Management.Automation.Language.Parser]::ParseFile($panel,[ref]$tokens,[ref]$parseErrors)
    if ($parseErrors.Count -gt 0) { throw 'The new panel script has syntax errors; update was not started.' }
    $archive = Join-Path $Here 'signalwebapp-main.zip'
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw 'signalwebapp-main.zip is missing next to this script.' }
    # Validate the staged release before asking a running panel to exit.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stage = Join-Path ([IO.Path]::GetTempPath()) ('SignalUpdate_' + [Guid]::NewGuid().ToString('N'))
    [IO.Compression.ZipFile]::ExtractToDirectory($archive,$stage)
    $source = Join-Path $stage 'signalwebapp-main'
    $version = [string]((Get-Content -Raw -Encoding UTF8 (Join-Path $source 'package.json') | ConvertFrom-Json).version)
    if ($version -ne $Expected) { throw ('Unexpected archive version: ' + $version) }
    $node = Join-Path $Here 'bundled\node\node.exe'
    if (-not (Test-Path -LiteralPath $node)) {
        $command = Get-Command node.exe -ErrorAction SilentlyContinue
        if (-not $command) { throw 'Node.js 22 or above is required.' }
        $node = $command.Source
    }
    $validation = & $node (Join-Path $source 'scripts\validate-bundle.mjs') 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'Archive integrity validation failed. Running accounts were not changed.' }
    $check = & $node (Join-Path $source 'src\server.js') --self-test 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'Bridge module self-test failed. Running accounts were not changed.' }
    Log-Line ('Validated archive ' + $version)
    $before = $null
    try { $before = Panel-Get } catch {}
    $restart = @()
    if ($before) {
        if (-not $before.storageRoot -or -not ($before.PSObject.Properties.Name -contains 'accounts')) { throw 'Port 7790 is not the expected Signal panel. No process was stopped.' }
        if (@($before.pending).Count -gt 0) { throw 'Accounts are starting. Wait for them to finish, then run this update again.' }
        $restart = @($before.accounts | Where-Object { $_.running -eq $true } | ForEach-Object { [string]$_.name })
        Log-Line ('Existing panel found; previously running accounts: ' + $restart.Count)
        Panel-Post '/api/exit' @{} | Out-Null
        $stopped = $false
        for ($i=0;$i -lt 60;$i++) {
            Start-Sleep -Milliseconds 250
            try { $null = Invoke-RestMethod -UseBasicParsing -Uri ($Prefix + '/api/state') -TimeoutSec 1 } catch { $stopped=$true;break }
        }
        if (-not $stopped) { throw 'The old panel did not exit. No process was force-killed. Close it from its tray menu and retry.' }
        Start-Sleep -Milliseconds 500
    }
    $powershell = Join-Path $PSHOME 'powershell.exe'
    Start-Process -FilePath $powershell -ArgumentList @('-STA','-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('"' + $panel + '"'),'-SkipAutoStart') -WorkingDirectory $Here | Out-Null
    $after = $null
    for ($i=0;$i -lt 90;$i++) {
        Start-Sleep -Milliseconds 500
        try { $after=Panel-Get;break } catch {}
    }
    if (-not $after) { throw 'The new panel did not become available. Check panel.log in the configured storage directory.' }
    Log-Line ('Panel build: ' + [string]$after.panelBuild + '; installed bridge: ' + [string]$after.bridgeVersion)
    if ($after.panelBuild -ne 'signal-panel-media17' -or $after.bridgeVersion -ne $Expected -or $after.bridgeError) { throw 'The running panel/bridge version check failed. Do not assume the update succeeded; check panel.log.' }
    foreach ($name in $restart) {
        Panel-Post '/api/start' @{name=$name} | Out-Null
    }
    Log-Line ('Queued previously running accounts: ' + $restart.Count)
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
        Log-Line ('Account ' + $name + ' actual bridge media.43: ' + $confirmed)
        if (-not $confirmed) { throw 'An account service has not confirmed the new build. Keep this report and check the panel before sending.' }
    }
    Log-Line 'UPDATE VERIFIED. Refresh each chat with Ctrl+F5. The sidebar must show Signal media.43 and matching frontend/service.'
    Log-Line 'If sending is still unconfirmed, click the sidebar version label to export signal-diagnostic.json.'
    exit 0
} catch {
    Log-Line ('UPDATE NOT VERIFIED: ' + $_.Exception.Message)
    Log-Line 'No account data was removed. Keep this report for diagnosis.'
    exit 1
} finally {
    # Only this run\'s temporary validation directory is removed.
    if ($stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}
