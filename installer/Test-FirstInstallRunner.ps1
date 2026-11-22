$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Requires a disposable GitHub-hosted Windows runner.' }
$name = 'BeyondSmoke' + ([guid]::NewGuid().ToString('N').Substring(0,8))
$root = Join-Path $env:PUBLIC $name
$null = New-Item -Type Directory $root
Copy-Item out/BeyondCommander-Setup.exe $root
Copy-Item (Join-Path $PSScriptRoot 'Test-FirstInstall.ps1') $root
$password = ConvertTo-SecureString (([guid]::NewGuid().ToString('N'))+'aB9!') -AsPlainText -Force
$user = New-LocalUser $name -Password $password
$group = Get-LocalGroup -SID 'S-1-5-32-545'
try {
    if (!(Get-LocalGroupMember $group | Where-Object SID -eq $user.SID)) { Add-LocalGroupMember $group -Member $user }
    & icacls $root /grant ("*" + $user.SID.Value + ':(OI)(CI)M') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Test folder ACL failed' }
    $script = "try { & '$root\Test-FirstInstall.ps1' -Installer '$root\BeyondCommander-Setup.exe' | Out-File '$root\result.txt'; exit 0 } catch { `$_ | Out-File '$root\error.txt'; exit 1 }"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $action = New-ScheduledTaskAction -Execute (Get-Command pwsh.exe).Source -Argument "-NoProfile -NonInteractive -EncodedCommand $encoded"
    $principal = New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\$name" -LogonType S4U -RunLevel Limited
    Register-ScheduledTask $name -Action $action -Principal $principal | Out-Null
    Start-ScheduledTask $name
    $end = (Get-Date).AddMinutes(6)
    do {
        Start-Sleep 2
        $info = Get-ScheduledTaskInfo $name
        if ($info.LastRunTime.Year -gt 2000 -and (Get-ScheduledTask $name).State -ne 'Running') { break }
    } while ((Get-Date) -lt $end)
    if (Test-Path "$root\error.txt") { Get-Content "$root\error.txt"; throw 'Fresh profile smoke test failed' }
    if ($info.LastTaskResult -ne 0 -or !(Select-String -LiteralPath "$root\result.txt" -Pattern 'PASS per-user' -Quiet)) { throw "Fresh profile test incomplete ($($info.LastTaskResult))" }
    Get-Content "$root\result.txt"
} finally {
    Unregister-ScheduledTask $name -Confirm:$false -ErrorAction SilentlyContinue
    Remove-LocalUser -SID $user.SID
}

