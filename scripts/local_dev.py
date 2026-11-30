"""Persistent, loopback-only development; never reads backend/.env or real employee data."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
LOCAL = ROOT / ".local-dev"
WINDOWS = os.name == "nt"
PYTHON = BACKEND / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")
DB_PORT, API_PORT, WEB_PORT = 55434, 8020, 5180
DB_NAME = "khaliduo_local"


def run(args, *, cwd=ROOT, env=None, **kwargs):
    return subprocess.run([str(arg) for arg in args], cwd=cwd, env=env,
                          check=True, **({"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}), **kwargs)


def local_directory():
    if LOCAL.is_symlink() or LOCAL.resolve().parent != ROOT.resolve():
        raise RuntimeError("Local data directory must stay inside this checkout")
    LOCAL.mkdir(mode=0o700, exist_ok=True)


def state(*, create=False):
    local_directory()
    target = LOCAL / "state.json"
    if target.is_symlink():
        raise RuntimeError("Local state cannot be a symlink")
    if not target.exists():
        if not create:
            raise RuntimeError("Run setup first; existing .env files are never imported automatically")
        values = {key: secrets.token_urlsafe(36) for key in ["db", "jwt", "device", "admin", "employee"]}
        # A Fernet key is 32 random bytes encoded with URL-safe base64.
        import base64
        values["salary"] = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()
        values["database_engine"] = "portable" if WINDOWS else "docker"
        with target.open("x", encoding="utf8") as output:
            os.chmod(target, 0o600)
            json.dump(values, output)
    values = json.loads(target.read_text(encoding="utf8"))
    for key in ["db", "jwt", "device", "admin", "employee", "salary"]:
        if not isinstance(values.get(key), str) or len(values[key]) < 24:
            raise RuntimeError("Local state is incomplete; retain it and investigate instead of rotating keys")
    if values.get("database_engine") != ("portable" if WINDOWS else "docker"):
        raise RuntimeError("Do not share .local-dev across machines or change database engines in place")
    return values


def environment(values):
    # Do not inherit DATABASE_URL, mail credentials, VITE values or app settings.
    allowed = {"PATH", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "COMSPEC",
               "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOME", "LANG", "LC_ALL",
               "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"}
    result = {key: value for key, value in os.environ.items() if key in allowed}
    result.update({
        "PYTHONPATH": str(BACKEND), "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1",
        "APP_ENV": "development", "APP_NAME": "Khaliduo Local Development",
        "DATABASE_URL": f"postgresql+psycopg://{DB_NAME}:{quote(values['db'], safe='')}@127.0.0.1:{DB_PORT}/{DB_NAME}",
        "JWT_SECRET_KEY": values["jwt"], "DEVICE_TOKEN_SECRET": values["device"],
        "SALARY_ENCRYPTION_KEY": values["salary"],
        "CORS_ORIGINS": json.dumps([f"http://127.0.0.1:{WEB_PORT}", f"http://localhost:{WEB_PORT}"]),
        "APP_PUBLIC_URL": f"http://127.0.0.1:{WEB_PORT}",
        "SCREENSHOT_STORAGE_PATH": str(LOCAL / "screenshots"), "SCREENSHOT_STORAGE_TYPE": "local",
        "DESKTOP_INSTALLER_PATH": str(LOCAL / "no-installer.exe"),
        "DESKTOP_UPDATE_DIRECTORY": str(LOCAL / "no-published-updates"),
        "EMPLOYEE_DAY_RIBBON_ENABLED": "false", "FORCE_LATEST_AGENT_UPDATE": "false",
        "IP_GEOLOCATION_URL": "", "GRAPH_TENANT_ID": "", "GRAPH_CLIENT_ID": "",
        "GRAPH_CLIENT_SECRET": "", "SMTP_HOST": "", "SMTP_USER": "", "SMTP_PASSWORD": "",
        "VITE_API_BASE_URL": f"http://127.0.0.1:{API_PORT}/api/v1",
        "VITE_DESKTOP_DOWNLOAD_URL": "",
    })
    return result


def require_tools():
    if sys.version_info[:2] != (3, 12):
        raise RuntimeError("Use Python 3.12, matching CI: py -3.12 scripts/local_dev.py setup")
    if not shutil.which("node") or not shutil.which("npm.cmd" if WINDOWS else "npm"):
        raise RuntimeError("Install Node.js 24 (including npm), then rerun setup")
    version = subprocess.check_output(["node", "--version"], text=True).strip()
    if not version.startswith("v24."):
        raise RuntimeError("Use Node.js 24, matching the repository CI and package engine range")


def portable(*args):
    executable = ROOT / "e2e/.tools/postgres/bin" / (args[0] + ".exe")
    with (LOCAL / "postgres-tools.log").open("ab") as log:
        return subprocess.run([str(executable), *map(str, args[1:])], cwd=LOCAL,
                              stdout=log, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)


def database(values, *, stop=False):
    if WINDOWS:
        data = LOCAL / "postgres"
        if data.is_symlink() or data.resolve().parent != LOCAL.resolve():
            raise RuntimeError("Refusing a database directory outside the local workspace")
        running = data.exists() and portable("pg_ctl", "-D", data, "status").returncode == 0
        if running:
            lines = (data / "postmaster.pid").read_text().splitlines()
            if Path(lines[1]).resolve() != data.resolve() or int(lines[3]) != DB_PORT:
                raise RuntimeError("Existing local PostgreSQL identity/port differs; do not stop it")
        if stop:
            if running:
                portable("pg_ctl", "-D", data, "-m", "fast", "-w", "stop").check_returncode()
            return
        if running:
            return
        with socket.socket() as probe:
            if probe.connect_ex(("127.0.0.1", DB_PORT)) == 0:
                raise RuntimeError(f"Port {DB_PORT} is already owned by another process; nothing was stopped")
        if not (data / "PG_VERSION").exists():
            password = LOCAL / "postgres-password"
            if password.is_symlink():
                raise RuntimeError("Password file cannot be a symlink")
            password.write_text(values["db"], encoding="utf8"); password.chmod(0o600)
            portable("initdb", "-D", data, "-U", DB_NAME, "--encoding=UTF8", "--locale=C",
                     "--auth=scram-sha-256", "--pwfile", password).check_returncode()
        portable("pg_ctl", "-D", data, "-l", LOCAL / "postgres.log", "-o",
                 f"-h 127.0.0.1 -p {DB_PORT} -c shared_buffers=32MB -c max_connections=50",
                 "-w", "start").check_returncode()
    else:
        if not shutil.which("docker"):
            raise RuntimeError("Install/start local Docker with Compose, then rerun setup")
        clean = environment(values)
        context = json.loads(subprocess.check_output(["docker", "context", "inspect"], text=True, env=clean))[0]
        endpoint = context["Endpoints"]["docker"]["Host"]
        if not endpoint.startswith(("unix://", "npipe://")):
            raise RuntimeError("Docker must use a local daemon, not a remote context")
        config = LOCAL / "postgres.env"
        config.write_text("KHALIDUO_LOCAL_DB_PASSWORD=" + values["db"] + "\n", encoding="utf8")
        config.chmod(0o600)
        command = ["docker", "compose", "--project-name", "khaliduo-local", "--env-file", config,
                   "-f", ROOT / "local-dev.compose.yml"]
        run(command + (["stop", "postgres"] if stop else ["up", "-d", "--wait", "postgres"]), env=clean)


def setup():
    require_tools(); values = state(create=True)
    venv = BACKEND / ".venv"
    if venv.is_symlink() or (venv.exists() and venv.resolve().parent != BACKEND.resolve()):
        raise RuntimeError("Keep backend/.venv inside this checkout; a shared environment was not modified")
    if not PYTHON.exists():
        run([sys.executable, "-m", "venv", BACKEND / ".venv"])
    version = json.loads(subprocess.check_output([str(PYTHON), "-c",
        "import sys,json;print(json.dumps(list(sys.version_info[:2])))"], text=True))
    if version != [3, 12]:
        raise RuntimeError("Existing backend/.venv must use Python 3.12; use a clean checkout, do not delete existing work")
    run([PYTHON, "-m", "pip", "install", "-r", BACKEND / "requirements-test.txt"])
    run(["npm.cmd" if WINDOWS else "npm", "ci", "--include=dev"], cwd=ROOT / "frontend/admin-dashboard")
    if WINDOWS:
        run([PYTHON, ROOT / "e2e/tools/setup.py", "--only", "postgres"])
    database(values)
    env = environment(values)
    code = """import os,psycopg
