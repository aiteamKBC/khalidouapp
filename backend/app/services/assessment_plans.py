"""Spec 013 — development criteria and AI development plans.

Owner: agent E. Contract: specs/013-employee-assessments/contracts.md section 5
and development-plan-prompts.md.

Privacy: the data sent to the model is built from an allow-list (part C) and
holds only team, job title, seniority, start date, exam results with section
scores, available exams, pending requests and last month's plan. Never exam
questions, keys or answers; never survey, wellbeing, questionnaire, tracker,
attendance or pay data. Prompts and replies are never logged or stored raw.
"""

import json
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session, undefer

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.hci_private import unseal
from app.domain.assessments import candidates as candidate_rules
from app.domain.assessments import levels, plan_rules
from app.models import AdminUser, Employee, Team, TeamMember, TeamOwner
from app.models.assessments import (
    AssessmentDevCriteria,
    AssessmentDevPlan,
    AssessmentEmployeeSetting,
    AssessmentExamRequest,
    AssessmentSubject,
    AssessmentTeamPaper,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciDevelopmentAction
from app.services import assessment_openai
from app.services.assessment_access import AssessmentAccess, is_author_employee
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches
from app.services.permissions import TEAM_MANAGER

TRIGGERS = {"monthly", "result", "on_demand"}
OPEN_REQUEST = ("pending_leader", "pending_hr", "approved")
CLAIM_MARK = "processing"
CLAIM_STALE = timedelta(minutes=10)
MAX_EXAMS_TAKEN = 50
MAX_AVAILABLE = 100
MONTHLY_QUEUE_LIMIT = 500


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return (value if value.tzinfo else value.replace(tzinfo=UTC)).isoformat()
    return value.isoformat()


# ---- team and people ------------------------------------------------------


def employee_team(db: Session, employee: Employee) -> Team | None:
    """Primary team if it is one of his active teams, else the first by name."""
    teams = list(
        db.scalars(
            select(Team)
            .join(TeamMember, TeamMember.team_id == Team.id)
            .where(
                TeamMember.employee_id == employee.id,
                TeamMember.status == "active",
                Team.company_id == employee.company_id,
                Team.status == "active",
            )
            .order_by(Team.name, Team.id)
            .limit(50)
        )
    )
    primary = next((team for team in teams if team.id == employee.primary_team_id), None)
    return primary or (teams[0] if teams else None)


def _employee(db: Session, company_id: UUID, employee_id: UUID) -> Employee:
    row = db.scalar(
        select(Employee).where(Employee.id == employee_id, Employee.company_id == company_id)
    )
    # Spec 014: candidates never get an AI development plan.
    if row is None or row.status in candidate_rules.STAFF_EXCLUDED_STATUSES:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return row


def _member_of(db: Session, employee_id: UUID, team_id: UUID) -> bool:
    return (
        db.scalar(
            select(TeamMember.id).where(
                TeamMember.employee_id == employee_id,
                TeamMember.team_id == team_id,
                TeamMember.status == "active",
            )
        )
        is not None
    )


def _scoped_employee(db: Session, access: AssessmentAccess, employee_id: UUID):
    """The employee and the team the plan belongs to, within the caller's scope."""
    access.require_leader_or_hr()
    employee = _employee(db, access.admin.company_id, employee_id)
    team = employee_team(db, employee)
    if access.is_hr:
        return employee, team
    if team is not None and access.sees_team(team.id):
        return employee, team
    # A leader may plan for a member of any of his teams.
    for team_id in access.leader_team_ids:
        if _member_of(db, employee.id, team_id):
            return employee, db.get(Team, team_id)
    raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)


def plan_owner(
    db: Session, company_id: UUID, team_id: UUID | None, employee_id: UUID
) -> UUID | None:
    """The leader who reviews the plan; else an HR admin of the company."""
    if team_id is not None:
        leader = db.scalar(
            select(AdminUser.id)
            .join(TeamOwner, TeamOwner.admin_user_id == AdminUser.id)
            .where(
                TeamOwner.team_id == team_id,
                AdminUser.company_id == company_id,
                AdminUser.status == "active",
                AdminUser.role == TEAM_MANAGER,
                or_(AdminUser.employee_id.is_(None), AdminUser.employee_id != employee_id),
            )
            .order_by(AdminUser.created_at, AdminUser.id)
            .limit(1)
        )
        if leader is not None:
            return leader
    return db.scalar(
        select(AdminUser.id)
        .where(
            AdminUser.company_id == company_id,
            AdminUser.status == "active",
            AdminUser.role.in_(["hr", "general_admin"]),
            or_(AdminUser.employee_id.is_(None), AdminUser.employee_id != employee_id),
        )
        .order_by(AdminUser.created_at, AdminUser.id)
        .limit(1)
    )


