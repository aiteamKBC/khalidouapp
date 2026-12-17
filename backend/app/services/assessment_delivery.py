"""Delivery of "Who is this for?" assignment rules (owner request 13 Dec, part C).

A rule (``assessment_assignment_rules``) gives a test to the people its
audience reaches (``assessment_audience``). This module turns rules into what
people actually get:

- ``assigned`` exam-device tests: an exam request per person, ``approved``
  when the rule's owner is HR (HR then only reveals codes), ``pending_hr``
  when a team leader owns it.
- ``assigned`` open-track papers: one HCI campaign per rule cycle and an
  attempt per person (``hci_delivery.allocate``).
- ``on_request``: nothing is created up front. The exam catalogue and the
  open-track "Available" list ask ``offered`` which tests a person may take;
  starting an available paper creates the attempt (``start_available``).

Every delivery writes one ``assessment_rule_grants`` row per person per cycle,
so nothing is given twice. Ending or pausing a rule stops new grants only; no
request, attempt or result is ever deleted or cancelled here.

All reads are batched: audiences are evaluated with the engine's ``batches``
and one union query per group of rules, never one query per person.
"""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import String, and_, cast, func, literal, or_, select, union_all, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.assessments import arabic, open_schedule
from app.domain.assessments import assignment_rules as policy
from app.domain.assessments import audience as audience_rules
from app.domain.hci.privacy import CHECKIN_NOTICE, IDENTITY_LINKED_NOTICE
from app.models import AdminUser, Employee, Team, TeamMember, TeamOwner
from app.models.assessments import (
    AssessmentAssignmentRule,
    AssessmentCandidate,
    AssessmentExamRequest,
    AssessmentRuleGrant,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import assessment_audience as audiences
from app.services import assessment_log, assessment_notifications
from app.services.hci_access import HciContext
from app.services.permissions import (
    HR_AUTHORITY_ROLES,
    TEAM_MANAGER,
    has_company_data_scope,
    has_hr_authority,
)

Rule = AssessmentAssignmentRule
Grant = AssessmentRuleGrant
BATCH = 500
UNION_CHUNK = 20
RULE_SCAN_LIMIT = 500
WORKER_RULES = 5
WORKER_PEOPLE_PER_RULE = 500
REMINDER_LIMIT = 200
CAMPAIGN_CHUNK = 100
OPEN_LINK = "/employee?tab=assessments"
# The HCI engine checks these capabilities; delivery acts with exactly these.
DELIVERY_CAPABILITIES = frozenset(
    {"hci.campaigns.manage", "hci.campaigns.view", "hci.content.view", "hci.profiles.view"}
)
DEFAULT_CONSENT = (
    "Taking part is voluntary. Your answers are stored with your employee profile and only "
    "people allowed by HR can read them."
)
GOVERNANCE_REFERENCE = "Spec 013 open assessments (HR rollout)"


def now() -> datetime:
    """The one clock for rule delivery (tests monkeypatch it)."""
    return datetime.now(UTC)


def _iso(value: datetime | None) -> str | None:
    value = policy.utc(value)
    return value.isoformat() if value else None


def _key(*parts) -> str:
    return "rule-" + sha256(":".join(str(part) for part in parts).encode()).hexdigest()[:60]


# ---- who owns a rule, and in which scope it reaches people --------------------------


def owner_admin_id(rule: Rule) -> UUID:
    return rule.updated_by_admin_user_id or rule.created_by_admin_user_id


def scopes(db: Session, company_id: UUID, rules: list[Rule]) -> dict[UUID, audiences.Scope]:
    """The audience scope of each rule: HR when its owner has HR authority,
    else the teams its owner leads now (a leader who lost his teams reaches nobody)."""
    owner_ids = {owner_admin_id(rule) for rule in rules}
    if not owner_ids:
        return {}
    admins = {
        row.id: row
        for row in db.scalars(
            select(AdminUser).where(AdminUser.company_id == company_id, AdminUser.id.in_(owner_ids))
        )
    }
    led: dict[UUID, set[UUID]] = {}
    for admin_id, team_id in db.execute(
        select(TeamOwner.admin_user_id, TeamOwner.team_id)
        .join(Team, Team.id == TeamOwner.team_id)
        .where(
            TeamOwner.admin_user_id.in_(owner_ids),
            Team.company_id == company_id,
            Team.status == "active",
        )
    ):
        led.setdefault(admin_id, set()).add(team_id)

    def scope_of(admin: AdminUser | None) -> audiences.Scope:
        if admin is None:
            return audiences.Scope(frozenset())
        if admin.is_super_admin or (has_hr_authority(admin) and has_company_data_scope(admin)):
            return audiences.HR
        if admin.role == TEAM_MANAGER and admin.status == "active":
            return audiences.Scope(frozenset(led.get(admin.id, ())))
        return audiences.Scope(frozenset())

    return {rule.id: scope_of(admins.get(owner_admin_id(rule))) for rule in rules}


def rule_audience(db: Session, rule: Rule) -> audience_rules.Audience:
    return audiences.resolve(db, rule.company_id, rule.audience, rule.saved_audience_id)


def _instruments(db: Session, company_id: UUID, ids) -> dict[UUID, HciInstrument]:
    ids = {value for value in ids if value}
    if not ids:
        return {}
    return {
        row.id: row
        for row in db.scalars(
            select(HciInstrument).where(
                HciInstrument.company_id == company_id, HciInstrument.id.in_(ids)
            )
        )
    }


def published_ids(db: Session, company_id: UUID, instrument_ids) -> set[UUID]:
    ids = list({value for value in instrument_ids if value})
    if not ids:
        return set()
    return set(
        db.scalars(
            select(HciContentVersion.instrument_id)
            .where(
                HciContentVersion.company_id == company_id,
                HciContentVersion.instrument_id.in_(ids),
                HciContentVersion.status == "published",
            )
            .distinct()
        )
    )


# ---- several rules x people in one query --------------------------------------------


def reached_by(
    db: Session, company_id: UUID, rules: list[Rule], restrict: Callable
) -> dict[UUID, set[UUID]]:
    """rule id -> the people (inside ``restrict``) each rule's audience reaches.

    ``restrict`` narrows the engine's select (for example to one employee or a
    team's members). One UNION ALL query per group of rules. Rules whose
    stored audience no longer parses reach nobody.
    """
    if not rules:
        return {}
    rule_scopes = scopes(db, company_id, rules)
    parts = []
    for rule in rules:
        try:
            audience = rule_audience(db, rule)
        except ApiError:
            continue
        statement = audiences.query(company_id, audience, scope=rule_scopes[rule.id])
        parts.append(
            restrict(statement).add_columns(
                cast(literal(str(rule.id)), String(36)).label("rule_key")
            )
        )
    found: dict[UUID, set[UUID]] = {}
    for offset in range(0, len(parts), UNION_CHUNK):
        chunk = parts[offset : offset + UNION_CHUNK]
        statement = chunk[0] if len(chunk) == 1 else union_all(*chunk)
        for employee_id, key in db.execute(statement):
            found.setdefault(UUID(str(key)), set()).add(employee_id)
    return found


def _live_rules(db: Session, company_id: UUID, *conditions) -> list[Rule]:
    return list(
        db.scalars(
            select(Rule)
            .join(HciInstrument, HciInstrument.id == Rule.instrument_id)
            .where(
                Rule.company_id == company_id, HciInstrument.company_id == company_id, *conditions
            )
            .order_by(Rule.created_at, Rule.id)
            .limit(RULE_SCAN_LIMIT)
        )
    )


def offered(db: Session, employee: Employee, track: str) -> dict[UUID, Rule]:
    """instrument id -> the active on-request rule that offers it to ``employee`` now.

    Only active, published-or-not instruments of ``track``; the caller filters
    published versions.
    """
    current = now()
    rules = [
        rule
        for rule in _live_rules(
            db,
            employee.company_id,
            Rule.status == "active",
            Rule.delivery == "on_request",
            HciInstrument.track == track,
            HciInstrument.is_active.is_(True),
        )
        if policy.within_window(current, rule.available_from, rule.available_until)
    ]
    reached = reached_by(
        db,
        employee.company_id,
        rules,
        lambda statement: statement.where(Employee.id == employee.id),
    )
    output: dict[UUID, Rule] = {}
    for rule in rules:
        if employee.id in reached.get(rule.id, ()):
            output.setdefault(rule.instrument_id, rule)
    return output


def instruments_offered_to(
    db: Session, company_id: UUID, employee_id: UUID, instrument_ids
) -> set[UUID]:
    """Of ``instrument_ids``, the tests an active rule (any delivery) gives this person.

    The hidden-questions rule: a leader never sees the questions of these.
    """
    ids = list(instrument_ids)
    if not ids:
        return set()
    rules = _live_rules(db, company_id, Rule.status == "active", Rule.instrument_id.in_(ids))
    reached = reached_by(
        db, company_id, rules, lambda statement: statement.where(Employee.id == employee_id)
    )
    return {rule.instrument_id for rule in rules if employee_id in reached.get(rule.id, ())}


def instruments_reaching(db: Session, company_id: UUID, employee_ids, track: str) -> set[UUID]:
    """Tests of ``track`` that a rule not ended reaches at least one of ``employee_ids`` with."""
    ids = list(employee_ids)
    if not ids:
        return set()
    rules = _live_rules(db, company_id, Rule.status != "ended", HciInstrument.track == track)
    reached = reached_by(
        db, company_id, rules, lambda statement: statement.where(Employee.id.in_(ids))
    )
    return {rule.instrument_id for rule in rules if reached.get(rule.id)}


# ---- open-track campaigns -------------------------------------------------------------


def delivery_admin(db: Session, company_id: UUID, preferred: Iterable) -> AdminUser | None:
    """A company-scope admin the HCI engine accepts for campaign work.

    The preferred admins first (the actor, the rule's owner), else the oldest
    active company-scope HR / general admin of the company.
    """
    for admin in preferred:
        if admin is not None and admin.status == "active" and has_company_data_scope(admin):
            return admin
    return db.scalar(
        select(AdminUser)
        .where(
            AdminUser.company_id == company_id,
            AdminUser.status == "active",
            AdminUser.data_scope == "company",
            or_(AdminUser.role.in_(HR_AUTHORITY_ROLES), AdminUser.is_super_admin.is_(True)),
        )
        .order_by(AdminUser.created_at, AdminUser.id)
        .limit(1)
    )


def hci_context(db: Session, company_id: UUID, preferred: Iterable) -> HciContext:
    admin = delivery_admin(db, company_id, preferred)
    if admin is None:
        raise ApiError(
            "ASSESSMENT_DELIVERY_UNAVAILABLE",
            "No active HR account with company scope can deliver this test.",
            409,
        )
    return HciContext(admin, DELIVERY_CAPABILITIES)


def _latest_version(db: Session, instrument: HciInstrument) -> HciContentVersion:
    version = db.scalar(
        select(HciContentVersion)
        .where(
            HciContentVersion.company_id == instrument.company_id,
            HciContentVersion.instrument_id == instrument.id,
            HciContentVersion.status == "published",
        )
        .order_by(HciContentVersion.sequence.desc())
        .limit(1)
    )
    if version is None:
        raise ApiError(
            "HCI_PUBLISHED_SOURCE_REQUIRED", "Publish this paper before assigning it.", 409
        )
    return version


def _scheduling(db: Session, company_id: UUID) -> dict:
    from app.services.hci_governance import active_catalog

    return active_catalog(db, company_id)["configuration"]["scheduling"]


def open_window(db: Session, instrument: HciInstrument, closes: datetime) -> tuple:
    """(opens, closes, timezone) for a new campaign; check-ins keep the 20th window."""
    scheduling = _scheduling(db, instrument.company_id)
    timezone = scheduling["timezone"]
    if open_schedule.is_checkin(instrument.code, instrument.assessment_kind):
        _period, opens, window_closes = open_schedule.current_or_next_window(
            now(),
            scheduling["monthly_development_day"],
            scheduling["completion_days"],
            timezone,
        )
        return opens, window_closes, timezone
    return now() - timedelta(minutes=1), closes, timezone


def build_campaign(
    db: Session,
    context: HciContext,
    instrument: HciInstrument,
    *,
    title: str,
    opens: datetime,
    closes: datetime,
    timezone: str,
    request_key: str,
    instructions: str = "",
    care_protocol_reference: str = "",
    care_support_contact: str = "",
) -> HciCampaign:
    """Create and activate one open-track campaign (no automatic purge). Flushes only."""
    from app.schemas.hci_delivery import CampaignInput
    from app.services.hci_delivery import activate_campaign, create_campaign

    version = _latest_version(db, instrument)
    restricted = instrument.classification in {"restricted", "anonymous"}
    checkin = open_schedule.is_checkin(instrument.code, instrument.assessment_kind)
    text = (
        instructions.strip()
        or version.source_metadata.get("instructions", "")
        or "Answer for yourself. There are no right or wrong answers."
    )
    try:
        body = CampaignInput(
            version_id=version.id,
            title=title[:240],
            purpose=arabic.purpose_for(instrument.assessment_kind)[0],
            consent_text=DEFAULT_CONSENT,
            opens_at=opens,
            closes_at=closes,
            timezone=timezone,
            duration_minutes=instrument.time_limit_minutes,
            # Placeholder for validation only; set to NULL below (no automatic purge).
            retention_days=1,
            governance_reference=GOVERNANCE_REFERENCE if restricted else "",
            privacy_mode="confidential_identified"
            if instrument.classification == "anonymous"
            else "source",
            privacy_adaptation_reference=GOVERNANCE_REFERENCE
            if instrument.classification == "anonymous"
            else "",
            administration_instructions=text,
            care_protocol_reference=care_protocol_reference,
            care_support_contact=care_support_contact,
            request_key=request_key,
        )
    except ValueError as error:
        raise ApiError("ASSESSMENTS_INVALID", str(error), 422) from None
    created = create_campaign(db, context, body, persist=False)
    campaign = db.get(HciCampaign, UUID(created["id"]))
    if campaign.status == "draft":
        campaign.retention_days = None
        campaign.purge_after = None
        campaign.privacy_notice = CHECKIN_NOTICE if checkin else IDENTITY_LINKED_NOTICE
        activate_campaign(db, context, campaign.id, campaign.revision, persist=False)
    return campaign


def _campaign_by_key(db: Session, company_id: UUID, request_key: str) -> HciCampaign | None:
    return db.scalar(
        select(HciCampaign).where(
            HciCampaign.company_id == company_id, HciCampaign.request_key == request_key
        )
    )


def _usable(campaign: HciCampaign | None, current: datetime) -> bool:
    return (
        campaign is not None
        and campaign.status == "active"
        and policy.utc(campaign.closes_at) > current
    )


def cycle_campaign(
    db: Session,
    context: HciContext,
    rule: Rule,
    instrument: HciInstrument,
    cycle: str,
    current: datetime,
    next_cycle_at: datetime | None,
) -> HciCampaign | None:
    """The campaign of this rule cycle, created on first use (None: that cycle is closed)."""
    closes = policy.utc(rule.available_until) or current + policy.OPEN_HORIZON
    if next_cycle_at is not None:
        closes = min(closes, next_cycle_at)
    opens, closes, timezone = open_window(db, instrument, closes)
    checkin = open_schedule.is_checkin(instrument.code, instrument.assessment_kind)
    if checkin and rule.campaign_id is not None:
        # Two cycles never open the same check-in window twice.
        latest = db.get(HciCampaign, rule.campaign_id)
        if _usable(latest, current) and policy.utc(latest.opens_at) == opens:
            return latest
    key = _key(rule.id, "window", opens.isoformat()) if checkin else _key(rule.id, cycle)
    campaign = _campaign_by_key(db, rule.company_id, key)
    if campaign is not None:
        return campaign if _usable(campaign, current) else None
    if closes <= current:
        return None
    campaign = build_campaign(
        db,
        context,
        instrument,
        title=instrument.title,
        opens=opens,
        closes=closes,
        timezone=timezone,
        request_key=key,
    )
    rule.campaign_id = campaign.id
    return campaign


def rule_has_request_window(db: Session, rule: Rule) -> bool:
    """Spec 022 (M6): the rule's exam requests carry an availability window.

    The window lives on the requests only (no rule column), so such a rule
    must never deliver again: a later delivery would make requests without
    it. ``assessment_exams.apply_rule_window`` refuses a window on a rule that
    would deliver later, and rule edits, pause and resume are refused."""
    return (
        db.scalar(
            select(AssessmentExamRequest.id)
            .where(
                AssessmentExamRequest.company_id == rule.company_id,
                AssessmentExamRequest.rule_id == rule.id,
                or_(
                    AssessmentExamRequest.available_from.is_not(None),
                    AssessmentExamRequest.available_until.is_not(None),
                ),
            )
            .limit(1)
        )
        is not None
    )


def release_legacy_recurrence(db: Session, rule: Rule) -> None:
    """A rule converted from a rollout owns its repeat from now on: stop the old
    campaign recurrence so a cycle is never created twice."""
    if rule.campaign_id is None:
        return
    campaign = db.scalar(
        select(HciCampaign).where(
            HciCampaign.id == rule.campaign_id, HciCampaign.company_id == rule.company_id
        )
    )
    if campaign is not None and (campaign.repeat_months or campaign.next_cycle_at):
        campaign.repeat_months = campaign.next_cycle_at = None
        campaign.revision += 1


# ---- grants -----------------------------------------------------------------------------


@dataclass
class Outcome:
    granted: int = 0
    more: bool = False
    next_cycle_at: datetime | None = None


def _cycles(
    db: Session, rule: Rule, audience, batch: list[UUID], cycle: str
) -> dict[UUID, list[str]]:
    """The cycle keys each person in ``batch`` is due for under this rule's repeat."""
    company = rule.company_id
    if rule.repeat in {"once", "every_months"}:
        return {employee: [cycle] for employee in batch}
    created = policy.utc(rule.created_at)
    if rule.repeat == "on_join_company":
        started = func.coalesce(Employee.start_date, func.date(Employee.created_at))
        joined = db.scalars(
            select(Employee.id).where(
                Employee.company_id == company,
                Employee.id.in_(batch),
                started > created.date(),
            )
        )
        return {employee: ["1"] for employee in joined}
    output: dict[UUID, list[str]] = {}
    if rule.repeat == "on_team_change":
        named = {
            team
            for clause in audience.include
            for condition in clause.conditions
            for team in condition.team_ids
        }
        if not named:
            return {}
        for membership_id, employee in db.execute(
            select(TeamMember.id, TeamMember.employee_id)
            .join(Team, Team.id == TeamMember.team_id)
            .where(
                Team.company_id == company,
                Team.status == "active",
                TeamMember.team_id.in_(list(named)),
                TeamMember.employee_id.in_(batch),
                TeamMember.status == "active",
                TeamMember.joined_at > created,
            )
        ):
            output.setdefault(employee, []).append(str(membership_id))
        return output
    # after_pass: one cycle per released, passed, non-reset attempt of the other test.
    for attempt_id, employee in db.execute(
        select(HciAssignment.id, HciAssignment.employee_id)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .where(
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            AssessmentExamRequest.instrument_id == rule.after_pass_instrument_id,
            HciAssignment.employee_id.in_(batch),
            HciAssignment.passed.is_(True),
            HciAssignment.result_released_at.is_not(None),
            HciAssignment.reset_at.is_(None),
        )
    ):
        output.setdefault(employee, []).append(str(attempt_id))
    return output


def _existing(db: Session, rule: Rule, employee_ids) -> set[tuple[UUID, str]]:
    return set(
        db.execute(
            select(Grant.employee_id, Grant.cycle_key).where(
                Grant.company_id == rule.company_id,
                Grant.rule_id == rule.id,
                Grant.employee_id.in_(list(employee_ids)),
            )
        ).all()
    )


def _frozen_teams(db: Session, company_id: UUID, employee_ids) -> dict[UUID, UUID]:
    """Leader scope for a new request: the primary team if active, else first by name.

    Candidates use the team they applied to.
    """
    ids = list(employee_ids)
    people = dict(
        db.execute(
            select(Employee.id, Employee.primary_team_id).where(
                Employee.company_id == company_id, Employee.id.in_(ids)
            )
        ).all()
    )
    teams: dict[UUID, list[UUID]] = {}
    for employee, team in db.execute(
        select(TeamMember.employee_id, Team.id)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            Team.company_id == company_id,
            Team.status == "active",
            TeamMember.status == "active",
            TeamMember.employee_id.in_(ids),
        )
        .order_by(Team.name, Team.id)
    ):
        teams.setdefault(employee, []).append(team)
    output = {}
    for employee in ids:
        options = teams.get(employee, [])
        primary = people.get(employee)
        output[employee] = primary if primary in options else (options[0] if options else None)
    for employee, team in db.execute(
        select(AssessmentCandidate.employee_id, AssessmentCandidate.applied_team_id).where(
            AssessmentCandidate.company_id == company_id,
            AssessmentCandidate.employee_id.in_(ids),
        )
    ):
        output[employee] = team
    return output


