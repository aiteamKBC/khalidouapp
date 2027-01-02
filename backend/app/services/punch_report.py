"""Bounded, read-only attendance from linked terminal events and shift rules only."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from uuid import UUID
from sqlalchemy import or_, select, func
from sqlalchemy.orm import Session, load_only

from app.core.exceptions import ApiError
from app.domain.timekeeping.punch_report import punch_day, punch_summary
from app.models import (
    AdminUser,
    Employee,
    TerminalEvent,
    TerminalRoster,
    TerminalRosterPerson,
    LeaveRequest,
)
from app.services.employee_archive import staff_clause
from app.services.terminal_attendance import FIRST_PUNCH, wall_now
from app.services.terminal_roster import require_access

PAGE = 25
MAX_EVENTS = 20000


def _dates(start, end):
    if start.year < 1901 or end > wall_now().date() or not 0 <= (end - start).days < 62:
        raise ApiError("INVALID_RANGE", "Choose 1 to 62 days through today.", 422)
    return [start + timedelta(days=i) for i in range((end - start).days + 1)]


def company_report(
    db: Session,
    admin: AdminUser,
    start: date,
    end: date,
    page: int,
    search: str,
    employee_id: UUID | None,
):
    require_access(admin)
    dates = _dates(start, end)
    company = admin.company_id
    q = (
        select(Employee)
        .options(
            load_only(
                Employee.id,
                Employee.company_id,
                Employee.name,
                Employee.employee_code,
                Employee.status,
                Employee.timezone,
                Employee.start_date,
                Employee.last_working_day,
            )
        )
        .where(Employee.company_id == company, staff_clause(), Employee.status != "deleted")
    )
    if employee_id:
        q = q.where(Employee.id == employee_id)
    else:
        q = q.where(
            or_(Employee.start_date.is_(None), Employee.start_date <= end),
            or_(Employee.status != "archived", Employee.last_working_day >= start),
        )
    if term := search.strip().lower():
        ids = (
            select(TerminalRosterPerson.employee_id)
            .join(TerminalRoster, TerminalRoster.id == TerminalRosterPerson.roster_id)
            .where(TerminalRoster.company_id == company, TerminalRosterPerson.number == term)
        )
        q = q.where(
            or_(
                func.lower(Employee.name).contains(term, autoescape=True),
                func.lower(Employee.employee_code).contains(term, autoescape=True),
                Employee.id.in_(ids),
            )
        )
    people = db.scalars(
        q.order_by(func.lower(Employee.name), Employee.id).offset((page - 1) * PAGE).limit(PAGE + 1)
    ).all()
    return {
        "more": len(people) > PAGE,
        "rows": _records(db, company, people[:PAGE], dates, personal=False),
    }


def personal_report(db: Session, employee: Employee, start: date, end: date):
    return {
        "more": False,
        "rows": _records(db, employee.company_id, [employee], _dates(start, end), personal=True),
    }


def _terminal_data(db, company, ids, dates):
    first, last = dates[0], dates[-1]
    rosters = select(TerminalRoster.id).where(TerminalRoster.company_id == company)
    person = TerminalRosterPerson
    links = {
        r.employee_id: r
        for r in db.execute(
            select(person.employee_id, person.number, person.eligible_from).where(
                person.employee_id.in_(ids),
                person.roster_id.in_(rosters),
                person.present.is_(True),
                person.change_token.is_(None),
            )
        )
    }
    event = TerminalEvent
    events = db.execute(
        select(event.employee_id, event.occurred_at)
        .where(
            event.roster_id.in_(rosters),
            event.employee_id.in_(ids),
            event.is_repeat.is_(False),
            event.occurred_at >= max(FIRST_PUNCH, datetime.combine(first, time.min)),
            event.occurred_at < datetime.combine(last + timedelta(days=1), time.min),
        )
        .order_by(event.employee_id, event.occurred_at)
        .limit(MAX_EVENTS + 1)
    ).all()
    if len(events) > MAX_EVENTS:
        raise ApiError("LIMIT", "Shorten the date range or select one employee.", 422)
    by_day = defaultdict(list)
    for pid, when in events:
        by_day[pid, when.date()].append(when)
    return links, by_day


def _office_schedules(db, company, people, dates):
    from app.services.cycle_review import schedule_context

    _, profiles, _, shifts = schedule_context(db, company, people, dates, terminal=True)
    return profiles, shifts


def _records(db, company, people, dates, *, personal):
    if not people:
        return []
    ids = [p.id for p in people]
    first, last = dates[0], dates[-1]
    links, by_day = _terminal_data(db, company, ids, dates)
    profiles, shifts = _office_schedules(db, company, people, dates)
    leave = {}
    for pid, lo, hi, kind in db.execute(
        select(
            LeaveRequest.employee_id,
            LeaveRequest.start_date,
            LeaveRequest.end_date,
            LeaveRequest.leave_type,
        ).where(
            LeaveRequest.company_id == company,
            LeaveRequest.employee_id.in_(ids),
            LeaveRequest.status == "approved",
            LeaveRequest.start_date <= last,
            LeaveRequest.end_date >= first,
        )
    ):
        for day in dates:
            if lo <= day <= hi:
                leave[pid, day] = kind
    rows = []
    for employee in people:
        pid = employee.id
        link = links.get(pid)
        days = _punch_days(pid, dates, link, by_day, profiles, shifts, leave)
        row = {"days": days, "totals": punch_summary(days)}
        if not personal:
            row.update(
                id=str(pid),
                name=employee.name,
                code=employee.employee_code,
                number=link.number if link else None,
            )
        rows.append(row)
    return rows


def _punch_days(pid, dates, link, by_day, profiles, shifts, leave):
    grace = max(0, int(getattr(profiles.get(pid), "late_grace_minutes", 0) or 0))
    days = []
    for day in reversed(dates):
        key = pid, day
        active = bool(link and (not link.eligible_from or day >= link.eligible_from.date()))
        days.append(
            punch_day(
                day,
                by_day[key],
                shifts.get(key),
                grace,
                leave.get(key),
                day >= FIRST_PUNCH.date(),
                active,
            )
        )
    return days


def attach_arrivals(db, company, people, dates, rows, profiles, schedules, leaves):
    """Enrich an authorized batch after ledger and deduction calculations are complete."""
    today = wall_now().date()
    dates = [day for day in dates if day <= today]
    if not dates or not rows:
        return
    # Reuse the review's bulk schedule unless a tracker used a different local zone.
    if any(s["timezone"] != "Africa/Cairo" for s in schedules.values()):
        profiles, schedules = _office_schedules(db, company, people, dates)
    owned = {str(p.id): p.id for p in people if p.company_id == company}
    links, by_day = _terminal_data(db, company, list(owned.values()), dates)
    for row in rows:
        pid = owned[row["id"]]
        items = _punch_days(pid, dates, links.get(pid), by_day, profiles, schedules, leaves)
        by_date = {item["date"]: item for item in items}
        for day in row["days"]:
            if observation := by_date.get(day["date"]):
                day["arrival"] = observation