def language_preference(db: Session, company_id: UUID, employee_id: UUID) -> str:
    value = db.scalar(
        select(AssessmentEmployeeSetting.plan_language).where(
            AssessmentEmployeeSetting.company_id == company_id,
            AssessmentEmployeeSetting.employee_id == employee_id,
        )
    )
    return value or "en"


# ---- criteria -------------------------------------------------------------


def _current_criteria(db: Session, company_id: UUID, team_id: UUID | None):
    if team_id is None:
        return None
    return db.scalar(
        select(AssessmentDevCriteria)
        .where(
            AssessmentDevCriteria.company_id == company_id,
            AssessmentDevCriteria.team_id == team_id,
        )
        .order_by(AssessmentDevCriteria.version.desc())
        .limit(1)
    )


def _require_team(db: Session, access: AssessmentAccess, team_id: UUID) -> Team:
    access.require_leader_or_hr()
    access.require_team(team_id)
    team = db.scalar(
        select(Team).where(Team.id == team_id, Team.company_id == access.admin.company_id)
    )
    if team is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return team


def read_criteria(db: Session, access: AssessmentAccess, team_id: UUID) -> dict:
    _require_team(db, access, team_id)
    company = access.admin.company_id
    rows = db.execute(
        select(AssessmentDevCriteria, AdminUser.name)
        .outerjoin(AdminUser, AdminUser.id == AssessmentDevCriteria.author_admin_user_id)
        .where(
            AssessmentDevCriteria.company_id == company,
            AssessmentDevCriteria.team_id == team_id,
        )
        .order_by(AssessmentDevCriteria.version.desc())
        .limit(100)
    ).all()
    if rows:
        latest, author = rows[0]
        current = {
            "version": latest.version,
            "body": latest.body,
            "author": author or "",
            "created_at": _iso(latest.created_at),
            "is_default": latest.is_default_reset,
        }
    else:
        current = {
            "version": 0,
            "body": plan_rules.DEFAULT_CRITERIA,
            "author": "",
            "created_at": None,
            "is_default": True,
        }
    return {
        "team_id": str(team_id),
        "default_body": plan_rules.DEFAULT_CRITERIA,
        "current": current,
        "versions": [
            {
                "version": row.version,
                "author": author or "",
                "created_at": _iso(row.created_at),
                "is_default": row.is_default_reset,
            }
            for row, author in rows
        ],
    }


def save_criteria(
    db: Session, access: AssessmentAccess, team_id: UUID, body: str, *, reset: bool = False
) -> dict:
    _require_team(db, access, team_id)
    company = access.admin.company_id
    version = (
        db.scalar(
            select(func.max(AssessmentDevCriteria.version)).where(
                AssessmentDevCriteria.company_id == company,
                AssessmentDevCriteria.team_id == team_id,
            )
        )
        or 0
    ) + 1
    row = AssessmentDevCriteria(
        company_id=company,
        team_id=team_id,
        version=version,
        body=plan_rules.DEFAULT_CRITERIA if reset else body.strip(),
        is_default_reset=reset,
        author_admin_user_id=access.admin.id,
    )
    db.add(row)
    record_audit_log(
        db,
        access.admin,
        "assessments.criteria." + ("reset" if reset else "saved"),
        "assessment_dev_criteria",
        details={"team_id": str(team_id), "version": version},
    )
    commit(db)
    return read_criteria(db, access, team_id)


# ---- part C: the employee data block ----------------------------------------


def _sections(row: HciAssignment) -> list[dict]:
    """Section names and scores only, from the sealed result. Never answers."""
    if not row.encrypted_result:
        return []
    try:
        result = unseal(row.encrypted_result, row.company_id, row.id, "result")
    except Exception:  # noqa: BLE001 - an unreadable result simply has no sections
        return []
    sections = []
    dimensions = result.get("dimensions") if isinstance(result, dict) else None
    if isinstance(dimensions, dict):
        for name, value in list(dimensions.items())[:20]:
            score = value.get("score") if isinstance(value, dict) else None
            sections.append({"name": str(name)[:120], "score": _number(score)})
    elif isinstance(result, dict) and isinstance(result.get("sections"), list):
        for entry in result["sections"][:20]:
            if isinstance(entry, dict):
                sections.append(
                    {"name": str(entry.get("name", ""))[:120], "score": _number(entry.get("score"))}
                )
    return sections


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return round(float(value), 1)


