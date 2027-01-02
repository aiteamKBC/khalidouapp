"""Terminal wall-clock observations. Never infer checkout, absence or credited work."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

CAIRO = ZoneInfo("Africa/Cairo")


def punch_day(
    day: date,
    stamps: list[datetime],
    schedule: dict | None,
    grace: int,
    leave: str | None,
    available: bool,
    linked: bool,
) -> dict:
    first = stamps[0] if stamps else None
    shift = (schedule or {}).get("start_at")
    if shift:
        shift = shift.astimezone(CAIRO).replace(tzinfo=None)
    raw = late = None
    if not available:
        status = "No history"
    elif not linked and not first:
        status = "No link"
    elif not schedule:
        status = "No schedule"
    elif leave:
        status = "Unpaid leave" if leave == "unpaid" else "Leave"
    elif not schedule["scheduled_day"]:
        status = "Off day"
    elif schedule["flexible"]:
        status = "Flexible"
    elif not shift:
        status = "No schedule"
    elif not first:
        status = "No punch"
    else:
        raw = max(0, int((first - shift).total_seconds()))
        late = max(0, raw - grace * 60)
        status = "Late" if late else "Grace" if raw else "On time"
    return {
        "date": day.isoformat(),
        "status": status,
        "shift": shift.strftime("%H:%M") if shift else None,
        "grace": grace,
        "raw": raw,
        "late": late,
        "times": [t.strftime("%H:%M:%S") for t in stamps],
    }


def punch_summary(days):
    counts = {
        state: sum(d["status"] == state for d in days)
        for state in ("Late", "Grace", "On time", "No punch")
    }
    return {
        "days": sum(bool(d["times"]) for d in days),
        "taps": sum(len(d["times"]) for d in days),
        "late_days": counts["Late"],
        "grace": counts["Grace"],
        "on_time": counts["On time"],
        "missing": counts["No punch"],
        "raw": sum(d["raw"] or 0 for d in days),
        "late": sum(d["late"] or 0 for d in days),
    }
