!ifndef KHALIDUO_CERTIFICATE_TRUST_INCLUDED
!define KHALIDUO_CERTIFICATE_TRUST_INCLUDED
!include "LogicLib.nsh"

; Read the effective current-user store, which also includes machine trust.
; Match the complete certificate, never just the publisher's display name.
; result must be a register other than $0, $1, or $2.
!macro khaliduoCertificateInStore storeName certificateFile result
  Push $0
  Push $1
  Push $2
  StrCpy ${result} 0
  System::Call 'crypt32::CryptQueryObject(i 1, w "${certificateFile}", i 2, i 2, i 0, p 0, p 0, p 0, p 0, p 0, *p .r0) i.r1'
  ${If} $1 != 0
    ; CERT_STORE_PROV_SYSTEM_W, CURRENT_USER | OPEN_EXISTING | READONLY.
    System::Call 'crypt32::CertOpenStore(p 10, i 0, p 0, i 0x1C000, w "${storeName}") p.r1'
    ${If} $1 != 0
      ; X509_ASN_ENCODING | PKCS_7_ASN_ENCODING, CERT_FIND_EXISTING.
      System::Call 'crypt32::CertFindCertificateInStore(p r1, i 0x10001, i 0, i 0xD0000, p r0, p 0) p.r2'
      ${If} $2 != 0
        StrCpy ${result} 1
        System::Call 'crypt32::CertFreeCertificateContext(p r2)'
      ${EndIf}
      System::Call 'crypt32::CertCloseStore(p r1, i 0)'
    ${EndIf}
    System::Call 'crypt32::CertFreeCertificateContext(p r0)'
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
!macroend
!endif
