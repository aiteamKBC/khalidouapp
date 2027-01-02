"""Auctions as an employee sees them, and that employee's own bid (spec 023, M2).

Bids are sealed. Every query here on what a bid says filters by the reader's ``employee_id``. The
only thing read from other people's bids is how many there are. Answers are written out field by
field, and no refusal says that anybody else sent a bid.
"""

from collections.abc import Collection, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session, aliased

from app.core.exceptions import ApiError
from app.models import (
    AuctionHouse,
    Employee,
    HouseBid,
    HouseBidFile,
    HouseBidPart,
    HouseStrike,
    Task,
    TaskAttachment,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskBidReader,
    TaskChecklistItem,
)
from app.schemas.auction_houses import SendBid
from app.services import (
    auction_houses,
    auction_plans,
    auction_request_common,
    auction_reviews,
    auction_settings,
    auction_shares,
)
from app.services.activity_timeline import local_today
from app.services.auction_bans import banned
from app.services.auction_families import routines_of
from app.services.auction_files import (
    BID_FILES,
    MAX_FILE_MB,
    TASK_FILES,
    StoredFile,
    Upload,
    private_file,
    store_bid_file,
)
from app.services.auction_labels import house_name
from app.services.auction_lot_bids import (
    SENT,
    WITHDRAWN,
    check_dates,
    check_field,
    check_price,
    iso,
    lot as show_lot,
    offered,
    own_bid,
    own_lines,
    parts_for_bidders,
    price_form,
    total,
)
from app.services.auction_round_common import OPEN, invited, is_open, shown_state
from app.services.auction_routine_views import my_versions
from app.services.auction_scope import member_house, works_on
from app.services.auction_task_common import badge, task_values
from app.services.auction_task_views import metric_scores

MAX_OPEN = 200
MAX_PAST = 50
MAX_FILES_SHOWN = 200


# ---- which auctions ------------------------------------------------------------------


def _bid_in(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``TaskAuction``: this person sent a bid in the round."""
    return (
        exists()
        .where(HouseBid.auction_id == TaskAuction.id, HouseBid.employee_id == employee.id)
        .correlate(TaskAuction)
    )


def _withdrew(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``TaskAuction``: this person withdrew from any round of its task."""
    return (
        exists()
        .where(
            HouseBid.task_id == TaskAuction.task_id,
            HouseBid.employee_id == employee.id,
            HouseBid.state == WITHDRAWN,
        )
        .correlate(TaskAuction)
    )


def _may_see(db: Session, employee: Employee, now: datetime) -> ColumnElement[bool]:
    """The audience while the round is open, and always the people who bid in it."""
    return or_(_bid_in(employee), and_(is_open(now), invited(db, employee)))


def _find(
    db: Session, employee: Employee, task_id: UUID, condition: ColumnElement[bool]
) -> tuple[TaskAuction, Task, AuctionHouse] | None:
    """The latest round of a task that meets ``condition``."""
    row = (
        db.execute(
            select(TaskAuction, Task, AuctionHouse)
            .join(Task, Task.id == TaskAuction.task_id)
            .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
            .where(
                TaskAuction.task_id == task_id,
                TaskAuction.company_id == employee.company_id,
                condition,
            )
            .order_by(TaskAuction.opens_at.desc())
            .limit(1)
            .execution_options(populate_existing=True)
        )
        .unique()
        .first()
    )
    return (row[0], row[1], row[2]) if row is not None else None


def _get(
    db: Session, employee: Employee, task_id: UUID, condition: ColumnElement[bool]
) -> tuple[TaskAuction, Task, AuctionHouse]:
    found = _find(db, employee, task_id, condition)
    if found is None:
        # One answer for "no such auction", "not for you" and "over", so nothing can be probed.
        raise ApiError("AUCTION_NOT_FOUND", "This auction is not available to you.", 404)
    return found


def _lock(db: Session, employee: Employee, task_id: UUID, house_id: UUID) -> None:
    """The same two locks, in the same order, as every manager's write."""
    db.execute(
        select(Task.id)
        .where(
            Task.id == task_id,
            Task.company_id == employee.company_id,
            Task.house_id == house_id,
        )
        .with_for_update()
    )
    db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house_id).with_for_update())


