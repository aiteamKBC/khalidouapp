"""The points of house work: who gets what, posting them once, and what a person has earned.

The sums are in ``domain/auction_houses/points``; nothing here or elsewhere rounds a figure.
"""

from collections.abc import Collection, Mapping
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.points import kept_percent, split, with_bonus
from app.models import (
    AdminUser,
    AuctionHouse,
    CompanyPayrollSettings,
    Employee,
    Task,
    TaskAward,
    TaskAwardShare,
    TaskPointEntry,
    TaskSubmission,
)
from app.services import auction_houses, auction_shares, auction_viewers
from app.services.auction_labels import house_name
from app.services.auction_round_common import in_utc
from app.services.auction_task_common import badge, number, person

ENTRY = "award"


# ---- the sums ------------------------------------------------------------------------


def amounts(
    agreed: Decimal, owner_id: UUID, helpers: Mapping[UUID, int], bonus_percent: int = 0
) -> dict[UUID, Decimal]:
    return split(with_bonus(agreed, bonus_percent), owner_id, helpers)


def payouts(
    award: TaskAward, helpers: Mapping[UUID, int], bonus_percent: int = 0
) -> dict[UUID, Decimal]:
    """Exactly what each person receives. ``helpers`` is ``auction_shares.in_force``."""
    return amounts(award.agreed_points, award.employee_id, helpers, bonus_percent)


# ---- posting -------------------------------------------------------------------------


def _posted_already() -> ApiError:
    return ApiError(
        "POINTS_POSTED", "This work was already accepted and its points were posted. Refresh.", 409
    )


def posted(db: Session, award: TaskAward) -> dict[str, Any] | None:
    """``Posted``, or None while the work is not accepted."""
    if award.posted_at is None:
        return None
    helpers = auction_shares.in_force(db, award.id)
    bonus = award.bonus_percent or 0
    parts = payouts(award, helpers, bonus)
    people = auction_houses.people(db, award.company_id, employee_ids=parts)
    return {
        "total": number(with_bonus(award.agreed_points, bonus)),
        "bonus_percent": bonus,
        "bonus_reason": award.bonus_reason,
        "creative": bool(award.creative),
        "payouts": [
            {
                "person": person(people.get(("employee", person_id))),
                "percent": helpers.get(person_id, kept_percent(helpers)),
                "points": number(points),
            }
            for person_id, points in parts.items()
        ],
        "posted_at": in_utc(award.posted_at).isoformat(),
    }


def post(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    *,
    bonus_percent: int,
    bonus_reason: str | None,
    creative: bool,
) -> dict[str, Any]:
    """Write the award's result and the ledger, once. Returns ``Posted``.

    The caller holds the task lock, has checked who accepts and the bonus rules, and does the rest
    in the same transaction: the step, the submission, the card, the history and the notices.
    """
    if award.posted_at is not None or award.state != "active":
        raise _posted_already()
    parts = payouts(award, auction_shares.in_force(db, award.id), bonus_percent)
    if admin.employee_id in parts:
        raise ApiError(
            "OWN_WORK", "You are part of this work, so another manager has to accept it.", 403
        )
    award.posted_at = datetime.now(UTC)
    award.posted_by_admin_id = admin.id
    award.bonus_percent = bonus_percent
    award.bonus_reason = (bonus_reason or None) if bonus_percent else None
    award.creative = creative
    try:
        with db.begin_nested():
            db.add_all(
                TaskPointEntry(
                    company_id=task.company_id,
                    house_id=house.id,
                    task_id=task.id,
                    employee_id=person_id,
                    amount=points,
                    entry_key=ENTRY,
                    reason=f"Accepted: {task.name}",
                    admin_user_id=admin.id,
                )
                for person_id, points in parts.items()
                if points  # a share can be too small for one cent
            )
            db.flush()
    except IntegrityError:
        raise _posted_already() from None
    result = posted(db, award)
    assert result is not None
    return result


# ---- what a person has ---------------------------------------------------------------


