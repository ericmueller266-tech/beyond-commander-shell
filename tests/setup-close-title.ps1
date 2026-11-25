# 安装包升级时按窗口标题找到指挥舱主窗口、请它保存后退出（installer/Close-CommanderForSetup.ps1）。
# 主窗口标题会变：旧版启动时是“Beyond 出海指挥舱”，有未读消息时是“(3) 出海指挥舱”。这些都要认得；
# 弹窗（“提示 · 出海指挥舱”这类）、激活窗口、Signal 面板不能被当成主窗口。
# 和安装包一样用 Windows PowerShell 5.1 跑：里面的 C# 也要能被它自带的编译器编译。
$ErrorActionPreference = 'Stop'
$script = Get-Content (Join-Path $PSScriptRoot '../installer/Close-CommanderForSetup.ps1') -Raw -Encoding UTF8
$m = [regex]::Match($script, "Add-Type @'\r?\n(.*?)\r?\n'@", 'Singleline')
if (-not $m.Success) { throw 'Close-CommanderForSetup.ps1: Add-Type block not found' }
Add-Type -TypeDefinition $m.Groups[1].Value
$field = [CommanderSetupWindow].GetField('MainTitle', [Reflection.BindingFlags]'NonPublic,Static')
if (-not $field) { throw 'CommanderSetupWindow.MainTitle not found' }
$re = $field.GetValue($null)
$fails = 0
foreach ($t in 'Beyond 出海指挥舱', '出海指挥舱', '(3) 出海指挥舱', '(12) Beyond 出海指挥舱') {
    if ($re.IsMatch($t)) { Write-Host "PASS main window: $t" } else { Write-Host "FAIL should be the main window: $t"; $fails++ }
}
foreach ($t in '提示 · 出海指挥舱', '电脑资源紧张 · 出海指挥舱', '出海指挥舱启动失败', '激活 · 出海指挥舱', '出海指挥舱 · Signal', '出海指挥舱 · 工作台') {
    if ($re.IsMatch($t)) { Write-Host "FAIL not the main window: $t"; $fails++ } else { Write-Host "PASS ignored: $t" }
}
if ($fails) { throw "$fails setup window title check(s) failed" }
Write-Host 'ALL PASS'
