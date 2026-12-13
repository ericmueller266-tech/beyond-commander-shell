param([switch]$InstallOnRunner)
$ErrorActionPreference = 'Stop'
if ($InstallOnRunner -and ($env:GITHUB_ACTIONS -ne 'true' -or $env:WIZARD_ISOLATED -ne 'yes')) { throw 'Requires an isolated hosted runner' }
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class SetupProbe {
  public delegate bool Callback(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Callback cb, IntPtr arg);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder t, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int m,IntPtr w,IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder buf,int n);
  public static bool Advance(IntPtr h,string expected) {
    bool sent=false;
    EnumChildWindows(h,(c,p)=>{
      if (!IsWindowVisible(c)) return true;
      var b=new StringBuilder(256); IntPtr n;
      GetClassName(c,b,256);
      if(!b.ToString().EndsWith("Button")) return true;
      b.Clear(); SendMessageTimeout(c,13,(IntPtr)256,b,2,500,out n);
      if(!b.ToString().Replace("&","").StartsWith(expected)) return true;
      sent=PostMessage(c,245,IntPtr.Zero,IntPtr.Zero);return false;
    },IntPtr.Zero);
    return sent;
  }
  public static string VisibleText(IntPtr h) {
    StringBuilder all=new StringBuilder();
    EnumChildWindows(h, (c,p) => {
      if(IsWindowVisible(c)) {
        var b=new StringBuilder(512); IntPtr n;
        SendMessageTimeout(c,13,(IntPtr)512,b,2,500,out n);
        all.AppendLine(b.ToString());
      }
      return true;
    },IntPtr.Zero);
    return all.ToString();
  }
}
'@
$options='/SP- /LANG=chs /NORESTART'
if ($InstallOnRunner) { $options += ' /DIR="' + (Join-Path $env:RUNNER_TEMP 'WizardCheck') + '"' }
$setup = Start-Process (Resolve-Path out/BeyondCommander-Setup.exe).Path -ArgumentList $options -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(50)
    do {
        Start-Sleep -Milliseconds 500
        if ($setup.HasExited) { throw "Setup exited before wizard opened" }
        $child = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($setup.Id)" | Where-Object { $_.Name -like '*.tmp' } | Select-Object -First 1
        if (!$child) { continue }
        $win = Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue
        if (!$win -or !$win.MainWindowHandle) { continue }
        $h = $win.MainWindowHandle
        $captions = [SetupProbe]::VisibleText($h)
        if ($captions -match '选择安装位置') { break }
    } while ([DateTime]::UtcNow -lt $deadline)
    if (!$h) { throw 'No interactive installer window' }
    $last = if ($InstallOnRunner) {5} else {3}
    foreach ($page in 1..$last) {
    $file = if ($page -eq 1) {'wizard.png'} else {"wizard$page.png"}
    $title = @('选择安装位置','设置快捷方式','确认安装设置','正在安装出海指挥舱','安装完成')[$page-1]
    if ($page -gt 1) {
        if ($page -lt 4 -and ![SetupProbe]::Advance($h,'下一步')) { throw 'Missing Next button' }
        if ($page -eq 4 -and ![SetupProbe]::Advance($h,'安装')) { throw 'Missing install button' }
        $deadline = [DateTime]::UtcNow.AddSeconds(100)
        do {
            Start-Sleep -Milliseconds 300
            $captions = [SetupProbe]::VisibleText($h)
        } until ($captions.Contains($title) -or [DateTime]::UtcNow -gt $deadline)
    }
    # The title can be visible before the last notice control has painted.
    # Require all captions in one snapshot, never merge reads across pages.
    $required = @('安装向导',"0$page / 05",$title,'完全免费，不收取任何费用','超越3','欢迎反馈','恕不提供售后服务')
    $paintDeadline = [DateTime]::UtcNow.AddSeconds(5)
    while (@($required | Where-Object { !$captions.Contains($_) }).Count -gt 0 -and [DateTime]::UtcNow -lt $paintDeadline) {
        Start-Sleep -Milliseconds 120
        $captions = [SetupProbe]::VisibleText($h)
    }
    $rect = New-Object SetupProbe+Rect
    if (![SetupProbe]::GetWindowRect($h,[ref]$rect)) { throw 'Missing wizard bounds' }
    $bmp = [Drawing.Bitmap]::new(($rect.Right-$rect.Left),($rect.Bottom-$rect.Top))
    $g = [Drawing.Graphics]::FromImage($bmp)
    try {
        $dc = $g.GetHdc()
        try { $ok = [SetupProbe]::PrintWindow($h,$dc,2) } finally { $g.ReleaseHdc($dc) }
        if (!$ok) { throw 'Window capture failed' }
        $bmp.Save((Join-Path $PWD $file),[Drawing.Imaging.ImageFormat]::Png)
    } finally { $g.Dispose(); $bmp.Dispose() }
    $encoded = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PWD $file)))
    for ($i=0; $i -lt $encoded.Length; $i+=6000) { Write-Host ("WIZPNG$page " + $encoded.Substring($i,[Math]::Min(6000,$encoded.Length-$i))) }
    foreach ($item in $required) {
        if (!$captions.Contains($item)) { throw "Missing visible installer text $item" }
        Write-Host "Verified wizard text $item"
    }
    }
} finally {
    if (!$setup.HasExited) { $setup.Kill($true); $setup.WaitForExit(10000) | Out-Null }
}
