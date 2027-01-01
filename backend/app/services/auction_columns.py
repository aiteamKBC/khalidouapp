"""A house's columns: the first cards of each on the board, and one column in full, page by page.

Both take the caller's ``scope``, so neither shows a task the board did not show before.
"""

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.board import AUCTION
from app.domain.auction_houses.column_list import PAGE, Line, Wanted, arrange
from app.domain.auction_houses.lots import BULK, SPLIT
from app.models import (
    AdminUser,
    AuctionHouse,
    Employee,
    Task,
    TaskAuction,
    TaskAward,
    TaskLot,
)
from app.services import (
    auction_houses,
    auction_lots,
    auction_settings,
    auction_share_views,
    auction_viewers,
)
from app.services.auction_families import routines_of
from app.services.auction_points import company_zone
from app.services.auction_scope import get_managed_house, works_on
from app.services.auction_share_views import Held
from app.services.auction_task_common import badge, can_move, number, waiting_among
from app.services.auction_task_views import (
    board_order,
    came_back,
    card_rows,
    cards,
    own_award,
    still_shown,
)


def sits_in(columns: Sequence[Mapping[str, Any]], column: Mapping[str, Any]) -> ColumnElement[bool]:
    """``column_for`` as an SQL condition on ``Task``."""
    fitting = [one["id"] for one in columns if one["meaning"] == column["meaning"]]
    chosen: ColumnElement[bool] = Task.house_column_id == column["id"]
    if fitting[0] == column["id"]:
        chosen = or_(
            chosen, Task.house_column_id.is_(None), Task.house_column_id.not_in(fitting)
        )
    return and_(Task.stage == column["meaning"], chosen)


def first_cards(
    db: Session, values: Mapping[str, Any], *scope: ColumnElement[bool]
) -> tuple[list[UUID], dict[str, int]]:
    """The tasks a board draws, and how many each column really holds."""
    columns = values["board.columns"]
    column = case(*((sits_in(columns, one), one["id"]) for one in columns))
    ranked = (
        select(
            Task.id.label("id"),
            column.label("column_id"),
            func.row_number().over(partition_by=column, order_by=board_order()).label("place"),
            func.count().over(partition_by=column).label("total"),
        )
        .outerjoin(TaskAward, own_award())
        .where(Task.house_id.is_not(None), Task.status == "active", *scope)
        .subquery()
    )
    rows = db.execute(
        select(ranked.c.id, ranked.c.column_id, ranked.c.total).where(
            ranked.c.place <= values["board.column_cards"]
        )
    ).all()
    counts = {one["id"]: 0 for one in columns}
    counts.update({row.column_id: row.total for row in rows if row.column_id in counts})
    return [row.id for row in rows], counts


# ---- one column in full --------------------------------------------------------------


def _column(columns: Sequence[Mapping[str, Any]], column_id: str) -> Mapping[str, Any]:
    found = next((one for one in columns if one["id"] == column_id), None)
    if found is None:
        raise ApiError("COLUMN_NOT_FOUND", "This column is no longer on the board.", 404)
    return found


def for_manager(
    db: Session, admin: AdminUser, house_id: UUID, column_id: str, wanted: Wanted, start: int
) -> dict[str, Any]:
    house = get_managed_house(db, admin, house_id)
    values = auction_settings.values_for(db, admin.company_id, house_id=house.id)
    return {
        "house": auction_houses.house_card(db, admin, house),
        **_page(
            db, admin, house, values, _column(values["board.columns"], column_id), wanted, start,
            auction_lots.not_settled(),
        ),
    }


def for_employee(
    db: Session, employee: Employee, house: AuctionHouse, column_id: str, wanted: Wanted, start: int
) -> dict[str, Any]:
    """Only what this person holds or helps with. The caller has checked the house."""
    values = auction_settings.values_for(db, employee.company_id, house_id=house.id)
    column = _column(
        [one for one in values["board.columns"] if one["meaning"] != AUCTION], column_id
    )
    return {
        "house": badge(auction_houses.badges(db, [house])[house.id]),
        **_page(db, employee, house, values, column, wanted, start, works_on(employee)),
    }


