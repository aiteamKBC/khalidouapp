""" "Who is this for?" assignment rules: CRUD, preview, saved audiences, views (part C).

Contract: specs/014-candidate-assessments/assignments-contract.md section 4.

Access (all enforced here, on the server):
- HR and General Admin manage every rule.
- A team leader manages only rules of tests he wrote, only with audiences
  inside the teams he leads (``assessment_audience.check_scope``), never
  everyone, never candidates. Candidates are HR only.
- The author of a test is reached by its rules like anyone else (owner, 14 Dec).
- The staff survey is not a rule: it always goes to everyone and is shown as
  a fixed, read-only row.
- A rule reaching more than 50 people, or everyone, is saved only when the
  caller sends the count it showed (409 ``ASSESSMENT_RULE_CONFIRM`` otherwise).
- Every create, edit, pause, resume, end and duplicate is audited.

Delivery (requests, attempts, reminders, the worker) lives in ``assessment_delivery``.
"""

from datetime import datetime
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from pydantic import Field
from sqlalchemy import func, or_, select, union, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import assignment_rules as policy
from app.domain.assessments import audience as audience_rules
from app.models import AdminUser, Employee, Team, TeamMember
from app.models.assessments import (
    AssessmentAssignmentRule,
    AssessmentAudience,
    AssessmentCandidate,
    AssessmentExamRequest,
    AssessmentRuleGrant,
    AssessmentSurveyParticipation,
    AssessmentSurveyWindow,
)
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.models.questionnaires import AssessmentSchedule
from app.schemas.assessments import (
    AudiencePreview,
    RuleCreate,
    RuleStatusChange,
    RuleTiming,
    RuleUpdate,
    SavedAudienceInput,
    SavedAudienceUpdate,
    TestLimits,
)
from app.schemas.hci_foundation import HciInput
from app.services import assessment_audience as audiences
from app.services import assessment_delivery as delivery
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches

Rule = AssessmentAssignmentRule
Grant = AssessmentRuleGrant
ENTITY = "assessment_assignment_rule"
MAX_PAGE_SIZE = 100
TEST_RULES_SHOWN = 50
VIEW_RULE_LIMIT = 300
SAVED_LIMIT = 200
OPTION_LIMIT = 200
NOT_ASSIGNED = "Not assigned"
STAFF_SURVEY_TIMING = "Opens on the 10th for seven days, every month"
COMPLETED_REQUEST = "completed"
SUBMITTED_ATTEMPT = "submitted"


class RuleDuplicate(HciInput):
    request_key: str = Field(min_length=8, max_length=80)


def _not_found() -> ApiError:
    return ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)


def _iso(value: datetime | None) -> str | None:
    value = policy.utc(value)
    return value.isoformat() if value else None


def _rule_id(company_id: UUID, kind: str, request_key: str) -> UUID:
    """Rules have no request-key column: a retried save maps to the same id."""
    return uuid5(NAMESPACE_URL, f"khaliduo:{company_id}:{kind}:{request_key}")


def scope_for(access: AssessmentAccess) -> audiences.Scope:
    access.require_leader_or_hr()
    return audiences.HR if access.is_hr else audiences.Scope(frozenset(access.leader_team_ids))


def _instrument_for(
    db: Session, access: AssessmentAccess, instrument_id: UUID, *, lock: bool = False
) -> HciInstrument:
    """HR: any test of the company. A leader: only tests he wrote (else not found)."""
    statement = select(HciInstrument).where(
        HciInstrument.id == instrument_id, HciInstrument.company_id == access.admin.company_id
    )
    instrument = db.scalar(statement.with_for_update() if lock else statement)
    if instrument is None or not (access.is_hr or access.wrote(instrument)):
        raise _not_found()
    return instrument


def _rule_for(db: Session, access: AssessmentAccess, rule_id: UUID, *, lock: bool = False):
    statement = select(Rule).where(Rule.id == rule_id, Rule.company_id == access.admin.company_id)
    rule = db.scalar(statement.with_for_update() if lock else statement)
    if rule is None:
        raise _not_found()
    return rule, _instrument_for(db, access, rule.instrument_id)


def _audit(db: Session, access: AssessmentAccess, action: str, rule: Rule, **details) -> None:
    # Identifiers and counters only; never names of the people reached.
    record_audit_log(db, access.admin, action, ENTITY, entity_id=rule.id, details={**details})


# ---- serialisation ------------------------------------------------------------------


def _definitions(db: Session, company_id: UUID, rules: list[Rule]) -> tuple[dict, dict]:
    """(saved audience id -> (name, current definition or None when archived), rule id -> Audience|None)."""
    saved_ids = {rule.saved_audience_id for rule in rules if rule.saved_audience_id}
    saved = {}
    if saved_ids:
        for identity, name, definition, archived in db.execute(
            select(
                AssessmentAudience.id,
                AssessmentAudience.name,
                AssessmentAudience.definition,
                AssessmentAudience.archived_at,
            ).where(
                AssessmentAudience.company_id == company_id, AssessmentAudience.id.in_(saved_ids)
            )
        ):
            saved[identity] = (name, None if archived else definition)
    parsed = {}
    for rule in rules:
        definition = rule.audience
        if rule.saved_audience_id in saved and saved[rule.saved_audience_id][1] is not None:
            definition = saved[rule.saved_audience_id][1]
        try:
            parsed[rule.id] = audience_rules.parse(definition)
        except audience_rules.AudienceError:
            parsed[rule.id] = None
    return saved, parsed


def _phrases(db: Session, company_id: UUID, parsed: dict) -> dict[UUID, str]:
    team_ids = set()
    for audience in parsed.values():
        if audience is not None:
            team_ids |= audience.team_ids()
    names = audiences.team_names(db, company_id, team_ids)
    return {
        key: audience_rules.describe(audience, names)
        if audience is not None
        else "Audience needs attention"
        for key, audience in parsed.items()
    }