def _pending(db: Session, employee: Employee) -> dict[UUID, Decimal]:
    """This person's exact part of work handed in and not accepted, by house.

    Work returned with tickets counts too: it was handed in and nobody took its points away.
    """
    awards = db.execute(
        select(
            TaskAward.id, TaskAward.house_id, TaskAward.employee_id, TaskAward.agreed_points
        )
        .join(Task, Task.id == TaskAward.task_id)
        .where(
            TaskAward.company_id == employee.company_id,
            TaskAward.state == "active",
            TaskAward.posted_at.is_(None),
            Task.status == "active",
            Task.house_id.is_not(None),
            exists().where(
                TaskSubmission.award_id == TaskAward.id,
                TaskSubmission.state.in_(("review", "returned")),
            ),
            or_(
                TaskAward.employee_id == employee.id,
                exists().where(
                    and_(
                        TaskAwardShare.award_id == TaskAward.id,
                        TaskAwardShare.employee_id == employee.id,
                        TaskAwardShare.state == "accepted",
                    )
                ),
            ),
        )
    ).all()
    helpers = auction_shares.in_force_for(db, [award.id for award in awards])
    pending: dict[UUID, Decimal] = {}
    for award in awards:
        parts = amounts(award.agreed_points, award.employee_id, helpers[award.id])
        # A share that ended between the two queries has no part any more.
        mine = parts.get(employee.id, Decimal(0))
        pending[award.house_id] = pending.get(award.house_id, Decimal(0)) + mine
    return pending


def my_points(db: Session, employee: Employee) -> dict[str, Any]:
    """``MyPoints``. Only entries of auction houses: the old feature keeps its own balance."""
    earned = {
        house_id: Decimal(total)
        for house_id, total in db.execute(
            select(TaskPointEntry.house_id, func.sum(TaskPointEntry.amount))
            .where(
                TaskPointEntry.company_id == employee.company_id,
                TaskPointEntry.employee_id == employee.id,
                TaskPointEntry.house_id.is_not(None),
            )
            .group_by(TaskPointEntry.house_id)
        )
    }
    pending = _pending(db, employee)
    houses = sorted(
        db.scalars(
            select(AuctionHouse).where(
                AuctionHouse.company_id == employee.company_id,
                AuctionHouse.id.in_(earned.keys() | pending.keys()),
            )
        ).all(),
        key=lambda house: house_name(house).casefold(),
    )
    badges = auction_houses.badges(db, houses)
    return {
        "balance": number(sum(earned.values(), Decimal(0))),
        "pending": number(sum(pending.values(), Decimal(0))),
        "houses": [
            {
                "house": badge(badges[house.id]),
                "points": number(earned.get(house.id, Decimal(0))),
                "pending": number(pending.get(house.id, Decimal(0))),
            }
            for house in houses
        ],
    }


def company_zone(db: Session, company_id: UUID) -> ZoneInfo:
    """Where the company's days begin and end."""
    name = db.scalar(
        select(CompanyPayrollSettings.timezone).where(
            CompanyPayrollSettings.company_id == company_id
        )
    )
    try:
        return ZoneInfo(name or "Africa/Cairo")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Africa/Cairo")


def _month_start(db: Session, company_id: UUID) -> datetime:
    zone = company_zone(db, company_id)
    today = datetime.now(zone)
    return datetime(today.year, today.month, 1, tzinfo=zone).astimezone(UTC)


def points_this_month(db: Session, admin: AdminUser, house_ids: Collection[UUID]) -> Any:
    """Posted in these houses since the month began where the company is.

    Work whose price is sealed for this account is left out: the sum before and after an acceptance
    would tell it.
    """
    if not house_ids:
        return 0
    totals = {
        task_id: Decimal(total)
        for task_id, total in db.execute(
            select(TaskPointEntry.task_id, func.sum(TaskPointEntry.amount))
            .where(
                TaskPointEntry.company_id == admin.company_id,
                TaskPointEntry.house_id.in_(house_ids),
                TaskPointEntry.created_at >= _month_start(db, admin.company_id),
            )
            .group_by(TaskPointEntry.task_id)
        )
    }
    sealed = auction_viewers.veiled(db, admin, totals)
    return number(
        sum((total for task_id, total in totals.items() if task_id not in sealed), Decimal(0))
    )
