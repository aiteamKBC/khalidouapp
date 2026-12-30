[CmdletBinding()]
param(
    [string]$Server = "root@72.62.133.105",
    [string]$AppRoot = "/var/www/khalidouapp",
    [string]$ApiBaseUrl = "https://api.khaliduoapp.kentbusinesscollege.net/api/v1",
    [string]$DashboardUrl = "https://khaliduoapp.kentbusinesscollege.net/dashboard",
    [switch]$SkipDesktop,
    [switch]$DesktopOnly,
    [switch]$ValidateOnly,
    [switch]$ResumeDesktopPublish,
    [string]$QualityReport = '',
    [string]$IdentityFile = '',
    [switch]$InteractiveAuthentication
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$desktopRoot = Join-Path $repoRoot "frontend\desktop-agent"
$releaseRoot = Join-Path $desktopRoot "release-khaliduo"
$installer = Join-Path $releaseRoot "KhaliduoSetup.exe"
$blockmap = Join-Path $releaseRoot "KhaliduoSetup.exe.blockmap"
$latestYml = Join-Path $releaseRoot "latest.yml"
$sshArguments = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
if ($InteractiveAuthentication) {
    $sshArguments = @('-o', 'BatchMode=no', '-o', 'ConnectTimeout=15')
}
if (-not $IdentityFile) {
    $projectIdentity = Join-Path $env:USERPROFILE '.ssh/khaliduo_deploy'
    if (Test-Path -LiteralPath $projectIdentity -PathType Leaf) { $IdentityFile = $projectIdentity }
}
if ($IdentityFile) {
    if (-not (Test-Path -LiteralPath $IdentityFile -PathType Leaf)) { throw 'The selected SSH identity file does not exist.' }
    $sshArguments += @('-i', $IdentityFile, '-o', 'IdentitiesOnly=yes')
}

if (-not $ValidateOnly -and -not $QualityReport) {
    # Owner decision (2026-12-13): a local all-suite report is no longer required
    # to deploy. Pass -QualityReport to have one checked anyway.
    Write-Warning 'Deploying without a local quality report; make sure CI passed on this commit.'
}
if (-not $ValidateOnly -and $QualityReport) {
    $qualityPython = Join-Path $repoRoot 'backend/.venv/Scripts/python.exe'
    & $qualityPython (Join-Path $repoRoot 'scripts/quality_report.py') $QualityReport
    if ($LASTEXITCODE -ne 0) { throw 'Quality gate rejected deployment. See the test report validation above.' }
}

function Invoke-CheckedNative {
    param(
        [Parameter(Mandatory)]
        [scriptblock]$Command,
        [Parameter(Mandatory)]
        [string]$FailureMessage
    )

    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$FailureMessage (exit code $LASTEXITCODE)"
    }
}

