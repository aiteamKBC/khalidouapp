"""Auction-house rules: read them resolved, save them at one level, and their history (spec 023).

The rules themselves are entries in ``domain/auction_houses/catalogue``. Functions flush
and never commit; the route commits once.
"""

from collections.abc import Collection, Iterable, Mapping
from dataclasses import asdict
from functools import lru_cache
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.orm import Session

from app.application.ports.runtime import RequestMetadata
from app.core.exceptions import ApiError
from app.domain.auction_houses.board import OWN_MOVES
from app.domain.auction_houses.catalogue import (
    BY_KEY,
    COMPANY,
    FIELD_OPTIONS,
    GROUPS,
    HOUSE,
    MEANING_NAMES,
    MEANINGS,
    SETTINGS,
    TASK,
)
from app.domain.auction_houses.settings import (
    TOGETHER,
    InvalidSetting,
    check_together,
    resolve,
    resolve_all,
    validate,
)
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuctionSettingChange,
    AuctionSettingValue,
    Company,
    Employee,
    Task,
)
from app.services.auction_accounts import (
    managers_not_linked,
    unlinked_accounts,
    unlinked_managers,
)
from app.services.auction_houses import badges, house_label, house_name
from app.services.auction_scope import (
    get_managed_house,
    get_managed_task,
    in_use,
    is_house_admin,
    require_house_admin,
)
from app.services.audit import record_audit_log
from app.services.task_workflow import record_task_activity

MANAGERS_BID = "auction.managers_may_bid"

Layers = dict[str, dict[str, Any]]


def _invalid(key: str, message: str) -> ApiError:
    return ApiError("INVALID_SETTING", message, 422, {"key": key})


@lru_cache
def catalogue() -> dict[str, Any]:
    """Everything the settings screens are generated from."""
    return {
        "groups": [asdict(group) for group in GROUPS],
        "settings": [
            asdict(item)
            | {
                "options": [
                    asdict(option)
                    for option in (FIELD_OPTIONS if item.kind == "field" else item.options)
                ]
            }
            for item in SETTINGS
        ],
        "meanings": {meaning: asdict(MEANING_NAMES[meaning]) for meaning in MEANINGS},
        "own_moves": [meaning for meaning in MEANINGS if meaning in OWN_MOVES],
    }


# ---- reading ---------------------------------------------------------------------------


def _at(level: str, owner_id: UUID) -> ColumnElement[bool]:
    return and_(AuctionSettingValue.level == level, AuctionSettingValue.owner_id == owner_id)


def _layers(
    db: Session, company_id: UUID, house_id: UUID | None = None, task_id: UUID | None = None
) -> Layers:
    owners = [_at(COMPANY, company_id)]
    if house_id is not None:
        owners.append(_at(HOUSE, house_id))
    if task_id is not None:
        owners.append(_at(TASK, task_id))
    layers: Layers = {COMPANY: {}, HOUSE: {}, TASK: {}}
    for level, key, value in db.execute(
        select(AuctionSettingValue.level, AuctionSettingValue.key, AuctionSettingValue.value).where(
            AuctionSettingValue.company_id == company_id, or_(*owners)
        )
    ):
        layers[level][key] = value
    return layers


