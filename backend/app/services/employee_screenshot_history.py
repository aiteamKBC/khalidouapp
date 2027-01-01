from datetime import date, timedelta
from zoneinfo import ZoneInfo
from app.services.workday_policy import capture_range_filter

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.screenshot_history import screenshot_history_bounds
from app.models import Employee, Screenshot
from app.services.screenshots import serialize_screenshot


def employee_screenshot_page(
    db: Session, employee: Employee, *, day: date | None, month: str | None,
    page: int, page_size: int,
):
    start, end, zone = screenshot_history_bounds(day, month, employee.timezone or "UTC")
    scope = (
        Screenshot.company_id == employee.company_id,
        Screenshot.employee_id == employee.id,
        Screenshot.deleted_at.is_(None),
        capture_range_filter(
            db, employee.company_id, start.astimezone(ZoneInfo(zone)).date(),
            end.astimezone(ZoneInfo(zone)).date() - timedelta(days=1),
            [(employee.id, zone)],
            (Screenshot.captured_at >= start) & (Screenshot.captured_at < end),
        ),
    )
    total = db.scalar(select(func.count()).select_from(Screenshot).where(*scope)) or 0
    rows = db.scalars(
        select(Screenshot).where(*scope)
        .order_by(Screenshot.captured_at.desc(), Screenshot.id.desc())
        .offset((page - 1) * page_size).limit(page_size)
    ).all()
    data = []
    for screenshot in rows:
        item = serialize_screenshot(screenshot)
        item["temporary_url"] = f"/api/v1/employee-portal/screenshots/{screenshot.id}/file"
        item["thumbnail_url"] = f"/api/v1/employee-portal/screenshots/{screenshot.id}/thumbnail"
        data.append(item)
    return data, {
        "page": page, "page_size": page_size, "total": total,
        "total_pages": max(1, (total + page_size - 1) // page_size),
        "timezone": zone,
    }