function Get-YamlValue {
    param(
        [Parameter(Mandatory)]
        [string[]]$Lines,
        [Parameter(Mandatory)]
        [string]$Key
    )

    $match = $Lines |
        Select-String -Pattern "^\s*$([regex]::Escape($Key)):\s*(.+?)\s*$" |
        Select-Object -First 1
    if (-not $match) {
        throw "Missing '$Key' in $latestYml"
    }
    return $match.Matches[0].Groups[1].Value.Trim("'`"")
}

if ($ResumeDesktopPublish -and $SkipDesktop) {
    throw "ResumeDesktopPublish cannot be combined with SkipDesktop."
}
if ($DesktopOnly -and $SkipDesktop) {
    throw "DesktopOnly cannot be combined with SkipDesktop."
}

$commit = (& git -C $repoRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or -not $commit) {
    throw "Unable to resolve the local Git commit."
}

if (-not $ResumeDesktopPublish) {
    $trackedChanges = & git -C $repoRoot status --porcelain --untracked-files=no
    if ($LASTEXITCODE -ne 0) {
        throw "Unable to read the Git worktree."
    }
    if ($trackedChanges) {
        throw "Tracked worktree changes exist. Commit and test them before production deployment."
    }

    $remoteMainLine = & git -C $repoRoot ls-remote origin refs/heads/main
    if ($LASTEXITCODE -ne 0 -or -not $remoteMainLine) {
        throw "Unable to resolve origin/main."
    }
    $remoteMain = ($remoteMainLine -split "\s+")[0]
    if ($remoteMain -ne $commit) {
        throw "HEAD $commit is not the pushed origin/main commit $remoteMain."
    }
}

if (-not $SkipDesktop) {
    foreach ($file in @($installer, $blockmap, $latestYml)) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "Missing desktop release file: $file"
        }
    }

    $latestLines = Get-Content -LiteralPath $latestYml
    $version = Get-YamlValue -Lines $latestLines -Key "version"
    $desktopPackage = Get-Content -LiteralPath (Join-Path $desktopRoot 'package.json') -Raw | ConvertFrom-Json
    if ($version -ne $desktopPackage.version) {
        throw "Desktop release $version does not match package version $($desktopPackage.version). Rebuild the signed installer before deployment."
    }
    $expectedSha512 = Get-YamlValue -Lines $latestLines -Key "sha512"
    $expectedSize = [int64](Get-YamlValue -Lines $latestLines -Key "size")
    $installerInfo = Get-Item -LiteralPath $installer
    if ($installerInfo.VersionInfo.ProductVersion -ne $version) {
        throw "Installer product version does not match latest.yml."
    }
    if ($installerInfo.Length -ne $expectedSize) {
        throw "Installer size does not match latest.yml."
    }
    $stream = [IO.File]::OpenRead($installer)
    $hasher = [Security.Cryptography.SHA512]::Create()
    try {
        $actualSha512 = [Convert]::ToBase64String(
            $hasher.ComputeHash($stream)
        )
    } finally {
        $hasher.Dispose()
        $stream.Dispose()
    }
    if ($actualSha512 -ne $expectedSha512) {
        throw "Installer SHA512 does not match latest.yml."
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid) {
        throw "Installer signature is not valid: $($signature.StatusMessage)"
    }
} else {
    $version = ""
    $expectedSha512 = ""
    $expectedSize = 0
}

if ($ValidateOnly) {
    if ($ResumeDesktopPublish) {
        Write-Host "Desktop publication recovery inputs are valid."
    } else {
        Write-Host "Production deployment inputs are valid."
    }
    Write-Host "Commit: $commit"
    if (-not $SkipDesktop) {
        Write-Host "Desktop: $version"
        Write-Host "Installer signature: valid"
        Write-Host "Installer SHA512 and size: match latest.yml"
    }
    return
}

$appDeployScript = @'
set -euo pipefail

APP_ROOT="__APP_ROOT__"
EXPECTED_COMMIT="__EXPECTED_COMMIT__"
DEPLOY_ID="$(date +%Y%m%d-%H%M%S)"
BACKUP_ROOT="/var/backups/khaliduo"
DASHBOARD="$APP_ROOT/frontend/admin-dashboard"
NEXT_OUTPUT="$DASHBOARD/.output.next-$DEPLOY_ID"
ROLLBACK_OUTPUT="$DASHBOARD/.output.rollback-$DEPLOY_ID"
API_NEEDS_RESTORE=0
RUNTIME_NEEDS_ROLLBACK=0
CODE_NEEDS_ROLLBACK=0
MIGRATION_FAILED=0
OLD_RUNTIME=""
OLD_COMMIT=""
MIGRATION_LOG="$BACKUP_ROOT/audits/migration-$DEPLOY_ID.log"

# What a person needs in order to decide. Needs the new code: only that knows every revision.
report_failed_migration() {
  local revision failed
  revision="$(cd "$APP_ROOT/backend" && "$APP_ROOT/venv/bin/python" -m alembic current 2>/dev/null | tail -n 1)"
  failed="$(grep -F "Running upgrade" "$MIGRATION_LOG" 2>/dev/null | tail -n 1 | sed 's/.*Running upgrade //')"
  echo "MIGRATION FAILED. The database was not downgraded." >&2
  echo "DATABASE_REVISION=${revision:-unknown: the database did not answer}" >&2
  echo "FAILED_MIGRATION=${failed:-none was started}" >&2
  echo "MIGRATION_LOG=$MIGRATION_LOG" >&2
}

