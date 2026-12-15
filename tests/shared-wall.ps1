# Verify the production implementation on disposable native windows only.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class GlassTest {
    [DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint key, out byte alpha, out uint flags);
    [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hwnd,int index);
}
'@
$asm=[Reflection.Assembly]::LoadFrom((Resolve-Path ./bin/Release/net8.0-windows/win-x64/BeyondShell.dll))
$core=$asm.GetType('BeyondShell.Core')
$tab=[Activator]::CreateInstance($asm.GetType('BeyondShell.Tab'))
$apply=$core.GetMethod('ApplyGlass',[Reflection.BindingFlags]'NonPublic,Static')
$alpha=$core.GetField('glassAlpha',[Reflection.BindingFlags]'NonPublic,Static')
$hostHandle=$core.GetField('hostHwnd')
$form=[Windows.Forms.Form]::new()
$child=[Windows.Forms.Panel]::new()
$dock=[Windows.Forms.Form]::new()
try {
  $form.Controls.Add($child)
  $dock.Owner=$form
  $hostHandle.SetValue($null,$form.Handle)
  $tab.windowPid=$PID
  function Test-Alpha([int]$value) {
    $alpha.SetValue($null,$value)
    $apply.Invoke($null,@($tab))
    [uint32]$key=0;[byte]$a=0;[uint32]$flags=0
    if(![GlassTest]::GetLayeredWindowAttributes($tab.hwnd,[ref]$key,[ref]$a,[ref]$flags) -or $a -ne $value -or !($flags -band 2)){throw "No alpha on $($tab.type) expected $value got $a"}
  }
  function Test-Clear {
    if([GlassTest]::GetWindowLongW($tab.hwnd,-20) -band 0x80000){throw 'Unexpected layered style'}
  }
  foreach($kind in 'chrome','ads','bit','signalDesktop'){
    $tab.type=$kind
    $tab.hwnd=if($kind -eq 'signalDesktop'){$dock.Handle}else{$child.Handle}
    Test-Clear
    Test-Alpha 209
    Test-Alpha 174
    $alpha.SetValue($null,0)
    $apply.Invoke($null,@($tab))
    Test-Clear
    Write-Output "PASS $kind on / change / off"
  }
  $dock.Owner=$null
  $alpha.SetValue($null,209)
  $apply.Invoke($null,@($tab))
  Test-Clear
  $tab.hwnd=$child.Handle
  $tab.windowPid=0
  $apply.Invoke($null,@($tab))
  Test-Clear
  Write-Output 'PASS released and unverified windows unaffected'
} finally {
  $hostHandle.SetValue($null,[IntPtr]::Zero)
  $dock.Dispose()
  $form.Dispose()
}