def _grant_exam(
    db: Session,
    rule: Rule,
    instrument: HciInstrument,
    todo: list[tuple[UUID, str]],
    current: datetime,
    *,
    by_hr: bool,
    owner_id: UUID,
    request_key_for: Callable | None,
) -> int:
    company = rule.company_id
    ids = list(dict.fromkeys(employee for employee, _ in todo))
    statuses = dict(
        db.execute(
            select(Employee.id, Employee.status).where(
                Employee.company_id == company, Employee.id.in_(ids)
            )
        ).all()
    )
    open_requests = dict(
        db.execute(
            select(AssessmentExamRequest.employee_id, AssessmentExamRequest.id).where(
                AssessmentExamRequest.company_id == company,
                AssessmentExamRequest.instrument_id == instrument.id,
                AssessmentExamRequest.employee_id.in_(ids),
                AssessmentExamRequest.status.in_(policy.OPEN_REQUEST_STATUSES),
            )
        ).all()
    )
    teams = _frozen_teams(db, company, ids)
    granted = 0
    for employee, cycle in todo:
        if employee not in statuses:
            continue
        due = policy.due_for(current, rule.due_at, rule.due_days)
        request_id = open_requests.get(employee)
        if request_id is None:
            # One open request per person and exam: an earlier one is linked instead.
            request_id = uuid4()
            db.add(
                AssessmentExamRequest(
                    id=request_id,
                    company_id=company,
                    employee_id=employee,
                    instrument_id=instrument.id,
                    team_id=teams.get(employee),
                    origin="hr_assign",
                    status="approved" if by_hr else "pending_hr",
                    hr_admin_user_id=owner_id if by_hr else None,
                    hr_decided_at=current if by_hr else None,
                    request_key=request_key_for(employee, cycle)
                    if request_key_for
                    else _key(rule.id, employee, cycle),
                    revision=1,
                    rule_id=rule.id,
                    due_at=due,
                )
            )
            open_requests[employee] = request_id
            if by_hr and statuses[employee] == "active":
                # Never for candidates: they receive no notice of any kind.
                assessment_notifications.notify(
                    db,
                    company_id=company,
                    employee_id=employee,
                    kind="exam_request_decided",
                    title="An exam was assigned to you",
                    body="HR will give you a code to take it at /exam.",
                    link="/employee",
                    dedupe_key=f"rule-grant:{rule.id}:{cycle}",
                )
        db.add(
            Grant(
                company_id=company,
                rule_id=rule.id,
                employee_id=employee,
                cycle_key=cycle[:64],
                granted_at=current,
                due_at=due,
                exam_request_id=request_id,
            )
        )
        _log_grant(db, rule, instrument, employee, owner_id if by_hr else None)
        granted += 1
    db.flush()
    return granted


