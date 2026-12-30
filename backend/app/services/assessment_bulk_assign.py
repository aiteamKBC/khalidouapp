"""Spec 015 section 6: assign several tests at once to people or a team.

Contract: specs/015-exam-access/contracts.md (``/rules/bulk-assign``).

This is not a second assignment path. Each chosen test becomes one rule of the
existing engine (``assessment_rules`` / ``assessment_delivery``): delivery
``assigned``, no approval step added, delivered at once like any rule saved
from the web (inline up to 200 people, the worker beyond). Validation, the
leader limits, grants and the audit entry are the
engine's own:

- HR and General Admin: any test, any people, teams or everyone.
- A team leader: only tests he wrote, only people in teams he leads, never
  candidates, never everyone.
- The author of a test is reached like anyone else (owner, 14 Dec).
- Nobody archived, deleted or not hired is ever reached (audience engine).

Spec 024: a test that cannot be assigned, or is already assigned to the same
people this month, is listed with its reason and the others are assigned. The
save still refuses as a whole when the reach differs from the one the screen
showed (409 ``ASSESSMENT_REACH_CHANGED``) or nothing is left to assign
(422 ``ASSESSMENT_BULK_NOTHING``).
"""

from dataclasses import dataclass
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import assignment_rules as policy
from app.domain.assessments import audience as audience_rules
from app.domain.assessments import schedules
from app.models import Employee, Team, TeamMember
from app.models.assessments import AssessmentAssignmentRule
from app.models.hci_content import HciInstrument
from app.schemas.assessments import BulkAssign, BulkAssignSave, RuleTiming
from app.services import assessment_audience as audiences
from app.services import assessment_delivery as delivery
from app.services import assessment_exams as exams
from app.services import assessment_rules as rules
from app.services import assessment_test_checks as checks
from app.services.assessment_access import AssessmentAccess
from app.services.hci_foundation import commit

Rule = AssessmentAssignmentRule
PREVIEW_PEOPLE = 50


@dataclass
class Plan:
    scope: audiences.Scope
    audience: audience_rules.Audience
    checked: checks.Checked
    reach: int


def _team_ids(payload: BulkAssign) -> list[UUID]:
    return [payload.team_id] if payload.team_id is not None else (payload.team_ids or [])


def _audience(payload: BulkAssign) -> audience_rules.Audience:
    if payload.everyone:
        return audience_rules.EVERYONE
    team_ids = tuple(dict.fromkeys(_team_ids(payload)))
    if team_ids:
        condition = audience_rules.Condition("teams", team_ids=team_ids)
    else:
        ids = tuple(dict.fromkeys(payload.employee_ids or ()))
        condition = audience_rules.Condition("people", employee_ids=ids)
    return audience_rules.Audience(include=(audience_rules.Clause((condition,)),))


def _check_teams(db: Session, access: AssessmentAccess, team_ids: list[UUID]) -> None:
    ids = set(team_ids)
    if not ids:
        return
    found = db.scalars(
        select(Team.id).where(
            Team.id.in_(ids), Team.company_id == access.admin.company_id, Team.status == "active"
        )
    )
    if set(found) != ids:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)


def _plan(
    db: Session, access: AssessmentAccess, payload: BulkAssign, *, lock: bool = False
) -> Plan:
    """Check the audience against the caller's limits, then each test; count the reach."""
    scope = rules.scope_for(access)
    company = access.admin.company_id
    _check_teams(db, access, _team_ids(payload))
    audience = _audience(payload)
    # The engine's own leader checks: his teams only, named people must be
    # current members of them (so never candidates), never everyone.
    audiences.check_scope(audience, scope)
    rules._check_people(db, company, audience, scope)
    if payload.titles and db.scalar(
        select(HciInstrument.id)
        .where(
            HciInstrument.company_id == company,
            HciInstrument.id.in_(list(payload.titles)),
            HciInstrument.track != "open",
        )
        .limit(1)
    ):
        raise ApiError("ASSESSMENT_TITLE_NOT_ALLOWED", "An exam keeps its own title.", 422)
    # Assigned now, so it covers this month only.
    month = schedules.local_month(delivery.now(), delivery.company_timezone(db, company))
    checked = checks.check(
        db,
        access,
        payload.instrument_ids,
        audience,
        schedules.Months(month),
        publish_ready=payload.publish_ready,
        lock=lock,
    )
    reach = audiences.count(db, company, audience, scope=scope)
    return Plan(scope, audience, checked, reach)


def team_names_of(db: Session, company_id: UUID, employee_ids: list[UUID]) -> dict[UUID, str]:
    """employee id -> the name of his primary team when he is an active member, else the first."""
    if not employee_ids:
        return {}
    primary = dict(
        db.execute(
            select(Employee.id, Employee.primary_team_id).where(
                Employee.company_id == company_id, Employee.id.in_(employee_ids)
            )
        ).all()
    )
    options: dict[UUID, list[tuple[UUID, str]]] = {}
    for employee, team_id, name in db.execute(
        select(TeamMember.employee_id, Team.id, Team.name)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            Team.company_id == company_id,
            Team.status == "active",
            TeamMember.status == "active",
            TeamMember.employee_id.in_(employee_ids),
        )
        .order_by(Team.name, Team.id)
    ):
        options.setdefault(employee, []).append((team_id, name))
    output = {}
    for employee, teams in options.items():
        chosen = next((name for team, name in teams if team == primary.get(employee)), None)
        output[employee] = chosen or teams[0][1]
    return output


def _has_window(payload: BulkAssign) -> bool:
    return payload.available_from is not None or payload.available_until is not None


