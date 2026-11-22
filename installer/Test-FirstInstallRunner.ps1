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
    $password = ConvertTo-SecureString (([guid]::NewGuid().ToString('N'))+'aB9!') -AsPlainText -Force
    $user = New-LocalUser $name -Password $password
    $group = Get-LocalGroup -SID 'S-1-5-32-545'
    if (!(Get-LocalGroupMember $group | Where-Object SID -eq $user.SID)) { Add-LocalGroupMember $group -Member $user }
    & icacls $root /grant ("*" + $user.SID.Value + ':(OI)(CI)M') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Test folder ACL failed' }
    $verify = if ($env:BEYOND_TEST_LICENSE) { ' -VerifyActivation' } else { '' }
    $script = "try { & '$root\Test-FirstInstall.ps1' -Installer '$root\BeyondCommander-Setup.exe'$verify | Out-File '$root\result.txt'; exit 0 } catch { `$_ | Out-File '$root\error.txt'; exit 1 }"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $service = Get-Service seclogon
    if ($service.StartType -eq 'Disabled') { Set-Service seclogon -StartupType Manual }
    if ($service.Status -ne 'Running') { Start-Service seclogon }
    $credential = [pscredential]::new("$env:COMPUTERNAME\$name", $password)
    $verifyArg = if ($env:BEYOND_TEST_LICENSE) { '-VerifyActivation' } else { $null }
    $args = @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$encoded)
    $child = Start-Process -FilePath (Get-Command pwsh.exe).Source -Credential $credential -LoadUserProfile -WorkingDirectory $root -WindowStyle Hidden -ArgumentList $args -PassThru
    if (!$child.WaitForExit(360000)) { throw 'Timed out waiting for standard user installer test' }
    if (Test-Path "$root\error.txt") { Get-Content "$root\error.txt"; throw 'Fresh profile smoke test failed' }
    if ($env:BEYOND_TEST_LICENSE) {
        if ($child.ExitCode -ne 0 -or !(Select-String -LiteralPath "$root\result.txt" -Pattern 'PASS activated main window and WebView2 process' -Quiet)) { throw "Activated first-install test incomplete ($($child.ExitCode))" }
    } elseif ($child.ExitCode -ne 0 -or !(Select-String -LiteralPath "$root\result.txt" -Pattern 'PASS per-user offline setup and activation dialog' -Quiet)) { throw "Fresh profile test incomplete ($($child.ExitCode))" }
    Get-Content "$root\result.txt"
} finally {
    if ($child -and !$child.HasExited) { try { $child.Kill() } catch {} }
    if ($user) { try { Remove-LocalUser -SID $user.SID -ErrorAction SilentlyContinue } catch {} }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
