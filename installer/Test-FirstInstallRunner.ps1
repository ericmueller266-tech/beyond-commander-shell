$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Requires a disposable GitHub-hosted Windows runner.' }
$name = 'BeyondSmoke' + ([guid]::NewGuid().ToString('N').Substring(0,8))
$root = Join-Path $env:PUBLIC $name
$user = $null
$child = $null
try {
    $null = New-Item -Type Directory $root
    Copy-Item out/BeyondCommander-Setup.exe $root
    Copy-Item (Join-Path $PSScriptRoot 'Test-FirstInstall.ps1') $root
    # 只比较 Inno Setup 实际分发的文件。卸载器由安装过程生成，新版语音脚本来自 installer。
    $files = @{}
    $stage = (Resolve-Path 'stage').Path
    foreach ($file in Get-ChildItem -LiteralPath $stage -File -Recurse) {
        $rel = [IO.Path]::GetRelativePath($stage, $file.FullName)
        if ($rel -match '^Signal-web\\(update-and-check\.ps1$|更新并检查\.bat$|install-voice-runtime\.ps1$|bundled\\(node|repair|prerequisites)\\)') { continue }
        $files[$rel] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
    foreach ($scriptName in 'Restore-Previous.ps1','Update-RunningBridge.ps1','install-voice-runtime.ps1') {
        $dir = if ($scriptName -eq 'install-voice-runtime.ps1') { 'Signal-web' } else { 'uninstall' }
        $files["$dir\$scriptName"] = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $scriptName) -Algorithm SHA256).Hash
    }
    $files | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'expected-files.json') -Encoding utf8
    $password = ConvertTo-SecureString (([guid]::NewGuid().ToString('N'))+'aB9!') -AsPlainText -Force
    $user = New-LocalUser $name -Password $password
    $group = Get-LocalGroup -SID 'S-1-5-32-545'
    if (!(Get-LocalGroupMember $group | Where-Object SID -eq $user.SID)) { Add-LocalGroupMember $group -Member $user }
    & icacls $root /grant ("*" + $user.SID.Value + ':(OI)(CI)M') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Test folder ACL failed' }
    $script = "try { & '$root\Test-FirstInstall.ps1' -Installer '$root\BeyondCommander-Setup.exe' -DisposableSid '$($user.SID.Value)' | Out-File '$root\result.txt'; exit 0 } catch { `$_ | Out-File '$root\error.txt'; exit 1 }"
    # 备用登录的命令行有长度限制。把路径和临时用户 SID 留在测试目录内。
    $entry = Join-Path $root 'Invoke-FirstInstall.ps1'
    Set-Content -LiteralPath $entry -Value $script -Encoding utf8
    $service = Get-Service seclogon
    if ($service.StartType -eq 'Disabled') { Set-Service seclogon -StartupType Manual }
    if ($service.Status -ne 'Running') { Start-Service seclogon }
    $credential = [pscredential]::new("$env:COMPUTERNAME\$name", $password)
    $args = @('-NoLogo','-NoProfile','-NonInteractive','-File',('"' + $entry + '"'))
    $child = Start-Process -FilePath (Get-Command pwsh.exe).Source -Credential $credential -LoadUserProfile -WorkingDirectory $root -WindowStyle Hidden -ArgumentList $args -PassThru
    if (!$child.WaitForExit(360000)) { throw 'Timed out waiting for standard user installer test' }
    if (Test-Path "$root\error.txt") { Get-Content "$root\error.txt"; throw 'Fresh profile smoke test failed' }
    if ($child.ExitCode -ne 0 -or !(Select-String -LiteralPath "$root\result.txt" -Pattern 'PASS direct first launch with responsive main window and WebView2' -Quiet)) { throw "Fresh profile test incomplete ($($child.ExitCode))" }
    $result = Get-Content "$root\result.txt"
    $result
    if (!($result -contains 'PASS disposable first-launch process tree closed')) { throw 'First-launch teardown was not verified' }
    if (Get-NetTCPConnection -LocalPort 7790 -State Listen -ErrorAction SilentlyContinue) { throw 'Signal panel port still in use after first-launch teardown' }
    $inventory = @($result -match '^PASS installed total=\d+ verified=\d+ extra=\d+ patch=\d+ inject=\d+ ui=\d+ bridge=\d+$')
    if ($inventory.Count -ne 1) { throw 'Missing first-install inventory' }
    Write-Host "::notice title=First install::$($inventory[0])"
} finally {
    if ($child -and !$child.HasExited) { try { $child.Kill() } catch {} }
    if ($user) { try { Remove-LocalUser -SID $user.SID -ErrorAction SilentlyContinue } catch {} }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