def _counts(db: Session, company_id: UUID, ids: list[UUID], current: datetime) -> tuple:
    completed: dict[UUID, int] = {}
    for rule_id, count in db.execute(
        select(
            AssessmentExamRequest.rule_id,
            func.count(func.distinct(AssessmentExamRequest.employee_id)),
        )
        .where(
            AssessmentExamRequest.company_id == company_id,
            AssessmentExamRequest.rule_id.in_(ids),
            AssessmentExamRequest.status == COMPLETED_REQUEST,
        )
        .group_by(AssessmentExamRequest.rule_id)
    ):
        completed[rule_id] = completed.get(rule_id, 0) + count
    # A grant may point to a copy another assignment gave (never two copies of a paper).
    submitted = union(
        select(HciAssignment.rule_id.label("rule_id"), HciAssignment.employee_id).where(
            HciAssignment.company_id == company_id,
            HciAssignment.rule_id.in_(ids),
            HciAssignment.status == SUBMITTED_ATTEMPT,
        ),
        select(Grant.rule_id, HciAssignment.employee_id)
        .join(HciAssignment, HciAssignment.id == Grant.hci_assignment_id)
        .where(
            Grant.company_id == company_id,
            Grant.rule_id.in_(ids),
            HciAssignment.company_id == company_id,
            HciAssignment.status == SUBMITTED_ATTEMPT,
        ),
    ).subquery()
    for rule_id, count in db.execute(
        select(submitted.c.rule_id, func.count()).group_by(submitted.c.rule_id)
    ):
        completed[rule_id] = completed.get(rule_id, 0) + count
    overdue = dict(
        db.execute(
            select(Grant.rule_id, func.count(func.distinct(Grant.employee_id)))
            .select_from(Grant)
            .outerjoin(AssessmentExamRequest, AssessmentExamRequest.id == Grant.exam_request_id)
            .outerjoin(HciAssignment, HciAssignment.id == Grant.hci_assignment_id)
            .where(
                Grant.company_id == company_id,
                Grant.rule_id.in_(ids),
                Grant.due_at.is_not(None),
                Grant.due_at <= current,
                or_(
                    AssessmentExamRequest.status.in_(policy.OPEN_REQUEST_STATUSES),
                    HciAssignment.status.in_(policy.OPEN_ATTEMPT_STATUSES),
                ),
            )
            .group_by(Grant.rule_id)
        ).all()
    )
    return completed, overdue


def _schedule_names(db: Session, company_id: UUID, rules: list[Rule]) -> dict[UUID, str]:
    ids = {rule.schedule_id for rule in rules if rule.schedule_id}
    if not ids:
        return {}
    return dict(
        db.execute(
            select(AssessmentSchedule.id, AssessmentSchedule.name).where(
                AssessmentSchedule.company_id == company_id, AssessmentSchedule.id.in_(ids)
            )
        ).all()
    )


def rule_rows(db: Session, access: AssessmentAccess, rules: list[Rule]) -> list[dict]:
    """The contract ``Rule`` JSON for each rule, with a fixed number of queries."""
    if not rules:
        return []
    company = access.admin.company_id
    current = delivery.now()
    instruments = delivery._instruments(
        db,
        company,
        {rule.instrument_id for rule in rules} | {rule.after_pass_instrument_id for rule in rules},
    )
    saved, parsed = _definitions(db, company, rules)
    phrases = _phrases(db, company, parsed)
    creators = dict(
        db.execute(
            select(AdminUser.id, AdminUser.name).where(
                AdminUser.company_id == company,
                AdminUser.id.in_({rule.created_by_admin_user_id for rule in rules}),
            )
        ).all()
    )
    named = _schedule_names(db, company, rules)
    completed, overdue = _counts(db, company, [rule.id for rule in rules], current)
    output = []
    for rule in rules:
        instrument = instruments.get(rule.instrument_id)
        after = instruments.get(rule.after_pass_instrument_id)
        output.append(
            {
                "id": str(rule.id),
                "revision": rule.revision,
                "status": rule.status,
                "source": rule.source,
                "instrument": {
                    "id": str(rule.instrument_id),
                    "code": instrument.code if instrument else "",
                    "title": instrument.title if instrument else "",
                    "track": instrument.track if instrument else "",
                    "kind": instrument.assessment_kind if instrument else "",
                    "approval_mode": instrument.approval_mode if instrument else "",
                },
                # Spec 024: a schedule's rule is changed through the schedule.
                "schedule": {"id": str(rule.schedule_id), "name": named.get(rule.schedule_id, "")}
                if rule.schedule_id
                else None,
                "audience": rule.audience,
                "saved_audience": {
                    "id": str(rule.saved_audience_id),
                    "name": saved.get(rule.saved_audience_id, ("",))[0],
                }
                if rule.saved_audience_id
                else None,
                "audience_phrase": phrases[rule.id],
                "delivery": rule.delivery,
                "available_from": _iso(rule.available_from),
                "available_until": _iso(rule.available_until),
                "due_at": _iso(rule.due_at),
                "due_days": rule.due_days,
                "remind_days_before": rule.remind_days_before,
                "remind_overdue": rule.remind_overdue,
                "repeat": rule.repeat,
                "repeat_months": rule.repeat_months,
                "after_pass_instrument": {
                    "id": str(after.id),
                    "code": after.code,
                    "title": after.title,
                }
                if after
                else None,
                "include_future": rule.include_future,
                "reached_count": rule.reached_count,
                "completed_count": completed.get(rule.id, 0),
                "overdue_count": overdue.get(rule.id, 0),
                "last_evaluated_at": _iso(rule.last_evaluated_at),
                "created_by": creators.get(rule.created_by_admin_user_id, ""),
                "created_at": _iso(rule.created_at),
                "updated_at": _iso(rule.updated_at),
                "can_edit": rule.status != "ended"
                and rule.schedule_id is None
                and instrument is not None
                and (access.is_hr or access.wrote(instrument)),
            }
        )
    return output