def _values(layers: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    return {key: resolved.value for key, resolved in resolve_all(layers).items()}


def values_for(
    db: Session, company_id: UUID, *, house_id: UUID | None = None, task_id: UUID | None = None
) -> dict[str, Any]:
    """Every resolved rule. A task brings its house's rules with it."""
    if task_id is not None and house_id is None:
        house_id = db.scalar(
            select(Task.house_id).where(Task.id == task_id, Task.company_id == company_id)
        )
    return _values(_layers(db, company_id, house_id, task_id))


def values_for_houses(
    db: Session, company_id: UUID, house_ids: Iterable[UUID]
) -> dict[UUID, dict[str, Any]]:
    houses: dict[UUID, dict[str, Any]] = {house_id: {} for house_id in house_ids}
    if not houses:
        return {}
    company: dict[str, Any] = {}
    for level, owner_id, key, value in db.execute(
        select(
            AuctionSettingValue.level,
            AuctionSettingValue.owner_id,
            AuctionSettingValue.key,
            AuctionSettingValue.value,
        ).where(
            AuctionSettingValue.company_id == company_id,
            or_(
                _at(COMPANY, company_id),
                and_(
                    AuctionSettingValue.level == HOUSE,
                    AuctionSettingValue.owner_id.in_(list(houses)),
                ),
            ),
        )
    ):
        (company if level == COMPANY else houses[owner_id])[key] = value
    return {
        house_id: _values({COMPANY: company, HOUSE: own}) for house_id, own in houses.items()
    }


def values_for_tasks(
    db: Session, company_id: UUID, house_of: Mapping[UUID, UUID]
) -> dict[UUID, dict[str, Any]]:
    """Every resolved rule for several tasks, in one query. ``house_of`` gives each task's house."""
    if not house_of:
        return {}
    saved: dict[tuple[str, UUID], dict[str, Any]] = {}
    for level, owner_id, key, value in db.execute(
        select(
            AuctionSettingValue.level,
            AuctionSettingValue.owner_id,
            AuctionSettingValue.key,
            AuctionSettingValue.value,
        ).where(
            AuctionSettingValue.company_id == company_id,
            or_(
                _at(COMPANY, company_id),
                and_(
                    AuctionSettingValue.level == HOUSE,
                    AuctionSettingValue.owner_id.in_(set(house_of.values())),
                ),
                and_(
                    AuctionSettingValue.level == TASK,
                    AuctionSettingValue.owner_id.in_(list(house_of)),
                ),
            ),
        )
    ):
        saved.setdefault((level, owner_id), {})[key] = value
    company = saved.get((COMPANY, company_id), {})
    return {
        task_id: _values(
            {
                COMPANY: company,
                HOUSE: saved.get((HOUSE, house_id), {}),
                TASK: saved.get((TASK, task_id), {}),
            }
        )
        for task_id, house_id in house_of.items()
    }


def _owner(
    db: Session, admin: AdminUser, level: str, owner_id: UUID | None,
    *, lock: bool = False, asked_for: bool = False,
) -> tuple[AuctionHouse | None, Task | None]:
    """The house and task a level belongs to, once this account may use them."""
    if level == COMPANY:
        require_house_admin(admin)
        if lock:
            # key_share: rows that only point at the company can still be written meanwhile.
            db.execute(
                select(Company.id)
                .where(Company.id == admin.company_id)
                .with_for_update(key_share=True)
            )
        return None, None
    if owner_id is None:
        raise ApiError("OWNER_REQUIRED", "Say which house or task these settings are for.", 422)
    if level == TASK:
        task, house = get_managed_task(db, admin, owner_id, lock=lock, asked_for=asked_for)
        return house, task
    house = get_managed_house(db, admin, owner_id)
    if lock:
        db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house.id).with_for_update())
    return house, None


def _houses_that_differ(
    db: Session, company_id: UUID, company: Mapping[str, Any]
) -> dict[str, list[str]]:
    differs: dict[str, list[str]] = {}
    for house_id, key, value in db.execute(
        select(AuctionSettingValue.owner_id, AuctionSettingValue.key, AuctionSettingValue.value)
        .join(AuctionHouse, AuctionHouse.id == AuctionSettingValue.owner_id)
        .where(
            AuctionSettingValue.company_id == company_id,
            AuctionSettingValue.level == HOUSE,
            AuctionHouse.status == "active",
        )
        .order_by(AuctionHouse.created_at, AuctionHouse.id)
    ):
        if key in BY_KEY and HOUSE in BY_KEY[key].levels and value != company[key]:
            differs.setdefault(key, []).append(str(house_id))
    return differs


def settings_at(
    db: Session, admin: AdminUser, *, level: str, owner_id: UUID | None
) -> dict[str, Any]:
    house, task = _owner(db, admin, level, owner_id)
    layers = _layers(
        db, admin.company_id, house.id if house else None, task.id if task else None
    )
    own = {
        key: value
        for key, value in layers[level].items()
        if key in BY_KEY and level in BY_KEY[key].levels
    }
    inherited = resolve_all({**layers, level: {}})
    return {
        "level": level,
        "owner_id": str(owner_id) if level != COMPANY else None,
        "house": badges(db, [house])[house.id] if house else None,
        "task": {"id": str(task.id), "title": task.name} if task else None,
        "own": own,
        "unlinked": _unlinked(db, admin.company_id, house),
        "inherited": {
            key: {"value": resolved.value, "source": resolved.source}
            for key, resolved in inherited.items()
        },
        "differs": (
            _houses_that_differ(db, admin.company_id, _values(layers)) if level == COMPANY else {}
        ),
    }


