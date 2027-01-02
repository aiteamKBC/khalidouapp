"""Run against PostgreSQL in a read-only transaction. Keep stdout private and outside Git."""

import json
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select, text

from app.database.session import get_engine, get_sessionmaker
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.domain.timekeeping.workday_preview import CarryPolicy
from app.models import DailyAttendance, Employee, EmployeeWorkProfile, WorkSession
from app.models.payroll import CompanyPayrollSettings
from app.services.attendance import (
    calculate_daily_attendance,
    calculate_daily_attendance_bulk,
)
from app.services.workday_comparison import compare_boundary, projection

DAY = timedelta(days=1)
SINCE = date(2026, 11, 26)


def values(row):
    def clock(at):
        if not at:
            return ""
        local = at.astimezone(ZoneInfo(row.timezone))
        return local.strftime("%H:%M:%S") + (
            " (+1)" if local.date() > row.work_date else ""
        )

    return {
        "start": clock(row.actual_first_activity_at),
        "last": clock(row.actual_last_activity_at),
        "extra": row.recorded_overtime_seconds,
        "idle": row.idle_seconds,
        "late": row.raw_late_seconds,
        "payable": row.total_payable_seconds,
        "status": row.status,
    }


def compare(db, company_id, first, through, now):
    # Reporting periods are 26th to 25th. Refuse to mislabel a different payroll calendar.
    settings = db.scalar(
        select(CompanyPayrollSettings).where(
            CompanyPayrollSettings.company_id == company_id
        )
    )
    if settings and (settings.cycle_start_day, settings.cycle_end_day) != (26, 25):
        raise ValueError("Resolve the custom payroll calendar first")
    employees = {
        p.id: p
        for p in db.scalars(select(Employee).where(Employee.company_id == company_id))
    }
    profiles = {
        p.employee_id: p
        for p in db.scalars(
            select(EmployeeWorkProfile).where(
                EmployeeWorkProfile.company_id == company_id
            )
        )
    }
    cache = {
        (d.employee_id, d.work_date): d
        for d in db.scalars(
            select(DailyAttendance).where(
                DailyAttendance.company_id == company_id,
                DailyAttendance.work_date.between(first - DAY, through + DAY),
            )
        )
    }
    pairs = set(cache)
    for uid, start, end in db.execute(
        select(
            WorkSession.employee_id, WorkSession.started_at, WorkSession.ended_at
        ).where(
            WorkSession.company_id == company_id,
            WorkSession.started_at < now,
            (
                WorkSession.ended_at
                >= datetime.combine(first - 2 * DAY, datetime.min.time(), UTC)
            )
            | WorkSession.ended_at.is_(None),
        )
    ):
        if uid not in employees:
            continue
        zone = ZoneInfo(employees[uid].timezone or "UTC")
        day = max(first - DAY, start.astimezone(zone).date())
        while day <= min(through + DAY, (end or now).astimezone(zone).date()):
            pairs.add((uid, day))
            day += DAY
    by_day = defaultdict(list)
    for uid, day in pairs:
        if uid in profiles and uid in employees:
            by_day[day].append((employees[uid], day))
    missing = len(pairs) - sum(map(len, by_day.values()))
    results = []
    inputs, before = {}, {}
    policies = {
        "continuity": CarryPolicy(),
        "all_before_five": CarryPolicy(max_gap=None),
    }
    day = first - DAY
    while day <= through + DAY:
        requests = sorted(by_day[day], key=lambda pair: pair[0].id)
        # Cap heartbeat payloads. Do not hold a whole company of source events in memory.
        for offset in range(0, len(requests), 6):
            before.update(
                calculate_daily_attendance_bulk(
                    db,
                    company_id=company_id,
                    requests=requests[offset : offset + 6],
                    profiles=profiles,
                    persist=False,
                    now=now,
                    existing_by_key=cache,
                    preview_inputs=inputs,
                )
            )
        work_day = day - DAY
        if first <= work_day <= through:
            for emp, _ in by_day[work_day]:
                key = emp.id, work_day
                prev = inputs.get((emp.id, work_day - DAY))
                current = inputs[key]
                nxt = inputs.get((emp.id, day))
                baseline = values(before[key][0])
                period = reporting_month_bounds(work_day)
                entry = {
                    "code": emp.employee_code,
                    "name": emp.name,
                    "date": str(work_day),
                    "reporting_and_payroll": [str(d) for d in period],
                    "before": baseline,
                    "stored": values(cache[key]) if key in cache else None,
                }
                previews = {}
                changed = False
                for name, policy in policies.items():
                    out = (
                        compare_boundary(work_day, prev, current, policy, now)
                        if prev
                        else []
                    )
                    incoming = (
                        compare_boundary(day, current, nxt, policy, now) if nxt else []
                    )
                    moved = tuple(out), tuple(incoming)
                    if moved not in previews:
                        simulated, warning = projection(
                            current, nxt, out, incoming, now
                        )
                        row, _ = calculate_daily_attendance(
                            db,
                            employee=emp,
                            work_date=work_day,
                            now=now,
                            profile=profiles[emp.id],
                            persist=False,
                            existing_attendance=cache.get(key),
                            prefetched=simulated,
                            preview_arrival_rule=True,
                        )
                        previews[moved] = {
                            "after": values(row),
                            "review": sorted(warning),
                            "sent": simulated.timeline.get("preview_sent", 0),
                            "received": simulated.timeline.get("preview_received", 0),
                        }
                    entry[name] = previews[moved]
                    changed |= bool(out or incoming or entry[name]["after"] != baseline)
                if changed:
                    results.append(entry)
        for emp, _ in by_day[day - 2 * DAY]:
            inputs.pop((emp.id, day - 2 * DAY), None)
            before.pop((emp.id, day - 2 * DAY), None)
        day += DAY
    return {
        "changed": results,
        "missing": missing,
        "reviewed": sum(len(v) for d, v in by_day.items() if first <= d <= through),
    }


def main(first=SINCE, through=None):
    now = datetime.now(UTC)
    through = through or now.astimezone(ZoneInfo("Africa/Cairo")).date() - DAY
    if first > through:
        raise ValueError("Start date must not follow the end date")
    engine = get_engine().execution_options(
        isolation_level="REPEATABLE READ", postgresql_readonly=True
    )
    with get_sessionmaker()(bind=engine, autoflush=False) as db:
        try:
            db.execute(text("SET TRANSACTION READ ONLY"))
            db.execute(text("SET LOCAL statement_timeout = '12s'"))
            db.execute(text("SET LOCAL lock_timeout = '2s'"))
            if db.scalar(text("SHOW transaction_read_only")) != "on":
                raise RuntimeError("Requires read-only transaction")
            # This internal report must not aggregate multiple companies.
            companies = db.scalars(
                select(CompanyPayrollSettings.company_id).limit(2)
            ).all()
            if len(companies) != 1:
                raise RuntimeError("Select an explicit company")
            result = compare(db, companies[0], first, through, now)
            if db.new or db.deleted or db.dirty:
                raise RuntimeError("Read-only invariant violated")
            print(
                json.dumps(
                    {
                        "as_of": str(now),
                        "first": str(first),
                        "through": str(through),
                        **result,
                    }
                )
            )
        finally:
            db.rollback()


if __name__ == "__main__":
    main()
