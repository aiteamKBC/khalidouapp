Unicode true
Name "Khaliduo HR"
OutFile "${OUT}\KhaliduoHRSetup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Khaliduo HR"
Icon "${OUT}\app.ico"
VIProductVersion "1.0.1.12"
VIAddVersionKey "CompanyName" "Kent Consultancy"
VIAddVersionKey "ProductName" "Khaliduo HR"
VIAddVersionKey "ProductVersion" "1.0.1"
VIAddVersionKey "FileVersion" "1.0.1.12"
VIAddVersionKey "FileDescription" "Khaliduo HR installer"
VIAddVersionKey "LegalCopyright" "Kent Consultancy"
SetCompressor /SOLID lzma
ShowInstDetails nevershow
AutoCloseWindow true
!include "LogicLib.nsh"
!include "FileFunc.nsh"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Function .onInit
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 < 528040
    MessageBox MB_ICONSTOP "Please install Microsoft .NET Framework 4.8 or later." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

; One visible shortcut for the current Windows user. Respect a later opt-out.
Function ConfigureLogin
  ReadRegDWORD $9 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "StartupConfigured"
  StrCmp $9 1 done
  ClearErrors
  CreateDirectory "$SMSTARTUP"
  CreateShortcut "$SMSTARTUP\Khaliduo HR.lnk" "$INSTDIR\KhaliduoHR.exe" "--tray"
  IfErrors done
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "StartupConfigured" 1
  done:
FunctionEnd

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  IfSilent 0 normal
  ${GetParameters} $R8
  ClearErrors
  ${GetOptions} $R8 "/HRUPDATE" $R9
  IfErrors normal

  ; Only update the existing self-contained HR binary. Keep the working file
  ; in place until extraction and the numeric update check have succeeded.
  IfFileExists "$INSTDIR\KhaliduoHR.exe" 0 reject
  StrCpy $R7 "--updated"
  ClearErrors
  ${GetOptions} $R8 "/HRMONITOR" $R9
  IfErrors locked
  StrCpy $R7 "--resume-monitor"
  ClearErrors
  ${GetOptions} $R8 "/HRDRIVER" $R9
  IfErrors locked
  StrCpy $R7 "--resume-driver"
  locked:
  ClearErrors
  ${GetOptions} $R8 "/HRTRAY" $R9
  IfErrors startUpdate
  StrCpy $R7 "$R7 --tray"
  startUpdate:
  System::Call 'kernel32::CreateMutexW(p 0,i 0,w "Local\Khaliduo.HR.Terminal.1") p.r5'
  StrCmp $5 0 reject
  System::Call 'kernel32::WaitForSingleObject(p r5, i 15000) i.r6'
  StrCmp $6 0 acquired
  StrCmp $6 128 acquired reject
  acquired:
  ClearErrors
  File /oname=KhaliduoHR.next "${OUT}\KhaliduoHR.exe"
  IfErrors recover
  GetDLLVersion "$INSTDIR\KhaliduoHR.exe" $0 $1
  GetDLLVersion "$INSTDIR\KhaliduoHR.next" $2 $3
  IfErrors recover
  IntCmpU $0 $2 compareLow newer rejectOld
  compareLow:
  IntCmpU $1 $3 rejectOld newer rejectOld
  newer:
  ClearErrors
  CopyFiles /SILENT "$INSTDIR\KhaliduoHR.exe" "$INSTDIR\KhaliduoHR.previous"
  IfErrors recover
  StrCpy $4 50
  replace:
  System::Call 'kernel32::MoveFileExW(w "$INSTDIR\KhaliduoHR.next",w "$INSTDIR\KhaliduoHR.exe",i 9) i.r6'
  StrCmp $6 0 0 updated
  Sleep 200
  IntOp $4 $4 - 1
  IntCmp $4 0 recover recover replace
  updated:
  StrCmp "$INSTDIR" "$LOCALAPPDATA\Programs\Khaliduo HR" 0 testDone
  ; Prior versions did not remove the startup shortcut.
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  Call ConfigureLogin
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayVersion" "1.0.1.12"
  System::Call 'kernel32::ReleaseMutex(p r5)'
  System::Call 'kernel32::CloseHandle(p r5)'
  ClearErrors
  Exec '"$INSTDIR\KhaliduoHR.exe" $R7'
  IfErrors 0 done
  System::Call 'kernel32::MoveFileExW(w "$INSTDIR\KhaliduoHR.previous",w "$INSTDIR\KhaliduoHR.exe",i 9) i.r6'
  Goto retryLater
  testDone:
  System::Call 'kernel32::ReleaseMutex(p r5)'
  System::Call 'kernel32::CloseHandle(p r5)'
  Goto done
  rejectOld:
  Delete "$INSTDIR\KhaliduoHR.next"
  Goto reject
  recover:
  Delete "$INSTDIR\KhaliduoHR.next"
  System::Call 'kernel32::ReleaseMutex(p r5)'
  System::Call 'kernel32::CloseHandle(p r5)'
  retryLater:
  StrCmp "$INSTDIR" "$LOCALAPPDATA\Programs\Khaliduo HR" 0 reject
  Exec '"$INSTDIR\KhaliduoHR.exe" --update-retry'
  reject:
  SetErrorLevel 2
  Goto done
  normal:
  ClearErrors
  File "${OUT}\KhaliduoHR.exe"
  File /oname=ZXing-LICENSE.txt "${DEPS}\apache.txt"
  File "ThirdParty.txt"
  IfSilent done
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  Call ConfigureLogin
  CreateShortcut "$DESKTOP\Khaliduo HR.lnk" "$INSTDIR\KhaliduoHR.exe"
  CreateShortcut "$SMPROGRAMS\Khaliduo HR.lnk" "$INSTDIR\KhaliduoHR.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayName" "Khaliduo HR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "Publisher" "Kent Consultancy"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayVersion" "1.0.1.12"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayIcon" "$INSTDIR\KhaliduoHR.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  Exec '"$INSTDIR\KhaliduoHR.exe"'
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMSTARTUP\Khaliduo HR.lnk"
  Delete "$DESKTOP\Khaliduo HR.lnk"
  Delete "$SMPROGRAMS\Khaliduo HR.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR"
  Delete "$INSTDIR\KhaliduoHR.exe"
  Delete "$INSTDIR\KhaliduoHR.next"
  Delete "$INSTDIR\KhaliduoHR.previous"
  Delete "$LOCALAPPDATA\KhaliduoHR\updates\KhaliduoHRSetup.exe"
  Delete "$LOCALAPPDATA\KhaliduoHR\updates\checked.txt"
  RMDir "$LOCALAPPDATA\KhaliduoHR\updates"
  Delete "$INSTDIR\ZXing-LICENSE.txt"
  Delete "$INSTDIR\ThirdParty.txt"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$LOCALAPPDATA\KhaliduoHR\terminal.v1"
  Delete "$LOCALAPPDATA\KhaliduoHR\terminal.v1.station"
  RMDir "$LOCALAPPDATA\KhaliduoHR"
  RMDir "$INSTDIR"
SectionEnd
