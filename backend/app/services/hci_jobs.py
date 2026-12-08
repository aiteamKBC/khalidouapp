"""Explicit, bounded HCI maintenance. Never imported by tracking ingestion."""

from datetime import timedelta

from sqlalchemy import case, exists, or_, select, true
from sqlalchemy.orm import Session

from app.models.hci_delivery import HciAssignment, HciCampaign, HciNotification
from app.services.hci_access import HciContext
from app.services.hci_delivery import now
from app.services.hci_foundation import commit
from app.services.hci_recurring import create_due
from app.core.config import settings


def maintain(db: Session, context: HciContext, limit: int = 100):
    context.require("hci.campaigns.manage", company_write=True)
    cycles = create_due(db, context, 1)
    current = now()
    query = (
        select(HciAssignment)
        .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
        .where(
            HciAssignment.company_id == context.admin.company_id,
            HciCampaign.company_id == context.admin.company_id,
            HciCampaign.classification != "anonymous",
        )
    )

    def batch(statement):
        return list(
            db.scalars(
                statement.order_by(HciAssignment.id).limit(limit).with_for_update(of=HciAssignment)
            )
        )

    expired = batch(
        query.where(
            HciAssignment.status.in_(["assigned", "in_progress"]),
            or_(HciAssignment.deadline <= current, HciCampaign.closes_at <= current),
        )
    )
    for row in expired:
        row.status, row.revision = "expired", row.revision + 1
    db.flush()
    purged = batch(
        query.where(HciAssignment.status != "purged", HciCampaign.purge_after <= current)
    )
    for row in purged:
        row.encrypted_answers = row.encrypted_result = None
        row.status, row.revision = "purged", row.revision + 1
    db.flush()
    kind = case(
        (HciCampaign.closes_at <= current + timedelta(days=1), "due_soon"), else_="available"
    )
    already = exists(
        select(HciNotification.id)
        .where(
            HciNotification.company_id == context.admin.company_id,
            HciNotification.assignment_id == HciAssignment.id,
            HciNotification.kind == kind,
        )
        .correlate(HciAssignment, HciCampaign)
    )
    reminders = (
        db.execute(
            select(HciAssignment.id, kind.label("kind"))
            .join(HciCampaign, HciCampaign.id == HciAssignment.campaign_id)
            .where(
                HciAssignment.company_id == context.admin.company_id,
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.classification != "anonymous",
                true()
                if settings.hci_confidential_collection_enabled
                else HciCampaign.classification == "identified",
                HciCampaign.status == "active",
                HciCampaign.opens_at <= current,
                HciCampaign.closes_at > current,
                HciAssignment.status.in_(["assigned", "in_progress"]),
                ~already,
            )
            .order_by(HciAssignment.id)
            .limit(limit)
        ).all()
        if settings.hci_collection_enabled
        else []
    )
    db.add_all(
        [
            HciNotification(company_id=context.admin.company_id, assignment_id=identity, kind=value)
            for identity, value in reminders
        ]
    )
    # The unique constraint also protects concurrent retries. No external messages.
    commit(db)
    return {
        "recurrence": cycles,
        "notifications_created": len(reminders),
        "attempts_expired": len(expired),
        "responses_purged": len(purged),
        "per_operation_limit": limit,
        "delivery": "in_app_only",
    }