def _log_grant(
    db: Session,
    rule: Rule,
    instrument: HciInstrument,
    employee_id: UUID,
    admin_id: UUID | None,
    attempt_id: UUID | None = None,
) -> None:
    """Spec 021: one Logs entry per person a rule (or bulk/direct assign) gives a test."""
    assessment_log.activity(
        db,
        "assignment_created",
        company_id=rule.company_id,
        summary=f"{instrument.code} assigned",
        employee_id=employee_id,
        instrument_id=instrument.id,
        attempt_id=attempt_id,
        admin_user_id=admin_id,
        details={"rule_id": str(rule.id), "source": rule.source},
    )


def _grant_open(
    db: Session,
    rule: Rule,
    instrument: HciInstrument,
    todo: list[tuple[UUID, str]],
    current: datetime,
    *,
    context: HciContext,
    campaign: HciCampaign | None,
    next_cycle_at: datetime | None,
) -> int:
    from app.schemas.hci_delivery import AssignInput
    from app.services.hci_delivery import allocate

    company = rule.company_id
    staff = set(
        db.scalars(
            select(Employee.id).where(
                Employee.company_id == company,
                Employee.id.in_(list({employee for employee, _ in todo})),
                Employee.status == "active",
            )
        )
    )
    by_cycle: dict[str, list[UUID]] = {}
    for employee, cycle in todo:
        if employee in staff:
            by_cycle.setdefault(cycle, []).append(employee)
    granted = 0
    for cycle, people in by_cycle.items():
        target = campaign or cycle_campaign(
            db, context, rule, instrument, cycle, current, next_cycle_at
        )
        if target is None:
            continue
        people = list(dict.fromkeys(people))
        for offset in range(0, len(people), CAMPAIGN_CHUNK):
            allocate(
                db,
                context,
                target.id,
                AssignInput(
                    employee_ids=people[offset : offset + CAMPAIGN_CHUNK],
                    expected_revision=target.revision,
                ),
                persist=False,
            )
        attempts = dict(
            db.execute(
                select(HciAssignment.employee_id, HciAssignment.id).where(
                    HciAssignment.company_id == company,
                    HciAssignment.campaign_id == target.id,
                    HciAssignment.employee_id.in_(people),
                )
            ).all()
        )
        if attempts:
            db.execute(
                update(HciAssignment)
                .where(
                    HciAssignment.company_id == company,
                    HciAssignment.id.in_(list(attempts.values())),
                    HciAssignment.rule_id.is_(None),
                )
                .values(rule_id=rule.id)
                .execution_options(synchronize_session=False)
            )
        due = policy.due_for(current, rule.due_at, rule.due_days)
        for employee in people:
            if employee not in attempts:
                continue
            db.add(
                Grant(
                    company_id=company,
                    rule_id=rule.id,
                    employee_id=employee,
                    cycle_key=cycle[:64],
                    granted_at=current,
                    due_at=due,
                    hci_assignment_id=attempts[employee],
                )
            )
            _log_grant(db, rule, instrument, employee, None, attempts[employee])
            granted += 1
    db.flush()
    return granted


