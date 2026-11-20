$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'device-policy.json'
$names = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $names.Count) { throw '设备名单文件无效，请重新安装完整补丁。' }
function Normalize-DeviceName([string]$Name) {
    return $Name.Trim().Normalize([Text.NormalizationForm]::FormKC).ToLowerInvariant()
}
$hosts = @([Environment]::MachineName, $env:COMPUTERNAME) | Where-Object { $_ } | ForEach-Object { Normalize-DeviceName $_ }
if (-not $hosts) { throw '无法读取本机设备名。' }
foreach ($name in $names) {
    if (($name -isnot [string]) -or [string]::IsNullOrWhiteSpace($name)) { throw '设备名单文件无效。' }
    if ($hosts -ccontains (Normalize-DeviceName $name)) { return $false }
}
return $true
