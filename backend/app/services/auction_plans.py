"""Execution plans for single tasks. Callers own the task/house locks and transaction."""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.points import share_of
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    HouseBid,
    Task,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
)
from app.models.house_auction import BidParticipant
from app.schemas.auction_houses import Crew, HouseTaskCreate, Participant
from app.services import auction_shares
from app.services.auction_accounts import refuse_unlinked_people
from app.services.auction_bans import banned
from app.services.auction_round_common import audience, bid_readers, OPEN, shown_state
from app.services.auction_scope import house_members
from app.services.auction_task_common import log, number
from app.services.auction_task_notices import admins_for, tell_many

Rules = Mapping[str, Any]


def weight(points: Decimal | None) -> None:
    if points is not None and (points != int(points) or not 1 <= points <= 100):
        raise ApiError("TASK_WEIGHT", "Use whole points from 1 to 100.", 422)


def check_create(body: HouseTaskCreate, values: Rules) -> None:
    mode = body.execution_mode
    if body.crew and not body.assignment:
        raise ApiError("CREW_AT_BID", "The bidder chooses the team.", 422)
    if body.assignment:
        if mode == "either" and (body.crew or not values["helpers.allowed"]):
            raise ApiError("CHOOSE_MODE", "Let the assignee choose an allowed team or pick a fixed plan.", 422)
        check_mode(mode, body.crew, values)
        if mode:
            weight(body.assignment.points)
    elif mode in ("team", "either") and not values["helpers.allowed"]:
        raise ApiError("HELPERS_OFF", "Enable helpers to allow team bids.", 422)


def check_mode(mode: str | None, crew: Crew | None, values: Rules) -> None:
    if crew is None:
        if mode == "team":
            raise ApiError("TEAM_REQUIRED", "Add a teammate and shares.", 422)
        return
    if mode not in ("team", "either") or not values["helpers.allowed"]:
        raise ApiError("TEAM_NOT_ALLOWED", "Team execution is not allowed here.", 422)
    auction_shares.check_room(values, {}, {p.employee_id: p.percent for p in crew.members})


def candidates(db: Session, house: AuctionHouse, rnd: TaskAuction, lead: UUID):
    # A manager with access to sealed offers cannot participate as a helper.
    return select(Employee.id, Employee.name).where(
        Employee.company_id == house.company_id,
        Employee.id != lead,
        audience(db, house, rnd),
        Employee.id.not_in(bid_readers(db, house)) if rnd.managers_may_bid else True,
    )


def eligible(db: Session, house: AuctionHouse, rnd: TaskAuction, lead: UUID, ids: set[UUID]):
    found = set(db.scalars(candidates(db, house, rnd, lead).where(Employee.id.in_(ids))))
    if found != ids or banned(db, ids):
        raise ApiError("TEAM_INELIGIBLE", "Choose eligible teammates from this auction.", 409)
    refuse_unlinked_people(db, house, list(ids))


def attach(
    db: Session,
    admin: AdminUser,
    house: AuctionHouse,
    task: Task,
    award: TaskAward,
    crew: Crew,
    answers: Mapping[UUID, datetime] | None = None,
):
    """A direct offer waits for consent. An awarded bid already has it."""
    ids = {p.employee_id for p in crew.members}
    members = set(
        db.scalars(
            select(Employee.id).where(
                Employee.id.in_(ids),
                house_members(house),
                Employee.company_id == house.company_id,
            )
        )
    )
    if members != ids or award.employee_id in ids or admin.employee_id in ids:
        raise ApiError("TEAM_INELIGIBLE", "Choose other members of this house.", 422)
    refuse_unlinked_people(db, house, list(ids))
    award.lead_job = crew.lead_job
    for p in crew.members:
        db.add(
            TaskAwardShare(
                company_id=task.company_id,
                task_id=task.id,
                award_id=award.id,
                employee_id=p.employee_id,
                percent=p.percent,
                job=p.job,
                state="accepted" if answers else "waiting",
                answered_at=answers[p.employee_id] if answers else None,
                decided_by_admin_id=admin.id,
            )
        )
    log(
        db,
        admin,
        task,
        "execution_agreed" if answers else "execution_proposed",
        {"award_id": str(award.id), "members": len(ids)},
    )
    tell_many(
        db,
        task,
        kind="house_share_changed" if answers else "house_share_offered",
        key=str(award.id),
        employee_ids=ids,
        title=("Team assignment", "مهمة جماعية"),
        message=(
            ("Your team won. Check your assigned work.", "فاز فريقك. راجع مهامك.")
            if answers
            else ("Review your role and share in My work.", "راجع دورك وحصتك في مهامي.")
        ),
    )
    db.flush()