# ---- bids ----------------------------------------------------------------------------


def _own_bids(db: Session, employee: Employee, task_ids: Collection[UUID]) -> Sequence[HouseBid]:
    if not task_ids:
        return []
    return db.scalars(
        select(HouseBid)
        .where(HouseBid.employee_id == employee.id, HouseBid.task_id.in_(task_ids))
        .execution_options(populate_existing=True)
    ).all()


def _bidder_counts(db: Session, auction_ids: Collection[UUID]) -> dict[UUID, int]:
    """How many people compete. Bids that won or lost still count once the round is over."""
    if not auction_ids:
        return {}
    return {
        auction_id: count
        for auction_id, count in db.execute(
            select(HouseBid.auction_id, func.count())
            .where(HouseBid.auction_id.in_(auction_ids), HouseBid.state != WITHDRAWN)
            .group_by(HouseBid.auction_id)
        )
    }


# ---- answers -------------------------------------------------------------------------


def _rows(db: Session, employee: Employee, *where: ColumnElement[bool]):
    """Only the task columns a lot shows."""
    return (
        select(TaskAuction, Task.name, Task.priority, Task.labels, Task.deadline, Task.deadline_time, Task.deliverable)
        .join(Task, Task.id == TaskAuction.task_id)
        .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
        .where(TaskAuction.company_id == employee.company_id, *where)
    )


def auctions(db: Session, employee: Employee) -> dict[str, Any]:
    now = datetime.now(UTC)
    open_rows = db.execute(
        _rows(db, employee, is_open(now), _may_see(db, employee, now))
        .order_by(TaskAuction.closes_at, TaskAuction.id)
        .limit(MAX_OPEN)
    ).all()
    newer = aliased(TaskAuction)
    bid_later = (
        exists()
        .where(
            newer.task_id == TaskAuction.task_id,
            newer.opens_at > TaskAuction.opens_at,
            HouseBid.auction_id == newer.id,
            HouseBid.employee_id == employee.id,
        )
        .correlate(TaskAuction)
    )
    # One lot per task: the latest round this person may open.
    past_rows = db.execute(
        _rows(
            db,
            employee,
            ~is_open(now),
            _bid_in(employee),
            ~bid_later,
            TaskAuction.task_id.not_in([row.TaskAuction.task_id for row in open_rows]),
        )
        .order_by(func.coalesce(TaskAuction.ended_at, TaskAuction.closes_at).desc(), TaskAuction.id)
        .limit(MAX_PAST)
    ).all()
    rounds = [row.TaskAuction for row in [*open_rows, *past_rows]]
    houses = sorted(
        db.scalars(
            select(AuctionHouse).where(
                AuctionHouse.company_id == employee.company_id,
                or_(
                    member_house(employee),
                    AuctionHouse.id.in_({round_.house_id for round_ in rounds}),
                ),
            )
        ).all(),
        key=lambda house: house_name(house).casefold(),
    )
    badges = auction_houses.badges(db, houses)
    values = auction_settings.values_for_tasks(
        db, employee.company_id, {round_.task_id: round_.house_id for round_ in rounds}
    )
    bidders = _bidder_counts(db, [round_.id for round_ in rounds])
    own: dict[UUID, list[HouseBid]] = {}
    for bid in _own_bids(db, employee, {round_.task_id for round_ in rounds}):
        own.setdefault(bid.task_id, []).append(bid)
    lines = own_lines(db, employee, [bid for bids in own.values() for bid in bids])
    offers = offered(db, rounds)
    is_banned = bool(banned(db, [employee.id]))
    routines = routines_of(db, employee.company_id, {round_.task_id for round_ in rounds})

    def lots(rows: Sequence[Any]) -> list[dict[str, Any]]:
        return [
            show_lot(
                row.TaskAuction,
                row,
                offer=offers[row.TaskAuction.id],
                house=badges[row.TaskAuction.house_id],
                values=values[row.TaskAuction.task_id],
                own=own.get(row.TaskAuction.task_id, []),
                lines=lines,
                bidders=bidders.get(row.TaskAuction.id, 0),
                now=now,
                routine=routines.get(row.TaskAuction.task_id),
                banned=is_banned,
            )
            for row in rows
        ]

    return {
        "houses": [badge(badges[house.id]) for house in houses],
        "open": lots(open_rows),
        "past": lots(past_rows),
        "server_time": now.isoformat(),
    }


