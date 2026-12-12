"""Explicit, bounded HCI maintenance. Never imported by tracking ingestion."""

from sqlalchemy import or_, select, true, update
from sqlalchemy.orm import Session

from app.models.hci_delivery import HciAssignment, HciCampaign, HciNotification
from app.models.hci_governance import HciReportRelease
from app.services.hci_access import HciContext
from app.services.hci_delivery import now, utc
from app.domain.hci.calendar import notification_schedule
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
                statement.order_by(HciAssignment.id)
                .limit(limit)
                .with_for_update(of=HciAssignment, skip_locked=True)
            )
        )

    expired = batch(
        query.where(
            HciAssignment.status.in_(["assigned", "in_progress"]),
            or_(HciAssignment.deadline <= current, HciCampaign.closes_at <= current),
        )
    )
    for row in expired:
        row.next_notification_at = None
        row.status, row.revision = "expired", row.revision + 1
    db.flush()
    purged = batch(
        query.where(HciAssignment.status != "purged", HciCampaign.purge_after <= current)
    )
    for row in purged:
        row.next_notification_at = None
        from app.services.hci_response_assets import erase

        erase(db, row.id, row.company_id)
        row.encrypted_answers = row.encrypted_result = None
        row.status, row.revision = "purged", row.revision + 1
    db.flush()
    pending = (
        db.execute(
            select(HciAssignment, HciCampaign)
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
                HciAssignment.next_notification_at <= current,
            )
            .order_by(HciAssignment.next_notification_at, HciAssignment.id)
            .limit(limit)
            .with_for_update(of=HciAssignment, skip_locked=True)
        ).all()
        if settings.hci_collection_enabled
        else []
    )
    seen = (
        set(
            db.execute(
                select(HciNotification.assignment_id, HciNotification.kind).where(
                    HciNotification.company_id == context.admin.company_id,
                    HciNotification.assignment_id.in_([row.id for row, _ in pending]),
                )
            ).all()
        )
        if pending
        else set()
    )
    reminders = []
    for row, campaign in pending:
        days = campaign.scheduling_snapshot.get("reminder_days", [1])
        kind, following = notification_schedule(
            utc(campaign.opens_at),
            utc(row.deadline or campaign.closes_at),
            current,
            campaign.timezone,
            days,
        )
        if kind and (row.id, kind) not in seen:
            reminders.append((row.id, kind))
        row.next_notification_at = following
    db.add_all(
        [
            HciNotification(company_id=context.admin.company_id, assignment_id=identity, kind=value)
            for identity, value in reminders
        ]
    )
    # The unique constraint also protects concurrent retries. No external messages.
    expired_reports = list(
        db.scalars(
            select(HciReportRelease.id)
            .join(HciCampaign, HciCampaign.id == HciReportRelease.campaign_id)
            .where(
                HciReportRelease.company_id == context.admin.company_id,
                HciCampaign.company_id == context.admin.company_id,
                HciCampaign.purge_after <= current,
                HciReportRelease.encrypted_payload.is_not(None),
            )
            .order_by(HciReportRelease.id)
            .limit(limit)
            .with_for_update(of=HciReportRelease, skip_locked=True)
        )
    )
    if expired_reports:
        db.execute(
            update(HciReportRelease)
            .where(
                HciReportRelease.company_id == context.admin.company_id,
                HciReportRelease.id.in_(expired_reports),
            )
            .values(encrypted_payload=None, encrypted_cohorts=None)
        )
    exam_attempts = _finalize_exam_attempts(db, context, current, limit)
    commit(db)
    return {
        "recurrence": cycles,
        "notifications_created": len(reminders),
        "attempts_expired": len(expired),
        "responses_purged": len(purged),
        "reports_purged": len(expired_reports),
        "exam_attempts_submitted": exam_attempts,
        "per_operation_limit": limit,
        "delivery": "in_app_only",
        "more_work_likely": bool(
            cycles.get("created")
            or cycles.get("missed_windows")
            or len(expired) == limit
            or len(purged) == limit
            or len(pending) == limit
            or len(expired_reports) == limit
        ),
    }


def _finalize_exam_attempts(db: Session, context: HciContext, current, limit: int) -> int:
    """Spec 013: submit saved answers of exam attempts past their deadline."""
    from app.services.assessment_station import finalize_expired

    return finalize_expired(db, current, limit, company_id=context.admin.company_id)
