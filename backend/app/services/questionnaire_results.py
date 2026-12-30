"""Spec 024 phase 4: one person's own questionnaire results.

Contract: specs/024-questionnaires/contracts.md section 4. ``own_view`` is the
only source of the employee portal, the desktop app and the HR tab, so their
text and figures cannot differ. It reads this person's own attempts (never the
monthly snapshots) and holds no other person, team or company figure, no
single answer and no key.

A result shows the person's topic scores as they were scored at submission.
Withdrawn and deleted attempts have no result and never appear.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.hci_private import unseal
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import own_trends
from app.domain.assessments.open_schedule import is_wellbeing
from app.domain.assessments.period_figures import month_of
from app.models import Employee
from app.models.assessments import AssessmentSurveyWindow
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services.assessment_access import AssessmentAccess
from app.services.assessment_periods import company_timezone
from app.services.audit import record_audit_log
from app.services.hci_delivery import now, utc
from app.services.hci_foundation import commit

SCHEMA = 1
ATTEMPTS_READ = 400
SURVEY_WINDOWS_READ = 24


def _attempts(employee: Employee, *columns):
    """This person's named questionnaires (tests that belong to a family)."""
    company = employee.company_id
    return (
        select(*columns)
        .select_from(HciAssignment)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
        .where(
            HciAssignment.company_id == company,
            HciAssignment.employee_id == employee.id,
            HciAssignment.track == "open",
            HciCampaign.company_id == company,
            HciCampaign.classification != "anonymous",
            HciInstrument.company_id == company,
            HciInstrument.family.is_not(None),
        )
    )


def _topics(sealed: str, company_id: UUID, attempt_id: UUID) -> list[dict]:
    try:
        dimensions = unseal(sealed, company_id, attempt_id, "result").get("dimensions", {})
    except Exception:  # noqa: BLE001 - an unreadable result simply has no topics
        return []
    return [
        {
            "name": str(name),
            "score": own_trends.tenth(value.get("score")),
            "scale_min": value.get("scale_min", 1),
            "scale_max": value.get("scale_max", 10),
        }
        for name, value in dimensions.items()
        if isinstance(value, dict)
    ]


def _arabic_names(db: Session, company_id: UUID, version_ids: set[UUID]) -> dict[UUID, dict]:
    """{version: {topic: Arabic topic}} from the tests' own section names."""
    if not version_ids:
        return {}
    return {
        version_id: {
            item["section"]: item["section_ar"]
            for item in items or []
            if item.get("section") and item.get("section_ar")
        }
        for version_id, items in db.execute(
            select(HciContentVersion.id, HciContentVersion.items).where(
                HciContentVersion.company_id == company_id, HciContentVersion.id.in_(version_ids)
            )
        )
    }


def submitted(db: Session, employee: Employee, timezone: str) -> list[dict]:
    """His submitted questionnaires with topic scores, newest first (bounded)."""
    rows = db.execute(
        _attempts(
            employee,
            HciAssignment.id,
            HciAssignment.submitted_at,
            HciAssignment.encrypted_result,
            HciContentVersion.id.label("version_id"),
            HciContentVersion.source_metadata,
            HciInstrument.id.label("instrument_id"),
            HciInstrument.code,
            HciInstrument.title,
            HciInstrument.assessment_kind,
            HciInstrument.family,
            HciInstrument.family_group,
            HciInstrument.ai_excluded,
        )
        .where(
            HciAssignment.status == "submitted",
            HciAssignment.submitted_at.is_not(None),
            HciAssignment.encrypted_result.is_not(None),
            HciCampaign.disclose_results.is_(True),
        )
        .order_by(HciAssignment.submitted_at.desc(), HciAssignment.id)
        .limit(ATTEMPTS_READ)
    ).all()
    arabic = _arabic_names(db, employee.company_id, {row.version_id for row in rows})
    output = []
    for row in rows:
        at = utc(row.submitted_at)
        names = arabic.get(row.version_id, {})
        output.append(
            {
                "attempt_id": str(row.id),
                "instrument_id": str(row.instrument_id),
                "code": row.code,
                "title": row.title,
                "title_ar": (row.source_metadata or {}).get("title_ar", "") or "",
                "family": row.family,
                "group": row.family_group,
                "submitted_at": at.isoformat(),
                "period": f"{month_of(at, timezone):%Y-%m}",
                "topics": [
                    {**topic, "name_ar": names.get(topic["name"], "")}
                    for topic in _topics(row.encrypted_result, employee.company_id, row.id)
                ],
                "wellbeing": is_wellbeing(row.code, row.assessment_kind),
                # Well-being is never read by the AI, whatever its settings say.
                "ai_excluded": row.ai_excluded or is_wellbeing(row.code, row.assessment_kind),
            }
        )
    return output