def build_employee_data(
    db: Session,
    *,
    employee: Employee,
    team: Team | None,
    language: str,
    today: date,
) -> dict:
    company = employee.company_id
    subject_names = dict(
        db.execute(
            select(AssessmentSubject.id, AssessmentSubject.name).where(
                AssessmentSubject.company_id == company
            )
        ).all()
    )
    taken_rows = db.execute(
        select(HciAssignment, HciInstrument)
        .options(undefer(HciAssignment.encrypted_result))
        .join(HciContentVersion, HciContentVersion.id == HciAssignment.version_id)
        .join(HciInstrument, HciInstrument.id == HciContentVersion.instrument_id)
        .where(
            HciAssignment.company_id == company,
            HciAssignment.employee_id == employee.id,
            HciAssignment.track == "exam",
            HciAssignment.result_released_at.is_not(None),
            HciAssignment.reset_at.is_(None),
            HciContentVersion.company_id == company,
            HciInstrument.company_id == company,
        )
        .order_by(HciAssignment.result_released_at.desc())
        .limit(MAX_EXAMS_TAKEN)
    ).all()
    exams_taken = []
    passed_ids = set()
    passed_levels: dict = {}
    for row, instrument in taken_rows:
        if row.passed:
            passed_ids.add(instrument.id)
            if instrument.level is not None:
                passed_levels.setdefault(instrument.subject_id, set()).add(instrument.level)
        exams_taken.append(
            {
                "exam": instrument.code,
                "title": instrument.title,
                "subject": subject_names.get(instrument.subject_id),
                "level": instrument.level,
                "date": _iso(row.result_released_at.date()) if row.result_released_at else None,
                "score_out_of_10": float(row.score_total) if row.score_total is not None else None,
                "section_scores": _sections(row),
                "passed": bool(row.passed),
            }
        )
    team_ids = [team.id] if team is not None else []
    published = select(HciContentVersion.instrument_id).where(
        HciContentVersion.company_id == company,
        HciContentVersion.status == "published",
    )
    mapped = (
        list(
            db.scalars(
                select(HciInstrument)
                .where(
                    HciInstrument.company_id == company,
                    HciInstrument.track == "exam",
                    HciInstrument.is_active.is_(True),
                    HciInstrument.id.in_(
                        select(AssessmentTeamPaper.instrument_id).where(
                            AssessmentTeamPaper.company_id == company,
                            AssessmentTeamPaper.team_id.in_(team_ids),
                        )
                    ),
                    HciInstrument.id.in_(published),
                )
                .order_by(HciInstrument.code)
                .limit(MAX_AVAILABLE)
            )
        )
        if team_ids
        else []
    )
    existing_levels: dict = {}
    if mapped:
        subjects = {instrument.subject_id for instrument in mapped if instrument.subject_id}
        for subject_id, level in db.execute(
            select(HciInstrument.subject_id, HciInstrument.level).where(
                HciInstrument.company_id == company,
                HciInstrument.subject_id.in_(subjects),
                HciInstrument.level.is_not(None),
                HciInstrument.track == "exam",
                HciInstrument.id.in_(published),
            )
        ):
            existing_levels.setdefault(subject_id, set()).add(level)
    taken_codes = {entry["exam"] for entry in exams_taken}
    available = []
    for instrument in mapped:
        if instrument.id in passed_ids or is_author_employee(db, instrument, employee.id):
            continue
        subject_levels = existing_levels.get(instrument.subject_id, set())
        passed = passed_levels.get(instrument.subject_id, set())
        level = instrument.level if instrument.subject_id else None
        state = levels.level_state(level, passed, subject_levels)
        if state == "passed":
            continue
        available.append(
            {
                "exam": instrument.code,
                "title": instrument.title,
                "subject": subject_names.get(instrument.subject_id),
                "level": instrument.level,
                "prerequisite_level": levels.prerequisite_level(level, subject_levels),
                "state": state,
                "taken_before": instrument.code in taken_codes,
            }
        )
    pending = [
        {"exam": code, "level": level, "status": status}
        for code, level, status in db.execute(
            select(HciInstrument.code, HciInstrument.level, AssessmentExamRequest.status)
            .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
            .where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.employee_id == employee.id,
                AssessmentExamRequest.status.in_(OPEN_REQUEST),
                HciInstrument.company_id == company,
            )
            .order_by(AssessmentExamRequest.created_at)
            .limit(20)
        )
    ]
    period = plan_rules.plan_period(today)
    last = db.scalar(
        select(AssessmentDevPlan)
        .where(
            AssessmentDevPlan.company_id == company,
            AssessmentDevPlan.employee_id == employee.id,
            AssessmentDevPlan.period == plan_rules.previous_period(period),
            AssessmentDevPlan.status.in_(["published", "superseded"]),
            AssessmentDevPlan.published_at.is_not(None),
        )
        .order_by(AssessmentDevPlan.published_at.desc())
        .limit(1)
    )
    last_plan = None
    if last is not None:
        last_plan = {
            "period": _iso(last.period),
            "items": [
                {
                    "kind": kind,
                    "title": title,
                    "completed": state == "done" or progress >= 100,
                    "progress_percent": progress,
                }
                for kind, title, state, progress in db.execute(
                    select(
                        HciDevelopmentAction.item_kind,
                        HciDevelopmentAction.title,
                        HciDevelopmentAction.state,
                        HciDevelopmentAction.progress_percent,
                    )
                    .where(
                        HciDevelopmentAction.company_id == company,
                        HciDevelopmentAction.plan_id == last.id,
                    )
                    .order_by(HciDevelopmentAction.sort_order)
                    .limit(30)
                )
            ],
        }
    data = {
        "employee": {
            "team": team.name if team is not None else None,
            "job_title": employee.job_title,
            "seniority": employee.professional_seniority,
            "start_date": _iso(employee.start_date),
        },
        "exams_taken": exams_taken,
        "available_exams": available,
        "pending_requests": pending,
        "last_month_plan": last_plan,
        "today": today.isoformat(),
        "plan_period": {
            "start": period.isoformat(),
            "end": plan_rules.period_end(period).isoformat(),
        },
        "output_language": language,
    }
    plan_rules.check_data(data)
    return data