def history(
    db: Session, admin: AdminUser, *, level: str, owner_id: UUID | None, limit: int
) -> list[dict[str, Any]]:
    house, task = _owner(db, admin, level, owner_id)
    change = AuctionSettingChange
    query = select(change, AdminUser.name).join(AdminUser, AdminUser.id == change.admin_user_id)
    query = query.where(change.company_id == admin.company_id)
    if task is not None:
        query = query.where(change.level == TASK, change.owner_id == task.id)
    elif house is not None:
        query = query.where(
            or_(
                and_(change.level == HOUSE, change.owner_id == house.id),
                and_(
                    change.level == TASK,
                    change.owner_id.in_(select(Task.id).where(Task.house_id == house.id)),
                ),
            )
        )
    rows = db.execute(query.order_by(change.created_at.desc(), change.id.desc()).limit(limit)).all()

    names: dict[UUID, dict[str, str]] = {}
    house_ids = {row.owner_id for row, _ in rows if row.level == HOUSE}
    task_ids = {row.owner_id for row, _ in rows if row.level == TASK}
    if house_ids:
        for item in db.scalars(select(AuctionHouse).where(AuctionHouse.id.in_(house_ids))):
            names[item.id] = house_name(item)
    if task_ids:
        for task_id, title in db.execute(select(Task.id, Task.name).where(Task.id.in_(task_ids))):
            names[task_id] = {"en": title, "ar": ""}
    return [
        {
            "id": str(row.id),
            "key": row.key,
            "level": row.level,
            "owner_name": names.get(row.owner_id),
            "before": row.before,
            "after": row.after,
            "changed_by": changed_by,
            "created_at": row.created_at.isoformat(),
        }
        for row, changed_by in rows
    ]


# ---- saving ----------------------------------------------------------------------------


def _check_people(
    db: Session, company_id: UUID, key: str, value: Collection[str], kept: Collection[str]
) -> None:
    """Newly chosen people must be active in the company; one who left since may stay listed."""
    for kind, model, active in (
        ("employee", Employee, Employee.status == "active"), ("admin", AdminUser, in_use())
    ):
        ids = {
            UUID(person.partition(":")[2])
            for person in set(value) - set(kept)
            if person.startswith(f"{kind}:")
        }
        if not ids:
            continue
        found = db.scalars(
            select(model.id).where(
                model.company_id == company_id, active, model.id.in_(ids)
            )
        ).all()
        if len(found) != len(ids):
            raise _invalid(key, "Choose only active people from your company.")


def _check_managers(db: Session, company_id: UUID, house: AuctionHouse | None) -> None:
    """Managers bid only where each of them is somebody the rules about own bids can recognise. For
    the company: in every house that follows it."""
    if house is not None:
        house_ids = [house.id]
    else:
        own = select(AuctionSettingValue.owner_id).where(
            AuctionSettingValue.company_id == company_id,
            AuctionSettingValue.level == HOUSE,
            AuctionSettingValue.key == MANAGERS_BID,
        )
        house_ids = list(
            db.scalars(
                select(AuctionHouse.id).where(
                    AuctionHouse.company_id == company_id,
                    AuctionHouse.status == "active",
                    AuctionHouse.id.not_in(own),
                )
            )
        )
    unlinked = unlinked_managers(db, company_id, house_ids)
    if unlinked:
        raise managers_not_linked(
            (account for accounts in unlinked.values() for account in accounts), MANAGERS_BID
        )


def _unlinked(db: Session, company_id: UUID, house: AuctionHouse | None) -> list[dict[str, Any]]:
    """For the warning: accounts that can run this house, or any house, and are linked to nobody."""
    accounts = unlinked_accounts(db, company_id)
    if not accounts:
        return []
    named = select(AuctionHouseManager.admin_user_id).where(
        AuctionHouseManager.admin_user_id.in_([account.id for account in accounts])
    )
    if house is not None:
        named = named.where(AuctionHouseManager.house_id == house.id)
    managers = set(db.scalars(named))
    return [
        {"id": str(account.id), "name": account.name, "role": "manager" if account.id in managers else "admin"}
        for account in accounts
        if account.id in managers or is_house_admin(account)
    ]


def _check_side_by_side(layers: Mapping[str, Mapping[str, Any]]) -> None:
    check_together({key: resolve(key, layers).value for key in TOGETHER})