def rule_data(db: Session, access: AssessmentAccess, rule: Rule) -> dict:
    return rule_rows(db, access, [rule])[0]


def rules_for_test(db: Session, access: AssessmentAccess, instrument_id: UUID) -> list[dict]:
    """The test detail's ``rules`` (bounded, newest first)."""
    rules = list(
        db.scalars(
            select(Rule)
            .where(Rule.company_id == access.admin.company_id, Rule.instrument_id == instrument_id)
            .order_by(Rule.created_at.desc(), Rule.id)
            .limit(TEST_RULES_SHOWN)
        )
    )
    return rule_rows(db, access, rules)


def audience_phrases(db: Session, company_id: UUID, instrument_ids) -> dict[UUID, str]:
    """Bank list: active rules' phrases per test joined with "; ", or "Not assigned"."""
    ids = list(instrument_ids)
    output = {identity: NOT_ASSIGNED for identity in ids}
    if not ids:
        return output
    rules = list(
        db.scalars(
            select(Rule)
            .where(
                Rule.company_id == company_id,
                Rule.instrument_id.in_(ids),
                Rule.status == "active",
            )
            .order_by(Rule.created_at, Rule.id)
            .limit(VIEW_RULE_LIMIT)
        )
    )
    _, parsed = _definitions(db, company_id, rules)
    phrases = _phrases(db, company_id, parsed)
    grouped: dict[UUID, list[str]] = {}
    for rule in rules:
        grouped.setdefault(rule.instrument_id, []).append(phrases[rule.id])
    for identity, values in grouped.items():
        output[identity] = "; ".join(dict.fromkeys(values))
    return output


def limits_data(instrument: HciInstrument) -> dict:
    return {
        "approval_mode": instrument.approval_mode,
        "level_order": instrument.level_order,
        "max_attempts": instrument.max_attempts,
        "retake_wait_days": instrument.retake_wait_days,
        "prerequisite_instrument_id": str(instrument.prerequisite_instrument_id)
        if instrument.prerequisite_instrument_id
        else None,
        "result_release": instrument.result_release,
    }


# ---- list --------------------------------------------------------------------------------


def _staff_survey_row(db: Session, company_id: UUID) -> dict:
    window = db.scalar(
        select(AssessmentSurveyWindow)
        .where(
            AssessmentSurveyWindow.company_id == company_id,
            AssessmentSurveyWindow.kind == "staff_survey",
            AssessmentSurveyWindow.status.in_(("open", "closed")),
        )
        .order_by(AssessmentSurveyWindow.opens_at.desc())
        .limit(1)
    )
    reached = completed = None
    if window is not None:
        reached = int(
            db.scalar(
                select(func.count())
                .select_from(Employee)
                .where(Employee.company_id == company_id, Employee.status == "active")
            )
            or 0
        )
        completed = int(
            db.scalar(
                select(func.count())
                .select_from(AssessmentSurveyParticipation)
                .where(
                    AssessmentSurveyParticipation.company_id == company_id,
                    AssessmentSurveyParticipation.window_id == window.id,
                )
            )
            or 0
        )
    return {
        "kind": "staff_survey",
        "title": "Staff survey",
        "audience_phrase": "Everyone",
        "delivery": "assigned",
        "timing": STAFF_SURVEY_TIMING,
        # None (not zero) when no survey window has opened yet.
        "reached_count": reached,
        "completed_count": completed,
    }