def current_cycle(rule: Rule, current: datetime) -> tuple[str, datetime | None]:
    if rule.repeat == "every_months" and rule.repeat_months:
        return policy.month_cycle(rule.created_at or current, current, rule.repeat_months)
    return "1", None


def deliver(
    db: Session,
    rule: Rule,
    instrument: HciInstrument,
    current: datetime,
    *,
    limit: int | None = None,
    context: HciContext | None = None,
    campaign: HciCampaign | None = None,
    request_key_for: Callable | None = None,
) -> Outcome:
    """Give the test to everyone the rule reaches who has no grant for this cycle yet.

    Stops after ``limit`` new grants (``Outcome.more``). Flushes only.
    """
    cycle, next_cycle_at = current_cycle(rule, current)
    outcome = Outcome(next_cycle_at=next_cycle_at)
    if rule.status != "active" or rule.delivery != "assigned":
        return outcome
    if not policy.within_window(current, rule.available_from, rule.available_until):
        return outcome
    if not published_ids(db, rule.company_id, [instrument.id]):
        raise ApiError("ASSESSMENT_EXAM_UNAVAILABLE", "Publish this test before assigning it.", 409)
    audience = rule_audience(db, rule)
    scope = scopes(db, rule.company_id, [rule])[rule.id]
    owner_id = owner_admin_id(rule)
    if instrument.track != "exam" and context is None:
        owner = db.get(AdminUser, owner_id)
        context = hci_context(db, rule.company_id, [owner if owner else None])
    for batch in audiences.batches(
        db,
        rule.company_id,
        audience,
        size=BATCH,
        scope=scope,
    ):
        cycles = _cycles(db, rule, audience, batch, cycle)
        seen = _existing(db, rule, cycles)
        todo = [
            (employee, key)
            for employee, keys in cycles.items()
            for key in keys
            if (employee, key[:64]) not in seen
        ]
        if limit is not None and outcome.granted + len(todo) > limit:
            todo = todo[: max(0, limit - outcome.granted)]
            outcome.more = True
        if todo:
            if instrument.track == "exam":
                outcome.granted += _grant_exam(
                    db,
                    rule,
                    instrument,
                    todo,
                    current,
                    by_hr=not scope.is_leader,
                    owner_id=owner_id,
                    request_key_for=request_key_for,
                )
            else:
                outcome.granted += _grant_open(
                    db,
                    rule,
                    instrument,
                    todo,
                    current,
                    context=context,
                    campaign=campaign,
                    next_cycle_at=next_cycle_at,
                )
        if outcome.more:
            break
    return outcome


