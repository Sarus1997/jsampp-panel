; Keep user data outside the folder removed by the uninstaller.
!macro customPageAfterChangeDir
  Var dataFolder
  Var dataLabel
  Page custom showDataFolder validateDataFolder

  Function showDataFolder
    ${If} $installMode == "all"
      Abort
    ${EndIf}
    IfFileExists "$APPDATA\JSAMPP Panel\settings.json" 0 +2
      Abort
    ${If} $dataFolder == ""
      StrCpy $dataFolder "$DOCUMENTS\JSAdmin"
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "JSAMPP data folder" "Choose where to keep websites and MariaDB data."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 4u 100% 30u "Choose a writable folder outside the program folder. JSAMPP creates htdocs and mariadb here. Uninstalling keeps these files."
    Pop $0
    ${NSD_CreateLabel} 0 42u 100% 38u "$dataFolder"
    Pop $dataLabel
    ${NSD_CreateButton} 0 86u 80u 16u "Browse..."
    Pop $0
    ${NSD_OnClick} $0 browseDataFolder
    nsDialogs::Show
  FunctionEnd

  Function browseDataFolder
    Pop $0
    nsDialogs::SelectFolderDialog "Choose a dedicated JSAMPP data folder" "$dataFolder"
    Pop $0
    ${If} $0 != error
      StrCpy $dataFolder $0
      ${NSD_SetText} $dataLabel "$dataFolder"
    ${EndIf}
  FunctionEnd

  Function validateDataFolder
    GetFullPathName $0 "$INSTDIR"
    GetFullPathName $1 "$dataFolder"
    StrCpy $0 "$0\"
    StrCpy $1 "$1\"
    StrLen $2 $0
    StrCpy $3 "$1\" $2
    StrLen $4 $1
    StrCpy $5 "$0\" $4
    ${If} $4 <= 4
    ${OrIf} $3 == $0
    ${OrIf} $5 == $1
      MessageBox MB_ICONEXCLAMATION|MB_OK "Choose a separate data folder, for example D:\JSAdmin. Do not select a drive root."
      Abort
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstall
  ${If} $installMode == "CurrentUser"
  ${AndIf} $dataFolder != ""
    IfFileExists "$APPDATA\JSAMPP Panel\settings.json" dataDone
    CreateDirectory "$APPDATA\JSAMPP Panel"
    ClearErrors
    FileOpen $0 "$APPDATA\JSAMPP Panel\initial-data-dir.txt" w
    IfErrors dataError
    FileWriteUTF16LE $0 "$dataFolder"
    FileClose $0
    IfErrors dataError dataDone
    dataError:
      MessageBox MB_OK|MB_ICONEXCLAMATION "Could not save the data folder. Check your permissions before starting JSAMPP."
    dataDone:
  ${EndIf}
!macroend
