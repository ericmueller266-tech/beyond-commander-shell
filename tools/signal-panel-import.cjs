'use strict';
const fs = require('node:fs');
const path = require('node:path');
const replaceOnce = require('./signal-panel-replace.cjs');

module.exports = function transform(s, dir) {
// 导入其他方式多开的 Signal（BT_IMPORT_ACCOUNT_V1），见 installer/SignalImport.ps1
if (!s.includes('BT_IMPORT_ACCOUNT_V1')) {
  const originalMatch = s.match(/^        \$pattern = .*--user-data-dir=.*\n        return \[Regex\]::IsMatch\(\[string\]\$p\.CommandLine, \$pattern\)/m);
  if (!originalMatch) throw Error('Unexpected Signal profile matcher');
  s = replaceOnce(s, originalMatch[0], String.raw`        $line = [string]$p.CommandLine
        if ([regex]::Matches($line,'(?i)--user-data-dir').Count -ne 1) { return $false }
        $dirPattern = [Regex]::Escape($dataDir)
        $pattern = '(?i)(?:^|\s)(?:"--user-data-dir=' + $dirPattern + '"|--user-data-dir(?:=|\s+)(?:"' + $dirPattern + '"|' + $dirPattern + '))(?=\s|$)'
        return [Regex]::IsMatch($line, $pattern)`);
  const helper = fs.readFileSync(path.join(__dirname, '../installer/SignalImport.ps1'), 'utf8').trimEnd().replace(/\r\n/g, '\n');
  s = replaceOnce(s, '    function New-Account($workspace = $null, [switch]$DesktopOnly) {',
       helper + '\n    function New-Account($workspace = $null, [switch]$DesktopOnly, [string]$ExistingDir = \'\') {');
  s = replaceOnce(s, '        $dir = Join-Path $DataRoot "Account$n"\n        New-Item -ItemType Directory -Force -Path $dir | Out-Null\n',
       '        $dir = Join-Path $DataRoot "Account$n"\n        if ($ExistingDir) { $dir = $ExistingDir } else { New-Item -ItemType Directory -Force -Path $dir | Out-Null }\n');
  s = replaceOnce(s, "        if ($workspace) { $created | Add-Member -NotePropertyName btWorkspace -NotePropertyValue $workspace }\n",
       "        if ($workspace) { $created | Add-Member -NotePropertyName btWorkspace -NotePropertyValue $workspace }\n" +
       "        if ($ExistingDir) { $created.autoStart = $false; $created | Add-Member -NotePropertyName imported -NotePropertyValue $true }\n");
  s = replaceOnce(s, '        $account = $matches[0]\n        $expected = [IO.Path]::GetFullPath((Join-Path $DataRoot $name))\n',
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
  s = replaceOnce(s, "            if ($path -eq '/api/desktop-account' -and $req.HttpMethod -eq 'POST') {",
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
  s = replaceOnce(s, 'while ($used -contains $cdp) { $cdp++ }',
    "while ($cdp -le 65535 -and (($used -contains $cdp) -or (Test-Path -LiteralPath (Join-Path $Root ('lan-data\\' + $cdp))))) { $cdp++ }");
  const check='                if (-not $dir.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { return $null }';
  s = replaceOnce(s, check,`                if ($a.imported -eq $true) {
                    if ($a.name -notmatch '^Account[0-9]+$' -or $dir -ne [string]$a.dataDir -or !(Test-SignalProfileDir $dir)) { return $null }
                    continue
                }
`+check);
}
// 恢复较早的账号表不能把目录里仍有资料的编号分给新账号。旧面板也可能已补过 LAN 检查。
if (!s.includes('function Test-SignalBridgeData(')) {
  const entry = '    function New-Account($workspace = $null, [switch]$DesktopOnly, [string]$ExistingDir = \'\') {';
  s = replaceOnce(s, entry, String.raw`    function Test-SignalBridgeData([int]$number) {
        foreach ($folder in 'lan-data','signalwebapp-main\contacts-v1','signalwebapp-main\notes-v2','translation-vault','transcription-data\results') {
            if (Test-Path -LiteralPath (Join-Path $Root "$folder\$number") -ErrorAction Stop) { return $true }
        }
        return $false
    }
` + entry);
  s = replaceOnce(s, "while ($cdp -le 65535 -and (($used -contains $cdp) -or (Test-Path -LiteralPath (Join-Path $Root ('lan-data\\' + $cdp))))) { $cdp++ }",
       "while ($cdp -le 65535 -and (($used -contains $cdp) -or (Test-SignalBridgeData $cdp))) { $cdp++ }");
}
return s;
};
