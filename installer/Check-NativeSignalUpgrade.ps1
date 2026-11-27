param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $Directory 'Beyond Signal Preview.exe'
if (@(Get-Process -Name 'Beyond Signal Preview' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $exe }).Count) { exit 1 }
# Request delete access without deleting or changing any file. Open handles that
# deny FILE_SHARE_DELETE will block Inno's replacement, even for a writable .pak.
Add-Type @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class NativeSignalUpgrade {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern SafeFileHandle CreateFile(string path, uint access,
        uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
}
'@
foreach ($file in [IO.Directory]::EnumerateFiles($Directory, '*', [IO.SearchOption]::AllDirectories)) {
    $handle = [NativeSignalUpgrade]::CreateFile($file, 0x10000, 7, [IntPtr]::Zero, 3, 0, [IntPtr]::Zero)
    try {
        if ($handle.IsInvalid) { throw "Cannot replace $file (Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))" }
    } finally { $handle.Dispose() }
}
