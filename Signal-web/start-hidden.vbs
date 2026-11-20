Set sh = CreateObject("Wscript.Shell")
folder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "powershell -STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & folder & "\SignalPanel.ps1""", 0, False
