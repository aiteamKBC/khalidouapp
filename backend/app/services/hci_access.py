"""HCI authority is explicit; global HR/admin role defaults never include keys."""

from dataclasses import dataclass
from hashlib import sha256

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import AdminUser
from app.models.hci_foundation import HciAccessPolicy
from app.services.permissions import capabilities_for_admin, has_company_data_scope


GRANTABLE = frozenset(
    {
        "hci.profiles.view",
        "hci.profiles.manage",
        "hci.departments.view",
        "hci.departments.manage",
        "hci.content.view",
        "hci.content.manage",
        "hci.content.publish",
        "hci.assessor.view",
        "hci.assessor.manage",
        "hci.campaigns.view",
        "hci.campaigns.manage",
        "hci.results.view",
        "hci.results.restricted",
        "hci.actions.manage",
        "hci.settings.view",
        "hci.settings.manage",
        "hci.analytics.view",
        "hci.wellbeing.view",
    }
)
CATALOG = [
    {"key": key, "label": label}
    for key, label in (
        ("hci.profiles.view", "View employee profiles"),
        ("hci.profiles.manage", "Update classification (requires HR authority)"),
        ("hci.departments.view", "View departments"),
        ("hci.departments.manage", "Review team assessment eligibility"),
        ("hci.content.view", "View assessment content"),
        ("hci.content.manage", "Edit draft content"),
        ("hci.content.publish", "Review and publish content"),
        ("hci.assessor.view", "View restricted assessor material"),
        ("hci.assessor.manage", "Edit restricted assessor material"),
        ("hci.campaigns.view", "View assessment campaigns"),
        ("hci.campaigns.manage", "Configure and allocate assessments"),
        ("hci.results.view", "View permitted development results"),
        ("hci.results.restricted", "View explicitly authorized confidential results"),
        ("hci.actions.manage", "Manage agreed development actions"),
        ("hci.settings.view", "View assessment settings"),
        ("hci.settings.manage", "Version and approve assessment settings"),
        ("hci.analytics.view", "View permitted aggregate reports"),
        ("hci.wellbeing.view", "View explicitly authorised mental well-being results"),
    )
]
DEPENDENCIES = {
    "hci.profiles.manage": {"hci.profiles.view", "hci.departments.view"},
    "hci.departments.manage": {"hci.departments.view"},
    "hci.content.manage": {"hci.content.view"},
    "hci.content.publish": {"hci.content.view"},
    "hci.assessor.view": {"hci.content.view"},
    "hci.assessor.manage": {"hci.assessor.view", "hci.content.manage"},
    "hci.campaigns.manage": {"hci.campaigns.view", "hci.content.view", "hci.profiles.view"},
    "hci.results.view": {"hci.profiles.view"},
    "hci.results.restricted": {"hci.results.view"},
    "hci.actions.manage": {"hci.profiles.view"},
    "hci.settings.manage": {"hci.settings.view"},
    "hci.analytics.view": {"hci.results.view"},
    "hci.wellbeing.view": {"hci.results.restricted"},
}


@dataclass(frozen=True)
class HciContext:
    admin: AdminUser
    capabilities: frozenset[str]

    def require(self, capability: str, *, company_write: bool = False) -> None:
        if capability not in self.capabilities:
            raise ApiError("HCI_FORBIDDEN", "You do not have access to this HCI operation.", 403)
        if company_write and not has_company_data_scope(self.admin):
            raise ApiError(
                "HCI_COMPANY_SCOPE_REQUIRED", "Company scope is required for this operation.", 403
            )


def ordinary_defaults(admin: AdminUser, base_capabilities: set[str] | None = None) -> set[str]:
    capabilities = (
        set(capabilities_for_admin(admin)) if base_capabilities is None else base_capabilities
    )
    result = set()
    if "people.view" in capabilities:
        result.update({"hci.profiles.view", "hci.departments.view"})
    if (
        "people.manage" in capabilities
        and "people.view" in capabilities
        and has_company_data_scope(admin)
    ):
        result.update({"hci.profiles.manage", "hci.departments.manage"})
    return result


def effective_capabilities(admin: AdminUser, grants: dict[str, bool]) -> frozenset[str]:
    if admin.is_super_admin:
        return GRANTABLE | {"hci.access.manage"}
    effective = ordinary_defaults(admin)
    for key, allowed in grants.items():
        if key in GRANTABLE:
            effective.add(key) if allowed is True else effective.discard(key)
    # An inconsistent historical/manual policy must fail closed as well.
    changed = True
    while changed:
        changed = False
        for key, dependencies in DEPENDENCIES.items():
            if key in effective and not dependencies <= effective:
                effective.discard(key)
                changed = True
    return frozenset(effective)


def context_for(db: Session, admin: AdminUser) -> HciContext:
    policy = db.scalar(
        select(HciAccessPolicy).where(
            HciAccessPolicy.company_id == admin.company_id,
            HciAccessPolicy.admin_user_id == admin.id,
        )
    )
    return HciContext(admin, effective_capabilities(admin, policy.grants if policy else {}))


def require_owner(context: HciContext) -> None:
    if not context.admin.is_super_admin:
        raise ApiError("HCI_OWNER_REQUIRED", "Only the owner can grant HCI access.", 403)
    context.require("hci.access.manage", company_write=True)


def client_scope_key(db: Session, context: HciContext) -> str:
    from app.services.team_scope import accessible_team_ids_statement

    teams = (
        []
        if has_company_data_scope(context.admin)
        else sorted(
            str(value) for value in db.scalars(accessible_team_ids_statement(context.admin))
        )
    )
    boundary = [
        str(context.admin.company_id),
        str(context.admin.id),
        context.admin.data_scope,
        *sorted(context.capabilities),
        *teams,
    ]
    return sha256("\0".join(boundary).encode("utf-8")).hexdigest()
