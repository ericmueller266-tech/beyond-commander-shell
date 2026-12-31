'use strict';
const fs = require('node:fs');
const path = require('node:path');
const replaceOnce = require('./signal-panel-replace.cjs');

module.exports = function transform(s) {
if (!s.includes('BT_PANEL_ENCODING_V1')) {
  // 旧版 StreamReader 到达文件末尾时可能丢掉半个字符。一次解码完整字节并仅移除开头的一个 BOM。
  const strict = bytes => `([Text.UTF8Encoding]::new($false,$true).GetString(${bytes}) -creplace '^\\uFEFF','')`;
  s = replaceOnce(s, 'Get-Content -Raw -Encoding UTF8 -LiteralPath $StoragePointer | ConvertFrom-Json',
    strict('[IO.File]::ReadAllBytes($StoragePointer)')+' | ConvertFrom-Json # BT_PANEL_ENCODING_V1');
  s = replaceOnce(s, '        $raw = [IO.File]::ReadAllText($path)',
    `        $splitAccount = $false
        if ($path -eq $RuntimePath) { $raw = [IO.File]::ReadAllText($path) }
        else {
            $part = [IO.File]::ReadAllBytes($path)
            try { $raw = ${strict('$part')} }
            catch [Text.DecoderFallbackException] {
                # 只允许没有任何差异的截断前缀进入原有的备份、归属检查和恢复流程。
                $reason = '账号表编码无效，原文件已保留，请检查备份后重试。'
                if ($path -ne $ConfigPath -or !(Test-Path -LiteralPath ($path + '.last-good') -PathType Leaf)) { throw $reason }
                $whole = [IO.File]::ReadAllBytes($path + '.last-good')
                if (!$part.Length -or $part.Length -ge $whole.Length) { throw $reason }
                for ($i = 0; $i -lt $part.Length; $i++) {
                    if ($part[$i] -ne $whole[$i]) { throw $reason }
                }
                $splitAccount = $true
                $raw = ''
            }
        }`);
  s = replaceOnce(s, '        if (!$why -and $path -ne $RuntimePath',
    "        if ($splitAccount) { $why = '账号表在字符中间截断' }\n        if (!$why -and $path -ne $RuntimePath");
  s = replaceOnce(s, 'Get-Content -Raw -Encoding UTF8 -LiteralPath $copy',strict('[IO.File]::ReadAllBytes($copy)'));
}
if(!s.includes('BT_DESKTOP_REFRESH_V2')){
  s = replaceOnce(s, '        Save-Accounts $items\n        return "Account$n"', '        Save-Accounts $items\n        $script:desktopView = $null # BT_DESKTOP_REFRESH_V2\n        return "Account$n"');
  s=s.replaceAll('$view = Get-DesktopView\n', '$view = Get-DesktopView | Select-Object signal,accounts\n');
  s = replaceOnce(s, '        foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c } }',
    fs.readFileSync(path.join(__dirname,'../installer/SignalLocations.ps1'),'utf8').trimEnd());
}
if (!s.includes('BT_NATIVE_STATUS_V1')) {
  const batch = fs.readFileSync(path.join(__dirname, '../installer/SignalStatusBatch.cs'),'utf8').trimEnd().replace(/\r\n/g,'\n');
  const marker = '    function Get-BridgeStatus($account) {';
  s = replaceOnce(s, marker, "    # BT_NATIVE_STATUS_V1\n    if (-not $WorkerAccount -and -not ('BeyondSignalStatusBatch' -as [type])) {\n        try {\n            Add-Type -ReferencedAssemblies System.dll,System.Core.dll,System.Net.Http.dll -TypeDefinition @'\n"+batch+"\n'@\n        } catch { Write-Log 'Status batch unavailable; using sequential checks' }\n    }\n    function Get-BridgeStatus($account, $batch = $null, [int]$row = 0) {");
  const request='            $status = Invoke-RestMethod -Uri "http://127.0.0.1:$($account.webPort)/api/status?light=1" -TimeoutSec 1';
  s = replaceOnce(s, request,'            if ($null -eq $batch) {\n    '+request+'\n            } else {\n                if (!$batch[$row]) { return \'disconnected\' }\n                $status = ConvertFrom-Json -InputObject $batch[$row] -ErrorAction Stop\n            }');
  s = replaceOnce(s, '        foreach ($a in @(Get-Accounts)) {\n            $status = Get-BridgeStatus $a',
    '        $accounts = @(Get-Accounts)\n        $batch = $null\n        if ($accounts.Count -gt 1 -and (\'BeyondSignalStatusBatch\' -as [type])) {\n            try { $batch = [BeyondSignalStatusBatch]::Read([int[]]@(foreach ($entry in $accounts) { [int]$entry.webPort })) }\n            catch { $batch = $null }\n        }\n        $row = 0\n        foreach ($a in $accounts) {\n            $status = Get-BridgeStatus $a $batch $row\n            $row++');
  const exact="        $exact = Join-Path $Here 'signalwebapp-main.zip'\n        if (Test-Path $exact) { return Get-Item $exact }\n";
  s = replaceOnce(s, exact,'');
  s = replaceOnce(s, '    function Find-BridgeZip {\n','    function Find-BridgeZip {\n'+exact);
}
return s;
};
