'use strict';
const fs = require('node:fs');
const path = require('node:path');
const replaceOnce = require('./signal-panel-replace.cjs');

module.exports = function transform(s) {
// Signal 自己挑调试端口（BT_DYNAMIC_DEBUG_PORT_V1）：启动前清掉上次的 DevToolsActivePort，用 --remote-debugging-port=0 启动，
// 再从账号目录读实际端口。网页端按这个文件连接、Signal 重启后自己重连；cdpPort 只当账号编号（数据分目录）用。
if (!s.includes('BT_DYNAMIC_DEBUG_PORT_V1')) {
  s = replaceOnce(s, "' --remote-debugging-port=' + $account.cdpPort", "' --remote-debugging-port=0'   # BT_DYNAMIC_DEBUG_PORT_V1");
  s = replaceOnce(s, "        $argLine = '--remote-debugging-address=127.0.0.1", "        Clear-SignalDebugPort $account\n        $argLine = '--remote-debugging-address=127.0.0.1");
  s = replaceOnce(s, "            foreach ($port in @((As-Int $account.webPort), (As-Int $account.cdpPort))) {", "            foreach ($port in @((As-Int $account.webPort))) {");
  s = replaceOnce(s, '                if (Test-Url "http://127.0.0.1:$($account.cdpPort)/json/version") { $up = $true; break }',
       '                $debugPort = Get-SignalDebugPort $account $signalPid\n                if ($debugPort -and (Test-Url "http://127.0.0.1:$debugPort/json/version")) { $up = $true; break }');
  s = replaceOnce(s, "        $psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$account.cdpPort\n",
       "        $psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$account.cdpPort\n        $psi.EnvironmentVariables['SIGNAL_DEVTOOLS_FILE'] = Join-Path ([string]$account.dataDir) 'DevToolsActivePort'\n");
}
// 调试端口可以重选，资料目录编号不能回退到默认账号。
if (!s.includes('账号资料编号无效，请核对后重试。')) {
  const start = '    function Start-One($account) {';
  s = replaceOnce(s, start, start + `
        $storageId = 0
        if (![int]::TryParse([string]$account.cdpPort, [ref]$storageId) -or $storageId -lt 1 -or $storageId -gt 65535) { throw '账号资料编号无效，请核对后重试。' }`);
  s = replaceOnce(s, "$psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$account.cdpPort",
       "$psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$storageId");
}
// 桌面快捷方式（BT_SHORTCUT_DEBUG_PORT_V1）：照旧直接打开官方 Signal 的多开账号，但带上只听本机的调试端口（Signal 自己挑），
// 这样之后打开指挥舱或网页端时能直接接上这个已开着的 Signal，不会报“是从别处打开的”。已有的面板快捷方式只补一次。
if (!s.includes('BT_SHORTCUT_DEBUG_PORT_V1')) {
  s = replaceOnce(s, "            $arguments = '--user-data-dir=' + (Quote-WindowsArgument $dir)\n",
       "            $arguments = '--remote-debugging-address=127.0.0.1 --user-data-dir=' + (Quote-WindowsArgument $dir) + ' --remote-debugging-port=0'   # BT_SHORTCUT_DEBUG_PORT_V1\n");
  s = replaceOnce(s, "    while ($script:listener.IsListening -and -not $script:exitRequested) {\n",
       "    $shortcutMark = Join-Path $script:Root 'shortcut-debug-port.v1'\n" +
       "    if (-not (Test-Path -LiteralPath $shortcutMark)) {\n" +
       "        try {\n" +
       "            $desk = [Environment]::GetFolderPath('DesktopDirectory')\n" +
       "            foreach ($a in @(Get-Accounts)) { if ([string]$a.name -cmatch '^Account[0-9]+$') { try { $null = Save-DesktopShortcut $a $desk -UpdateExisting } catch { Write-Log ('快捷方式更新失败 ' + $a.name + ' ' + $_.Exception.Message) } } }\n" +
       "            Set-Content -LiteralPath $shortcutMark -Value 'ok' -Encoding ASCII\n" +
       "        } catch { Write-Log ('快捷方式更新失败 ' + $_.Exception.Message) }\n" +
       "    }\n" +
       "    while ($script:listener.IsListening -and -not $script:exitRequested) {\n");
}
// 官方 Signal 自动更新后自动恢复（BT_SIGNAL_UPDATE_WATCH_V1），见 installer/SignalUpdateWatch.ps1
if (!s.includes('BT_SIGNAL_UPDATE_WATCH_V1')) {
  const helper = fs.readFileSync(path.join(__dirname, '../installer/SignalUpdateWatch.ps1'), 'utf8').trimEnd().replace(/\r\n/g, '\n');
  const index = fs.readFileSync(path.join(__dirname, '../installer/SignalUpdateIndex.cs'),'utf8').trimEnd().replace(/\r\n/g,'\n');
  const loadIndex = "    if (-not $WorkerAccount -and -not ('BeyondUpdateIndex' -as [type])) {\n        try {\n            Add-Type -TypeDefinition @'\n" + index + "\n'@\n        } catch { Write-Log 'Update index unavailable; using compatibility checks' }\n    }\n";
  s = replaceOnce(s, '    function Update-SignalParking {', loadIndex + helper + '\n    function Update-SignalParking {');
  s = replaceOnce(s, '            Update-SignalParking\n', '            Update-SignalParking\n            Watch-SignalUpdate\n');
}
return s;
};
