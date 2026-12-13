$ErrorActionPreference = 'Stop'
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
$setup = Start-Process (Resolve-Path out/BeyondCommander-Setup.exe).Path -ArgumentList '/SP- /LANG=chs' -PassThru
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
    $rect = New-Object SetupProbe+Rect
    if (![SetupProbe]::GetWindowRect($h,[ref]$rect)) { throw 'Missing wizard bounds' }
    $bmp = [Drawing.Bitmap]::new(($rect.Right-$rect.Left),($rect.Bottom-$rect.Top))
    $g = [Drawing.Graphics]::FromImage($bmp)
    try {
        $dc = $g.GetHdc()
        try { $ok = [SetupProbe]::PrintWindow($h,$dc,2) } finally { $g.ReleaseHdc($dc) }
        if (!$ok) { throw 'Window capture failed' }
        $bmp.Save((Join-Path $PWD 'wizard.png'),[Drawing.Imaging.ImageFormat]::Png)
    } finally { $g.Dispose(); $bmp.Dispose() }
    $encoded = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PWD 'wizard.png')))
    for ($i=0; $i -lt $encoded.Length; $i+=6000) { Write-Host ('WIZPNG ' + $encoded.Substring($i,[Math]::Min(6000,$encoded.Length-$i))) }
    foreach ($item in '安装向导','01 / 05','选择安装位置','完全免费，不收取任何费用','超越3','欢迎反馈','恕不提供售后服务') {
        if (!$captions.Contains($item)) { throw "Missing visible installer text $item" }
        Write-Host "Verified wizard text $item"
    }
} finally {
    if (!$setup.HasExited) { $setup.Kill($true); $setup.WaitForExit(10000) | Out-Null }
}
