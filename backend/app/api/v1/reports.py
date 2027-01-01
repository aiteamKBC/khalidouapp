import csv
import re
from datetime import UTC, date, datetime, time, timedelta
from io import StringIO
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.services.team_scope import accessible_employee_ids_statement
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser, Screenshot
from app.services.report_queries import employee_report_rows, report_employee_options
from app.services.permissions import require_capability

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/employee-options")
def employee_options(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    team_id: UUID | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=100),
):
    require_capability(current_admin, "reports.view")
    rows, total = report_employee_options(
        db, current_admin=current_admin, team_id=team_id, page=page, page_size=page_size
    )
    return success_response(
        data=rows,
        meta={
            "page": page,
            "page_size": page_size,
            "total": total,
            "total_pages": (total + page_size - 1) // page_size,
        },
    )


@router.get("/summary")
def summary(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    team_id: UUID | None = None,
    employee_id: UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    include_employees: bool = False,
):
    require_capability(current_admin, "reports.view")
    employee_scope = accessible_employee_ids_statement(db, current_admin, team_id)

    def scoped(statement, employee_column):
        return (
            statement.where(employee_column.in_(employee_scope))
            if employee_scope is not None
            else statement
        )

    screenshots_query = scoped(
        select(func.count()).where(
            Screenshot.company_id == current_admin.company_id,
            Screenshot.deleted_at.is_(None),
        ),
        Screenshot.employee_id,
    )
    # The headline cards must reflect the same team/employee/date filters as the
    # charts, so the summary is filtered identically instead of company-wide (W9).
    if employee_id is not None:
        screenshots_query = screenshots_query.where(Screenshot.employee_id == employee_id)
    from app.services.activity_timeline import company_workday_rules
    from app.services.workday_policy import capture_range_filter, local_range
    from app.services.employee_archive import current_employee_clause
    from app.models import Employee

    rules = company_workday_rules(db, current_admin.company_id) if date_from or date_to else []
    work_dates = rules and (not date_to or date_to.isoformat() >= rules[0]["effective_from"])
    if work_dates:
        people_query = scoped(select(Employee.id, Employee.timezone).where(
            Employee.company_id == current_admin.company_id,
            Employee.id == employee_id if employee_id else current_employee_clause()
        ), Employee.id)
        people = db.execute(people_query).all()
        base = local_range(Screenshot.captured_at, Screenshot.employee_id, people, date_from, date_to)
        screenshots_query = screenshots_query.where(capture_range_filter(
            db, current_admin.company_id, date_from, date_to, people, base
        ))
    elif date_from is not None:
        screenshots_query = screenshots_query.where(
            Screenshot.captured_at >= datetime.combine(date_from, time.min, tzinfo=UTC)
        )
    if not work_dates and date_to is not None:
        screenshots_query = screenshots_query.where(
            Screenshot.captured_at
            < datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=UTC)
        )
    screenshots = db.scalar(screenshots_query) or 0
    report_rows = employee_report_rows(
        db,
        current_admin=current_admin,
        team_id=team_id,
        employee_id=employee_id,
        date_from=date_from,
        date_to=date_to,
    )
    return success_response(
        data={
            "total_tracked_seconds": sum(int(item["total_seconds"]) for item in report_rows),
            "screenshots": int(screenshots or 0),
            **({"employees": report_rows} if include_employees else {}),
        }
    )


@router.get("/employees")
def employee_report(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    team_id: UUID | None = None,
    employee_id: UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
):
    require_capability(current_admin, "reports.view")
    return success_response(
        data=employee_report_rows(
            db,
            current_admin=current_admin,
            team_id=team_id,
            employee_id=employee_id,
            date_from=date_from,
            date_to=date_to,
        )
    )


_CSV_PLAIN_NUMBER = re.compile(r"^-?(?:\d+\.?\d*|\.\d+)$")


def _csv_safe(value: object) -> object:
    """Neutralize spreadsheet formula injection for one CSV cell (W10)."""
    if not isinstance(value, str) or not value:
        return value
    if value[0] in "=+-@\t\r" and not _CSV_PLAIN_NUMBER.match(value):
        return "'" + value
    return value


@router.get("/export.csv")
def export_csv(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
    team_id: UUID | None = None,
    employee_id: UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
):
    require_capability(current_admin, "reports.export")
    # The export shares the full filter contract with the report so its rows
    # match what is on screen (W9), and every cell is guarded against spreadsheet
    # formula injection (W10).
    rows = employee_report(
        current_admin,
        db,
        team_id=team_id,
        employee_id=employee_id,
        date_from=date_from,
        date_to=date_to,
    )["data"]
    fieldnames = [
        "employee_id",
        "name",
        "email",
        "active_seconds",
        "idle_seconds",
        "total_seconds",
    ]
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=fieldnames)
    writer.writeheader()
    writer.writerows({key: _csv_safe(row.get(key)) for key in fieldnames} for row in rows)
    return Response(content=output.getvalue(), media_type="text/csv")
