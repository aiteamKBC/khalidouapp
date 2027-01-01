"""Helpers' shares of one task's points: the rules and every write (contract-m3.md, "Shares").

Everything hangs on the active award. A helper has at most one share in force and one offer beside
it that is not settled, so what they agreed to stays valid until they agree to something else.

Functions flush and the route commits once. Writers lock the task row, then the house row, and read
the shares only after that, so an answer never crosses a changed offer or the work being handed in.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import exists, func, select, update
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import DONE
from app.domain.auction_houses.points import share_of, split, with_bonus
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAward,
    TaskAwardShare,
    TaskSubmission,
)
from app.schemas.auction_houses import AcceptShare, DecideShare, DeclineShare, SetShares, ShareOffer
from app.services.auction_accounts import refuse_unlinked_people
from app.services.auction_scope import get_held_task, house_members
from app.services.auction_share_notices import (
    tell_answer,
    tell_changed,
    tell_decision,
    tell_offers,
)
from app.services.auction_task_awards import active_award
from app.services.auction_task_common import lock_task, log, permissions, task_values
from app.services.auction_viewers import refuse_veiled

WAITING, APPROVAL, ACCEPTED, DECLINED, ENDED = (
    "waiting", "approval", "accepted", "declined", "ended",
)  # fmt: skip


# ---- reading -------------------------------------------------------------------------


@dataclass
class Line:
    """One helper: the share in force, and the offer beside it that is not settled."""

    now: TaskAwardShare | None = None
    offer: TaskAwardShare | None = None

    def claim(self) -> int:
        """The part of the points this helper has or may still get. A declined offer is nothing."""
        offered = self.offer.percent if self.offer and self.offer.state != DECLINED else 0
        return max(self.now.percent if self.now else 0, offered)


def lines_of(db: Session, award_ids: Collection[UUID]) -> dict[UUID, dict[UUID, Line]]:
    """The present lines of several awards, by award and by helper, in the order they were asked."""
    found: dict[UUID, dict[UUID, Line]] = {award_id: {} for award_id in award_ids}
    if not found:
        return {}
    for row in db.scalars(
        select(TaskAwardShare)
        .where(TaskAwardShare.award_id.in_(list(found)), TaskAwardShare.state != ENDED)
        .order_by(TaskAwardShare.created_at, TaskAwardShare.id)
        .execution_options(populate_existing=True)
    ):
        line = found[row.award_id].setdefault(row.employee_id, Line())
        if row.state == ACCEPTED:
            line.now = row
        else:
            line.offer = row
    return found


def in_force_for(db: Session, award_ids: Collection[UUID]) -> dict[UUID, dict[UUID, int]]:
    """``in_force`` for several awards in one query."""
    found: dict[UUID, dict[UUID, int]] = {award_id: {} for award_id in award_ids}
    if found:
        for award_id, employee_id, percent in db.execute(
            select(
                TaskAwardShare.award_id, TaskAwardShare.employee_id, TaskAwardShare.percent
            ).where(TaskAwardShare.award_id.in_(list(found)), TaskAwardShare.state == ACCEPTED)
        ):
            found[award_id][employee_id] = percent
    return found


def in_force(db: Session, award_id: UUID) -> dict[UUID, int]:
    """Each helper's percent that would be posted now."""
    return in_force_for(db, [award_id])[award_id]


def unsettled(db: Session, award_id: UUID) -> bool:
    """Something offered is not answered, not approved, or was declined and still stands."""
    return bool(
        db.scalar(
            select(
                exists().where(
                    TaskAwardShare.award_id == award_id,
                    TaskAwardShare.state.in_((WAITING, APPROVAL, DECLINED)),
                )
            )
        )
    )


def handed_in(db: Session, award_id: UUID) -> bool:
    """At least once under this award. From then on its shares are fixed, also while it is returned."""
    return bool(db.scalar(select(exists().where(TaskSubmission.award_id == award_id))))


def waiting_offers(db: Session, employee: Employee, task_id: UUID | None = None) -> int:
    """Shares offered to this person and not answered, on one task or on all of them."""
    query = (
        select(func.count(TaskAwardShare.id))
        .join(TaskAward, TaskAward.id == TaskAwardShare.award_id)
        .join(Task, Task.id == TaskAwardShare.task_id)
        .where(
            TaskAwardShare.company_id == employee.company_id,
            TaskAwardShare.employee_id == employee.id,
            TaskAwardShare.state == WAITING,
            TaskAward.state == "active",
            Task.house_id.is_not(None),
            Task.status == "active",
            Task.stage != DONE,
        )
    )
    if task_id is not None:
        query = query.where(TaskAwardShare.task_id == task_id)
    return db.scalar(query) or 0


