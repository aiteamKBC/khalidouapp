"""Named questionnaire schedules (spec 024, phase 1).

Contract: specs/024-questionnaires/contracts.md section 1.

A schedule owns the audience, the monthly window and the reminders; each of its
tests is one assignment rule with ``schedule_id``. Delivery stays in
``assessment_delivery``: this module only keeps the rules in step with the
schedule and asks the engine to look at them.

Access: HR and General Admin manage every schedule. A team leader manages only
schedules he made, with tests he wrote, for teams he leads or their members.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import assignment_rules as policy
from app.domain.assessments import audience as audience_rules
from app.domain.assessments import schedules as domain
from app.domain.assessments.open_schedule import add_months
from app.models import Employee, Team
from app.models.assessments import AssessmentAssignmentRule, AssessmentRuleGrant
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.models.questionnaires import AssessmentSchedule
from app.schemas.questionnaires import (
    MAX_SCHEDULE_TESTS,
    ScheduleAddTests,
    ScheduleCreate,
    SchedulePreview,
    ScheduleStatus,
    ScheduleTest,
    ScheduleTiming,
    ScheduleUpdate,
)
from app.services import assessment_audience as audiences
from app.services import assessment_delivery as delivery
from app.services import assessment_rules as rules
from app.services import assessment_test_checks as checks
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches

Schedule = AssessmentSchedule
Rule = AssessmentAssignmentRule
Grant = AssessmentRuleGrant
ENTITY = "assessment_schedule"
LIST_LIMIT = 200
PEOPLE_LIMIT = 2000
AUDIENCE_TYPES = frozenset({"everyone", "teams", "people"})


def _invalid(message: str) -> ApiError:
    return ApiError("ASSESSMENT_SCHEDULE_INVALID", message, 422)


def _iso(value: datetime | None) -> str | None:
    return policy.utc(value).isoformat() if value else None


def _audit(db: Session, access: AssessmentAccess, action: str, schedule: Schedule, **details):
    record_audit_log(db, access.admin, action, ENTITY, entity_id=schedule.id, details=details)


# ---- checking what was sent ----------------------------------------------------------


@dataclass
class Draft:
    """The checked values of a create, an edit or a preview."""

    audience: audience_rules.Audience
    plan: domain.Plan
    windows: list[domain.Window]
    count: int

    @property
    def months(self) -> domain.Months:
        """From the first window still ahead: past months are over."""
        return domain.Months(
            self.windows[0].period, self.plan.repeat_months or 0, self.plan.last_month
        )


def _audience(
    db: Session, access: AssessmentAccess, raw: dict
) -> tuple[audience_rules.Audience, audiences.Scope]:
    scope = rules.scope_for(access)
    company = access.admin.company_id
    audience = audiences.parse_or_422(raw)
    conditions = [condition for part in audience.include for condition in part.conditions]
    if audience.exclude or len(conditions) != 1 or conditions[0].type not in AUDIENCE_TYPES:
        raise _invalid("Choose everyone, one or more teams, or named people.")
    audiences.check_scope(audience, scope)
    team_ids = audience.team_ids()
    if team_ids:
        active = db.scalar(
            select(func.count())
            .select_from(Team)
            .where(Team.id.in_(team_ids), Team.company_id == company, Team.status == "active")
        )
        if active != len(team_ids):
            raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    rules._check_people(db, company, audience, scope)
    return audience, scope


def _check(db: Session, access: AssessmentAccess, payload: ScheduleTiming) -> Draft:
    audience, scope = _audience(db, access, payload.audience)
    company = access.admin.company_id
    plan = domain.Plan(
        open_day=payload.open_day,
        open_days=payload.open_days,
        first_month=domain.parse_period(payload.first_month),
        repeat_months=payload.repeat_months,
        last_month=domain.parse_period(payload.last_month) if payload.last_month else None,
    )
    windows = domain.windows(plan, delivery.now(), delivery.company_timezone(db, company), 3)
    if not windows:
        raise _invalid("This schedule has already closed. Choose a later month.")
    count = audiences.count(db, company, audience, scope=scope)
    if count == 0 and audience.employee_ids():
        raise _invalid("None of these people can be given a test. Choose current employees.")
    return Draft(audience, plan, windows, count)


def _confirm(draft: Draft, confirm_count: int | None) -> None:
    if policy.needs_confirmation(draft.count, draft.audience.is_everyone, confirm_count):
        raise ApiError(
            "ASSESSMENT_RULE_CONFIRM",
            f"This reaches {draft.count} people. Check the count and confirm to save.",
            409,
            {"count": draft.count},
        )


def _checked_tests(
    db: Session,
    access: AssessmentAccess,
    tests: list[ScheduleTest],
    audience: audience_rules.Audience,
    months: domain.Months,
    **options,
) -> checks.Checked:
    return checks.check(
        db,
        access,
        [test.instrument_id for test in tests],
        audience,
        months,
        for_schedule=True,
        **options,
    )


# ---- reading ---------------------------------------------------------------------------


def _schedule_for(
    db: Session, access: AssessmentAccess, schedule_id: UUID, *, lock: bool = False
) -> Schedule:
    rules.scope_for(access)
    statement = select(Schedule).where(
        Schedule.id == schedule_id, Schedule.company_id == access.admin.company_id
    )
    if not access.is_hr:
        statement = statement.where(Schedule.created_by_admin_user_id == access.admin.id)
    schedule = db.scalar(statement.with_for_update() if lock else statement)
    if schedule is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    return schedule


def _rules_of(
    db: Session, company_id: UUID, schedule_ids: list[UUID], *, lock: bool = False
) -> dict[UUID, list[tuple[Rule, HciInstrument]]]:
    """schedule id -> its rules that have not ended, with their tests, in code order."""
    if not schedule_ids:
        return {}
    statement = (
        select(Rule, HciInstrument)
        .join(HciInstrument, HciInstrument.id == Rule.instrument_id)
        .where(
            Rule.company_id == company_id,
            HciInstrument.company_id == company_id,
            Rule.schedule_id.in_(schedule_ids),
            Rule.status != "ended",
        )
        .order_by(HciInstrument.code, Rule.id)
    )
    output: dict[UUID, list[tuple[Rule, HciInstrument]]] = {}
    for rule, instrument in db.execute(statement.with_for_update(of=Rule) if lock else statement):
        output.setdefault(rule.schedule_id, []).append((rule, instrument))
    return output


def _ended_rules_of(db: Session, company_id: UUID, schedule_ids: list[UUID]) -> dict:
    """An ended schedule keeps showing the tests it ended with (not ones removed before)."""
    if not schedule_ids:
        return {}
    grouped: dict[UUID, list[tuple[Rule, HciInstrument]]] = {}
    for rule, instrument in db.execute(
        select(Rule, HciInstrument)
        .join(HciInstrument, HciInstrument.id == Rule.instrument_id)
        .where(
            Rule.company_id == company_id,
            HciInstrument.company_id == company_id,
            Rule.schedule_id.in_(schedule_ids),
            Rule.ended_at.is_not(None),
        )
        .order_by(HciInstrument.code, Rule.id)
    ):
        grouped.setdefault(rule.schedule_id, []).append((rule, instrument))
    output = {}
    for schedule_id, pairs in grouped.items():
        last = max(rule.ended_at for rule, _ in pairs)
        output[schedule_id] = [pair for pair in pairs if pair[0].ended_at == last]
    return output


def _question_counts(db: Session, company_id: UUID, instrument_ids) -> dict[UUID, int]:
    """Questions of each test's published version."""
    ids = list(instrument_ids)
    if not ids:
        return {}
    return dict(
        db.execute(
            select(HciContentVersion.instrument_id, HciContentVersion.item_count)
            .where(
                HciContentVersion.company_id == company_id,
                HciContentVersion.instrument_id.in_(ids),
                HciContentVersion.status == "published",
            )
            .order_by(HciContentVersion.sequence)
        ).all()
    )


