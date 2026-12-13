"""Bounded operational read models over canonical HR and existing HCI facts."""

from datetime import UTC, datetime

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from app.models import Employee, Team
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services.employee_archive import staff_clause
from app.services.employee_profiles import profile_source, resolved_team_expression
from app.services.hci_access import HciContext
from app.services.hci_content import instrument_or_404
from app.services.hci_foundation import paged, read_department
from app.services.hci_reporting import scoped_assignments
from app.services.team_scope import apply_employee_scope, accessible_team_ids_statement


# These source instruments contain objectively/human-marked examination tasks.
# Surveys retain their source dimensions and never acquire a pass/fail threshold.
EXAM_CODES = frozenset({"COG", "TECH", "ENG", "TEC"})


def status_expression(current):
    overdue = HciAssignment.status.in_(["assigned", "in_progress"]) & (
        func.coalesce(HciAssignment.deadline, HciCampaign.closes_at) <= current
    )
    return case(
        (HciAssignment.status == "submitted", "completed"),
        (overdue | (HciAssignment.status == "expired"), "overdue"),
        (HciCampaign.status == "closed", "unavailable"),
        (HciAssignment.status == "assigned", "not_started"),
        (HciAssignment.status == "in_progress", "in_progress"),
        else_="unavailable",
    )


def assignment_source(db, context, department_id=None, instrument_id=None):
    statement = scoped_assignments(db, context)
    if department_id:
        read_department(db, context, department_id)
        statement = statement.where(resolved_team_expression() == department_id)
    if instrument_id:
        instrument_or_404(db, context, instrument_id)
        statement = statement.where(
            HciCampaign.version_id.in_(
                select(HciContentVersion.id).where(
                    HciContentVersion.instrument_id == instrument_id,
                    HciContentVersion.company_id == context.admin.company_id,
                )
            )
        )
    return statement


def summary_for(db, statement, current):
    source = statement.with_only_columns(
        HciAssignment.id.label("id"),
        HciAssignment.employee_id.label("employee_id"),
        status_expression(current).label("state"),
    ).subquery()
    rows = db.execute(select(source.c.state, func.count()).group_by(source.c.state)).all()
    counts = {state: count for state, count in rows}
    return {
        "assigned": sum(counts.values()),
        "employees_assigned": db.scalar(select(func.count(func.distinct(source.c.employee_id))))
        or 0,
        **{
            key: counts.get(key, 0)
            for key in ("completed", "in_progress", "not_started", "overdue", "unavailable")
        },
    }


def overview(db: Session, context: HciContext, department_id=None, instrument_id=None):
    context.require("hci.results.view")
    current = datetime.now(UTC)
    statement = assignment_source(db, context, department_id, instrument_id)
    summary = summary_for(db, statement, current)
    roster = apply_employee_scope(
        select(func.count(Employee.id)).where(
            Employee.company_id == context.admin.company_id, staff_clause()
        ),
        db,
        context.admin,
        Employee.id,
    )
    if department_id:
        roster = roster.where(resolved_team_expression() == department_id)
    summary["employees_total"] = db.scalar(roster) or 0
    state = status_expression(current)

    def row(item):
        return {
            "id": str(item.id),
            "employee_id": str(item.employee_id),
            "employee_name": item.name,
            "title": item.title,
            "status": item.state,
            "due_at": item.closes_at.isoformat(),
            "instrument_code": item.instrument_code,
        }

    fields = (
        HciAssignment.id,
        HciAssignment.employee_id,
        Employee.name,
        HciCampaign.title,
        state.label("state"),
        HciCampaign.closes_at,
        HciCampaign.instrument_code,
    )
    attention = db.execute(
        statement.with_only_columns(*fields)
        .where(state.in_(["overdue", "in_progress", "not_started"]))
        .order_by(HciCampaign.closes_at, HciAssignment.id)
        .limit(6)
    ).all()
    recent = db.execute(
        statement.with_only_columns(*fields)
        .order_by(HciAssignment.created_at.desc(), HciAssignment.id)
        .limit(8)
    ).all()
    resolved_team = resolved_team_expression()
    team_id = case(
        (resolved_team.in_(accessible_team_ids_statement(context.admin)), resolved_team), else_=None
    )
    grouped = statement.with_only_columns(
        team_id.label("team_id"), state.label("state"), HciAssignment.id.label("id")
    ).subquery()
    rows = db.execute(
        select(grouped.c.team_id, Team.name, grouped.c.state, func.count())
        .outerjoin(
            Team, (Team.id == grouped.c.team_id) & (Team.company_id == context.admin.company_id)
        )
        .group_by(grouped.c.team_id, Team.name, grouped.c.state)
    ).all()
    departments = {}
    for identity, name, status, count in rows:
        key = str(identity) if identity else "unassigned"
        entry = departments.setdefault(
            key,
            {
                "id": str(identity) if identity else None,
                "name": name or "No confirmed department",
                "assigned": 0,
                "completed": 0,
            },
        )
        entry["assigned"] += count
        entry["completed"] += count if status == "completed" else 0
    return {
        "summary": summary,
        "departments": list(departments.values()),
        "attention": [row(item) for item in attention],
        "recent": [row(item) for item in recent],
        "as_of": current.isoformat(),
        "source": "canonical_hr_and_hci",
        "demo_included": False,
    }