def refresh_reached(db: Session, rule: Rule, instrument: HciInstrument, current: datetime) -> None:
    """Cache how many people the rule reaches: given (assigned) or offered (on request)."""
    if rule.delivery == "assigned":
        rule.reached_count = int(
            db.scalar(
                select(func.count(func.distinct(Grant.employee_id))).where(
                    Grant.company_id == rule.company_id, Grant.rule_id == rule.id
                )
            )
            or 0
        )
    else:
        try:
            audience = rule_audience(db, rule)
        except ApiError:
            audience = None
        if audience is not None:
            rule.reached_count = audiences.count(
                db,
                rule.company_id,
                audience,
                scope=scopes(db, rule.company_id, [rule])[rule.id],
            )
    rule.last_evaluated_at = current


def schedule_next(rule: Rule, current: datetime, outcome: Outcome) -> None:
    rule.next_run_at = (
        current
        if outcome.more
        else policy.next_run(
            status=rule.status,
            delivery=rule.delivery,
            repeat=rule.repeat,
            include_future=rule.include_future,
            available_from=rule.available_from,
            available_until=rule.available_until,
            current=current,
            next_cycle_at=outcome.next_cycle_at,
        )
    )


def after_save(
    db: Session,
    rule: Rule,
    instrument: HciInstrument,
    current: datetime,
    *,
    audience_count: int,
    context: HciContext | None = None,
) -> Outcome:
    """A web save: deliver inline up to 200 people, else leave it to the worker."""
    outcome = Outcome()
    if rule.status != "active" or rule.delivery != "assigned":
        rule.next_run_at = None
    elif audience_count > policy.INLINE_DELIVERY_LIMIT:
        rule.next_run_at = current
    else:
        outcome = deliver(
            db, rule, instrument, current, limit=policy.INLINE_DELIVERY_LIMIT, context=context
        )
        schedule_next(rule, current, outcome)
    refresh_reached(db, rule, instrument, current)
    return outcome