def list_rules(
    db: Session,
    access: AssessmentAccess,
    *,
    status: str | None = None,
    instrument_id: UUID | None = None,
    source: str | None = None,
    delivery_mode: str | None = None,
    search: str | None = None,
    page: int = 1,
    page_size: int = 25,
) -> dict:
    scope_for(access)
    company = access.admin.company_id
    page_size = max(1, min(page_size, MAX_PAGE_SIZE))
    statement = (
        select(Rule)
        .join(HciInstrument, HciInstrument.id == Rule.instrument_id)
        .where(Rule.company_id == company, HciInstrument.company_id == company)
    )
    if not access.is_hr:
        statement = statement.where(HciInstrument.author_admin_user_id == access.admin.id)
    if status:
        statement = statement.where(Rule.status == status)
    if instrument_id:
        statement = statement.where(Rule.instrument_id == instrument_id)
    if source:
        statement = statement.where(Rule.source == source)
    if delivery_mode:
        statement = statement.where(Rule.delivery == delivery_mode)
    if search and search.strip():
        text = search.strip()
        statement = statement.where(
            HciInstrument.title.icontains(text, autoescape=True)
            | HciInstrument.code.icontains(text, autoescape=True)
        )
    total = int(db.scalar(select(func.count()).select_from(statement.subquery())) or 0)
    rules = list(
        db.scalars(
            statement.order_by(Rule.updated_at.desc(), Rule.id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    )
    return {
        "items": rule_rows(db, access, rules),
        "total": total,
        "page": page,
        "page_size": page_size,
        "fixed": [_staff_survey_row(db, company)],
    }


def get_rule(db: Session, access: AssessmentAccess, rule_id: UUID) -> dict:
    scope_for(access)
    rule, _ = _rule_for(db, access, rule_id)
    return rule_data(db, access, rule)


# ---- validation shared by create and update -------------------------------------------


def _resolve_choice(db: Session, access: AssessmentAccess, payload) -> tuple:
    """(Audience, stored definition, saved audience id) from an AudienceChoice."""
    company = access.admin.company_id
    if payload.saved_audience_id is not None:
        saved = db.scalar(
            select(AssessmentAudience).where(
                AssessmentAudience.id == payload.saved_audience_id,
                AssessmentAudience.company_id == company,
                AssessmentAudience.archived_at.is_(None),
            )
        )
        if saved is None:
            raise _not_found()
        audience = audiences.parse_or_422(saved.definition)
        return audience, audience.as_json(), saved.id
    audience = audiences.parse_or_422(payload.audience)
    return audience, audience.as_json(), None


def _check_people(
    db: Session, company_id: UUID, audience: audience_rules.Audience, scope: audiences.Scope
) -> None:
    """A leader may name only current members of the teams he leads."""
    if not scope.is_leader:
        return
    named = audience.employee_ids()
    if not named:
        return
    people = audience_rules.Audience(
        include=(
            audience_rules.Clause((audience_rules.Condition("people", employee_ids=tuple(named)),)),
        )
    )
    if audiences.matching(db, company_id, people, named, scope=scope) != named:
        raise ApiError(
            "ASSESSMENT_AUDIENCE_FORBIDDEN", "Choose only current members of teams you lead.", 403
        )


def _prepare(
    db: Session, access: AssessmentAccess, payload: RuleTiming, instrument: HciInstrument
) -> tuple:
    """Validate a create/update; returns (audience, definition, saved id, count)."""
    company = access.admin.company_id
    scope = scope_for(access)
    if instrument.assessment_kind == "staff_survey":
        raise ApiError(
            "ASSESSMENT_RULE_STAFF_SURVEY",
            "The staff survey always goes to everyone and cannot be narrowed.",
            409,
        )
    audience, definition, saved_id = _resolve_choice(db, access, payload)
    audiences.check_scope(audience, scope)
    _check_people(db, company, audience, scope)
    if instrument.track != "exam" and any(
        clause.for_candidates for clause in (*audience.include, *audience.exclude)
    ):
        raise ApiError(
            "ASSESSMENT_AUDIENCE_INVALID",
            "Candidates take exam-device tests only.",
            422,
        )
    if payload.delivery == "on_request" and payload.repeat != "once":
        raise ApiError("ASSESSMENT_AUDIENCE_INVALID", "Repeats apply to assigned tests only.", 422)
    if payload.after_pass_instrument_id is not None:
        found = db.scalar(
            select(HciInstrument.id).where(
                HciInstrument.id == payload.after_pass_instrument_id,
                HciInstrument.company_id == company,
            )
        )
        if found is None or found == instrument.id:
            raise ApiError(
                "ASSESSMENT_AUDIENCE_INVALID", "Choose another test that must be passed first.", 422
            )
    if payload.delivery == "assigned" and not delivery.published_ids(db, company, [instrument.id]):
        raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "Publish this test before assigning it.", 409)
    count = audiences.count(db, company, audience, scope=scope)
    if policy.needs_confirmation(count, audience.is_everyone, payload.confirm_count):
        raise ApiError(
            "ASSESSMENT_RULE_CONFIRM",
            f"This reaches {count} people. Check the count and confirm to save.",
            409,
            {"count": count},
        )
    return audience, definition, saved_id, count


def _apply(rule: Rule, payload: RuleTiming, definition: dict, saved_id: UUID | None) -> None:
    rule.audience = definition
    rule.saved_audience_id = saved_id
    rule.delivery = payload.delivery
    rule.available_from = payload.available_from
    rule.available_until = payload.available_until
    rule.due_at = payload.due_at
    rule.due_days = payload.due_days
    rule.remind_days_before = payload.remind_days_before
    rule.remind_overdue = payload.remind_overdue
    rule.repeat = payload.repeat
    rule.repeat_months = payload.repeat_months
    rule.after_pass_instrument_id = payload.after_pass_instrument_id
    rule.include_future = payload.include_future or payload.repeat == "on_join_company"


# ---- create, update, status, duplicate -------------------------------------------------


def _refuse_schedule_rule(rule: Rule) -> None:
    if rule.schedule_id is not None:
        raise ApiError(
            "ASSESSMENT_RULE_IN_SCHEDULE",
            "This assignment belongs to a schedule. Change the schedule instead.",
            409,
        )


def _refuse_repeat(db: Session, rule: Rule, instrument: HciInstrument) -> None:
    """Spec 024: never the same test twice for the same audience and month (409)."""
    from app.services import assessment_test_checks as checks

    if rule.delivery != "assigned":
        return
    checks.refuse_duplicate(
        db,
        rule.company_id,
        [instrument],
        delivery.rule_audience(db, rule),
        checks.rule_months(rule, None, delivery.company_timezone(db, rule.company_id)),
        except_rule_id=rule.id,
    )


def create_rule(db: Session, access: AssessmentAccess, payload: RuleCreate) -> dict:
    scope_for(access)
    company = access.admin.company_id
    rule_id = _rule_id(company, "rule", payload.request_key)
    previous = db.scalar(select(Rule).where(Rule.id == rule_id, Rule.company_id == company))
    if previous is not None:
        if previous.instrument_id != payload.instrument_id:
            raise ApiError("HCI_CONFLICT", "This request key was already used.", 409)
        _instrument_for(db, access, previous.instrument_id)
        return rule_data(db, access, previous)
    instrument = _instrument_for(db, access, payload.instrument_id)
    _, definition, saved_id, count = _prepare(db, access, payload, instrument)
    rule = Rule(
        id=rule_id,
        company_id=company,
        instrument_id=instrument.id,
        status="active",
        source="manual",
        created_by_admin_user_id=access.admin.id,
        reached_count=0,
        revision=1,
        created_at=delivery.now(),
    )
    _apply(rule, payload, definition, saved_id)
    _refuse_repeat(db, rule, instrument)
    db.add(rule)
    db.flush()
    delivery.after_save(db, rule, instrument, delivery.now(), audience_count=count)
    _audit(
        db,
        access,
        "assessment_rule_created",
        rule,
        instrument_id=str(instrument.id),
        delivery=rule.delivery,
        count=count,
    )
    commit(db)
    return rule_data(db, access, rule)


def _refuse_window_rule(db: Session, rule: Rule) -> None:
    """Spec 022 (M6): an assignment made with an availability window delivers
    once; changing, pausing or resuming it could give the exam again without
    the window. It can still be ended; assign again for other people."""
    if delivery.rule_has_request_window(db, rule):
        raise ApiError(
            "ASSESSMENT_RULE_HAS_WINDOW",
            "These exams were assigned with an availability window, so this assignment "
            "can't be changed. End it or assign the exam again.",
            409,
        )


def update_rule(db: Session, access: AssessmentAccess, rule_id: UUID, payload: RuleUpdate) -> dict:
    scope_for(access)
    rule, instrument = _rule_for(db, access, rule_id, lock=True)
    revision_matches(rule.revision, payload.expected_revision)
    if rule.status == "ended":
        raise ApiError(
            "ASSESSMENT_RULE_ENDED", "An ended rule cannot be changed. Duplicate it instead.", 409
        )
    _refuse_schedule_rule(rule)
    _refuse_window_rule(db, rule)
    _, definition, saved_id, count = _prepare(db, access, payload, instrument)
    before = rule.audience
    _apply(rule, payload, definition, saved_id)
    if definition != before:
        _refuse_repeat(db, rule, instrument)
    rule.updated_by_admin_user_id = access.admin.id
    rule.revision += 1
    delivery.release_legacy_recurrence(db, rule)
    db.flush()
    delivery.after_save(db, rule, instrument, delivery.now(), audience_count=count)
    _audit(db, access, "assessment_rule_updated", rule, delivery=rule.delivery, count=count)
    commit(db)
    return rule_data(db, access, rule)


TRANSITIONS = {
    "pause": ({"active"}, "paused", "assessment_rule_paused"),
    "resume": ({"paused"}, "active", "assessment_rule_resumed"),
    "end": ({"active", "paused"}, "ended", "assessment_rule_ended"),
}


def change_status(
    db: Session, access: AssessmentAccess, rule_id: UUID, payload: RuleStatusChange
) -> dict:
    """Pause, resume or end. Nothing already given is cancelled or deleted."""
    scope = scope_for(access)
    rule, instrument = _rule_for(db, access, rule_id, lock=True)
    revision_matches(rule.revision, payload.expected_revision)
    _refuse_schedule_rule(rule)
    allowed, target, action = TRANSITIONS[payload.action]
    if rule.status not in allowed:
        raise ApiError("ASSESSMENT_RULE_STATUS", f"This rule is {rule.status}.", 409)
    if target != "ended":
        _refuse_window_rule(db, rule)
    current = delivery.now()
    rule.status = target
    rule.revision += 1
    delivery.release_legacy_recurrence(db, rule)
    if target == "paused":
        rule.paused_at, rule.next_run_at = current, None
    elif target == "ended":
        rule.ended_at, rule.next_run_at = current, None
    else:
        audience = delivery.rule_audience(db, rule)
        audiences.check_scope(audience, scope)
        rule.paused_at = None
        rule.updated_by_admin_user_id = access.admin.id
        db.flush()
        count = audiences.count(
            db,
            rule.company_id,
            audience,
            scope=delivery.scopes(db, rule.company_id, [rule])[rule.id],
        )
        delivery.after_save(db, rule, instrument, current, audience_count=count)
    _audit(db, access, action, rule)
    commit(db)
    return rule_data(db, access, rule)


def duplicate_rule(
    db: Session, access: AssessmentAccess, rule_id: UUID, payload: RuleDuplicate
) -> dict:
    """A paused copy (same test, audience and timing) to adjust and resume."""
    scope_for(access)
    company = access.admin.company_id
    copy_id = _rule_id(company, "duplicate", payload.request_key)
    previous = db.scalar(select(Rule).where(Rule.id == copy_id, Rule.company_id == company))
    if previous is not None:
        _instrument_for(db, access, previous.instrument_id)
        return rule_data(db, access, previous)
    source, _ = _rule_for(db, access, rule_id)
    _refuse_schedule_rule(source)
    current = delivery.now()
    copy = Rule(
        id=copy_id,
        company_id=company,
        instrument_id=source.instrument_id,
        audience=source.audience,
        saved_audience_id=source.saved_audience_id,
        delivery=source.delivery,
        available_from=source.available_from,
        available_until=source.available_until,
        due_at=source.due_at,
        due_days=source.due_days,
        remind_days_before=source.remind_days_before,
        remind_overdue=source.remind_overdue,
        repeat=source.repeat,
        repeat_months=source.repeat_months,
        after_pass_instrument_id=source.after_pass_instrument_id,
        include_future=source.include_future,
        status="paused",
        source="manual",
        created_by_admin_user_id=access.admin.id,
        paused_at=current,
        reached_count=0,
        revision=1,
    )
    db.add(copy)
    db.flush()
    _audit(db, access, "assessment_rule_duplicated", copy, from_rule_id=str(source.id))
    commit(db)
    return rule_data(db, access, copy)


# ---- preview, saved audiences, options -------------------------------------------------


def preview(db: Session, access: AssessmentAccess, payload: AudiencePreview) -> dict:
    scope = scope_for(access)
    company = access.admin.company_id
    audience, _, _ = _resolve_choice(db, access, payload)
    audiences.check_scope(audience, scope)
    _check_people(db, company, audience, scope)
    if payload.instrument_id is not None:
        _instrument_for(db, access, payload.instrument_id)
    count = audiences.count(db, company, audience, scope=scope)
    return {
        "count": count,
        "phrase": audiences.describe(db, company, audience),
        "people": audiences.people(
            db,
            company,
            audience,
            page=payload.page,
            page_size=payload.page_size,
            search=payload.search,
            scope=scope,
            show_email=access.is_hr,
        ),
    }


def _saved_rows(db: Session, company_id: UUID, rows: list[AssessmentAudience]) -> list[dict]:
    parsed = {}
    for row in rows:
        try:
            parsed[row.id] = audience_rules.parse(row.definition)
        except audience_rules.AudienceError:
            parsed[row.id] = None
    phrases = _phrases(db, company_id, parsed)
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "phrase": phrases[row.id],
            "definition": row.definition,
            "revision": row.revision,
        }
        for row in rows
    ]