def _leader_scope(access: AssessmentAccess, pairs: list[tuple[Rule, HciInstrument]]) -> bool:
    """A leader changes a schedule only while every test in it is his own."""
    return access.is_hr or all(access.wrote(instrument) for _, instrument in pairs)


def _rows(db: Session, access: AssessmentAccess, items: list[Schedule]) -> list[dict]:
    company = access.admin.company_id
    timezone = delivery.company_timezone(db, company)
    current = delivery.now()
    pairs = _rules_of(db, company, [row.id for row in items if row.status != "ended"])
    pairs |= _ended_rules_of(db, company, [row.id for row in items if row.status == "ended"])
    questions = _question_counts(
        db, company, {instrument.id for group in pairs.values() for _, instrument in group}
    )
    parsed = {row.id: audience_rules.parse(row.audience) for row in items}
    phrases = rules._phrases(db, company, parsed)
    scope = rules.scope_for(access)
    reach: dict[str, int] = {}
    output = []
    for row in items:
        group = pairs.get(row.id, [])
        coming = (
            domain.windows(delivery.schedule_plan(row), current, timezone)
            if row.status == "active"
            else []
        )
        key = audience_rules.canonical(parsed[row.id])
        if key not in reach:
            reach[key] = audiences.count(db, company, parsed[row.id], scope=scope)
        tests = [
            {
                "rule_id": str(rule.id),
                "instrument_id": str(instrument.id),
                "code": instrument.code,
                "title": instrument.title,
                "item_count": questions.get(instrument.id, 0),
                "once": rule.repeat == "once",
                "status": rule.status,
            }
            for rule, instrument in group
        ]
        output.append(
            {
                "id": str(row.id),
                "name": row.name,
                "status": row.status,
                "audience": row.audience,
                "audience_phrase": phrases[row.id],
                "is_everyone": parsed[row.id].is_everyone,
                "open_day": row.open_day,
                "open_days": row.open_days,
                "repeat": row.repeat,
                "repeat_months": row.repeat_months,
                "first_month": domain.period_key(row.first_month),
                "last_month": domain.period_key(row.last_month) if row.last_month else None,
                "remind_days_before": row.remind_days_before,
                "remind_overdue": row.remind_overdue,
                "next_opens_at": _iso(coming[0].opens) if coming else None,
                "next_closes_at": _iso(coming[0].closes) if coming else None,
                "reached_count": reach[key],
                "question_count": sum(test["item_count"] for test in tests),
                "tests": tests,
                "can_edit": row.status != "ended" and _leader_scope(access, group),
                "revision": row.revision,
            }
        )
    return output