# ---- candidates (HR only) --------------------------------------------------------------


def candidate_grant(
    db: Session,
    admin: AdminUser,
    instrument: HciInstrument,
    employee_id: UUID,
    request: AssessmentExamRequest,
    current: datetime,
) -> Rule:
    """Record a candidate's exam under a ``candidate`` rule with a people audience.

    Extends the latest active candidate rule of this exam, or creates one.
    The request itself is made by the caller (approved, no leader step).
    """
    rule = db.scalar(
        select(Rule)
        .where(
            Rule.company_id == admin.company_id,
            Rule.instrument_id == instrument.id,
            Rule.source == "candidate",
            Rule.status == "active",
        )
        .order_by(Rule.created_at.desc(), Rule.id)
        .limit(1)
        .with_for_update()
    )
    people: list[str] = []
    if rule is not None:
        try:
            parsed = audience_rules.parse(rule.audience)
            clause = parsed.include[0] if len(parsed.include) == 1 else None
            if clause and len(clause.conditions) == 1 and clause.conditions[0].type == "people":
                people = [str(value) for value in clause.conditions[0].employee_ids]
            else:
                rule = None
        except audience_rules.AudienceError:
            rule = None
        if rule is not None and len(people) >= audience_rules.MAX_IDS:
            rule = None
    if rule is None:
        rule = Rule(
            id=uuid4(),
            company_id=admin.company_id,
            instrument_id=instrument.id,
            audience={"include": [], "exclude": []},
            delivery="assigned",
            repeat="once",
            include_future=False,
            status="active",
            source="candidate",
            created_by_admin_user_id=admin.id,
            reached_count=0,
            revision=1,
        )
        db.add(rule)
        people = []
        action = "assessment_rule_created"
    else:
        action = "assessment_rule_updated"
        rule.revision += 1
        rule.updated_by_admin_user_id = admin.id
    if str(employee_id) not in people:
        people.append(str(employee_id))
    rule.audience = {
        "include": [{"conditions": [{"type": "people", "employee_ids": people}]}],
        "exclude": [],
    }
    request.rule_id = rule.id
    db.flush()
    cycle = "1" if not _existing(db, rule, [employee_id]) else str(request.id)
    db.add(
        Grant(
            company_id=admin.company_id,
            rule_id=rule.id,
            employee_id=employee_id,
            cycle_key=cycle,
            granted_at=current,
            exam_request_id=request.id,
        )
    )
    _log_grant(db, rule, instrument, employee_id, admin.id)
    rule.reached_count = len(people)
    rule.last_evaluated_at = current
    from app.services.audit import record_audit_log

    record_audit_log(
        db,
        admin,
        action,
        "assessment_assignment_rule",
        entity_id=rule.id,
        details={"source": "candidate", "people": len(people)},
    )
    return rule


# ---- employee portal: open-track "Available" ------------------------------------------


def _open_attempt_facts(db: Session, employee: Employee, instrument_ids) -> tuple:
    """(live instrument ids, submitted counts, last submitted) for open-track papers."""
    ids = list(instrument_ids)
    if not ids:
        return set(), {}, {}
    company = employee.company_id
    base = (
        select(HciContentVersion.instrument_id)
        .select_from(HciAssignment)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .join(HciContentVersion, HciContentVersion.id == HciCampaign.version_id)
        .where(
            HciAssignment.company_id == company,
            HciCampaign.company_id == company,
            HciContentVersion.company_id == company,
            HciAssignment.employee_id == employee.id,
            HciContentVersion.instrument_id.in_(ids),
        )
    )
    live = set(
        db.scalars(
            base.where(
                HciAssignment.status.in_(policy.OPEN_ATTEMPT_STATUSES),
                HciCampaign.status == "active",
                HciCampaign.closes_at > now(),
            )
        )
    )
    counts, last = {}, {}
    for instrument_id, count, latest in db.execute(
        base.where(HciAssignment.status == "submitted")
        .add_columns(func.count(), func.max(HciAssignment.submitted_at))
        .group_by(HciContentVersion.instrument_id)
    ):
        counts[instrument_id], last[instrument_id] = count, latest
    return live, counts, last


