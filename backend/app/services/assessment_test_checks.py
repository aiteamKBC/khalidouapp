"""Which chosen tests can be assigned now, for bulk assign and schedules (spec 024).

One test that cannot be assigned never stops the others: each refusal, and each
test that is already assigned, is returned with its reason.

"Already assigned" = a rule that has not ended gives the same test to the same
audience in a month both cover. The instrument rows are locked (``lock=True``)
in the transaction that creates the rules, so of two simultaneous saves the
second one sees the rules of the first.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments import assignment_rules as policy
from app.domain.assessments import audience as audience_rules
from app.domain.assessments import open_schedule, schedules
from app.models.assessments import AssessmentAssignmentRule, AssessmentExamRequest
from app.models.hci_content import HciInstrument
from app.models.questionnaires import AssessmentSchedule
from app.services import assessment_bank as bank
from app.services import assessment_care
from app.services import assessment_delivery as delivery
from app.services.assessment_access import AssessmentAccess

Rule = AssessmentAssignmentRule

REASONS = {
    "not_found": "This test was not found.",
    "not_yours": "You can assign only tests you wrote.",
    "archived": "This test is archived.",
    "staff_survey": "The staff survey always goes to everyone.",
    "exam_track": "An exam cannot be part of a schedule. Use Assign instead.",
    "care_missing": "Record the well-being support contact and care protocol first.",
    "draft_not_ready": "This draft is not ready. Fix its problems, then publish it.",
    "unpublished": "Publish this test before assigning it.",
}


@dataclass
class Checked:
    accepted: list[HciInstrument] = field(default_factory=list)
    # Of the accepted tests, the drafts to publish: instrument id -> draft revision.
    to_publish: dict[UUID, int] = field(default_factory=dict)
    refused: list[dict] = field(default_factory=list)
    skipped: list[dict] = field(default_factory=list)

    def refuse(
        self,
        instrument_id: UUID,
        title: str,
        code: str,
        *,
        reason: str | None = None,
        problems: list[str] | None = None,
    ) -> None:
        self.refused.append(
            {
                "instrument_id": str(instrument_id),
                "title": title,
                "reason": reason or REASONS[code],
                "code": code,
                "problems": problems or [],
            }
        )

    def publish_rows(self) -> list[dict]:
        return [
            {"instrument_id": str(row.id), "title": row.title}
            for row in self.accepted
            if row.id in self.to_publish
        ]


def create_each(
    db: Session, access: AssessmentAccess, checked: Checked, make: Callable
) -> tuple[list, list[str]]:
    """(what ``make(instrument)`` returned per accepted test, ids of published drafts).

    Each test is its own savepoint: when the engine refuses one, nothing of it is
    kept (its draft stays a draft) and it joins the refusals.
    """
    made, published = [], []
    for instrument in list(checked.accepted):
        identity, title = instrument.id, instrument.title
        revision = checked.to_publish.get(identity)
        try:
            with db.begin_nested():
                if revision is not None:
                    bank.publish(db, access, identity, revision, persist=False)
                made.append(make(instrument))
        except ApiError as error:
            checked.accepted.remove(instrument)
            checked.to_publish.pop(identity, None)
            checked.refuse(identity, title, "cannot_deliver", reason=error.message)
            continue
        if revision is not None:
            published.append(str(identity))
    return made, published


# ---- already assigned ------------------------------------------------------------------


def rule_months(
    rule: Rule, schedule: AssessmentSchedule | None, timezone: str
) -> schedules.Months | None:
    """The months an assigned rule covers; None when it follows people, not months."""
    if schedule is not None:
        plan = delivery.schedule_plan(schedule)
        return schedules.Months(plan.first_month, plan.repeat_months or 0, plan.last_month)
    if rule.repeat == "once":
        given = policy.utc(rule.available_from or rule.created_at)
        return schedules.Months(schedules.local_month(given, timezone))
    if rule.repeat == "every_months" and rule.repeat_months:
        until = policy.utc(rule.available_until)
        return schedules.Months(
            open_schedule.first_of_month(policy.utc(rule.created_at).date()),
            rule.repeat_months,
            open_schedule.first_of_month(until.date()) if until else None,
        )
    return None


def _finished_exam_rules(db: Session, company_id: UUID, rules: list[Rule]) -> set[UUID]:
    """One-time exam rules nobody has left to take: assigning again is a wanted retake."""
    ids = {rule.id for rule in rules if rule.repeat == "once" and rule.next_run_at is None}
    if not ids:
        return set()
    waiting = set(
        db.scalars(
            select(AssessmentExamRequest.rule_id)
            .where(
                AssessmentExamRequest.company_id == company_id,
                AssessmentExamRequest.rule_id.in_(ids),
                AssessmentExamRequest.status.in_(policy.OPEN_REQUEST_STATUSES),
            )
            .distinct()
        )
    )
    return ids - waiting


def already_assigned(
    db: Session,
    company_id: UUID,
    instruments: list[HciInstrument],
    audience: audience_rules.Audience,
    months: schedules.Months,
    *,
    except_schedule_id: UUID | None = None,
    except_rule_id: UUID | None = None,
) -> dict[UUID, dict]:
    """instrument id -> the ``skipped`` row of the rule that already covers it."""
    from app.services import assessment_rules

    if not instruments:
        return {}
    by_id = {row.id: row for row in instruments}
    found = [
        (rule, schedule)
        for rule, schedule in db.execute(
            select(Rule, AssessmentSchedule)
            .outerjoin(AssessmentSchedule, AssessmentSchedule.id == Rule.schedule_id)
            .where(
                Rule.company_id == company_id,
                Rule.instrument_id.in_(list(by_id)),
                Rule.status != "ended",
                Rule.delivery == "assigned",
                Rule.source != "candidate",
            )
            .order_by(Rule.created_at, Rule.id)
        )
        if rule.id != except_rule_id
        and (except_schedule_id is None or rule.schedule_id != except_schedule_id)
    ]
    if not found:
        return {}
    finished = _finished_exam_rules(
        db, company_id, [rule for rule, _ in found if by_id[rule.instrument_id].track == "exam"]
    )
    timezone = delivery.company_timezone(db, company_id)
    _, parsed = assessment_rules._definitions(db, company_id, [rule for rule, _ in found])
    wanted = audience_rules.canonical(audience)
    output: dict[UUID, dict] = {}
    for rule, schedule in found:
        if rule.instrument_id in output or rule.id in finished or parsed[rule.id] is None:
            continue
        covered = rule_months(rule, schedule, timezone)
        month = schedules.shared_month(covered, months) if covered else None
        if month is None or audience_rules.canonical(parsed[rule.id]) != wanted:
            continue
        where = f' by the schedule "{schedule.name}"' if schedule is not None else ""
        output[rule.instrument_id] = {
            "instrument_id": str(rule.instrument_id),
            "title": by_id[rule.instrument_id].title,
            "reason": f"Already assigned to the same people for {schedules.month_label(month)}"
            f"{where}.",
            "code": "already_assigned",
            "rule_id": str(rule.id),
        }
    return output


def refuse_duplicate(
    db: Session,
    company_id: UUID,
    instruments: list[HciInstrument],
    audience: audience_rules.Audience,
    months: schedules.Months | None,
    **options,
) -> None:
    """409 when one rule, or an edited schedule, would repeat an active assignment."""
    if months is None or not instruments:
        return
    lock_instruments(db, company_id, [row.id for row in instruments])
    skipped = already_assigned(db, company_id, instruments, audience, months, **options)
    if skipped:
        rows = list(skipped.values())
        raise ApiError(
            "ASSESSMENT_RULE_DUPLICATE",
            f"{rows[0]['title']}: {rows[0]['reason']} Nothing was saved.",
            409,
            {"skipped": rows},
        )


# ---- the checks --------------------------------------------------------------------------


def lock_instruments(db: Session, company_id: UUID, ids) -> None:
    """Always in id order, so two saves of the same tests wait instead of deadlocking."""
    db.execute(
        select(HciInstrument.id)
        .where(HciInstrument.company_id == company_id, HciInstrument.id.in_(list(ids)))
        .order_by(HciInstrument.id)
        .with_for_update()
    ).all()


def check(
    db: Session,
    access: AssessmentAccess,
    instrument_ids: list[UUID],
    audience: audience_rules.Audience,
    months: schedules.Months,
    *,
    publish_ready: bool,
    for_schedule: bool = False,
    except_schedule_id: UUID | None = None,
    lock: bool = False,
) -> Checked:
    company = access.admin.company_id
    if lock:
        lock_instruments(db, company, instrument_ids)
    found = {
        row.id: row
        for row in db.scalars(
            select(HciInstrument)
            .where(HciInstrument.company_id == company, HciInstrument.id.in_(instrument_ids))
            .execution_options(populate_existing=lock)
        )
    }
    published = delivery.published_ids(db, company, list(found))
    care = assessment_care.problems(db, company)
    checked = Checked()
    usable: list[HciInstrument] = []
    for identity in instrument_ids:
        instrument = found.get(identity)
        if instrument is None or not (access.is_hr or access.wrote(instrument)):
            # A leader is never told whether another person's test exists.
            checked.refuse(identity, "", "not_found" if access.is_hr else "not_yours")
            continue
        code, problems = None, []
        if not instrument.is_active:
            code = "archived"
        elif instrument.assessment_kind == "staff_survey":
            code = "staff_survey"
        elif for_schedule and instrument.track == "exam":
            code = "exam_track"
        elif care and open_schedule.is_wellbeing(instrument.code, instrument.assessment_kind):
            code, problems = "care_missing", care
        elif identity not in published:
            revision, problems = bank.draft_readiness(db, instrument)
            if revision is None or not publish_ready:
                code, problems = "unpublished", []
            elif problems:
                code = "draft_not_ready"
            else:
                checked.to_publish[identity] = revision
        if code is not None:
            checked.refuse(identity, instrument.title, code, problems=problems)
        else:
            usable.append(instrument)
    skipped = already_assigned(
        db, company, usable, audience, months, except_schedule_id=except_schedule_id
    )
    for instrument in usable:
        if instrument.id in skipped:
            checked.skipped.append(skipped[instrument.id])
            checked.to_publish.pop(instrument.id, None)
        else:
            checked.accepted.append(instrument)
    return checked