def _visible(access: AssessmentAccess):
    statement = select(Schedule).where(Schedule.company_id == access.admin.company_id)
    if not access.is_hr:
        statement = statement.where(Schedule.created_by_admin_user_id == access.admin.id)
    return statement


def list_schedules(db: Session, access: AssessmentAccess) -> dict:
    rules.scope_for(access)
    items = list(
        db.scalars(
            _visible(access)
            .order_by(Schedule.status == "ended", Schedule.open_day, Schedule.name, Schedule.id)
            .limit(LIST_LIMIT)
        )
    )
    return {
        "items": _rows(db, access, items),
        "timezone": delivery.company_timezone(db, access.admin.company_id),
    }


# ---- preview and create ------------------------------------------------------------------


def preview(db: Session, access: AssessmentAccess, payload: SchedulePreview) -> dict:
    if payload.schedule_id is not None:
        _schedule_for(db, access, payload.schedule_id)
    draft = _check(db, access, payload)
    checked = _checked_tests(
        db,
        access,
        payload.tests,
        draft.audience,
        draft.months,
        publish_ready=payload.publish_ready,
        except_schedule_id=payload.schedule_id,
    )
    return {
        "count": draft.count,
        "needs_confirmation": policy.needs_confirmation(
            draft.count, draft.audience.is_everyone, None
        ),
        "refused": checked.refused,
        "skipped": checked.skipped,
        "to_publish": checked.publish_rows(),
        "windows": [
            {"period": window.key, "opens_at": _iso(window.opens), "closes_at": _iso(window.closes)}
            for window in draft.windows
        ],
    }


def _sync_rule(rule: Rule, schedule: Schedule, *, once: bool) -> None:
    """A schedule's rule carries the schedule's values, so lists and reminders read them."""
    dynamic = not audience_rules.parse(schedule.audience).employee_ids()
    repeats = schedule.repeat == "every_months" and not once
    rule.audience = schedule.audience
    rule.saved_audience_id = None
    rule.delivery = "assigned"
    rule.repeat = "every_months" if repeats else "once"
    rule.repeat_months = schedule.repeat_months if repeats else None
    rule.include_future = dynamic
    rule.remind_days_before = schedule.remind_days_before
    rule.remind_overdue = schedule.remind_overdue


def _look(
    db: Session, pairs: list[tuple[Rule, HciInstrument]], current: datetime, count: int
) -> None:
    """Deliver an open window now when the whole schedule is small, else in the worker."""
    for rule, instrument in pairs:
        delivery.after_save(db, rule, instrument, current, audience_count=count * len(pairs))


