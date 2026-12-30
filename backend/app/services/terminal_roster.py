"""One explicit company import. A roster can never create attendance or links."""

import re
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, insert, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.security import hash_token
from app.domain.terminal_names import proposals
from app.models import AdminUser, Company, Employee, TerminalRoster, TerminalRosterPerson
from app.services.audit import record_audit_log
from app.services.permissions import has_capability, has_company_data_scope, has_hr_authority

KIND = "terminal_roster"
LIMIT = 30


def _allowed(admin: AdminUser) -> None:
    if not (
        admin.status == "active"
        and admin.archived_at is None
        and has_hr_authority(admin)
        and has_company_data_scope(admin)
        and has_capability(admin, "devices.manage")
        and has_capability(admin, "people.view")
    ):
        raise ApiError("FORBIDDEN", "Company HR permissions required.", 403)


def _digest(code: str) -> str:
    return hash_token("roster-v1:" + code)


def _locked() -> ApiError:
    return ApiError("REVIEW_LOCKED", "A roster is already awaiting review.", 409)


def issue(db: Session, admin: AdminUser) -> dict:
    _allowed(admin)
    company = db.scalar(
        select(Company)
        .where(Company.id == admin.company_id, Company.status == "active")
        .with_for_update()
    )
    if company is None:
        raise ApiError("FORBIDDEN", "Inactive company.", 403)
    roster = db.scalar(
        select(TerminalRoster).where(TerminalRoster.company_id == company.id).with_for_update()
    )
    if roster is not None and roster.imported_at is not None:
        raise _locked()
    if roster is None:
        roster = TerminalRoster(company_id=company.id)
        db.add(roster)
    code = secrets.token_hex(10)
    roster.issued_by = admin.id
    roster.grant_digest = _digest(code)
    roster.expires_at = datetime.now(UTC) + timedelta(minutes=10)
    db.flush()
    record_audit_log(db, admin, "roster_code_issued", KIND, entity_id=roster.id)
    db.commit()
    return {"code": code, "expires_in": 600}


def _reject() -> ApiError:
    return ApiError("ROSTER_CODE_INVALID", "Use a current roster code from Fingerprints.", 403)


def _grant(db: Session, code: str, lock: bool = False):
    if not re.fullmatch("[a-f0-9]{20}", code):
        raise _reject()
    query = select(TerminalRoster).where(TerminalRoster.grant_digest == _digest(code))
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise _reject()
    expires = row.expires_at
    if (expires if expires.tzinfo else expires.replace(tzinfo=UTC)) <= datetime.now(UTC):
        raise _reject()
    issuer = db.scalar(
        select(AdminUser).where(
            AdminUser.company_id == row.company_id, AdminUser.id == row.issued_by
        )
    )
    company = db.scalar(
        select(Company.name).where(Company.id == row.company_id, Company.status == "active")
    )
    if not company or not issuer:
        raise _reject()
    _allowed(issuer)
    return row, issuer, company


def preview(db: Session, code: str) -> dict:
    row, _, company = _grant(db, code)
    if row.imported_at:
        raise _locked()
    return {"company": company}


def receive(db: Session, code: str, request_id, people: list[dict]) -> dict:
    row, issuer, _ = _grant(db, code, lock=True)
    receipt = {"request_id": str(request_id), "count": len(people)}
    if row.imported_at is not None:
        if row.request_id != request_id or row.count != len(people):
            raise _locked()
        existing = db.execute(
            select(TerminalRosterPerson.number, TerminalRosterPerson.name)
            .where(TerminalRosterPerson.roster_id == row.id)
            .limit(row.count)
        ).all()
        if dict(existing) != {p["number"]: p["name"] for p in people}:
            raise _locked()
        return receipt
    row.imported_at = datetime.now(UTC)
    row.request_id = request_id
    row.count = len(people)
    db.execute(insert(TerminalRosterPerson), [dict(p, roster_id=row.id) for p in people])
    record_audit_log(
        db, issuer, "roster_received", KIND, entity_id=row.id, details={"count": row.count}
    )
    db.commit()
    return receipt


def review(db: Session, admin: AdminUser, tab: str, page: int, search: str) -> dict:
    _allowed(admin)
    roster = db.scalar(select(TerminalRoster).where(TerminalRoster.company_id == admin.company_id))
    imported = roster is not None and roster.imported_at is not None
    employees = select(Employee.id, Employee.name, Employee.employee_code).where(
        Employee.company_id == admin.company_id,
        Employee.archived_at.is_(None),
        Employee.status == "active",
    )
    size = db.scalar(select(func.count()).select_from(employees.subquery()))
    data = {
        "imported_at": roster.imported_at.isoformat() if imported else None,
        "count": roster.count if imported else 0,
        "employees": size,
        "rows": [],
        "more": False,
    }
    if tab == "terminal" and not imported:
        return data
    if tab == "terminal":
        person = TerminalRosterPerson
        query = select(person.number, person.name).where(person.roster_id == roster.id)
        name, number = person.name, person.number
    else:
        query = employees
        name, number = Employee.name, Employee.employee_code
    if search.strip():
        value = search.strip().lower()
        query = query.where(
            or_(
                func.lower(name).contains(value, autoescape=True),
                func.lower(number).contains(value, autoescape=True),
            )
        )
    rows = db.execute(
        query.order_by(name, number).offset((page - 1) * LIMIT).limit(LIMIT + 1)
    ).all()
    data["more"] = len(rows) > LIMIT
    if tab == "employees":
        data["rows"] = [
            {"id": str(e.id), "name": e.name, "number": e.employee_code} for e in rows[:LIMIT]
        ]
    elif rows:
        # Two bounded lists, never a query per terminal user. Skip truncated indexes.
        pool = db.execute(employees.order_by(Employee.id).limit(3000)).all() if size <= 3000 else []
        data["rows"] = proposals(rows[:LIMIT], pool)
    return data
