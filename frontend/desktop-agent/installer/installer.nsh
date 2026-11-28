!include "LogicLib.nsh"
!include "${PROJECT_DIR}\installer\certificateTrust.nsh"

; Khaliduo installs per user (nsis.perMachine is false) so the internal trust
; chain goes into the current user's certificate stores. No administrator prompt
; is involved, which is what lets background updates install themselves.
!macro khaliduoAddCertificate id storeName certificateFile label
  !insertmacro khaliduoCertificateInStore "${storeName}" "$PLUGINSDIR\${certificateFile}" $R9
  ${If} $R9 == 1
    DetailPrint "The Kent Consultancy ${label} is already trusted."
    Goto khaliduo_cert_done_${id}
  ${EndIf}

  ; Background updates must never open a Windows certificate consent dialog.
  IfSilent khaliduo_cert_missing_${id} khaliduo_cert_import_${id}
  khaliduo_cert_missing_${id}:
    DetailPrint "Warning: the Kent Consultancy ${label} is missing. Trust must be configured interactively."
    Goto khaliduo_cert_done_${id}
  khaliduo_cert_import_${id}:
  nsExec::ExecToStack '"$SYSDIR\certutil.exe" -user -f -addstore "${storeName}" "$PLUGINSDIR\${certificateFile}"'
  Pop $0
  Pop $1
  DetailPrint "$1"
  ; Check the resulting store as well as the command: an existing, exact
  ; certificate is sufficient even if certutil reports a subsequent error.
  !insertmacro khaliduoCertificateInStore "${storeName}" "$PLUGINSDIR\${certificateFile}" $R9
  ${If} $R9 != 1
    MessageBox MB_ICONSTOP|MB_OK "Khaliduo could not install the Kent Consultancy ${label} for this Windows user.$\r$\n$\r$\ncertutil exit code: $0$\r$\n$1$\r$\n$\r$\nInstallation will stop." /SD IDOK
    Abort
  ${EndIf}
  khaliduo_cert_done_${id}:
!macroend

!macro customInstall
  DetailPrint "Installing Kent Consultancy internal trust certificates..."

  File /oname=$PLUGINSDIR\KentConsultancy-Internal-Root-CA.cer "${PROJECT_DIR}\release-khaliduo\trust\KentConsultancy-Internal-Root-CA.cer"
  File /oname=$PLUGINSDIR\KentConsultancy-Code-Signing-Publisher.cer "${PROJECT_DIR}\release-khaliduo\trust\KentConsultancy-Code-Signing-Publisher.cer"

  !insertmacro khaliduoAddCertificate "root" "Root" "KentConsultancy-Internal-Root-CA.cer" "root certificate"
  !insertmacro khaliduoAddCertificate "publisher" "TrustedPublisher" "KentConsultancy-Code-Signing-Publisher.cer" "software publisher"

  Delete "$PLUGINSDIR\KentConsultancy-Internal-Root-CA.cer"
  Delete "$PLUGINSDIR\KentConsultancy-Code-Signing-Publisher.cer"
  DetailPrint "Kent Consultancy trust certificate checks completed."
!macroend