def employee_page(db, context, search, department_id, page, page_size, unassigned=False):
    context.require("hci.profiles.view")
    source = (
        profile_source(context.admin, active_only=False)
        .select_from(Employee)
        .add_columns(
            Employee.start_date,
            Employee.last_working_day,
        )
        .subquery()
    )
    statement = apply_employee_scope(select(source), db, context.admin, source.c.id)
    if unassigned:
        statement = statement.where(source.c.department_id.is_(None))
    if search:
        statement = statement.where(
            or_(
                source.c.name.icontains(search, autoescape=True),
                source.c.employee_code.icontains(search, autoescape=True),
                source.c.job_title.icontains(search, autoescape=True),
            )
        )
    if department_id:
        read_department(db, context, department_id)
        statement = statement.where(source.c.department_id == department_id)
    rows, meta = paged(db, statement.order_by(source.c.name, source.c.id), page, page_size)
    ids = [row.id for row in rows]
    progress = {}
    if ids and "hci.results.view" in context.capabilities:
        source = scoped_assignments(db, context).where(HciAssignment.employee_id.in_(ids))
        grouped = source.with_only_columns(
            HciAssignment.employee_id.label("employee_id"),
            status_expression(datetime.now(UTC)).label("state"),
        ).subquery()
        for identity, state, count in db.execute(
            select(grouped.c.employee_id, grouped.c.state, func.count()).group_by(
                grouped.c.employee_id, grouped.c.state
            )
        ):
            entry = progress.setdefault(identity, {"assigned": 0, "completed": 0, "overdue": 0})
            entry["assigned"] += count
            if state in {"completed", "overdue"}:
                entry[state] += count
    can_results = "hci.results.view" in context.capabilities
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "employee_code": row.employee_code,
            "job_title": row.job_title,
            "status": row.status,
            "department_id": str(row.department_id) if row.department_id else None,
            "department_name": row.department_name,
            "seniority": row.seniority,
            "start_date": row.start_date.isoformat() if row.start_date else None,
            "end_date": row.last_working_day.isoformat() if row.last_working_day else None,
            "progress": progress.get(row.id, {"assigned": 0, "completed": 0, "overdue": 0})
            if can_results
            else None,
        }
        for row in rows
    ], meta


def catalog(db, context, search, module, state, page, page_size):
    context.require("hci.content.view")
    latest = (
        select(HciContentVersion.id)
        .where(
            HciContentVersion.instrument_id == HciInstrument.id,
            HciContentVersion.company_id == context.admin.company_id,
        )
        .order_by(HciContentVersion.sequence.desc())
        .limit(1)
        .correlate(HciInstrument)
        .scalar_subquery()
    )
    published = (
        select(HciContentVersion.id)
        .where(
            HciContentVersion.instrument_id == HciInstrument.id,
            HciContentVersion.company_id == context.admin.company_id,
            HciContentVersion.status == "published",
        )
        .order_by(HciContentVersion.sequence.desc())
        .limit(1)
        .correlate(HciInstrument)
        .scalar_subquery()
    )
    statement = (
        select(
            HciInstrument,
            HciContentVersion.id.label("version_id"),
            HciContentVersion.status,
            HciContentVersion.item_count,
            HciContentVersion.source_metadata,
            published.label("published_version_id"),
        )
        .select_from(HciInstrument)
        .outerjoin(HciContentVersion, HciContentVersion.id == latest)
        .where(HciInstrument.company_id == context.admin.company_id)
    )
    if search:
        statement = statement.where(
            or_(
                HciInstrument.title.icontains(search, autoescape=True),
                HciInstrument.code.icontains(search, autoescape=True),
            )
        )
    if module:
        statement = statement.where(HciInstrument.module == module)
    if state:
        statement = statement.where(HciContentVersion.status == state)
    rows, meta = paged(
        db,
        statement.order_by(HciInstrument.module, HciInstrument.title, HciInstrument.id),
        page,
        page_size,
    )
    return [
        {
            "id": str(item.id),
            "code": item.code,
            "title": item.title,
            "module": item.module,
            "kind": "exam" if item.code in EXAM_CODES else "survey",
            "is_active": item.is_active,
            "version_id": str(version_id) if version_id else None,
            "state": status,
            "item_count": item_count or 0,
            "published_version_id": str(published_id) if published_id else None,
            "source_document": (metadata or {}).get("document_name", ""),
            "source_version": (metadata or {}).get("source_version", ""),
            "source_sha256": (metadata or {}).get("sha256"),
        }
        for item, version_id, status, item_count, metadata, published_id in rows
    ], meta
