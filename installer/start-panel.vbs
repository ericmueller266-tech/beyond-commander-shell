Option Explicit
Dim sh, fs, folder, exe, q
Set sh = CreateObject("Wscript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
exe = fs.BuildPath(fs.GetParentFolderName(folder), ChrW(20986) & ChrW(28023) & ChrW(25351) & ChrW(25381) & ChrW(33329) & ".exe")
q = Chr(34)
sh.CurrentDirectory = folder
If fs.FileExists(exe) And fs.FileExists(fs.BuildPath(folder, "panel-cs1.flag")) Then
    sh.Run q & exe & q & " --signal-panel", 0, False
Else
    sh.Run "powershell -STA -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File " & q & fs.BuildPath(folder, "SignalPanel.ps1") & q, 0, False
End If
