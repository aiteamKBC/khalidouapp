#!/bin/bash
# Runs inside the container of rehearse.sh.
set -uo pipefail
FAILS="$1"; R=/var/www/khalidouapp; wrong=0
check() { if [ "$2" = "$3" ]; then echo "  ok     $1: $2"; else echo "  WRONG  $1: $2, expected $3"; wrong=1; fi; }
commit() { git -C /srv/repo.git rev-parse "$1^{commit}"; }
main_is() { git -C /srv/repo.git update-ref refs/heads/main "$(commit "$1")"; }
revision() { su postgres -c "psql -Atc 'select version_num from alembic_version' khaliduo"; }
health() { curl -fsS --retry 40 --retry-delay 1 --retry-connrefused http://127.0.0.1:8100/api/v1/health/db >/dev/null 2>&1; }
# As deploy-production.ps1 sends it to the server.
by_script() { git -C /srv/repo.git show main:frontend/scripts/deploy-production.ps1 | tr -d '\r' | sed -n "/^\$appDeployScript = @'/,/^'@/p" | sed '1d;$d' |
  sed "s#__APP_ROOT__#$R#g;s#__EXPECTED_COMMIT__#$(commit main)#g" | base64 -w0 | base64 -d | bash; }
# The Python of the GitHub workflow, word for word.
by_workflow() { git -C /srv/repo.git show main:.github/workflows/deploy-production.yml | python3 -c '
import sys; s = sys.stdin.read().replace("\r", ""); i = s.index("<<\x27PY\x27\n") + 7
print("\n".join(line[10:] for line in s[i : s.index("\n          PY\n", i)].split("\n")))' > /tmp/workflow.py; python3 - "$(commit main)" < /tmp/workflow.py; }
deploy() { local s=$SECONDS; "$1" > "$2" 2>&1; code=$?; echo "  deploy ended with $code after $((SECONDS - s)) s"; }
facts() { grep -hE "^(MIGRATION FAILED|DATABASE_REVISION|FAILED_MIGRATION|The old code|The API|THE )" "$1" | sed 's/^/  | /'; }
smoke() { python3 /r/smoke.py "$1" ${2:+"$2"} | tee /tmp/smoke.txt | sed 's/^/  | /'; grep -q "WRONG: 0" /tmp/smoke.txt && { [ -z "${2:-}" ] || grep -q "before the upgrade: none" /tmp/smoke.txt; } || wrong=1; }
on_the_old_code() { check "code" "$(git -C $R rev-parse HEAD)" "$OLD"; check "revision" "$(revision)" "$1"; health; check "api" "$(systemctl is-active khaliduo-api)" active; smoke /tmp/after.json /tmp/before.json; }

cp /r/systemctl /usr/local/bin/systemctl; chmod 755 /usr/local/bin/systemctl
git config --global user.email r@example.invalid; git config --global user.name rehearsal; git config --global init.defaultBranch main
su postgres -c "/usr/lib/postgresql/15/bin/pg_ctl -D /var/lib/postgresql/15/main -o '-c config_file=/etc/postgresql/15/main/postgresql.conf -c fsync=off' -l /tmp/pg.log -w start" >/dev/null
su postgres -c "psql -qc \"CREATE ROLE khaliduo SUPERUSER LOGIN PASSWORD 'rehearsal'\" -c 'CREATE DATABASE khaliduo OWNER khaliduo'"
git clone -q --bare /r/repo.bundle /srv/repo.git 2>/dev/null; git clone -q /srv/repo.git /srv/work 2>/dev/null; cd /srv/work
git checkout -q -B main rehearsal-new; F="$(ls backend/alembic/versions/${FAILS}_*.py)"; cp "$F" /tmp/whole.py
python3 - "$F" <<'P'
import re, sys
path = sys.argv[1]; s = open(path).read(); i = re.compile(r"^def ", re.M).search(s, s.index("def upgrade") + 1).start()
open(path, "w").write(s[:i].rstrip() + '\n    op.execute("SELECT 1/0")  # the fault of the rehearsal\n\n\n' + s[i:])
P
git commit -qam "$FAILS fails on purpose"; git tag broken; cp /tmp/whole.py "$F"; git commit -qam "$FAILS repaired"; git tag repaired; git push -q /srv/repo.git broken repaired
main_is rehearsal-old; git -C /srv/repo.git symbolic-ref HEAD refs/heads/main; git clone -q /srv/repo.git $R; OLD="$(commit rehearsal-old)"; cd $R/backend
cat > .env <<X
APP_ENV=production
DATABASE_URL=postgresql://khaliduo:rehearsal@127.0.0.1:5432/khaliduo
JWT_SECRET_KEY=$(openssl rand -hex 32)
DEVICE_TOKEN_SECRET=$(openssl rand -hex 32)
SALARY_ENCRYPTION_KEY=$(openssl rand -hex 32)
CORS_ORIGINS=["https://rehearsal.example.invalid"]
APP_PUBLIC_URL=https://rehearsal.example.invalid
TASK_POINTS_ENABLED=true
X
chmod 640 .env; chgrp www-data .env; mkdir -p storage; chown -R www-data storage
python3 -m venv ../venv; ../venv/bin/pip install -q --disable-pip-version-check --only-binary=:all: -r requirements-bootstrap.txt -r requirements.txt
../venv/bin/python -m alembic upgrade head >/tmp/first.log 2>&1 || tail -3 /tmp/first.log
APP_ENV=testing E2E_SEED_OUT=/tmp/seed.json PYTHONPATH=. ../venv/bin/python ../e2e/seed/seed_e2e.py >/dev/null
../venv/bin/python -c 'import json; from app.main import app; json.dump(app.openapi(), open("/tmp/openapi.json", "w"))' 2>/dev/null
systemctl start khaliduo-api; health; HEAD_OF_OLD="$(revision)"
HALF="$(grep -oP '^down_revision = "\K[^"]+' "/srv/work/$F")"
echo "The server before: code ${OLD:0:8}, database $HEAD_OF_OLD"; smoke /tmp/before.json

echo; echo "A. $FAILS fails. All revisions of one upgrade share a transaction, so the database stays where it was."
main_is broken; deploy by_script /tmp/a.log; facts /tmp/a.log; check "deploy" $code 1; on_the_old_code "$HEAD_OF_OLD"
echo; echo "B. The same on a database that is already half-way, at $HALF"
systemctl stop khaliduo-api; (cd /srv/work/backend && cp $R/backend/.env .env && $R/venv/bin/python -m alembic upgrade "$HALF" >/dev/null 2>&1); systemctl start khaliduo-api; health
deploy by_script /tmp/b.log; facts /tmp/b.log; check "deploy" $code 1; on_the_old_code "$HALF"
echo; echo "C. $FAILS is repaired, but another connection keeps a table open: the lock timeout"
main_is repaired; su postgres -c "psql khaliduo -qc 'BEGIN; SELECT count(*) FROM admin_users; SELECT count(*) FROM work_sessions; SELECT pg_sleep(300);'" >/dev/null 2>&1 &
sleep 1; deploy by_script /tmp/c.log; facts /tmp/c.log; check "lock timeouts" "$(grep -c '^psycopg.errors.LockNotAvailable' /tmp/c.log)" 3; check "deploy" $code 1; on_the_old_code "$HALF"
su postgres -c "psql khaliduo -qAtc \"select pg_terminate_backend(pid) from pg_stat_activity where query like '%pg_sleep%' and pid <> pg_backend_pid()\"" >/dev/null
echo; echo "D. The connection is gone. The workflow deploys again and carries on from $HALF to the end"
deploy by_workflow /tmp/d.log; grep "Running upgrade" /tmp/d.log | sed 's/.*Running upgrade /  | /' | cut -c1-70; check "deploy" $code 0; [ $code = 0 ] || tail -15 /tmp/d.log
check "code" "$(git -C $R rev-parse HEAD)" "$(commit repaired)"; check "revision" "$(revision)" "$(cd $R/backend && ../venv/bin/python -m alembic heads 2>/dev/null | cut -d' ' -f1)"
check "api" "$(systemctl is-active khaliduo-api)" active; check "website" "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/)" 200; smoke /tmp/end.json
echo; [ $wrong = 0 ] && echo "ALL AS EXPECTED" || echo "SOMETHING IS WRONG"; exit $wrong