def waiting_count(db: Session, employee: Employee) -> int:
    """Auctions open for this person that they can still bid on."""
    if banned(db, [employee.id]):
        return 0
    return (
        db.scalar(
            select(func.count(TaskAuction.id))
            .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
            .where(
                TaskAuction.company_id == employee.company_id,
                is_open(datetime.now(UTC)),
                invited(db, employee),
                ~_bid_in(employee),
                ~_withdrew(employee),
            )
        )
        or 0
    )


def _files_for_bidders(round_: TaskAuction) -> ColumnElement[bool]:
    """What the managers attached before the round ended. A winner's own files would show who won."""
    conditions = [
        TaskAttachment.task_id == round_.task_id,
        TaskAttachment.company_id == round_.company_id,
        TaskAttachment.uploader_admin_user_id.is_not(None),
    ]
    if round_.ended_at is not None:
        conditions.append(TaskAttachment.created_at <= round_.ended_at)
    return and_(*conditions)


def _steps_for_bidders(round_: TaskAuction) -> ColumnElement[bool]:
    conditions = [
        TaskChecklistItem.task_id == round_.task_id,
        TaskChecklistItem.created_by_employee_id.is_(None),
    ]
    if round_.ended_at is not None:
        conditions.append(TaskChecklistItem.created_at <= round_.ended_at)
    return and_(*conditions)


def detail(db: Session, employee: Employee, task_id: UUID) -> dict[str, Any]:
    now = datetime.now(UTC)
    round_, task, house = _get(db, employee, task_id, _may_see(db, employee, now))
    values = task_values(db, task)
    own = _own_bids(db, employee, [task.id])
    mine = next((bid for bid in own if bid.auction_id == round_.id), None)
    lines = own_lines(db, employee, own)
    offer = offered(db, [round_])[round_.id]
    lot = show_lot(
        round_,
        task,
        offer=offer,
        house=auction_houses.badges(db, [house])[house.id],
        values=values,
        own=own,
        lines=lines,
        bidders=_bidder_counts(db, [round_.id]).get(round_.id, 0),
        now=now,
        routine=routines_of(db, employee.company_id, [task.id]).get(task.id),
        banned=bool(banned(db, [employee.id])),
    )
    files = db.scalars(
        select(TaskAttachment)
        .where(_files_for_bidders(round_))
        .order_by(TaskAttachment.created_at.desc())
        .limit(MAX_FILES_SHOWN)
    ).all()
    steps = db.scalars(
        select(TaskChecklistItem.title)
        .where(_steps_for_bidders(round_))
        .order_by(TaskChecklistItem.position, TaskChecklistItem.created_at)
    ).all()
    return {
        **lot,
        **({"min_points": lot["min_points"] or 1, "max_points": lot["max_points"] or 100}
           if task.execution_mode else {}),
        **auction_plans.for_employee(db, task, round_, employee, mine, values),
        "description": task.description,
        "start_date": iso(task.start_date),
        "estimated_minutes": task.estimated_minutes,
        "metrics": metric_scores(db, task, values),
        "checklist": list(steps),
        "parts": parts_for_bidders(round_, offer),
        "attachments": [
            {
                "id": str(file.id),
                "file_name": file.file_name,
                "content_type": file.content_type,
                "size_bytes": file.size_bytes,
            }
            for file in files
        ],
        "form": {
            **price_form(round_, values),
            **({"points_step": 1} if task.execution_mode else {}),
            "deadline": values["bid_form.deadline"] if lot["negotiable"] else "off",
            "text": values["bid_form.text"],
            "link": values["bid_form.link"],
            "files": values["bid_form.files"],
            "max_files": values["bid_form.max_files"],
            "max_file_mb": min(values["bid_form.max_file_mb"], MAX_FILE_MB),
        },
        "bid": own_bid(db, employee, mine, lines),
        "my_versions": my_versions(db, employee, task.id),
        "can_withdraw": lot["state"] == OPEN
        and mine is not None
        and mine.state == SENT
        and values["auction.allow_withdrawal"],
        "withdrew_before": any(
            bid.state == WITHDRAWN and bid.auction_id != round_.id for bid in own
        ),
        "me": auction_houses.people(db, employee.company_id, employee_ids=[employee.id])[
            "employee", employee.id
        ],
        "server_time": now.isoformat(),
    }


