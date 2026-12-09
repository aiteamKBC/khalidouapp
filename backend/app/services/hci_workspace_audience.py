"""Explicit whole-department allocation, all-or-nothing across bounded chunks."""

from hashlib import sha256
from sqlalchemy import select

from app.core.exceptions import ApiError
from app.models import Employee
from app.schemas.hci_delivery import AssignInput
from app.services.employee_profiles import resolved_team_expression
from app.services.hci_delivery import allocate, campaign_or_404
from app.services.hci_foundation import commit, read_department, revision_matches
from app.services.team_scope import apply_employee_scope

MAX_AUDIENCE = 1000


def roster(db, context, campaign_id, department_id, *, lock=False):
    context.require("hci.campaigns.manage", company_write=True)
    context.require("hci.profiles.view")
    campaign = campaign_or_404(db, context, campaign_id, lock=lock)
    if campaign.assessment_plan_id:
        raise ApiError(
            "HCI_PACKAGE_MANAGED", "Assign this complete package from Calendar & packages.", 409
        )
    department = read_department(db, context, department_id)
    if not department["is_active"]:
        raise ApiError("HCI_DEPARTMENT_INACTIVE", "Choose an active HR department.", 409)
    statement = apply_employee_scope(
        select(
            Employee.id, Employee.name, Employee.job_title, Employee.professional_revision
        ).where(
            Employee.company_id == context.admin.company_id,
            Employee.status == "active",
            resolved_team_expression() == department_id,
        ),
        db,
        context.admin,
        Employee.id,
    )
    if lock:
        statement = statement.with_for_update(of=Employee, key_share=True)
    rows = db.execute(statement.order_by(Employee.id).limit(MAX_AUDIENCE + 1)).all()
    if len(rows) > MAX_AUDIENCE:
        raise ApiError(
            "HCI_AUDIENCE_TOO_LARGE",
            "This department exceeds 1,000 people. Use reviewed assessment packages for a larger audience.",
            422,
        )
    fingerprint = sha256(
        (
            str(department_id)
            + ":"
            + ",".join(f"{row.id}:{row.professional_revision}" for row in rows)
        ).encode()
    ).hexdigest()
    return campaign, rows, fingerprint


def preview(db, context, campaign_id, department_id, page):
    campaign, rows, fingerprint = roster(db, context, campaign_id, department_id)
    return {
        "campaign_revision": campaign.revision,
        "roster_fingerprint": fingerprint,
        "total": len(rows),
        "page": page,
        "total_pages": (len(rows) + 24) // 25,
        "people": [
            {"id": str(row.id), "name": row.name, "job_title": row.job_title}
            for row in rows[(page - 1) * 25 : page * 25]
        ],
    }


def allocate_department(db, context, campaign_id, payload):
    campaign, rows, fingerprint = roster(db, context, campaign_id, payload.department_id, lock=True)
    revision_matches(campaign.revision, payload.expected_revision)
    if fingerprint != payload.roster_fingerprint:
        raise ApiError(
            "HCI_AUDIENCE_CHANGED",
            "The HR department changed. Review its current recipients before assigning.",
            409,
        )
    excluded = set(payload.excluded_ids)
    if not excluded <= {row.id for row in rows}:
        raise ApiError(
            "HCI_INVALID_EXCLUSIONS", "Exclusions must belong to the reviewed department.", 422
        )
    ids = [row.id for row in rows if row.id not in excluded]
    if not ids:
        raise ApiError("HCI_EMPTY_AUDIENCE", "Choose at least one active employee.", 422)
    counts = {"created": 0, "already_assigned": 0, "campaign_revision": campaign.revision}
    try:
        for start in range(0, len(ids), 100):
            result = allocate(
                db,
                context,
                campaign_id,
                AssignInput(
                    employee_ids=ids[start : start + 100], expected_revision=campaign.revision
                ),
                persist=False,
            )
            counts["created"] += result["created"]
            counts["already_assigned"] += result["already_assigned"]
        commit(db)
    except Exception:
        db.rollback()
        raise
    return counts
