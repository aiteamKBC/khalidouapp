"""What a round offers: one task, many units of the same, or parts (contract-m4.md, "Publishing").

``auction_rounds.open_round`` writes the round itself and calls this for what depends on the kind.
"""

from collections.abc import Mapping, Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.catalogue import BY_KEY
from app.domain.auction_houses.lots import BULK, MAX_TOTAL, SINGLE, SPLIT, worth
from app.models import AuctionPart, Task, TaskAuction, TaskLot
from app.schemas.auction_houses import AuctionTerms, PartTerms
from app.services.auction_lots import lot_of
from app.services.auction_round_common import pointing_at
from app.services.auction_task_rules import check_points, field_hidden, field_required


def _limit(
    points: Decimal | None,
    field: str,
    key: str,
    values: Mapping[str, Any],
    *,
    one_unit: bool,
) -> Decimal | None:
    if points is None:
        if values[key]:
            raise field_required(field, key)
        return None
    if not values[key]:
        raise field_hidden(field, key)
    if not one_unit:  # The price of one unit always has two decimals.
        check_points(points, values, field)
    return points


def limits(
    terms: AuctionTerms | PartTerms, values: Mapping[str, Any], *, one_unit: bool = False
) -> tuple[Decimal | None, Decimal | None]:
    """The minimum and maximum, as this house uses them."""
    return (
        _limit(terms.min_points, "min_points", "points.use_minimum", values, one_unit=one_unit),
        _limit(terms.max_points, "max_points", "points.use_maximum", values, one_unit=one_unit),
    )


def too_large(field: str) -> ApiError:
    return ApiError(
        "POINTS_TOO_LARGE",
        f"The total comes to more than {MAX_TOTAL:,} points. "
        "Lower the points for one unit or the quantity.",
        422,
        {"field": field, "limit": int(MAX_TOTAL)},
    )


def offer_units(round_: TaskAuction, units: int, least: int, most: int | None) -> None:
    """Make a round a bulk one. Its minimum and maximum are already set, for one unit."""
    most = min(most, units) if most is not None else None
    if round_.max_points is not None and worth(most or units, round_.max_points) > MAX_TOTAL:
        raise too_large("max_points")
    round_.kind = BULK
    round_.units, round_.least_units, round_.most_units = units, least, most


def _check_kind(terms: AuctionTerms, values: Mapping[str, Any]) -> None:
    key = "bulk.allowed" if terms.bulk else "split.allowed" if terms.parts else None
    if key is not None and not values[key]:
        raise ApiError(
            "KIND_OFF",
            f"This house does not use “{BY_KEY[key].label.en}”. "
            "Turn it on in the house settings first.",
            409,
        )


def _write_lot(db: Session, task: Task, terms: AuctionTerms) -> None:
    lot = lot_of(db, task.id)
    if terms.bulk is None and terms.parts is None:
        if lot is None:
            return
        if lot.from_task_id is None:
            db.delete(lot)
            return
    if lot is None:
        lot = TaskLot(company_id=task.company_id, task_id=task.id)
        db.add(lot)
    # The task this was cut from counts these units as given out, so they cannot change here.
    fixed = lot.units if lot.from_task_id is not None and lot.part_id is None else None
    lot.dropped_units = 0
    if terms.bulk is not None:
        if fixed is not None and terms.bulk.units != fixed:
            raise ApiError(
                "UNITS_FIXED",
                f"This lot was cut from another task with {fixed} units, so it keeps that quantity.",
                422,
                {"field": "units", "limit": fixed},
            )
        lot.kind, lot.units = BULK, terms.bulk.units
        lot.unit_en, lot.unit_ar = terms.bulk.unit.en or None, terms.bulk.unit.ar or None
        return
    lot.kind, lot.units = SPLIT if terms.parts else SINGLE, fixed
    if fixed is None:
        lot.unit_en = lot.unit_ar = None


def _write_parts(
    db: Session,
    task: Task,
    round_: TaskAuction,
    parts: Sequence[PartTerms],
    values: Mapping[str, Any],
) -> None:
    for number, part in enumerate(parts, start=1):
        with pointing_at(part=number):
            minimum, maximum = limits(part, values)
            if part.deadline and task.start_date and part.deadline < task.start_date:
                raise ApiError(
                    "DEADLINE_BEFORE_START",
                    "The deadline of this part is before the task starts. Choose a later one.",
                    422,
                    {"field": "deadline"},
                )
        db.add(
            AuctionPart(
                company_id=task.company_id,
                auction_id=round_.id,
                position=number,
                title=part.title,
                description=part.description or None,
                deadline=part.deadline,
                min_points=minimum,
                max_points=maximum,
            )
        )


def write_terms(
    db: Session,
    task: Task,
    round_: TaskAuction,
    terms: AuctionTerms,
    values: Mapping[str, Any],
) -> None:
    """The kind and range of a round that was just added, its units or parts, and the lot row."""
    _check_kind(terms, values)
    if terms.parts is None:
        round_.min_points, round_.max_points = limits(
            terms, values, one_unit=terms.bulk is not None
        )
    if terms.bulk is not None:
        offer_units(round_, terms.bulk.units, terms.bulk.least, terms.bulk.most)
    elif terms.parts is not None:
        round_.kind = SPLIT
        round_.whole_bids = (
            values["split.whole_bids"] if terms.whole_bids is None else terms.whole_bids
        )
        _write_parts(db, task, round_, terms.parts, values)
    _write_lot(db, task, terms)
    db.flush()


def offered(
    db: Session, task_id: UUID, round_: TaskAuction, *, parts: int, lots: int
) -> tuple[str, str]:
    """How many units or parts, to follow the task's name in a notice. Empty for a single task."""
    if round_.kind == SPLIT:
        return f" ({parts} parts)", f" (عدد الأجزاء: {parts})"
    if round_.kind != BULK:
        return "", ""
    lot = lot_of(db, task_id)
    unit_en = (lot.unit_en or lot.unit_ar or "") if lot else ""
    unit_ar = (lot.unit_ar or lot.unit_en or "") if lot else ""
    if lots > 1:
        return (
            f" ({lots} lots of up to {round_.units} {unit_en})",
            f" (عدد الحصص: {lots}، حتى {round_.units} {unit_ar} للحصة)",
        )
    return f" ({round_.units} {unit_en})", f" ({round_.units} {unit_ar})"