def place(db: Session, employee: Employee, task_id: UUID) -> dict[str, str | None]:
    """Which screen shows this task to this person now. What waits for their answer comes first."""
    if auction_shares.waiting_offers(db, employee, task_id):
        return {"view": "offer"}
    if auction_reviews.may_review(db, employee, task_id):
        return {"view": "review"}
    if db.scalar(select(Task.id).where(Task.id == task_id, works_on(employee))) is not None:
        return {"view": "work"}
    if auction_request_common.own_unagreed(db, employee, task_id):
        return {"view": "request"}
    now = datetime.now(UTC)
    found = _find(db, employee, task_id, _may_see(db, employee, now))
    if (found is None or shown_state(found[0], now) != OPEN) and _went_wrong(db, employee, task_id):
        return {"view": "points"}  # where their strikes are
    return {"view": "auction" if found is not None else None}


def _went_wrong(db: Session, employee: Employee, task_id: UUID) -> bool:
    """This task was taken back while this person did it or helped, or they have a strike for it."""
    return bool(
        db.scalar(
            select(
                or_(
                    exists().where(
                        TaskAward.task_id == task_id,
                        TaskAward.employee_id == employee.id,
                        TaskAward.failed_at.is_not(None),
                    ),
                    exists().where(
                        TaskAwardShare.task_id == task_id,
                        TaskAwardShare.employee_id == employee.id,
                        TaskAwardShare.state == "ended",
                        TaskAward.id == TaskAwardShare.award_id,
                        TaskAward.failed_at.is_not(None),
                    ),
                    exists().where(
                        HouseStrike.task_id == task_id, HouseStrike.employee_id == employee.id
                    ),
                )
            )
        )
    )


# ---- files ---------------------------------------------------------------------------


def _file_missing() -> ApiError:
    return ApiError("ATTACHMENT_NOT_FOUND", "This file was not found.", 404)


def task_file(
    db: Session, employee: Employee, task_id: UUID, attachment_id: UUID
) -> tuple[Path, TaskAttachment]:
    round_, _task, _house = _get(db, employee, task_id, _may_see(db, employee, datetime.now(UTC)))
    row = db.scalar(
        select(TaskAttachment).where(TaskAttachment.id == attachment_id, _files_for_bidders(round_))
    )
    if row is None:
        raise _file_missing()
    return private_file(TASK_FILES, row.storage_path), row


def own_file(
    db: Session, employee: Employee, task_id: UUID, file_id: UUID
) -> tuple[Path, HouseBidFile]:
    row = db.scalar(
        select(HouseBidFile)
        .join(HouseBid, HouseBid.id == HouseBidFile.bid_id)
        .where(
            HouseBidFile.id == file_id,
            HouseBid.task_id == task_id,
            HouseBid.employee_id == employee.id,
        )
    )
    if row is None:
        raise _file_missing()
    return private_file(BID_FILES, row.storage_path), row


