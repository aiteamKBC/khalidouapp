"""Load KBC Word papers that are not yet in a LOCAL database as DRAFT tests (spec 013).

Usage (dry run, the default; reads only the folder):
    python scripts/operations/load_assessment_papers.py FOLDER
Check which codes already exist in a local database (read-only):
    python scripts/operations/load_assessment_papers.py FOLDER --database-url URL
Write drafts (never publishes):
    python scripts/operations/load_assessment_papers.py FOLDER --apply \
        --database-url URL --company-id UUID --admin-email HR_EMAIL

Rules:
- FOLDER must be outside this Git repository (source papers and answer keys
  are never committed). Key documents are read from sub-folders whose name
  contains "Assessor Materials" and matched to papers by their code prefix.
- --database-url must be a loopback PostgreSQL URL (127.0.0.1, localhost, ::1)
  or a local SQLite file, and must not equal backend/.env DATABASE_URL. The
  .env file is read only to compare; its value is never printed.
- Output is counts, codes, item IDs and generic problem messages only. It never
  prints question text, options, passages or answer keys.
- Answer keys are encrypted with this process's environment (the same
  SALARY_ENCRYPTION_KEY / JWT_SECRET_KEY as the local backend that will read
  them). Existing codes are skipped, never overwritten.
"""

import argparse
import json
import sys
from pathlib import Path
from uuid import UUID

REPOSITORY = Path(__file__).resolve().parents[2]
BACKEND = REPOSITORY / "backend"
LOOPBACK = {"127.0.0.1", "localhost", "::1"}

if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


class Refused(Exception):
    """A safety rule stopped the run. The message never contains secrets."""