def list_saved(db: Session, access: AssessmentAccess) -> dict:
    scope = scope_for(access)
    company = access.admin.company_id
    rows = list(
        db.scalars(
            select(AssessmentAudience)
            .where(
                AssessmentAudience.company_id == company, AssessmentAudience.archived_at.is_(None)
            )
            .order_by(AssessmentAudience.name, AssessmentAudience.id)
            .limit(SAVED_LIMIT)
        )
    )
    if scope.is_leader:
        usable = []
        for row in rows:
            try:
                audience_rules.check_leader_scope(
                    audience_rules.parse(row.definition), set(scope.led_team_ids or ())
                )
            except audience_rules.AudienceError:
                continue
            usable.append(row)
        rows = usable
    return {"items": _saved_rows(db, company, rows)}


def _saved_or_404(db: Session, access: AssessmentAccess, audience_id: UUID) -> AssessmentAudience:
    row = db.scalar(
        select(AssessmentAudience)
        .where(
            AssessmentAudience.id == audience_id,
            AssessmentAudience.company_id == access.admin.company_id,
            AssessmentAudience.archived_at.is_(None),
        )
        .with_for_update()
    )
    if row is None:
        raise _not_found()
    return row


def _name_taken() -> ApiError:
    return ApiError("ASSESSMENT_AUDIENCE_NAME_TAKEN", "A saved audience has this name.", 409)