def _add_tests(
    db: Session,
    access: AssessmentAccess,
    schedule: Schedule,
    checked: checks.Checked,
    tests: list[ScheduleTest],
    count: int,
) -> list[str]:
    """One rule per accepted test; returns the ids of the drafts published."""
    once = {test.instrument_id: test.once for test in tests}
    current = delivery.now()
    total = count * len(checked.accepted)

    def make(instrument: HciInstrument) -> Rule:
        rule = Rule(
            id=uuid4(),
            company_id=schedule.company_id,
            instrument_id=instrument.id,
            schedule_id=schedule.id,
            status=schedule.status,
            paused_at=current if schedule.status == "paused" else None,
            source="manual",
            created_by_admin_user_id=access.admin.id,
            reached_count=0,
            revision=1,
            created_at=current,
        )
        _sync_rule(rule, schedule, once=once[instrument.id])
        db.add(rule)
        db.flush()
        delivery.after_save(db, rule, instrument, current, audience_count=total)
        rules._audit(
            db,
            access,
            "assessment_rule_created",
            rule,
            instrument_id=str(instrument.id),
            schedule_id=str(schedule.id),
            count=count,
        )
        return rule

    _, published = checks.create_each(db, access, checked, make)
    return published


def _outcome(
    db: Session,
    access: AssessmentAccess,
    schedule: Schedule | None,
    checked: checks.Checked,
    published: list[str],
) -> dict:
    return {
        "schedule": _rows(db, access, [schedule])[0] if schedule is not None else None,
        "refused": checked.refused,
        "skipped": checked.skipped,
        "published": published,
    }


def _saved_before(db: Session, access: AssessmentAccess, request_key: str) -> Schedule | None:
    return db.scalar(_visible(access).where(Schedule.request_key == request_key))


def create(db: Session, access: AssessmentAccess, payload: ScheduleCreate) -> dict:
    rules.scope_for(access)
    company = access.admin.company_id
    # Two clicks on "Save" wait here for each other; the second finds the first one's schedule.
    checks.lock_instruments(db, company, [test.instrument_id for test in payload.tests])
    previous = _saved_before(db, access, payload.request_key)
    if previous is not None:
        return _outcome(db, access, previous, checks.Checked(), [])
    draft = _check(db, access, payload)
    checked = _checked_tests(
        db,
        access,
        payload.tests,
        draft.audience,
        draft.months,
        publish_ready=payload.publish_ready,
        lock=True,
    )
    if not checked.accepted:
        db.rollback()
        return _outcome(db, access, None, checked, [])
    _confirm(draft, payload.confirm_count)
    schedule = Schedule(
        id=uuid4(),
        company_id=company,
        status="active",
        request_key=payload.request_key,
        created_by_admin_user_id=access.admin.id,
        revision=1,
    )
    _apply(schedule, payload, draft)
    db.add(schedule)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise ApiError("HCI_CONFLICT", "This request key was already used.", 409) from None
    published = _add_tests(db, access, schedule, checked, payload.tests, draft.count)
    if not checked.accepted:
        # The engine refused every test: an empty schedule is not kept.
        db.rollback()
        return _outcome(db, access, None, checked, [])
    _audit(
        db,
        access,
        "assessment_schedule_created",
        schedule,
        tests=len(checked.accepted),
        count=draft.count,
    )
    commit(db)
    return _outcome(db, access, schedule, checked, published)


def _apply(schedule: Schedule, payload: ScheduleTiming, draft: Draft) -> None:
    schedule.name = payload.name
    schedule.audience = draft.audience.as_json()
    schedule.open_day = payload.open_day
    schedule.open_days = payload.open_days
    schedule.repeat = payload.repeat
    schedule.repeat_months = payload.repeat_months
    schedule.first_month = draft.plan.first_month
    schedule.last_month = draft.plan.last_month
    schedule.remind_days_before = payload.remind_days_before
    schedule.remind_overdue = payload.remind_overdue


# ---- changing a schedule -------------------------------------------------------------------


