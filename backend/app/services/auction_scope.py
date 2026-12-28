"""Who may see and run an auction house (spec 023 section 2).

* An admin (company-wide full admin, HR included) sees and runs every house.
* A manager sees and runs only the houses that name them.
* An employee takes part in a house that is open to everyone or that includes one of
  their active teams. Taking part never shows another person's work.
"""

from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuctionHouseTeam,
    Employee,
    Task,
    TaskAward,
    TaskAwardShare,
    Team,
    TeamMember,
)
from app.models.admin_user import HOUSE_ONLY
from app.services.permissions import is_full_admin, is_super_admin


def require_enabled() -> None:
    """While the flag is off the feature does not exist."""
    if not settings.auction_houses_enabled:
        raise ApiError("NOT_FOUND", "Not found.", 404)


def is_house_admin(admin: AdminUser) -> bool:
    return admin.status != HOUSE_ONLY and (is_super_admin(admin) or is_full_admin(admin))


def in_use() -> ColumnElement[bool]:
    """SQL condition on ``AdminUser``: somebody can act with this account, in the dashboard or, for
    a manager who has none, through their portal sign-in."""
    person = aliased(Employee)
    return or_(
        AdminUser.status == "active",
        and_(
            AdminUser.status == HOUSE_ONLY,
            AdminUser.employee_id.in_(select(person.id).where(person.status == "active")),
        ),
    )


def require_house_admin(admin: AdminUser) -> None:
    if not is_house_admin(admin):
        raise ApiError("ADMINS_ONLY", "Only company admins can do this.", 403)


def managed_house(admin: AdminUser) -> ColumnElement[bool]:
    """SQL condition on ``AuctionHouse``: the houses this admin account may see and run."""
    scope = AuctionHouse.company_id == admin.company_id
    if is_house_admin(admin):
        return scope
    return and_(
        scope,
        exists().where(
            AuctionHouseManager.house_id == AuctionHouse.id,
            AuctionHouseManager.admin_user_id == admin.id,
        ),
    )


def member_house(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``AuctionHouse``: the active houses this employee takes part in."""
    return and_(
        AuctionHouse.company_id == employee.company_id,
        AuctionHouse.status == "active",
        or_(
            AuctionHouse.everyone.is_(True),
            exists()
            .where(
                AuctionHouseTeam.house_id == AuctionHouse.id,
                AuctionHouseTeam.team_id == TeamMember.team_id,
                Team.id == TeamMember.team_id,
                Team.status == "active",
                TeamMember.employee_id == employee.id,
                TeamMember.status == "active",
            )
            .correlate(AuctionHouse),
        ),
    )


def house_members(house: AuctionHouse) -> ColumnElement[bool]:
    """SQL condition on ``Employee``: the active people who may hold work in this house."""
    scope = and_(Employee.company_id == house.company_id, Employee.status == "active")
    if house.everyone:
        return scope
    return and_(
        scope,
        exists()
        .where(
            AuctionHouseTeam.house_id == house.id,
            AuctionHouseTeam.team_id == TeamMember.team_id,
            Team.id == TeamMember.team_id,
            Team.status == "active",
            TeamMember.employee_id == Employee.id,
            TeamMember.status == "active",
        )
        .correlate(Employee),
    )


def get_managed_house(db: Session, admin: AdminUser, house_id: UUID) -> AuctionHouse:
    # One answer for "no such house" and "not yours", so ids cannot be probed.
    house = db.scalar(select(AuctionHouse).where(AuctionHouse.id == house_id, managed_house(admin)))
    if house is None:
        raise ApiError("HOUSE_NOT_FOUND", "This house was not found.", 404)
    return house


# The status of a task an employee asked for, until both sides agree. Its own service reads it.
REQUESTED = "requested"


def get_managed_task(
    db: Session, admin: AdminUser, task_id: UUID, *, lock: bool = False, asked_for: bool = False
) -> tuple[Task, AuctionHouse]:
    """A house task this admin account may run. ``lock`` takes the task row, then the house row.
    ``asked_for``: one that is still a request, which no other screen may open or change."""
    state = Task.status == REQUESTED if asked_for else Task.status != REQUESTED
    return _task(
        db, task_id, managed_house(admin), and_(Task.company_id == admin.company_id, state), lock
    )


def holds_task(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``Task``: house work this employee holds.

    Losing team membership does not take away work already held (spec section 11).
    """
    return and_(
        Task.company_id == employee.company_id,
        Task.house_id.is_not(None),
        Task.status == "active",
        Task.assignee_employee_id == employee.id,
    )


def helps_with(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``Task``: house work this employee has a share in, but does not hold."""
    return and_(
        Task.company_id == employee.company_id,
        Task.house_id.is_not(None),
        Task.status == "active",
        exists()
        .where(
            TaskAwardShare.task_id == Task.id,
            TaskAwardShare.employee_id == employee.id,
            TaskAwardShare.state == "accepted",
            TaskAward.id == TaskAwardShare.award_id,
            TaskAward.state == "active",
        )
        .correlate(Task),
    )


def works_on(employee: Employee) -> ColumnElement[bool]:
    """SQL condition on ``Task``: work this employee holds or helps with."""
    return or_(holds_task(employee), helps_with(employee))


def get_held_task(
    db: Session, employee: Employee, task_id: UUID, *, lock: bool = False
) -> tuple[Task, AuctionHouse]:
    return _task(
        db, task_id, AuctionHouse.company_id == employee.company_id, holds_task(employee), lock
    )


def get_own_work(
    db: Session, employee: Employee, task_id: UUID, *, lock: bool = False
) -> tuple[Task, AuctionHouse]:
    """Like ``get_held_task``, and also for the people helping with it."""
    return _task(
        db, task_id, AuctionHouse.company_id == employee.company_id, works_on(employee), lock
    )


def _task(db, task_id, house_condition, task_condition, lock) -> tuple[Task, AuctionHouse]:
    if lock:
        # Task first, then house, everywhere, so two writers cannot deadlock.
        db.execute(
            select(Task.id)
            .where(Task.id == task_id, task_condition)
            .with_for_update()
        )
    row = db.execute(
        select(Task, AuctionHouse)
        .join(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(Task.id == task_id, task_condition, house_condition)
        .execution_options(populate_existing=lock)
    ).unique().one_or_none()
    if row is None:
        raise ApiError("TASK_NOT_FOUND", "This task was not found.", 404)
    task, house = row
    if lock:
        db.execute(select(AuctionHouse.id).where(AuctionHouse.id == house.id).with_for_update())
    return task, house
