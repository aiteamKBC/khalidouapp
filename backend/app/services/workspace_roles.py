"""Only the company owner can grant task-only dashboard access."""

from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError

from app.core.exceptions import ApiError
from app.models import Employee, AdminUser
from app.models.work_flow import WorkGrant, WorkspaceRole
from app.services.audit import record_audit_log
from app.services.permissions import is_super_admin
from app.services.work_permissions import forbidden

LIMIT = 100


def _scope(owner):
    if not is_super_admin(owner) or owner.status != "active":
        raise forbidden()
    return WorkspaceRole.company_id == owner.company_id


def _show(role):
    return dict(
        id=str(role.id), name=role.name, test=role.test, propose=role.propose, notices=role.notices
    )


def available(db, owner):
    uses = (
        select(func.count())
        .select_from(WorkGrant)
        .where(
            WorkGrant.company_id == owner.company_id,
            WorkGrant.workspace_role_id == WorkspaceRole.id,
        )
        .correlate(WorkspaceRole)
        .scalar_subquery()
    )
    return [
        dict(**_show(role), assignments=n)
        for role, n in db.execute(
            select(WorkspaceRole, uses)
            .where(_scope(owner))
            .order_by(WorkspaceRole.slug)
            .limit(LIMIT)
        )
    ]


def create(db, owner, body, request=None):
    query = select(WorkspaceRole).where(_scope(owner))
    if not body.test and not body.propose:
        raise ApiError("ROLE_EMPTY", "Select requests, testing or both.", 422)
    if db.scalar(select(func.count()).select_from(query.subquery())) >= LIMIT:
        raise ApiError("ROLE_LIMIT", "Remove an unused role first.", 409)
    role = WorkspaceRole(
        company_id=owner.company_id,
        slug=" ".join(body.name.split()).casefold(),
        **body.model_dump(),
    )
    try:
        with db.begin_nested():
            db.add(role)
            db.flush()
    except IntegrityError as exc:
        raise ApiError("ROLE_EXISTS", "Choose a different role name.", 409) from exc
    record_audit_log(
        db,
        owner,
        "created",
        "task_workspace_role",
        entity_id=role.id,
        details=_show(role),
        request=request,
    )
    return _show(role)


def remove(db, owner, key, request=None):
    role = db.scalar(
        select(WorkspaceRole).where(_scope(owner), WorkspaceRole.id == key).with_for_update()
    )
    if not role:
        raise forbidden()
    if db.scalar(
        select(WorkGrant.id)
        .where(WorkGrant.workspace_role_id == key, WorkGrant.company_id == owner.company_id)
        .limit(1)
    ):
        raise ApiError("ROLE_IN_USE", "Reassign or remove all holders of this role first.", 409)
    record_audit_log(
        db,
        owner,
        "deleted",
        "task_workspace_role",
        entity_id=key,
        details=_show(role),
        request=request,
    )
    db.delete(role)


def validate_bindings(db, owner, grants, previous):
    bound = [g for g in grants if g.workspace_role_id]
    for g in grants:
        old = previous.get(g.employee_id)
        if old and old.workspace_role_id and "workspace_role_id" not in g.model_fields_set:
            raise ApiError("OUTDATED_EDITOR", "Reload this page before editing admin roles.", 409)
    if not bound:
        return
    roles = {
        r.id: r
        for r in db.scalars(
            select(WorkspaceRole)
            .where(_scope(owner), WorkspaceRole.id.in_({g.workspace_role_id for g in bound}))
            .order_by(WorkspaceRole.id)
            .with_for_update(read=True)
        )
    }
    # Never imply that this role can limit a separate, already privileged admin login.
    holders = {g.employee_id for g in bound}
    employees = select(Employee).where(
        Employee.id.in_(holders), Employee.company_id == owner.company_id
    )
    emails = [
        email
        for email in db.scalars(employees.with_only_columns(func.lower(Employee.email)))
        if email
    ]
    if db.scalar(
        select(AdminUser.id)
        .where(
            AdminUser.company_id == owner.company_id,
            AdminUser.status == "active",
            (AdminUser.employee_id.in_(holders)) | (func.lower(AdminUser.email).in_(emails)),
        )
        .limit(1)
    ):
        raise ApiError(
            "EXISTING_ADMIN",
            "An active dashboard administrator already has other permissions. Use their manager settings.",
            409,
        )
    for g in bound:
        role = roles.get(g.workspace_role_id)
        if (
            not role
            or (role.name, role.propose, role.test) != (g.role, g.propose, g.test)
            or any((g.triage, g.approve, g.approve_self, g.assign_self))
        ):
            raise ApiError(
                "INVALID_WORK_ROLE",
                "Use the selected role without additional manager permissions.",
                422,
            )