def refuse_own_terms(db: Session, admin: AdminUser, task: Task) -> None:
    """Whoever works on a task does not change what it is judged by: its deadline, its metrics and
    its own rules, the acceptance steps among them. The caller holds the task lock."""
    if own_work(db, admin, active_award(db, task.id)):
        raise ApiError(
            "OWN_WORK",
            "You are part of this work, so another manager has to change its deadline, "
            "metrics or rules.",
            403,
        )


def check_terms_reason(db: Session, task: Task, reason: str | None) -> None:
    """Changing what somebody's work is judged by takes a written reason, like its points."""
    if active_award(db, task.id) is not None and not (reason or "").strip():
        raise ApiError(
            "FIELD_REQUIRED",
            "Someone has this work, so write why its deadline, metrics or rules change.",
            422,
            {"field": "reason"},
        )


def own_work(db: Session, admin: AdminUser, award: TaskAward | None) -> bool:
    """This account's person holds the work, or has or is offered a part of its points."""
    if award is None or admin.employee_id is None:
        return False
    if award.employee_id == admin.employee_id:
        return True
    return bool(
        db.scalar(
            select(
                exists().where(
                    TaskAwardShare.award_id == award.id,
                    TaskAwardShare.employee_id == admin.employee_id,
                    TaskAwardShare.state.in_((WAITING, APPROVAL, ACCEPTED)),
                )
            )
        )
    )


def points_for(award: TaskAward, percent: int) -> Decimal:
    """Exactly what a helper with this percent receives, before any bonus."""
    return share_of(with_bonus(award.agreed_points), percent)


# ---- the rules -----------------------------------------------------------------------


def _changed() -> ApiError:
    return ApiError(
        "OFFER_CHANGED", "This offer has changed or was taken back. Refresh to see it as it is now.", 409
    )


def _own_work() -> ApiError:
    return ApiError(
        "OWN_WORK", "You are part of this work, so another manager has to decide this.", 403
    )


def check_room(
    values: Mapping[str, Any], before: Mapping[UUID, int], after: Mapping[UUID, int]
) -> None:
    """The rules may have become stricter since. A change that takes nothing more still passes."""
    most = 100 - values["helpers.keep_percent"]
    if sum(after.values()) > most and sum(after.values()) > sum(before.values()):
        raise ApiError(
            "SHARES_TOO_LARGE",
            f"Helpers can have at most {most}% together. Make one of the shares smaller.",
            422,
            {"most": most},
        )
    limit = values["helpers.max_people"]
    if limit is not None and len(after) > limit and len(after) > len(before):
        raise ApiError(
            "TOO_MANY_HELPERS",
            f"This task can have at most {limit} helpers. Remove someone first.",
            422,
            {"limit": limit},
        )


def _claims(lines: Mapping[UUID, Line]) -> dict[UUID, int]:
    return {person: line.claim() for person, line in lines.items() if line.claim()}


def _check_members(
    db: Session,
    house: AuctionHouse,
    award: TaskAward,
    wanted: Sequence[ShareOffer],
    lines: Mapping[UUID, Line],
) -> dict[UUID, Employee]:
    """The people named. Someone who left the house may keep a share or give some of it up."""
    people = {
        person.id: person
        for person in db.scalars(
            select(Employee).where(
                Employee.company_id == house.company_id,
                Employee.id.in_([share.employee_id for share in wanted]),
            )
        )
    }
    members = set(
        db.scalars(select(Employee.id).where(Employee.id.in_(list(people)), house_members(house)))
    )
    for share in wanted:
        line = lines.get(share.employee_id)
        keeps = line is not None and line.now is not None and share.percent <= line.now.percent
        if share.employee_id == award.employee_id or (
            share.employee_id not in members and not (keeps and share.employee_id in people)
        ):
            raise ApiError(
                "NOT_IN_HOUSE",
                "Choose helpers who take part in this house, other than the person doing the work.",
                422,
                {"employee_id": str(share.employee_id)},
            )
    refuse_unlinked_people(db, house, [one for one in people if one not in lines])
    return people


def _name(db: Session, employee_id: UUID) -> str | None:
    """For the managers' history, which reads the same after the person leaves."""
    return db.scalar(select(Employee.name).where(Employee.id == employee_id))


def _end(row: TaskAwardShare, *, admin: AdminUser | None = None, reason: str | None = None) -> None:
    row.state, row.ended_at = ENDED, datetime.now(UTC)
    if admin is not None:
        row.decided_by_admin_id, row.reason = admin.id, reason