from sqlalchemy.engine import make_url
url=make_url(os.environ['DATABASE_URL'])
assert url.host=='127.0.0.1' and url.port==55434 and url.database=='khaliduo_local'
with psycopg.connect(host=url.host,port=url.port,user=url.username,password=url.password,dbname='postgres',autocommit=True) as db:
    if not db.execute('select 1 from pg_database where datname=%s',(url.database,)).fetchone():
        db.execute('create database khaliduo_local')
"""
    run([PYTHON, "-c", code], cwd=LOCAL, env=env)
    migrate = """import sys
from alembic.config import Config
from alembic import command
from pathlib import Path
root=Path(sys.argv[1]);config=Config(str(root/'alembic.ini'))
config.set_main_option('script_location',str(root/'alembic'))
command.upgrade(config,'head')
"""
    run([PYTHON, "-c", migrate, BACKEND], cwd=LOCAL, env=env)
    seed = dict(env, SEED_COMPANY_NAME="Khaliduo Local Development", SEED_ADMIN_NAME="Local Manager",
                SEED_ADMIN_EMAIL="manager@khaliduo.example.com", SEED_ADMIN_PASSWORD=values["admin"],
                SEED_EMPLOYEE_NAME="Local Employee", SEED_EMPLOYEE_EMAIL="employee@khaliduo.example.com",
                SEED_EMPLOYEE_PASSWORD=values["employee"])
    run([PYTHON, "-m", "app.cli.seed"], cwd=LOCAL, env=seed)
    credentials = LOCAL / "credentials.txt"
    credentials.write_text(f"LOCAL DEVELOPMENT ONLY\nWeb: http://127.0.0.1:{WEB_PORT}\n"
                           f"Admin: manager@khaliduo.example.com\nPassword: {values['admin']}\n"
                           f"Employee: employee@khaliduo.example.com\nPassword: {values['employee']}\n", encoding="utf8")
    credentials.chmod(0o600)
    print("Local database migrated and seeded; existing local data and keys retained.")
    print("Local-only login details: .local-dev/credentials.txt")
    print("Start API: python scripts/local_dev.py api\nStart web: python scripts/local_dev.py web")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "api", "web", "stop-db"])
    action = parser.parse_args().action
    if action == "setup":
        setup(); return
    values = state(); env = environment(values)
    if action == "stop-db":
        database(values, stop=True)
    elif action == "api":
        database(values)
        run([PYTHON, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(API_PORT),
             "--reload", "--reload-dir", BACKEND / "app"], cwd=LOCAL, env=env)
    else:
        run(["npm.cmd" if WINDOWS else "npm", "run", "dev", "--", "--host", "127.0.0.1",
             "--port", str(WEB_PORT), "--strictPort"], cwd=ROOT / "frontend/admin-dashboard", env=env)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Local setup stopped: {error}", file=sys.stderr)
        raise SystemExit(1)
