# 生成 src/SignalBridge/TimeZoneNames.cs：网页桥 C# 版判断“时区是否有效”用的名单。
# Node 版用 new Intl.DateTimeFormat('zh-CN', {timeZone}) 判断（大小写不敏感，含 PRC、US/Pacific 这类旧别名）。
# 不同版本的 Windows ICU 和 Node 的主名称列表都会漏掉部分别名，补入已核实的兼容名称与 UTC，
# 只留下 Node 认可的。时区数据更新后（CI 的对照测试会报出差异）重新运行：
#   ./tools/Update-SignalTimeZones.ps1 -Node <node.exe>
param([string]$Node = 'node')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class IcuZoneList {
  [DllImport("icu.dll", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr ucal_openTimeZones(ref int status);
  [DllImport("icu.dll", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr uenum_unext(IntPtr e, out int len, ref int status);
  [DllImport("icu.dll", CallingConvention=CallingConvention.Cdecl)] static extern void uenum_close(IntPtr e);
  public static List<string> All() { var r=new List<string>(); int st=0; IntPtr e=ucal_openTimeZones(ref st); if (st>0) throw new Exception("icu "+st);
    try { while(true){ int len; IntPtr p=uenum_unext(e,out len,ref st); if(p==IntPtr.Zero) break; r.Add(Marshal.PtrToStringUni(p,len)); } } finally { uenum_close(e); } return r; }
}
'@
$temp = Join-Path ([IO.Path]::GetTempPath()) ('bt-tz-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    [IO.File]::WriteAllLines((Join-Path $temp 'icu.txt'), [string[]][IcuZoneList]::All())
    $script = @'
const fs=require('fs');
const ok=z=>{try{new Intl.DateTimeFormat('zh-CN',{timeZone:z});return true}catch{return false}};
const icu=fs.readFileSync(process.argv[2],'utf8').split(/\r?\n/).filter(Boolean);
const aliases=['Asia/Kashgar','Europe/Kiev','Europe/Kyiv','Pacific/Enderbury','Pacific/Kanton'];
const names=[...new Set(['UTC',...aliases,...icu,...Intl.supportedValuesOf('timeZone')])].filter(ok).sort();
fs.writeFileSync(process.argv[3],JSON.stringify({names,node:process.version,icu:process.versions.icu,tz:process.versions.tz}));
'@
    [IO.File]::WriteAllText((Join-Path $temp 'gen.cjs'), $script)
    & $Node (Join-Path $temp 'gen.cjs') (Join-Path $temp 'icu.txt') (Join-Path $temp 'out.json')
    if ($LASTEXITCODE) { throw 'node failed' }
    $out = Get-Content -Raw (Join-Path $temp 'out.json') | ConvertFrom-Json
    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add('// 由 tools/Update-SignalTimeZones.ps1 生成，不要手改。')
    $lines.Add("// Node $($out.node)，ICU $($out.icu)，时区数据 $($out.tz)；共 $($out.names.Count) 个（大小写不敏感比较）。")
    $lines.Add('namespace BeyondShell.SignalBridge;')
    $lines.Add('')
    $lines.Add('internal static partial class TimeZoneNames')
    $lines.Add('{')
    $lines.Add('    static readonly string[] Names =')
    $lines.Add('    {')
    for ($i = 0; $i -lt $out.names.Count; $i += 4) {
        $chunk = $out.names[$i..([Math]::Min($i + 3, $out.names.Count - 1))] | ForEach-Object { '"' + $_ + '"' }
        $lines.Add('        ' + ($chunk -join ', ') + ',')
    }
    $lines.Add('    };')
    $lines.Add('}')
    $target = Join-Path $PSScriptRoot '..\src\SignalBridge\TimeZoneNames.cs'
    [IO.File]::WriteAllText($target, ($lines -join "`n") + "`n", (New-Object Text.UTF8Encoding $false))
    "wrote $($out.names.Count) names -> $target"
} finally { Remove-Item -LiteralPath $temp -Recurse -Force }
