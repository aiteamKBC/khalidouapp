"""Review-only device ledger. All event timestamps are local terminal wall time."""

from datetime import UTC, datetime, timedelta
from io import BytesIO
from zoneinfo import ZoneInfo
from uuid import UUID

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    Employee,
    TerminalEvent,
    TerminalPair,
    TerminalRoster,
    TerminalRosterPerson,
)
from app.services.audit import record_audit_log
from app.services.terminal_leases import current_mode
from app.services.permissions import has_capability
from app.services.terminal_repeats import refresh_repeats

FIRST = datetime(2026, 12, 26)
FIRST_PUNCH = datetime(2026, 12, 30)
CAIRO = ZoneInfo("Africa/Cairo")
PAGE = 50
EXPORT_MAX = 20000


def wall_now():
    return datetime.now(CAIRO).replace(tzinfo=None)


def attach_open_events(db: Session, person: TerminalRosterPerson):
    if person.employee_id is None or person.change_token or not person.present:
        return
    changed = db.execute(
        update(TerminalEvent)
        .where(
            TerminalEvent.roster_id == person.roster_id,
            TerminalEvent.number == person.number,
            TerminalEvent.employee_id.is_(None),
            TerminalEvent.occurred_at >= (person.eligible_from or FIRST),
        )
        .values(employee_id=person.employee_id)
        .returning(TerminalEvent.number, TerminalEvent.occurred_at)
    )
    refresh_repeats(db, person.roster_id, changed)


def store_punches(
    db: Session, roster: TerminalRoster, items: list[dict], origin: str, now: datetime
) -> int:
    if any(not FIRST_PUNCH <= item["occurred_at"] <= now + timedelta(minutes=5) for item in items):
        raise ApiError("CLOCK_RANGE", "Check terminal time.", 422)
    # The same lock orders profile changes, replacements, manual imports and station deliveries.
    db.scalar(
        select(TerminalRoster.id)
        .where(TerminalRoster.id == roster.id, TerminalRoster.company_id == roster.company_id)
        .with_for_update()
    )
    person = TerminalRosterPerson
    owners = {
        row.number: row
        for row in db.execute(
            select(person.number, person.eligible_from, Employee.id)
            .join(
                Employee,
                and_(Employee.id == person.employee_id, Employee.company_id == roster.company_id),
            )
            .where(
                person.roster_id == roster.id,
                person.number.in_({item["number"] for item in items}),
                person.change_token.is_(None),
                person.present.is_(True),
                Employee.status == "active",
                Employee.archived_at.is_(None),
            )
        )
    }
    values = []
    received_at = datetime.now(UTC)
    for item in items:
        owner = owners.get(item["number"])
        valid = owner and item["occurred_at"] >= (owner.eligible_from or FIRST)
        values.append(
            dict(
                item,
                roster_id=roster.id,
                origin=origin,
                employee_id=owner.id if valid else None,
                received_at=received_at,
            )
        )
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    changed = db.execute(
        insert(TerminalEvent)
        .values(values)
        .on_conflict_do_nothing()
        .returning(TerminalEvent.number, TerminalEvent.occurred_at)
    ).all()
    refresh_repeats(db, roster.id, changed)
    return len(changed)


def import_rows(db: Session, admin: AdminUser, items: list[dict]):
    from app.services.terminal_roster import require_access

    require_access(admin)
    if not has_capability(admin, "people.manage"):
        raise ApiError("FORBIDDEN", "People management required.", 403)
    roster = db.scalar(
        select(TerminalRoster)
        .where(
            TerminalRoster.company_id == admin.company_id, TerminalRoster.imported_at.is_not(None)
        )
        .with_for_update()
    )
    if not roster:
        raise ApiError("ROSTER_REQUIRED", "Connect your terminal first.", 409)
    numbers = {i["number"] for i in items}
    known = set(
        db.scalars(
            select(TerminalRosterPerson.number).where(
                TerminalRosterPerson.roster_id == roster.id,
                TerminalRosterPerson.number.in_(numbers),
            )
        )
    )
    if known != numbers:
        raise ApiError("UNKNOWN_ID", "One or more IDs are unknown. Check the source file.", 422)
    total = store_punches(db, roster, items, "import", wall_now())
    record_audit_log(
        db,
        admin,
        "terminal_file_import",
        "terminal_roster",
        entity_id=roster.id,
        details={"submitted": len(items), "added": total},
    )
    db.commit()
    return {"added": total, "duplicates": len(items) - total}