restore_deploy_services() {
  # Every step below must be tried, also after a failed one or a lost connection.
  set +e
  trap '' PIPE HUP
  if [ "$MIGRATION_FAILED" -eq 1 ]; then
    report_failed_migration
  fi
  if [ "$RUNTIME_NEEDS_ROLLBACK" -eq 1 ] && [ -n "$OLD_RUNTIME" ]; then
    systemctl stop khaliduo-api >/dev/null 2>&1 || true
    ln -s "$OLD_RUNTIME" "$APP_ROOT/venv.rollback-$DEPLOY_ID"
    mv -Tf "$APP_ROOT/venv.rollback-$DEPLOY_ID" "$APP_ROOT/venv"
  fi
  # Until the migrations are done, the new code would run on a database that it does not know. --keep leaves
  # local changes on the server alone, and refuses instead of overwriting them.
  if [ "$CODE_NEEDS_ROLLBACK" -eq 1 ]; then
    if git -C "$APP_ROOT" reset --quiet --keep "$OLD_COMMIT"; then
      echo "The old code is back: $OLD_COMMIT" >&2
    else
      # Leaves the health timer off as well: within a minute it would start the API on the wrong code.
      echo "THE OLD CODE COULD NOT BE PUT BACK. If the API was stopped, it stays stopped: it must not start on this code." >&2
      echo "WANTED_COMMIT=$OLD_COMMIT" >&2
      return
    fi
  fi
  if [ "$API_NEEDS_RESTORE" -eq 1 ]; then
    systemctl start khaliduo-api >/dev/null 2>&1 || true
    if curl -fsS --retry 30 --retry-delay 1 --retry-connrefused --max-time 10 \
        "http://127.0.0.1:8100/api/v1/health/db" >/dev/null 2>&1; then
      echo "The API is running again." >&2
    else
      echo "THE API DID NOT COME BACK. Look at: journalctl -u khaliduo-api" >&2
    fi
  fi
  systemctl start khaliduo-healthcheck.timer >/dev/null 2>&1 || true
}
trap restore_deploy_services EXIT
systemctl stop khaliduo-healthcheck.timer khaliduo-healthcheck.service 2>/dev/null || true

cd "$APP_ROOT"
git fetch origin main
test "$(git rev-parse origin/main)" = "$EXPECTED_COMMIT"
OLD_COMMIT="$(git rev-parse HEAD)"
CODE_NEEDS_ROLLBACK=1
git merge --ff-only origin/main
test "$(git rev-parse HEAD)" = "$EXPECTED_COMMIT"

mkdir -p "$BACKUP_ROOT/database" "$BACKUP_ROOT/audits"
if command -v pg_dump >/dev/null 2>&1; then
  # Keep database passwords out of command arguments and include the private
  # application keys needed to recover encrypted salaries from this archive.
  (
    cd "$APP_ROOT/backend"
    PYTHONPATH="$APP_ROOT/backend" "$APP_ROOT/venv/bin/python" "$APP_ROOT/scripts/operations/backup_database.py" \
      --output "$BACKUP_ROOT/database/pre-deploy-$DEPLOY_ID" \
      --environment-file "$APP_ROOT/backend/.env" --keep-days 14
  )
else
  echo "pg_dump is required; deployment stopped before changing the runtime or schema." >&2
  exit 1
fi

cd "$APP_ROOT/backend"
# Build dependencies beside the running environment. A failed download or
# incompatible requirement must leave the current API environment intact.
REQ_HASH="$(cat requirements.txt requirements-bootstrap.txt | sha256sum | cut -d ' ' -f 1)"
PYTHON_TAG="$(python3 -c 'import sys; print(sys.implementation.cache_tag)')"
NEXT_RUNTIME="$APP_ROOT/runtime/$PYTHON_TAG-$REQ_HASH"
mkdir -p "$APP_ROOT/runtime"
chmod 755 "$APP_ROOT/runtime"
if ! "$NEXT_RUNTIME/bin/python" -m scripts.check_runtime_requirements >/dev/null 2>&1; then
  # A damaged existing environment may itself be the active runtime. Never
  # repair that directory in place while its API process is still running.
  if [ -e "$NEXT_RUNTIME" ]; then
    NEXT_RUNTIME="$NEXT_RUNTIME-$DEPLOY_ID"
  fi
  (
    umask 022
    python3 -m venv "$NEXT_RUNTIME"
    "$NEXT_RUNTIME/bin/python" -m pip install --disable-pip-version-check --only-binary=:all: -r requirements-bootstrap.txt
    "$NEXT_RUNTIME/bin/python" -m pip install --disable-pip-version-check --only-binary=:all: -r requirements.txt
    "$NEXT_RUNTIME/bin/python" -m pip check
    "$NEXT_RUNTIME/bin/python" -m scripts.check_runtime_requirements
  )
