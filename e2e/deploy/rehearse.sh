#!/bin/bash
# The real production deploy, start to end, on an invented server in a local container. Nothing outside it is touched.
#   bash e2e/deploy/rehearse.sh [old code, default the commit of main this branch contains] [revision that fails, default 20261231_000098]
# Needs Docker and about ten minutes. Uses the last commit, not uncommitted changes.
set -euo pipefail
export MSYS_NO_PATHCONV=1
here="$(cd "$(dirname "$0")" && pwd)"; cd "$here"
old="$(git rev-parse "${1:-$(git merge-base HEAD origin/main)}")"; new="$(git rev-parse HEAD)"; fails="${2:-20261231_000098}"
stage="$(mktemp -d)"; trap 'docker rm -f khaliduo-deploy-rehearsal >/dev/null 2>&1; rm -rf "$stage"' EXIT
git tag -f rehearsal-old "$old" >/dev/null; git tag -f rehearsal-new "$new" >/dev/null
git -C "$(git rev-parse --show-toplevel)" bundle create "$(cygpath -m "$stage" 2>/dev/null || echo "$stage")/repo.bundle" rehearsal-old rehearsal-new 2>/dev/null
git tag -d rehearsal-old rehearsal-new >/dev/null
cp Dockerfile systemctl smoke.py server.sh "$stage/"; sed -i 's/\r$//' "$stage"/{Dockerfile,systemctl,smoke.py,server.sh}
mount="$(cygpath -m "$stage" 2>/dev/null || echo "$stage")"
docker build -q -t khaliduo-deploy-rehearsal "$mount" >/dev/null
docker rm -f khaliduo-deploy-rehearsal >/dev/null 2>&1 || true
docker run -d --name khaliduo-deploy-rehearsal --memory 6g -v "$mount:/r:ro" khaliduo-deploy-rehearsal sleep infinity >/dev/null
docker exec khaliduo-deploy-rehearsal bash /r/server.sh "$fails"
