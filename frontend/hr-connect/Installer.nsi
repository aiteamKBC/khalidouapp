Unicode true
Name "Khaliduo HR"
OutFile "${OUT}\KhaliduoHRSetup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Khaliduo HR"
Icon "${OUT}\app.ico"
VIProductVersion "1.0.1.2"
VIAddVersionKey "CompanyName" "Kent Consultancy"
VIAddVersionKey "ProductName" "Khaliduo HR"
VIAddVersionKey "ProductVersion" "1.0.1"
VIAddVersionKey "FileVersion" "1.0.1.2"
VIAddVersionKey "FileDescription" "Khaliduo HR installer"
VIAddVersionKey "LegalCopyright" "Kent Consultancy"
SetCompressor /SOLID lzma
ShowInstDetails nevershow
AutoCloseWindow true
!include "LogicLib.nsh"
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

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "${OUT}\KhaliduoHR.exe"
  File /oname=ZXing-LICENSE.txt "${DEPS}\apache.txt"
  File "ThirdParty.txt"
  IfSilent done
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Khaliduo HR.lnk" "$INSTDIR\KhaliduoHR.exe"
  CreateShortcut "$SMPROGRAMS\Khaliduo HR.lnk" "$INSTDIR\KhaliduoHR.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayName" "Khaliduo HR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "Publisher" "Kent Consultancy"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayVersion" "1.0.1.2"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "DisplayIcon" "$INSTDIR\KhaliduoHR.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  Exec '"$INSTDIR\KhaliduoHR.exe"'
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\Khaliduo HR.lnk"
  Delete "$SMPROGRAMS\Khaliduo HR.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\KhaliduoHR"
  Delete "$INSTDIR\KhaliduoHR.exe"
  Delete "$INSTDIR\ZXing-LICENSE.txt"
  Delete "$INSTDIR\ThirdParty.txt"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$LOCALAPPDATA\KhaliduoHR\terminal.v1"
  RMDir "$LOCALAPPDATA\KhaliduoHR"
  RMDir "$INSTDIR"
SectionEnd
