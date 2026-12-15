param([Parameter(Mandatory)][string]$PanelPath,[string]$BackupPath)
$ErrorActionPreference = 'Stop'
$path = (Resolve-Path -LiteralPath $PanelPath).Path
if ([IO.Path]::GetFileName($path) -ne 'SignalPanel.ps1') { throw 'Expected SignalPanel.ps1' }
$encoding = [Text.UTF8Encoding]::new($false,$true)
$bytes = [IO.File]::ReadAllBytes($path)
$bom = $bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191
$offset = if ($bom) { 3 } else { 0 }
$original = $encoding.GetString($bytes,$offset,$bytes.Length-$offset)
$source = $original.Replace("`r`n","`n")
$presenter = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'SignalTrayPresenter.cs')).TrimEnd().Replace("`r`n","`n")
$alreadyPatched=($source.Contains($presenter) -and $source.Contains('[SignalTrayPresenter]::Shutdown()') -and $source.Contains('Badge = [SignalTrayPresenter]::new'))
if ($alreadyPatched -and $source.Contains('Local\BeyondShell.Signal.')) { return }
function Replace-Once([string]$text,[string]$from,[string]$to) {
    $from = $from.Replace("`r`n","`n")
    $to = $to.Replace("`r`n","`n")
    $at = $text.IndexOf($from,[StringComparison]::Ordinal)
    if ($at -lt 0 -or $text.IndexOf($from,$at+$from.Length,[StringComparison]::Ordinal) -ge 0) { throw "Unrecognized tray implementation. No file was changed: $from" }
    return $text.Remove($at,$from.Length).Insert($at,$to)
}
$owned = @'
                # Include attachment changes in the signature even when Signal keeps the same PID.
                $ids = @(foreach ($processId in $ids) {
                    $lease=$null
                    try {
                        $lease=[Threading.EventWaitHandle]::OpenExisting("Local\BeyondShell.Signal.$processId")
                        $processId
                    } catch {} finally { if ($lease) { $lease.Dispose() } }
                })
                $signature = ($ids -join ',') + ';' + ($profiles -join ';')
'@
if (-not $source.Contains('Local\BeyondShell.Signal.')) {
    $source=Replace-Once $source '                $signature = ($ids -join '','') + '';'' + ($profiles -join '';'')' $owned
    $source=Replace-Once $source '                        $live[$name] = $true' '                        if ($ids -notcontains $processId) { continue }
                        $live[$name] = $true'
}
if (-not $alreadyPatched) {
$class = 'public sealed class AccountTrayBadge : Form {'
$source = Replace-Once $source $class ($presenter + "`n`n" + $class)
$refresh = '    public void RefreshPosition() {'
$source = Replace-Once $source $refresh ("    public void ShellChanged() { nextSearch = nextCheck = DateTime.MinValue; }`n    public void HideBadge() { if (Visible) Hide(); }`n" + $refresh)
# 托盘图标本身画编号、读未读数要用这个账号的数据文件夹（日志在里面）
$source = Replace-Once $source 'Badge = [AccountTrayBadge]::new($processId,[string]$number)' 'Badge = [SignalTrayPresenter]::new($processId,[string]$number,[string]$account.dataDir)'
$source = Replace-Once $source '        foreach ($entry in $script:accountTrays.Values) {
            $entry.Badge.RefreshPosition()
        }' ''
$source = Replace-Once $source '$script:trayNextCheck = $now.AddSeconds(4)' '$script:trayNextCheck = if ($script:startWorker) { $now.AddMilliseconds(450) } else { $now.AddSeconds(4) }'
$dispose = 'if ($script:accountTrays) { foreach ($name in @($script:accountTrays.Keys)) { Remove-AccountTray $name } }'
$source = Replace-Once $source $dispose ($dispose + "`n    [SignalTrayPresenter]::Shutdown()")
}
$errors = $null
$null = [Management.Automation.Language.Parser]::ParseInput($source,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
if ($original.Contains("`r`n")) { $source = $source.Replace("`n","`r`n") }
$stage = Join-Path ([IO.Path]::GetDirectoryName($path)) ('SignalPanel.tray-' + [Guid]::NewGuid().ToString('N') + '.tmp')
try {
    [IO.File]::WriteAllText($stage,$source,[Text.UTF8Encoding]::new($bom))
    if ($BackupPath -and [IO.File]::Exists($BackupPath)) { throw 'Backup already exists. No file was changed.' }
    if ((Get-FileHash -LiteralPath $path).Hash -ne [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-','')) { throw 'Signal panel changed while preparing update.' }
    $backup = if ($BackupPath) { [IO.Path]::GetFullPath($BackupPath) } else { [Management.Automation.Language.NullString]::Value }
    [IO.File]::Replace($stage,$path,$backup)
} finally { if ([IO.File]::Exists($stage)) { [IO.File]::Delete($stage) } }