# ---- generation -----------------------------------------------------------


def generate(criteria: str, data: dict) -> dict:
    """Call the model (retry once on any failure) and return a validated plan.

    Returns {"status": "ok", "plan": {...}, "note": str, "dropped_exams": n} or
    {"status": "error", "error_code": code}. Never a half-parsed plan.
    """
    languages = plan_rules.languages_for(data["output_language"])
    system = plan_rules.system_prompt(
        criteria, json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True)
    )
    code = "invalid_output"
    for _ in range(2):
        try:
            raw = assessment_openai.complete_json(
                system, plan_rules.OUTPUT_REQUEST, schema=plan_rules.PLAN_JSON_SCHEMA
            )
        except assessment_openai.OpenAIUnavailable as error:
            code = error.code
            if code == "not_configured":
                break
            continue
        try:
            bodies, note = plan_rules.validate_output(raw, languages)
        except ValueError:
            code = "invalid_output"
            continue
        bodies, dropped = plan_rules.filter_exams(bodies, data["available_exams"])
        return {"status": "ok", "plan": bodies, "note": note, "dropped_exams": dropped}
    return {"status": "error", "error_code": code}


def _period_end_at(period: date) -> datetime:
    return datetime.combine(plan_rules.period_end(period), time(23, 59), tzinfo=UTC)


def _title(kind: str, entry: dict) -> str:
    field = {
        "focus_areas": "subject",
        "exams_to_request": "exam",
        "study_actions": "action",
        "carry_over": "item",
    }[kind]
    return str(entry.get(field, ""))[:240] or kind


def _store_items(db: Session, plan: AssessmentDevPlan, bodies: dict, owner_id: UUID) -> None:
    db.execute(
        delete(HciDevelopmentAction).where(
            HciDevelopmentAction.company_id == plan.company_id,
            HciDevelopmentAction.plan_id == plan.id,
        )
    )
    languages = list(bodies)
    order = 0
    for section in plan_rules.SECTIONS:
        count = max(len(bodies[language][section]) for language in languages)
        for index in range(count):
            payload = {
                language: bodies[language][section][index]
                for language in languages
                if index < len(bodies[language][section])
            }
            first = (
                payload[languages[0]] if languages[0] in payload else next(iter(payload.values()))
            )
            db.add(
                HciDevelopmentAction(
                    company_id=plan.company_id,
                    employee_id=plan.employee_id,
                    title=_title(section, first),
                    owner_admin_user_id=owner_id,
                    due_at=_period_end_at(plan.period),
                    state="open",
                    shared_with_employee=plan.status == "published",
                    plan_id=plan.id,
                    item_kind=plan_rules.ITEM_KIND[section],
                    payload=payload,
                    sort_order=order,
                )
            )
            order += 1
    plan.plan = {
        "languages": languages,
        "summary": {language: bodies[language]["summary"] for language in languages},
    }