# ---- sending and withdrawing ---------------------------------------------------------


def _check_bid(
    db: Session,
    employee: Employee,
    task_id: UUID,
    body: SendBid,
    file_count: int,
) -> tuple[TaskAuction, Task, AuctionHouse, dict[str, Any]]:
    if db.scalar(
        select(TaskBidReader.id).where(
            TaskBidReader.task_id == task_id, TaskBidReader.employee_id == employee.id
        )
    ):
        raise ApiError(
            "BIDS_READ", "You read the bids on this task, so you can no longer bid on it.", 409
        )
    # A person who was invited but came too late is told that it closed, not that it never existed.
    round_, task, house = _get(
        db, employee, task_id, or_(_bid_in(employee), invited(db, employee))
    )
    if banned(db, [employee.id]):
        raise ApiError(
            "BANNED",
            "You cannot bid at the moment: you have reached the limit of strikes. "
            "An admin can lift this.",
            403,
        )
    now = datetime.now(UTC)
    if shown_state(round_, now) != OPEN:
        raise ApiError("AUCTION_CLOSED", "This auction has closed, so it takes no more bids.", 409)
    own = _own_bids(db, employee, [task.id])
    if any(bid.state == WITHDRAWN for bid in own):
        raise ApiError(
            "BID_WITHDRAWN", "You withdrew your bid on this task, so you cannot bid on it again.", 409
        )
    if any(bid.auction_id == round_.id for bid in own):
        raise _already_bid()
    values = task_values(db, task)
    offer = offered(db, [round_])[round_.id]
    check_price(round_, offer, body, values)
    check_dates(round_, task, offer, body, values, local_today(employee.timezone, now))
    check_field(bool(body.proposal), "proposal", values["bid_form.text"], "bid_form.text")
    check_field(bool(body.link), "link", values["bid_form.link"], "bid_form.link")
    check_field(file_count > 0, "files", values["bid_form.files"], "bid_form.files")
    if file_count > values["bid_form.max_files"]:
        limit = values["bid_form.max_files"]
        raise ApiError(
            "TOO_MANY_FILES", f"A bid can carry up to {limit} files. Remove some.", 422,
            {"field": "files", "limit": limit},
        )
    return round_, task, house, values


def _already_bid() -> ApiError:
    return ApiError("ALREADY_BID", "You have already sent your bid. It is final.", 409)


def send(
    db: Session,
    employee: Employee,
    task_id: UUID,
    body: SendBid,
    uploads: Sequence[Upload],
    written: list[Path],
) -> None:
    """One final bid with its files. ``written`` collects the files to remove if this fails.

    Checked twice: first without a lock, so the files can be written while nobody waits, then
    again with the task locked, which is the check that counts.
    """
    _round, task, house, values = _check_bid(db, employee, task_id, body, len(uploads))
    stored = [
        store_bid_file(
            employee.company_id,
            task.id,
            upload,
            max_mb=values["bid_form.max_file_mb"],
            written=written,
        )
        for upload in uploads
    ]
    _lock(db, employee, task_id, house.id)
    round_, task, _house, _values = _check_bid(db, employee, task_id, body, len(uploads))
    auction_plans.validate_bid(db, task, _house, round_, body.points, employee, body.crew, _values)
    bid = _save_bid(db, employee, round_, body, stored)
    auction_plans.submit(db, task, _house, bid, employee, body.crew)