def accepted_elsewhere(db: Session, rnd: TaskAuction, employee: Employee) -> bool:
    return bool(
        db.scalar(
            select(BidParticipant.id)
            .join(HouseBid)
            .where(
                HouseBid.auction_id == rnd.id,
                HouseBid.state == "sent",
                BidParticipant.state == "accepted",
                BidParticipant.employee_id == employee.id,
            )
            .limit(1)
        )
    )


def validate_bid(
    db: Session,
    task: Task,
    house: AuctionHouse,
    rnd: TaskAuction,
    points: Decimal | None,
    employee: Employee,
    crew: Crew | None,
    values: Rules,
):
    mode = task.execution_mode
    check_mode(mode, crew, values)
    if not mode:
        return
    weight(points)
    if mode != "solo" and accepted_elsewhere(db, rnd, employee):
        raise ApiError("TEAM_COMMITTED", "You already accepted a role in this auction.", 409)
    if crew:
        ids = {p.employee_id for p in crew.members}
        eligible(db, house, rnd, employee.id, ids)


def submit(
    db: Session,
    task: Task,
    house: AuctionHouse,
    bid: HouseBid,
    employee: Employee,
    crew: Crew | None,
):
    if not task.execution_mode:
        return
    if crew:
        ids = {p.employee_id for p in crew.members}
        bid.lead_job = crew.lead_job
        db.add_all(BidParticipant(bid_id=bid.id, **p.model_dump()) for p in crew.members)
        tell_many(
            db,
            task,
            kind="house_bid_invitation",
            key=str(bid.id),
            employee_ids=ids,
            title=("Team invitation", "دعوة لفريق"),
            message=(
                f"Review your share in “{task.name}” before bidding closes.",
                f"راجع حصتك في «{task.name}» قبل إغلاق المزاد.",
            ),
        )
    tell_many(
        db,
        task,
        kind="house_bid_received",
        key=str(bid.id),
        admin_ids=admins_for(db, house, employee, ["managers", "admins"]),
        title=("New bid", "عرض جديد"),
        message=(f"A bid arrived for “{task.name}”.", f"وصل عرض على «{task.name}»."),
    )
    db.flush()


def reply(
    db: Session,
    employee: Employee,
    task: Task,
    house: AuctionHouse,
    rnd: TaskAuction,
    invitation_id: UUID,
    accept: bool,
):
    now = datetime.now(UTC)
    result = db.execute(
        select(BidParticipant, HouseBid)
        .join(HouseBid)
        .where(
            HouseBid.auction_id == rnd.id,
            HouseBid.state == "sent",
            BidParticipant.id == invitation_id,
            BidParticipant.released_at.is_(None),
            BidParticipant.employee_id == employee.id,
        )
        .execution_options(populate_existing=True)
    ).one_or_none()
    if not result or shown_state(rnd, now) != OPEN:
        raise ApiError("INVITATION_EXPIRED", "This invitation is no longer available.", 409)
    invitation, bid = result
    state = "accepted" if accept else "declined"
    if invitation.state == state:
        return
    if invitation.state != "waiting":
        raise ApiError("ALREADY_ANSWERED", "This invitation was already answered.", 409)
    if accept:
        eligible(db, house, rnd, bid.employee_id, {employee.id})
        own = db.scalar(
            select(HouseBid.id).where(
                HouseBid.task_id == task.id,
                HouseBid.employee_id == employee.id,
                (HouseBid.auction_id == rnd.id) | (HouseBid.state == "withdrawn"),
            )
        )
        if own or accepted_elsewhere(db, rnd, employee):
            raise ApiError("TEAM_COMMITTED", "You cannot join another bid.", 409)
    invitation.state, invitation.answered_at = state, now
    tell_many(
        db,
        task,
        kind="house_bid_reply",
        key=str(invitation.id),
        employee_ids=[bid.employee_id],
        title=("Team reply", "رد على دعوة"),
        message=("Check your team bid for an update.", "راجع حالة المشاركين في عرضك."),
    )
    db.flush()