def _check_name(db: Session, company_id: UUID, name: str, except_id: UUID | None = None):
    statement = select(AssessmentAudience.id).where(
        AssessmentAudience.company_id == company_id,
        AssessmentAudience.archived_at.is_(None),
        func.lower(AssessmentAudience.name) == name.lower(),
    )
    if except_id is not None:
        statement = statement.where(AssessmentAudience.id != except_id)
    if db.scalar(statement.limit(1)) is not None:
        raise _name_taken()


def _commit_saved(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _name_taken() from None


def create_saved(db: Session, access: AssessmentAccess, payload: SavedAudienceInput) -> dict:
    access.require_hr()
    company = access.admin.company_id
    name = payload.name.strip()
    audience = audiences.parse_or_422(payload.definition)
    _check_name(db, company, name)
    row = AssessmentAudience(
        id=uuid4(),
        company_id=company,
        name=name,
        definition=audience.as_json(),
        created_by_admin_user_id=access.admin.id,
        revision=1,
    )
    db.add(row)
    db.flush()
    record_audit_log(
        db, access.admin, "assessment_audience_created", "assessment_audience", entity_id=row.id
    )
    _commit_saved(db)
    return _saved_rows(db, company, [row])[0]


def update_saved(
    db: Session, access: AssessmentAccess, audience_id: UUID, payload: SavedAudienceUpdate
) -> dict:
    """Rules linked to it follow the new definition; their stored copy is refreshed."""
    access.require_hr()
    company = access.admin.company_id
    row = _saved_or_404(db, access, audience_id)
    revision_matches(row.revision, payload.expected_revision)
    if payload.name is not None:
        name = payload.name.strip()
        _check_name(db, company, name, except_id=row.id)
        row.name = name
    if payload.definition is not None:
        row.definition = audiences.parse_or_422(payload.definition).as_json()
        db.execute(
            update(Rule)
            .where(
                Rule.company_id == company,
                Rule.saved_audience_id == row.id,
                Rule.status != "ended",
            )
            .values(audience=row.definition)
            .execution_options(synchronize_session=False)
        )
    row.revision += 1
    record_audit_log(
        db, access.admin, "assessment_audience_updated", "assessment_audience", entity_id=row.id
    )
    _commit_saved(db)
    return _saved_rows(db, company, [row])[0]


def archive_saved(
    db: Session, access: AssessmentAccess, audience_id: UUID, expected_revision: int
) -> None:
    """Archive; rules that used it keep their own copy of the definition."""
    access.require_hr()
    row = _saved_or_404(db, access, audience_id)
    revision_matches(row.revision, expected_revision)
    row.archived_at = delivery.now()
    row.revision += 1
    record_audit_log(
        db, access.admin, "assessment_audience_archived", "assessment_audience", entity_id=row.id
    )
    commit(db)


def _distinct(db: Session, column, company_id: UUID, members) -> list[str]:
    statement = select(column).where(
        Employee.company_id == company_id,
        Employee.status == "active",
        column.is_not(None),
        column != "",
    )
    if members is not None:
        statement = statement.where(Employee.id.in_(members))
    return sorted(
        {value for value in db.scalars(statement.distinct().limit(OPTION_LIMIT)) if value},
        key=str.lower,
    )


def options(db: Session, access: AssessmentAccess) -> dict:
    """Choices for the audience editor. A leader: his teams only, no positions."""
    scope = scope_for(access)
    company = access.admin.company_id
    teams = select(Team.id, Team.name).where(Team.company_id == company, Team.status == "active")
    members = None
    if scope.is_leader:
        led = list(scope.led_team_ids or ())
        teams = teams.where(Team.id.in_(led))
        members = (
            select(TeamMember.employee_id)
            .join(Team, Team.id == TeamMember.team_id)
            .where(
                Team.company_id == company,
                Team.status == "active",
                TeamMember.status == "active",
                TeamMember.team_id.in_(led),
            )
        )
    positions = []
    if not scope.is_leader:
        positions = sorted(
            {
                value
                for value in db.scalars(
                    select(AssessmentCandidate.position)
                    .where(
                        AssessmentCandidate.company_id == company,
                        AssessmentCandidate.outcome.is_(None),
                    )
                    .distinct()
                    .limit(OPTION_LIMIT)
                )
                if value
            },
            key=str.lower,
        )
    return {
        "teams": [
            {"id": str(identity), "name": name}
            for identity, name in db.execute(teams.order_by(Team.name, Team.id).limit(500))
        ],
        "job_titles": _distinct(db, Employee.job_title, company, members),
        "seniorities": _distinct(db, Employee.professional_seniority, company, members),
        "stacks": _distinct(db, Employee.professional_stack, company, members),
        "positions": positions,
    }


# ---- team and person views -------------------------------------------------------------


def _visible_rules(db: Session, access: AssessmentAccess) -> list[Rule]:
    company = access.admin.company_id
    statement = (
        select(Rule)
        .join(HciInstrument, HciInstrument.id == Rule.instrument_id)
        .where(
            Rule.company_id == company,
            HciInstrument.company_id == company,
            Rule.status != "ended",
        )
    )
    if not access.is_hr:
        statement = statement.where(HciInstrument.author_admin_user_id == access.admin.id)
    return list(db.scalars(statement.order_by(Rule.created_at, Rule.id).limit(VIEW_RULE_LIMIT)))


def team_tests(db: Session, access: AssessmentAccess, team_id: UUID) -> dict:
    scope_for(access)
    access.require_team(team_id)
    company = access.admin.company_id
    team = db.scalar(select(Team).where(Team.id == team_id, Team.company_id == company))
    if team is None:
        raise _not_found()
    rules = _visible_rules(db, access)
    members = (
        select(TeamMember.employee_id)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            Team.company_id == company, TeamMember.team_id == team_id, TeamMember.status == "active"
        )
    )
    reached = delivery.reached_by(
        db, company, rules, lambda statement: statement.where(Employee.id.in_(members))
    )
    _, parsed = _definitions(db, company, rules)
    phrases = _phrases(db, company, parsed)
    chosen, reasons = [], {}
    for rule in rules:
        audience = parsed.get(rule.id)
        named = audience is not None and any(
            team_id in condition.team_ids
            for clause in audience.include
            for condition in clause.conditions
        )
        if audience is not None and audience.is_everyone:
            reasons[rule.id] = "Everyone"
        elif named:
            reasons[rule.id] = f"{team.name} is in the audience: {phrases[rule.id]}"
        elif reached.get(rule.id):
            reasons[rule.id] = f"Some members match: {phrases[rule.id]}"
        else:
            continue
        chosen.append(rule)
    rows = rule_rows(db, access, chosen)
    items = [
        {
            "rule": row,
            "reason": reasons[rule.id],
            "members_reached": len(reached.get(rule.id, ())),
        }
        for rule, row in zip(chosen, rows, strict=True)
    ]
    items.sort(key=lambda item: (item["rule"]["instrument"]["title"].lower(), item["rule"]["id"]))
    return {"items": items}