def process_plan(db: Session, plan_id: UUID, *, criteria_override: str | None = None) -> None:
    """Generate one queued plan. Commits before calling the model."""
    plan = db.get(AssessmentDevPlan, plan_id)
    if plan is None or plan.status != "generating":
        return
    employee = db.get(Employee, plan.employee_id)
    team = db.get(Team, plan.team_id) if plan.team_id else None
    if employee is None or employee.company_id != plan.company_id:
        plan.status, plan.error_code = "error", "no_employee"
        commit(db)
        return
    owner = plan_owner(db, plan.company_id, plan.team_id, employee.id)
    criteria_row = _current_criteria(db, plan.company_id, plan.team_id)
    criteria = criteria_row.body if criteria_row is not None else plan_rules.DEFAULT_CRITERIA
    plan.criteria_id = criteria_row.id if criteria_row is not None else None
    plan.language = language_preference(db, plan.company_id, employee.id)
    plan.model = settings.openai_plan_model.strip()[:80]
    data = build_employee_data(
        db, employee=employee, team=team, language=plan.language, today=_now().date()
    )
    commit(db)  # never hold a transaction or row lock while the model answers
    if owner is None:
        outcome = {"status": "error", "error_code": "no_owner"}
    else:
        outcome = generate(criteria_override or criteria, data)
    plan = db.get(AssessmentDevPlan, plan_id)
    if plan is None or plan.status != "generating":
        return
    plan.generated_at = _now()
    plan.revision += 1
    if outcome["status"] != "ok":
        plan.status, plan.error_code = "error", outcome["error_code"]
        commit(db)
        return
    plan.status, plan.error_code = "draft", None
    plan.leader_note = outcome["note"]
    _store_items(db, plan, outcome["plan"], owner)
    plan.plan["dropped_exams"] = outcome["dropped_exams"]
    # Older unpublished drafts and errors for the same person and month give way.
    db.execute(
        update(AssessmentDevPlan)
        .where(
            AssessmentDevPlan.company_id == plan.company_id,
            AssessmentDevPlan.employee_id == plan.employee_id,
            AssessmentDevPlan.period == plan.period,
            AssessmentDevPlan.id != plan.id,
            AssessmentDevPlan.status.in_(["draft", "error"]),
        )
        .values(status="superseded")
    )
    from app.services.assessment_notifications import notify

    notify(
        db,
        company_id=plan.company_id,
        admin_user_id=owner,
        kind="plan_ready_for_review",
        title="A development plan is ready for review",
        body="Review and publish the draft plan.",
        link=f"/assessments/plans?plan={plan.id}",
        email=False,
    )
    commit(db)


def _queue(
    db: Session, *, company_id: UUID, employee: Employee, trigger: str, today: date
) -> AssessmentDevPlan | None:
    pending = db.scalar(
        select(AssessmentDevPlan.id).where(
            AssessmentDevPlan.company_id == company_id,
            AssessmentDevPlan.employee_id == employee.id,
            AssessmentDevPlan.status == "generating",
        )
    )
    if pending is not None:
        return None
    team = employee_team(db, employee)
    plan = AssessmentDevPlan(
        company_id=company_id,
        employee_id=employee.id,
        team_id=team.id if team is not None else None,
        period=plan_rules.plan_period(today),
        status="generating",
        trigger=trigger,
        language=language_preference(db, company_id, employee.id),
        revision=1,
    )
    db.add(plan)
    db.flush()
    return plan


def request_refresh(db: Session, *, company_id: UUID, employee_id: UUID, trigger: str) -> None:
    """Queue a plan refresh (e.g. after an exam result) in the caller's transaction.

    Never calls OpenAI and never commits: the maintenance job generates it.
    A refresh already waiting for the same employee is reused.
    """
    if trigger not in TRIGGERS:
        raise ValueError("Unknown plan trigger.")
    employee = db.scalar(
        select(Employee).where(Employee.id == employee_id, Employee.company_id == company_id)
    )
    if employee is None or employee.status in candidate_rules.STAFF_EXCLUDED_STATUSES:
        return None  # Spec 014: no plan for a candidate.
    _queue(db, company_id=company_id, employee=employee, trigger=trigger, today=_now().date())
    return None


def _claim(db: Session, plan_id: UUID, now: datetime) -> bool:
    result = db.execute(
        update(AssessmentDevPlan)
        .where(
            AssessmentDevPlan.id == plan_id,
            AssessmentDevPlan.status == "generating",
            or_(
                AssessmentDevPlan.error_code.is_(None),
                and_(
                    AssessmentDevPlan.error_code == CLAIM_MARK,
                    AssessmentDevPlan.generated_at < now - CLAIM_STALE,
                ),
            ),
        )
        .values(error_code=CLAIM_MARK, generated_at=now)
    )
    commit(db)
    return result.rowcount == 1