def _editable(
    db: Session, access: AssessmentAccess, schedule_id: UUID, expected_revision: int
) -> tuple[Schedule, list[tuple[Rule, HciInstrument]]]:
    # Rules before tests, like the worker, so the two never wait for each other.
    schedule = _schedule_for(db, access, schedule_id, lock=True)
    revision_matches(schedule.revision, expected_revision)
    if schedule.status == "ended":
        raise ApiError(
            "ASSESSMENT_SCHEDULE_ENDED", "An ended schedule cannot be changed. Make a new one.", 409
        )
    pairs = _rules_of(db, schedule.company_id, [schedule.id], lock=True).get(schedule.id, [])
    if not _leader_scope(access, pairs):
        raise ApiError(
            "ASSESSMENTS_FORBIDDEN",
            "HR added a test you did not write, so only HR can change this schedule.",
            403,
        )
    return schedule, pairs


def _touch(access: AssessmentAccess, schedule: Schedule) -> None:
    schedule.updated_by_admin_user_id = access.admin.id
    schedule.revision += 1


def _move_open_papers(
    db: Session, schedule: Schedule, pairs: list[tuple[Rule, HciInstrument]], current: datetime
) -> None:
    """Papers open now follow a changed closing day of the same month.

    When the new days would already have closed this month's window, or the month
    left the schedule, the open papers keep the closing time people were told.
    """
    ids = [rule.campaign_id for rule, _ in pairs if rule.campaign_id]
    if not ids:
        return
    timezone = delivery.company_timezone(db, schedule.company_id)
    plan = delivery.schedule_plan(schedule)
    for campaign in db.scalars(
        select(HciCampaign).where(
            HciCampaign.company_id == schedule.company_id,
            HciCampaign.id.in_(ids),
            HciCampaign.status == "active",
            HciCampaign.closes_at > current,
        )
    ):
        month = domain.local_month(policy.utc(campaign.opens_at), timezone)
        window = domain.window_in(plan, month, timezone)
        before = campaign.closes_at
        if window is None or window.closes <= current or window.closes == policy.utc(before):
            continue
        attempts = select(HciAssignment.id).where(
            HciAssignment.company_id == schedule.company_id,
            HciAssignment.campaign_id == campaign.id,
        )
        db.execute(
            update(HciAssignment)
            .where(
                HciAssignment.company_id == schedule.company_id,
                HciAssignment.campaign_id == campaign.id,
                HciAssignment.status == "in_progress",
                HciAssignment.deadline == before,
            )
            .values(deadline=window.closes)
            .execution_options(synchronize_session=False)
        )
        db.execute(
            update(Grant)
            .where(
                Grant.company_id == schedule.company_id,
                Grant.hci_assignment_id.in_(attempts),
                Grant.rule_id.in_([rule.id for rule, _ in pairs]),
                Grant.due_at == before,
            )
            .values(due_at=window.closes)
            .execution_options(synchronize_session=False)
        )
        campaign.closes_at = window.closes
        campaign.revision += 1


def change(
    db: Session, access: AssessmentAccess, schedule_id: UUID, payload: ScheduleUpdate
) -> dict:
    schedule, pairs = _editable(db, access, schedule_id, payload.expected_revision)
    draft = _check(db, access, payload)
    checks.refuse_duplicate(
        db,
        schedule.company_id,
        [instrument for _, instrument in pairs],
        draft.audience,
        draft.months,
        except_schedule_id=schedule.id,
    )
    _confirm(draft, payload.confirm_count)
    repeated = schedule.repeat == "every_months"
    _apply(schedule, payload, draft)
    _touch(access, schedule)
    for rule, _ in pairs:
        # A one-month schedule that now repeats repeats all its tests.
        _sync_rule(rule, schedule, once=repeated and rule.repeat == "once")
        rule.updated_by_admin_user_id = access.admin.id
        rule.revision += 1
    current = delivery.now()
    _move_open_papers(db, schedule, pairs, current)
    db.flush()
    _look(db, pairs, current, draft.count)
    _audit(db, access, "assessment_schedule_updated", schedule, count=draft.count)
    commit(db)
    return _rows(db, access, [schedule])[0]


def _stored(db: Session, access: AssessmentAccess, schedule: Schedule) -> tuple:
    """(audience, months still ahead or None, reach) of a saved schedule, checked again."""
    audience, scope = _audience(db, access, schedule.audience)
    plan = delivery.schedule_plan(schedule)
    ahead = domain.windows(plan, delivery.now(), delivery.company_timezone(db, schedule.company_id))
    months = (
        domain.Months(ahead[0].period, plan.repeat_months or 0, plan.last_month) if ahead else None
    )
    return audience, months, audiences.count(db, schedule.company_id, audience, scope=scope)


