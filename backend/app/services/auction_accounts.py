"""Dashboard accounts that are not linked to an employee record.

The rules about own bids and own work follow ``AdminUser.employee_id``. An account without one could
belong to somebody who also bids or works here. Signing in to the dashboard links it to the employee
with the same email, so what is left are accounts nobody has used since.
"""

from collections.abc import Collection, Iterable
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.exceptions import ApiError
from app.models import AdminUser, AuctionHouse, AuctionHouseManager, Employee
from app.services.auction_scope import is_house_admin


def refuse_unlinked_account(db: Session, admin: AdminUser) -> None:
    """The account of an employee it is not linked to may do nothing here: it would be judged as
    if it were nobody's."""
    if admin.employee_id is None and db.scalar(
        select(Employee.id).where(
            Employee.company_id == admin.company_id,
            Employee.status == "active",
            func.lower(Employee.email) == admin.email.lower(),
        )
    ):
        raise ApiError(
            "ACCOUNT_NOT_LINKED",
            "Your dashboard account is not linked to your employee record yet. "
            "Sign out and sign in again to link it.",
            409,
        )


def unlinked_accounts(db: Session, company_id: UUID) -> list[AdminUser]:
    return list(
        db.scalars(
            select(AdminUser)
            .options(selectinload(AdminUser.permission_overrides))
            .where(
                AdminUser.company_id == company_id,
                AdminUser.status == "active",
                AdminUser.employee_id.is_(None),
            )
            .order_by(AdminUser.name, AdminUser.id)
        )
    )


def unlinked_managers(
    db: Session, company_id: UUID, house_ids: Iterable[UUID]
) -> dict[UUID, list[AdminUser]]:
    """The named managers without an employee record, by house. Houses without any are left out."""
    found: dict[UUID, list[AdminUser]] = {}
    for house_id, account in db.execute(
        select(AuctionHouseManager.house_id, AdminUser)
        .join(AdminUser, AdminUser.id == AuctionHouseManager.admin_user_id)
        .where(
            AuctionHouseManager.house_id.in_(list(house_ids)),
            AdminUser.company_id == company_id,
            AdminUser.status == "active",
            AdminUser.employee_id.is_(None),
        )
        .order_by(AdminUser.name, AdminUser.id)
    ):
        found.setdefault(house_id, []).append(account)
    return found


def refuse_unlinked_people(
    db: Session, house: AuctionHouse, employee_ids: Collection[UUID]
) -> None:
    """Nobody takes on work in a house that an unlinked account of theirs can run."""
    accounts = db.scalars(
        select(AdminUser)
        .options(selectinload(AdminUser.permission_overrides))
        .join(Employee, func.lower(Employee.email) == func.lower(AdminUser.email))
        .where(
            AdminUser.company_id == house.company_id,
            AdminUser.status == "active",
            AdminUser.employee_id.is_(None),
            Employee.company_id == house.company_id,
            Employee.id.in_(list(employee_ids)),
        )
    ).all()
    managers = {link.admin_user_id for link in house.manager_links}
    blocked = [one for one in accounts if one.id in managers or is_house_admin(one)]
    if blocked:
        raise ApiError(
            "MANAGER_NOT_LINKED",
            f"{blocked[0].name} also has a manager account that is not linked to their employee "
            "record. They have to sign in to the dashboard once before they can take on work here.",
            409,
        )


def managers_not_linked(accounts: Iterable[AdminUser], key: str) -> ApiError:
    names = ", ".join(dict.fromkeys(account.name for account in accounts))
    return ApiError(
        "MANAGERS_NOT_LINKED",
        "Managers may bid only when every manager of the house is linked to an employee record. "
        f"Not linked yet: {names}. Signing in to the dashboard once links an account.",
        409,
        {"key": key, "names": names},
    )
