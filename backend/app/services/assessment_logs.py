"""Spec 021 part 3: Assessments > Logs, the HR read side (HR and general admin only).

Contract: specs/021-exam-rules-and-logs/contracts.md section 3.

- Every use case starts with ``access.require_hr()`` (403 for leaders and
  everyone else) and is scoped to the admin's company.
- Lists are bounded pages: one count and one page query that joins the
  person, test and admin names. Never one query per row. Grouped errors use
  window functions (one row per ``group_key``: latest entry, count, first and
  last time).
- Problem report messages and HR notes are sealed (``hci_private.seal``) and
  opened only for the page being shown.
- Viewing the first page of a tab and every CSV export write an audit entry
  with the filters and counts only.
- ``cleanup`` deletes entries, and resolved reports, older than
  ``settings.assessment_log_retention_days``.
- ``record_server_error`` files any 5xx on the exam and assessment routes.
"""

from __future__ import annotations

import csv
import io
import logging
from dataclasses import asdict, dataclass, replace
from datetime import date, datetime, timedelta
from uuid import UUID

import jwt
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.assessment_secrets import token_hash
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.core.security import decode_jwt_token
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import overview as period_rules
from app.models import AdminUser, Employee
from app.models.assessments import (
    AssessmentDeviceTicket,
    AssessmentExamRequest,
    AssessmentExamStationSession,
    AssessmentLogEvent,
    AssessmentProblemReport,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams as core
from app.services import assessment_log
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_export_files import safe_cell
from app.services.assessment_people import day_bounds
from app.services.audit import record_audit_log
from app.services.hci_foundation import paged

logger = logging.getLogger(__name__)

KINDS = ("activity", "error")
SEARCH_MAX = 120
CSV_LIMIT = 10_000
TIMELINE_LIMIT = 1000
NOTE_PURPOSE = "problem-note"
MESSAGE_PURPOSE = "problem-message"
Event = AssessmentLogEvent
Report = AssessmentProblemReport


@dataclass(frozen=True)
class LogFilters:
    employee_id: UUID | None = None
    instrument_id: UUID | None = None
    attempt_id: UUID | None = None
    event_type: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    search: str | None = None
    status: str | None = None

    def audit(self) -> dict:
        return {key: str(value) for key, value in asdict(self).items() if value not in (None, "")}


def _invalid(message: str, status: int = 422) -> ApiError:
    return ApiError("VALIDATION_ERROR", message, status)


def _check(access: AssessmentAccess, filters: LogFilters, kind: str | None) -> str | None:
    """HR only; validates the filters; returns the cleaned search text."""
    access.require_hr()
    if kind is not None and kind not in KINDS:
        raise _invalid("kind must be activity or error.")
    if filters.event_type is not None:
        allowed = (
            assessment_log.ACTIVITY_TYPES
            if kind == "activity"
            else assessment_log.ERROR_TYPES
            if kind == "error"
            else assessment_log.EVENT_TYPES
        )
        if filters.event_type not in allowed:
            raise _invalid("event_type is not a known type for this tab.")
    if filters.status is not None and filters.status not in ("open", "looking", "resolved"):
        raise _invalid("status must be open, looking or resolved.")
    if filters.date_from and filters.date_to:
        if filters.date_from > filters.date_to:
            raise _invalid("date_from must not be after date_to.", 400)
        if (filters.date_to - filters.date_from).days + 1 > period_rules.MAX_PERIOD_DAYS:
            raise _invalid(
                f"The period can cover at most {period_rules.MAX_PERIOD_DAYS} days.", 400
            )
    text = (filters.search or "").strip()[:SEARCH_MAX]
    return text or None


def _like(column, text: str):
    escaped = text.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return func.lower(column).like(f"%{escaped}%", escape="\\")


def _person_type():
    return Employee.status == candidate_rules.CANDIDATE_STATUS


# ---- events ---------------------------------------------------------------------------


def _event_conditions(
    db: Session, company: UUID, kind: str | None, filters: LogFilters, search: str | None
) -> list:
    conditions = [Event.company_id == company]
    if kind is not None:
        conditions.append(Event.kind == kind)
    if filters.employee_id is not None:
        conditions.append(Event.employee_id == filters.employee_id)
    if filters.instrument_id is not None:
        conditions.append(Event.instrument_id == filters.instrument_id)
    if filters.attempt_id is not None:
        conditions.append(Event.attempt_id == filters.attempt_id)
    if filters.event_type is not None:
        conditions.append(Event.event_type == filters.event_type)
    lower, upper = day_bounds(db, company, filters.date_from, filters.date_to)
    if lower is not None:
        conditions.append(Event.occurred_at >= lower)
    if upper is not None:
        conditions.append(Event.occurred_at < upper)
    if search:
        conditions.append(_like(Event.summary, search))
    return conditions


def _event_select(company: UUID, *extra):
    admin = aliased(AdminUser)
    return (
        select(
            Event,
            Employee.name,
            _person_type(),
            HciInstrument.code,
            HciInstrument.title,
            admin.name,
            *extra,
        )
        .outerjoin(Employee, (Employee.id == Event.employee_id) & (Employee.company_id == company))
        .outerjoin(
            HciInstrument,
            (HciInstrument.id == Event.instrument_id) & (HciInstrument.company_id == company),
        )
        .outerjoin(admin, (admin.id == Event.admin_user_id) & (admin.company_id == company))
    )


def _iso(value: datetime | None) -> str | None:
    return core.iso(value)


def _person(employee_id, name, candidate) -> dict | None:
    if employee_id is None:
        return None
    return {
        "id": str(employee_id),
        "name": name or "",
        "type": "candidate" if candidate else "employee",
    }


def _test(instrument_id, code, title) -> dict | None:
    if instrument_id is None:
        return None
    return {"id": str(instrument_id), "code": code or "", "title": title or ""}


def _admin(admin_id, name) -> dict | None:
    return {"id": str(admin_id), "name": name or ""} if admin_id else None


def _event_row(row) -> dict:
    event, name, candidate, code, title, admin_name = row[:6]
    return {
        "id": str(event.id),
        "occurred_at": _iso(event.occurred_at),
        "kind": event.kind,
        "event_type": event.event_type,
        "summary": event.summary,
        "person": _person(event.employee_id, name, candidate),
        "test": _test(event.instrument_id, code, title),
        "attempt_id": str(event.attempt_id) if event.attempt_id else None,
        "admin": _admin(event.admin_user_id, admin_name),
        "details": event.details or {},
        "group_key": event.group_key,
    }


def _grouped_statement(company: UUID, conditions: list):
    key = func.coalesce(Event.group_key, Event.event_type)
    order = (Event.occurred_at.desc(), Event.id.desc())
    ranked = (
        select(
            Event.id.label("id"),
            func.row_number().over(partition_by=key, order_by=order).label("rank"),
            func.count().over(partition_by=key).label("count"),
            func.min(Event.occurred_at).over(partition_by=key).label("first_at"),
        )
        .where(*conditions)
        .subquery()
    )
    return (
        _event_select(company, ranked.c.count, ranked.c.first_at)
        .join(ranked, ranked.c.id == Event.id)
        .where(ranked.c.rank == 1)
        .order_by(*order)
    )


DEFAULT_DAYS = 30


def with_default_range(db: Session, company: UUID, filters: LogFilters) -> LogFilters:
    """Activity and errors with no dates (and no attempt) cover the last
    ``DEFAULT_DAYS`` company days, today included, so the page and the grouped
    errors stay bounded. A given date, or an attempt id, is used as is."""
    if filters.date_from or filters.date_to or filters.attempt_id:
        return filters
    from zoneinfo import ZoneInfo

    from app.services.hci_governance import active_catalog

    name = active_catalog(db, company)["configuration"]["scheduling"]["timezone"]
    today = core.now().astimezone(ZoneInfo(name or "UTC")).date()
    return replace(filters, date_from=today - timedelta(days=DEFAULT_DAYS - 1), date_to=today)


def range_meta(filters: LogFilters, given: LogFilters) -> dict:
    """What the page shows: the days used and whether the server chose them."""
    return {
        "date_from": filters.date_from.isoformat() if filters.date_from else None,
        "date_to": filters.date_to.isoformat() if filters.date_to else None,
        "default_range": filters is not given,
    }


def _events_statement(
    db: Session, access: AssessmentAccess, kind: str, filters: LogFilters, grouped: bool
):
    search = _check(access, filters, kind)
    company = access.admin.company_id
    conditions = _event_conditions(db, company, kind, filters, search)
    if grouped and kind == "error":
        return _grouped_statement(company, conditions), True
    statement = (
        _event_select(company)
        .where(*conditions)
        .order_by(Event.occurred_at.desc(), Event.id.desc())
    )
    return statement, False


def _grouped_row(row) -> dict:
    data = _event_row(row)
    data["count"] = int(row[6] or 0)
    data["first_at"] = _iso(row[7])
    data["last_at"] = data["occurred_at"]
    return data


def events(
    db: Session,
    access: AssessmentAccess,
    kind: str,
    filters: LogFilters,
    *,
    grouped: bool,
    page: int,
    page_size: int,
):
    access.require_hr()
    given = filters
    filters = with_default_range(db, access.admin.company_id, filters)
    statement, is_grouped = _events_statement(db, access, kind, filters, grouped)
    rows, meta = paged(db, statement, page, page_size)
    data = [(_grouped_row if is_grouped else _event_row)(row) for row in rows]
    if page == 1:
        # The filters HR chose (the default range is stated in the response).
        _audit(db, access, "assessments.logs.viewed", kind, given, meta["total"], is_grouped)
    db.commit()
    return data, {**meta, "range": range_meta(filters, given)}


# ---- problem reports --------------------------------------------------------------------


def _report_conditions(db: Session, company: UUID, filters: LogFilters, search: str | None) -> list:
    conditions = [Report.company_id == company]
    if filters.employee_id is not None:
        conditions.append(Report.employee_id == filters.employee_id)
    if filters.instrument_id is not None:
        conditions.append(Report.instrument_id == filters.instrument_id)
    if filters.attempt_id is not None:
        conditions.append(Report.attempt_id == filters.attempt_id)
    if filters.status is not None:
        conditions.append(Report.status == filters.status)
    lower, upper = day_bounds(db, company, filters.date_from, filters.date_to)
    if lower is not None:
        conditions.append(Report.created_at >= lower)
    if upper is not None:
        conditions.append(Report.created_at < upper)
    if search:
        # The message is sealed: free text matches the person's name and the type.
        conditions.append(or_(_like(Employee.name, search), _like(Report.problem_type, search)))
    return conditions


def _report_select(company: UUID):
    admin = aliased(AdminUser)
    return (
        select(
            Report,
            Employee.name,
            _person_type(),
            HciInstrument.code,
            HciInstrument.title,
            admin.name,
        )
        .outerjoin(Employee, (Employee.id == Report.employee_id) & (Employee.company_id == company))
        .outerjoin(
            HciInstrument,
            (HciInstrument.id == Report.instrument_id) & (HciInstrument.company_id == company),
        )
        .outerjoin(
            admin, (admin.id == Report.handled_by_admin_user_id) & (admin.company_id == company)
        )
    )


def _open_text(value: str | None, company: UUID, record: UUID, purpose: str) -> str:
    if not value:
        return ""
    try:
        return str(unseal(value, company, record, purpose).get("text", ""))
    except Exception:  # noqa: BLE001 - a damaged value never breaks the page
        logger.warning("problem report text could not be opened")
        return ""


def _report_row(row) -> dict:
    report, name, candidate, code, title, admin_name = row[:6]
    company = report.company_id
    return {
        "id": str(report.id),
        "created_at": _iso(report.created_at),
        "where": report.where,
        "problem_type": report.problem_type,
        "message": _open_text(report.encrypted_message, company, report.id, MESSAGE_PURPOSE),
        "context": report.context or {},
        "status": report.status,
        "note": _open_text(report.encrypted_note, company, report.id, NOTE_PURPOSE),
        "handled_by": _admin(report.handled_by_admin_user_id, admin_name),
        "handled_at": _iso(report.handled_at),
        "person": _person(report.employee_id, name, candidate),
        "test": _test(report.instrument_id, code, title),
        "attempt_id": str(report.attempt_id) if report.attempt_id else None,
    }


def _reports_statement(db: Session, access: AssessmentAccess, filters: LogFilters):
    search = _check(access, filters, None)
    company = access.admin.company_id
    return (
        _report_select(company)
        .where(*_report_conditions(db, company, filters, search))
        .order_by(Report.created_at.desc(), Report.id.desc())
    )


def reports(db: Session, access: AssessmentAccess, filters: LogFilters, page: int, page_size: int):
    rows, meta = paged(db, _reports_statement(db, access, filters), page, page_size)
    data = [_report_row(row) for row in rows]
    if page == 1:
        _audit(db, access, "assessments.logs.viewed", "reports", filters, meta["total"], False)
    db.commit()
    return data, meta


def update_report(db: Session, access: AssessmentAccess, report_id: UUID, payload) -> dict:
    access.require_hr()
    company = access.admin.company_id
    report = db.scalar(
        select(Report).where(Report.id == report_id, Report.company_id == company).with_for_update()
    )
    if report is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    note = payload.note.strip()
    report.status = payload.status
    report.encrypted_note = seal({"text": note}, company, report.id, NOTE_PURPOSE) if note else None
    report.handled_by_admin_user_id = access.admin.id
    report.handled_at = core.now()
    record_audit_log(
        db,
        access.admin,
        "assessments.logs.report_updated",
        "assessment_problem_report",
        entity_id=report.id,
        details={"status": payload.status, "note_given": bool(note)},
    )
    db.commit()
    row = db.execute(_report_select(company).where(Report.id == report.id)).one()
    return _report_row(row)


# ---- attempt timeline -------------------------------------------------------------------


def timeline(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    """Everything on one attempt, oldest first: activity, errors and reports."""
    access.require_hr()
    company = access.admin.company_id
    attempt = db.execute(
        select(HciAssignment.id, HciAssignment.employee_id, Employee.name, _person_type())
        .join(Employee, Employee.id == HciAssignment.employee_id)
        .where(HciAssignment.id == attempt_id, HciAssignment.company_id == company)
    ).first()
    if attempt is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    entries = db.execute(
        _event_select(company)
        .where(Event.company_id == company, Event.attempt_id == attempt_id)
        .order_by(Event.occurred_at, Event.id)
        .limit(TIMELINE_LIMIT)
    ).all()
    found = db.execute(
        _report_select(company)
        .where(Report.company_id == company, Report.attempt_id == attempt_id)
        .order_by(Report.created_at, Report.id)
        .limit(TIMELINE_LIMIT)
    ).all()
    items = [{"at": row[0].occurred_at, "kind": row[0].kind, **_event_row(row)} for row in entries]
    items += [{"at": row[0].created_at, "kind": "report", **_report_row(row)} for row in found]
    items.sort(key=lambda item: (core.utc(item["at"]), item["id"]))
    for item in items:
        item["at"] = _iso(item["at"])
    record_audit_log(
        db,
        access.admin,
        "assessments.logs.viewed",
        "hci_assignment",
        entity_id=attempt_id,
        details={"tab": "timeline", "count": len(items)},
    )
    db.commit()
    return {
        "attempt_id": str(attempt_id),
        "person": _person(attempt[1], attempt[2], attempt[3]),
        "items": items,
        "truncated": len(entries) >= TIMELINE_LIMIT or len(found) >= TIMELINE_LIMIT,
    }


# ---- CSV --------------------------------------------------------------------------------

EVENT_HEADERS = (
    "Time (UTC)",
    "Kind",
    "Event",
    "Summary",
    "Person",
    "Person type",
    "Test code",
    "Test",
    "Attempt",
    "Admin",
    "Group",
    "Count",
    "First time (UTC)",
    "Details",
)
REPORT_HEADERS = (
    "Time (UTC)",
    "Where",
    "Problem",
    "Message",
    "Status",
    "Note",
    "Handled by",
    "Handled at (UTC)",
    "Person",
    "Person type",
    "Test code",
    "Test",
    "Attempt",
    "Context",
)


def _cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool | int | float):
        return str(value)
    return safe_cell(str(value))


def _csv(headers, rows) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([_cell(value) for value in row])
    return buffer.getvalue().encode("utf-8-sig")


def _compact(value) -> str:
    import json

    return json.dumps(value or {}, ensure_ascii=False, sort_keys=True)[:2000]


def events_csv(
    db: Session, access: AssessmentAccess, kind: str, filters: LogFilters, *, grouped: bool
) -> tuple[bytes, str]:
    access.require_hr()
    given = filters
    filters = with_default_range(db, access.admin.company_id, filters)
    statement, is_grouped = _events_statement(db, access, kind, filters, grouped)
    rows = db.execute(statement.limit(CSV_LIMIT)).all()
    lines = []
    for row in rows:
        data = _grouped_row(row) if is_grouped else _event_row(row)
        person, test, admin = data["person"] or {}, data["test"] or {}, data["admin"] or {}
        lines.append(
            (
                data["occurred_at"],
                data["kind"],
                data["event_type"],
                data["summary"],
                person.get("name"),
                person.get("type"),
                test.get("code"),
                test.get("title"),
                data["attempt_id"],
                admin.get("name"),
                data["group_key"],
                data.get("count", 1),
                data.get("first_at") or data["occurred_at"],
                _compact(data["details"]),
            )
        )
    _audit(db, access, "assessments.logs.exported", kind, given, len(lines), is_grouped)
    db.commit()
    return _csv(EVENT_HEADERS, lines), f"assessment-logs-{kind}-{core.now():%Y%m%d-%H%M}.csv"


def reports_csv(db: Session, access: AssessmentAccess, filters: LogFilters) -> tuple[bytes, str]:
    rows = db.execute(_reports_statement(db, access, filters).limit(CSV_LIMIT)).all()
    lines = []
    for row in rows:
        data = _report_row(row)
        person, test = data["person"] or {}, data["test"] or {}
        lines.append(
            (
                data["created_at"],
                data["where"],
                data["problem_type"],
                data["message"],
                data["status"],
                data["note"],
                (data["handled_by"] or {}).get("name"),
                data["handled_at"],
                person.get("name"),
                person.get("type"),
                test.get("code"),
                test.get("title"),
                data["attempt_id"],
                _compact(data["context"]),
            )
        )
    _audit(db, access, "assessments.logs.exported", "reports", filters, len(lines), False)
    db.commit()
    return _csv(REPORT_HEADERS, lines), f"assessment-logs-reports-{core.now():%Y%m%d-%H%M}.csv"


def _audit(
    db: Session,
    access: AssessmentAccess,
    action: str,
    tab: str,
    filters: LogFilters,
    count: int,
    grouped: bool,
) -> None:
    record_audit_log(
        db,
        access.admin,
        action,
        "assessment_logs",
        details={"tab": tab, "grouped": grouped, "filters": filters.audit(), "count": count},
    )


# ---- retention --------------------------------------------------------------------------


CLEANUP_BATCH = 5_000
CLEANUP_MAX_BATCHES = 40  # at most 200,000 rows per table per run; the next run goes on


def _delete_in_batches(db: Session, model, conditions: list, order_column) -> int:
    """Delete matching rows ``CLEANUP_BATCH`` ids at a time, committing each
    batch so no single statement locks a large range. Stops after
    ``CLEANUP_MAX_BATCHES`` batches; what is left goes on the next run."""
    removed = 0
    for _ in range(CLEANUP_MAX_BATCHES):
        ids = list(
            db.scalars(
                select(model.id).where(*conditions).order_by(order_column).limit(CLEANUP_BATCH)
            )
        )
        if not ids:
            break
        result = db.execute(
            delete(model).where(model.id.in_(ids)).execution_options(synchronize_session=False)
        )
        db.commit()
        removed += int(result.rowcount or 0)
        if len(ids) < CLEANUP_BATCH:
            break
    return removed


TICKET_RETENTION = timedelta(days=1)


def cleanup(db: Session, current: datetime | None = None, company_id: UUID | None = None) -> dict:
    """Delete entries, and resolved reports not changed since, older than the
    retention period, in batches (indexes on ``occurred_at`` and
    ``(status, updated_at)``). Commits per batch.

    All companies from the API loop; one company from the worker's maintain step."""
    days = max(1, settings.assessment_log_retention_days)
    cutoff = (current or core.now()) - timedelta(days=days)
    event_scope = [Event.occurred_at < cutoff]
    # updated_at is never earlier than handled_at or created_at.
    report_scope = [Report.status == "resolved", Report.updated_at < cutoff]
    # Spec 022: own-device exam tickets live 60 s; keep them a day, then go.
    ticket_scope = [AssessmentDeviceTicket.issued_at < (current or core.now()) - TICKET_RETENTION]
    if company_id is not None:
        event_scope.append(Event.company_id == company_id)
        report_scope.append(Report.company_id == company_id)
        ticket_scope.append(AssessmentDeviceTicket.company_id == company_id)
    events_removed = _delete_in_batches(db, Event, event_scope, Event.occurred_at)
    reports_removed = _delete_in_batches(db, Report, report_scope, Report.updated_at)
    tickets_removed = _delete_in_batches(
        db, AssessmentDeviceTicket, ticket_scope, AssessmentDeviceTicket.issued_at
    )
    db.commit()
    return {"events": events_removed, "reports": reports_removed, "device_tickets": tickets_removed}


# ---- problem reports and client errors from the exam page and the player --------------


def attempt_instrument(
    db: Session, company: UUID, employee_id: UUID, attempt_id: UUID
) -> UUID | None:
    """The test of one of this person's attempts; 404 when it is not his."""
    found = db.execute(
        select(
            HciAssignment.id,
            func.coalesce(AssessmentExamRequest.instrument_id, HciContentVersion.instrument_id),
        )
        .outerjoin(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .outerjoin(HciContentVersion, HciContentVersion.id == HciAssignment.version_id)
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            HciAssignment.employee_id == employee_id,
        )
    ).first()
    if found is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return found[1]


PROBLEM_WORDS = {
    "page_not_loading": "page not loading",
    "cannot_answer": "cannot answer",
    "picture_missing": "picture missing",
    "timer_wrong": "timer wrong",
    "other": "other",
}


def create_report(
    db: Session, company: UUID, employee_id: UUID, payload, default_attempt: UUID | None = None
) -> dict:
    """Store one problem report (message sealed) and log ``problem_reported``. Commits."""
    attempt_id = payload.attempt_id or default_attempt
    instrument_id = attempt_instrument(db, company, employee_id, attempt_id) if attempt_id else None
    context = payload.context.model_dump(mode="json")
    report = Report(
        company_id=company,
        employee_id=employee_id,
        attempt_id=attempt_id,
        instrument_id=instrument_id,
        where=payload.where,
        problem_type=payload.problem_type,
        encrypted_message="",
        context=context,
        status="open",
    )
    db.add(report)
    db.flush()
    report.encrypted_message = seal(
        {"text": payload.message.strip()}, company, report.id, MESSAGE_PURPOSE
    )
    assessment_log.activity(
        db,
        "problem_reported",
        company_id=company,
        summary=f"Problem reported: {PROBLEM_WORDS[payload.problem_type]} ({payload.where})",
        employee_id=employee_id,
        attempt_id=attempt_id,
        instrument_id=instrument_id,
        details={
            "report_id": str(report.id),
            "where": payload.where,
            "problem_type": payload.problem_type,
            "client_errors": len(context.get("client_errors") or []),
        },
    )
    db.commit()
    return {"id": str(report.id), "status": report.status, "created_at": _iso(report.created_at)}


def client_error(
    db: Session, session: AssessmentExamStationSession, payload, request_id: str | None
) -> dict:
    """One error the exam page saw, as a ``client_error`` entry. Commits."""
    attempt_id = payload.attempt_id or session.attempt_id
    instrument_id = None
    if attempt_id is not None:
        try:
            instrument_id = attempt_instrument(
                db, session.company_id, session.employee_id, attempt_id
            )
        except ApiError:
            attempt_id = None
    # The schema already keeps only the path and 80 characters of message.
    source = payload.source
    assessment_log.error(
        db,
        "client_error",
        company_id=session.company_id,
        summary=(
            "Exam page error: " + (f"{payload.name}: " if payload.name else "") + payload.message
        )[:300],
        employee_id=session.employee_id,
        attempt_id=attempt_id,
        instrument_id=instrument_id,
        details={
            "error_kind": payload.kind,
            "name": payload.name,
            "message": payload.message,
            "source": source,
            "status": payload.status,
            "client_at": payload.at,
            "app_version": payload.app_version,
            "request_id": request_id,
        },
        group_key=f"client_error:{payload.kind}:{payload.name}:{(source or payload.message)[:60]}",
    )
    db.commit()
    return {"logged": True}


# ---- 5xx on exam-station and assessment routes ------------------------------------------

LOGGED_PREFIXES = ("/api/v1/exam-station/", "/api/v1/assessments/", "/api/v1/assessments")


def is_logged_path(path: str) -> bool:
    return path.startswith(LOGGED_PREFIXES[:2]) or path == LOGGED_PREFIXES[2]


def _who(db: Session, authorization: str | None) -> tuple[UUID | None, UUID | None, UUID | None]:
    """(company, employee, admin) from the request's own credentials, if cheaply known."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None, None, None
    token = authorization.split(" ", 1)[1].strip()
    if token.startswith("kxs_") and len(token) <= 200:
        row = db.execute(
            select(
                AssessmentExamStationSession.company_id, AssessmentExamStationSession.employee_id
            ).where(AssessmentExamStationSession.token_hash == token_hash(token))
        ).first()
        return (row[0], row[1], None) if row else (None, None, None)
    try:
        payload = decode_jwt_token(token)
        company = UUID(str(payload["company_id"]))
        subject = UUID(str(payload["sub"]))
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        return None, None, None
    if payload.get("type") == "access":
        return company, None, subject
    if payload.get("type") == "employee_access":
        return company, subject, None
    return None, None, None


def record_server_error(
    factory,
    *,
    path: str,
    method: str,
    status: int,
    error_code: str,
    request_id: str | None,
    app_version: str | None,
    user_agent: str | None,
    authorization: str | None,
    company_id: UUID | None = None,
    employee_id: UUID | None = None,
    exception: str | None = None,
) -> None:
    """File one ``server_error``; skipped when the company is unknown. Never raises."""
    try:
        admin_id = None
        if company_id is None:
            with factory() as db:
                company_id, employee_id, admin_id = _who(db, authorization)
        if company_id is None:
            return
        route = path.removeprefix("/api/v1")[:120]
        assessment_log.error_now(
            factory,
            "server_error",
            company_id=company_id,
            employee_id=employee_id,
            admin_user_id=admin_id,
            summary=f"Server error {status} on {method} {route}"[:300],
            details={
                "route": route,
                "method": method,
                "status": status,
                "error_code": error_code,
                "request_id": request_id,
                "app_version": (app_version or "")[:40],
                "user_agent": (user_agent or "")[:200],
                "exception": exception,
            },
            group_key=f"server_error:{exception or error_code}:{_route_shape(route)}",
        )
    except Exception:  # noqa: BLE001 - logging must not turn one failure into two
        logger.warning("assessment server_error log write failed")


def _route_shape(route: str) -> str:
    """Ids replaced by ``:id`` so repeats on different records group together."""
    parts = []
    for part in route.split("/"):
        try:
            UUID(part)
            parts.append(":id")
        except ValueError:
            parts.append(part)
    return "/".join(parts)[:80]
