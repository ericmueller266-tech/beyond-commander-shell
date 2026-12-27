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
# The only target is this test process. Check the message on a hidden synthetic
# window without dispatching WM_ENDSESSION or accessing any user's marker.
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SetupExitProbe {
    [StructLayout(LayoutKind.Sequential)]
    struct Msg {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam, lParam;
        public uint time, x, y, reserved;
    }
    [DllImport("user32.dll")]
    static extern bool PeekMessage(out Msg msg, IntPtr hwnd, uint min, uint max, uint flags);
    public static bool Received(IntPtr hwnd) {
        Msg msg;
        return PeekMessage(out msg, hwnd, 0x16, 0x16, 1) && msg.wParam.ToInt64() == 1 && msg.lParam.ToInt64() == 1;
    }
}
'@
$marker = [IO.Path]::GetTempFileName()
$form = New-Object System.Windows.Forms.Form
try {
    $name = '测试工作台 [A]+ (1).*'
    [IO.File]::WriteAllText($marker, $name)
    $custom = [CommanderSetupWindow]::CustomTitle($marker)
    if (!$custom -or !$custom.IsMatch($name) -or !$custom.IsMatch("(12) $name")) { throw 'Custom host title not recognized' }
    foreach ($title in '测试工作台 AAA 1x', "提示 · $name", "$name · Signal", "$name ") {
        if ($custom.IsMatch($title)) { throw "Unexpected custom title match: $title" }
    }
    $form.Text = "(12) $name"
    $form.FormBorderStyle = 'FixedDialog'
    $null = $form.Handle
    if ([CommanderSetupWindow]::RequestExit($PID, $custom)) { throw 'Dialog should not receive the host exit request' }
    $form.FormBorderStyle = 'Sizable'
    $handle = $form.Handle
    if (![CommanderSetupWindow]::RequestExit($PID, $custom) -or ![SetupExitProbe]::Received($handle)) {
        throw 'Hidden renamed host did not receive the setup save-and-exit message'
    }
    foreach ($bad in '', "a`nb", ('x' * 41)) {
        [IO.File]::WriteAllText($marker, $bad)
        if ([CommanderSetupWindow]::CustomTitle($marker)) { throw 'Invalid marker accepted' }
    }
    Write-Host 'PASS hidden renamed host, unread count, fixed dialog, literal and invalid marker handling'
} finally {
    $form.Dispose()
    [IO.File]::Delete($marker)
}
# Exercise standalone dialog construction with its actual switch parameters.
# Substitute the modal call only, keeping the fixture invisible.
$appearance = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../installer/ShortcutAppearance.ps1'))
$modal = '[void]$form.ShowDialog()'
if (!$appearance.Contains($modal)) { throw 'Could not isolate shortcut dialog' }
$probe = @'
$buttons=@($form.Controls | Where-Object { $_ -is [Windows.Forms.Button] })
if ($buttons.Count -ne 2 -or $buttons.Text -notcontains '恢复默认' -or $buttons.Text -notcontains '选择图片或 ICO') {
    throw 'Shortcut dialog controls missing'
}
'PASS hidden shortcut dialog'
'@
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('shortcut-' + [guid]::NewGuid().ToString('N') + '.ps1')
try {
    [IO.File]::WriteAllText($fixture, $appearance.Replace($modal, $probe), [Text.Encoding]::UTF8)
    if ((& $fixture) -ne 'PASS hidden shortcut dialog') { throw 'Shortcut dialog construction not tested' }
    Write-Host 'PASS hidden shortcut dialog'
} finally {
    [IO.File]::Delete($fixture)
}
if ($fails) { throw "$fails setup window title check(s) failed" }
Write-Host 'ALL PASS'