def _save_bid(
    db: Session,
    employee: Employee,
    round_: TaskAuction,
    body: SendBid,
    stored: Sequence[StoredFile],
) -> HouseBid:
    lines = body.parts or []
    dated = body.proposed_deadline or any(line.proposed_deadline for line in lines)
    bid = HouseBid(
        company_id=employee.company_id,
        auction_id=round_.id,
        task_id=round_.task_id,
        employee_id=employee.id,
        points=total(body),
        units=body.units,
        unit_points=body.unit_points,
        take_fewer=body.take_fewer,
        proposed_deadline=body.proposed_deadline,
        deadline_reason=(body.deadline_reason or None) if dated else None,
        proposal=body.proposal or None,
        link=body.link,
        state=SENT,
        sent_at=datetime.now(UTC),
    )
    # A database error carries the bid's values, and an unexpected error is logged whole. So
    # none leaves here: ``from None`` keeps it out of the traceback too.
    try:
        with db.begin_nested():
            db.add(bid)
            db.flush()
            db.add_all(
                HouseBidFile(
                    company_id=employee.company_id,
                    bid_id=bid.id,
                    file_name=file.file_name,
                    content_type=file.content_type,
                    size_bytes=file.size_bytes,
                    storage_path=file.storage_path,
                )
                for file in stored
            )
            db.add_all(
                HouseBidPart(
                    company_id=employee.company_id,
                    bid_id=bid.id,
                    part_id=line.part_id,
                    points=line.points,
                    proposed_deadline=line.proposed_deadline,
                )
                for line in lines
            )
            db.flush()
    except IntegrityError:
        raise _already_bid() from None
    except DBAPIError:
        raise ApiError(
            "BID_NOT_SAVED", "Your bid was not sent. Please try again.", 503
        ) from None
    return bid


def invitees(db: Session, employee: Employee, task_id: UUID, search: str):
    rnd, task, house = _get(db, employee, task_id, invited(db, employee))
    if task.execution_mode not in ("team", "either"):
        raise ApiError("TEAM_NOT_ALLOWED", "No team bids on this task.", 409)
    return auction_plans.options(db, rnd, house, employee, search)


def replace_invitation(
    db: Session, employee: Employee, task_id: UUID, invitation_id: UUID, replacement: UUID | None
):
    _, _, house = _get(db, employee, task_id, invited(db, employee))
    _lock(db, employee, task_id, house.id)
    rnd, task, house = _get(db, employee, task_id, invited(db, employee))
    auction_plans.replace_invitation(db, employee, task, house, rnd, invitation_id, replacement)


def respond(db: Session, employee: Employee, task_id: UUID, invitation_id: UUID, accept: bool):
    _, _, house = _get(db, employee, task_id, invited(db, employee))
    _lock(db, employee, task_id, house.id)
    rnd, task, house = _get(db, employee, task_id, invited(db, employee))
    auction_plans.reply(db, employee, task, house, rnd, invitation_id, accept)


def withdraw(db: Session, employee: Employee, task_id: UUID) -> None:
    """All of it, and final: the bid keeps its row, so this person cannot bid on the task again."""
    _round, _task, house = _get(db, employee, task_id, _may_see(db, employee, datetime.now(UTC)))
    _lock(db, employee, task_id, house.id)
    now = datetime.now(UTC)
    round_, task, _house = _get(db, employee, task_id, _may_see(db, employee, now))
    if shown_state(round_, now) != OPEN:
        raise ApiError(
            "AUCTION_CLOSED", "This auction has closed, so your bid can no longer be withdrawn.", 409
        )
    bid = next(
        (bid for bid in _own_bids(db, employee, [task.id]) if bid.auction_id == round_.id), None
    )
    if bid is None or bid.state != SENT:
        raise ApiError("NOT_BID", "You have no bid to withdraw here.", 409)
    if not task_values(db, task)["auction.allow_withdrawal"]:
        raise ApiError("WITHDRAWAL_OFF", "Bids in this auction are final.", 409)
    bid.state, bid.withdrawn_at = WITHDRAWN, now
    if bid.lead_job:
        from app.services.auction_task_notices import tell_many

        tell_many(
            db, task, kind="house_bid_reply", key=f"withdrawn:{bid.id}",
            employee_ids=auction_plans.concluded_members(db, [bid]),
            title=("Team bid withdrawn", "تم سحب عرض الفريق"),
            message=("The lead withdrew the bid. You are no longer committed to it.",
                     "سحب المسؤول العرض. انتهى ارتباطك به."),
        )
    db.flush()