def _settle(db: Session, row: TaskAwardShare, line: Line) -> None:
    """Agreed by everyone who has to. The old share ends first: only one may be in force."""
    if line.now is not None:
        _end(line.now)
        db.flush()
    if row.percent == 0:
        _end(row)
    else:
        row.state = ACCEPTED
    db.flush()


# ---- the person who holds the work ---------------------------------------------------


def _check_open(
    db: Session, employee: Employee, task: Task, award: TaskAward, values: Mapping[str, Any]
) -> None:
    fixed = handed_in(db, award.id)
    if permissions(employee, task, values, waiting=False, handed_in=fixed)["share"]:
        return
    if not values["helpers.allowed"]:
        raise ApiError("HELPERS_OFF", "This house does not allow helpers on this task.", 409)
    raise ApiError(
        "SHARES_LOCKED",
        "This work was handed in, so its shares are fixed. Ask a manager to change them.",
        409,
    )


def _held(db: Session, employee: Employee, task_id: UUID) -> tuple[Task, AuctionHouse, TaskAward]:
    task, house = get_held_task(db, employee, task_id, lock=True)
    award = active_award(db, task.id)
    if award is None:
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    return task, house, award


def offer(db: Session, employee: Employee, task_id: UUID, offers: Sequence[ShareOffer]) -> None:
    """Ask people to help, ask for other terms, or with 0% ask a helper to leave."""
    task, house, award = _held(db, employee, task_id)
    values = task_values(db, task)
    _check_open(db, employee, task, award, values)
    lines = lines_of(db, [award.id])[award.id]
    people = _check_members(db, house, award, offers, lines)
    before = _claims(lines)
    after = dict(before)
    for one in offers:
        now = lines.get(one.employee_id, Line()).now
        if one.percent == 0 and now is None:
            raise ApiError(
                "SHARE_PERCENT", "Give this person at least 1%.", 422,
                {"employee_id": str(one.employee_id)},
            )
        if now is not None and one.percent == now.percent and (one.job or None) == now.job:
            raise ApiError(
                "SHARE_SAME", "This person already has exactly this share. Change it first.", 422,
                {"employee_id": str(one.employee_id)},
            )
        after[one.employee_id] = max(one.percent, now.percent if now else 0)
    check_room(values, before, after)

    for one in offers:
        line = lines.get(one.employee_id)
        if line is not None and line.offer is not None:
            _end(line.offer)
    db.flush()  # before the inserts: a person has one offer at a time
    made = []
    for one in offers:
        line = lines.get(one.employee_id, Line())
        smaller = line.now is not None and one.percent < line.now.percent
        asks = values["helpers.must_accept"] or smaller
        row = TaskAwardShare(
            company_id=task.company_id,
            task_id=task.id,
            award_id=award.id,
            employee_id=one.employee_id,
            percent=one.percent,
            job=one.job or None,
            state=WAITING if asks or not values["helpers.manager_approves"] else APPROVAL,
        )
        db.add(row)
        db.flush()
        if not asks and row.state == WAITING:
            _settle(db, row, line)
        made.append((people[one.employee_id], row, line.now is not None))
        log(
            db, employee, task, "share_offered",
            {
                "employee_id": str(one.employee_id),
                "employee": people[one.employee_id].name,
                "percent": one.percent,
            },
        )
    tell_offers(
        db, employee, task, house, values["notifications.share_offered"],
        [(person, row, points_for(award, row.percent), had) for person, row, had in made],
    )
    db.flush()


def take_back(db: Session, employee: Employee, task_id: UUID, helper_id: UUID) -> None:
    """Also when the rules allow no new offers any more: an open one would block handing in."""
    task, _house, award = _held(db, employee, task_id)
    if task.execution_mode:
        raise ApiError("PLAN_LOCKED", "Ask the manager to review pending roles.", 409)
    line = lines_of(db, [award.id])[award.id].get(helper_id)
    if line is None or line.offer is None:
        raise ApiError("SHARE_NOT_FOUND", "There is no open offer to this person.", 404)
    _end(line.offer)
    log(
        db, employee, task, "share_taken_back",
        {
            "employee_id": str(helper_id),
            "employee": _name(db, helper_id),
            "percent": line.offer.percent,
        },
    )
    db.flush()


# ---- the helper ----------------------------------------------------------------------


