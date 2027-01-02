"""An explicit grant is local to one company, one house and one active person."""

from uuid import UUID
from datetime import UTC, datetime
from app.services.auction_round_common import in_utc

from sqlalchemy import and_, exists, or_, select, update
from app.core.exceptions import ApiError
from app.models import AdminUser, AuctionHouse, Employee
from app.models.work_flow import WorkGrant, WorkCheck
from app.services.auction_scope import in_use, is_house_admin, managed_house
from app.services.audit import record_audit_log
from app.services.permissions import is_super_admin


def forbidden():
    return ApiError("WORK_ACCESS_DENIED", "You do not have access to this action.", 403)


def allowed_sql(actor, name):
    person = actor.id if isinstance(actor, Employee) else actor.employee_id
    return exists(
        select(WorkGrant.id)
        .join(Employee, Employee.id == WorkGrant.employee_id)
        .where(
            WorkGrant.company_id == actor.company_id,
            WorkGrant.house_id == AuctionHouse.id,
            Employee.company_id == actor.company_id,
            Employee.status == "active",
            WorkGrant.employee_id == person,
            getattr(WorkGrant, name).is_(True),
        )
        .correlate(AuctionHouse)
    )


def manages_sql(admin, name):
    return and_(
        managed_house(admin),
        or_(AuctionHouse.restricted_review.is_(False), allowed_sql(admin, name)),
    )


def allowed(db, admin, house, name):
    if not house.restricted_review:
        return name not in {"approve_self", "assign_self"}
    if not admin.employee_id or admin.company_id != house.company_id:
        return False
    return bool(
        db.scalar(
            select(AuctionHouse.id).where(
                AuctionHouse.id == house.id, managed_house(admin), allowed_sql(admin, name)
            )
        )
    )


def managers(db, house):
    from app.models import AuctionHouseManager

    accounts = db.scalars(
        select(AdminUser)
        .join(Employee, Employee.id == AdminUser.employee_id)
        .where(
            AdminUser.company_id == house.company_id,
            Employee.company_id == house.company_id,
            Employee.status == "active",
            in_use(),
        )
    )
    local = set(
        db.scalars(
            select(AuctionHouseManager.admin_user_id).where(
                AuctionHouseManager.house_id == house.id
            )
        )
    )
    return {
        account.employee_id: account.id
        for account in accounts
        if account.id in local or is_house_admin(account)
    }


def recipients(db, house, name):
    accounts = managers(db, house)
    if not house.restricted_review:
        return set(accounts.values())
    ids = db.scalars(
        select(WorkGrant.employee_id).where(
            WorkGrant.company_id == house.company_id,
            WorkGrant.house_id == house.id,
            getattr(WorkGrant, name).is_(True),
        )
    )
    return {accounts[person] for person in ids if person in accounts}


def house_access(db, owner, house_id: UUID, body=None, request=None):
    if not is_super_admin(owner) or owner.status != "active":
        raise forbidden()
    query = select(AuctionHouse).where(
        AuctionHouse.company_id == owner.company_id,
        AuctionHouse.id == house_id,
        AuctionHouse.status == "active",
    )
    house = db.scalar(
        (query.with_for_update() if body else query).execution_options(populate_existing=True)
    )
    if not house:
        raise forbidden()
    current = {
        g.employee_id: g
        for g in db.scalars(
            select(WorkGrant).where(
                WorkGrant.company_id == owner.company_id, WorkGrant.house_id == house_id
            )
        )
    }
    accounts = managers(db, house)
    if body:
        if body.version != in_utc(house.updated_at).isoformat():
            raise ApiError("STALE_ACCESS", "Access changed. Reload before saving.", 409)
        unique = {g.employee_id: g for g in body.grants}
        active = set(
            db.scalars(
                select(Employee.id).where(
                    Employee.company_id == owner.company_id,
                    Employee.status == "active",
                    Employee.id.in_(unique.keys()),
                )
            )
        )
        if len(unique) != len(body.grants) or set(unique) != active:
            raise ApiError("BAD_PERSON", "Choose distinct active employees in this company.", 422)
        from app.services.workspace_roles import validate_bindings

        validate_bindings(db, owner, body.grants, current)
        for g in body.grants:
            if (
                g.triage or g.approve or g.assign_self or g.approve_self
            ) and g.employee_id not in accounts:
                raise ApiError(
                    "MANAGER_REQUIRED",
                    "Publishing and approval require an existing manager of this house.",
                    422,
                )
            if g.approve_self and not g.approve:
                raise ApiError(
                    "APPROVAL_REQUIRED", "Self approval also requires final approval.", 422
                )
        if body.restricted and (
            not any(g.approve for g in body.grants) or not any(g.triage for g in body.grants)
        ):
            raise ApiError(
                "MISSING_REVIEWER", "Choose a request manager and a final approver.", 422
            )
        if body.test_required and (not body.restricted or not any(g.test for g in body.grants)):
            raise ApiError("MISSING_TESTER", "Choose a tester and enable restricted approval.", 422)
        # Revoke pending grants in one statement, even on large queues.
        db.execute(
            update(WorkCheck)
            .where(
                WorkCheck.company_id == owner.company_id,
                WorkCheck.house_id == house_id,
                WorkCheck.state == "waiting",
                WorkCheck.employee_id.not_in([g.employee_id for g in body.grants if g.test]),
            )
            .values(state="revoked")
        )

        house.updated_at = datetime.now(UTC)
        house.restricted_review = body.restricted
        house.test_required = body.test_required
        for idx in list(current):
            if idx not in unique:
                db.delete(current.pop(idx))
        for idx, g in unique.items():
            entry = current.setdefault(
                idx, WorkGrant(company_id=owner.company_id, house_id=house_id)
            )
            for field, value in g.model_dump().items():
                setattr(entry, field, value)
            db.add(entry)
        record_audit_log(
            db,
            owner,
            "updated",
            "work_access",
            entity_id=house_id,
            details=body.model_dump(mode="json"),
            request=request,
        )
        db.flush()
    from app.schemas.work_flow import Grant

    names = dict(
        db.execute(
            select(Employee.id, Employee.name).where(
                Employee.company_id == owner.company_id, Employee.id.in_(current.keys())
            )
        ).all()
    )
    return {
        "restricted": house.restricted_review,
        "test_required": house.test_required,
        "version": in_utc(house.updated_at).isoformat(),
        "manager_ids": list(accounts),
        "grants": [
            {
                **Grant.model_validate(row, from_attributes=True).model_dump(mode="json"),
                "name": names.get(idx, "Unavailable"),
            }
            for idx, row in current.items()
        ],
    }