fi
runuser -u www-data -- "$NEXT_RUNTIME/bin/python" -m scripts.check_runtime_requirements
runuser -u www-data -- "$NEXT_RUNTIME/bin/python" -c 'import app.main'
API_NEEDS_RESTORE=1
systemctl stop khaliduo-api
if [ -L "$APP_ROOT/venv" ]; then
  OLD_RUNTIME="$(readlink -f "$APP_ROOT/venv")"
else
  test -d "$APP_ROOT/venv"
  OLD_RUNTIME="$APP_ROOT/runtime/pre-managed-$DEPLOY_ID"
  mv "$APP_ROOT/venv" "$OLD_RUNTIME"
fi
RUNTIME_NEEDS_ROLLBACK=1
ln -s "$NEXT_RUNTIME" "$APP_ROOT/venv.next-$DEPLOY_ID"
mv -Tf "$APP_ROOT/venv.next-$DEPLOY_ID" "$APP_ROOT/venv"
if "$APP_ROOT/venv/bin/python" -m alembic current --check-heads >/dev/null; then
  echo "Database schema is already at the Alembic head."
else
  # Revision 54 adds ledger-wide constraints. Stop the old API briefly so its
  # writes cannot deadlock with PostgreSQL's validation locks. The EXIT trap
  # puts the old code back and restores the service if the migration fails.
  API_NEEDS_RESTORE=1
  systemctl stop khaliduo-api
  install -m 0600 /dev/null "$MIGRATION_LOG"
  migrated=0
  for attempt in 1 2 3; do
    if "$APP_ROOT/venv/bin/python" -m alembic upgrade head 2>&1 | tee -a "$MIGRATION_LOG"; then
      migrated=1
      break
    fi
    echo "Alembic upgrade attempt $attempt failed; retrying." >&2
    sleep $((attempt * 2))
  done
  if [ "$migrated" -ne 1 ]; then
    MIGRATION_FAILED=1
    exit 1
  fi
fi
# From here on the database is the new code's.
CODE_NEEDS_ROLLBACK=0
"$APP_ROOT/venv/bin/python" -m compileall -q app scripts
PYTHONPATH="$APP_ROOT/backend:$APP_ROOT" "$APP_ROOT/venv/bin/python" "$APP_ROOT/scripts/operations/hci_storage.py" --prepare --owner www-data
mkdir -p \
  /etc/systemd/system/khaliduo-api.service.d \
  /etc/systemd/system/khaliduo-dashboard.service.d
install -m 0644 \
  "$APP_ROOT/backend/deployment/systemd/capacity.conf" \
  /etc/systemd/system/khaliduo-api.service.d/capacity.conf
install -m 0644 \
  "$APP_ROOT/backend/deployment/systemd/reliability.conf" \
  /etc/systemd/system/khaliduo-api.service.d/reliability.conf
install -m 0644 \
  "$APP_ROOT/backend/deployment/systemd/reliability.conf" \
  /etc/systemd/system/khaliduo-dashboard.service.d/reliability.conf
systemctl daemon-reload
if [ "$API_NEEDS_RESTORE" -eq 1 ]; then
  systemctl start khaliduo-api
else
  systemctl restart khaliduo-api
fi
systemctl is-active --quiet khaliduo-api
curl -fsS --retry 10 --retry-delay 1 --retry-connrefused --max-time 10 \
  "http://127.0.0.1:8100/api/v1/health/db" >/dev/null
API_NEEDS_RESTORE=0
RUNTIME_NEEDS_ROLLBACK=0

cd "$DASHBOARD"
npm ci
KHALIDUO_OUTPUT_DIR="$NEXT_OUTPUT" \
KHALIDUO_PREVIOUS_WEB_OUTPUT="$DASHBOARD/.output" \
KHALIDUO_ASSET_PYTHON="$APP_ROOT/venv/bin/python" npm run build
test -s "$NEXT_OUTPUT/server/index.mjs"
test -s "$NEXT_OUTPUT/asset-generations.json"

systemctl stop khaliduo-dashboard
if [ -d "$DASHBOARD/.output" ]; then
  mv "$DASHBOARD/.output" "$ROLLBACK_OUTPUT"
fi
mv "$NEXT_OUTPUT" "$DASHBOARD/.output"
if ! systemctl start khaliduo-dashboard; then
  mv "$DASHBOARD/.output" "$DASHBOARD/.output.failed-$DEPLOY_ID"
  if [ -d "$ROLLBACK_OUTPUT" ]; then
    mv "$ROLLBACK_OUTPUT" "$DASHBOARD/.output"
  fi
  systemctl start khaliduo-dashboard
  echo "Dashboard deployment failed and was rolled back." >&2
  exit 1