def _my_offer(
    db: Session, employee: Employee, task_id: UUID, share_id: UUID
) -> tuple[Task, AuctionHouse, TaskAward, TaskAwardShare, Line]:
    """The offer on this person's screen, locked. One answer for every way it can be gone."""
    mine = (
        TaskAwardShare.id == share_id,
        TaskAwardShare.task_id == task_id,
        TaskAwardShare.employee_id == employee.id,
        TaskAwardShare.company_id == employee.company_id,
    )
    # Before the lock, so nobody can hold up a task they have nothing to do with.
    if db.scalar(select(TaskAwardShare.id).where(*mine)) is None:
        raise _changed()
    db.execute(select(Task.id).where(Task.id == task_id).with_for_update())
    found = (
        db.execute(
            select(Task, AuctionHouse)
            .join(AuctionHouse, AuctionHouse.id == Task.house_id)
            .where(
                Task.id == task_id,
                Task.company_id == employee.company_id,
                Task.status == "active",
                Task.stage != DONE,
            )
            .execution_options(populate_existing=True)
        )
        .unique()
        .one_or_none()
    )
    if found is None:
        raise _changed()
    task, house = found
    db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house.id).with_for_update())
    award = active_award(db, task.id)
    line = lines_of(db, [award.id])[award.id].get(employee.id) if award is not None else None
    if (
        award is None
        or line is None
        or line.offer is None
        or line.offer.id != share_id
        or line.offer.state != WAITING
    ):
        raise _changed()
    return task, house, award, line.offer, line


def accept(db: Session, employee: Employee, task_id: UUID, body: AcceptShare) -> None:
    task, house, award, row, line = _my_offer(db, employee, task_id, body.share_id)
    points = points_for(award, row.percent)
    if body.points != points:
        raise _changed()
    more = line.now is None or row.percent > line.now.percent
    if more and not db.scalar(
        select(Employee.id).where(Employee.id == employee.id, house_members(house))
    ):
        raise ApiError(
            "NOT_IN_HOUSE", "You no longer take part in this house, so you cannot accept this.", 409
        )
    if more:
        refuse_unlinked_people(db, house, [employee.id])
    values = task_values(db, task)
    row.answered_at = datetime.now(UTC)
    if values["helpers.manager_approves"] and (
        not award.lead_job or (award.lead_confirmed and row.decided_by_admin_id is None)
    ):
        row.state = APPROVAL
    else:
        _settle(db, row, line)
    log(db, employee, task, "share_accepted", {"percent": row.percent})
    tell_answer(
        db, employee, task, house, award, values["notifications.share_answered"], row, points,
        accepted=True,
    )
    db.flush()


def decline(db: Session, employee: Employee, task_id: UUID, body: DeclineShare) -> None:
    """A share in force stays as it is."""
    task, house, award, row, _line = _my_offer(db, employee, task_id, body.share_id)
    row.state, row.answered_at, row.reason = DECLINED, datetime.now(UTC), body.reason or None
    log(db, employee, task, "share_declined", {"percent": row.percent})
    tell_answer(
        db, employee, task, house, award,
        task_values(db, task)["notifications.share_answered"], row,
        points_for(award, row.percent), accepted=False,
    )
    db.flush()


# ---- the manager ---------------------------------------------------------------------


def _managed(
    db: Session, admin: AdminUser, task_id: UUID
) -> tuple[Task, AuctionHouse, TaskAward]:
    task, house = lock_task(db, admin, task_id)
    award = active_award(db, task.id)
    if award is None:
        raise ApiError("NO_HOLDER", "Nobody has this work yet, so there is nothing to share.", 409)
    if own_work(db, admin, award):
        raise _own_work()
    refuse_veiled(db, admin, task)
    if award.posted_at is not None or task.stage == DONE:
        raise ApiError(
            "POINTS_POSTED", "The points were already posted, so the shares can no longer change.", 409
        )
    return task, house, award


def decide(
    db: Session, admin: AdminUser, task_id: UUID, share_id: UUID, body: DecideShare
) -> None:
    """Approve or refuse what a helper agreed to, in a house whose managers approve helpers."""
    task, house, award = _managed(db, admin, task_id)
    line = next(
        (
            line
            for line in lines_of(db, [award.id])[award.id].values()
            if line.offer is not None and line.offer.id == share_id
        ),
        None,
    )
    if line is None or line.offer is None:
        raise ApiError("SHARE_NOT_FOUND", "This share was not found. Refresh and try again.", 404)
    row = line.offer
    if row.state != APPROVAL:
        raise _changed()
    row.decided_by_admin_id = admin.id
    if body.approve:
        _settle(db, row, line)
    else:
        row.state, row.reason = DECLINED, body.reason or None
    log(
        db, admin, task, "share_approved" if body.approve else "share_refused",
        {
            "employee_id": str(row.employee_id),
            "employee": _name(db, row.employee_id),
            "percent": row.percent,
        }
        | ({"reason": body.reason} if body.reason else {}),
    )
    tell_decision(
        db, admin, task, house, award, row, points_for(award, row.percent),
        task_values(db, task)["notifications.share_answered"], approved=body.approve,
    )
    db.flush()