def concluded_members(db: Session, bids: Sequence[HouseBid]) -> set[UUID]:
    ids = [bid.id for bid in bids if bid.lead_job]
    if not ids:
        return set()
    return set(
        db.scalars(
            select(BidParticipant.employee_id).where(
                BidParticipant.bid_id.in_(ids), BidParticipant.state == "accepted"
            )
        )
    )


def award_team(
    db: Session,
    admin: AdminUser,
    house: AuctionHouse,
    task: Task,
    rnd: TaskAuction,
    bid: HouseBid,
    award: TaskAward,
    values: Rules,
):
    if not bid.lead_job:
        check_mode(task.execution_mode, None, values)
        return
    rows = list(db.scalars(select(BidParticipant).where(BidParticipant.bid_id == bid.id, BidParticipant.released_at.is_(None))))
    answers = {
        r.employee_id: r.answered_at for r in rows if r.state == "accepted" and r.answered_at
    }
    if not rows or len(answers) != len(rows):
        raise ApiError("TEAM_UNCONFIRMED", "All teammates must accept before award.", 409)
    crew = Crew(
        lead_job=bid.lead_job,
        members=[
            Participant(employee_id=r.employee_id, percent=r.percent, job=r.job) for r in rows
        ],
    )
    check_mode(task.execution_mode, crew, values)
    eligible(db, house, rnd, bid.employee_id, set(answers))
    if not db.scalar(
        select(Employee.id).where(Employee.id == bid.employee_id, audience(db, house, rnd))
    ):
        raise ApiError("TEAM_INELIGIBLE", "The lead is no longer eligible.", 409)
    attach(db, admin, house, task, award, crew, answers)


def options(db: Session, rnd: TaskAuction, house: AuctionHouse, employee: Employee, search: str):
    if shown_state(rnd, datetime.now(UTC)) != OPEN:
        raise ApiError("AUCTION_CLOSED", "Bidding is closed.", 409)
    # Hide only the caller's own invitations, never other sealed bidders.
    prior = select(BidParticipant.employee_id).join(HouseBid).where(
        HouseBid.auction_id == rnd.id, HouseBid.employee_id == employee.id,
    )
    query = candidates(db, house, rnd, employee.id).where(Employee.id.not_in(prior))
    if search:
        query = query.where(Employee.name.icontains(search, autoescape=True))
    rows = db.execute(query.order_by(Employee.name, Employee.id).limit(100)).all()
    excluded = banned(db, [row.id for row in rows]) if rows else set()
    return [{"id": str(row.id), "name": row.name} for row in rows if row.id not in excluded]


def for_employee(
    db: Session,
    task: Task,
    rnd: TaskAuction,
    employee: Employee,
    mine: HouseBid | None,
    values: Rules,
):
    if not task.execution_mode:
        return {}
    result = {
        "execution_mode": task.execution_mode,
        "keep_percent": values["helpers.keep_percent"],
        "max_people": min(values["helpers.max_people"] or 20, 20),
    }
    if mine and mine.lead_job:
        result.update({"lead_job": mine.lead_job, "participants": teams(db, [mine.id], editable=mine.state=="sent" and shown_state(rnd, datetime.now(UTC))==OPEN)[mine.id]})
    if task.execution_mode == "solo" or shown_state(rnd, datetime.now(UTC)) != OPEN:
        return result
    result["invitations"] = [
        {
            "id": str(line.id),
            "lead": name,
            "percent": line.percent,
            "job": line.job,
            "points": number(share_of(points, line.percent)),
            "state": line.state,
        }
        for line, name, points in db.execute(
            select(BidParticipant, Employee.name, HouseBid.points)
            .join(HouseBid, HouseBid.id == BidParticipant.bid_id)
            .join(Employee, Employee.id == HouseBid.employee_id)
            .where(
                HouseBid.auction_id == rnd.id,
                HouseBid.state == "sent",
                BidParticipant.employee_id == employee.id,
                BidParticipant.released_at.is_(None),
            )
            .order_by(BidParticipant.created_at.desc())
            .limit(100)
        )
    ]
    return result


