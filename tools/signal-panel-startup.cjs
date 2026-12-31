'use strict';
const fs = require('node:fs');
const path = require('node:path');
const replaceOnce = require('./signal-panel-replace.cjs');

module.exports = function transform(s, expected) {
if (!s.includes('function Repair-BundledNode(')) {
  const helper = fs.readFileSync(path.join(__dirname, '../installer/SignalNodeRepair.ps1'), 'utf8').trimEnd();
  s = replaceOnce(s, '    function Test-NodeCandidate([string]$candidate)', helper + '\n    function Invoke-NodeVersion([string]$candidate, [int]$timeoutMs)');
  s = replaceOnce(s, '$process.WaitForExit(5000)', '$process.WaitForExit($timeoutMs)');
  s = replaceOnce(s, "throw '版本检测超时'", "throw [TimeoutException]::new('Node.js 版本检测超时（' + $timeoutMs + ' ms）')");
  s = replaceOnce(s, "throw ('无法运行，退出码 ' + $process.ExitCode)", "throw ('无法运行，退出码 ' + $process.ExitCode + ' ' + ([string]$stderr.GetAwaiter().GetResult()).Trim())");
  const a = s.indexOf('            if (-not (Test-Path -LiteralPath $candidate -PathType Leaf))');
  const b = s.indexOf('                $version = Test-NodeCandidate', a);
  if (a < 0 || b < 0 || !s.slice(a,b).includes(expected)) throw Error('Unexpected Node selection logic');
  s = s.slice(0,a) + '            try {\n                if ($candidate -eq $bundledNode) { Repair-BundledNode $candidate }\n                elseif (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }\n' + s.slice(b);
  s = s.replaceAll('$ver = & $node -v', '$ver = $script:nodeVersion');
  s = s.replace(/(if \(-not \$node\) \{[^\n]*?)(?:'([^'\n]+)')/g, (_, head, reason) => head + "('" + reason + " ' + $script:nodeDiagnostic)");
}
// Patch upgrades from a panel that already has Node recovery, too.
if (!s.includes('function Wait-ExistingSignal(')) {
  const helper = fs.readFileSync(path.join(__dirname, '../installer/SignalStartup.ps1'), 'utf8').trimEnd().replace(/\r\n/g, '\n');
  const start = '    function Start-One($account) {';
  s = replaceOnce(s, start, helper + '\n' + start);
  const a = s.indexOf('        if ($nativeRunning) {\n', s.indexOf(start));
  const b = s.indexOf('            if (Get-NetTCPConnection -LocalPort (As-Int $account.webPort)', a);
  const old = s.slice(a, b);
  const stop = old.split('\n').find(line => line.includes('Stop-BridgeProcess $row'));
  if (a < 0 || b <= a || !stop || !old.includes('没有开放调试端口') || !old.includes('$native.ProcessId')) throw Error('Unexpected existing Signal startup');
  s = replaceOnce(s, old, '        if ($nativeRunning) {\n            $signalPid = Wait-ExistingSignal $account $signal\n' + stop + '\n');
}
if (!s.includes('function Start-DesktopAccount(')) {
  const a = s.indexOf('            New-Item -ItemType Directory -Force -Path $account.dataDir | Out-Null');
  const b = s.indexOf('            $signalPid = $sig.Id', a);
  const launch = s.slice(a,b);
  if (a < 0 || b <= a || !launch.includes('ConvertTo-ProxyUrl') || !launch.includes('Start-Process -FilePath $signal')) throw Error('Unexpected native start');
  s = replaceOnce(s, launch + '            $signalPid = $sig.Id', '            $signalPid = Start-OfficialClient $account $signal');
  const start = '    function Start-One($account) {';
  const desktop = fs.readFileSync(path.join(__dirname, '../installer/SignalDesktopStart.ps1'), 'utf8').trimEnd().replace(/\r\n/g, '\n');
  const args = launch.split('            $proxyVars = ')[0];
  if (!args.includes('ConvertTo-ProxyUrl') || args === launch) throw Error('Unexpected Signal proxy setup');
  s = replaceOnce(s, start, desktop.replace('        # NATIVE_ARGUMENTS', () => args.trimEnd().replace(/^    /gm, '')) + '\n' + start);
  s = replaceOnce(s, '    function New-Account($workspace = $null)', '    function New-Account($workspace = $null, [switch]$DesktopOnly)');
  s = replaceOnce(s, "showWindow = $false; note = ''; autoStart = $true", "showWindow = $false; note = ''; autoStart = (-not $DesktopOnly)");
  // Once the official client is ready, a bridge failure must not close it.
  s = replaceOnce(s, '        $psi.FileName = $node\n        $psi.Arguments = (Quote-WindowsArgument (Join-Path $Work \'src\\server.js\'))',
       '        $startedSignal = $false\n        $psi.FileName = $node\n        $psi.Arguments = (Quote-WindowsArgument (Join-Path $Work \'src\\server.js\'))');
  s = replaceOnce(s, '            try { Update-Runtime $account.name $null } catch {}\n            if ($startedSignal', `            try {
                if ($signalPid -gt 0 -and !$startedSignal) {
                    Update-Runtime $account.name ([pscustomobject]@{ name=$account.name; signalPid=$signalPid; bridgePid=0 })
                } elseif ($startedSignal) { Update-Runtime $account.name $null }
            } catch {}
            if ($startedSignal`);
  const state = "            if ($path -eq '/api/state' -and $req.HttpMethod -eq 'GET')";
  s = replaceOnce(s, state, `            if ($path -eq '/api/desktop-state' -and $req.HttpMethod -eq 'GET') {
                Send-Json $res (Get-DesktopView)
                continue
            }
            if ($path -eq '/api/desktop-account' -and $req.HttpMethod -eq 'POST') {
                $newName = New-Account -DesktopOnly
                $view = Get-DesktopView
                $view | Add-Member -NotePropertyName addedAccountName -NotePropertyValue $newName
                Send-Json $res $view
                continue
            }
            if ($path -eq '/api/desktop-start' -and $req.HttpMethod -eq 'POST') {
                try { $reply = Start-DesktopAccount (Read-Body $req) }
                catch { $reply = @{ error = $_.Exception.Message } }
                Send-Json $res $reply
                continue
            }
` + state);
}
return s;
};
