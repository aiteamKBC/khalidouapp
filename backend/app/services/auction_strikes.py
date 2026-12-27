"""Strikes, given by hand and never by a rule, and the ban they lead to (contract-m6.md).

Strikes count over every house, so every writer locks the employee's row first and then counts.
The lock leaves the row's key free: an award that names this person at the same moment does not wait
for it, and so the two cannot block each other.

Functions flush and the route commits once. Nothing here touches hours, pay or a task.
"""

from collections.abc import Collection, Mapping
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select, union
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    AuctionHouse,
    BiddingBan,
    Employee,
    HouseStrike,
    Task,
    TaskAward,
    TaskAwardShare,
)
from app.schemas.auction_houses import CancelStrike, GiveStrike, LiftBan
from app.services import auction_settings
from app.services.auction_bans import (  # ``banned`` is asked for here too
    ACTIVE,
    ENABLED,
    WHO_GIVES,
    banned as banned,
    strike_counts,
)
from app.services.auction_scope import get_managed_house, is_house_admin, require_house_admin
from app.services.auction_strike_notices import tell_lifted, tell_strike
from app.services.auction_task_awards import member
from app.services.audit import record_audit_log

REASON_REQUIRED, BAN_AT = "strikes.reason_required", "strikes.ban_at"


# ---- the rules -----------------------------------------------------------------------


def rules(db: Session, admin: AdminUser) -> dict[str, Any]:
    """The company's rules, or the refusal when it does not use strikes."""
    values = auction_settings.values_for(db, admin.company_id)
    if not values[ENABLED]:
        raise ApiError("STRIKES_OFF", "This company does not use strikes.", 409)
    return values


def gives(admin: AdminUser, values: Mapping[str, Any]) -> bool:
    """This account may give strikes in the houses it runs."""
    return bool(values[ENABLED]) and (values[WHO_GIVES] == "managers" or is_house_admin(admin))


def had_work(db: Session, employee_id: UUID, task_ids: Collection[UUID]) -> set[UUID]:
    """The tasks among these that this person holds, held or helped with."""
    if not task_ids:
        return set()
    return set(
        db.scalars(
            union(
                select(TaskAward.task_id).where(
                    TaskAward.employee_id == employee_id, TaskAward.task_id.in_(task_ids)
                ),
                select(TaskAwardShare.task_id).where(
                    TaskAwardShare.employee_id == employee_id,
                    TaskAwardShare.task_id.in_(task_ids),
                    TaskAwardShare.state.in_(("accepted", "ended")),
                ),
            )
        )
    )


def can_strike(
    db: Session, admin: AdminUser, task: Task, house: AuctionHouse, values: Mapping[str, Any]
) -> bool:
    """The reader may give a strike to the person who holds this task or had it last."""
    if not gives(admin, values) or house.status != "active":
        return False
    last = db.scalar(
        select(TaskAward.employee_id)
        .where(TaskAward.task_id == task.id, TaskAward.company_id == task.company_id)
        .order_by(TaskAward.created_at.desc())
        .limit(1)
    )
    return last is not None and last != admin.employee_id and not banned(db, [last])


def _refuse_self(admin: AdminUser, employee_id: UUID) -> None:
    if admin.employee_id is not None and admin.employee_id == employee_id:
        raise ApiError(
            "OWN_STRIKE",
            "You cannot change your own strikes or ban. Ask another manager or an admin.",
            403,
        )


def _lock(db: Session, admin: AdminUser, employee_id: UUID) -> Employee | None:
    return db.scalar(
        select(Employee)
        .where(Employee.id == employee_id, Employee.company_id == admin.company_id)
        .with_for_update(key_share=True, of=Employee)
        .execution_options(populate_existing=True)
    )


