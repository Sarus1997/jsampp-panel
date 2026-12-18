' Double-click: opens JSampp Panel with no console window.
' First run (components not installed yet) falls back to Start-JSampp.bat so you can see the progress.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
exe = dir & "\node_modules\electron\dist\electron.exe"
If fso.FileExists(exe) Then
  sh.Run """" & exe & """ """ & dir & """", 1, False
Else
  sh.Run """" & dir & "\Start-JSampp.bat""", 1, False
End If