def set_shares(db: Session, admin: AdminUser, task_id: UUID, body: SetShares) -> None:
    """The whole list as it will be, in force at once, and nothing left open."""
    task, house, award = _managed(db, admin, task_id)
    if task.execution_mode and not award.lead_job:
        raise ApiError("SOLO_ONLY", "This task was agreed as solo work.", 409)
    if admin.employee_id in {share.employee_id for share in body.shares}:
        raise _own_work()
    lines = lines_of(db, [award.id])[award.id]
    people = _check_members(db, house, award, body.shares, lines)
    # Compared with nothing: a manager can always make the whole list fit the rules of today.
    check_room(
        task_values(db, task), {}, {share.employee_id: share.percent for share in body.shares}
    )
    wanted = {share.employee_id: share for share in body.shares}
    if award.lead_job:
        if handed_in(db, award.id) or not wanted or any(not (v.job or "").strip() for v in wanted.values()):
            raise ApiError("TEAM_REQUIRED", "Before hand-in, list the team and each role.", 409)
        for key, line in lines.items():
            if line.now and (key not in wanted or (wanted[key].percent, wanted[key].job) != (line.now.percent, line.now.job)):
                raise ApiError("PLAN_LOCKED", "Keep agreed roles and percentages unchanged.", 409)
    kept, affected = set(), set()
    for person_id, line in lines.items():
        share = wanted.get(person_id)
        if line.now is not None:
            if share and (share.percent, share.job or None) == (line.now.percent, line.now.job):
                kept.add(person_id)
            else:
                _end(line.now, admin=admin, reason=body.reason)
                affected.add(person_id)
        if line.offer is not None:
            if line.offer.state != DECLINED:
                affected.add(person_id)
            _end(line.offer, admin=admin, reason=body.reason)
    if wanted.keys() == kept and not affected and not any(line.offer for line in lines.values()):
        return  # the list is as it was
    db.flush()  # before the inserts: a person has one share in force
    now = datetime.now(UTC)
    for person_id in wanted.keys() - kept:
        affected.add(person_id)
        db.add(
            TaskAwardShare(
                company_id=task.company_id,
                task_id=task.id,
                award_id=award.id,
                employee_id=person_id,
                percent=wanted[person_id].percent,
                job=wanted[person_id].job or None,
                state=WAITING if award.lead_job else ACCEPTED,
                reason=body.reason,
                answered_at=None if award.lead_job else now,
                decided_by_admin_id=admin.id,
            )
        )
    db.flush()
    log(
        db, admin, task, "shares_changed",
        {
            "reason": body.reason,
            "shares": [
                {"employee": people[share.employee_id].name, "percent": share.percent}
                for share in body.shares
            ],
        },
    )
    if award.lead_job:
        from app.services.auction_task_notices import tell_many
        tell_many(db, task, kind="house_share_offered", key=f"{award.id}-{now.isoformat()}",
                  employee_ids=wanted.keys() - kept, title=("New role", "دور جديد"),
                  message=("Review your role and share in My work.", "راجع دورك وحصتك في مهامي."))
        db.flush()
        return
    forces = in_force(db, award.id)
    parts = split(with_bonus(award.agreed_points), award.employee_id, forces)
    tell_changed(db, admin, task, award, forces, parts, affected, changed_by_manager=True)
    db.flush()


# ---- when the award itself changes ---------------------------------------------------


def end_all(db: Session, award: TaskAward) -> list[UUID]:
    """End every share and offer. Returns the people who had one, so the caller can tell them."""
    found = []
    for person_id, line in lines_of(db, [award.id])[award.id].items():
        if line.now is not None or (line.offer is not None and line.offer.state != DECLINED):
            found.append(person_id)
        for row in (line.now, line.offer):
            if row is not None:
                _end(row)
    db.flush()
    return found


def move_to_award(
    db: Session, admin: AdminUser, task: Task, old: TaskAward, new: TaskAward
) -> None:
    """The same person, other agreed points: every share follows, and each helper hears the figure."""
    db.execute(
        update(TaskAwardShare).where(TaskAwardShare.award_id == old.id).values(award_id=new.id)
    )
    forces = in_force(db, new.id)
    parts = split(with_bonus(new.agreed_points), new.employee_id, forces)
    tell_changed(db, admin, task, new, forces, parts, forces, changed_by_manager=False)
    db.flush()
