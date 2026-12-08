# 首页「电脑排查」的只读收集脚本（src/Modules/AiScan.cs 里的 Script）：在真的 Windows PowerShell 5.1 里照指挥舱的方式跑一遍。
# 要求：能跑完（最后一行是 end）、每一段标题都在、没有语法错误、不超过 3 分钟、输出大小合理。
$ErrorActionPreference = 'Stop'
$source = Get-Content (Join-Path $PSScriptRoot '../src/Modules/AiScan.cs') -Raw -Encoding UTF8
$m = [regex]::Match($source, 'internal const string Script = """\r?\n([\s\S]*?)\r?\n    """;')
if (-not $m.Success) { throw 'AiScan.Script not found' }
$script = ($m.Groups[1].Value -split '\r?\n' | ForEach-Object { if ($_.StartsWith('    ')) { $_.Substring(4) } else { $_ } }) -join "`n"
if ($script.Length -ge 32000) { throw "Collector script is too long for one environment variable: $($script.Length)" }
$errors = $null
[void][Management.Automation.PSParser]::Tokenize($script, [ref]$errors)
if ($errors.Count) { throw ('Collector script has syntax errors: ' + ($errors | ForEach-Object { $_.Message + ' @' + $_.Token.StartLine }) -join '; ') }
$boot = "Invoke-Expression ([Environment]::GetEnvironmentVariable('BEYOND_AI_SCAN_SCRIPT'))"
$psi = New-Object Diagnostics.ProcessStartInfo (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe')
$psi.Arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($boot))
$psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
$psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [Text.Encoding]::UTF8
$psi.EnvironmentVariables['BEYOND_AI_SCAN_SCRIPT'] = $script
$timer = [Diagnostics.Stopwatch]::StartNew()
$child = [Diagnostics.Process]::Start($psi)
$out = $child.StandardOutput.ReadToEndAsync(); $err = $child.StandardError.ReadToEndAsync()
if (-not $child.WaitForExit(180000)) { $child.Kill(); throw 'Collector took longer than 3 minutes' }
$report = $out.Result.TrimEnd()
Write-Host ("Collector finished in {0:n1}s, {1} characters" -f $timer.Elapsed.TotalSeconds, $report.Length)
if ($err.Result.Trim()) { Write-Host '--- stderr ---'; Write-Host $err.Result.Substring(0, [Math]::Min(3000, $err.Result.Length)) }
$lines = $report -split '\r?\n'
if ($lines[-1] -ne 'end') { Write-Host ($report.Substring([Math]::Max(0, $report.Length - 3000))); throw 'Collector did not reach the end' }
foreach ($section in '## 系统', '## 连接外网的程序', '## 远程控制类软件', '## 开机启动项', '## 计划任务', '## 自动启动的服务', '## 最近 14 天新出现', '## 正在运行但没有有效签名的程序', '## 最近 7 天的安全相关系统记录') {
    if (-not ($lines | Where-Object { $_.StartsWith($section) })) { throw "Missing section: $section" }
}
if ($report -match '读取失败：.*(无法识别|is not recognized|ParserError)') { throw 'A collector command is not available on Windows PowerShell 5.1' }
$recent = $report.Substring($report.IndexOf('## 最近 14 天新出现'))
$recent = $recent.Substring(0, $recent.IndexOf('## 正在运行但没有有效签名的程序'))
foreach ($line in ($recent -split '\r?\n' | Where-Object { $_ -match ' \| ' })) {
    if ($line -notmatch '\.(exe|dll|scr|ps1|vbs|js|bat|cmd|hta|lnk) \| ') { throw "Recent-files section lists a non-program file: $line" }
}
if ($report.Length -gt 400000) { throw "Report too large: $($report.Length)" }
Write-Host ($report.Substring(0, [Math]::Min(4000, $report.Length)))
'PASS AI scan collector runs read-only to the end under Windows PowerShell 5.1'
