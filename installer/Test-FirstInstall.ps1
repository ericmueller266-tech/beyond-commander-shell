param([Parameter(Mandatory)][string]$Installer,[string]$DisposableSid)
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
if (!(Test-Path -LiteralPath (Join-Path $dest 'BeyondGuard.dll') -PathType Leaf)) { throw 'Missing asset verification library in installation' }
if (!(Test-Path -LiteralPath $program)) { throw 'Default per-user install location missing.' }
$manifest = Join-Path $PSScriptRoot 'expected-files.json'
if (Test-Path -LiteralPath $manifest -PathType Leaf) {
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
function Assert-CleanInstall {
    foreach ($name in 'license.key','license.key.bak','BeyondLicenseSigner.exe') {
        if (Test-Path -LiteralPath (Join-Path $dest $name)) { throw "Unexpected file on a fresh install: $name" }
    }
}
Assert-CleanInstall
$child = Start-Process -FilePath $program -WorkingDirectory $dest -PassThru
try {
    $expires = (Get-Date).AddSeconds(60)
    do {
        Start-Sleep -Milliseconds 250
        $child.Refresh()
        if ($child.HasExited) { throw "First launch exited $($child.ExitCode)" }
        if ($child.MainWindowTitle -match '激活|授权') { throw 'Retired activation prompt was shown' }
        if ($child.MainWindowTitle -match '^(\(\d+\) )?出海指挥舱$' -and $child.Responding) {
            $web = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe' AND ParentProcessId=$($child.Id)"
            if ($web) {
                Assert-CleanInstall
                Write-Output 'PASS direct first launch with responsive main window and WebView2'
                return
            }
        }
    } while ((Get-Date) -lt $expires)
    throw "Main window and WebView2 did not become ready. Window: $($child.MainWindowTitle)"
} finally {
    # 首次进主界面会启动独立 Signal 面板。它可能在主窗口关闭后才开始监听，
    # 必须在临时用户注销前一并回收，不得按进程名或端口结束其他安装。
    if ($DisposableSid -and $identity.User.Value -eq $DisposableSid -and
        $identity.Name.Split('\')[-1] -match '^BeyondSmoke[0-9a-f]{8}$') {
        if (!$child.HasExited) {
            try { $child.Kill($true) } catch { if (!$child.HasExited) { throw } }
            if (!$child.WaitForExit(10000)) { throw 'First-launch process did not exit' }
        }
        $remaining = @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($program)) -ErrorAction SilentlyContinue |
            Where-Object { $_.Path -eq $program })
        foreach ($item in $remaining) {
            if (!$item.WaitForExit(10000)) { throw 'First-launch helper survived process-tree cleanup' }
        }
        Write-Output 'PASS disposable first-launch process tree closed'
    } elseif (!$child.HasExited) {
        $null = $child.CloseMainWindow()
        if (!$child.WaitForExit(5000)) { $child.Kill() }
    }
}