def env_database_url(env_file: Path) -> str:
    if not env_file.is_file():
        return ""
    for line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if line.startswith("DATABASE_URL="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def _identity(url: str):
    from sqlalchemy.engine import make_url

    parsed = make_url(url)
    host = (parsed.host or "").lower()
    return (
        parsed.get_backend_name(),
        "loopback" if host in LOOPBACK else host,
        parsed.port or (5432 if parsed.get_backend_name() == "postgresql" else None),
        parsed.database,
        parsed.username,
    )


def check_database_url(url: str, env_file: Path) -> None:
    from sqlalchemy.engine import make_url
    from sqlalchemy.exc import ArgumentError

    try:
        parsed = make_url(url)
    except ArgumentError:
        raise Refused("The database URL could not be read.") from None
    backend = parsed.get_backend_name()
    if backend == "sqlite":
        if not parsed.database or parsed.database == ":memory:":
            raise Refused("Give a local SQLite file, not an in-memory database.")
    elif backend == "postgresql":
        if (parsed.host or "").lower() not in LOOPBACK:
            raise Refused(
                "Only a loopback database (127.0.0.1, localhost, ::1) is allowed."
            )
    else:
        raise Refused("Only local PostgreSQL or SQLite databases are supported.")
    configured = env_database_url(env_file)
    if configured:
        try:
            same = _identity(configured) == _identity(url)
        except ArgumentError:
            same = configured.strip() == url.strip()
        if same:
            raise Refused(
                "This is the database configured in backend/.env. Use a separate one."
            )


def check_folder(folder: Path) -> Path:
    folder = folder.resolve()
    if not folder.is_dir():
        raise Refused("The source folder does not exist.")
    if folder == REPOSITORY or REPOSITORY in folder.parents:
        raise Refused("Keep source papers outside the Git repository.")
    return folder


def _code(path: Path) -> str:
    stem = path.stem
    return stem.split(" - ", 1)[0].strip() if " - " in stem else ""


def discover(folder: Path) -> tuple[list[Path], dict[str, Path]]:
    papers, keys = [], {}
    for path in sorted(folder.rglob("*.docx")):
        if path.name.startswith("~$"):
            continue
        restricted = any(
            "assessor" in part.lower() for part in path.relative_to(folder).parts[:-1]
        )
        code = _code(path)
        if restricted:
            if code and code not in keys:
                keys[code] = path
        elif code:
            papers.append(path)
    return papers, keys


def parse_all(folder: Path) -> list[dict]:
    from app.core.exceptions import ApiError
    from app.services.assessment_import import parse_word

    papers, keys = discover(folder)
    results = []
    for path in papers:
        code = _code(path)
        key_path = keys.get(code)
        entry = {
            "code": code,
            "file": path.name,
            "has_key_document": key_path is not None,
        }
        try:
            parsed = parse_word(
                path.name,
                path.read_bytes(),
                key_path.read_bytes() if key_path else None,
            )
        except ApiError as error:
            entry.update(
                items=0, keys=0, problems=[{"message": error.message}], parsed=None
            )
        else:
            entry.update(
                items=len(parsed.items),
                keys=len(parsed.keys),
                problems=parsed.problems,
                parsed=parsed,
                kind="questionnaire"
                if parsed.items and parsed.items[0]["kind"] == "scale"
                else "exam",
            )
        results.append(entry)
    return results


def _summary(entry: dict, existing: set[str] | None) -> dict:
    # Counts, IDs and generic messages only: never question or key text.
    return {
        "code": entry["code"],
        "items": entry["items"],
        "keys": entry["keys"],
        "has_key_document": entry["has_key_document"],
        "already_in_database": None if existing is None else entry["code"] in existing,
        "problems": [
            {
                key: value
                for key, value in problem.items()
                if key in {"row", "item_id", "message"}
            }
            for problem in entry["problems"][:50]
        ],
    }


def run(args, env_file: Path) -> dict:
    folder = check_folder(Path(args.folder))
    if args.apply and not args.database_url:
        raise Refused("--apply needs an explicit --database-url.")
    if args.database_url:
        check_database_url(args.database_url, env_file)
    entries = parse_all(folder)
    existing = None
    engine = None
    if args.database_url:
        from sqlalchemy import create_engine, select

        from app.models.hci_content import HciInstrument

        options = (
            {"connect_timeout": 5} if args.database_url.startswith("postgresql") else {}
        )
        engine = create_engine(args.database_url, connect_args=options)
        if args.apply and not args.company_id:
            raise Refused("--apply needs --company-id and --admin-email.")
        with engine.connect() as connection:
            statement = select(HciInstrument.code)
            if args.company_id:
                statement = statement.where(
                    HciInstrument.company_id == UUID(args.company_id)
                )
            existing = set(connection.execute(statement).scalars())
    result = {
        "apply": bool(args.apply),
        "papers": len(entries),
        "items": sum(entry["items"] for entry in entries),
        "keys": sum(entry["keys"] for entry in entries),
        "published": 0,
        "details": [_summary(entry, existing) for entry in entries],
    }
    if not args.apply:
        return result
    from sqlalchemy.orm import sessionmaker

    from app.models import AdminUser
    from app.services.assessment_access import access_for
    from app.services.assessment_import import save_import

    loaded = skipped = failed = 0
    factory = sessionmaker(engine, expire_on_commit=False, autoflush=False)
    with factory() as db:
        admin = db.scalar(
            select(AdminUser).where(
                AdminUser.company_id == UUID(args.company_id),
                AdminUser.email == args.admin_email,
                AdminUser.status == "active",
            )
        )
        if admin is None:
            raise Refused("The admin was not found in that company.")
        access = access_for(db, admin)
        if not access.is_hr:
            raise Refused("Loading papers needs an HR or General Admin account.")
        for entry in entries:
            if entry["parsed"] is None or entry["code"] in existing:
                skipped += 1
                continue
            kind = entry["kind"]
            try:
                save_import(
                    db,
                    access,
                    entry["parsed"],
                    code=entry["code"],
                    title=entry["parsed"].title or entry["code"],
                    track="open" if kind == "questionnaire" else "exam",
                    kind=kind,
                    source_name=entry["file"],
                )
                loaded += 1
            except Exception:  # noqa: BLE001 - one bad paper must not stop the rest
                db.rollback()
                failed += 1
    engine.dispose()
    result.update(loaded_drafts=loaded, skipped=skipped, failed=failed)
    return result


def main(argv=None, env_file: Path | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("folder")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--database-url")
    parser.add_argument("--company-id")
    parser.add_argument("--admin-email")
    args = parser.parse_args(argv)
    try:
        result = run(args, env_file or BACKEND / ".env")
    except Refused as error:
        print(json.dumps({"status": "refused", "message": str(error)}))
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
