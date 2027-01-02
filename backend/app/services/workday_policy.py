"""Company rule versions are prospective. The original midnight ledger is immutable."""

from datetime import UTC, datetime

from sqlalchemy import select

from app.core.exceptions import ApiError
from app.models import TrackingSettings
from app.services.auction_points import company_zone


def plan_change(db, company_id, rule, *, now=None):
    row = db.scalar(
        select(TrackingSettings)
        .where(TrackingSettings.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise ApiError("SETTINGS_MISSING", "Open tracking settings first.", 409)
    clock = now or datetime.now(UTC)
    today = clock.astimezone(company_zone(db, company_id)).date()
    if rule.effective_from <= today:
        raise ApiError("FUTURE_RULE_REQUIRED", "Choose a future work day.", 422)
    # Replace only the unstarted version with this exact date. Other scheduled
    # changes remain explicit, so a later edit never rewrites frozen periods.
    item = rule.model_dump(mode="json")
    versions = [r for r in row.workday_rules or [] if r["effective_from"] != item["effective_from"]]
    if any(r["effective_from"] > item["effective_from"] for r in versions):
        raise ApiError("RULE_ORDER", "Edit the latest scheduled date or choose a later date.", 409)
    row.workday_rules = [*versions, item]
    db.info.get("_tracking_settings_cache", {}).pop(company_id, None)
    db.info.pop("_capture_day_windows", None)
    return row


def apply_day_decision(record, amounts, *, first, last, decision):
    """Update only the earning dates covered by this review. Preserve other approvals."""
    shares = {day: value for day, value in amounts.items() if value > 0}
    relevant = {day for day in shares if first <= day <= last}
    if not relevant:
        return set()
    decisions = dict(record.date_decisions or {})
    if not decisions and record.status == "approved" and record.approved_seconds:
        if record.approved_seconds < record.recorded_extra_seconds and len(shares) > 1:
            raise ApiError(
                "REVIEW_OVERTIME_SPLIT",
                "Review the partial overtime approval before splitting this session.",
                409,
            )
        decisions = {
            day.isoformat(): {
                "status": "approved",
                "approved": min(amount, record.approved_seconds),
            }
            for day, amount in shares.items()
        }
    elif not decisions and record.status == "rejected":
        decisions = {day.isoformat(): {"status": "rejected", "approved": 0} for day in shares}
    default = "pending" if record.overtime_enabled_snapshot else "recorded_not_counted"
    for day in relevant:
        status = {"paid": "approved", "rejected": "rejected"}.get(decision, default)
        decisions[day.isoformat()] = {
            "status": status,
            "approved": shares[day] if status == "approved" else 0,
        }
    record.date_decisions = decisions
    record.approved_seconds = sum(
        min(amount, decisions.get(day.isoformat(), {}).get("approved", 0))
        for day, amount in shares.items()
    )
    statuses = {decisions.get(day.isoformat(), {}).get("status", default) for day in shares}
    record.status = statuses.pop() if len(statuses) == 1 else default
    return relevant


def review_overtime(db, employee, first, last, decision):
    from datetime import timedelta
    from app.domain.timekeeping.workday_preview import policy_for
    from app.models import OvertimeRecord
    from app.services.activity_timeline import company_workday_rules
    from app.services.attendance import calculate_daily_attendance_bulk

    rules = company_workday_rules(db, employee.company_id)
    end = last + timedelta(days=1) if policy_for(rules, last) else last
    records = db.scalars(
        select(OvertimeRecord)
        .where(
            OvertimeRecord.company_id == employee.company_id,
            OvertimeRecord.employee_id == employee.id,
            OvertimeRecord.work_date.between(first, end),
        )
        .order_by(OvertimeRecord.id)
        .with_for_update()
    ).all()
    boundaries = {
        r.work_date for r in records if policy_for(rules, r.work_date - timedelta(days=1))
    }
    computed = (
        calculate_daily_attendance_bulk(
            db,
            company_id=employee.company_id,
            persist=False,
            requests=[(employee, d) for d in sorted(boundaries)],
        )
        if boundaries
        else {}
    )
    affected = set()
    for record in records:
        day = record.work_date
        if day in boundaries or record.date_decisions:
            allocation = (
                computed[employee.id, day][1].get("workday_allocation", {})
                if day in boundaries
                else {}
            )
            left = (
                allocation.get("overtime", {}).get(str(record.id), 0)
                if allocation.get("sent_seconds")
                else record.recorded_extra_seconds
            )
            affected.update(
                apply_day_decision(
                    record,
                    {day: left, day - timedelta(days=1): record.recorded_extra_seconds - left},
                    first=first,
                    last=last,
                    decision=decision,
                )
            )
        elif day <= last:
            affected.add(day)
            default = "pending" if record.overtime_enabled_snapshot else "recorded_not_counted"
            record.status = {"paid": "approved", "rejected": "rejected"}.get(decision, default)
            record.approved_seconds = record.recorded_extra_seconds if decision == "paid" else 0
    return affected


def boundary_allocations(db, company_id, employees, first, last):
    """A range moves seconds only at its outer edges. Share the read across cards and rows."""
    from datetime import timedelta
    from app.domain.timekeeping.workday_preview import policy_for
    from app.models import Employee
    from app.services.activity_timeline import company_workday_rules
    from app.services.attendance import calculate_daily_attendance_bulk

    rules = company_workday_rules(db, company_id)
    dates = set()
    if first and policy_for(rules, first - timedelta(days=1)):
        dates.add(first)
    if last and policy_for(rules, last):
        dates.add(last)
    if not dates or not employees:
        return {}
    cache = db.info.setdefault("_capture_day_windows", {})
    missing = {
        idx
        for idx, _ in employees
        if any((company_id, day, str(idx)) not in cache for day in dates)
    }
    if missing:
        candidates = db.scalars(
            select(Employee).where(Employee.company_id == company_id, Employee.id.in_(missing))
        ).all()
        projections = calculate_daily_attendance_bulk(
            db,
            company_id=company_id,
            persist=False,
            requests=[(e, day) for e in candidates for day in dates],
        )
        for (idx, day), (_, timeline) in projections.items():
            cache[company_id, day, str(idx)] = timeline.get("workday_allocation", {})
    return {
        (idx, day): cache.get((company_id, day, str(idx)), {})
        for idx, _ in employees
        for day in dates
    }


def capture_day_filter(db, company_id, day, employees, base):
    return capture_range_filter(db, company_id, day, day, employees, base)


def capture_range_filter(db, company_id, first, last, employees, base):
    """Incoming and outgoing work use the same half-open instants as the activity bar."""
    from sqlalchemy import and_, or_
    from app.models import Screenshot

    allocations = boundary_allocations(db, company_id, employees, first, last)
    if not allocations:
        return base

    def windows(kind, day):
        for idx, _ in employees:
            merged = []
            for start, end in allocations.get((idx, day), {}).get(kind, []):
                left, right = datetime.fromisoformat(start), datetime.fromisoformat(end)
                if merged and merged[-1][1] == left:
                    merged[-1][1] = right
                else:
                    merged.append([left, right])
            if merged:
                yield and_(
                    Screenshot.employee_id == idx,
                    or_(
                        *(
                            and_(Screenshot.captured_at >= left, Screenshot.captured_at < right)
                            for left, right in merged
                        )
                    ),
                )

    outgoing = list(windows("outgoing", first))
    if outgoing:
        base = and_(base, ~or_(*outgoing))
    return or_(base, *windows("incoming", last))


def local_range(column, identity, employees, first, last):
    """One comparison per time zone, plus the outer query's own tenant and identity filters."""
    from collections import defaultdict
    from sqlalchemy import and_, or_, false
    from app.domain.timekeeping.calendar import workday_bounds

    by_zone = defaultdict(list)
    for idx, zone in employees:
        by_zone[zone or "UTC"].append(idx)
    windows = []
    for zone, people in by_zone.items():
        bounds = [identity.in_(people)]
        if first:
            bounds.append(column >= workday_bounds(first, zone)[0])
        if last:
            bounds.append(column < workday_bounds(last, zone)[1])
        windows.append(and_(*bounds))
    return or_(false(), *windows)


def count_projected_captures(ordered, calendar_count, allocation):
    """Use an existing ledger projection. Never run more SQL inside the daily loop."""
    from bisect import bisect_left

    def count(key):
        return sum(
            bisect_left(ordered, datetime.fromisoformat(end))
            - bisect_left(ordered, datetime.fromisoformat(start))
            for start, end in allocation.get(key, [])
        )

    return calendar_count + count("incoming") - count("outgoing")


def device_day_display(db, employee, device, zone, today, now, timeline, row, profile):
    """Keep sync checkpoints and local requests bound to the real calendar day."""
    from datetime import timedelta
    from app.services.attendance import calculate_daily_attendance

    if not timeline.get("workday_allocation"):
        return None

    def snapshot(entry, trace):
        return {
            "date": entry.work_date.isoformat(),
            "tracked": int(trace.get("worked_seconds", 0)),
            "extra": int(entry.recorded_overtime_seconds or 0),
            "manual": int(entry.approved_manual_seconds or 0),
            "idle": int(entry.idle_seconds or 0),
        }

    result = {"current": snapshot(row, timeline)}
    until = timeline.get("continuation_until")
    if until:
        prior, trace = calculate_daily_attendance(
            db,
            employee=employee,
            work_date=today - timedelta(days=1),
            now=now,
            persist=False,
            device_id=device.id,
            timezone_name=zone,
            profile=profile,
        )
        result.update(previous=snapshot(prior, trace), until=until)
    return result