def _check_below(
    db: Session, company_id: UUID, level: str, house: AuctionHouse | None, layers: Layers
) -> None:
    """A change here must not break a house or task that set only one of the paired rules."""
    if level == TASK:
        return
    query = (
        select(
            AuctionSettingValue.level,
            AuctionSettingValue.owner_id,
            AuctionSettingValue.key,
            AuctionSettingValue.value,
            Task.house_id,
        )
        .outerjoin(
            Task, and_(AuctionSettingValue.level == TASK, Task.id == AuctionSettingValue.owner_id)
        )
        .where(
            AuctionSettingValue.company_id == company_id, AuctionSettingValue.key.in_(TOGETHER)
        )
    )
    if house is not None:
        query = query.where(AuctionSettingValue.level == TASK, Task.house_id == house.id)
    else:
        query = query.where(AuctionSettingValue.level != COMPANY)
    houses: dict[UUID, dict[str, Any]] = {house.id: layers[HOUSE]} if house else {}
    tasks: dict[tuple[UUID, UUID | None], dict[str, Any]] = {}
    for row_level, owner_id, key, value, house_id in db.execute(query):
        if row_level == HOUSE:
            houses.setdefault(owner_id, {})[key] = value
        else:
            tasks.setdefault((owner_id, house_id), {})[key] = value

    checks: list[tuple[UUID, Layers]] = [
        *((house_id, {HOUSE: own}) for house_id, own in houses.items()),
        *(
            (task_id, {HOUSE: houses.get(house_id, {}) if house_id else {}, TASK: own})
            for (task_id, house_id), own in tasks.items()
        ),
    ]
    for owner_id, own_layers in checks:
        try:
            _check_side_by_side({COMPANY: layers[COMPANY], **own_layers})
        except InvalidSetting as error:
            if TASK in own_layers:
                name = db.scalar(select(Task.name).where(Task.id == owner_id))
            else:
                name = house_label(db.get_one(AuctionHouse, owner_id))
            raise _invalid(
                error.key,
                f"This does not fit the value saved for “{name}”. Change it there first. {error}",
            ) from None


def save(
    db: Session,
    admin: AdminUser,
    *,
    level: str,
    owner_id: UUID | None,
    set_values: Mapping[str, Any],
    clear: Collection[str],
    reason: str | None = None,
    request: RequestMetadata | None = None,
    asked_for: bool = False,
) -> None:
    """Save and clear rules at one level, with their history. A value equal to the inherited
    one is still saved: it is a choice that no longer follows the level above. ``asked_for``: the
    task is still an employee's request."""
    # Taking the locks reloads the task, which would drop a caller's unflushed changes.
    db.flush()
    house, task = _owner(db, admin, level, owner_id, lock=True, asked_for=asked_for)
    company_id = admin.company_id
    owner = task or house
    saved_for = owner.id if owner else company_id

    layers = _layers(db, company_id, house.id if house else None, task.id if task else None)
    before, after = layers[level], dict(layers[level])
    for key in clear:
        if key not in BY_KEY:
            raise _invalid(key, "This rule does not exist.")
        after.pop(key, None)
    for key, value in set_values.items():
        try:
            after[key] = validate(key, value, level)
        except InvalidSetting as error:
            raise _invalid(error.key, str(error)) from None
        if BY_KEY[key].kind == "people":
            _check_people(db, company_id, key, after[key], resolve(key, layers).value)

    changed = [
        key
        for key in dict.fromkeys([*clear, *set_values])
        if (key in before) != (key in after) or before.get(key) != after.get(key)
    ]
    if not changed:
        return
    if task is not None:
        # Imported here because the shares service reads the rules.
        from app.services.auction_shares import check_terms_reason, refuse_own_terms

        refuse_own_terms(db, admin, task)
        check_terms_reason(db, task, reason)
    if MANAGERS_BID in changed and resolve(MANAGERS_BID, {**layers, level: after}).value:
        _check_managers(db, company_id, house)
    if TOGETHER & set(changed):
        now = {**layers, level: after}
        try:
            _check_side_by_side(now)
        except InvalidSetting as error:
            raise _invalid(error.key, str(error)) from None
        _check_below(db, company_id, level, house, now)

    rows = {
        row.key: row
        for row in db.scalars(
            select(AuctionSettingValue)
            .where(
                AuctionSettingValue.company_id == company_id,
                _at(level, saved_for),
                AuctionSettingValue.key.in_(changed),
            )
            .execution_options(populate_existing=True)
        )
    }
    for key in changed:
        row = rows.get(key)
        if key not in after:
            db.delete(row)
        elif row is None:
            db.add(
                AuctionSettingValue(
                    company_id=company_id, level=level, owner_id=saved_for, key=key,
                    value=after[key], updated_by_admin_id=admin.id,
                )
            )
        else:
            row.value, row.updated_by_admin_id = after[key], admin.id
        db.add(
            AuctionSettingChange(
                company_id=company_id, level=level, owner_id=saved_for, key=key,
                before={"value": before[key]} if key in before else {},
                after={"value": after[key]} if key in after else {},
                admin_user_id=admin.id,
            )
        )
    record_audit_log(
        db, admin, "updated", "auction_settings",
        entity_id=saved_for,
        entity_name=task.name if task else house_label(house) if house else None,
        details={
            "level": level,
            "set": [key for key in changed if key in after],
            "cleared": [key for key in changed if key not in after],
            **({"reason": reason.strip()} if reason and reason.strip() else {}),
        },
        request=request,
    )
    if task is not None and reason and reason.strip():
        record_task_activity(
            db, task, "updated", admin=admin,
            details={"fields": ["rules"], "reason": reason.strip()},
        )
    db.flush()