def period_bounds(period: str) -> tuple[datetime, datetime]:
    if len(period) not in (7, 10):
        raise ApiError("BAD_PERIOD", "Choose a valid day or month.", 422)
    try:
        start = datetime.strptime(period, "%Y-%m-%d" if len(period) == 10 else "%Y-%m")
        end = (
            start + timedelta(days=1)
            if len(period) == 10
            else (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        )
    except (ValueError, OverflowError):
        raise ApiError("BAD_PERIOD", "Choose a valid day or month.", 422) from None
    if end <= FIRST:
        raise ApiError("BAD_PERIOD", "Records begin on 26 Dec 2026.", 422)
    return max(FIRST, start), end


def _personal_times(company_id: UUID, employee_id: UUID, start: datetime, end: datetime):
    event = TerminalEvent
    return (
        select(event.occurred_at)
        .join(TerminalRoster, TerminalRoster.id == event.roster_id)
        .where(
            TerminalRoster.company_id == company_id,
            event.employee_id == employee_id,
            event.is_repeat.is_(False),
            event.occurred_at >= start,
            event.occurred_at < end,
        )
        .order_by(event.occurred_at.desc(), event.kind.desc(), event.number)
    )


def tracker_punches(db: Session, company_id: UUID, employee_id: UUID) -> dict:
    """First punches first, with an explicit overflow link to the paged portal."""
    start = wall_now().replace(hour=0, minute=0, second=0, microsecond=0)
    query = (
        _personal_times(company_id, employee_id, max(FIRST_PUNCH, start), start + timedelta(days=1))
        .order_by(None)
        .order_by(TerminalEvent.occurred_at, TerminalEvent.kind, TerminalEvent.number)
    )
    limit = 500
    times = db.scalars(query.limit(limit + 1)).all()
    return {
        "day": start.date().isoformat(),
        "times": [stamp.strftime("%H:%M:%S") for stamp in times[:limit]],
        "more": len(times) > limit,
    }


def latest_today(db: Session, company_id: UUID, employee_id: UUID):
    start = wall_now().replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=1)
    last = db.scalar(_personal_times(company_id, employee_id, max(FIRST, start), end).limit(1))
    return last.isoformat(timespec="seconds") if last else None


def my_punches(db: Session, employee: Employee, period: str, page: int):
    start, end = period_bounds(period)
    query = _personal_times(employee.company_id, employee.id, start, end)
    limit = 500
    times = db.scalars(query.offset((page - 1) * limit).limit(limit + 1)).all()
    return {
        "times": [t.isoformat(timespec="seconds") for t in times[:limit]],
        "more": len(times) > limit,
    }


def ledger(
    db: Session,
    admin: AdminUser,
    period: str,
    search: str,
    page: int,
    employee_id: UUID | None,
    export: bool = False,
):
    from app.services.terminal_roster import require_access

    require_access(admin)
    start, end = period_bounds(period)
    event = TerminalEvent
    day = func.date(event.occurred_at)
    key = [day, event.number, event.employee_id]
    q = (
        select(
            event.occurred_at,
            event.number,
            event.kind,
            event.origin,
            Employee.name,
            Employee.id,
            func.count().over(partition_by=key).label("punches"),
            func.row_number()
            .over(partition_by=key, order_by=[event.occurred_at, event.kind])
            .label("position"),
            func.count().over().label("total"),
        )
        .join(TerminalRoster, TerminalRoster.id == event.roster_id)
        .outerjoin(
            Employee,
            and_(Employee.company_id == admin.company_id, Employee.id == event.employee_id),
        )
        .where(
            TerminalRoster.company_id == admin.company_id,
            event.is_repeat.is_(False),
            event.occurred_at >= max(FIRST, start),
            event.occurred_at < end,
        )
    )
    if employee_id:
        q = q.where(Employee.id == employee_id)
    if search.strip():
        term = search.strip().lower()
        q = q.where(
            or_(
                func.lower(event.number).contains(term, autoescape=True),
                func.lower(Employee.name).contains(term, autoescape=True),
            )
        )
    q = q.order_by(day.desc(), event.number, event.occurred_at, event.kind)
    limit = EXPORT_MAX if export else PAGE
    raw = db.execute(q.offset(0 if export else (page - 1) * PAGE).limit(limit + 1)).all()
    if export:
        if len(raw) > limit:
            raise ApiError("LIMIT", "Choose a day or filter by terminal ID.", 422)
        if not raw:
            raise ApiError("EMPTY", "There are no punches for this period.", 404)
        return workbook(raw)
    pair = db.scalar(
        select(TerminalPair).where(
            TerminalPair.company_id == admin.company_id, TerminalPair.active.is_(True)
        )
    )
    return {
        "total": raw[0].total if raw else 0,
        "more": len(raw) > limit,
        "mode": current_mode(pair) if pair else "offline",
        "last_seen": pair.last_seen.isoformat() if pair and pair.last_seen else None,
        "last_delivery_at": pair.last_delivery_at.isoformat()
        if pair and pair.last_delivery_at
        else None,
        "last_device_at": pair.last_device_at.isoformat() if pair and pair.last_device_at else None,
        "rows": [
            {
                "time": r.occurred_at.isoformat(),
                "number": r.number,
                "kind": r.kind,
                "origin": r.origin,
                "employee": r.name,
                "id": str(r.id) if r.id else None,
                "position": r.position,
                "punches": r.punches,
            }
            for r in raw[:limit]
        ],
    }


def workbook(rows):
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell

    book = Workbook(write_only=True)
    sheet = book.create_sheet("MB20 punches")
    sheet.freeze_panes = "A2"
    for col, width in zip("ABCDEFGH", (16, 14, 18, 32, 14, 16, 16, 18), strict=True):
        sheet.column_dimensions[col].width = width
    sheet.append(
        [
            "Date",
            "Cairo time",
            "Terminal ID",
            "Confirmed profile",
            "Device code",
            "Daily order",
            "Daily punches",
            "Source",
        ]
    )
    for row in rows:
        cells = []
        for value in (
            row.occurred_at.date().isoformat(),
            row.occurred_at.time().isoformat(),
            row.number,
            row.name or "Unassigned",
            row.kind,
            row.position,
            row.punches,
            row.origin,
        ):
            cell = WriteOnlyCell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"
            cells.append(cell)
        sheet.append(cells)
    output = BytesIO()
    book.save(output)
    return output.getvalue()
