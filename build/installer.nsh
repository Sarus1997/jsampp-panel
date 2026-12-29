; Only user installs keep writable data here. Machine-wide installs use private profiles.
!macro customInstall
  CreateShortCut "$INSTDIR\DB Studio.lnk" "$appExe" "--db-studio" "$appExe" 0
  ${If} $installMode == "CurrentUser"
    StrCpy $1 "--local-workspace"
  ${Else}
    StrCpy $1 "--shared-workspace"
  ${EndIf}
    ClearErrors
    ExecWait '"$appExe" --init $1' $0
    IfErrors dataError
    StrCmp $0 0 dataDone
    dataError:
      MessageBox MB_OK|MB_ICONSTOP "Cannot prepare JSAMPP data folders. Check permissions and existing folders." /SD IDOK
      SetErrorLevel 1
      Abort
    dataDone:
!macroend

; Do not recursively remove the install root, workspace folders or mariadb.
; This hook replaces electron-builder's recursive cleanup for both updates and uninstall.
!macro customRemoveFiles
  SetOutPath "$TEMP"
  ${IfNot} ${isUpdated}
    Delete "$INSTDIR\.jsampp-install.json"
  ${EndIf}
  Delete "$INSTDIR\DB Studio.lnk"
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  Delete "$INSTDIR\uninstallerIcon.ico"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\mariadb\COPYING"
  Delete "$INSTDIR\mariadb\CREDITS"
  Delete "$INSTDIR\mariadb\README.md"
  Delete "$INSTDIR\mariadb\THIRDPARTY"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\nodejs"
  RMDir /r "$INSTDIR\php"
  RMDir /r "$INSTDIR\admin"
  RMDir /r "$INSTDIR\mariadb\bin"
  RMDir /r "$INSTDIR\mariadb\share"
  RMDir /r "$INSTDIR\mariadb\lib"
  RMDir "$INSTDIR\mariadb"
  RMDir "$INSTDIR"
!macroend