def run_monthly(db: Session, company_id: UUID, now: datetime, limit: int = 2) -> dict:
    """Maintenance step: queue monthly plans on the 1st, then generate a few.

    Wired into ``hci_jobs.maintain``. Bounded: queues at most 500 employees and
    generates at most ``limit`` plans per call.
    """
    if not settings.assessments_enabled:
        return {"status": "disabled"}
    queued = 0
    more = False
    if now.day == 1 and assessment_openai.configured():
        period = plan_rules.plan_period(now.date())
        already = select(AssessmentDevPlan.employee_id).where(
            AssessmentDevPlan.company_id == company_id,
            AssessmentDevPlan.period == period,
            AssessmentDevPlan.trigger == "monthly",
        )
        candidates = list(
            db.scalars(
                select(Employee)
                .where(
                    Employee.company_id == company_id,
                    Employee.status == "active",
                    Employee.id.in_(
                        select(TeamMember.employee_id)
                        .join(Team, Team.id == TeamMember.team_id)
                        .where(
                            TeamMember.status == "active",
                            Team.status == "active",
                            Team.company_id == company_id,
                        )
                    ),
                    Employee.id.not_in(already),
                )
                .order_by(Employee.id)
                .limit(MONTHLY_QUEUE_LIMIT + 1)
            )
        )
        more = len(candidates) > MONTHLY_QUEUE_LIMIT
        for employee in candidates[:MONTHLY_QUEUE_LIMIT]:
            # A waiting refresh is turned into this month's monthly plan.
            db.execute(
                update(AssessmentDevPlan)
                .where(
                    AssessmentDevPlan.company_id == company_id,
                    AssessmentDevPlan.employee_id == employee.id,
                    AssessmentDevPlan.status == "generating",
                    AssessmentDevPlan.error_code.is_(None),
                )
                .values(trigger="monthly", period=period)
            )
            if _queue(
                db, company_id=company_id, employee=employee, trigger="monthly", today=period
            ):
                queued += 1
        commit(db)
    waiting = list(
        db.scalars(
            select(AssessmentDevPlan.id)
            .where(
                AssessmentDevPlan.company_id == company_id,
                AssessmentDevPlan.status == "generating",
                or_(
                    AssessmentDevPlan.error_code.is_(None),
                    and_(
                        AssessmentDevPlan.error_code == CLAIM_MARK,
                        AssessmentDevPlan.generated_at < now - CLAIM_STALE,
                    ),
                ),
            )
            .order_by(AssessmentDevPlan.created_at, AssessmentDevPlan.id)
            .limit(limit + 1)
        )
    )
    processed = 0
    for plan_id in waiting[:limit]:
        if _claim(db, plan_id, now):
            process_plan(db, plan_id)
            processed += 1
    return {
        "status": "ok",
        "queued": queued,
        "processed": processed,
        "more_work_likely": more or len(waiting) > limit,
    }


# ---- leader and HR views ----------------------------------------------------


def _bodies_for(db: Session, plans: list[AssessmentDevPlan]) -> dict:
    """Plan bodies rebuilt from their development actions, one query for all."""
    section_of = {kind: section for section, kind in plan_rules.ITEM_KIND.items()}
    result = {}
    for plan in plans:
        if plan.plan:
            languages = plan.plan.get("languages", [])
            result[plan.id] = {
                language: {
                    "summary": plan.plan.get("summary", {}).get(language, ""),
                    **{section: [] for section in plan_rules.SECTIONS},
                }
                for language in languages
            }
    if not result:
        return result
    company = plans[0].company_id
    for plan_id, kind, payload in db.execute(
        select(
            HciDevelopmentAction.plan_id,
            HciDevelopmentAction.item_kind,
            HciDevelopmentAction.payload,
        )
        .where(
            HciDevelopmentAction.company_id == company,
            HciDevelopmentAction.plan_id.in_(list(result)),
        )
        .order_by(HciDevelopmentAction.plan_id, HciDevelopmentAction.sort_order)
        .limit(100 * len(result))
    ):
        section = section_of.get(kind)
        for language, body in result[plan_id].items():
            if section and payload and language in payload:
                body[section].append(payload[language])
    return result


def plan_rows(db: Session, plans: list[AssessmentDevPlan], *, for_employee: bool = False):
    if not plans:
        return []
    company = plans[0].company_id
    employees = dict(
        db.execute(
            select(Employee.id, Employee.name).where(
                Employee.company_id == company,
                Employee.id.in_({plan.employee_id for plan in plans}),
            )
        ).all()
    )
    team_ids = {plan.team_id for plan in plans if plan.team_id}
    teams = (
        dict(
            db.execute(
                select(Team.id, Team.name).where(Team.company_id == company, Team.id.in_(team_ids))
            ).all()
        )
        if team_ids
        else {}
    )
    bodies = _bodies_for(db, plans)
    rows = []
    for plan in plans:
        row = {
            "id": str(plan.id),
            "employee": {"id": str(plan.employee_id), "name": employees.get(plan.employee_id, "")},
            "team": {"id": str(plan.team_id), "name": teams.get(plan.team_id, "")}
            if plan.team_id
            else None,
            "period": plan.period.isoformat(),
            "status": plan.status,
            "trigger": plan.trigger,
            "language": plan.language,
            "plan": bodies.get(plan.id),
            "error_code": None if plan.error_code == CLAIM_MARK else plan.error_code,
            "generated_at": _iso(plan.generated_at),
            "published_at": _iso(plan.published_at),
            "dropped_exams": (plan.plan or {}).get("dropped_exams", 0),
            "revision": plan.revision,
        }
        if not for_employee:
            row["note_for_team_leader"] = plan.leader_note
            row["model"] = plan.model
        rows.append(row)
    return rows


