"""Which dashboard account belongs to which employee, for company admins (contract-managers.md)."""

from typing import Any
from uuid import UUID

from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session, selectinload

from app.application.ports.runtime import RequestMetadata
from app.core.exceptions import ApiError
from app.models import AdminUser, AuctionHouse, AuctionHouseManager, Employee, HouseBid, TaskAuction
from app.services import auction_houses
from app.services.auction_accounts import managers_not_linked
from app.services.auction_manager_accounts import take_over
from app.services.auction_round_common import LIVE_STATES
from app.services.auction_scope import get_managed_task, is_house_admin, managed_house, require_house_admin
from app.services.auction_settings import MANAGERS_BID, values_for_houses
from app.services.auction_viewers import remember_reader
from app.services.audit import record_audit_log
from app.services.permissions import can_manage_admin


def accounts(db: Session, admin: AdminUser) -> dict[str, Any]:
    """Every dashboard account in use: those of nobody first. Accounts that only open houses are
    not dashboard accounts and are not here."""
    require_house_admin(admin)
    rows = db.scalars(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .where(AdminUser.company_id == admin.company_id, AdminUser.status == "active")
        .order_by(func.lower(AdminUser.name), AdminUser.id)
    ).all()
    houses: dict[UUID, list[dict[str, str]]] = {}
    for account_id, house in db.execute(
        select(AuctionHouseManager.admin_user_id, AuctionHouse)
        .join(AuctionHouse, AuctionHouse.id == AuctionHouseManager.house_id)
        .where(AuctionHouse.company_id == admin.company_id, AuctionHouse.status == "active")
        .order_by(AuctionHouse.created_at, AuctionHouse.id)
    ).unique():
        houses.setdefault(account_id, []).append(auction_houses.house_name(house))
    alone = [row.email.lower() for row in rows if row.employee_id is None]
    same_email = {
        email.lower(): person_id
        for person_id, email in db.execute(
            select(Employee.id, Employee.email).where(
                Employee.company_id == admin.company_id,
                Employee.status == "active",
                func.lower(Employee.email).in_(alone),
            )
        )
    }
    ids = {row.employee_id for row in rows if row.employee_id} | set(same_email.values())
    people = auction_houses.people(db, admin.company_id, employee_ids=ids)

    def line(row: AdminUser) -> dict[str, Any]:
        person_id = row.employee_id or same_email.get(row.email.lower())
        return {
            "id": str(row.id),
            "name": row.name,
            "email": row.email,
            "role": row.role,
            "is_admin": is_house_admin(row),
            "houses": houses.get(row.id, []),
            # The linked employee, or for an account of nobody the one with the same email.
            "employee": people.get(("employee", person_id)) if person_id else None,
            "can_change": row.id != admin.id and can_manage_admin(admin, row),
        }

    return {
        "unlinked": [line(row) for row in rows if row.employee_id is None],
        "linked": [line(row) for row in rows if row.employee_id is not None],
    }


def _account(db: Session, admin: AdminUser, account_id: UUID) -> AdminUser:
    require_house_admin(admin)
    account = db.scalar(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .where(
            AdminUser.id == account_id,
            AdminUser.company_id == admin.company_id,
            AdminUser.status == "active",
        )
        .with_for_update(of=AdminUser)
        .execution_options(populate_existing=True)
    )
    if account is None:
        raise ApiError("ACCOUNT_NOT_FOUND", "This dashboard account was not found.", 404)
    if account.id == admin.id or not can_manage_admin(admin, account):
        raise ApiError(
            "ACCOUNT_PROTECTED",
            "You cannot change this account's link. Signing in to the dashboard with it links it "
            "to the employee with the same email.",
            403,
        )
    return account


