from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import AdminPermissionOverride, AdminUser, Company, Team
from app.models.hci_foundation import HciAccessPolicy, HciDepartment
from app.schemas.hci_foundation import AccessUpdate, DepartmentCreate, DepartmentUpdate
from app.services.audit import record_audit_log
from app.services.hci_access import (
    CATALOG,
    DEPENDENCIES,
    GRANTABLE,
    HciContext,
    effective_capabilities,
    ordinary_defaults,
    require_owner,
)
from app.services.team_scope import accessible_team_ids_statement
from app.services.permissions import capabilities_for_role


def lock_company_metadata(db: Session, company_id: UUID) -> None:
    # PostgreSQL NO KEY UPDATE serializes HCIS metadata writers with each other,
    # while allowing the KEY SHARE locks required by new tracking facts' FKs.
    # No company primary key is changed by these use cases.
    db.scalar(select(Company.id).where(Company.id == company_id).with_for_update(key_share=True))


def paged(db: Session, statement, page: int, page_size: int):
    total = (
        db.scalar(
            statement.with_only_columns(func.count(), maintain_column_froms=True).order_by(None)
        )
        or 0
    )
    rows = db.execute(statement.offset((page - 1) * page_size).limit(page_size)).all()
    return rows, {
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": (total + page_size - 1) // page_size,
    }


