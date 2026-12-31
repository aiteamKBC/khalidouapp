"""House managers are employees (specs/023-auction-houses/contract-managers.md).

Everything that records who did what for a house keys on an ``AdminUser``. An employee who has a
dashboard account manages with it. For one who has none, a house-only account is kept behind the
scenes: linked to them, with no password and the status ``HOUSE_ONLY``. Every sign-in and every
other list in the dashboard asks for ``active``, so that account opens nothing but the routes of
``auction_deps``, and those only with the employee's own portal sign-in.
"""

from collections.abc import Iterable, Mapping
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, exists, func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.core.exceptions import ApiError
from app.domain.auction_houses.catalogue import BY_KEY
from app.models import (
    AdminUser,
    AuctionHouseManager,
    AuctionSettingValue,
    Employee,
    TaskAcceptanceStep,
    TaskNotification,
)
from app.models.admin_user import HOUSE_ONLY

# Never the hash of a password: nothing can be typed that matches it.
NO_PASSWORD = "!"
# The address of an account that never was a dashboard account. ``.invalid`` belongs to nobody.
_DOMAIN = "accounts.invalid"


def only_for_houses() -> ColumnElement[bool]:
    """SQL condition on ``AdminUser``: no dashboard account, also after its person left. Some were
    one once and still have their old email address."""
    return or_(
        AdminUser.status == HOUSE_ONLY,
        func.coalesce(AdminUser.status_before_archive, "") == HOUSE_ONLY,
        AdminUser.email.endswith(f"@{_DOMAIN}", autoescape=True),
    )


def portal_manager(db: Session, employee: Employee) -> AdminUser | None:
    """The house-only account of this person, while they manage a house."""
    return db.scalar(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .where(
            AdminUser.company_id == employee.company_id,
            AdminUser.employee_id == employee.id,
            AdminUser.status == HOUSE_ONLY,
            exists().where(AuctionHouseManager.admin_user_id == AdminUser.id),
        )
    )


def manager_accounts(
    db: Session, company_id: UUID, employee_ids: Iterable[UUID]
) -> dict[UUID, AdminUser]:
    """The account each of these employees manages with, made or linked where it is missing."""
    wanted = list(dict.fromkeys(employee_ids))
    people = {
        person.id: person
        for person in db.scalars(
            select(Employee).where(
                Employee.company_id == company_id,
                Employee.status == "active",
                Employee.id.in_(wanted),
            )
        )
    }
    if len(people) != len(wanted):
        raise ApiError(
            "INVALID_MANAGER",
            "One of these people is no longer active. Reload and choose again.",
            422,
        )
    accounts = db.scalars(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .where(
            AdminUser.company_id == company_id,
            or_(
                AdminUser.employee_id.in_(wanted),
                func.lower(AdminUser.email).in_([one.email.lower() for one in people.values()]),
            ),
        )
    ).all()
    linked = {one.employee_id: one for one in accounts if one.employee_id is not None}
    same_email = {one.email.lower(): one for one in accounts if one.employee_id is None}
    return {
        person_id: _account(
            db, people[person_id], linked.get(person_id), same_email.get(people[person_id].email.lower())
        )
        for person_id in wanted
    }


def _account(
    db: Session, person: Employee, linked: AdminUser | None, same_email: AdminUser | None
) -> AdminUser:
    if linked is not None and linked.status in ("active", HOUSE_ONLY):
        return linked
    if linked is None and same_email is not None and same_email.status == "active":
        # What their next sign-in to the dashboard would do, without copying one sign-in to the other.
        same_email.employee_id, same_email.keeps_own_sign_in = person.id, True
        db.flush()
        return same_email
    if linked is not None and linked.is_super_admin:
        raise ApiError(
            "INVALID_MANAGER", f"{person.name}'s dashboard account is switched off.", 422
        )
    # A dashboard account that was taken away keeps its row, and opens only the houses from now on.
    account = linked or AdminUser(
        company_id=person.company_id,
        employee_id=person.id,
        email=f"house-manager-{uuid4()}@{_DOMAIN}",
    )
    account.name = person.name
    account.role, account.data_scope = "team_owner", "assigned_teams"
    account.permission_mode, account.permission_overrides = "role", []
    account.password_hash, account.status = NO_PASSWORD, HOUSE_ONLY
    account.archived_at = account.status_before_archive = None
    account.keeps_own_sign_in = False
    db.add(account)
    db.flush()
    return account


def new_account(db: Session, employee: Employee | None, fields: Mapping[str, Any]) -> AdminUser:
    """For the screens that give somebody a dashboard account: the house-only one becomes it, so
    this person's houses and history stay theirs."""
    account = (
        db.scalar(
            select(AdminUser).where(
                AdminUser.employee_id == employee.id,
                # Also one that was archived with its person, who now comes back.
                only_for_houses(),
            )
        )
        if employee is not None
        else None
    )
    if account is None:
        if employee is not None and db.scalar(
            select(AdminUser.id).where(AdminUser.employee_id == employee.id)
        ):
            # Their account has another email address, so the search by email did not find it.
            raise ApiError(
                "EMPLOYEE_ALREADY_LINKED",
                f"{employee.name} already has a dashboard account with another email address.",
                409,
            )
        return AdminUser(**fields)
    for name, value in fields.items():
        setattr(account, name, value)
    account.archived_at = account.status_before_archive = None
    return account


def take_over(db: Session, employee: Employee, account: AdminUser) -> bool:
    """``account`` replaces the house-only one of this person: their houses, the steps that wait for
    them and their notices move to it. False when they had none."""
    old = db.scalar(
        select(AdminUser).where(
            AdminUser.employee_id == employee.id,
            AdminUser.status == HOUSE_ONLY,
            AdminUser.id != account.id,
        )
    )
    if old is None:
        return False
    has = select(AuctionHouseManager.house_id).where(
        AuctionHouseManager.admin_user_id == account.id
    )
    for link in db.scalars(
        select(AuctionHouseManager).where(AuctionHouseManager.admin_user_id == old.id)
    ).all():
        if link.house_id in set(db.scalars(has)):
            db.delete(link)
        else:
            link.admin_user_id = account.id
    db.execute(
        update(TaskAcceptanceStep)
        .where(TaskAcceptanceStep.admin_user_id == old.id, TaskAcceptanceStep.decided_at.is_(None))
        .values(admin_user_id=account.id)
    )
    db.execute(
        update(TaskNotification)
        .where(TaskNotification.admin_user_id == old.id)
        .values(admin_user_id=account.id)
    )
    _rename_in_rules(db, old, account)
    old.employee_id, old.status = None, "deleted"
    db.flush()
    return True


def _rename_in_rules(db: Session, old: AdminUser, account: AdminUser) -> None:
    """The rules that name people, such as who accepts the work, name the account that stays."""
    before, after = f"admin:{old.id}", f"admin:{account.id}"
    for rule in db.scalars(
        select(AuctionSettingValue).where(
            AuctionSettingValue.company_id == old.company_id,
            AuctionSettingValue.key.in_([key for key, one in BY_KEY.items() if one.kind == "people"]),
        )
    ):
        if before in (rule.value or ()):
            rule.value = list(
                dict.fromkeys(after if one == before else one for one in rule.value)
            )
