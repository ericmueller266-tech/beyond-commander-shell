const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dir = process.argv[2];
const expected = '9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e';
const node = path.join(dir, 'bundled/node/node.exe');
if (crypto.createHash('sha256').update(fs.readFileSync(node)).digest('hex') !== expected) throw Error('Unexpected bundled Node');
const panel = path.join(dir, 'SignalPanel.ps1');
const original = fs.readFileSync(panel, 'utf8');
let s = original.replace(/\r\n/g, '\n');
function once(from, to) {
  if (s.split(from).length !== 2) throw Error('Unexpected SignalPanel code: ' + from);
  s = s.replace(from, () => to);
}
if (!s.includes('function Repair-BundledNode(')) {
  const helper = fs.readFileSync(path.join(__dirname, '../installer/SignalNodeRepair.ps1'), 'utf8').trimEnd();
  once('    function Test-NodeCandidate([string]$candidate)', helper + '\n    function Invoke-NodeVersion([string]$candidate, [int]$timeoutMs)');
  once('$process.WaitForExit(5000)', '$process.WaitForExit($timeoutMs)');
  once("throw '版本检测超时'", "throw [TimeoutException]::new('Node.js 版本检测超时（' + $timeoutMs + ' ms）')");
  once("throw ('无法运行，退出码 ' + $process.ExitCode)", "throw ('无法运行，退出码 ' + $process.ExitCode + ' ' + ([string]$stderr.GetAwaiter().GetResult()).Trim())");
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
  once(start, helper + '\n' + start);
  const a = s.indexOf('        if ($nativeRunning) {\n', s.indexOf(start));
  const b = s.indexOf('            if (Get-NetTCPConnection -LocalPort (As-Int $account.webPort)', a);
  const old = s.slice(a, b);
  const stop = old.split('\n').find(line => line.includes('Stop-BridgeProcess $row'));
  if (a < 0 || b <= a || !stop || !old.includes('没有开放调试端口') || !old.includes('$native.ProcessId')) throw Error('Unexpected existing Signal startup');
  once(old, '        if ($nativeRunning) {\n            $signalPid = Wait-ExistingSignal $account $signal\n' + stop + '\n');
}
if (!s.includes('function Start-DesktopAccount(')) {
  const a = s.indexOf('            New-Item -ItemType Directory -Force -Path $account.dataDir | Out-Null');
  const b = s.indexOf('            $signalPid = $sig.Id', a);
  const launch = s.slice(a,b);
  if (a < 0 || b <= a || !launch.includes('ConvertTo-ProxyUrl') || !launch.includes('Start-Process -FilePath $signal')) throw Error('Unexpected native start');
  once(launch + '            $signalPid = $sig.Id', '            $signalPid = Start-OfficialClient $account $signal');
  const start = '    function Start-One($account) {';
  const desktop = fs.readFileSync(path.join(__dirname, '../installer/SignalDesktopStart.ps1'), 'utf8').trimEnd().replace(/\r\n/g, '\n');
  const args = launch.split('            $proxyVars = ')[0];
  if (!args.includes('ConvertTo-ProxyUrl') || args === launch) throw Error('Unexpected Signal proxy setup');
  once(start, desktop.replace('        # NATIVE_ARGUMENTS', () => args.trimEnd().replace(/^    /gm, '')) + '\n' + start);
  once('    function New-Account($workspace = $null)', '    function New-Account($workspace = $null, [switch]$DesktopOnly)');
  once("showWindow = $false; note = ''; autoStart = $true", "showWindow = $false; note = ''; autoStart = (-not $DesktopOnly)");
  // Once the official client is ready, a bridge failure must not close it.
  once('        $psi.FileName = $node\n        $psi.Arguments = (Quote-WindowsArgument (Join-Path $Work \'src\\server.js\'))',
       '        $startedSignal = $false\n        $psi.FileName = $node\n        $psi.Arguments = (Quote-WindowsArgument (Join-Path $Work \'src\\server.js\'))');
  once('            try { Update-Runtime $account.name $null } catch {}\n            if ($startedSignal', `            try {
                if ($signalPid -gt 0 -and !$startedSignal) {
                    Update-Runtime $account.name ([pscustomobject]@{ name=$account.name; signalPid=$signalPid; bridgePid=0 })
                } elseif ($startedSignal) { Update-Runtime $account.name $null }
            } catch {}
            if ($startedSignal`);
  const state = "            if ($path -eq '/api/state' -and $req.HttpMethod -eq 'GET')";
  once(state, `            if ($path -eq '/api/desktop-state' -and $req.HttpMethod -eq 'GET') {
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
if (s !== original.replace(/\r\n/g, '\n')) {
  fs.writeFileSync(panel, original.includes('\r\n') ? s.replace(/\n/g, '\r\n') : s);
}
fs.mkdirSync(path.join(dir, 'bundled/repair'), {recursive:true});
fs.copyFileSync(node, path.join(dir, 'bundled/repair/node.bin'));
