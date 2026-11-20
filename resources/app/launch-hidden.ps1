param([Parameter(Mandatory=$true)][string]$Executable)
$ErrorActionPreference = 'Stop'
try {
  $exe = [IO.Path]::GetFullPath($Executable)
  if (-not [IO.File]::Exists($exe) -or [IO.Path]::GetExtension($exe) -ine '.exe') { throw 'Invalid executable' }
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CommanderHiddenLaunch {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct StartupInfo {
    public UInt32 cb; public IntPtr reserved, desktop, title;
    public UInt32 x, y, xSize, ySize, xCount, yCount, fill, flags;
    public UInt16 show, reservedSize; public IntPtr reservedBytes, input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct ProcessInfo { public IntPtr process, thread; public UInt32 pid, tid; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool CreateProcessW(string application, StringBuilder command, IntPtr processAttrs, IntPtr threadAttrs,
    [MarshalAs(UnmanagedType.Bool)] bool inherit, UInt32 flags, IntPtr environment, string cwd, ref StartupInfo startup, out ProcessInfo info);
  [DllImport("kernel32.dll")]
  [return: MarshalAs(UnmanagedType.Bool)] public static extern bool CloseHandle(IntPtr handle);
}
'@
  $si = New-Object CommanderHiddenLaunch+StartupInfo
  $si.cb = [Runtime.InteropServices.Marshal]::SizeOf($si)
  $si.flags = 1 # STARTF_USESHOWWINDOW
  $si.show = 0  # SW_HIDE: initial GUI display state
  $pi = New-Object CommanderHiddenLaunch+ProcessInfo
  $command = New-Object Text.StringBuilder
  [void]$command.Append('"').Append($exe).Append('"')
  $ok = [CommanderHiddenLaunch]::CreateProcessW($exe, $command, [IntPtr]::Zero, [IntPtr]::Zero, $false,
    0x08000000, [IntPtr]::Zero, [IO.Path]::GetDirectoryName($exe), [ref]$si, [ref]$pi)
  if (-not $ok) { throw [ComponentModel.Win32Exception]::new([Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
  try { Write-Output ('{"pid":' + $pi.pid + '}') }
  finally {
    [void][CommanderHiddenLaunch]::CloseHandle($pi.thread)
    [void][CommanderHiddenLaunch]::CloseHandle($pi.process)
  }
} catch { Write-Error $_; exit 1 }
