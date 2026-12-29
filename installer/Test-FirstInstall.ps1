param([Parameter(Mandatory)][string]$Installer,[switch]$VerifyActivation)
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run under a standard user account.' }
# Secondary logon loads HKCU but can inherit the CI service's environment.
# Rebuild profile paths from the new user's known folders before launching Setup.
if ($env:GITHUB_ACTIONS -eq 'true') {
    $profileKey = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\' + $identity.User.Value
    $profileHome = [Environment]::ExpandEnvironmentVariables((Get-ItemPropertyValue -LiteralPath $profileKey -Name ProfileImagePath))
    if (!(Test-Path -LiteralPath $profileHome -PathType Container)) { throw 'Standard user SID has no loaded profile' }
    $env:USERPROFILE = $profileHome
    $env:USERNAME = $identity.Name.Split('\')[-1]
    $env:USERDOMAIN = $env:COMPUTERNAME
    $env:HOMEDRIVE = [IO.Path]::GetPathRoot($profileHome).TrimEnd('\')
    $env:HOMEPATH = $profileHome.Substring($env:HOMEDRIVE.Length)
    $env:LOCALAPPDATA = Join-Path $profileHome 'AppData\Local'
    $env:APPDATA = Join-Path $profileHome 'AppData\Roaming'
}
$env:TEMP = Join-Path $env:LOCALAPPDATA 'Temp'
$env:TMP = $env:TEMP
$null = New-Item -Path $env:TEMP -ItemType Directory -Force
foreach ($folder in 'DesktopDirectory','Programs') {
    $null = [Environment]::GetFolderPath($folder,[Environment+SpecialFolderOption]::Create)
}
$setupLog = Join-Path $env:TEMP 'BeyondCommander-first-install.log'
$dest = Join-Path $env:LOCALAPPDATA 'Programs\BeyondCommander'
if (Test-Path -LiteralPath $dest) { throw 'First-install test requires a fresh profile.' }
$setup = Start-Process -FilePath $Installer -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-',('/LOG="' + $setupLog + '"') -PassThru -Wait
if ($setup.ExitCode -ne 0) {
    $detail = if (Test-Path -LiteralPath $setupLog) { (Get-Content -LiteralPath $setupLog -Tail 35) -join [Environment]::NewLine } else { 'No setup log created.' }
    throw "Setup exit $($setup.ExitCode). $detail"
}
$program = Join-Path $dest '出海指挥舱.exe'
if (!(Test-Path -LiteralPath (Join-Path $dest 'BeyondGuard.dll') -PathType Leaf)) { throw 'Missing offline guard in installation' }
if (!(Test-Path -LiteralPath $program)) { throw 'Default per-user install location missing.' }
$manifest = Join-Path $PSScriptRoot 'expected-files.json'
if ($env:GITHUB_ACTIONS -eq 'true' -and (Test-Path -LiteralPath $manifest -PathType Leaf)) {
    # 启动前核对，避免把运行时新建的配置误作安装内容。
    $expected = Get-Content -Raw -Encoding utf8 -LiteralPath $manifest | ConvertFrom-Json -AsHashtable
    $verified = $expected.Count
    $inventory = @(Get-ChildItem -LiteralPath $dest -Recurse -File -Force)
    $names = foreach ($item in $inventory) {
        $rel = [IO.Path]::GetRelativePath($dest, $item.FullName)
        if ($expected.ContainsKey($rel)) {
            if ((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -ne $expected[$rel]) {
                throw "Installed bytes differ from staging for $rel"
            }
            $null = $expected.Remove($rel)
        }
        $rel
    }
    if ($expected.Count) { throw "Missing $($expected.Count) installed files" }
    if ($names -match '^Signal-web\\(bundled\\(node|repair|prerequisites)\\|update-and-check\.ps1$|更新并检查\.bat$)') { throw 'Excluded files installed' }
    $patch = @($names -like 'resources\app\patch\*').Count
    $inject = @($names -like 'resources\app\patch\inject\*').Count
    $ui = @($names -like 'resources\app\ui\*').Count
    $bridge = @($names -like 'Signal-web\*').Count
    Write-Output "PASS installed total=$($inventory.Count) verified=$verified extra=$($inventory.Count-$verified) patch=$patch inject=$inject ui=$ui bridge=$bridge"
}
$child = Start-Process -FilePath $program -WorkingDirectory $dest -PassThru
try {
    $expires = (Get-Date).AddSeconds(60)
    do {
        Start-Sleep -Milliseconds 250
        $child.Refresh()
        if ($child.HasExited) { throw "First launch exited $($child.ExitCode)" }
        if ($child.MainWindowTitle -like '*激活*') { break }
    } while ((Get-Date) -lt $expires)
    if ($child.MainWindowTitle -notlike '*激活*') { throw 'Activation dialog did not appear.' }
    Write-Output 'PASS per-user setup and activation dialog'
    if ($VerifyActivation) {
        Write-Output '在测试窗口输入有权使用的授权码，继续验证 WebView2 主界面。'
        $expires = (Get-Date).AddMinutes(5)
        do {
            Start-Sleep -Milliseconds 500
            $child.Refresh()
            if ($child.HasExited) { throw 'Application exited during activation' }
            $log = Join-Path $dest 'commander.log'
            $web = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe' AND ParentProcessId=$($child.Id)"
            if ($child.MainWindowTitle -match '出海指挥舱$' -and $child.Responding -and $web) { Write-Output 'PASS activated main window and WebView2 process'; return }
        } while ((Get-Date) -lt $expires)
        throw 'Activated main window and WebView2 did not become ready.'
    }
} finally {
    if (!$child.HasExited) { $null = $child.CloseMainWindow(); if (!$child.WaitForExit(5000)) { $child.Kill() } }
}