fi
systemctl is-active --quiet khaliduo-dashboard

install -m 0755 \
  "$APP_ROOT/backend/deployment/systemd/khaliduo-healthcheck.sh" \
  /usr/local/sbin/khaliduo-healthcheck
install -m 0644 \
  "$APP_ROOT/backend/deployment/systemd/khaliduo-healthcheck.service" \
  /etc/systemd/system/khaliduo-healthcheck.service
install -m 0644 \
  "$APP_ROOT/backend/deployment/systemd/khaliduo-healthcheck.timer" \
  /etc/systemd/system/khaliduo-healthcheck.timer
systemctl enable khaliduo-healthcheck.timer

healthy=0
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 10 \
      "http://127.0.0.1:8100/api/v1/health/db" >/dev/null &&
    curl -fsS --max-time 10 \
      "http://127.0.0.1:3100/" >/dev/null; then
    healthy=1
    break
  fi
  sleep 2
done
if [ "$healthy" -ne 1 ]; then
  systemctl status khaliduo-api khaliduo-dashboard --no-pager
  exit 1
fi
systemctl start khaliduo-healthcheck.timer
trap - EXIT

AUDIT_PATH="$BACKUP_ROOT/audits/production-$DEPLOY_ID.json"
cd "$APP_ROOT/backend"
"$APP_ROOT/venv/bin/python" -m scripts.audit_production_state \
  --days 7 --fail-on-time-invariant | tee "$AUDIT_PATH"
chmod 600 "$AUDIT_PATH"

echo "APP_COMMIT=$(git -C "$APP_ROOT" rev-parse HEAD)"
echo "AUDIT_PATH=$AUDIT_PATH"
echo "HEALTH_TIMER=$(systemctl is-active khaliduo-healthcheck.timer)"
'@
$appDeployScript = $appDeployScript.
    Replace("__APP_ROOT__", $AppRoot).
    Replace("__EXPECTED_COMMIT__", $commit)

if ($ResumeDesktopPublish) {
    Write-Host "Resuming the uploaded Desktop publication; application deployment is skipped."
} elseif ($DesktopOnly) {
    Write-Host "Publishing the signed Desktop release without restarting the API or dashboard."
} else {
    Write-Host "Deploying backend, dashboard, health recovery, and production audit..."
    # Keep SSH stdin attached to the console so password authentication cannot
    # consume bytes from the remote Bash script. This also gives the user one
    # clean password prompt instead of mixing the prompt with pipeline input.
    # Windows here-strings can contain CRLF; Bash requires LF line endings.
    $appDeployPayload = [Convert]::ToBase64String(
        [Text.Encoding]::UTF8.GetBytes($appDeployScript.Replace("`r`n", "`n").Replace("`r", "`n"))
    )
    & ssh @sshArguments -o ServerAliveInterval=15 -o ServerAliveCountMax=3 $Server (
        "printf '%s' '$appDeployPayload' | base64 -d | bash"
    )
    if ($LASTEXITCODE -ne 0) {
        throw "Application deployment failed."
    }
}

if (-not $SkipDesktop) {
    $remoteStage = "/tmp/khaliduo-update-$version"
    if ($ResumeDesktopPublish) {
        Write-Host "Using the existing uploaded Desktop staging directory: $remoteStage"
    } else {
        Invoke-CheckedNative -FailureMessage "Unable to create the desktop staging directory" -Command {
            & ssh @sshArguments $Server "mkdir -p -- '$remoteStage' && chmod 700 -- '$remoteStage'"
        }
        Invoke-CheckedNative -FailureMessage "Desktop upload failed" -Command {
            & scp @sshArguments -- $installer $blockmap $latestYml "${Server}:$remoteStage/"
        }
    }

    $desktopPublishScript = @'
set -euo pipefail

STAGE="__STAGE__"
RELEASE="__APP_ROOT__/frontend/desktop-agent/release-khaliduo"
VERSION="__VERSION__"
EXPECTED_SHA512="__SHA512__"
EXPECTED_SIZE="__SIZE__"
BACKUP="/var/backups/khaliduo/desktop-$(date +%Y%m%d-%H%M%S)"

test -s "$STAGE/KhaliduoSetup.exe"
test -s "$STAGE/KhaliduoSetup.exe.blockmap"
test -s "$STAGE/latest.yml"
grep -Fqx "version: $VERSION" "$STAGE/latest.yml"

ACTUAL_SIZE="$(stat -c %s "$STAGE/KhaliduoSetup.exe")"
test "$ACTUAL_SIZE" = "$EXPECTED_SIZE"
ACTUAL_SHA512="$(
  openssl dgst -sha512 -binary "$STAGE/KhaliduoSetup.exe" |
    openssl base64 -A
)"
test "$ACTUAL_SHA512" = "$EXPECTED_SHA512"

