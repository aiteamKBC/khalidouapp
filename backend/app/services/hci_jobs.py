"""Explicit, bounded HCI maintenance. Never imported by tracking ingestion."""

from sqlalchemy import or_, select, true
from sqlalchemy.orm import Session

from app.models.hci_delivery import HciAssignment, HciCampaign, HciNotification
from app.services.hci_access import HciContext
from app.services.hci_delivery import now, utc
from app.domain.hci.calendar import notification_schedule
from app.services.hci_foundation import commit
from app.services.hci_recurring import create_due
from app.core.config import settings


def maintain(db: Session, context: HciContext, limit: int = 100):
    context.require("hci.campaigns.manage", company_write=True)
    cycles = create_due(db, context, 1)
    # Spec 013: staff-survey windows and expired screenshot pauses.
    from app.services.assessment_open import maintain as maintain_open_track

    open_track = maintain_open_track(db, context.admin.company_id)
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
    # Spec 013: no automatic purge. Answers, results and released reports are kept
    # until HR or an admin deletes them (assessment_open.delete_attempt).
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
    # The unique constraint also protects concurrent retries.
    # Spec 013: the same events also reach the portal list and email, once each.
    from app.services.assessment_open import notify_assignment_events

    notified = notify_assignment_events(db, context.admin.company_id, reminders)
    exam_attempts = _finalize_exam_attempts(db, context, current, limit)
    commit(db)
    # Spec 014: candidates past their retention date (one transaction each).
    from app.services.assessment_candidates import delete_due as delete_due_candidates

    candidates_deleted = delete_due_candidates(
        db, current, min(limit, 20), company_id=context.admin.company_id
    )
    # Spec 013 (agent E): monthly and queued AI development plans, bounded.
    from app.services.assessment_plans import run_monthly
    from app.services.assessment_survey_reading import run_due as run_survey_readings

    # Spec 024: month snapshots (backfill, recompute, freeze), then their AI readings.
    from app.services import assessment_period_reading, assessment_periods
    from app.services import assessment_personal_analysis

    months = assessment_periods.run_due(db, context.admin.company_id)
    month_readings = assessment_period_reading.run_due(db, context.admin.company_id)
    personal_analyses = assessment_personal_analysis.run_due(db, context.admin.company_id)
    plans = run_monthly(db, context.admin.company_id, current, limit=2)
    return {
        "development_plans": plans,
        "survey_readings": run_survey_readings(db, context.admin.company_id),
        "questionnaire_months": months,
        "questionnaire_readings": month_readings,
        "personal_analyses": personal_analyses,
        "recurrence": cycles,
        "notifications_created": len(reminders),
        "attempts_expired": len(expired),
        "assessment_notifications": notified,
        "open_track": open_track,
        "exam_attempts_submitted": exam_attempts,
        "candidates_deleted": candidates_deleted,
        "per_operation_limit": limit,
        "delivery": "in_app_portal_email",
        "more_work_likely": bool(
            plans.get("more_work_likely")
            or (open_track.get("assignment_rules") or {}).get("more_work_likely")
            or months.get("more_work_likely")
            or month_readings.get("more_work_likely")
            or personal_analyses.get("more_work_likely")
            or cycles.get("created")
            or cycles.get("missed_windows")
            or len(expired) == limit
            or len(pending) == limit
            or candidates_deleted == min(limit, 20)
        ),
    }


def _finalize_exam_attempts(db: Session, context: HciContext, current, limit: int) -> int:
    """Spec 013: submit saved answers of exam attempts past their deadline."""
    from app.services.assessment_station import finalize_expired

    return finalize_expired(db, current, limit, company_id=context.admin.company_id)
