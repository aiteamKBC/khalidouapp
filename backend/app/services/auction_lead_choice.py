"""The direct assignee confirms the manager's total and proposes a split before delivery."""

from hashlib import sha256

from app.core.exceptions import ApiError
from app.models import TaskAwardShare
from app.schemas.auction_houses import LeadChoice
from app.services import auction_shares as shares
from app.services.auction_plans import check_mode
from app.services.auction_share_notices import tell_offers
from app.services.auction_task_common import OWN_MOVES, log, task_values
from app.services.auction_task_notices import tell_many


def available(task, award, employee, fixed):
    return (
        award is not None
        and award.source == "direct"
        and task.execution_mode == "either"
        and task.status == "active"
        and task.stage in OWN_MOVES
        and not fixed
        and task.assignee_employee_id == employee.id == award.employee_id
    )


def revision(award, lines):
    # Include answers. A form opened before another person accepted cannot undo their share.
    versions = sorted(
        (str(row.id), row.state) for pair in lines.values() for row in (pair.now, pair.offer) if row
    )
    snapshot = (str(award.id), award.lead_confirmed, award.lead_job, versions)
    return sha256(repr(snapshot).encode()).hexdigest()


def choose(db, employee, task_id, body: LeadChoice):
    task, house, award = shares._held(db, employee, task_id)
    if not available(task, award, employee, shares.handed_in(db, award.id)):
        raise ApiError("PLAN_LOCKED", "This assignment no longer allows a new plan.", 409)
    lines = shares.lines_of(db, [award.id])[award.id]
    if body.points != award.agreed_points or body.version != revision(award, lines):
        raise ApiError("OFFER_CHANGED", "Refresh and review the latest shares and points.", 409)
    values = task_values(db, task)
    check_mode(task.execution_mode, body.crew, values)
    members = body.crew.members if body.crew else []
    lead_job = body.crew.lead_job if body.crew else None
    wanted = {row.employee_id: row for row in members}
    people = shares._check_members(db, house, award, members, lines) if members else {}
    keep = set()
    for key, line in lines.items():
        old = line.now or line.offer
        row = wanted.get(key)
        if old.state == shares.DECLINED and row:
            raise ApiError("OFFER_CHANGED", "Choose a different teammate after a refusal.", 409)
        if row and (row.percent, row.job) == (old.percent, old.job):
            keep.add(key)
        if old.state in (shares.ACCEPTED, shares.APPROVAL) and (
            key not in keep or lead_job != award.lead_job
        ):
            raise ApiError("PLAN_LOCKED", "Keep agreed work and shares unchanged.", 409)

    # Preserve accepted commitments and all untouched invitations. No duplicate notifications.
    removed = {}
    for key, line in lines.items():
        if key not in keep:
            if line.offer.state == shares.WAITING and key not in wanted:
                removed[key] = line.offer.id
            shares._end(line.offer)
    award.lead_confirmed = True
    award.lead_job = lead_job
    db.flush()
    made = []
    for key, member in wanted.items():
        if key in keep:
            continue
        offer = TaskAwardShare(
            company_id=task.company_id,
            task_id=task.id,
            award_id=award.id,
            employee_id=key,
            percent=member.percent,
            job=member.job,
            state=shares.WAITING,
        )
        db.add(offer)
        made.append((people[key], offer, shares.points_for(award, member.percent), False))
    db.flush()
    if made:
        tell_offers(
            db,
            employee,
            task,
            house,
            set(values["notifications.share_offered"]) | {"helpers"},
            made,
        )
    if removed:
        tell_many(
            db,
            task,
            kind="house_share_changed",
            key=f"released-{next(iter(removed.values()))}",
            employee_ids=set(removed),
            title=("Invitation cancelled", "ألغيت الدعوة"),
            message=(
                "This role is no longer waiting for your answer.",
                "لم تعد هذه المشاركة بانتظار ردك.",
            ),
        )
    log(
        db,
        employee,
        task,
        "execution_proposed" if members else "execution_agreed",
        {"award_id": str(award.id), "members": len(members), "points": body.points},
    )
    db.flush()
