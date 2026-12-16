"""Spec 022: import job descriptions from the handbook JSON file (command line).

python -m app.jobs.import_job_descriptions --file PATH [--dry-run | --apply --created-by EMAIL] [--company UUID]

Same code as the HR import screen (``services.job_description_import``). Dry run
is the default and writes nothing. Apply creates Drafts for pre-selected
records (sure / likely / confirmed by owner hint and exactly one current
employee with that name) and Unassigned records for the rest, writes one
audit entry and never sends anything. Prints counts only, never names or
job description text. The database comes from the usual settings.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.database.session import get_sessionmaker
from app.models import AdminUser, Company
from app.services import job_description_import as importer
from app.services.permissions import has_hr_authority


def _company(db: Session, company: str | None) -> UUID:
    if company:
        company_id = UUID(company)
        if db.get(Company, company_id) is None:
            raise SystemExit("Company not found.")
        return company_id
    ids = list(db.scalars(select(Company.id).limit(2)))
    if len(ids) != 1:
        raise SystemExit("More than one company: pass --company.")
    return ids[0]


def _admin(db: Session, company_id: UUID, email: str) -> AdminUser:
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.company_id == company_id,
            func.lower(AdminUser.email) == email.strip().lower(),
            AdminUser.status == "active",
            AdminUser.archived_at.is_(None),
        )
    )
    if admin is None or not has_hr_authority(admin):
        raise SystemExit("--created-by must be an active HR or general admin email.")
    return admin


def run(argv: list[str] | None = None, *, session_factory=None, out=None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.jobs.import_job_descriptions")
    parser.add_argument("--file", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="count only (the default)")
    mode.add_argument("--apply", action="store_true", help="create drafts and Unassigned records")
    parser.add_argument("--created-by", help="active HR or general admin email (required with --apply)")
    parser.add_argument("--company", help="company id (needed when there is more than one)")
    args = parser.parse_args(argv)
    out = out or sys.stdout
    if args.apply and not args.created_by:
        parser.error("--apply needs --created-by")
    try:
        raw = args.file.read_bytes()
    except OSError:
        raise SystemExit("The file cannot be read.") from None
    factory = session_factory or get_sessionmaker()
    with factory() as db:
        company_id = _company(db, args.company)
        admin = _admin(db, company_id, args.created_by) if args.apply else None
        try:
            parsed = importer.parse(importer.load_json(raw))
            suggestions = importer.match(db, company_id, parsed.records)
            counts = importer.counts(suggestions)
            print(" ".join(f"{key}={value}" for key, value in counts.items()), file=out)
            if not args.apply:
                print("dry-run: nothing written", file=out)
                return 0
            created = importer.apply(
                db, company_id, admin, parsed, importer.default_decisions(suggestions), source="cli"
            )
        except ApiError as error:
            details = " ".join(f"{key}={value}" for key, value in error.details.items())
            print(f"error={error.code} {details}".strip(), file=sys.stderr)
            return 2
        print(" ".join(f"{key}={value}" for key, value in created.items()), file=out)
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
