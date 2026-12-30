"""One explicit company import. A roster can never create attendance or links."""

import re
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, insert, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.security import hash_token
from uuid import UUID
from app.models import (
    AdminUser,
    Company,
    Employee,
    TerminalEvent,
    TerminalPair,
    TerminalRoster,
    TerminalRosterPerson,
)
from app.services.audit import record_audit_log
from app.services.permissions import has_capability, has_company_data_scope, has_hr_authority

KIND = "terminal_roster"
LIMIT = 30


def _can_review(admin: AdminUser) -> bool:
    return (
        admin.status == "active"
        and admin.archived_at is None
        and has_hr_authority(admin)
        and has_company_data_scope(admin)
        and has_capability(admin, "devices.manage")
        and has_capability(admin, "people.view")
    )


def require_access(admin: AdminUser) -> None:
    if not _can_review(admin):
        raise ApiError("FORBIDDEN", "Company HR permissions required.", 403)


def _digest(code: str) -> str:
    return hash_token("roster-v1:" + code)


def _locked() -> ApiError:
    return ApiError("REVIEW_LOCKED", "A roster is already awaiting review.", 409)


def issue(db: Session, admin: AdminUser) -> dict:
    require_access(admin)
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
    if roster is not None and (roster.imported_at is not None or roster.terminal_tag):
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
    require_access(issuer)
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
    require_access(admin)
    roster = db.scalar(select(TerminalRoster).where(TerminalRoster.company_id == admin.company_id))
    pair = (
        db.scalar(
            select(TerminalPair).where(
                TerminalPair.company_id == admin.company_id, TerminalPair.active.is_(True)
            )
        )
        if roster and roster.terminal_tag
        else None
    )
    imported = roster is not None and roster.imported_at is not None
    employees = select(Employee.id, Employee.name, Employee.employee_code).where(
        Employee.company_id == admin.company_id,
        Employee.archived_at.is_(None),
        Employee.status == "active",
    )
    size = db.scalar(select(func.count()).select_from(employees.subquery()))
    data = {
        "imported_at": roster.imported_at.isoformat() if imported else None,
        "connection": {
            "id": str(pair.id),
            "mode": pair.mode,
            "last_seen": pair.last_seen.isoformat() if pair.last_seen else None,
            "directory_at": pair.directory_at.isoformat() if pair.directory_at else None,
        }
        if pair
        else None,
        "count": roster.count if imported else 0,
        "employees": size,
        "rows": [],
        "more": False,
    }
    if tab == "terminal" and not imported:
        return data
    if tab == "terminal":
        person = TerminalRosterPerson
        query = (
            select(
                person.number,
                person.name,
                person.present,
                select(TerminalEvent.occurred_at)
                .where(
                    TerminalEvent.roster_id == person.roster_id,
                    TerminalEvent.number == person.number,
                )
                .order_by(TerminalEvent.occurred_at.desc())
                .limit(1)
                .correlate(person)
                .scalar_subquery()
                .label("last_punch"),
                Employee.id,
                Employee.name.label("profile"),
                Employee.employee_code,
            )
            .outerjoin(
                Employee,
                and_(Employee.id == person.employee_id, Employee.company_id == admin.company_id),
            )
            .where(person.roster_id == roster.id)
        )
        name, number = person.name, person.number
    else:
        query = employees.outerjoin(
            TerminalRosterPerson,
            and_(
                TerminalRosterPerson.employee_id == Employee.id,
                TerminalRosterPerson.roster_id == (roster.id if roster else None),
            ),
        ).add_columns(TerminalRosterPerson.number)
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
            {"id": str(e.id), "name": e.name, "number": e.employee_code, "linked": e.number}
            for e in rows[:LIMIT]
        ]
    else:
        data["rows"] = [
            {
                "number": row.number,
                "name": row.name,
                "present": row.present,
                "last_punch": row.last_punch.isoformat() if row.last_punch else None,
                "employee": (
                    {"id": str(row.id), "name": row.profile, "code": row.employee_code}
                    if row.id
                    else None
                ),
            }
            for row in rows[:LIMIT]
        ]
    return data


def include_terminal_number(statement, admin: AdminUser):
    """Add a single indexed lookup to the authorized profile query only."""
    if not _can_review(admin):
        return statement
    number = (
        select(TerminalRosterPerson.number)
        .join(TerminalRoster)
        .where(
            TerminalRoster.company_id == admin.company_id,
            TerminalRosterPerson.employee_id == Employee.id,
        )
        .correlate(Employee)
        .scalar_subquery()
    )
    return statement.add_columns(number.label("terminal_number"))


def change_link(db: Session, admin: AdminUser, number: str, employee_id: UUID, action: str) -> dict:
    require_access(admin)
    if not has_capability(admin, "people.manage"):
        raise ApiError("FORBIDDEN", "People management required.", 403)
    # Serialize edits per company so two administrators cannot steal each other's assignments.
    roster = db.scalar(
        select(TerminalRoster)
        .where(
            TerminalRoster.company_id == admin.company_id, TerminalRoster.imported_at.is_not(None)
        )
        .with_for_update()
    )
    if roster is None:
        raise ApiError("ROSTER_REQUIRED", "Import names first.", 409)
    person = db.get(TerminalRosterPerson, (roster.id, number))
    query = select(Employee.id).where(
        Employee.id == employee_id, Employee.company_id == admin.company_id
    )
    if action == "link":
        query = query.where(Employee.archived_at.is_(None), Employee.status == "active")
    if (
        not person
        or (action == "link" and not person.present)
        or db.scalar(query.with_for_update()) is None
    ):
        raise ApiError("UNAVAILABLE", "Check the terminal ID and employee.", 404)
    if action == "link":
        if person.employee_id == employee_id:
            return {"linked": True}
        taken = db.scalar(
            select(TerminalRosterPerson.number).where(
                TerminalRosterPerson.roster_id == roster.id,
                TerminalRosterPerson.employee_id == employee_id,
            )
        )
        if person.employee_id or taken:
            raise ApiError("ALREADY_LINKED", "Unlink the previous assignment first.", 409)
        person.employee_id = employee_id
    else:
        if person.employee_id != employee_id:
            raise ApiError("STALE_LINK", "Link changed. Refresh and try again.", 409)
        person.employee_id = None
    record_audit_log(
        db,
        admin,
        "terminal_" + action,
        KIND,
        entity_id=employee_id,
        details={"roster_id": str(roster.id), "number": number},
    )
    db.commit()
    return {"linked": action == "link"}
