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
from app.models.terminal_roster import TerminalProfileLabel
from app.services.terminal_leases import current_mode, overview
from app.services.terminal_attendance import attach_open_events, wall_now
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
            **overview(db, pair),
            "mode": current_mode(pair),
            "last_seen": pair.last_seen.isoformat() if pair.last_seen else None,
            "last_delivery_at": pair.last_delivery_at.isoformat()
            if pair.last_delivery_at
            else None,
            "last_device_at": pair.last_device_at.isoformat() if pair.last_device_at else None,
            "directory_at": pair.directory_at.isoformat() if pair.directory_at else None,
        }
        if pair
        else None,
        "count": roster.count if imported else 0,
        "employees": size,
        "rows": [],
        "more": False,
    }
    person = TerminalRosterPerson
    data["alerts"] = (
        db.scalar(
            select(func.count())
            .select_from(person)
            .where(person.roster_id == roster.id, person.change_token.is_not(None))
        )
        if imported
        else 0
    )
    if tab != "employees" and not imported:
        return data
    if tab != "employees":
        query = (
            select(
                person.number,
                person.name,
                person.present,
                person.label,
                person.previous_name,
                person.changed_at,
                person.change_kind,
                person.change_token,
                select(TerminalEvent.occurred_at)
                .where(
                    TerminalEvent.roster_id == person.roster_id,
                    TerminalEvent.number == person.number,
                    TerminalEvent.is_repeat.is_(False),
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
        if tab == "changes":
            query = query.where(person.change_token.is_not(None))
        name, number = person.name, person.number
    else:
        query = (
            employees.outerjoin(
                TerminalRosterPerson,
                and_(
                    TerminalRosterPerson.employee_id == Employee.id,
                    TerminalRosterPerson.roster_id == (roster.id if roster else None),
                ),
            )
            .outerjoin(
                TerminalProfileLabel,
                and_(
                    TerminalProfileLabel.employee_id == Employee.id,
                    TerminalProfileLabel.company_id == admin.company_id,
                ),
            )
            .add_columns(TerminalRosterPerson.number, TerminalProfileLabel.label)
        )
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
            {
                "id": str(e.id),
                "name": e.name,
                "number": e.employee_code,
                "linked": e.number,
                **({"label": e.label} if e.label else {}),
            }
            for e in rows[:LIMIT]
        ]
    else:
        data["rows"] = [
            {
                "number": row.number,
                "name": row.name,
                "present": row.present,
                **({"label": row.label} if row.label else {}),
                **(
                    {
                        "change": {
                            "token": str(row.change_token),
                            "kind": row.change_kind,
                            "before": row.previous_name,
                            "at": row.changed_at.isoformat() if row.changed_at else None,
                        }
                    }
                    if row.change_token
                    else {}
                ),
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


def change_link(
    db: Session,
    admin: AdminUser,
    number: str,
    employee_id: UUID,
    action: str,
    expected_name: str | None = None,
) -> dict:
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
    if expected_name is not None and person.name != expected_name:
        raise ApiError("STALE_LINK", "Registration changed. Refresh.", 409)
    if action == "link":
        if person.change_token:
            raise ApiError("REVIEW_FIRST", "Review the changed registration first.", 409)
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
        attach_open_events(db, person)
    else:
        if person.employee_id != employee_id:
            raise ApiError("STALE_LINK", "Link changed. Refresh and try again.", 409)
        person.employee_id = None
        person.eligible_from = wall_now()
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


def update_registration(
    db: Session, admin: AdminUser, number: str, token: UUID, employee_id: UUID | None
) -> dict:
    """Acknowledge exactly the change shown, never create or transfer a link."""
    require_access(admin)
    if not has_capability(admin, "people.manage"):
        raise ApiError("FORBIDDEN", "People management required.", 403)
    roster = db.scalar(
        select(TerminalRoster)
        .where(TerminalRoster.company_id == admin.company_id)
        .with_for_update()
    )
    person = db.get(TerminalRosterPerson, (roster.id, number)) if roster else None
    if (
        not person
        or person.change_token != token
        or person.employee_id != employee_id
        or (employee_id and not person.present)
    ):
        raise ApiError("STALE_LINK", "Check the current registration and profile.", 409)
    record_audit_log(
        db,
        admin,
        "registration_reviewed",
        KIND,
        entity_id=roster.id,
        details={"number": number, "kind": person.change_kind, "kept_link": bool(employee_id)},
    )
    person.change_token = person.previous_name = person.change_kind = person.changed_at = None
    attach_open_events(db, person)
    db.commit()
    return {"reviewed": True}


def label_registration(
    db: Session,
    admin: AdminUser,
    number: str | None,
    employee_id: UUID | None,
    label: str | None,
    expected_name: str,
) -> dict:
    require_access(admin)
    if not has_capability(admin, "people.manage"):
        raise ApiError("FORBIDDEN", "People management required.", 403)
    roster = db.scalar(
        select(TerminalRoster)
        .where(TerminalRoster.company_id == admin.company_id)
        .with_for_update()
    )
    if not roster or (number is None) == (employee_id is None):
        raise ApiError("INVALID_TARGET", "Select one registration or profile.", 422)
    if number:
        person = db.get(TerminalRosterPerson, (roster.id, number))
        if not person or not person.present or person.change_token or person.name != expected_name:
            raise ApiError("STALE_LINK", "Check the registration first.", 409)
        person.label = label
    else:
        person = db.scalar(
            select(Employee)
            .where(
                Employee.id == employee_id,
                Employee.company_id == admin.company_id,
                Employee.archived_at.is_(None),
                Employee.status == "active",
                Employee.name == expected_name,
            )
            .with_for_update()
        )
        if not person:
            raise ApiError("UNAVAILABLE", "Check the employee.", 404)
        tag = db.scalar(
            select(TerminalProfileLabel).where(
                TerminalProfileLabel.employee_id == employee_id,
                TerminalProfileLabel.company_id == admin.company_id,
            )
        )
        if tag and not label:
            db.delete(tag)
        elif tag:
            tag.label = label
        elif label:
            db.add(
                TerminalProfileLabel(
                    company_id=admin.company_id, employee_id=employee_id, label=label
                )
            )
    record_audit_log(
        db,
        admin,
        "registration_label",
        KIND,
        entity_id=employee_id or roster.id,
        details={"number": number, "label": label},
    )
    db.commit()
    return {"saved": True}