def passed_instruments(db: Session, company_id: UUID, employee_id: UUID, ids) -> set[UUID]:
    """Of ``ids``, the exam tests this person has passed (released, not reset)."""
    ids = [value for value in ids if value]
    if not ids:
        return set()
    return set(
        db.scalars(
            select(AssessmentExamRequest.instrument_id)
            .join(HciAssignment, HciAssignment.exam_request_id == AssessmentExamRequest.id)
            .where(
                AssessmentExamRequest.company_id == company_id,
                HciAssignment.company_id == company_id,
                HciAssignment.employee_id == employee_id,
                AssessmentExamRequest.instrument_id.in_(ids),
                HciAssignment.passed.is_(True),
                HciAssignment.result_released_at.is_not(None),
                HciAssignment.reset_at.is_(None),
            )
            .distinct()
        )
    )


def _open_limit(instrument, counts, last, passed, current) -> str | None:
    return policy.limit_problem(
        max_attempts=instrument.max_attempts,
        used_attempts=counts.get(instrument.id, 0),
        retake_wait_days=instrument.retake_wait_days,
        last_submitted_at=last.get(instrument.id),
        current=current,
        prerequisite_required=instrument.prerequisite_instrument_id is not None,
        prerequisite_passed=instrument.prerequisite_instrument_id in passed,
    )


def available_open(db: Session, employee: Employee) -> list[dict]:
    """Open-track papers offered on request that the person is not taking right now."""
    rules = offered(db, employee, "open")
    if not rules:
        return []
    company = employee.company_id
    instruments = _instruments(db, company, rules)
    published = published_ids(db, company, instruments)
    instruments = {
        key: row
        for key, row in instruments.items()
        if key in published and row.assessment_kind != "staff_survey"
    }
    live, counts, last = _open_attempt_facts(db, employee, instruments)
    passed = passed_instruments(
        db, company, employee.id, {row.prerequisite_instrument_id for row in instruments.values()}
    )
    current = now()
    output = []
    for instrument in sorted(instruments.values(), key=lambda row: (row.title, row.code)):
        if instrument.id in live:
            continue
        problem = _open_limit(instrument, counts, last, passed, current)
        output.append(
            {
                "instrument_id": str(instrument.id),
                "code": instrument.code,
                "title": instrument.title,
                "kind": instrument.assessment_kind,
                "rule_id": str(rules[instrument.id].id),
                "state": "blocked" if problem else "available",
                "reason": policy.LIMIT_MESSAGES[problem] if problem else None,
            }
        )
    return output


def start_available(db: Session, employee: Employee, instrument_id: UUID, request_key: str) -> dict:
    """Start an open-track paper from the Available list: creates the attempt."""
    from app.schemas.hci_delivery import AssignInput
    from app.services.hci_delivery import allocate
    from app.services.hci_foundation import commit

    company = employee.company_id
    current = now()
    campaign_key = _key("available", employee.id, request_key)
    replay = _campaign_by_key(db, company, campaign_key)
    rule = offered(db, employee, "open").get(instrument_id)
    instrument = _instruments(db, company, [instrument_id]).get(instrument_id)

    def attempt_in(campaign_id):
        return db.scalar(
            select(HciAssignment.id).where(
                HciAssignment.company_id == company,
                HciAssignment.campaign_id == campaign_id,
                HciAssignment.employee_id == employee.id,
            )
        )

    if replay is not None and attempt_in(replay.id):
        return {"assignment_id": str(attempt_in(replay.id))}
    if rule is None or instrument is None or not published_ids(db, company, [instrument_id]):
        raise ApiError("ASSESSMENTS_NOT_FOUND", "This test is not available to you.", 404)
    live, counts, last = _open_attempt_facts(db, employee, [instrument_id])
    if instrument_id in live:
        raise ApiError("ASSESSMENT_ALREADY_STARTED", "You are already taking this test.", 409)
    passed = passed_instruments(db, company, employee.id, [instrument.prerequisite_instrument_id])
    problem = _open_limit(instrument, counts, last, passed, current)
    if problem:
        raise ApiError("ASSESSMENT_LIMIT_REACHED", policy.LIMIT_MESSAGES[problem], 409)
    owner = db.get(AdminUser, owner_admin_id(rule))
    context = hci_context(db, company, [owner])
    campaign = None
    if rule.campaign_id is not None:
        shared = db.get(HciCampaign, rule.campaign_id)
        if _usable(shared, current) and attempt_in(shared.id) is None:
            campaign = shared
    if campaign is None:
        closes = policy.utc(rule.available_until) or current + policy.OPEN_HORIZON
        opens, closes, timezone = open_window(db, instrument, closes)
        campaign = build_campaign(
            db,
            context,
            instrument,
            title=instrument.title,
            opens=opens,
            closes=closes,
            timezone=timezone,
            request_key=campaign_key,
        )
        if rule.campaign_id is None:
            rule.campaign_id = campaign.id
    allocate(
        db,
        context,
        campaign.id,
        AssignInput(employee_ids=[employee.id], expected_revision=campaign.revision),
        persist=False,
    )
    attempt_id = attempt_in(campaign.id)
    attempt = db.get(HciAssignment, attempt_id)
    attempt.rule_id = rule.id
    db.add(
        Grant(
            company_id=company,
            rule_id=rule.id,
            employee_id=employee.id,
            cycle_key=str(attempt_id),
            granted_at=current,
            hci_assignment_id=attempt_id,
        )
    )
    commit(db)
    return {"assignment_id": str(attempt_id)}


# ---- worker ----------------------------------------------------------------------------


