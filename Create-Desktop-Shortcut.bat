@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut($d+'\JSampp Panel.lnk'); $s.TargetPath='%~dp0Start-JSampp-Hidden.vbs'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0build\icon.ico'; $s.Description='JSampp Panel'; $s.Save()"
if errorlevel 1 (echo Could not create the shortcut. & pause & exit /b 1)
echo.
echo  Done. A "JSampp Panel" shortcut is now on your Desktop.
echo  (Right-click it ^> Pin to taskbar / Pin to Start if you like.)
echo.
pause