def commit(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(
            "HCI_CONFLICT", "This record changed or already exists. Refresh and try again.", 409
        ) from None


def revision_matches(actual: int, expected: int) -> None:
    if actual != expected:
        raise ApiError(
            "HCI_REVISION_CONFLICT", "Another change was saved. Refresh before trying again.", 409
        )


def department_data(team) -> dict:
    return {
        "id": str(team.id),
        "name": team.name,
        "is_active": team.status == "active",
        "revision": 0,
    }


def list_departments(
    db: Session, context: HciContext, search: str, active: bool | None, page: int, page_size: int
):
    context.require("hci.departments.view")
    statement = select(Team).where(Team.id.in_(accessible_team_ids_statement(context.admin)))
    if search:
        statement = statement.where(Team.name.icontains(search, autoescape=True))
    if active is not None:
        statement = statement.where(Team.status == "active" if active else Team.status != "active")
    rows, meta = paged(db, statement.order_by(Team.name, Team.id), page, page_size)
    return [department_data(row[0]) for row in rows], meta


def read_department(db: Session, context: HciContext, department_id: UUID) -> dict:
    context.require("hci.departments.view")
    team = db.scalar(
        select(Team).where(
            Team.id == department_id, Team.id.in_(accessible_team_ids_statement(context.admin))
        )
    )
    if team is None:
        raise ApiError("HCI_DEPARTMENT_NOT_FOUND", "HR team was not found in your scope.", 404)
    return department_data(team)


def create_department(db: Session, context: HciContext, payload: DepartmentCreate) -> dict:
    context.require("hci.departments.manage", company_write=True)
    raise ApiError(
        "HCI_DEPARTMENT_MANAGED_IN_HR",
        "Departments use existing HR teams. Manage teams in HR Manager.",
        409,
    )


def update_department(
    db: Session, context: HciContext, department_id: UUID, payload: DepartmentUpdate
) -> dict:
    context.require("hci.departments.manage", company_write=True)
    read_department(db, context, department_id)
    raise ApiError(
        "HCI_DEPARTMENT_MANAGED_IN_HR",
        "Departments use existing HR teams. Manage teams in HR Manager.",
        409,
    )


def department_reference(db: Session, company_id: UUID, team_id: UUID):
    """Retained assessment FK, created only by explicit policy/allocation writes.

    Its ID is the canonical HR team ID. It is not a second editable hierarchy;
    names/status are always read from Team. Legacy unlinked rows remain intact.
    """
    team = db.scalar(
        select(Team)
        .where(Team.id == team_id, Team.company_id == company_id, Team.status == "active")
        .with_for_update(key_share=True)
    )
    if team is None:
        raise ApiError("HCI_DEPARTMENT_NOT_FOUND", "Choose an active HR team in this company.", 404)
    # Conflict-safe creation without aborting or committing the caller's transaction.
    from sqlalchemy.dialects.postgresql import insert as pg_insert
    from sqlalchemy.dialects.sqlite import insert as sqlite_insert

    insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
    db.execute(
        insert(HciDepartment)
        .values(
            id=team.id,
            company_id=company_id,
            source_team_id=team.id,
            name=team.name[:120],
            normalized_name="hr:" + str(team.id),
            is_active=True,
            revision=1,
        )
        .on_conflict_do_nothing(index_elements=["id"])
    )
    reference = db.scalar(
        select(HciDepartment).where(
            HciDepartment.id == team.id,
            HciDepartment.company_id == company_id,
            HciDepartment.source_team_id == team.id,
        )
    )
    if reference is None:
        raise ApiError(
            "HCI_DEPARTMENT_REFERENCE_CONFLICT",
            "The HR team reference needs administrative review.",
            409,
        )
    return reference


def list_access(db: Session, context: HciContext, search: str, page: int, page_size: int):
    require_owner(context)
    statement = select(AdminUser).where(
        AdminUser.company_id == context.admin.company_id, AdminUser.status == "active"
    )
    if search:
        statement = statement.where(AdminUser.name.icontains(search, autoescape=True))
    rows, meta = paged(db, statement.order_by(AdminUser.name, AdminUser.id), page, page_size)
    ids = [row[0].id for row in rows]
    policies = (
        {
            policy.admin_user_id: policy
            for policy in db.scalars(
                select(HciAccessPolicy).where(
                    HciAccessPolicy.company_id == context.admin.company_id,
                    HciAccessPolicy.admin_user_id.in_(ids),
                )
            ).all()
        }
        if ids
        else {}
    )
    overrides = {admin_id: {} for admin_id in ids}
    if ids:
        for admin_id, key, allowed in db.execute(
            select(
                AdminPermissionOverride.admin_user_id,
                AdminPermissionOverride.permission_key,
                AdminPermissionOverride.allowed,
            ).where(
                AdminPermissionOverride.company_id == context.admin.company_id,
                AdminPermissionOverride.admin_user_id.in_(ids),
            )
        ):
            overrides[admin_id][key] = allowed
    result = []
    for row in rows:
        admin, policy = row[0], policies.get(row[0].id)
        base = set(capabilities_for_role(admin.role)) if admin.permission_mode == "role" else set()
        for key, allowed in overrides[admin.id].items():
            base.add(key) if allowed else base.discard(key)
        result.append(
            {
                "id": str(admin.id),
                "name": admin.name,
                "role": admin.role,
                "data_scope": admin.data_scope,
                "is_owner": admin.is_super_admin,
                "revision": policy.revision if policy else 0,
                "grants": policy.grants if policy else {},
                "defaults": sorted(ordinary_defaults(admin, base)),
            }
        )
    return result, {**meta, "catalog": CATALOG}


def update_access(db: Session, context: HciContext, admin_id: UUID, payload: AccessUpdate) -> dict:
    require_owner(context)
    target = db.scalar(
        select(AdminUser)
        .where(
            AdminUser.id == admin_id,
            AdminUser.company_id == context.admin.company_id,
            AdminUser.status == "active",
        )
        .with_for_update()
    )
    if target is None:
        raise ApiError("HCI_ADMIN_NOT_FOUND", "Administrator was not found.", 404)
    if target.is_super_admin:
        raise ApiError(
            "HCI_OWNER_POLICY", "Owner access is protected and cannot be overridden.", 409
        )
    if set(payload.grants) - GRANTABLE:
        raise ApiError(
            "HCI_UNKNOWN_PERMISSION", "The policy contains an unknown HCI permission.", 422
        )
    effective = ordinary_defaults(target)
    for key, allowed in payload.grants.items():
        effective.add(key) if allowed else effective.discard(key)
    for key, dependencies in DEPENDENCIES.items():
        if key in effective and not dependencies <= effective:
            raise ApiError(
                "HCI_PERMISSION_DEPENDENCY",
                "Editing and assessor permissions also require their view permissions.",
                422,
            )
    policy = db.scalar(
        select(HciAccessPolicy)
        .where(
            HciAccessPolicy.company_id == context.admin.company_id,
            HciAccessPolicy.admin_user_id == target.id,
        )
        .with_for_update()
    )
    revision_matches(policy.revision if policy else 0, payload.expected_revision)
    if policy is None:
        policy = HciAccessPolicy(
            company_id=context.admin.company_id, admin_user_id=target.id, revision=0
        )
        db.add(policy)
    policy.grants = payload.grants.copy()
    policy.revision += 1
    record_audit_log(
        db,
        context.admin,
        "hci.access.updated",
        "hci_access_policy",
        entity_id=target.id,
        details={"revision": policy.revision, "changed_fields": sorted(payload.grants)},
    )
    commit(db)
    return {
        "id": str(target.id),
        "revision": policy.revision,
        "grants": policy.grants,
        "capabilities": sorted(effective_capabilities(target, policy.grants)),
    }