def preview(db: Session, access: AssessmentAccess, payload: BulkAssign) -> dict:
    # Spec 022: an impossible window is refused before anything is shown.
    exams.check_window(payload.available_from, payload.available_until, delivery.now())
    plan = _plan(db, access, payload)
    company = access.admin.company_id
    listed = audiences.people(
        db,
        company,
        plan.audience,
        page=1,
        page_size=PREVIEW_PEOPLE,
        scope=plan.scope,
    )["items"]
    teams = team_names_of(db, company, [UUID(row["employee_id"]) for row in listed])
    return {
        "reach": plan.reach,
        "people": [
            {
                "employee_id": row["employee_id"],
                "name": row["name"],
                "team": teams.get(UUID(row["employee_id"])),
            }
            for row in listed
        ],
        "refused": plan.checked.refused,
        "skipped": plan.checked.skipped,
        "to_publish": plan.checked.publish_rows(),
        "needs_confirmation": policy.needs_confirmation(
            plan.reach, plan.audience.is_everyone, None
        ),
    }


def _rule_ids(company_id: UUID, payload: BulkAssignSave) -> dict[UUID, UUID]:
    """instrument id -> rule id; a request key makes a retried save land on the same rules."""
    if not payload.request_key:
        return {instrument_id: uuid4() for instrument_id in payload.instrument_ids}
    return {
        instrument_id: rules._rule_id(company_id, f"bulk:{instrument_id}", payload.request_key)
        for instrument_id in payload.instrument_ids
    }


def assign(db: Session, access: AssessmentAccess, payload: BulkAssignSave) -> dict:
    rules.scope_for(access)
    company = access.admin.company_id
    ids = _rule_ids(company, payload)
    # Two saves of the same tests wait here for each other.
    checks.lock_instruments(db, company, payload.instrument_ids)
    if payload.request_key:
        previous = {
            row.instrument_id: row
            for row in db.scalars(
                select(Rule).where(Rule.company_id == company, Rule.id.in_(list(ids.values())))
            )
        }
        if previous:
            # The same save again: the rules it made (all of them, one commit).
            for instrument_id in previous:
                rules._instrument_for(db, access, instrument_id)
            return {
                "rules": [
                    {
                        "rule_id": str(row.id),
                        "instrument_id": str(row.instrument_id),
                        "reach": row.reached_count,
                    }
                    for row in previous.values()
                ],
                "refused": [],
                "skipped": [],
                "published": [],
            }
    plan = _plan(db, access, payload, lock=True)
    if not plan.checked.accepted:
        raise _nothing(plan.checked)
    if payload.confirmed_reach != plan.reach:
        raise ApiError(
            "ASSESSMENT_REACH_CHANGED",
            f"This now reaches {plan.reach} people. Check the list and confirm again.",
            409,
            {"reach": plan.reach},
        )
    current = delivery.now()
    if payload.due_at is not None and policy.utc(payload.due_at) <= current:
        raise ApiError("ASSESSMENT_AUDIENCE_INVALID", "Choose a due date in the future.", 422)
    exams.check_window(payload.available_from, payload.available_until, current)

    # Everyone means people hired later too (until the due date, see the engine). Only an
    # exam window is fixed to the people of today; the screen says so before saving.
    include_future = payload.everyone and not _has_window(payload)

    total = plan.reach * len(plan.checked.accepted)

    def make(instrument: HciInstrument) -> dict:
        timing = RuleTiming(
            audience=plan.audience.as_json(),
            delivery="assigned",
            due_at=payload.due_at,
            include_future=include_future,
            # The reach was confirmed above; the engine's own >50 check is met.
            confirm_count=plan.reach,
        )
        _, definition, saved_id, count = rules._prepare(db, access, timing, instrument)
        rule = Rule(
            id=ids[instrument.id],
            company_id=company,
            instrument_id=instrument.id,
            status="active",
            source="manual",
            created_by_admin_user_id=access.admin.id,
            reached_count=0,
            revision=1,
            created_at=current,
        )
        rules._apply(rule, timing, definition, saved_id)
        rule.title = payload.titles.get(instrument.id)
        db.add(rule)
        db.flush()
        if _has_window(payload):
            # Spec 022 (M6): the window is put on the requests made now, so
            # everyone is delivered here (no limit), never left to the worker;
            # ``apply_rule_window`` refuses if anything would still be left.
            outcome = delivery.deliver(db, rule, instrument, current)
            delivery.schedule_next(rule, current, outcome)
            delivery.refresh_reached(db, rule, instrument, current)
        else:
            delivery.after_save(db, rule, instrument, current, audience_count=total)
        exams.apply_rule_window(db, rule, payload.available_from, payload.available_until)
        rules._audit(
            db,
            access,
            "assessment_rule_created",
            rule,
            instrument_id=str(instrument.id),
            delivery=rule.delivery,
            count=count,
            bulk=True,
        )
        return {"rule_id": str(rule.id), "instrument_id": str(instrument.id), "reach": count}

    created, published = checks.create_each(db, access, plan.checked, make)
    if not created:
        db.rollback()
        raise _nothing(plan.checked)
    commit(db)
    return {
        "rules": created,
        "refused": plan.checked.refused,
        "skipped": plan.checked.skipped,
        "published": published,
    }


def _nothing(checked: checks.Checked) -> ApiError:
    return ApiError(
        "ASSESSMENT_BULK_NOTHING",
        "None of these tests can be assigned. See the reason beside each one.",
        422,
        {"refused": checked.refused, "skipped": checked.skipped},
    )
