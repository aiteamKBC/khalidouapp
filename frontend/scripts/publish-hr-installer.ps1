# Companion to deploy-production.ps1. Publishes exactly one signed HR add-on
# into the same installer directory. Does not update latest.yml or restart the API.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$PublisherFile, [switch]$ValidateOnly,
      [string]$IdentityFile = "$HOME\.ssh\khaliduo_deploy")
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$server = 'root@72.62.133.105'
$url = 'https://api.khaliduoapp.kentbusinesscollege.net/api/v1/downloads/windows/hr'
$sshArgs = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-i', $IdentityFile, '-o', 'IdentitiesOnly=yes')
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$path = Join-Path $repo 'frontend\hr-connect\build\KhaliduoHRSetup.exe'
$publisher = [Security.Cryptography.X509Certificates.X509Certificate2]::new((Resolve-Path -LiteralPath $PublisherFile).Path)
$commit = (& git -C $repo rev-parse HEAD)
if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[a-f0-9]{40}$') { throw 'No source revision.' }
$changes = & git -C $repo status --porcelain -- frontend/hr-connect frontend/scripts/build-hr-installer.ps1 frontend/scripts/publish-hr-installer.ps1
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Commit and test the HR add-on before publication.' }
foreach ($file in @($path, (Join-Path (Split-Path $path -Parent) 'KhaliduoHR.exe'))) {
    $sig = Get-AuthenticodeSignature -LiteralPath $file
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $publisher.Thumbprint -or
        $sig.SignerCertificate.Subject -notlike 'CN=Kent Consultancy Internal Code Signing,*' -or
        (Get-Item -LiteralPath $file).VersionInfo.ProductVersion -ne '1.0.1' -or
        (Get-Item -LiteralPath $file).VersionInfo.FileVersion -ne '1.0.1.13') {
        throw 'Invalid or unexpected HR signature/version.'
    }
}
$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
$source = Get-Content -LiteralPath "$path.build" -Raw | ConvertFrom-Json
if ($source.commit -ne $commit -or $source.sha256 -ne $sha -or -not $source.clean) { throw 'Rebuild from this clean revision.' }
Write-Host "Source $commit. Verified signed HR installer SHA256 $sha"
if ($ValidateOnly) { return }

$stage = "/tmp/khaliduo-hr-$([guid]::NewGuid().ToString('N'))"
& ssh @sshArgs $server "mkdir -m 700 -- '$stage'"
if ($LASTEXITCODE -ne 0) { throw 'Failed to create HR staging directory.' }
& scp @sshArgs -- $path "${server}:$stage/"
if ($LASTEXITCODE -ne 0) { throw 'HR upload failed.' }
$publish = @'
set -euo pipefail
stage=__STAGE__
expected=__SHA__
release=/var/www/khalidouapp/frontend/desktop-agent/release-khaliduo
name=KhaliduoHRSetup.exe
cd "$release"
test -s "$stage/$name"
echo "$expected  $stage/$name" | sha256sum -c -
test ! -L "$name"
backup="/var/backups/khaliduo/hr-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup"
if [ -f "$name" ]; then cp -p "$name" "$backup/$name"; fi
sha256sum KhaliduoSetup.exe latest.yml KhaliduoSetup.exe.blockmap > "$backup/employee.sha256"
printf '%s\n' '__SOURCE__' > "$backup/new-source"
install -m 0644 "$stage/$name" "$name.next"
mv -f "$name.next" "$name"
restore_hr() {
  if [ -f "$backup/$name" ]; then
    install -m 0644 "$backup/$name" "$name.restore"
    mv -f "$name.restore" "$name"
  else
    mv "$name" "$stage/rejected.exe"
  fi
}
trap restore_hr ERR
sha256sum -c "$backup/employee.sha256"
curl -fsS --retry 2 --max-time 20 'http://127.0.0.1:8100/api/v1/downloads/windows/hr' > "$stage/api.exe"
echo "$expected  $stage/api.exe" | sha256sum -c -
trap - ERR
printf 'HR backup %s\n' "$backup"
rm -f -- "$stage/$name" "$stage/api.exe"
rmdir -- "$stage"
'@
$script = $publish.Replace('__STAGE__', $stage).Replace('__SHA__', $sha).Replace('__SOURCE__', $commit)
$encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script.Replace([string][char]13, '')))
& ssh @sshArgs $server "printf '%s' '$encoded' | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw 'HR publication failed; inspect staged files and rollback status.' }
$publicFile = Join-Path (Split-Path $path -Parent) 'public-download.exe'
Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $publicFile -TimeoutSec 45 -MaximumRedirection 0
if ((Get-FileHash -LiteralPath $publicFile).Hash -ne $sha -or
    (Get-AuthenticodeSignature -LiteralPath $publicFile).Status -ne 'Valid') {
    throw 'Public HR verification failed. Check proxy/cache and previous HR backup.'
}
Write-Host "Public HR download verified: $url"