def plan_data(db: Session, plan: AssessmentDevPlan, *, for_employee: bool = False) -> dict:
    return plan_rows(db, [plan], for_employee=for_employee)[0]


def _plan(db: Session, access: AssessmentAccess, plan_id: UUID, *, lock: bool = False):
    access.require_leader_or_hr()
    statement = select(AssessmentDevPlan).where(
        AssessmentDevPlan.id == plan_id,
        AssessmentDevPlan.company_id == access.admin.company_id,
    )
    plan = db.scalar(statement.with_for_update() if lock else statement)
    if plan is None or plan.trigger == "test":
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    if not access.is_hr:
        access.require_team(plan.team_id)
    return plan


def list_plans(
    db: Session,
    access: AssessmentAccess,
    *,
    team_id: UUID | None,
    period: date | None,
    status: str | None,
    page: int,
    page_size: int,
):
    access.require_leader_or_hr()
    statement = select(AssessmentDevPlan).where(
        AssessmentDevPlan.company_id == access.admin.company_id,
        AssessmentDevPlan.trigger != "test",
    )
    if team_id is not None:
        access.require_team(team_id)
        statement = statement.where(AssessmentDevPlan.team_id == team_id)
    elif not access.is_hr:
        statement = statement.where(AssessmentDevPlan.team_id.in_(access.leader_team_ids))
    if period is not None:
        statement = statement.where(AssessmentDevPlan.period == period.replace(day=1))
    if status:
        statement = statement.where(AssessmentDevPlan.status == status)
    else:
        statement = statement.where(AssessmentDevPlan.status != "superseded")
    total = db.scalar(select(func.count()).select_from(statement.subquery())) or 0
    rows = db.scalars(
        statement.order_by(AssessmentDevPlan.created_at.desc(), AssessmentDevPlan.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return plan_rows(db, list(rows)), {
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": (total + page_size - 1) // page_size,
    }


def read_plan(db: Session, access: AssessmentAccess, plan_id: UUID) -> dict:
    return plan_data(db, _plan(db, access, plan_id))


def generate_on_demand(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict:
    employee, team = _scoped_employee(db, access, employee_id)
    existing = db.scalar(
        select(AssessmentDevPlan).where(
            AssessmentDevPlan.company_id == access.admin.company_id,
            AssessmentDevPlan.employee_id == employee.id,
            AssessmentDevPlan.status == "generating",
        )
    )
    if existing is not None and existing.error_code == CLAIM_MARK:
        raise ApiError("ASSESSMENT_PLAN_GENERATING", "A plan is being generated already.", 409)
    plan = existing
    if plan is None:
        plan = AssessmentDevPlan(
            company_id=access.admin.company_id,
            employee_id=employee.id,
            team_id=team.id if team is not None else None,
            period=plan_rules.plan_period(_now().date()),
            status="generating",
            trigger="on_demand",
            revision=1,
        )
        db.add(plan)
    else:
        plan.trigger = "on_demand"
    record_audit_log(
        db,
        access.admin,
        "assessments.plan.generate",
        "assessment_dev_plan",
        details={"employee_id": str(employee.id)},
    )
    commit(db)
    plan_id = plan.id
    if _claim(db, plan_id, _now()):
        process_plan(db, plan_id)
    return plan_data(db, db.get(AssessmentDevPlan, plan_id))


def test_criteria(
    db: Session, access: AssessmentAccess, team_id: UUID, employee_id: UUID, body: str | None
) -> dict:
    """Generate on one employee with the given or current criteria. Not saved."""
    _require_team(db, access, team_id)
    employee = _employee(db, access.admin.company_id, employee_id)
    if not _member_of(db, employee.id, team_id):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    team = db.get(Team, team_id)
    current = _current_criteria(db, access.admin.company_id, team_id)
    criteria = body if body is not None else (current.body if current else "")
    language = language_preference(db, access.admin.company_id, employee.id)
    data = build_employee_data(
        db, employee=employee, team=team, language=language, today=_now().date()
    )
    record_audit_log(
        db,
        access.admin,
        "assessments.criteria.tested",
        "assessment_dev_criteria",
        details={"team_id": str(team_id), "employee_id": str(employee.id)},
    )
    commit(db)  # nothing is held open while the model answers
    outcome = generate(criteria or plan_rules.DEFAULT_CRITERIA, data)
    if outcome["status"] != "ok":
        return {"status": "error", "error_code": outcome["error_code"], "language": language}
    return {
        "status": "ok",
        "error_code": None,
        "language": language,
        "plan": outcome["plan"],
        "note_for_team_leader": outcome["note"],
        "dropped_exams": outcome["dropped_exams"],
    }


def edit_plan(
    db: Session,
    access: AssessmentAccess,
    plan_id: UUID,
    *,
    expected_revision: int,
    bodies: dict,
    note: str,
) -> dict:
    plan = _plan(db, access, plan_id, lock=True)
    revision_matches(plan.revision, expected_revision)
    if plan.status != "draft":
        raise ApiError("ASSESSMENT_PLAN_NOT_DRAFT", "Only a draft plan can be edited.", 409)
    languages = list((plan.plan or {}).get("languages") or plan_rules.languages_for(plan.language))
    try:
        clean, note = plan_rules.validate_output(
            {"plans": bodies, "note_for_team_leader": note}, languages
        )
    except ValueError as error:
        raise ApiError("ASSESSMENT_PLAN_INVALID", str(error), 422) from None
    employee = db.get(Employee, plan.employee_id)
    team = db.get(Team, plan.team_id) if plan.team_id else None
    data = build_employee_data(
        db, employee=employee, team=team, language=plan.language, today=_now().date()
    )
    clean, dropped = plan_rules.filter_exams(clean, data["available_exams"])
    owner = plan_owner(db, plan.company_id, plan.team_id, plan.employee_id) or access.admin.id
    _store_items(db, plan, clean, owner)
    plan.plan["dropped_exams"] = dropped
    plan.leader_note = note
    plan.edited_by_admin_user_id = access.admin.id
    plan.revision += 1
    record_audit_log(
        db,
        access.admin,
        "assessments.plan.edited",
        "assessment_dev_plan",
        entity_id=plan.id,
        details={"revision": plan.revision},
    )
    commit(db)
    return plan_data(db, plan)


def publish_plan(
    db: Session, access: AssessmentAccess, plan_id: UUID, expected_revision: int
) -> dict:
    plan = _plan(db, access, plan_id, lock=True)
    revision_matches(plan.revision, expected_revision)
    if plan.status != "draft":
        raise ApiError("ASSESSMENT_PLAN_NOT_DRAFT", "Only a draft plan can be published.", 409)
    db.execute(
        update(AssessmentDevPlan)
        .where(
            AssessmentDevPlan.company_id == plan.company_id,
            AssessmentDevPlan.employee_id == plan.employee_id,
            AssessmentDevPlan.id != plan.id,
            AssessmentDevPlan.status == "published",
        )
        .values(status="superseded")
    )
    db.execute(
        update(HciDevelopmentAction)
        .where(
            HciDevelopmentAction.company_id == plan.company_id,
            HciDevelopmentAction.plan_id == plan.id,
        )
        .values(shared_with_employee=True)
    )
    plan.status = "published"
    plan.published_at = _now()
    plan.published_by_admin_user_id = access.admin.id
    plan.revision += 1
    record_audit_log(
        db,
        access.admin,
        "assessments.plan.published",
        "assessment_dev_plan",
        entity_id=plan.id,
        details={"revision": plan.revision},
    )
    from app.services.assessment_notifications import notify

    notify(
        db,
        company_id=plan.company_id,
        employee_id=plan.employee_id,
        kind="plan_published",
        title="Your development plan is ready",
        body="Open My assessments to see this month's plan.",
        link="/employee?tab=assessments",
    )
    commit(db)
    return plan_data(db, plan)


# ---- employee view ----------------------------------------------------------


def employee_plan(db: Session, employee: Employee) -> dict:
    preference = language_preference(db, employee.company_id, employee.id)
    plan = db.scalar(
        select(AssessmentDevPlan)
        .where(
            AssessmentDevPlan.company_id == employee.company_id,
            AssessmentDevPlan.employee_id == employee.id,
            AssessmentDevPlan.status == "published",
        )
        .order_by(AssessmentDevPlan.published_at.desc())
        .limit(1)
    )
    if plan is None:
        return {"language_preference": preference, "plan": None}
    view = plan_data(db, plan, for_employee=True)
    bodies = view["plan"] or {}
    wanted = plan_rules.languages_for(preference)
    shown = {language: body for language, body in bodies.items() if language in wanted}
    view["plan"] = shown or bodies  # fall back to what was generated
    for hidden in ("trigger", "error_code", "generated_at", "dropped_exams", "status"):
        view.pop(hidden, None)
    return {"language_preference": preference, "plan": view}


def set_language(db: Session, employee: Employee, language: str) -> dict:
    row = db.scalar(
        select(AssessmentEmployeeSetting).where(
            AssessmentEmployeeSetting.company_id == employee.company_id,
            AssessmentEmployeeSetting.employee_id == employee.id,
        )
    )
    if row is None:
        row = AssessmentEmployeeSetting(company_id=employee.company_id, employee_id=employee.id)
        db.add(row)
    row.plan_language = language
    commit(db)
    return {"language": language}