def add_tests(
    db: Session, access: AssessmentAccess, schedule_id: UUID, payload: ScheduleAddTests
) -> dict:
    schedule, pairs = _editable(db, access, schedule_id, payload.expected_revision)
    audience, months, count = _stored(db, access, schedule)
    if months is None:
        raise _invalid("The last month of this schedule is over. Change its months first.")
    checked = _checked_tests(
        db, access, payload.tests, audience, months, publish_ready=payload.publish_ready, lock=True
    )
    if len(pairs) + len(checked.accepted) > MAX_SCHEDULE_TESTS:
        raise _invalid(f"A schedule holds at most {MAX_SCHEDULE_TESTS} tests.")
    published = _add_tests(db, access, schedule, checked, payload.tests, count)
    if checked.accepted:
        _touch(access, schedule)
        _audit(db, access, "assessment_schedule_tests_added", schedule, tests=len(checked.accepted))
    commit(db)
    return _outcome(db, access, schedule, checked, published)


def _end(rule: Rule, current: datetime) -> None:
    rule.status, rule.ended_at, rule.next_run_at = "ended", current, None
    rule.revision += 1


def remove_test(
    db: Session,
    access: AssessmentAccess,
    schedule_id: UUID,
    instrument_id: UUID,
    expected_revision: int,
) -> dict:
    """The rule ends. Copies already given, and every answer, stay."""
    schedule, pairs = _editable(db, access, schedule_id, expected_revision)
    chosen = [rule for rule, instrument in pairs if instrument.id == instrument_id]
    if not chosen:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    for rule in chosen:
        _end(rule, delivery.now())
        rules._audit(db, access, "assessment_rule_ended", rule, schedule_id=str(schedule.id))
    _touch(access, schedule)
    commit(db)
    return _rows(db, access, [schedule])[0]


def change_status(
    db: Session, access: AssessmentAccess, schedule_id: UUID, payload: ScheduleStatus
) -> dict:
    schedule, pairs = _editable(db, access, schedule_id, payload.expected_revision)
    if schedule.status == payload.status:
        raise ApiError(
            "ASSESSMENT_SCHEDULE_STATUS", f"This schedule is already {schedule.status}.", 409
        )
    current = delivery.now()
    count = 0
    if payload.status == "active":
        audience, months, count = _stored(db, access, schedule)
        checks.refuse_duplicate(
            db,
            schedule.company_id,
            [instrument for _, instrument in pairs],
            audience,
            months,
            except_schedule_id=schedule.id,
        )
    schedule.status = payload.status
    _touch(access, schedule)
    for rule, _ in pairs:
        if payload.status == "ended":
            _end(rule, current)
            continue
        rule.status = payload.status
        rule.paused_at = current if payload.status == "paused" else None
        rule.next_run_at = None
        rule.revision += 1
        if payload.status == "active":
            rule.updated_by_admin_user_id = access.admin.id
    db.flush()
    if payload.status == "active":
        _look(db, pairs, current, count)
    _audit(db, access, "assessment_schedule_status", schedule, status=payload.status)
    commit(db)
    return _rows(db, access, [schedule])[0]


# ---- calendar --------------------------------------------------------------------------------


def _weeks(month, end) -> list[tuple]:
    """Monday to Sunday, clipped to the month."""
    weeks, start = [], month
    while start < end:
        stop = min(start + timedelta(days=7 - start.weekday()), end)
        weeks.append((start, stop - timedelta(days=1)))
        start = stop
    return weeks


def _once_given(db: Session, company_id: UUID, rule_ids: list[UUID]) -> dict[UUID, dict]:
    """rule id -> {employee id: when the test that never repeats was given}."""
    output: dict[UUID, dict] = {}
    if rule_ids:
        for rule_id, employee, granted in db.execute(
            select(Grant.rule_id, Grant.employee_id, Grant.granted_at).where(
                Grant.company_id == company_id, Grant.rule_id.in_(rule_ids)
            )
        ):
            output.setdefault(rule_id, {})[employee] = policy.utc(granted)
    return output