def _remind(db: Session, company_id: UUID, current: datetime, limit: int) -> dict:
    """Before-due reminders and one overdue notice per grant (employees only)."""
    request = AssessmentExamRequest
    attempt = HciAssignment
    rows = db.execute(
        select(Grant, Rule.remind_days_before, Rule.remind_overdue, HciInstrument.title)
        .join(Rule, Rule.id == Grant.rule_id)
        .join(HciInstrument, HciInstrument.id == Rule.instrument_id)
        .join(Employee, Employee.id == Grant.employee_id)
        .outerjoin(request, request.id == Grant.exam_request_id)
        .outerjoin(attempt, attempt.id == Grant.hci_assignment_id)
        .where(
            Grant.company_id == company_id,
            Rule.company_id == company_id,
            HciInstrument.company_id == company_id,
            Employee.company_id == company_id,
            Rule.status == "active",
            # Employees only: a candidate never receives a notice.
            Employee.status == "active",
            Grant.due_at.is_not(None),
            or_(
                request.status.in_(policy.OPEN_REQUEST_STATUSES),
                attempt.status.in_(policy.OPEN_ATTEMPT_STATUSES),
            ),
            or_(
                and_(
                    Rule.remind_days_before.is_not(None),
                    Grant.reminded_at.is_(None),
                    Grant.due_at > current,
                    Grant.due_at <= current + timedelta(days=60),
                ),
                and_(
                    Rule.remind_overdue.is_(True),
                    Grant.overdue_notified_at.is_(None),
                    Grant.due_at <= current,
                ),
            ),
        )
        .order_by(Grant.due_at, Grant.id)
        .limit(limit)
        .with_for_update(of=Grant, skip_locked=True)
    ).all()
    reminded = overdue = 0
    for grant, days_before, remind_overdue, title in rows:
        due = policy.utc(grant.due_at)
        if policy.reminder_due(due, current, days_before, grant.reminded_at is not None):
            assessment_notifications.notify(
                db,
                company_id=company_id,
                employee_id=grant.employee_id,
                kind="assignment_due",
                title="Reminder: a test is due soon",
                body=f"{title} is due on {due.date().isoformat()}. "
                "Open Khaliduo and go to My assessments.",
                link=OPEN_LINK,
                dedupe_key=f"rule-due:{grant.id}",
            )
            grant.reminded_at = current
            reminded += 1
        elif policy.overdue_due(
            due, current, remind_overdue, grant.overdue_notified_at is not None
        ):
            assessment_notifications.notify(
                db,
                company_id=company_id,
                employee_id=grant.employee_id,
                kind="assignment_overdue",
                title="A test is overdue",
                body=f"{title} was due on {due.date().isoformat()}. "
                "Open Khaliduo and go to My assessments.",
                link=OPEN_LINK,
                dedupe_key=f"rule-overdue:{grant.id}",
            )
            grant.overdue_notified_at = current
            overdue += 1
    return {"reminders": reminded, "overdue_notices": overdue, "scanned": len(rows)}


STALE_COUNT_AFTER = timedelta(hours=1)
STALE_COUNT_LIMIT = 20


def _refresh_stale_counts(db: Session, company_id: UUID, current: datetime, done) -> int:
    """Keep "reached" honest for rules the worker does not otherwise visit (on request,
    or assigned with nothing due): at most ``STALE_COUNT_LIMIT`` per run, oldest first,
    one count query each."""
    rules = [
        rule
        for rule in db.scalars(
            select(Rule)
            .where(
                Rule.company_id == company_id,
                Rule.status.in_(["active", "paused"]),
                or_(
                    Rule.last_evaluated_at.is_(None),
                    Rule.last_evaluated_at <= current - STALE_COUNT_AFTER,
                ),
            )
            .order_by(Rule.last_evaluated_at.is_not(None), Rule.last_evaluated_at, Rule.id)
            .limit(STALE_COUNT_LIMIT)
            .with_for_update(skip_locked=True)
        )
        if rule.id not in done
    ]
    instruments = _instruments(db, company_id, {rule.instrument_id for rule in rules})
    counted = 0
    for rule in rules:
        instrument = instruments.get(rule.instrument_id)
        if instrument is None:
            continue
        try:
            with db.begin_nested():
                refresh_reached(db, rule, instrument, current)
        except (ApiError, ValueError):
            rule.last_evaluated_at = current
            continue
        counted += 1
    return counted


def maintain(
    db: Session,
    company_id: UUID,
    current: datetime | None = None,
    *,
    limit: int = WORKER_RULES,
    people_per_rule: int = WORKER_PEOPLE_PER_RULE,
) -> dict:
    """Worker step: rules due now (delivery, repeats, people matching later,
    availability start), then reminders. Bounded; flushes only (the HCI job commits).
    A rule that fails is retried an hour later and counted, never half-applied.
    """
    if not settings.assessments_enabled:
        return {"enabled": False}
    current = current or now()
    rules = list(
        db.scalars(
            select(Rule)
            .where(
                Rule.company_id == company_id,
                Rule.status == "active",
                Rule.next_run_at.is_not(None),
                Rule.next_run_at <= current,
            )
            .order_by(Rule.next_run_at, Rule.id)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
    )
    instruments = _instruments(db, company_id, {rule.instrument_id for rule in rules})
    granted = attention = 0
    more = False
    for rule in rules:
        instrument = instruments.get(rule.instrument_id)
        try:
            with db.begin_nested():
                if instrument is None:
                    raise ApiError("ASSESSMENTS_NOT_FOUND", "Test was not found.", 404)
                outcome = deliver(db, rule, instrument, current, limit=people_per_rule)
                refresh_reached(db, rule, instrument, current)
        except (ApiError, ValueError):
            rule.next_run_at = current + policy.REEVALUATE_EVERY
            rule.last_evaluated_at = current
            attention += 1
            continue
        granted += outcome.granted
        more = more or outcome.more
        schedule_next(rule, current, outcome)
    reminders = _remind(db, company_id, current, REMINDER_LIMIT)
    counted = _refresh_stale_counts(db, company_id, current, {rule.id for rule in rules})
    db.flush()
    return {
        "enabled": True,
        "rules_processed": len(rules),
        "counts_refreshed": counted,
        "granted": granted,
        "attention_required": attention,
        **reminders,
        "more_work_likely": more or len(rules) == limit or reminders["scanned"] == REMINDER_LIMIT,
    }
