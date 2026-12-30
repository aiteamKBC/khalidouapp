[CmdletBinding()]
param([string]$PublisherFile, [string]$MakeNsis, [switch]$TestOnly, [string]$LocalQrPhoto,
      [string]$RecoveryPermitFile)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$frontend = Split-Path $PSScriptRoot -Parent
$src = Join-Path $frontend 'hr-connect'
$build = Join-Path $src 'build'
$deps = Join-Path (Split-Path $frontend -Parent) '.tmp/zkdeps'
$fx = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
$compiler = Join-Path $fx 'csc.exe'
$icon = Join-Path $frontend 'desktop-agent/src/ui/assets/khaliduo-logo.png'
New-Item -ItemType Directory -Force -Path $build,$deps | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Drawing

function Get-PinnedInput([string]$Path, [string]$Uri, [string]$Sha) {
    if (-not (Test-Path -LiteralPath $Path)) {
        Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $Path -TimeoutSec 90
    }
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha) {
        throw "Pinned build input failed verification: $Path"
    }
}
Get-PinnedInput "$deps\zxing.nupkg" 'https://api.nuget.org/v3-flatcontainer/zxing.net/0.16.11/zxing.net.0.16.11.nupkg' '7D39234D668E558B3D374D18116ED57021D7C0DF482801F1E1DB4F1DB9314EC3'
Get-PinnedInput "$deps\apache.txt" 'https://www.apache.org/licenses/LICENSE-2.0.txt' 'CFC7749B96F63BD31C3C42B5C471BF756814053E847C10F3EB003417BC523D30'
$package = [IO.Compression.ZipFile]::OpenRead("$deps\zxing.nupkg")
try {
    [IO.Compression.ZipFileExtensions]::ExtractToFile($package.GetEntry('lib/net48/zxing.dll'), "$deps\zxing.dll", $true)
} finally { $package.Dispose() }

# Wrap our existing PNG in ICO, without changing the source asset.
$image = [Drawing.Image]::FromFile($icon)
$ico = [IO.BinaryWriter]::new([IO.File]::Create("$build\app.ico"))
try {
    $bytes = [IO.File]::ReadAllBytes($icon)
    $ico.Write([byte[]]@(0,0,1,0,1,0,$image.Width,$image.Height,0,0,1,0,32,0))
    $ico.Write([int]$bytes.Length)
    $ico.Write([int]22)
    $ico.Write($bytes)
} finally { $ico.Dispose(); $image.Dispose() }

$sources = @(Get-ChildItem -LiteralPath $src -Filter '*.cs' -File | Sort-Object Name | ForEach-Object FullName)
$flags = @('/nologo','/warnaserror+','/optimize+','/platform:x86','/codepage:65001',
    "/reference:$fx\WPF\PresentationCore.dll", "/reference:$fx\WPF\PresentationFramework.dll",
    "/reference:$fx\WPF\WindowsBase.dll", '/reference:System.Xaml.dll', '/reference:System.Net.Http.dll',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Security.dll', '/reference:System.Web.Extensions.dll',
    '/reference:Microsoft.CSharp.dll', "/reference:$deps\zxing.dll", "/resource:$deps\zxing.dll,zxing.dll",
    "/resource:$src\Window.xaml,Window.xaml", "/resource:$icon,logo.png", "/win32icon:$build\app.ico",
    "/win32manifest:$src\KhaliduoHR.manifest")
if ($RecoveryPermitFile) {
    $permit = (Resolve-Path -LiteralPath $RecoveryPermitFile).Path
    if ([IO.File]::ReadAllText($permit) -cnotmatch '\A[a-f0-9]{64}\z') { throw 'Invalid recovery permit.' }
    $flags += "/resource:$permit,attendance.once"
}
& $compiler @flags /target:winexe "/out:$build\KhaliduoHR.exe" @sources
if ($LASTEXITCODE -ne 0) { throw 'HR app compilation failed.' }
& $compiler @flags /target:exe /main:Khaliduo.HR.Tests "/out:$build\TestHR.exe" @sources "$src\tests\Tests.cs"
if ($LASTEXITCODE -ne 0) { throw 'HR test compilation failed.' }
& "$build\TestHR.exe" $build $LocalQrPhoto
if ($LASTEXITCODE -ne 0) { throw 'HR tests failed.' }
if ($TestOnly) { return }

if (-not $PublisherFile) { $PublisherFile = Join-Path $frontend 'desktop-agent/release-khaliduo/trust/KentConsultancy-Code-Signing-Publisher.cer' }
$publisher = [Security.Cryptography.X509Certificates.X509Certificate2]::new((Resolve-Path -LiteralPath $PublisherFile).Path)
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object {
    $_.Subject -like 'CN=Kent Consultancy Internal Code Signing,*' -and $_.Thumbprint -eq $publisher.Thumbprint -and
    $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date)
} | Select-Object -First 1
if (-not $cert) { throw 'The trusted employee release publisher with a signing key is required.' }

function Set-KhaliduoHrSignature([string]$Path) {
    $signature = Set-AuthenticodeSignature -LiteralPath $Path -Certificate $cert -HashAlgorithm SHA256
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $publisher.Thumbprint) {
        throw "HR signature failed validation for $Path"
    }
}
Set-KhaliduoHrSignature "$build\KhaliduoHR.exe"
if (-not $MakeNsis) {
    $MakeNsis = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache') -Filter makensis.exe -Recurse |
        Where-Object { $_.Directory.Name -ne 'Bin' } | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $MakeNsis) { throw 'The electron-builder NSIS compiler is required.' }
& $MakeNsis '/V2' "/DOUT=$build" "/DDEPS=$deps" "$src\Installer.nsi"
if ($LASTEXITCODE -ne 0) { throw 'HR installer build failed.' }
Set-KhaliduoHrSignature "$build\KhaliduoHRSetup.exe"
& "$build\TestHR.exe" --release "$build\KhaliduoHR.exe" "$build\KhaliduoHRSetup.exe"
if ($LASTEXITCODE -ne 0) { throw 'Signed HR update checks failed.' }
$repo = Split-Path $frontend -Parent
$commit = & git -C $repo rev-parse HEAD
if ($LASTEXITCODE -ne 0) { throw 'Source revision missing.' }
$dirty = & git -C $repo status --porcelain -- frontend/hr-connect frontend/scripts/build-hr-installer.ps1 frontend/scripts/publish-hr-installer.ps1 frontend/desktop-agent/src/ui/assets/khaliduo-logo.png
if ($LASTEXITCODE -ne 0) { throw 'Source status check failed.' }
$digest = (Get-FileHash -Algorithm SHA256 -LiteralPath "$build\KhaliduoHRSetup.exe").Hash
@{commit=$commit; sha256=$digest; clean=(-not $dirty)} | ConvertTo-Json |
    Set-Content -Encoding ascii -LiteralPath "$build\KhaliduoHRSetup.exe.build"
Write-Host "HR build $commit SHA256 $digest"