def calendar(db: Session, access: AssessmentAccess, month: str) -> dict:
    """What opens in a month, and how many questions each person gets in each week.

    Questions count in the week their schedule opens. A person two schedules reach
    with the same test gets it once, so it counts once.
    """
    from app.services.assessment_bulk_assign import team_names_of

    scope = rules.scope_for(access)
    company = access.admin.company_id
    timezone = delivery.company_timezone(db, company)
    current = delivery.now()
    period = domain.parse_period(month)
    weeks = _weeks(period, add_months(period, 1))
    opening = []
    for schedule in db.scalars(
        _visible(access)
        .where(Schedule.status == "active")
        .order_by(Schedule.open_day, Schedule.name, Schedule.id)
        .limit(LIST_LIMIT)
    ):
        window = domain.window_in(delivery.schedule_plan(schedule), period, timezone)
        if window is not None:
            opening.append((schedule, window))
    pairs = _rules_of(db, company, [schedule.id for schedule, _ in opening])
    questions = _question_counts(
        db, company, {instrument.id for group in pairs.values() for _, instrument in group}
    )
    given = _once_given(
        db,
        company,
        [
            rule.id
            for schedule, _ in opening
            if schedule.repeat == "every_months"
            for rule, _ in pairs.get(schedule.id, [])
            if rule.repeat == "once"
        ],
    )
    reached: dict[str, set[UUID]] = {}
    seen: dict[UUID, set[UUID]] = {}
    load: dict[UUID, list[int]] = {}
    openings = []
    for schedule, window in opening:
        audience = audience_rules.parse(schedule.audience)
        key = audience_rules.canonical(audience)
        if key not in reached:
            # Papers go to current employees only, never to a named candidate.
            reached[key] = set(
                db.scalars(
                    audiences.query(company, audience, scope=scope)
                    .where(Employee.status == "active")
                    .limit(PEOPLE_LIMIT)
                )
            )
        people = reached[key]
        coming = domain.windows(delivery.schedule_plan(schedule), current, timezone)
        next_period = coming[0].period if coming else None
        opens_on = domain.local_date(window.opens, timezone)
        week = next(index for index, (_, end) in enumerate(weeks) if opens_on <= end)
        tests = []
        for rule, instrument in pairs.get(schedule.id, []):
            receives = people
            if rule.repeat == "once" and schedule.repeat == "every_months":
                receives = _receives_once(
                    people, given.get(rule.id, {}), window, next_period, current
                )
                if not receives:
                    continue
            count = questions.get(instrument.id, 0)
            tests.append({"code": instrument.code, "title": instrument.title, "item_count": count})
            for employee in receives:
                had = seen.setdefault(employee, set())
                if instrument.id not in had:
                    had.add(instrument.id)
                    load.setdefault(employee, [0] * len(weeks))[week] += count
        openings.append(
            {
                "schedule_id": str(schedule.id),
                "name": schedule.name,
                "opens_at": _iso(window.opens),
                "closes_at": _iso(window.closes),
                "test_count": len(tests),
                "question_count": sum(test["item_count"] for test in tests),
                "people_count": len(people),
                "tests": tests,
            }
        )
    names = {}
    if load:
        names = dict(
            db.execute(
                select(Employee.id, Employee.name).where(
                    Employee.company_id == company, Employee.id.in_(list(load))
                )
            ).all()
        )
    team_names = team_names_of(db, company, list(load))
    week_rows = []
    for index, (start, end) in enumerate(weeks):
        groups: dict[int, int] = {}
        for row in load.values():
            if row[index]:
                groups[row[index]] = groups.get(row[index], 0) + 1
        week_rows.append(
            {
                "start": start.isoformat(),
                "end": end.isoformat(),
                "max_questions": max(groups, default=0),
                "groups": [
                    {"questions": count, "people": groups[count]}
                    for count in sorted(groups, reverse=True)
                ],
            }
        )
    return {
        "month": month,
        "timezone": timezone,
        "openings": openings,
        "weeks": week_rows,
        "people": [
            {
                "employee_id": str(employee),
                "name": names.get(employee, ""),
                "team_name": team_names.get(employee),
                "weeks": row,
            }
            for employee, row in sorted(
                load.items(), key=lambda item: (names.get(item[0], "").lower(), str(item[0]))
            )
        ],
    }


def _receives_once(
    people: set[UUID],
    given: dict[UUID, datetime],
    window: domain.Window,
    next_period,
    current: datetime,
) -> set[UUID]:
    """Who gets a test that never repeats in this window of a repeating schedule."""
    during = {
        employee
        for employee in people
        if employee in given and window.opens <= given[employee] < window.closes
    }
    if window.closes <= current:
        return during
    if window.period == next_period:
        return during | (people - set(given))
    # A later month: only people hired by then, who are not known yet.
    return set()