def _page(
    db: Session,
    reader: AdminUser | Employee,
    house: AuctionHouse,
    values: Mapping[str, Any],
    column: Mapping[str, Any],
    wanted: Wanted,
    start: int,
    scope: ColumnElement[bool],
) -> dict[str, Any]:
    admin = reader if isinstance(reader, AdminUser) else None
    viewer = reader if isinstance(reader, Employee) else None
    rows = _light(
        db,
        Task.house_id == house.id,
        Task.company_id == house.company_id,
        still_shown({house.id: values}),
        sits_in(values["board.columns"], column),
        scope,
    )
    # The live rounds of a house are few. Only its auction column has any.
    auctions = (
        auction_viewers.card_auctions(db, admin, TaskAuction.house_id == house.id)
        if admin and column["meaning"] == AUCTION
        else {}
    )
    lines = _lines(db, reader, rows, auctions, wanted)
    today = datetime.now(company_zone(db, house.company_id)).date()
    found = arrange(lines, wanted, today)
    ids = [line.id for line in found[start : start + PAGE]]
    place = {task_id: at for at, task_id in enumerate(ids)}
    shown = sorted(card_rows(db, Task.id.in_(ids)), key=lambda row: place[row.id]) if ids else []
    waiting = waiting_among(db, house.company_id, shown, {house.id: values}) if viewer else set()
    return {
        "column": dict(column),
        "cards": cards(
            db,
            house.company_id,
            shown,
            values={house.id: values},
            holders=auction_houses.people(
                db,
                house.company_id,
                employee_ids={
                    row.assignee_employee_id for row in shown if row.assignee_employee_id
                },
            ),
            movable={
                row.id
                for row in shown
                if viewer
                and row.assignee_employee_id == viewer.id
                and can_move(row, waiting=row.id in waiting)
            },
            viewer=viewer,
            auctions=auctions,
            veiled=auction_viewers.veiled(db, admin, ids) if admin else (),
        ),
        "total": len(lines),
        "found": len(found),
        "next": start + PAGE if start + PAGE < len(found) else None,
        # What the filters can offer: everyone and every label in this column, whatever is filtered now.
        "holders": [
            {"id": str(person_id), "name": name}
            for person_id, name in sorted(
                {(one.holder_id, one.holder or "") for one in lines if one.holder_id},
                key=lambda one: one[1].casefold(),
            )
        ],
        "labels": sorted({label for one in lines for label in one.labels}, key=str.casefold),
    }


def _light(db: Session, *scope: ColumnElement[bool]) -> Sequence[Any]:
    """What filters and order read, for every task of the column. It never leaves the server."""
    return db.execute(
        select(
            Task.id,
            Task.name,
            Task.stage,
            Task.labels,
            Task.priority,
            Task.deadline,
            Task.deadline_time,
            Task.blocked_reason,
            Task.assignee_employee_id,
            Employee.name.label("holder"),
            TaskAward.id.label("award_id"),
            TaskAward.agreed_points,
            TaskAward.bonus_percent,
            TaskLot.kind,
            TaskLot.units,
            TaskLot.from_task_id,
            came_back().label("came_back"),
        )
        .outerjoin(TaskAward, own_award())
        .outerjoin(Employee, Employee.id == Task.assignee_employee_id)
        .outerjoin(TaskLot, TaskLot.task_id == Task.id)
        .where(Task.status == "active", *scope)
        .order_by(*board_order())
    ).all()


def _lines(
    db: Session,
    reader: AdminUser | Employee,
    rows: Sequence[Any],
    auctions: Mapping[UUID, Mapping[str, Any]],
    wanted: Wanted,
) -> list[Line]:
    # Read only for what asks for them: a finished column can be long.
    routines = (
        routines_of(db, reader.company_id, [row.id for row in rows])
        if wanted.kind == "routine" or wanted.sort == "kind"
        else {}
    )
    points = _points(db, reader, rows) if wanted.sort == "points" else {}
    return [
        Line(
            id=row.id,
            title=row.name,
            meaning=row.stage,
            status=_status(row, auctions.get(row.id), manager=isinstance(reader, AdminUser)),
            holder_id=row.assignee_employee_id,
            holder=row.holder,
            labels=tuple(row.labels or ()),
            priority=row.priority or None,
            deadline=row.deadline,
            blocked=row.blocked_reason is not None,
            kinds=_kinds(row, routine=row.id in routines),
            points=points.get(row.id),
        )
        for row in rows
    ]


def _points(
    db: Session, reader: AdminUser | Employee, rows: Sequence[Any]
) -> dict[UUID, float | None]:
    """The figure each card shows this reader. A hidden price has none, or the order would tell it."""
    if isinstance(reader, AdminUser):
        hidden = auction_viewers.veiled(db, reader, [row.id for row in rows])
        return {row.id: None if row.id in hidden else number(row.agreed_points) for row in rows}
    parts = auction_share_views.card_parts(
        db,
        [
            Held(
                row.id, row.award_id, row.assignee_employee_id, row.agreed_points,
                row.bonus_percent or 0,
            )
            for row in rows
            if row.award_id is not None
        ],
        reader,
    )
    # As on the card: their own part where the points are divided, else what was agreed.
    return {
        row.id: one["mine"]["points"]
        if (one := parts.get(row.id))
        and one["mine"]
        and (one["helpers"] or one["mine"]["role"] == "helper")
        else number(row.agreed_points)
        for row in rows
    }


def _kinds(row: Any, *, routine: bool) -> tuple[str, ...]:
    """A share of a quantity is bulk like the task it was cut from. A split task counts as parts."""
    if row.kind == BULK or (row.from_task_id is not None and row.units is not None):
        kind = "bulk"
    elif row.kind == SPLIT or row.from_task_id is not None:
        kind = "part"
    else:
        kind = "single"
    return ("routine", kind) if routine else (kind,)


def _status(row: Any, auction: Mapping[str, Any] | None, *, manager: bool) -> str:
    """The word in the status column. It never depends on a number of bids, which may be hidden."""
    if row.blocked_reason is not None:
        return "blocked"
    if row.stage != AUCTION:
        return row.stage
    if auction:
        return auction["state"]
    return "came_back" if manager and row.came_back else "not_open"
