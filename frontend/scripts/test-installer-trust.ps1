[CmdletBinding()]
param([string] $MakeNsis)

$ErrorActionPreference = 'Stop'
$desktop = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\desktop-agent'))
if (-not $MakeNsis) {
    $cache = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache'
    $MakeNsis = Get-ChildItem -LiteralPath $cache -Filter makensis.exe -Recurse |
        Where-Object { $_.Directory.Name -ne 'Bin' } |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $MakeNsis) { throw 'An electron-builder NSIS compiler is required.' }

$fixture = Join-Path ([IO.Path]::GetTempPath()) ('khaliduo-trust-test-' + [guid]::NewGuid().ToString('N'))
$storeName = 'KhaliduoInstallerTest_' + [guid]::NewGuid().ToString('N')
$store = [Security.Cryptography.X509Certificates.X509Store]::new($storeName, 'CurrentUser')
New-Item -ItemType Directory -Path $fixture | Out-Null
try {
    # Two certificates with identical display names but different keys. Neither
    # is added to Root or TrustedPublisher; this test store grants no trust.
    foreach ($name in @('present', 'different')) {
        $rsa = [Security.Cryptography.RSA]::Create(2048)
        try {
            $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
                'CN=Khaliduo Installer Regression', $rsa,
                [Security.Cryptography.HashAlgorithmName]::SHA256,
                [Security.Cryptography.RSASignaturePadding]::Pkcs1)
            $certificate = $request.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddDays(1))
            try {
                [IO.File]::WriteAllBytes((Join-Path $fixture "$name.cer"), $certificate.Export('Cert'))
                if ($name -eq 'present') {
                    $store.Open('ReadWrite')
                    try { $store.Add($certificate) } finally { $store.Close() }
                }
            } finally { $certificate.Dispose() }
        } finally { $rsa.Dispose() }
    }

    $harness = @'
Unicode true
Name "Khaliduo certificate regression"
OutFile "${TEST_DIR}\test.exe"
RequestExecutionLevel user
SilentInstall silent
!include "${PROJECT_DIR}\installer\installer.nsh"
Section
  InitPluginsDir
  File /oname=$PLUGINSDIR\present.cer "${TEST_DIR}\present.cer"
  File /oname=$PLUGINSDIR\different.cer "${TEST_DIR}\different.cer"
  FileOpen $R8 "${TEST_DIR}\result.txt" w
  StrCpy $0 "keep-zero"
  StrCpy $1 "keep-one"
  StrCpy $2 "keep-two"
  !insertmacro khaliduoCertificateInStore "${TEST_STORE}" "$PLUGINSDIR\present.cer" $R9
  FileWrite $R8 "present=$R9;registers=$0,$1,$2$\r$\n"
  !insertmacro khaliduoCertificateInStore "${TEST_STORE}" "$PLUGINSDIR\different.cer" $R9
  FileWrite $R8 "same-name-different-certificate=$R9$\r$\n"
  !insertmacro khaliduoCertificateInStore "${TEST_STORE}" "$PLUGINSDIR\missing.cer" $R9
  FileWrite $R8 "missing-file=$R9$\r$\n"
  !insertmacro khaliduoCertificateInStore "${TEST_STORE}_missing" "$PLUGINSDIR\present.cer" $R9
  FileWrite $R8 "missing-store=$R9$\r$\n"
  !insertmacro khaliduoAddCertificate "test_existing" "${TEST_STORE}" "present.cer" "test existing certificate"
  !insertmacro khaliduoAddCertificate "test_missing" "${TEST_STORE}" "different.cer" "test missing certificate"
  !insertmacro khaliduoCertificateInStore "${TEST_STORE}" "$PLUGINSDIR\different.cer" $R9
  FileWrite $R8 "silent-missing-remains-absent=$R9$\r$\n"
  FileClose $R8
  ; Compile the real packaging hook too, without changing trust on this machine.
  ${If} 0 == 1
    !insertmacro customInstall
  ${EndIf}
SectionEnd
'@
    $harnessPath = Join-Path $fixture 'test.nsi'
    [IO.File]::WriteAllText($harnessPath, $harness)
    & $MakeNsis /V2 "/DPROJECT_DIR=$desktop" "/DTEST_DIR=$fixture" "/DTEST_STORE=$storeName" $harnessPath
    if ($LASTEXITCODE -ne 0) { throw 'NSIS regression harness compilation failed.' }
    $process = Start-Process -FilePath (Join-Path $fixture 'test.exe') -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "NSIS harness failed: $($process.ExitCode)" }
    $actual = Get-Content -LiteralPath (Join-Path $fixture 'result.txt')
    $expected = @(
        'present=1;registers=keep-zero,keep-one,keep-two',
        'same-name-different-certificate=0',
        'missing-file=0',
        'missing-store=0',
        'silent-missing-remains-absent=0'
    )
    if (Compare-Object $expected $actual -SyncWindow 0) {
        throw "Certificate regression failed: $($actual -join '; ')"
    }
    $actual | ForEach-Object { Write-Host "PASS $_" }
}
finally {
    $store.Dispose()
    $testStorePath = "HKCU:\Software\Microsoft\SystemCertificates\$storeName"
    if ($storeName -match '^KhaliduoInstallerTest_[a-f0-9]{32}$' -and (Test-Path -LiteralPath $testStorePath)) {
        Remove-Item -LiteralPath $testStorePath -Recurse -Force
    }
    $resolvedFixture = [IO.Path]::GetFullPath($fixture)
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($resolvedFixture.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($resolvedFixture) -match '^khaliduo-trust-test-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolvedFixture -Recurse -Force
    }
}