def _due_count(db: Session, employee: Employee, current: datetime, wellbeing: bool) -> int:
    """Questionnaires open for him now and not yet submitted."""
    rows = db.execute(
        _attempts(
            employee, HciInstrument.id, HciInstrument.code, HciInstrument.assessment_kind
        ).where(
            HciAssignment.status.in_(["assigned", "in_progress"]),
            HciCampaign.status == "active",
            HciCampaign.opens_at <= current,
            HciCampaign.closes_at > current,
            func.coalesce(HciAssignment.deadline, HciCampaign.closes_at) > current,
        )
    ).all()
    return len(
        {row.id for row in rows if wellbeing or not is_wellbeing(row.code, row.assessment_kind)}
    )


def _stopped(db: Session, company_id: UUID, attempts: list[dict]) -> dict[str, str]:
    """{instrument: last named month} for tests that the anonymous staff survey
    took over after his last named answer: his own history ends there."""
    if not attempts:
        return {}
    last: dict[str, dict] = {}
    for attempt in attempts:
        last.setdefault(attempt["instrument_id"], attempt)
    stopped = {}
    for opens_at, snapshot in db.execute(
        select(AssessmentSurveyWindow.opens_at, AssessmentSurveyWindow.version_snapshot)
        .where(
            AssessmentSurveyWindow.company_id == company_id,
            AssessmentSurveyWindow.status.in_(["open", "closed"]),
        )
        .order_by(AssessmentSurveyWindow.opens_at.desc())
        .limit(SURVEY_WINDOWS_READ)
    ):
        for entry in snapshot or []:
            attempt = last.get(str(entry.get("instrument_id")))
            if attempt and utc(opens_at) > datetime.fromisoformat(attempt["submitted_at"]):
                stopped[attempt["instrument_id"]] = attempt["period"]
    return stopped


def _public(attempt: dict) -> dict:
    return {key: value for key, value in attempt.items() if key not in ("wellbeing", "ai_excluded")}


def own_view(db: Session, employee: Employee, *, wellbeing: bool = True) -> dict:
    """The payload of all three places. ``wellbeing`` is False only for an HR
    reader without the well-being grant."""
    from app.services import assessment_personal_analysis, assessment_plans

    if employee.status in candidate_rules.STAFF_EXCLUDED_STATUSES:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    company, current = employee.company_id, now()
    timezone = company_timezone(db, company)
    period = f"{month_of(current, timezone):%Y-%m}"
    everything = submitted(db, employee, timezone)
    attempts = [row for row in everything if wellbeing or not row["wellbeing"]]
    stopped = _stopped(db, company, attempts)
    titles = {row["instrument_id"]: (row["title"], row["title_ar"]) for row in attempts}
    return {
        "schema": SCHEMA,
        "language": assessment_plans.language_preference(db, company, employee.id),
        "period": period,
        "results": [_public(row) for row in attempts],
        "trends": own_trends.trends(attempts, stopped),
        "statistics": own_trends.statistics(
            attempts, period, _due_count(db, employee, current, wellbeing)
        ),
        "profile": own_trends.profile(attempts),
        "analysis": assessment_personal_analysis.analysis_view(db, employee, everything),
        "notices": [
            {
                "code": "history_stopped",
                "period": month,
                "instrument_id": instrument_id,
                "title": titles[instrument_id][0],
                "title_ar": titles[instrument_id][1],
            }
            for instrument_id, month in stopped.items()
        ],
        "hidden": [] if wellbeing else ["wellbeing"],
    }


def staff_member(db: Session, access: AssessmentAccess, employee_id: UUID) -> Employee:
    """HR only: a person of the company who is staff (candidates have no results here)."""
    access.require_hr()
    employee = db.scalar(
        select(Employee).where(
            Employee.id == employee_id, Employee.company_id == access.admin.company_id
        )
    )
    if employee is None or employee.status in candidate_rules.STAFF_EXCLUDED_STATUSES:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return employee


def person_view(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict:
    """The employee's Assessments tab (HR and General Admin). Audited without content."""
    from app.services.assessment_open import can_view_wellbeing

    employee = staff_member(db, access, employee_id)
    view = own_view(db, employee, wellbeing=can_view_wellbeing(db, access))
    record_audit_log(
        db,
        access.admin,
        "assessment_questionnaire_results_viewed",
        "employee",
        entity_id=employee.id,
        details={"results": len(view["results"])},
    )
    commit(db)
    return view