def person_rules(db: Session, access: AssessmentAccess, employee_id: UUID) -> dict:
    """The rules reaching one person, with where he stands on each."""
    scope_for(access)
    company = access.admin.company_id
    employee = db.scalar(
        select(Employee).where(Employee.id == employee_id, Employee.company_id == company)
    )
    if employee is None:
        raise _not_found()
    if not access.is_hr:
        # A leader: only current members of his teams (never a candidate).
        member = db.scalar(
            select(TeamMember.id)
            .join(Team, Team.id == TeamMember.team_id)
            .where(
                Team.company_id == company,
                Team.status == "active",
                TeamMember.employee_id == employee.id,
                TeamMember.status == "active",
                TeamMember.team_id.in_(list(access.leader_team_ids)),
            )
            .limit(1)
        )
        if member is None or employee.status != "active":
            raise _not_found()
    rules = _visible_rules(db, access)
    reached = delivery.reached_by(
        db, company, rules, lambda statement: statement.where(Employee.id == employee.id)
    )
    current = delivery.now()
    grants: dict[UUID, list[tuple]] = {}
    if rules:
        for grant, request_status, attempt_status in db.execute(
            select(Grant, AssessmentExamRequest.status, HciAssignment.status)
            .outerjoin(AssessmentExamRequest, AssessmentExamRequest.id == Grant.exam_request_id)
            .outerjoin(HciAssignment, HciAssignment.id == Grant.hci_assignment_id)
            .where(
                Grant.company_id == company,
                Grant.employee_id == employee.id,
                Grant.rule_id.in_([rule.id for rule in rules]),
            )
            .order_by(Grant.granted_at.desc())
        ):
            grants.setdefault(grant.rule_id, []).append((grant, request_status, attempt_status))
    chosen = [
        rule for rule in rules if rule.id in grants or employee.id in reached.get(rule.id, ())
    ]
    rows = rule_rows(db, access, chosen)
    items = []
    for rule, row in zip(chosen, rows, strict=True):
        items.append({"rule": row, "state": _person_state(rule, grants.get(rule.id), current)})
    return {"items": items}


