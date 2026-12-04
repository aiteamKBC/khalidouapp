"""Append owned, delayed checkpoints without rewinding live session state."""

from bisect import bisect_left
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import ActivityEvent, AuditLog, Device, WorkSession
from app.schemas.session import HeartbeatHistoryRequest
from app.services.agent_versions import is_agent_version_supported
from app.services.session_tracking import create_activity_event, mark_device_seen, utc


def replay_heartbeat_history(
    db: Session, *, device: Device, session_id: UUID, payload: HeartbeatHistoryRequest,
) -> dict:
    # Match live ingestion's device -> session lock order. Imports cannot race
    # an administrative/session close into changing a closed session's history.
    db.execute(select(Device.id).where(
        Device.id == device.id, Device.company_id == device.company_id,
        Device.employee_id == device.employee_id,
    ).with_for_update())
    session = db.scalar(select(WorkSession).where(
        WorkSession.id == session_id, WorkSession.company_id == device.company_id,
        WorkSession.employee_id == device.employee_id, WorkSession.device_id == device.id,
    ).with_for_update())
    if session is None:
        raise ApiError("SESSION_NOT_FOUND", "Work session was not found for this device.", 404)
    event_ids = [str(frame.event_id) for frame in payload.heartbeats]
    existing = {row.idempotency_key: row for row in db.scalars(select(ActivityEvent).where(
        ActivityEvent.company_id == device.company_id,
        ActivityEvent.idempotency_key.in_(event_ids),
    )).all()}
    scope = (
        ActivityEvent.company_id == device.company_id,
        ActivityEvent.employee_id == device.employee_id,
        ActivityEvent.device_id == device.id,
        ActivityEvent.session_id == session.id,
    )
    latest_signal = db.scalar(select(func.max(ActivityEvent.event_timestamp)).where(*scope))
    checkpoints = [
        (utc(at), data or {}) for at, data in db.execute(
            select(ActivityEvent.event_timestamp, ActivityEvent.payload).where(
                *scope, ActivityEvent.event_type == "heartbeat",
            ).order_by(ActivityEvent.event_timestamp)
        ).all()
    ]
    accepted: list[str] = []
    inserted: list[str] = []
    retained: list[dict] = []
    for frame in sorted(payload.heartbeats, key=lambda item: utc(item.timestamp)):
        key, at = str(frame.event_id), utc(frame.timestamp)
        old = existing.get(key)
        reason = None
        if old is not None:
            if old.session_id != session.id or old.device_id != device.id or old.employee_id != device.employee_id:
                raise ApiError("EVENT_IDENTITY_CONFLICT", "Event belongs to a different tracking scope.", 409)
            if (old.event_type != "heartbeat" or utc(old.event_timestamp) != at
                    or any((old.payload or {}).get(name) != getattr(frame, name)
                           for name in ("active_seconds", "idle_seconds", "status"))):
                reason = "idempotency_payload_mismatch"
            else:
                accepted.append(key)
                continue
        elif session.ended_at is not None:
            reason = "closed_session_is_immutable"
        elif at < utc(session.started_at) or at > datetime.now(UTC) + timedelta(seconds=30):
            reason = "outside_session_bounds"
        elif latest_signal is None or at > utc(latest_signal):
            reason = "not_historical_yet"
        elif frame.active_seconds is None or not is_agent_version_supported(
            frame.agent_version, settings.required_agent_version,
        ):
            reason = "untrusted_counter_checkpoint"
        elif (frame.active_seconds > session.active_seconds
              or frame.active_seconds + frame.idle_seconds > (at - utc(session.started_at)).total_seconds() + 2
              or (frame.observed_idle_seconds is not None and
                  frame.active_seconds + frame.observed_idle_seconds > (at - utc(session.started_at)).total_seconds() + 2)):
            reason = "counter_exceeds_confirmed_bounds"
        elif frame.state_snapshot is not None and (
            frame.state_snapshot.session_id != session.id
            or frame.status != (
                "sleeping" if frame.state_snapshot.system_sleeping else
                "locked" if frame.state_snapshot.screen_locked else
                "idle" if frame.state_snapshot.manual_pause_active else frame.status
            )
            or (frame.status == "locked" and not frame.state_snapshot.screen_locked)
            or (frame.status == "sleeping" and not frame.state_snapshot.system_sleeping)
        ):
            reason = "tracking_state_conflict"
        if reason is None:
            index = bisect_left([point[0] for point in checkpoints], at)
            neighbors = []
            if index:
                neighbors.append((checkpoints[index - 1], True))
            if index < len(checkpoints):
                neighbors.append((checkpoints[index], False))
            for (other_at, other), before in neighbors:
                names = ["active_seconds", "idle_seconds"]
                if str(frame.observation_run_id) == other.get("observation_run_id"):
                    names.append("observed_idle_seconds")
                for name in names:
                    previous, value = other.get(name), getattr(frame, name)
                    if isinstance(previous, int) and value is not None:
                        delta = value - previous if before else previous - value
                        if delta < 0 or delta > abs((at - other_at).total_seconds()) + 2:
                            reason = "counter_not_monotonic"
                            break
                if reason:
                    break
        if reason:
            retained.append({"event_id": key, "reason": reason})
            continue
        event, duplicate = create_activity_event(
            db, device=device, session=session, event_type="heartbeat",
            event_timestamp=at, idempotency_key=key, payload=frame.model_dump(mode="json"),
        )
        existing[key] = event
        checkpoints.insert(bisect_left([point[0] for point in checkpoints], at), (at, event.payload))
        accepted.append(key)
        if not duplicate:
            inserted.append(key)
    if inserted:
        db.add(AuditLog(
            company_id=device.company_id, admin_user_id=None,
            action="heartbeat_history_replayed", entity_type="work_session", entity_id=session.id,
            details={"accepted_event_ids": inserted, "source": "owned_durable_outbox"},
        ))
    if accepted:
        mark_device_seen(device)
    # No session counters/status, timestamps, task, or ownership are changed.
    # ActivityEvent.created_at invalidates derived attendance caches normally.
    db.commit()
    return {"accepted_event_ids": accepted, "retained": retained}
