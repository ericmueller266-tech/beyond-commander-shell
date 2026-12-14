param([string]$PanelPath)
$ErrorActionPreference='Stop'
$errors=$null
$tree=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $PanelPath).Path,[ref]$null,[ref]$errors)
if ($errors.Count) { throw $errors[0] }
foreach ($name in 'As-Int','Test-SignalProcess','Get-SignalDebugPort','Clear-SignalDebugPort','Wait-ExistingSignal') {
    $fn=$tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    if (!$fn) { throw "Missing $name" }
    . ([scriptblock]::Create($fn.Extent.Text))
}
# Signal 自己挑调试端口：实际端口从账号目录的 DevToolsActivePort 读；连接前核对监听这个端口的就是这个账号的 Signal 主进程
$dir=Join-Path ([IO.Path]::GetTempPath()) ('bt-signal-port-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
function Get-NetTCPConnection($LocalPort,$State) { if ($script:owner -and $LocalPort -eq $script:listen) { [pscustomobject]@{OwningProcess=$script:owner} } }
function Get-CimInstance($class,$Filter) { $script:child; $script:main }
function Test-Url($url) { $script:calls++; $script:probed=$url; return $script:calls -gt 1 }
# 真的睡（“3 秒后还没有带调试端口的 Signal”要靠真实时间判断），但最多睡 $maxSleeps 次
function Start-Sleep($Milliseconds) { if (++$script:sleeps -gt $script:maxSleeps) { throw 'too many retries' }; [Threading.Thread]::Sleep($Milliseconds) }
$maxSleeps=4
try {
    $a=[pscustomobject]@{dataDir=$dir;cdpPort=9223}
    $exe='C:\Signal.exe'
    $main=[pscustomobject]@{Name='Signal.exe';ProcessId=32;ExecutablePath=$exe;CommandLine="Signal.exe --user-data-dir=`"$dir`" --remote-debugging-port=0"}
    $child=$main.PSObject.Copy(); $child.ProcessId=33; $child.CommandLine+=' --type=renderer'
    [IO.File]::WriteAllText((Join-Path $dir 'DevToolsActivePort'), "51234`n/devtools/browser/x")
    $listen=51234; $owner=32; $calls=$sleeps=0
    if ((Wait-ExistingSignal $a $exe) -ne 32 -or $calls -ne 2 -or $probed -notlike '*:51234/*') { throw 'delayed startup / real port' }
    # 端口被别的进程占着（例如渲染进程、别的程序）：不连
    $owner=33; $calls=$sleeps=0
    try { Wait-ExistingSignal $a $exe; throw 'unexpected acceptance' } catch { if ($_.Exception.Message -ne 'too many retries') { throw } }
    if ($calls) { throw 'probed a foreign listener' }
    # 老版本固定端口启动的 Signal 也认（同样会写 DevToolsActivePort）
    $owner=32; $calls=$sleeps=0
    $main.CommandLine=$main.CommandLine.Replace('port=0','port=9223')
    if ((Wait-ExistingSignal $a $exe) -ne 32) { throw 'legacy fixed-port instance' }
    # 从别处打开、没开调试端口的 Signal：直接说清楚
    $main.CommandLine="Signal.exe --user-data-dir=`"$dir`""; $child=$null; $calls=$sleeps=0; $maxSleeps=12
    try { Wait-ExistingSignal $a $exe; throw 'unexpected acceptance' } catch { if ($_.Exception.Message -notlike '*没有开调试端口*') { throw } }
    # 目录前缀不同的另一个账号不算
    $main.CommandLine="Signal.exe --user-data-dir=`"${dir}0`" --remote-debugging-port=0"; $calls=$sleeps=0
    try { Wait-ExistingSignal $a $exe; throw 'unexpected acceptance' } catch { if ($_.Exception.Message -notlike '*主进程已退出*') { throw } }
    # 启动前清掉上次的端口记录
    Clear-SignalDebugPort $a
    if (Test-Path (Join-Path $dir 'DevToolsActivePort')) { throw 'stale port file kept' }
    if ((Get-SignalDebugPort $a) -ne 0) { throw 'port without file' }
} finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
'PASS real port from DevToolsActivePort, foreign listener, legacy fixed port, Signal opened elsewhere, directory prefix, stale file cleared'
