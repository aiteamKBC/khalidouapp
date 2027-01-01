"""What a bidder is shown of an auction, and the checks on the price and date they send.

Used by ``auction_bids``, which finds the round. Bids are sealed: a query here on what a bid says
filters by the reader's ``employee_id``, and what a round offers is read from its fixed terms,
never from what is left. No refusal here depends on another person's bid.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.catalogue import BY_KEY
from app.domain.auction_houses.lots import BULK, MAX_TOTAL, SPLIT, UNIT_STEP, worth
from app.models import (
    AuctionPart,
    Employee,
    HouseBid,
    HouseBidFile,
    HouseBidPart,
    Task,
    TaskAuction,
    TaskLot,
)
from app.schemas.auction_houses import SendBid
from app.services.auction_lot_terms import too_large
from app.services.auction_round_common import OPEN, in_utc, pointing_at, shown_state
from app.services.auction_task_common import badge, number
from app.services.auction_task_rules import POINT_STEPS, check_points

SENT, WITHDRAWN, WON = "sent", "withdrawn", "won"


# ---- what a round offers -------------------------------------------------------------


@dataclass(frozen=True)
class Offered:
    """The terms of a round that are not on its own row."""

    parts: Sequence[AuctionPart] = ()
    unit: Mapping[str, str] | None = None


def offered(db: Session, rounds: Collection[TaskAuction]) -> dict[UUID, Offered]:
    """By round id."""
    parts: dict[UUID, list[AuctionPart]] = {}
    split = [round_.id for round_ in rounds if round_.kind == SPLIT]
    if split:
        for part in db.scalars(
            select(AuctionPart)
            .where(AuctionPart.auction_id.in_(split))
            .order_by(AuctionPart.auction_id, AuctionPart.position)
        ):
            parts.setdefault(part.auction_id, []).append(part)
    units: dict[UUID, Mapping[str, str]] = {}
    bulk = {round_.task_id for round_ in rounds if round_.kind == BULK}
    if bulk:
        units = {
            task_id: {"en": unit_en or "", "ar": unit_ar or ""}
            for task_id, unit_en, unit_ar in db.execute(
                select(TaskLot.task_id, TaskLot.unit_en, TaskLot.unit_ar).where(
                    TaskLot.task_id.in_(bulk)
                )
            )
            if unit_en or unit_ar
        }
    return {
        round_.id: Offered(
            parts=parts.get(round_.id, ()),
            unit=units.get(round_.task_id) if round_.kind == BULK else None,
        )
        for round_ in rounds
    }


def _total(points: Sequence[Decimal | None]) -> Decimal | None:
    """None when any part has no limit: then the whole has none either."""
    known = [one for one in points if one is not None]
    return sum(known, Decimal(0)) if len(known) == len(points) else None


def _range(round_: TaskAuction, offer: Offered) -> tuple[Decimal | None, Decimal | None]:
    if round_.kind != SPLIT:
        return round_.min_points, round_.max_points
    return (
        _total([part.min_points for part in offer.parts]),
        _total([part.max_points for part in offer.parts]),
    )


def _negotiable(round_: TaskAuction, offer: Offered) -> bool:
    """There is nothing to negotiate once a manager has removed the only deadline."""
    return round_.negotiable and (
        round_.deadline is not None or any(part.deadline for part in offer.parts)
    )


# ---- the reader's own bid ------------------------------------------------------------


def own_lines(
    db: Session, employee: Employee, bids: Collection[HouseBid]
) -> dict[UUID, list[HouseBidPart]]:
    """The parts this person priced, by bid id. A bid without parts is not in it."""
    lines: dict[UUID, list[HouseBidPart]] = {}
    if bids:
        for line in db.scalars(
            select(HouseBidPart)
            .join(HouseBid, HouseBid.id == HouseBidPart.bid_id)
            .join(AuctionPart, AuctionPart.id == HouseBidPart.part_id)
            .where(
                HouseBidPart.bid_id.in_([bid.id for bid in bids]),
                HouseBid.employee_id == employee.id,
            )
            .order_by(HouseBidPart.bid_id, AuctionPart.position)
            .execution_options(populate_existing=True)
        ):
            lines.setdefault(line.bid_id, []).append(line)
    return lines


def _won_points(bid: HouseBid, lines: Sequence[HouseBidPart]) -> Decimal | None:
    if bid.state != WON:
        return None
    if lines:
        return sum((line.points for line in lines if line.won), Decimal(0))
    if bid.won_units is not None and bid.unit_points is not None:
        return worth(bid.won_units, bid.unit_points)
    return bid.points


def own_bid(
    db: Session,
    employee: Employee,
    bid: HouseBid | None,
    lines: Mapping[UUID, Sequence[HouseBidPart]],
) -> dict[str, Any] | None:
    if bid is None:
        return None
    mine = lines.get(bid.id, ())
    files = db.scalars(
        select(HouseBidFile)
        .join(HouseBid, HouseBid.id == HouseBidFile.bid_id)
        .where(HouseBidFile.bid_id == bid.id, HouseBid.employee_id == employee.id)
        .order_by(HouseBidFile.created_at, HouseBidFile.id)
    ).all()
    return {
        "state": bid.state,
        "points": number(bid.points),
        "units": bid.units,
        "unit_points": number(bid.unit_points),
        "take_fewer": bid.take_fewer,
        "won_units": bid.won_units if bid.state == WON else None,
        "won_points": number(_won_points(bid, mine)),
        "parts": [
            {
                "part_id": str(line.part_id),
                "points": number(line.points),
                "proposed_deadline": iso(line.proposed_deadline),
                "won": line.won,
            }
            for line in mine
        ]
        or None,
        "proposed_deadline": iso(bid.proposed_deadline),
        "deadline_reason": bid.deadline_reason,
        "proposal": bid.proposal,
        "link": bid.link,
        "files": [
            {
                "id": str(file.id),
                "file_name": file.file_name,
                "content_type": file.content_type,
                "size_bytes": file.size_bytes,
            }
            for file in files
        ],
        "sent_at": in_utc(bid.sent_at).isoformat(),
        "withdrawn_at": in_utc(bid.withdrawn_at).isoformat() if bid.withdrawn_at else None,
    }


# ---- answers -------------------------------------------------------------------------


def iso(value: date | None) -> str | None:
    return value.isoformat() if value else None


def lot(
    round_: TaskAuction,
    task: Any,
    *,
    offer: Offered,
    house: Mapping[str, Any],
    values: Mapping[str, Any],
    own: Collection[HouseBid],
    lines: Mapping[UUID, Sequence[HouseBidPart]],
    bidders: int,
    now: datetime,
    routine: Mapping[str, Any] | None,
    banned: bool,
) -> dict[str, Any]:
    """``task`` is a Task or a row with the same columns; ``own`` is the reader's bids on the task
    and ``lines`` the parts they priced in them."""
    mine = next((bid for bid in own if bid.auction_id == round_.id), None)
    state = shown_state(round_, now)
    # Whoever won units or parts has them as tasks of their own, each with its own deadline.
    holds_it = (
        mine is not None
        and mine.state == WON
        and round_.kind != BULK
        and mine.id not in lines
    )
    minimum, maximum = _range(round_, offer)
    return {
        "task_id": str(round_.task_id),
        "house": badge(house),
        "title": task.name,
        "routine": routine,
        "priority": task.priority or None,
        "labels": task.labels or [],
        "state": state,
        "opens_at": in_utc(round_.opens_at).isoformat(),
        "closes_at": in_utc(round_.closes_at).isoformat(),
        "closing_soon_hours": values["auction.closing_soon_hours"],
        "kind": round_.kind,
        "units": round_.units,
        "unit": offer.unit,
        "least_units": round_.least_units,
        "most_units": round_.most_units,
        "part_count": len(offer.parts) if round_.kind == SPLIT else None,
        "min_points": number(minimum),
        "max_points": number(maximum),
        "deadline": iso(task.deadline if holds_it else round_.deadline),
        **({"deadline_time": task.deadline_time} if task.deadline_time else {}),
        **({"deliverable": task.deliverable} if task.deliverable else {}),
        "negotiable": _negotiable(round_, offer),
        "bidder_count": bidders if values["auction.show_bidder_count"] else None,
        "my_bid": {
            "state": mine.state,
            "points": number(mine.points),
            "won_points": number(_won_points(mine, lines.get(mine.id, ()))),
            "sent_at": in_utc(mine.sent_at).isoformat(),
        }
        if mine is not None
        else None,
        "can_bid": state == OPEN
        and not banned
        and mine is None
        and not any(bid.state == WITHDRAWN for bid in own),
    }


def parts_for_bidders(round_: TaskAuction, offer: Offered) -> list[dict[str, Any]]:
    return [
        {
            "id": str(part.id),
            "n": part.position,
            "title": part.title,
            "description": part.description,
            "deadline": iso(part.deadline or round_.deadline),
            "min_points": number(part.min_points),
            "max_points": number(part.max_points),
        }
        for part in offer.parts
    ]


def price_form(round_: TaskAuction, values: Mapping[str, Any]) -> dict[str, Any]:
    """The questions about the price that depend on the kind of round."""
    bulk = round_.kind == BULK
    return {
        "points_step": number(UNIT_STEP if bulk else POINT_STEPS[values["points.precision"]]),
        "ask_fewer": bulk and values["bulk.award_fewer"] == "asked",
        "whole_bids": round_.whole_bids,
    }


# ---- checks --------------------------------------------------------------------------


def check_field(filled: bool, field: str, rule: str, key: str) -> None:
    label = BY_KEY[key].label.en
    if filled and rule == "off":
        raise ApiError(
            "FIELD_HIDDEN",
            f"This auction does not ask for “{label}”. Remove it and send again.",
            422,
            {"field": field},
        )
    if not filled and rule == "required":
        raise ApiError(
            "FIELD_REQUIRED", f"Fill in “{label}” before sending.", 422, {"field": field}
        )


def _check_range(
    points: Decimal, minimum: Decimal | None, maximum: Decimal | None, field: str
) -> None:
    if minimum is not None and points < minimum:
        limit = number(minimum)
        raise ApiError(
            "BID_TOO_LOW", f"The lowest bid here is {limit} points.", 422,
            {"field": field, "limit": limit},
        )
    if maximum is not None and points > maximum:
        limit = number(maximum)
        raise ApiError(
            "BID_TOO_HIGH", f"The highest bid here is {limit} points.", 422,
            {"field": field, "limit": limit},
        )


def _check_quantity(
    round_: TaskAuction, body: SendBid, units: int, price: Decimal, values: Mapping[str, Any]
) -> None:
    least, most = round_.least_units or 1, round_.most_units or round_.units
    if units < least:
        raise ApiError(
            "UNITS_TOO_FEW", f"The least one person may take here is {least}.", 422,
            {"field": "units", "limit": least},
        )
    if most is not None and units > most:
        raise ApiError(
            "UNITS_TOO_MANY", f"The most one person may take here is {most}.", 422,
            {"field": "units", "limit": most},
        )
    _check_range(price, round_.min_points, round_.max_points, "unit_points")
    if worth(units, price) > MAX_TOTAL:
        raise too_large("unit_points")
    check_field(
        body.take_fewer is not None,
        "take_fewer",
        "required" if values["bulk.award_fewer"] == "asked" else "off",
        "bulk.award_fewer",
    )


def check_price(
    round_: TaskAuction, offer: Offered, body: SendBid, values: Mapping[str, Any]
) -> None:
    """The one kind of price this round takes, within its range."""
    if body.units is not None:
        fits = round_.kind == BULK
    elif body.parts is not None:
        fits = round_.kind == SPLIT
    else:
        fits = round_.kind != BULK and (round_.kind != SPLIT or round_.whole_bids)
    if not fits:
        raise ApiError(
            "BID_KIND", "This auction does not take this kind of bid. Refresh and send again.", 422
        )
    if body.units is not None and body.unit_points is not None:
        _check_quantity(round_, body, body.units, body.unit_points, values)
    elif body.parts is not None:
        parts = {part.id: part for part in offer.parts}
        for line in body.parts:
            with pointing_at(part_id=str(line.part_id)):
                part = parts.get(line.part_id)
                if part is None:
                    raise ApiError(
                        "UNKNOWN_PART",
                        "One of these parts is not in this auction. Refresh and send again.",
                        422,
                        {"field": "parts"},
                    )
                check_points(line.points, values, "parts")
                _check_range(line.points, part.min_points, part.max_points, "parts")
    elif body.points is not None:
        check_points(body.points, values)
        _check_range(body.points, *_range(round_, offer), "points")


def total(body: SendBid) -> Decimal:
    if body.units is not None and body.unit_points is not None:
        return worth(body.units, body.unit_points)
    if body.parts is not None:
        return sum((line.points for line in body.parts), Decimal(0))
    assert body.points is not None  # the request has exactly one price
    return body.points


def _check_date(
    proposed: date | None,
    field: str,
    task: Task,
    values: Mapping[str, Any],
    today: date,
    *,
    negotiable: bool,
) -> None:
    key = "bid_form.deadline"
    if not negotiable:
        if proposed is not None:
            raise ApiError(
                "DEADLINE_NOT_NEGOTIABLE",
                "The deadline of this task is fixed. Remove your date and send again.",
                422,
                {"field": field},
            )
        return
    check_field(proposed is not None, field, values[key], key)
    if proposed is None:
        return
    if proposed < today:
        raise ApiError(
            "DEADLINE_PAST", "This date has passed. Choose today or later.", 422, {"field": field}
        )
    if task.start_date is not None and proposed < task.start_date:
        raise ApiError(
            "DEADLINE_BEFORE_START",
            "This date is before the task starts. Choose a later one.",
            422,
            {"field": field},
        )


def check_dates(
    round_: TaskAuction,
    task: Task,
    offer: Offered,
    body: SendBid,
    values: Mapping[str, Any],
    today: date,
) -> None:
    """The date of the bid, or of each part in it, and one reason when any of them moves."""
    negotiable = _negotiable(round_, offer)
    if body.parts is None:
        _check_date(
            body.proposed_deadline, "proposed_deadline", task, values, today, negotiable=negotiable
        )
        moved = body.proposed_deadline not in (None, round_.deadline)
    else:
        shown = {part.id: part.deadline or round_.deadline for part in offer.parts}
        for line in body.parts:
            with pointing_at(part_id=str(line.part_id)):
                _check_date(
                    line.proposed_deadline, "parts", task, values, today, negotiable=negotiable
                )
        moved = any(
            line.proposed_deadline not in (None, shown[line.part_id]) for line in body.parts
        )
    if moved and not body.deadline_reason:
        raise ApiError(
            "DEADLINE_REASON_REQUIRED",
            "Write why you propose another date.",
            422,
            {"field": "deadline_reason"},
        )
