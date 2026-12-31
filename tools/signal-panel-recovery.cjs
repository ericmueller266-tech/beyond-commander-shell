'use strict';
const replaceOnce = require('./signal-panel-replace.cjs');

module.exports = function transform(s) {
if (!s.includes('BT_ACCOUNT_RECOVERY_V2')) {
  // 旧面板仍可被升级回退启用。仅当账号表和副本同时不存在时才按首次使用处理。
  const start = s.indexOf('        if (-not (Test-Path -LiteralPath $path))',s.indexOf('    function Read-JsonList($path)'));
  const end = s.indexOf("        $why = ''",start);
  if (start < 0 || end < start || !s.slice(start,end).includes('Restore-Accounts $good')) throw Error('Unexpected account recovery');
  s = replaceOnce(s, s.slice(start,end),`        # BT_ACCOUNT_RECOVERY_V2
        if (-not (Test-Path -LiteralPath $path)) {
            if ($path -ne $ConfigPath -or -not (Test-Path -LiteralPath ($ConfigPath + '.last-good'))) { return @() }
            $good = Read-LastGoodAccounts
            if ($null -eq $good) { throw 'accounts.json 缺失且副本不可用，已保留原有资料。' }
            Restore-Accounts $good
            return @($good)
        }
        $raw = [IO.File]::ReadAllText($path)
`);
  s = replaceOnce(s, '        if ($why) {\n            $leaf = Split-Path -Leaf $path',String.raw`        if (!$why -and $path -ne $RuntimePath -and $raw -notmatch '^\s*\[\s*\]\s*$') {
            $rows = @($data)
            if ($rows.Count -eq 1 -and $rows[0] -is [array]) { $rows = @($rows[0]) }
            if ($null -eq $data) { $why = '账号列表格式无效' }
            foreach ($row in $rows) {
                if (!($row.name -is [string]) -or !($row.name.Trim()) -or
                    ($path -eq $ConfigPath -and (!($row.dataDir -is [string]) -or !($row.dataDir.Trim())))) { $why = '账号列表格式无效' }
            }
        }
        if ($why) {
            $leaf = Split-Path -Leaf $path`);
  s = replaceOnce(s, "                try { Copy-Item -LiteralPath $path -Destination $broken -Force } catch {}",
    "                $broken += '-' + [guid]::NewGuid().ToString('N')\n                Copy-Item -LiteralPath $path -Destination $broken -ErrorAction Stop");
  s = replaceOnce(s, '    # accounts.json 的完好副本：每次保存账号时一起写。只在每个账号的数据目录都在\n    # 当前数据目录下时才用（迁移存储位置后旧副本里的路径已经不对，不能拿来恢复）。',
    '    # 托管账号必须对应当前数据目录，导入账号需保留原资料。身份重复或已移除时停止恢复。');
  s = replaceOnce(s, '            $list = @($raw | ConvertFrom-Json)',String.raw`            if ($raw -match '^\s*null\s*$') { return $null }
            $occupied = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            foreach ($old in @(Read-JsonList (Join-Path (Split-Path -Parent $ConfigPath) 'deleted-accounts.json'))) { [void]$occupied.Add($old.name) }
            $list = @($raw | ConvertFrom-Json)`);
  s = replaceOnce(s, '                if (-not $a -or -not $a.name -or -not $a.dataDir) { return $null }',
    "                if (!($a.name -is [string]) -or $a.name -cnotmatch '^Account[0-9]+$' -or !$occupied.Add($a.name) -or !($a.dataDir -is [string]) -or !$a.dataDir.Trim()) { return $null }");
  s = replaceOnce(s, '                if (-not $dir.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { return $null }',
    '                if ($dir -ne (Join-Path $base $a.name)) { return $null }');
  s = replaceOnce(s, '    function Save-Accounts($items) {',`    function Save-Accounts($items) {
        foreach ($row in $items) {
            if (!($row.name -is [string]) -or !$row.name.Trim() -or !($row.dataDir -is [string]) -or !$row.dataDir.Trim()) { throw '账号列表格式无效，原文件已保留。' }
        }`);
}
// 同一个编号会打开同一份跟进和备注。结构完整的冲突主表不能被较旧的副本自动替换。
if (!s.includes('function Assert-AccountPorts(')) {
  const save = '    function Save-Accounts($items) {';
  s = replaceOnce(s, save, `    function Assert-AccountPorts($accounts) {
        $entries = @($accounts)
        if ($entries.Count -eq 1 -and $entries[0] -is [array]) { $entries = @($entries[0]) }
        foreach ($field in 'cdpPort','webPort') {
            $used = [Collections.Generic.HashSet[int]]::new()
            foreach ($entry in $entries) {
                $number = [int]$entry.$field
                if ($number -gt 0 -and !$used.Add($number)) { throw '账号资料编号或网页端口重复，已暂停使用。请核对账号配置。' }
            }
        }
        # 清理会递归处理目录，必须在停账号之前核对全部资料的归属。
        $dirs = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach ($entry in $entries) {
            if (!$entry.dataDir) { throw '账号资料目录无效，已暂停使用。' }
            $dir = [IO.Path]::GetFullPath([string]$entry.dataDir).TrimEnd([IO.Path]::DirectorySeparatorChar)
            if (!$dirs.Add($dir)) { throw '账号资料目录重复，已暂停使用。' }
        }
        foreach ($dir in $dirs) {
            $parent = [IO.Path]::GetDirectoryName($dir)
            while ($parent) {
                if ($dirs.Contains($parent.TrimEnd([IO.Path]::DirectorySeparatorChar))) { throw '账号资料目录互相包含，已暂停使用。' }
                $parent = [IO.Path]::GetDirectoryName($parent)
            }
        }
    }
` + save + '\n        Assert-AccountPorts $items');
  const fail = "        if ($why) {\n            $leaf = Split-Path -Leaf $path";
  s = replaceOnce(s, fail, '        if (!$why -and $path -eq $ConfigPath) { Assert-AccountPorts $data }\n' + fail);
  const read = '            $list = @($raw | ConvertFrom-Json)';
  s = replaceOnce(s, read, read + '\n            Assert-AccountPorts $list');
}
return s;
};
