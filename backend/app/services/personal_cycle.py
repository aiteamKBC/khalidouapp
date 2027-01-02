"""Single authenticated employee's reporting cycle. Never return pay-run snapshots or salary inputs."""

from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.models import Employee, TerminalEvent, TerminalRoster
from app.services.cycle_review import employee_cycle_days
from app.services.terminal_attendance import FIRST_PUNCH

DAY_FIELDS = (
    "date",
    "status",
    "start",
    "end",
    "zone",
    "first",
    "last",
    "checkout",
    "scheduled",
    "flexible",
    "grace",
    "raw",
    "late",
    "early",
    "worked",
    "payable",
    "before",
    "after",
    "extra",
    "idle",
    "paid_break",
    "unpaid_break",
    "short",
    "approved",
    "pending",
    "recorded",
    "rejected",
    "recorded_only",
    "normal",
    "expected",
)


def _first_punches(db, employee, first, last):
    start = max(FIRST_PUNCH, datetime.combine(first, time.min))
    until = datetime.combine(last + timedelta(days=1), time.min)
    if start >= until:
        return {}
    day = func.date(TerminalEvent.occurred_at)
    statement = (
        select(day, func.min(TerminalEvent.occurred_at), func.count())
        .join(TerminalRoster, TerminalRoster.id == TerminalEvent.roster_id)
        .where(
            TerminalRoster.company_id == employee.company_id,
            TerminalEvent.employee_id == employee.id,
            TerminalEvent.occurred_at >= start,
            TerminalEvent.occurred_at < until,
            TerminalEvent.is_repeat.is_(False),
        )
        .group_by(day)
    )
    return {
        str(d): (stamp.isoformat(timespec="seconds"), count)
        for d, stamp, count in db.execute(statement)
    }


def personal_cycle(
    db: Session, employee: Employee, day: date, *, details: bool = False, arrivals: bool = False
) -> dict:
    if not 1901 <= day.year <= 2199:
        raise ApiError("INVALID_RANGE", "Choose a valid reporting month.", 400)
    first, last = reporting_month_bounds(day)
    dates = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    result = employee_cycle_days(db, employee, dates, details=details, arrivals=arrivals)
    punches = {} if arrivals else _first_punches(db, employee, first, last)
    days = []
    for item in result["days"]:
        data = {k: item[k] for k in DAY_FIELDS if k in item}
        # An employee needs the paid/unpaid distinction, never a leave reason or admin review.
        leave = item.get("leave")
        data["leave"] = ("unpaid" if leave == "unpaid" else "paid") if leave else None
        data["first_punch"], data["punch_count"] = punches.get(item["date"], (None, 0))
        if arrival := item.get("arrival"):
            data["arrival"] = arrival
            if times := arrival["times"]:
                data["first_punch"] = item["date"] + "T" + times[0]
                data["punch_count"] = len(times)
        if details:
            data["review"] = item["review"]
        if details and (charge := item.get("deduction")):
            data["deduction"] = {
                k: charge[k] for k in ("deduct_days", "amount", "currency", "frozen")
            }
        days.append(data)
    return {
        "start": first.isoformat(),
        "end": last.isoformat(),
        "days": days,
        "totals": result["totals"],
        **(
            {"deduction_amounts": result["deduction_amounts"], "review": result["review"]}
            if details
            else {}
        ),
    }