mkdir -p "$RELEASE" "$BACKUP"
for file in KhaliduoSetup.exe KhaliduoSetup.exe.blockmap latest.yml; do
  if [ -f "$RELEASE/$file" ]; then
    cp -a "$RELEASE/$file" "$BACKUP/$file"
  fi
done

install -m 0644 \
  "$STAGE/KhaliduoSetup.exe" \
  "$RELEASE/KhaliduoSetup.exe.new"
install -m 0644 \
  "$STAGE/KhaliduoSetup.exe.blockmap" \
  "$RELEASE/KhaliduoSetup.exe.blockmap.new"
install -m 0644 "$STAGE/latest.yml" "$RELEASE/latest.yml.new"
mv -f "$RELEASE/KhaliduoSetup.exe.new" "$RELEASE/KhaliduoSetup.exe"
mv -f \
  "$RELEASE/KhaliduoSetup.exe.blockmap.new" \
  "$RELEASE/KhaliduoSetup.exe.blockmap"
mv -f "$RELEASE/latest.yml.new" "$RELEASE/latest.yml"

published=0
for attempt in $(seq 1 30); do
  if curl -fsS --connect-timeout 3 --max-time 10 \
      "http://127.0.0.1:8100/api/v1/updates/windows/latest.yml?ts=$(date +%s)" |
      grep -Fqx "version: $VERSION"; then
    published=1
    break
  fi
  sleep 2
done
test "$published" -eq 1
echo "DESKTOP_VERSION=$VERSION"
echo "DESKTOP_BACKUP=$BACKUP"
'@
    $desktopPublishScript = $desktopPublishScript.
        Replace("__STAGE__", $remoteStage).
        Replace("__APP_ROOT__", $AppRoot).
        Replace("__VERSION__", $version).
        Replace("__SHA512__", $expectedSha512).
        Replace("__SIZE__", [string]$expectedSize).
        Replace("__API_BASE_URL__", $ApiBaseUrl)

    Write-Host "Publishing signed Desktop $version..."
    # Normalize this payload too, including the desktop-only recovery path.
    $desktopPublishPayload = [Convert]::ToBase64String(
        [Text.Encoding]::UTF8.GetBytes($desktopPublishScript.Replace("`r`n", "`n").Replace("`r", "`n"))
    )
    & ssh @sshArguments -o ServerAliveInterval=15 -o ServerAliveCountMax=3 $Server (
        "printf '%s' '$desktopPublishPayload' | base64 -d | bash"
    )
    if ($LASTEXITCODE -ne 0) {
        throw "Desktop publication failed. The staged files were kept; rerun with -ResumeDesktopPublish."
    }
}

$health = Invoke-RestMethod -Uri "$ApiBaseUrl/health/db" -TimeoutSec 20
if (
    $health.data.database -ne "reachable" -or
    $health.data.schema -ne "ready"
) {
    throw "The public database health check did not report a ready schema."
}
$dashboard = Invoke-WebRequest -UseBasicParsing -Uri $DashboardUrl -TimeoutSec 20
if ($dashboard.StatusCode -ne 200) {
    throw "The dashboard returned HTTP $($dashboard.StatusCode)."
}
if (-not $SkipDesktop) {
    $publishedYml = (Invoke-WebRequest -UseBasicParsing -Uri (
        "$ApiBaseUrl/updates/windows/latest.yml?ts=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
    ) -TimeoutSec 20).Content
    if ($publishedYml -notmatch "(?m)^version:\s+$([regex]::Escape($version))\s*$") {
        throw "The public update feed does not expose Desktop $version."
    }
}

Write-Host ""
Write-Host "Production deployment verified."
Write-Host "Commit: $commit"
if (-not $SkipDesktop) {
    Write-Host "Desktop: $version"
}
Write-Host "API database: reachable; schema: ready"
Write-Host "Dashboard: HTTP $($dashboard.StatusCode)"