def teams(db: Session, bid_ids: Sequence[UUID], *, editable=False):
    """Only call with the bid IDs already visible to this viewer."""
    found: dict[UUID, list[dict[str, Any]]] = {key: [] for key in bid_ids}
    if found:
        for line, name in db.execute(
            select(BidParticipant, Employee.name)
            .join(Employee)
            .where(BidParticipant.bid_id.in_(bid_ids), BidParticipant.released_at.is_(None))
            .order_by(BidParticipant.created_at)
        ):
            found[line.bid_id].append(
                {"name": name, "percent": line.percent, "job": line.job, "state": line.state,
                 **({"invitation_id": str(line.id)} if editable and line.state != "accepted" else {})}
            )
    return found


def replace_invitation(db, employee, task, house, rnd, invitation_id, replacement):
    """Task and house are locked. Preserve the original bid, all prices and every accepted role."""
    now = datetime.now(UTC)
    if task.execution_mode not in ("team", "either") or shown_state(rnd, now) != OPEN:
        raise ApiError("AUCTION_CLOSED", "This team can only change while bidding is open.", 409)
    result = db.execute(
        select(BidParticipant, HouseBid)
        .join(HouseBid)
        .where(
            HouseBid.auction_id == rnd.id,
            HouseBid.task_id == task.id,
            HouseBid.employee_id == employee.id,
            HouseBid.state == "sent",
            BidParticipant.id == invitation_id,
            BidParticipant.released_at.is_(None),
        )
        .execution_options(populate_existing=True)
    ).one_or_none()
    if not result:
        raise ApiError("INVITATION_EXPIRED", "Refresh to review your current team.", 409)
    line, bid = result
    if line.state not in ("waiting", "declined"):
        raise ApiError("PLAN_LOCKED", "An accepted share cannot be removed.", 409)
    participants = list(db.scalars(select(BidParticipant).where(BidParticipant.bid_id == bid.id)))
    remaining = [p for p in participants if not p.released_at and p.id != invitation_id]
    if replacement is not None:
        if len(participants) >= 60 or any(p.employee_id == replacement for p in participants):
            raise ApiError(
                "TEAM_INELIGIBLE", "Choose a new teammate within the invitation limit.", 409
            )
        eligible(db, house, rnd, employee.id, {replacement})
        fresh = BidParticipant(
            bid_id=bid.id, employee_id=replacement, job=line.job, percent=line.percent
        )
        db.add(fresh)
        db.flush()
        tell_many(
            db,
            task,
            kind="house_bid_invitation",
            key=str(fresh.id),
            employee_ids=[replacement],
            title=("Team invitation", "دعوة لفريق"),
            message=(
                f"Review your share in “{task.name}” before bidding closes.",
                f"راجع حصتك في «{task.name}» قبل إغلاق المزاد.",
            ),
        )
    elif not remaining:
        if task.execution_mode == "team":
            raise ApiError("TEAM_REQUIRED", "Invite another teammate for this team-only task.", 409)
        bid.lead_job = None
    line.released_at = now
    if line.state == "waiting":
        tell_many(
            db,
            task,
            kind="house_bid_reply",
            key=f"released-{line.id}",
            employee_ids=[line.employee_id],
            title=("Invitation cancelled", "ألغيت الدعوة"),
            message=("Your response is no longer needed.", "لم تعد هذه الدعوة بانتظار ردك."),
        )
    db.flush()
