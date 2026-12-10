; Always install for the current user only (no admin rights). This also skips the
; "all users / only me" page, which electron-builder has no Hebrew translation for.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; electron-builder keeps a full copy of the installer (~300MB) in %LOCALAPPDATA%\tapuz-updater
; for differential auto-updates. Tapuz has no auto-update, so don't waste the students' disk.
!macro customInstall
  RMDir /r "$LOCALAPPDATA\tapuz-updater"
!macroend

; Uninstall: also remove the whisper models copied/downloaded to %APPDATA%\tapuz-models.
; Skipped when the uninstaller runs as part of an upgrade, so students keep downloaded models.
; The uninstaller's working directory is $INSTDIR (un.onInit does SetOutPath $INSTDIR), which
; stops Windows deleting that folder — an empty "tapuz" folder was left behind. Step out first;
; plain RMDir (not /r) removes it only if it really is empty.
!macro customUnInstall
  SetOutPath $TEMP
  RMDir "$INSTDIR"
  RMDir /r "$LOCALAPPDATA\tapuz-updater"
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\tapuz-models"
  ${endIf}
!macroend
