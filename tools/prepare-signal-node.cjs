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
// Signal 自己挑调试端口（BT_DYNAMIC_DEBUG_PORT_V1）：启动前清掉上次的 DevToolsActivePort，用 --remote-debugging-port=0 启动，
// 再从账号目录读实际端口。网页端按这个文件连接、Signal 重启后自己重连；cdpPort 只当账号编号（数据分目录）用。
if (!s.includes('BT_DYNAMIC_DEBUG_PORT_V1')) {
  once("' --remote-debugging-port=' + $account.cdpPort", "' --remote-debugging-port=0'   # BT_DYNAMIC_DEBUG_PORT_V1");
  once("        $argLine = '--remote-debugging-address=127.0.0.1", "        Clear-SignalDebugPort $account\n        $argLine = '--remote-debugging-address=127.0.0.1");
  once("            foreach ($port in @((As-Int $account.webPort), (As-Int $account.cdpPort))) {", "            foreach ($port in @((As-Int $account.webPort))) {");
  once('                if (Test-Url "http://127.0.0.1:$($account.cdpPort)/json/version") { $up = $true; break }',
       '                $debugPort = Get-SignalDebugPort $account $signalPid\n                if ($debugPort -and (Test-Url "http://127.0.0.1:$debugPort/json/version")) { $up = $true; break }');
  once("        $psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$account.cdpPort\n",
       "        $psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$account.cdpPort\n        $psi.EnvironmentVariables['SIGNAL_DEVTOOLS_FILE'] = Join-Path ([string]$account.dataDir) 'DevToolsActivePort'\n");
}
// 桌面快捷方式（BT_SHORTCUT_DEBUG_PORT_V1）：照旧直接打开官方 Signal 的多开账号，但带上只听本机的调试端口（Signal 自己挑），
// 这样之后打开指挥舱或网页端时能直接接上这个已开着的 Signal，不会报“是从别处打开的”。已有的面板快捷方式只补一次。
if (!s.includes('BT_SHORTCUT_DEBUG_PORT_V1')) {
  once("            $arguments = '--user-data-dir=' + (Quote-WindowsArgument $dir)\n",
       "            $arguments = '--remote-debugging-address=127.0.0.1 --user-data-dir=' + (Quote-WindowsArgument $dir) + ' --remote-debugging-port=0'   # BT_SHORTCUT_DEBUG_PORT_V1\n");
  once("    while ($script:listener.IsListening -and -not $script:exitRequested) {\n",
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
  once('    function Update-SignalParking {', loadIndex + helper + '\n    function Update-SignalParking {');
  once('            Update-SignalParking\n', '            Update-SignalParking\n            Watch-SignalUpdate\n');
}
// 统一通道库：以前面板原地等 node 最多 10 秒，这期间网页端、桌面端的请求全在排队（panel.log 里的“统一库响应超时”和成批的 Close 异常）。
// 现在启动 node 后立即回到主循环，跑完再回复；同一时间只跑一个，后来的排队，保持原来逐个写入的顺序。
if (!s.includes('BT_PANEL_RESPONSIVE_V1')) {
  const a = s.indexOf('        try {\n            [void]$process.Start()\n            $stdout = $process.StandardOutput.ReadToEndAsync()', s.indexOf('function Invoke-BeyondTranslationLibrary('));
  const end = '        } finally { $process.Dispose() }\n    }\n';
  const b = s.indexOf(end, a);
  if (a < 0 || b < 0 || !s.slice(a, b).includes("throw '统一库响应超时，原数据保留'")) throw Error('Unexpected translation library handler');
  s = s.slice(0, a) + `        # BT_PANEL_RESPONSIVE_V1：不在这里等 node，交给主循环
        if ($script:libraryQueue.Count -ge 16) { $process.Dispose(); Send-Json $res @{error='队列已满'} 429; return }
        $script:libraryQueue += ,@{ process = $process; res = $res; bytes = $bytes; stdout = $null; deadline = $null }
        Pump-LibraryJobs
    }
    $script:libraryQueue = @()
    function Pump-LibraryJobs {
        while ($script:libraryQueue.Count) {
            $job = $script:libraryQueue[0]
            $process = $job.process; $res = $job.res
            $waiting = $false
            try {
                if (-not $job.stdout) {
                    $job.deadline = [datetime]::UtcNow.AddSeconds(15)
                    [void]$process.Start()
                    $job.stdout = $process.StandardOutput.ReadToEndAsync()
                    [void]$process.StandardError.ReadToEndAsync()
                    $job.inputTask = $process.StandardInput.BaseStream.WriteAsync($job.bytes, 0, $job.bytes.Length)
                }
                if ($job.inputTask -and $job.inputTask.IsCompleted) {
                    [void]$job.inputTask.GetAwaiter().GetResult()
                    $process.StandardInput.BaseStream.Close()
                    $job.inputTask = $null
                }
                if (-not $process.HasExited) {
                    if ($null -eq $job.deadline) { $job.deadline = [datetime]::UtcNow.AddSeconds(15) }
                    if ([datetime]::UtcNow -lt $job.deadline) { $waiting = $true; return }
                    throw '统一库响应超时，原数据保留'
                }
                $result = ([string]$job.stdout.GetAwaiter().GetResult()) | ConvertFrom-Json
                if ($process.ExitCode -ne 0 -or $null -eq $result) { throw '统一库响应无效，原数据保留' }
                if ($result.ok -eq $true) { Send-Json $res $result.value }
                else {
                    $code = 500
                    if ([int]$result.status -in @(400,409,413,423)) { $code = [int]$result.status }
                    Send-Json $res @{ error = [string]$result.error } $code
                }
            } catch {
                try { if (-not $process.HasExited) { $process.Kill() } } catch {}
                Write-Log $_.Exception.Message
                try { Send-Json $res @{ error = [string]$_.Exception.Message } 500 } catch {}
            } finally {
                if (-not $waiting) { try { $process.Dispose() } catch {} }
            }
            $script:libraryQueue = @($script:libraryQueue | Select-Object -Skip 1)
        }
    }
` + s.slice(b + end.length);
  once('        while (-not $async.IsCompleted -and -not $script:exitRequested) {\n            Update-AccountTrays',
       '        while (-not $async.IsCompleted -and -not $script:exitRequested) {\n            Pump-LibraryJobs\n            Update-AccountTrays');
  const loop = s.match(/^    while \(\$script:listener\.IsListening[^\n]*\n[\s\S]*?^    \}$/m);
  if (!loop) throw Error('Missing panel loop');
  once(loop[0], '    try {\n' + loop[0] + '\n    } finally {\n' +
    '        foreach ($job in $script:libraryQueue) {\n' +
    '            try { if (!$job.process.HasExited) { $job.process.Kill() } } catch {}\n' +
    '            $job.process.Dispose()\n        }\n        $script:libraryQueue = @()\n    }');
}
// 导入其他方式多开的 Signal（BT_IMPORT_ACCOUNT_V1），见 installer/SignalImport.ps1
if (!s.includes('BT_IMPORT_ACCOUNT_V1')) {
  const originalMatch = s.match(/^        \$pattern = .*--user-data-dir=.*\n        return \[Regex\]::IsMatch\(\[string\]\$p\.CommandLine, \$pattern\)/m);
  if (!originalMatch) throw Error('Unexpected Signal profile matcher');
  once(originalMatch[0], String.raw`        $line = [string]$p.CommandLine
        if ([regex]::Matches($line,'(?i)--user-data-dir').Count -ne 1) { return $false }
        $dirPattern = [Regex]::Escape($dataDir)
        $pattern = '(?i)(?:^|\s)(?:"--user-data-dir=' + $dirPattern + '"|--user-data-dir(?:=|\s+)(?:"' + $dirPattern + '"|' + $dirPattern + '))(?=\s|$)'
        return [Regex]::IsMatch($line, $pattern)`);
  const helper = fs.readFileSync(path.join(__dirname, '../installer/SignalImport.ps1'), 'utf8').trimEnd().replace(/\r\n/g, '\n');
  once('    function New-Account($workspace = $null, [switch]$DesktopOnly) {',
       helper + '\n    function New-Account($workspace = $null, [switch]$DesktopOnly, [string]$ExistingDir = \'\') {');
  once('        $dir = Join-Path $DataRoot "Account$n"\n        New-Item -ItemType Directory -Force -Path $dir | Out-Null\n',
       '        $dir = Join-Path $DataRoot "Account$n"\n        if ($ExistingDir) { $dir = $ExistingDir } else { New-Item -ItemType Directory -Force -Path $dir | Out-Null }\n');
  once("        if ($workspace) { $created | Add-Member -NotePropertyName btWorkspace -NotePropertyValue $workspace }\n",
       "        if ($workspace) { $created | Add-Member -NotePropertyName btWorkspace -NotePropertyValue $workspace }\n" +
       "        if ($ExistingDir) { $created.autoStart = $false; $created | Add-Member -NotePropertyName imported -NotePropertyValue $true }\n");
  once('        $account = $matches[0]\n        $expected = [IO.Path]::GetFullPath((Join-Path $DataRoot $name))\n',
       '        $account = $matches[0]\n' +
       '        # 导入的账号：资料是客户原来的文件夹，只移出列表，绝不删除\n' +
       '        if ($account.imported -eq $true) {\n' +
       '            Stop-One $name\n' +
       '            foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name=\'Signal.exe\'" -ErrorAction Stop)) { if (Test-SignalProcess $p $account.dataDir) { throw \'账号进程尚未退出，请稍后重试\' } }\n' +
       '            Save-Accounts @($accounts | Where-Object { $_.name -cne $name })\n' +
       '            Write-Log (\'已从列表移除导入的账号 \' + $name + \'（资料文件夹保留：\' + $account.dataDir + \'）\')\n' +
       '            return\n' +
       '        }\n' +
       '        $expected = [IO.Path]::GetFullPath((Join-Path $DataRoot $name))\n');
  once("            if ($path -eq '/api/desktop-account' -and $req.HttpMethod -eq 'POST') {",
       "            if ($path -eq '/api/desktop-external' -and $req.HttpMethod -eq 'GET') {\n" +
       "                try { Send-Json $res @{ profiles = @(Find-ExternalProfiles) } } catch { Send-Json $res @{ profiles = @(); error = $_.Exception.Message } }\n" +
       "                continue\n" +
       "            }\n" +
       "            if ($path -eq '/api/desktop-import' -and $req.HttpMethod -eq 'POST') {\n" +
       "                try {\n" +
       "                    $newName = Import-ExternalAccount (Read-Body $req)\n" +
       "                    $view = Get-DesktopView\n" +
       "                    $view | Add-Member -NotePropertyName addedAccountName -NotePropertyValue $newName\n" +
       "                    Send-Json $res $view\n" +
       "                } catch { Send-Json $res @{ error = $_.Exception.Message } 400 }\n" +
       "                continue\n" +
       "            }\n" +
       "            if ($path -eq '/api/desktop-account' -and $req.HttpMethod -eq 'POST') {");
  // 迁移存储位置：导入的账号资料不在面板文件夹里，原样保留，不搬
  const mig = path.join(dir, 'storage-migrate.mjs');
  let m = fs.readFileSync(mig, 'utf8').replace(/\r\n/g, '\n');
  if (!m.includes('BT_IMPORT_ACCOUNT_V1')) {
    const a1 = "  for (const a of accounts) {\n    if (!a || typeof a.dataDir !== 'string'";
    const a2 = "    const moved = accounts.map(a => ({ ...a, dataDir: path.join(newData, path.relative(sourceData, path.resolve(a.dataDir))) }));";
    if (m.split(a1).length !== 2 || m.split(a2).length !== 2) throw Error('storage-migrate.mjs changed shape (BT_IMPORT_ACCOUNT_V1)');
    m = m.replace(a1, () => "  for (const a of accounts) {\n    if (a?.imported === true) continue;   // BT_IMPORT_ACCOUNT_V1：导入的账号资料在客户原来的文件夹，不搬\n    if (!a || typeof a.dataDir !== 'string'");
    m = m.replace(a2, () => "    const moved = accounts.map(a => a?.imported === true ? a : ({ ...a, dataDir: path.join(newData, path.relative(sourceData, path.resolve(a.dataDir))) }));");
    fs.writeFileSync(mig, m);
  }
}
// An imported account keeps its original folder on removal. Its old ports
// are still account identities for the local notes and LAN access stores.
if(!s.includes('$retiredImport =')) {
  const save="            Save-Accounts @($accounts | Where-Object { $_.name -cne $name })";
  const a=s.indexOf(save,s.indexOf('if ($account.imported -eq $true)'));
  if(a<0)throw Error('missing imported account removal');
  s=s.slice(0,a)+`            $ledger = Join-Path $Root 'deleted-accounts.json'
            $retiredImport = @(Read-JsonList $ledger)
            if ($retiredImport.name -notcontains $name) {
                $retiredImport += [pscustomobject]@{name=$name;webPort=$account.webPort;cdpPort=$account.cdpPort}
                Write-JsonList $ledger $retiredImport
            }
`+s.slice(a);
  once('while ($used -contains $cdp) { $cdp++ }',
    "while ($cdp -le 65535 -and (($used -contains $cdp) -or (Test-Path -LiteralPath (Join-Path $Root ('lan-data\\' + $cdp))))) { $cdp++ }");
  const check='                if (-not $dir.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { return $null }';
  once(check,`                if ($a.imported -eq $true) {
                    if ($a.name -notmatch '^Account[0-9]+$' -or $dir -ne [string]$a.dataDir -or !(Test-SignalProfileDir $dir)) { return $null }
                    continue
                }
`+check);
}
if(!s.includes('BT_DESKTOP_REFRESH_V2')){
  once('        Save-Accounts $items\n        return "Account$n"', '        Save-Accounts $items\n        $script:desktopView = $null # BT_DESKTOP_REFRESH_V2\n        return "Account$n"');
  s=s.replaceAll('$view = Get-DesktopView\n', '$view = Get-DesktopView | Select-Object signal,accounts\n');
  once('        foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c } }',
    fs.readFileSync(path.join(__dirname,'../installer/SignalLocations.ps1'),'utf8').trimEnd());
}
if (!s.includes('BT_NATIVE_STATUS_V1')) {
  const batch = fs.readFileSync(path.join(__dirname, '../installer/SignalStatusBatch.cs'),'utf8').trimEnd().replace(/\r\n/g,'\n');
  const marker = '    function Get-BridgeStatus($account) {';
  once(marker, "    # BT_NATIVE_STATUS_V1\n    if (-not $WorkerAccount -and -not ('BeyondSignalStatusBatch' -as [type])) {\n        try {\n            Add-Type -ReferencedAssemblies System.dll,System.Core.dll,System.Net.Http.dll -TypeDefinition @'\n"+batch+"\n'@\n        } catch { Write-Log 'Status batch unavailable; using sequential checks' }\n    }\n    function Get-BridgeStatus($account, $batch = $null, [int]$row = 0) {");
  const request='            $status = Invoke-RestMethod -Uri "http://127.0.0.1:$($account.webPort)/api/status?light=1" -TimeoutSec 1';
  once(request,'            if ($null -eq $batch) {\n    '+request+'\n            } else {\n                if (!$batch[$row]) { return \'disconnected\' }\n                $status = ConvertFrom-Json -InputObject $batch[$row] -ErrorAction Stop\n            }');
  once('        foreach ($a in @(Get-Accounts)) {\n            $status = Get-BridgeStatus $a',
    '        $accounts = @(Get-Accounts)\n        $batch = $null\n        if ($accounts.Count -gt 1 -and (\'BeyondSignalStatusBatch\' -as [type])) {\n            try { $batch = [BeyondSignalStatusBatch]::Read([int[]]@(foreach ($entry in $accounts) { [int]$entry.webPort })) }\n            catch { $batch = $null }\n        }\n        $row = 0\n        foreach ($a in $accounts) {\n            $status = Get-BridgeStatus $a $batch $row\n            $row++');
  const exact="        $exact = Join-Path $Here 'signalwebapp-main.zip'\n        if (Test-Path $exact) { return Get-Item $exact }\n";
  once(exact,'');
  once('    function Find-BridgeZip {\n','    function Find-BridgeZip {\n'+exact);
}
if (s !== original.replace(/\r\n/g, '\n')) {
  fs.writeFileSync(panel, original.includes('\r\n') ? s.replace(/\n/g, '\r\n') : s);
}
fs.mkdirSync(path.join(dir, 'bundled/repair'), {recursive:true});
fs.copyFileSync(node, path.join(dir, 'bundled/repair/node.bin'));
