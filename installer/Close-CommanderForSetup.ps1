param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}
Add-Type @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
public static class CommanderSetupWindow {
    private delegate bool Visitor(IntPtr window, IntPtr data);
    [DllImport("user32.dll")]
    private static extern bool EnumWindows(Visitor visitor, IntPtr data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
    // The main window title changes while running: "Beyond 出海指挥舱" (older builds at start),
    // "出海指挥舱", or "(3) 出海指挥舱" while there are unread messages. Prefer the resizable
    // main window over any other window that happens to carry the same title.
    private static readonly Regex MainTitle = new Regex(@"^(\(\d+\) )?(Beyond )?出海指挥舱$");
    // syncCommanderName also changes the live title. Keep literal matching and
    // require WS_THICKFRAME for this case so a dialog cannot stand in for the host.
    public static Regex CustomTitle(string marker) {
        try {
            var info = new FileInfo(marker);
            if (!info.Exists || info.Length > 163) return null;
            string name = File.ReadAllText(marker, new UTF8Encoding(false, true));
            if (name.Length == 0 || name.Length > 40 || name != name.Trim() || Array.Exists(name.ToCharArray(), Char.IsControl)) return null;
            return new Regex(@"^(\(\d+\) )?" + Regex.Escape(name) + @"\z");
        } catch (IOException) { return null; }
          catch (UnauthorizedAccessException) { return null; }
          catch (ArgumentException) { return null; }
    }
    public static bool RequestExit(int pid, Regex customTitle) {
        // Upgrading an older release may still require closing its startup dialog.
        IntPtr main = IntPtr.Zero, other = IntPtr.Zero, activation = IntPtr.Zero;
        EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner != pid) return true;
            var text = new StringBuilder(128);
            GetWindowText(hwnd, text, text.Capacity);
            string title = text.ToString();
            bool sizable = (GetWindowLong(hwnd, -16) & 0x00040000) != 0;
            if (MainTitle.IsMatch(title) || (sizable && customTitle != null && customTitle.IsMatch(title))) {
                if (sizable) { if (main == IntPtr.Zero) main = hwnd; }
                else if (other == IntPtr.Zero) other = hwnd;
            } else if (title == "激活 · 出海指挥舱" && activation == IntPtr.Zero) {
                activation = hwnd;
            }
            return true;
        }, IntPtr.Zero);
        if (main == IntPtr.Zero) main = other;
        if (main != IntPtr.Zero) return PostMessage(main, 0x16, new IntPtr(1), new IntPtr(1));
        if (activation != IntPtr.Zero) return PostMessage(activation, 0x10, IntPtr.Zero, IntPtr.Zero);
        return false;
    }
}
'@
$session = (Get-Process -Id $PID).SessionId
$helperPids = @{}
foreach ($p in @(Get-CimInstance Win32_Process -Filter "SessionId=$session" -ErrorAction SilentlyContinue)) {
    if ($p.ExecutablePath -ieq $Executable -and $p.CommandLine -match '(?:^|\s)--(?:signal-panel|signal-bridge|guard|extract-speech)(?:\s|$)') {
        $helperPids[[int]$p.ProcessId] = $true
    }
}
$targets = @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Executable)) -ErrorAction SilentlyContinue |
    Where-Object { $_.SessionId -eq $session -and $_.Path -ieq $Executable -and !$helperPids.ContainsKey($_.Id) })
if (!$targets.Count) { exit 0 }
$deadline = [DateTime]::UtcNow.AddSeconds(65)
$requested = @{}
$marker = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'BeyondCommander\Appearance\shortcut-name.txt'
do {
    foreach ($target in $targets) {
        if ($target.HasExited -or $requested[$target.Id]) { continue }
        if ([CommanderSetupWindow]::RequestExit($target.Id, [CommanderSetupWindow]::CustomTitle($marker))) { $requested[$target.Id] = $true }
    }
    if (!@($targets | Where-Object { !$_.HasExited }).Count) { exit 0 }
    Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $deadline)
exit 1