def _open_ban(db: Session, person: Employee) -> BiddingBan | None:
    return db.scalar(
        select(BiddingBan)
        .where(
            BiddingBan.employee_id == person.id,
            BiddingBan.company_id == person.company_id,
            BiddingBan.lifted_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )


# ---- giving --------------------------------------------------------------------------


def _not_in_house() -> ApiError:
    return ApiError(
        "NOT_IN_HOUSE", "This person does not take part in this house. Choose a member.", 422
    )


def give(db: Session, admin: AdminUser, body: GiveStrike) -> None:
    values = rules(db, admin)
    if not gives(admin, values):
        require_house_admin(admin)
    house = get_managed_house(db, admin, body.house_id)
    _refuse_self(admin, body.employee_id)
    if house.status != "active":
        raise ApiError(
            "HOUSE_ARCHIVED", "This house is archived. Restore it before giving a strike in it.", 409
        )
    if values[REASON_REQUIRED] and not body.reason:
        raise ApiError(
            "FIELD_REQUIRED", "Write why. The person reads it.", 422, {"field": "reason"}
        )
    if body.task_id is not None and not db.scalar(
        select(Task.id).where(
            Task.id == body.task_id,
            Task.house_id == house.id,
            Task.company_id == admin.company_id,
        )
    ):
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    person = _lock(db, admin, body.employee_id)
    if person is None:
        raise _not_in_house()
    # Someone who left the house can still get one for work they had in it.
    named = [body.task_id] if body.task_id is not None else []
    if member(db, house, person.id) is None and not had_work(db, person.id, named):
        raise _not_in_house()
    if _open_ban(db, person) is not None:
        raise ApiError("ALREADY_BANNED", "This person is already banned from bidding.", 409)
    before = strike_counts(db, admin.company_id, [person.id]).get(person.id, 0)
    if before != body.seen:
        raise ApiError(
            "STRIKES_CHANGED",
            f"This person has {before} strikes now. Look again before you give another.",
            409,
            {"count": before},
        )
    strike = HouseStrike(
        company_id=admin.company_id,
        employee_id=person.id,
        house_id=house.id,
        task_id=body.task_id,
        reason=body.reason or None,
        state=ACTIVE,
        given_by_admin_id=admin.id,
    )
    db.add(strike)
    count, ban = before + 1, None
    if count >= values[BAN_AT]:
        ban = BiddingBan(company_id=admin.company_id, employee_id=person.id, strikes=count)
        db.add(ban)
    db.flush()
    _audit(
        db, admin, "banned" if ban is not None else "strike_given", person,
        {
            "house": house.name_en or house.name_ar,
            "strikes": count,
            "reason": strike.reason,
            "task_id": str(body.task_id) if body.task_id else None,
        },
    )
    tell_strike(
        db, admin, house, person, strike, ban,
        count=count,
        ban_at=values[BAN_AT],
        roles=auction_settings.values_for(db, admin.company_id, house_id=house.id)[
            "notifications.strike"
        ],
    )
    db.flush()


# ---- taking back ---------------------------------------------------------------------


def _end(strike: HouseStrike, admin: AdminUser, state: str, reason: str | None) -> None:
    strike.state, strike.end_reason = state, reason
    strike.ended_at, strike.ended_by_admin_id = datetime.now(UTC), admin.id


def cancel(db: Session, admin: AdminUser, strike_id: UUID, body: CancelStrike) -> None:
    """It was a mistake. The row stays and no longer counts."""
    rules(db, admin)
    require_house_admin(admin)
    wanted = select(HouseStrike).where(
        HouseStrike.id == strike_id, HouseStrike.company_id == admin.company_id
    )
    strike = db.scalar(wanted)
    if strike is None:
        raise ApiError("STRIKE_NOT_FOUND", "This strike was not found.", 404)
    _refuse_self(admin, strike.employee_id)
    person = _lock(db, admin, strike.employee_id)
    strike = db.scalars(wanted.execution_options(populate_existing=True)).one()
    if person is None or strike.state != ACTIVE:
        raise ApiError("STRIKE_ENDED", "This strike no longer counts. Refresh.", 409)
    if _open_ban(db, person) is not None:
        raise ApiError(
            "BANNED", "This person is banned. Lift the ban instead: it resets every strike.", 409
        )
    _end(strike, admin, "cancelled", body.reason)
    _audit(db, admin, "strike_cancelled", person, {"reason": body.reason})
    db.flush()


def lift(db: Session, admin: AdminUser, employee_id: UUID, body: LiftBan) -> None:
    """They can bid again, from zero strikes."""
    values = rules(db, admin)
    require_house_admin(admin)
    _refuse_self(admin, employee_id)
    person = _lock(db, admin, employee_id)
    ban = _open_ban(db, person) if person is not None else None
    if person is None or ban is None:
        raise ApiError("NOT_BANNED", "This person is not banned from bidding. Refresh.", 409)
    ban.lifted_at, ban.lifted_by_admin_id = datetime.now(UTC), admin.id
    ban.lift_note = body.note or None
    strikes = db.scalars(
        select(HouseStrike)
        .where(
            HouseStrike.employee_id == person.id,
            HouseStrike.company_id == admin.company_id,
            HouseStrike.state == ACTIVE,
        )
        .execution_options(populate_existing=True)
    ).all()
    for strike in strikes:
        _end(strike, admin, "reset", ban.lift_note)
    houses = db.scalars(
        select(AuctionHouse)
        .where(AuctionHouse.id.in_({strike.house_id for strike in strikes}))
        .order_by(AuctionHouse.id)
    ).all()
    _audit(db, admin, "ban_lifted", person, {"strikes": len(strikes), "note": ban.lift_note})
    tell_lifted(db, admin, houses, person, ban, values["notifications.strike"])
    db.flush()


def _audit(
    db: Session, admin: AdminUser, action: str, person: Employee, details: dict[str, Any]
) -> None:
    record_audit_log(
        db, admin, action, "house_strike",
        entity_id=person.id, entity_name=person.name, details=details,
    )