def link(
    db: Session,
    admin: AdminUser,
    account_id: UUID,
    employee_id: UUID,
    *,
    request: RequestMetadata | None = None,
) -> None:
    account = _account(db, admin, account_id)
    if account.employee_id == employee_id:
        return
    if account.employee_id is not None:
        raise ApiError(
            "ACCOUNT_ALREADY_LINKED", "Unlink this account from its employee first.", 409
        )
    person = db.scalar(
        select(Employee)
        .where(
            Employee.id == employee_id,
            Employee.company_id == admin.company_id,
            Employee.status == "active",
        )
        .with_for_update(of=Employee)
    )
    if person is None:
        raise ApiError("EMPLOYEE_NOT_FOUND", "This employee was not found.", 404)
    _refuse_a_second_account(db, person, account)
    take_over(db, person, account)
    held = db.scalar(select(AdminUser).where(AdminUser.employee_id == person.id))
    if held is not None:
        if held.status == "active":
            raise ApiError(
                "EMPLOYEE_ALREADY_LINKED",
                f"{person.name} is already linked to another dashboard account.",
                409,
            )
        held.employee_id = None  # an account nobody can use any more
        db.flush()
    account.employee_id, account.keeps_own_sign_in = person.id, True
    db.flush()
    _close_open_bidding(db, account, person)
    record_audit_log(
        db, admin, "account_linked", "admin_user",
        entity_id=account.id, entity_name=account.email,
        details={"employee_id": str(person.id), "employee": person.name}, request=request,
    )
    db.flush()


def _refuse_a_second_account(db: Session, person: Employee, account: AdminUser) -> None:
    """An account with the employee's own email looks for them at its next sign-in, and is refused
    there when somebody else's account has them. So that one is linked, or changed, first."""
    other = db.scalar(
        select(AdminUser.name).where(
            AdminUser.company_id == person.company_id,
            AdminUser.id != account.id,
            AdminUser.employee_id.is_(None),
            AdminUser.status == "active",
            func.lower(AdminUser.email) == person.email.lower(),
        )
    )
    if other is not None:
        raise ApiError(
            "EMPLOYEE_HAS_OWN_ACCOUNT",
            f"Another dashboard account has {person.name}'s email address. Link that one instead.",
            409,
        )


def _close_open_bidding(db: Session, account: AdminUser, person: Employee) -> None:
    """Until now this account read bids as nobody's. In the auctions that are still undecided its
    owner can therefore not start bidding. A bid they already sent stays."""
    for task_id in db.scalars(
        select(TaskAuction.task_id)
        .join(AuctionHouse, AuctionHouse.id == TaskAuction.house_id)
        .where(
            managed_house(account),
            TaskAuction.state.in_(LIVE_STATES),
            ~exists().where(
                HouseBid.task_id == TaskAuction.task_id, HouseBid.employee_id == person.id
            ),
        )
    ).all():
        task, _house = get_managed_task(db, account, task_id)
        remember_reader(db, task, person.id)


def unlink(
    db: Session, admin: AdminUser, account_id: UUID, *, request: RequestMetadata | None = None
) -> None:
    account = _account(db, admin, account_id)
    if account.employee_id is None:
        return
    house_ids = db.scalars(
        select(AuctionHouseManager.house_id)
        .join(AuctionHouse, AuctionHouse.id == AuctionHouseManager.house_id)
        .where(AuctionHouseManager.admin_user_id == account.id, AuctionHouse.status == "active")
    ).all()
    # The same promise as when the rule was turned on: every manager is somebody it can recognise.
    if any(
        own[MANAGERS_BID] for own in values_for_houses(db, admin.company_id, house_ids).values()
    ):
        raise managers_not_linked([account], "accounts")
    person = db.get(Employee, account.employee_id)
    # Signing in may find the employee with the same email again, and must not copy anything then.
    account.employee_id, account.keeps_own_sign_in = None, True
    record_audit_log(
        db, admin, "account_unlinked", "admin_user",
        entity_id=account.id, entity_name=account.email,
        details={
            "employee_id": str(person.id) if person else None,
            "employee": person.name if person else None,
        },
        request=request,
    )
    db.flush()