def _person_state(rule: Rule, grants, current: datetime) -> str:
    """available | waiting | assigned | overdue | completed | closed."""
    if not grants:
        return "available" if rule.delivery == "on_request" else "waiting"
    grant, request_status, attempt_status = grants[0]
    if request_status == COMPLETED_REQUEST or attempt_status == SUBMITTED_ATTEMPT:
        return "completed"
    still_open = request_status in policy.OPEN_REQUEST_STATUSES or (
        attempt_status in policy.OPEN_ATTEMPT_STATUSES
    )
    if not still_open:
        return "closed"
    if grant.due_at is not None and policy.utc(grant.due_at) <= current:
        return "overdue"
    return "assigned"


# ---- per-test limits ---------------------------------------------------------------------


def update_limits(
    db: Session, access: AssessmentAccess, instrument_id: UUID, payload: TestLimits
) -> dict:
    """Approval, attempts, waiting time, level order, prerequisite, result release."""
    from app.services import assessment_bank as bank

    access.require_leader_or_hr()
    instrument = bank.bank_instrument(db, access, instrument_id, lock=True)
    bank.require_edit(access, instrument)
    revision_matches(instrument.revision, payload.expected_revision)
    fields = payload.model_fields_set
    if (
        "approval_mode" in fields
        and payload.approval_mode is not None
        and not access.is_hr
        and not policy.leader_may_set_approval(payload.approval_mode, instrument.track)
    ):
        raise ApiError(
            "ASSESSMENT_APPROVAL_FORBIDDEN",
            "Only HR can remove the HR step from an exam-device test.",
            403,
        )
    if "prerequisite_instrument_id" in fields and payload.prerequisite_instrument_id is not None:
        found = db.scalar(
            select(HciInstrument.id).where(
                HciInstrument.id == payload.prerequisite_instrument_id,
                HciInstrument.company_id == instrument.company_id,
            )
        )
        if found is None or found == instrument.id:
            raise ApiError(
                "ASSESSMENT_PREREQUISITE_INVALID", "Choose another test that must be passed.", 422
            )
    for name in (
        "approval_mode",
        "level_order",
        "max_attempts",
        "retake_wait_days",
        "prerequisite_instrument_id",
        "result_release",
    ):
        if name in fields and getattr(payload, name) is not None:
            setattr(instrument, name, getattr(payload, name))
    for name in payload.clear:
        setattr(instrument, name, None)
    instrument.revision += 1
    record_audit_log(
        db,
        access.admin,
        "assessment_test_limits_updated",
        "hci_instrument",
        entity_id=instrument.id,
        entity_name=instrument.code,
        details=limits_data(instrument),
    )
    commit(db)
    return bank.read_test(db, access, instrument.id)


# ---- used by the bank's target_team_ids (kept working) -----------------------------------


def team_mapping_rule(db: Session, company_id: UUID, instrument_id: UUID) -> Rule | None:
    """The test's active team-mapping rule: on request, one "teams" condition only.

    Paused rules are left alone, so echoing the editor's targets never resumes one.
    """
    for rule in db.scalars(
        select(Rule)
        .where(
            Rule.company_id == company_id,
            Rule.instrument_id == instrument_id,
            Rule.status == "active",
            Rule.delivery == "on_request",
            Rule.saved_audience_id.is_(None),
        )
        .order_by((Rule.source == "team_mapping").desc(), Rule.created_at, Rule.id)
        .limit(50)
    ):
        if mapped_team_ids(rule) is not None:
            return rule
    return None


def mapped_team_ids(rule: Rule) -> list[str] | None:
    try:
        audience = audience_rules.parse(rule.audience)
    except audience_rules.AudienceError:
        return None
    if audience.exclude or len(audience.include) != 1:
        return None
    conditions = audience.include[0].conditions
    if len(conditions) != 1 or conditions[0].type != "teams":
        return None
    return sorted(str(value) for value in conditions[0].team_ids)


def set_team_mapping(
    db: Session, access: AssessmentAccess, instrument: HciInstrument, team_ids: list[UUID]
) -> None:
    """Bank ``target_team_ids``: keep one on-request rule for exactly these teams.

    HR only (checked by the caller). An empty list ends the rule; nothing
    already requested or taken changes. Flushes only.
    """
    company = access.admin.company_id
    rule = team_mapping_rule(db, company, instrument.id)
    wanted = sorted({str(value) for value in team_ids})
    if rule is not None and mapped_team_ids(rule) == wanted:
        return
    current = delivery.now()
    if not wanted:
        if rule is not None:
            rule.status, rule.ended_at, rule.next_run_at = "ended", current, None
            rule.revision += 1
            _audit(db, access, "assessment_rule_ended", rule, via="bank_targets")
        return
    definition = {
        "include": [{"conditions": [{"type": "teams", "team_ids": wanted}]}],
        "exclude": [],
    }
    if rule is None:
        db.flush()  # a test created in the same request must exist before its rule
        rule = Rule(
            id=uuid4(),
            company_id=company,
            instrument_id=instrument.id,
            audience=definition,
            delivery="on_request",
            repeat="once",
            include_future=True,
            status="active",
            source="team_mapping",
            created_by_admin_user_id=access.admin.id,
            reached_count=0,
            revision=1,
        )
        db.add(rule)
        action = "assessment_rule_created"
    else:
        rule.audience = definition
        rule.updated_by_admin_user_id = access.admin.id
        rule.revision += 1
        action = "assessment_rule_updated"
    db.flush()
    delivery.refresh_reached(db, rule, instrument, current)
    _audit(db, access, action, rule, via="bank_targets", teams=len(wanted))
