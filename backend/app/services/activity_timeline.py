from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, NamedTuple, TypedDict
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import (
    ActivityEvent, AttendanceCorrection, AuctionHouse, LeaveRequest, Task, TrackingSettings, WorkSession,
)
from app.services.agent_versions import (
    DEFAULT_REQUIRED_AGENT_VERSION,
    agent_version_counters_trusted,
)
from app.services.auction_labels import NO_TASK, house_name
from app.services.heartbeat_evidence import heartbeat_evidence_payload


def _required_agent_version() -> str:
    return settings.required_agent_version or DEFAULT_REQUIRED_AGENT_VERSION


EVENT_STATES = {
    "session_started": "worked",
    "idle_started": "idle",
    "idle_ended": "worked",
    "manual_pause_started": "idle",
    "manual_pause_ended": "worked",
    "screen_locked": "locked",
    "screen_unlocked": "worked",
    "system_suspended": "sleeping",
    "system_resumed": "worked",
}
TERMINAL_EVENTS = {"agent_stopped", "session_ended"}
TIMELINE_EVENTS = set(EVENT_STATES) | TERMINAL_EVENTS


class SessionLiveness(TypedDict):
    is_fresh: bool
    last_signal_at: datetime


class SessionObservation(SessionLiveness):
    effective_end_at: datetime


def _utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _company_tracking_settings(db: Session, company_id: UUID) -> tuple[int | None, int | None]:
    """Return (idle_threshold_minutes, offline_threshold_minutes), memoized per Session.

    These are company-level constants that do not change within a single request,
    yet the attendance/timeline build reads them once per employee per day. A
    payroll sheet recomputes every employee's current day, so the same rows were
    fetched dozens of times over a high-latency connection. Cache them on
    ``db.info`` (request-scoped, since each request gets a fresh Session) so the
    values are read at most once per company per request.
    """
    cache = db.info.setdefault("_tracking_settings_cache", {})
    if company_id not in cache:
        cache[company_id] = db.execute(
            select(
                TrackingSettings.idle_threshold_minutes,
                TrackingSettings.offline_threshold_minutes,
                TrackingSettings.workday_rules,
            ).where(TrackingSettings.company_id == company_id)
        ).first()
    row = cache[company_id]
    return tuple(row[:2]) if row is not None else (None, None)


def company_workday_rules(db: Session, company_id: UUID) -> list[dict]:
    _company_tracking_settings(db, company_id)
    row = db.info["_tracking_settings_cache"][company_id]
    return row.workday_rules or [] if row is not None else []


def session_observation_bounds(
    db: Session,
    *,
    company_id: UUID,
    sessions: list[WorkSession],
    now: datetime | None = None,
) -> dict[UUID, SessionObservation]:
    """Resolve trustworthy session ends in a fixed number of database queries.

    A terminal event can arrive long after the device's last heartbeat when an
    old session is closed on the next launch. The terminal timestamp says when
    the database row was closed, not that the employee worked through the gap.
    Open sessions have the same problem when the desktop disappears without a
    terminal event, so both cases use the last non-terminal signal as evidence.
    """
    sessions_by_id = {session.id: session for session in sessions}
    if not sessions_by_id:
        return {}

    now_utc = _utc(now or datetime.now(UTC))
    signal_by_session: dict[UUID, dict[str, datetime]] = {}
    signal_rows = db.execute(
        select(
            ActivityEvent.session_id,
            ActivityEvent.event_type,
            func.max(ActivityEvent.event_timestamp),
        )
        .join(WorkSession, WorkSession.id == ActivityEvent.session_id)
        .where(
            ActivityEvent.company_id == company_id,
            ActivityEvent.session_id.in_(sessions_by_id),
            ActivityEvent.event_timestamp >= WorkSession.started_at,
            or_(
                WorkSession.ended_at.is_(None),
                ActivityEvent.event_timestamp <= WorkSession.ended_at,
            ),
            or_(
                ActivityEvent.event_type == "heartbeat",
                ActivityEvent.event_type.in_(EVENT_STATES),
            ),
        )
        .group_by(ActivityEvent.session_id, ActivityEvent.event_type)
    ).all()
    for session_id, event_type, event_at in signal_rows:
        if event_at is not None:
            signal_by_session.setdefault(session_id, {})[event_type] = _utc(event_at)

    offline_threshold_minutes = _company_tracking_settings(db, company_id)[1] or 3
    freshness_limit = timedelta(minutes=max(1, int(offline_threshold_minutes)))
    result: dict[UUID, SessionObservation] = {}
    for session_id, session in sessions_by_id.items():
        session_start = _utc(session.started_at)
        signals = signal_by_session.get(session_id, {})
        heartbeat_at = signals.get("heartbeat")
        if heartbeat_at is not None:
            last_signal_at = max(
                session_start,
                heartbeat_at,
                *(
                    event_at
                    for event_type, event_at in signals.items()
                    if event_type != "heartbeat"
                ),
            )
        elif session.ended_at is None:
            last_signal_at = max(
                session_start,
                min(_utc(session.updated_at), now_utc),
            )
        else:
            last_signal_at = max(session_start, _utc(session.ended_at))
        last_signal_at = min(last_signal_at, now_utc)
        is_fresh = session.ended_at is None and now_utc - last_signal_at <= freshness_limit
        if session.ended_at is not None:
            recorded_end = max(session_start, _utc(session.ended_at))
            effective_end_at = (
                last_signal_at
                if heartbeat_at is not None and recorded_end - last_signal_at > freshness_limit
                else recorded_end
            )
        else:
            effective_end_at = now_utc if is_fresh else last_signal_at
        result[session_id] = {
            "is_fresh": is_fresh,
            "last_signal_at": last_signal_at,
            "effective_end_at": effective_end_at,
        }
    return result


def open_session_liveness(
    db: Session,
    *,
    company_id: UUID,
    sessions: list[WorkSession],
    now: datetime | None = None,
) -> dict[UUID, SessionLiveness]:
    """Resolve open-session freshness without introducing an N+1 query."""
    open_sessions = [session for session in sessions if session.ended_at is None]
    return {
        session_id: {
            "is_fresh": observation["is_fresh"],
            "last_signal_at": observation["last_signal_at"],
        }
        for session_id, observation in session_observation_bounds(
            db,
            company_id=company_id,
            sessions=open_sessions,
            now=now,
        ).items()
    }


def _continued_session_started_at(events: list[ActivityEvent]) -> datetime | None:
    for event in events:
        if event.event_type != "session_started" or not isinstance(event.payload, dict):
            continue
        value = event.payload.get("continued_session_started_at")
        if not isinstance(value, str):
            continue
        try:
            return _utc(datetime.fromisoformat(value))
        except ValueError:
            return None
    return None


def _counter(payload: dict | None, key: str) -> int | None:
    if not isinstance(payload, dict):
        return None
    value = payload.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return max(0, int(value))


def _payload_agent_version(payload: dict | None) -> str | None:
    if not isinstance(payload, dict):
        return None
    value = payload.get("agent_version")
    return value if isinstance(value, str) else None


def _observation_restarted(previous_payload: dict | None, next_payload: dict | None) -> bool:
    previous, following = previous_payload or {}, next_payload or {}
    previous_run, next_run = previous.get("observation_run_id"), following.get("observation_run_id")
    previous_version, next_version = _payload_agent_version(previous), _payload_agent_version(following)
    return bool(next_run and next_run != previous_run and (
        previous_run or (previous_version and next_version and previous_version != next_version)
    ))


def _offline_gaps(
    heartbeats: list[tuple[datetime, dict | None]],
    *,
    freshness_limit: timedelta,
    trusted_counter_min_version: str = DEFAULT_REQUIRED_AGENT_VERSION,
) -> list[tuple[datetime, datetime]]:
    """Find time where the agent itself was not running.

    A session can survive an app update or crash.  When the same session later
    resumes, treating the entire heartbeat gap as worked makes the work total
    disagree with the screenshot count. The active and idle counters tell us
    how much of the gap the agent actually observed: preserve that amount at
    the end of the gap and exclude only the unobserved remainder. Looking at
    active time alone incorrectly deleted long, locally observed idle periods.

    A network-only outage is different: the local counters continue to advance,
    so the gap remains classified even though the heartbeats arrive late.

    Untrusted clients are the exception. Desktop releases at or below the last
    unsupported version credited a multi-hour sleep/hibernate freeze as active
    work (commit 09a209b): on resume, the cumulative active counter jumps by
    roughly the frozen duration, which would make the whole gap look observed
    and be paid — often as overnight overtime. When the counter delta comes from
    such a version we do not trust it: the entire gap becomes unobserved
    (untracked), never idle. Legitimate offline work is unaffected because a
    device that keeps running emits continuously progressing heartbeats at short
    intervals, so no single gap exceeds the freshness limit in the first place.
    """
    result: list[tuple[datetime, datetime]] = []
    for (previous_at, previous_payload), (next_at, next_payload) in zip(
        heartbeats,
        heartbeats[1:],
        strict=False,
    ):
        gap_seconds = max(0, int((next_at - previous_at).total_seconds()))
        restarted = _observation_restarted(previous_payload, next_payload)
        if gap_seconds <= int(freshness_limit.total_seconds()) and not restarted:
            continue
        # The counter delta is reported by the client running at the end of the
        # gap. Trust it only when that release is supported.
        counters_trusted = agent_version_counters_trusted(
            _payload_agent_version(next_payload) or _payload_agent_version(previous_payload),
            trusted_counter_min_version,
        )
        if counters_trusted:
            previous_active = _counter(previous_payload, "active_seconds")
            next_active = _counter(next_payload, "active_seconds")
            previous_idle = _counter(previous_payload, "idle_seconds")
            next_idle = _counter(next_payload, "idle_seconds")
            observed_active = (
                max(0, next_active - previous_active)
                if previous_active is not None and next_active is not None
                else 0
            )
            observed_idle = (
                max(0, next_idle - previous_idle)
                if previous_idle is not None and next_idle is not None
                else 0
            )
            # Eligible/payable idle may not advance on a weekly off. New
            # clients separately report locally observed idle for gap proof.
            # Never join counters across app restarts or owner/session changes.
            if (next_payload or {}).get("observation_run_id") is not None:
                previous_observed = _counter(previous_payload, "observed_idle_seconds")
                next_observed = _counter(next_payload, "observed_idle_seconds")
                observed_idle = (
                    max(0, next_observed - previous_observed)
                    if (previous_payload or {}).get("observation_run_id") == (next_payload or {}).get("observation_run_id")
                    and previous_observed is not None and next_observed is not None
                    else 0
                )
            observed_seconds = min(gap_seconds, observed_active + observed_idle)
        else:
            observed_seconds = 0
        unobserved_seconds = max(0, gap_seconds - observed_seconds)
        if unobserved_seconds <= 0 or (
            unobserved_seconds <= int(freshness_limit.total_seconds()) and not restarted
        ):
            continue
        result.append(
            (
                previous_at,
                previous_at + timedelta(seconds=unobserved_seconds),
            )
        )
    return result


class _StateCandidate(NamedTuple):
    target: tuple[str, bool, bool, bool]
    anchor: datetime
    proof_at: datetime
    presence: bool


def _timeline_transitions(
    events: list[ActivityEvent],
    heartbeats: list[tuple[datetime, dict | None]],
    *,
    session_id: UUID,
    session_started_at: datetime,
    freshness_limit: timedelta,
    trusted_counter_min_version: str,
    issues: list[dict] | None = None,
) -> list[tuple[datetime, str, str, bool]]:
    """Reconcile precise notifications with repeated, session-scoped checkpoints.

    Manual intent and physical power state are independent. A complete typed
    frame is explicit local evidence. Legacy status echoes need two coherent
    checkpoints; one stale echo never changes intent. Legacy power returns additionally need real input evidence, and
    legacy pause intent cannot be cleared without an explicit Resume. Nothing
    here writes or invents a ledger event.
    """
    points = [(_utc(event.event_timestamp), 0, event) for event in events]
    points.extend((_utc(at), 1, payload) for at, payload in heartbeats)
    points.sort(key=lambda item: (item[0], item[1]))
    transitions: list[tuple[datetime, str, str, bool]] = []
    flags = {"manual": False, "idle": False, "locked": False, "sleeping": False, "offline": False}
    last_explicit_at: datetime | None = None
    # Task switches and some recovered sessions have an owned WorkSession but
    # no session_started notification. Its persisted start is still a valid
    # boundary; checkpoints must not all be ignored for lack of that message.
    last_explicit_type: str | None = "session_started"
    state_at: datetime | None = _utc(session_started_at)
    candidate: _StateCandidate | None = None
    previous_heartbeat: tuple[datetime, dict | None] | None = None
    reported_issues: set[tuple] = set()
    expected_session_id = str(session_id)
    trust_by_version: dict[tuple[str | None, str], bool] = {}

    def counters_trusted(version: str | None, minimum: str) -> bool:
        # A day's checkpoints usually repeat the same version thousands of
        # times. Reuse only this pure parse/comparison, within this invocation;
        # every frame still receives its complete state/counter validation.
        key = (version, minimum)
        if key not in trust_by_version:
            trust_by_version[key] = agent_version_counters_trusted(version, minimum)
        return trust_by_version[key]

    def report(code: str, at: datetime, **details) -> None:
        # A broken notification can persist for a whole shift. Report the
        # evidence episode once instead of allocating an issue per heartbeat.
        key = (code, state_at, tuple(sorted(details.items())))
        if issues is not None and key not in reported_issues:
            issues.append({"code": code, "at": at.isoformat(), "session_id": expected_session_id, **details})
            reported_issues.add(key)

    def current() -> tuple[str, str]:
        kind = ("sleeping" if flags["sleeping"] else "locked" if flags["locked"]
                else "idle" if flags["manual"] or flags["idle"]
                else "untracked" if flags["offline"] else "worked")
        return kind, "manual_pause" if kind == "idle" and flags["manual"] else "activity"

    def physical_input(payload: dict | None) -> bool:
        observation = (payload or {}).get("input_integrity")
        return bool(isinstance(observation, dict) and observation.get("sensor_available") is True
                    and observation.get("sensor") == "windows_low_level_input"
                    and (observation.get("real_mouse_events", 0) or observation.get("real_keyboard_events", 0)))

    for at, kind, value in points:
        if kind == 0:
            event_type = value.event_type
            if event_type in TERMINAL_EVENTS:
                transitions.append((at, *current(), True))
                break
            if event_type == "session_started":
                flags = dict.fromkeys(flags, False)
            elif event_type in {"idle_started", "idle_ended"}:
                flags["idle"] = event_type == "idle_started"
            elif event_type in {"manual_pause_started", "manual_pause_ended"}:
                flags["manual"] = event_type == "manual_pause_started"
                flags["idle"] = False
            elif event_type in {"screen_locked", "screen_unlocked"}:
                flags["locked"] = event_type == "screen_locked"
                if event_type == "screen_unlocked":
                    flags["idle"] = False
            elif event_type in {"system_suspended", "system_resumed"}:
                flags["sleeping"] = event_type == "system_suspended"
                if event_type == "system_resumed":
                    flags["idle"] = False
            flags["offline"] = False
            state_at = last_explicit_at = at
            last_explicit_type = event_type
            candidate = None
            transitions.append((at, *current(), False))
            continue
        payload = value if isinstance(value, dict) else {}
        previous = previous_heartbeat
        previous_heartbeat = (at, payload)
        version = _payload_agent_version(payload)
        snapshot = payload.get("state_snapshot")
        full = bool(isinstance(snapshot, dict) and type(snapshot.get("schema_version")) is int
                    and snapshot.get("schema_version") == 1 and str(snapshot.get("session_id")) == expected_session_id
                    and all(type(snapshot.get(key)) is bool for key in
                            ("manual_pause_active", "screen_locked", "system_sleeping")))
        if previous is None and full and last_explicit_type == "session_started":
            # A process can start on an already locked desktop, so it receives
            # no lock callback. Its first scoped zero/prefix counters still
            # prove that session startup was not a minute of active work.
            nonworking = snapshot["manual_pause_active"] or snapshot["screen_locked"] or snapshot["system_sleeping"]
            active, idle = _counter(payload, "active_seconds"), _counter(payload, "idle_seconds")
            if nonworking and state_at is not None and active is not None and idle is not None:
                anchor = at
                if timedelta(0) <= at - state_at <= freshness_limit:
                    anchor = min(at, state_at + timedelta(seconds=active + idle))
                flags.update(manual=snapshot["manual_pause_active"], locked=snapshot["screen_locked"],
                             sleeping=snapshot["system_sleeping"], idle=False, offline=False)
                state_at = anchor
                transitions.append((anchor, *current(), False))
                continue
        if (payload.get("status") == "active" and flags["manual"]
                and not isinstance(payload.get("state_snapshot"), dict)):
            report("manual_resume_not_proven", at)
        if (previous is None or state_at is None or at <= (last_explicit_at or state_at)
                or not counters_trusted(version, trusted_counter_min_version)):
            candidate = None
            continue
        previous_at, previous_payload = previous
        span = at - previous_at
        active, old_active = _counter(payload, "active_seconds"), _counter(previous_payload, "active_seconds")
        idle, old_idle = _counter(payload, "idle_seconds"), _counter(previous_payload, "idle_seconds")
        active_delta = active - old_active if active is not None and old_active is not None else None
        idle_delta = idle - old_idle if idle is not None and old_idle is not None else None
        manual = snapshot["manual_pause_active"] if full else flags["manual"]
        observed = ("sleeping" if (full and snapshot["system_sleeping"]) or (not full and payload.get("status")=="sleeping")
                    else "locked" if (full and snapshot["screen_locked"]) or (not full and payload.get("status")=="locked")
                    else "idle" if manual else
                    {"active": "worked", "idle": "idle", "locked": "locked", "sleeping": "sleeping",
                     "offline": "untracked"}.get(payload.get("status")))
        state, source = current()
        desired_source = "manual_pause" if observed == "idle" and manual else "activity"
        observed_locked = snapshot["screen_locked"] if full else observed=="locked" or (observed=="sleeping" and flags["locked"])
        observed_sleeping = snapshot["system_sleeping"] if full else observed=="sleeping"
        target = (observed, manual, observed_locked, observed_sleeping)
        if (full and state == observed == "worked" and state_at <= previous_at
                and timedelta(0) < span <= freshness_limit
                and active_delta is not None and active_delta >= 0
                and idle_delta is not None and idle_delta >= 0
                and span.total_seconds() - active_delta - idle_delta > 2):
            # Several lost transitions entirely between two captures cannot be
            # located honestly from end-state flags. Surface the ambiguity,
            # rather than presenting an unobserved interval as verified work.
            report("unresolved_checkpoint_interval", at, projected=state, reported=observed)
        if observed is None or ((observed, desired_source)==(state,source)
                and (manual,observed_locked,observed_sleeping)==(flags["manual"],flags["locked"],flags["sleeping"])):
            candidate = None
            continue
        presence = (physical_input(payload) or physical_input(previous_payload)
                    or bool(candidate and candidate.proof_at == previous_at
                            and timedelta(0) < span <= freshness_limit and candidate.presence))
        reliable_nonwork = full or counters_trusted(version, "2.0.10")
        if observed == "worked":
            permitted = (active_delta is not None and (active_delta >= 0 if full else active_delta > 0) and (full or not flags["manual"])
                         and (full or state not in {"locked", "sleeping"} or presence))
            delta = active_delta or 0
        else:
            # Older probe releases can report an inconsistent state. Their
            # non-work checkpoints do not authorize retroactive deductions.
            permitted = reliable_nonwork and active_delta is not None and active_delta >= 0
            delta = max(0, idle_delta or 0) if observed == "idle" and not manual else 0
        if not permitted:
            if issues is not None and candidate is None:
                report("unresolved_state_checkpoint", at, projected=state, reported=observed)
            candidate = None
            continue
        anchor = at
        if timedelta(0) < span <= freshness_limit and delta > 0:
            anchor = max(state_at, previous_at, at - timedelta(seconds=delta))
        elif (observed != "worked" and (observed in {"locked", "sleeping"} or manual)
              and state == "worked" and timedelta(0) < span <= freshness_limit
              and active_delta is not None and active_delta >= 0
              and idle_delta is not None and idle_delta >= 0):
            # Unlike ordinary idle, lock/sleep/manual pause accrue neither
            # counter. The observed prefix locates a lost start between ticks.
            anchor = max(state_at, min(at, previous_at + timedelta(seconds=active_delta + idle_delta)))
        matches = bool(candidate and candidate.target == target and candidate.proof_at == previous_at
                       and timedelta(0) < span <= freshness_limit)
        coherent = (active_delta > 0 if observed == "worked" else active_delta <= 1
                    and (observed != "idle" or manual or (idle_delta is not None and idle_delta > 0)))
        idle_proven = (observed == "idle" and not manual and active_delta == 0
                       and idle_delta is not None and idle_delta > 0
                       and timedelta(0) < span <= freshness_limit)
        # Unlike legacy status echoes, the complete frame records independent
        # local intent and power flags. It is an explicit fact at capture time;
        # do not wait another minute before stopping work after lock or pause.
        if full or (matches and coherent) or idle_proven:
            if matches:
                anchor = candidate.anchor
            flags = {"manual": manual, "idle": observed == "idle" and not manual,
                     "locked": observed_locked, "sleeping": observed_sleeping,
                     "offline": observed == "untracked"}
            state_at = anchor
            transitions.append((anchor, *current(), False))
            candidate = None
        else:
            candidate = _StateCandidate(target, anchor, at, presence)
    if candidate is not None and issues is not None:
        report("unconfirmed_state_checkpoint", candidate.proof_at,
               projected=current()[0], reported=candidate.target[0])
    return sorted(transitions, key=lambda item: item[0])


def _exclude_gaps(interval: dict, gaps: list[tuple[datetime, datetime]]) -> list[dict]:
    # There are naturally no heartbeats while Windows sleeps. A known power
    # state or explicit manual pause remains non-working until its return;
    # silence must not erase that evidence and relabel it as unknown time.
    if interval["type"] in {"locked", "sleeping"} or interval.get("source") == "manual_pause":
        return [interval]
    segments = [(interval["started_at"], interval["ended_at"])]
    for gap_start, gap_end in gaps:
        next_segments: list[tuple[datetime, datetime]] = []
        for segment_start, segment_end in segments:
            if gap_end <= segment_start or gap_start >= segment_end:
                next_segments.append((segment_start, segment_end))
                continue
            if segment_start < gap_start:
                next_segments.append((segment_start, min(segment_end, gap_start)))
            if gap_end < segment_end:
                next_segments.append((max(segment_start, gap_end), segment_end))
        segments = next_segments
    return [
        {
            **interval,
            "started_at": segment_start,
            "ended_at": segment_end,
        }
        for segment_start, segment_end in segments
        if segment_end > segment_start
    ]


def company_idle_threshold_seconds(db: Session, company_id: UUID) -> int:
    """The company's idle threshold, the yardstick for 'the employee left'."""
    minutes, _ = _company_tracking_settings(db, company_id)
    return max(1, minutes or 15) * 60


def sustained_work_start(
    blocks: list[tuple[str, datetime, datetime]],
    idle_threshold: int,
) -> datetime | None:
    """When the workday really began, given (type, start, end) blocks in order.

    Switching a machine on and touching it for a few minutes before leaving it
    for hours is not the start of a workday. Such a leading block is skipped
    when the non-working stretch after it is longer than both the block itself
    and the idle threshold. A normal lunch break keeps the morning's start
    because the gap is shorter than the work that preceded it.
    """
    worked = [block for block in blocks if block[0] == "worked"]
    if not worked:
        return None
    for index, (_, started_at, ended_at) in enumerate(worked):
        if index + 1 >= len(worked):
            return started_at
        worked_seconds = (ended_at - started_at).total_seconds()
        gap_seconds = (worked[index + 1][1] - ended_at).total_seconds()
        if gap_seconds <= idle_threshold or gap_seconds <= worked_seconds:
            return started_at
    return worked[-1][1]


def _timezone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def local_today(timezone_name: str | None, now: datetime | None = None) -> date:
    """Return today's calendar date in the employee's configured timezone."""
    current = now or datetime.now(UTC)
    return current.astimezone(_timezone(timezone_name or "UTC")).date()


def _day_bounds(value: date, timezone_name: str) -> tuple[datetime, datetime, ZoneInfo]:
    zone = _timezone(timezone_name)
    local_start = datetime.combine(value, time.min, tzinfo=zone)
    return local_start.astimezone(UTC), (local_start + timedelta(days=1)).astimezone(UTC), zone


def _approved_idle_allocations(adjustments: list[dict] | None) -> list[dict]:
    allocations: list[dict] = []
    for item in adjustments or []:
        source_start = item.get("start_at")
        source_end = item.get("end_at")
        approved_seconds = max(0, int(item.get("approved_seconds") or 0))
        if not source_start or not source_end or approved_seconds <= 0:
            continue
        start_at = _utc(
            datetime.fromisoformat(source_start) if isinstance(source_start, str) else source_start
        )
        end_at = _utc(
            datetime.fromisoformat(source_end) if isinstance(source_end, str) else source_end
        )
        if end_at <= start_at:
            continue
        allocations.append(
            {
                "session_id": str(item.get("session_id") or ""),
                "start_at": start_at,
                "end_at": end_at,
                "remaining_seconds": min(
                    approved_seconds,
                    int((end_at - start_at).total_seconds()),
                ),
            }
        )
    return allocations


def _apply_approved_idle_allocations(
    intervals: list[dict],
    adjustments: list[dict] | None,
) -> list[dict]:
    allocations = _approved_idle_allocations(adjustments)
    if not allocations:
        return intervals

    result: list[dict] = []
    for interval in intervals:
        segments = [interval]
        for allocation in allocations:
            if (
                allocation["remaining_seconds"] <= 0
                or interval["type"] != "idle"
                or str(interval.get("session_id") or "") != allocation["session_id"]
            ):
                continue
            split_segments: list[dict] = []
            for segment in segments:
                if segment["type"] != "idle" or allocation["remaining_seconds"] <= 0:
                    split_segments.append(segment)
                    continue
                approved_start = max(segment["started_at"], allocation["start_at"])
                approved_limit = min(segment["ended_at"], allocation["end_at"])
                if approved_limit <= approved_start:
                    split_segments.append(segment)
                    continue
                approved_end = min(
                    approved_limit,
                    approved_start + timedelta(seconds=allocation["remaining_seconds"]),
                )
                if segment["started_at"] < approved_start:
                    split_segments.append(
                        {
                            **segment,
                            "ended_at": approved_start,
                            "is_current": False,
                        }
                    )
                split_segments.append(
                    {
                        **segment,
                        "type": "manual",
                        "source": "approved_manual",
                        "started_at": approved_start,
                        "ended_at": approved_end,
                        "is_current": False,
                        "work_category": None,
                    }
                )
                allocation["remaining_seconds"] -= int(
                    (approved_end - approved_start).total_seconds()
                )
                if approved_end < segment["ended_at"]:
                    split_segments.append(
                        {
                            **segment,
                            "started_at": approved_end,
                        }
                    )
            segments = split_segments
        result.extend(segments)
    return result


def _insert_untracked_gaps(intervals: list[dict]) -> list[dict]:
    """Make missing device evidence visible between recorded intervals.

    These gaps are intentionally not treated as worked or idle.  They simply
    explain where time inside the observed workday went when the agent stopped
    sending evidence and later resumed.
    """
    result: list[dict] = []
    previous: dict | None = None
    for interval in intervals:
        if previous is not None:
            gap_start = previous["ended_at"]
            gap_end = interval["started_at"]
            if int((gap_end - gap_start).total_seconds()) > 0:
                result.append(
                    {
                        "type": "untracked",
                        "source": "missing_device_signal",
                        "started_at": gap_start,
                        "ended_at": gap_end,
                        "session_id": None,
                        "project_id": None,
                        "task_id": None,
                        "project_name": None,
                        "task_name": None,
                    }
                )
        result.append(interval)
        previous = interval
    return result


def scope_timeline_to_schedule(
    timeline: dict,
    *,
    shift_start: datetime | None,
    shift_end: datetime | None,
    scheduled_breaks: list[dict] | None = None,
    approved_idle_adjustments: list[dict] | None = None,
    now: datetime | None = None,
) -> dict:
    """Return the attendance view of a raw activity timeline.

    Worked time outside the scheduled shift remains visible and is classified
    as extra work. Non-working states outside the shift, during scheduled
    breaks, on off days, or on approved leave are not attendance idle and must
    not affect activity, lateness, early-leave, or payroll calculations.
    """
    now_utc = _utc(now or datetime.now(UTC))
    normalized_shift_start = _utc(shift_start) if shift_start else None
    normalized_shift_end = _utc(shift_end) if shift_end else None
    has_shift = bool(normalized_shift_start and normalized_shift_end)
    normalized_breaks = [
        {
            **item,
            "start_at": _utc(item["start_at"]),
            "end_at": _utc(item["end_at"]),
        }
        for item in scheduled_breaks or []
        if item.get("start_at") and item.get("end_at")
    ]
    approved_leave = bool(timeline.get("approved_leave"))
    scoped: list[dict] = []

    for item in timeline.get("intervals", []):
        interval_start = _utc(datetime.fromisoformat(item["started_at"]))
        interval_end = (
            _utc(datetime.fromisoformat(item["ended_at"])) if item.get("ended_at") else now_utc
        )
        raw_interval_end = interval_end
        if interval_end <= interval_start:
            continue

        if item["type"] not in {"worked", "untracked"}:
            if not has_shift or approved_leave:
                continue
            interval_start = max(interval_start, normalized_shift_start)
            interval_end = min(interval_end, normalized_shift_end)
            if interval_end <= interval_start:
                continue

        boundaries = [interval_start, interval_end]
        if has_shift:
            if interval_start < normalized_shift_start < interval_end:
                boundaries.append(normalized_shift_start)
            if interval_start < normalized_shift_end < interval_end:
                boundaries.append(normalized_shift_end)
        if has_shift and not approved_leave:
            for scheduled_break in normalized_breaks:
                if interval_start < scheduled_break["start_at"] < interval_end:
                    boundaries.append(scheduled_break["start_at"])
                if interval_start < scheduled_break["end_at"] < interval_end:
                    boundaries.append(scheduled_break["end_at"])
        boundaries = sorted(set(boundaries))
        segments = list(zip(boundaries, boundaries[1:], strict=False))

        for segment_start, segment_end in segments:
            if segment_end <= segment_start:
                continue
            scheduled_break = next(
                (
                    entry
                    for entry in normalized_breaks
                    if entry["start_at"] <= segment_start and segment_end <= entry["end_at"]
                ),
                None,
            )
            work_category = item.get("work_category")
            interval_type = item["type"]
            interval_source = item.get("source")
            if (
                scheduled_break is not None
                and has_shift
                and not approved_leave
                and item["type"] == "worked"
            ):
                # Keep real activity visible during a scheduled break.  The
                # employee may return early or work through part of the break;
                # turning that interval into "break" would hide the work.
                work_category = "break_work"
            elif scheduled_break is not None and has_shift and not approved_leave:
                interval_type = "break"
                interval_source = "scheduled_break"
                work_category = None
            elif item["type"] == "worked" and (
                approved_leave
                or not has_shift
                or segment_start < normalized_shift_start
                or segment_end > normalized_shift_end
            ):
                work_category = "extra"
            scoped.append(
                {
                    **item,
                    "type": interval_type,
                    "source": interval_source,
                    "started_at": segment_start,
                    "ended_at": segment_end,
                    "duration_seconds": int((segment_end - segment_start).total_seconds()),
                    "is_current": bool(item.get("is_current") and segment_end == raw_interval_end),
                    "work_category": work_category,
                    "break_name": scheduled_break.get("name") if scheduled_break else None,
                    "break_paid": scheduled_break.get("paid") if scheduled_break else None,
                }
            )

    scoped = _apply_approved_idle_allocations(scoped, approved_idle_adjustments)
    for interval in scoped:
        interval["duration_seconds"] = int(
            (interval["ended_at"] - interval["started_at"]).total_seconds()
        )
    merged: list[dict] = []
    for interval in scoped:
        previous = merged[-1] if merged else None
        if (
            previous
            and previous["type"] == interval["type"]
            and previous.get("source") == interval.get("source")
            and previous["ended_at"] == interval["started_at"]
            and previous["session_id"] == interval["session_id"]
            and previous.get("task_id") == interval.get("task_id")
            and previous.get("project_id") == interval.get("project_id")
            and previous.get("task_name") == interval.get("task_name")
            and previous.get("project_name") == interval.get("project_name")
            and previous.get("work_category") == interval.get("work_category")
            and previous.get("break_name") == interval.get("break_name")
            and previous.get("break_paid") == interval.get("break_paid")
        ):
            previous["ended_at"] = interval["ended_at"]
            previous["duration_seconds"] += interval["duration_seconds"]
            previous["is_current"] = interval["is_current"]
        else:
            merged.append(interval)

    totals = {
        "worked": 0,
        "idle": 0,
        "locked": 0,
        "sleeping": 0,
        "untracked": 0,
        "break": 0,
        "manual": 0,
    }
    for interval in merged:
        totals[interval["type"]] += interval["duration_seconds"]

    is_running = any(item["is_current"] for item in merged)
    # build_workday_timeline already removed false starts using the company's
    # idle threshold. Keep that canonical start when the raw timeline is split
    # into shift/break categories; taking min() here used to put the discarded
    # first touch back into attendance responses.
    first_started_at = (
        _utc(datetime.fromisoformat(timeline["first_started_at"]))
        if timeline.get("first_started_at")
        else min((item["started_at"] for item in merged), default=None)
    )
    last_activity_at = max(
        (item["ended_at"] for item in merged),
        default=None,
    )
    serialized = []
    for item in merged:
        serialized.append(
            {
                **item,
                "started_at": item["started_at"].isoformat(),
                "ended_at": None if item["is_current"] else item["ended_at"].isoformat(),
            }
        )

    return {
        **timeline,
        "first_started_at": first_started_at.isoformat() if first_started_at else None,
        "last_ended_at": (
            None if is_running else last_activity_at.isoformat() if last_activity_at else None
        ),
        "last_activity_at": last_activity_at.isoformat() if last_activity_at else None,
        "is_running": is_running,
        # Splitting one worked interval at shift or break boundaries can put a
        # fractional second on each side.  Summing the individually truncated
        # pieces loses a second even though no work was removed.  The raw
        # timeline is already disjoint and worked intervals are never filtered
        # here, so preserve its exact whole-second worked total.
        "worked_seconds": int(timeline.get("worked_seconds", totals["worked"])),
        "idle_seconds": 0 if approved_leave else totals["idle"],
        "locked_seconds": totals["locked"],
        "sleeping_seconds": totals["sleeping"],
        "untracked_seconds": totals["untracked"],
        "break_seconds": totals["break"],
        "manual_seconds": totals["manual"],
        "leave_seconds": 0,
        "intervals": serialized,
    }


def build_workday_timeline(
    db: Session,
    *,
    company_id: UUID,
    employee_id: UUID,
    timezone_name: str,
    target_date: date | None = None,
    now: datetime | None = None,
    device_id: UUID | None = None,
) -> dict:
    now_utc = _utc(now or datetime.now(UTC))
    zone = _timezone(timezone_name)
    selected_date = target_date or now_utc.astimezone(zone).date()
    day_start, day_end, zone = _day_bounds(selected_date, timezone_name)
    approved_leave = (
        db.scalar(
            select(LeaveRequest.id).where(
                LeaveRequest.company_id == company_id,
                LeaveRequest.employee_id == employee_id,
                LeaveRequest.status == "approved",
                LeaveRequest.start_date <= selected_date,
                LeaveRequest.end_date >= selected_date,
            )
        )
        is not None
    )

    session_statement = (
        select(WorkSession, AuctionHouse, Task.name)
        .outerjoin(Task, Task.id == WorkSession.task_id)
        .outerjoin(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            WorkSession.company_id == company_id,
            WorkSession.employee_id == employee_id,
            WorkSession.started_at < day_end,
            or_(WorkSession.ended_at.is_(None), WorkSession.ended_at > day_start),
        )
        .order_by(WorkSession.started_at)
    )
    if device_id is not None:
        session_statement = session_statement.where(WorkSession.device_id == device_id)
    rows = db.execute(session_statement).all()
    sessions = [row[0] for row in rows]
    session_context = {
        session.id: {
            "project_id": None,
            "task_id": session.task_id,
            "project_name": house_name(house) if house else None,
            "task_name": task_name or NO_TASK,
        }
        for session, house, task_name in rows
    }

    events_by_session: dict[UUID, list[ActivityEvent]] = defaultdict(list)
    heartbeats_by_session: dict[UUID, list[tuple[datetime, dict | None]]] = defaultdict(list)
    if sessions:
        session_ids = [session.id for session in sessions]
        events = db.scalars(
            select(ActivityEvent)
            .join(WorkSession, WorkSession.id == ActivityEvent.session_id)
            .where(
                ActivityEvent.company_id == company_id,
                ActivityEvent.employee_id == employee_id,
                ActivityEvent.session_id.in_(session_ids),
                ActivityEvent.event_type.in_(TIMELINE_EVENTS),
                ActivityEvent.event_timestamp >= WorkSession.started_at,
                or_(
                    WorkSession.ended_at.is_(None),
                    ActivityEvent.event_timestamp <= WorkSession.ended_at,
                ),
                ActivityEvent.event_timestamp < day_end,
            )
            .order_by(ActivityEvent.event_timestamp, ActivityEvent.created_at)
        ).all()
        for event in events:
            events_by_session[event.session_id].append(event)
        heartbeat_rows = db.execute(
            select(
                ActivityEvent.session_id,
                ActivityEvent.event_timestamp,
                heartbeat_evidence_payload(ActivityEvent.payload),
            )
            .join(WorkSession, WorkSession.id == ActivityEvent.session_id)
            .where(
                ActivityEvent.company_id == company_id,
                ActivityEvent.employee_id == employee_id,
                ActivityEvent.session_id.in_(session_ids),
                ActivityEvent.event_type == "heartbeat",
                ActivityEvent.event_timestamp >= WorkSession.started_at,
                or_(
                    WorkSession.ended_at.is_(None),
                    ActivityEvent.event_timestamp <= WorkSession.ended_at,
                ),
                ActivityEvent.event_timestamp < day_end,
            )
            .order_by(
                ActivityEvent.session_id,
                ActivityEvent.event_timestamp,
                ActivityEvent.created_at,
            )
        ).all()
        for session_id, heartbeat_at, payload in heartbeat_rows:
            heartbeats_by_session[session_id].append((_utc(heartbeat_at), payload))

    offline_threshold_minutes = _company_tracking_settings(db, company_id)[1] or 3
    freshness_limit = timedelta(minutes=max(1, int(offline_threshold_minutes)))
    observations = session_observation_bounds(
        db,
        company_id=company_id,
        sessions=sessions,
        now=now_utc,
    )
    correction = db.scalar(select(AttendanceCorrection).where(
        AttendanceCorrection.company_id == company_id,
        AttendanceCorrection.employee_id == employee_id,
        AttendanceCorrection.work_date == selected_date,
    ))
    return _assemble_corrected_workday_timeline(
        correction=correction,
        sessions=sessions,
        session_context=session_context,
        events_by_session=events_by_session,
        heartbeats_by_session=heartbeats_by_session,
        observations=observations,
        freshness_limit=freshness_limit,
        day_start=day_start,
        day_end=day_end,
        now_utc=now_utc,
        zone=zone,
        selected_date=selected_date,
        approved_leave=approved_leave,
        idle_threshold_seconds=company_idle_threshold_seconds(db, company_id),
        trusted_counter_min_version=_required_agent_version(),
    )


def _assemble_corrected_workday_timeline(
    *, correction: AttendanceCorrection | None, **assembly_inputs: Any,
) -> dict:
    raw = _assemble_workday_timeline(**assembly_inputs)
    if correction is None or not (
        correction.corrected_start_at or correction.corrected_end_at or correction.excluded_intervals
    ):
        return raw
    # Correct the projection, never the immutable session/event ledger. Bounds
    # can remove unsupported time but cannot manufacture missing work evidence.
    corrected = _assemble_workday_timeline(
        **assembly_inputs,
        corrected_start_at=correction.corrected_start_at,
        corrected_end_at=correction.corrected_end_at,
        excluded_intervals=correction.excluded_intervals,
    )
    raw_work = [item for item in raw["intervals"] if item["type"] == "worked"]
    corrected["uncorrected_first_started_at"] = raw["first_started_at"] if raw_work else None
    corrected["uncorrected_last_activity_at"] = max(
        (item["ended_at"] or assembly_inputs["now_utc"].isoformat() for item in raw_work),
        default=None,
    )
    # An attendance end correction must not administratively close a live session.
    corrected["is_running"] = raw["is_running"]
    if raw["is_running"]:
        corrected["last_ended_at"] = None
    corrected["attendance_excluded_intervals"] = correction.excluded_intervals or []
    return corrected


def _display_counter_snapshot(
    session: WorkSession, events: list[ActivityEvent],
    heartbeats: list[tuple[datetime, dict]], intervals: list[dict],
) -> int:
    """The upload counter corresponding to state evidence used in this projection.

    State transitions prove time between heartbeats without changing the raw
    session counter. Their client checkpoint prevents the desktop adding those
    same pre-transition seconds again as an unuploaded live delta.
    """
    counter = int(session.active_seconds)
    checkpoint_at = _utc(session.started_at) if counter == 0 else None
    candidates = [(at, payload.get("active_seconds")) for at, payload in heartbeats
                  if isinstance(payload, dict)]
    for event in events:
        payload = event.payload or {}
        if not isinstance(payload, dict):
            continue
        value = payload.get("active_seconds")
        if (event.event_type not in EVENT_STATES
                or payload.get("counter_session_id") != str(session.id)
                or not isinstance(value, int) or isinstance(value, bool) or value < 0):
            continue
        candidates.append((_utc(event.event_timestamp), value))
    for at, value in candidates:
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            continue
        bounded = min(value, max(0, int((_utc(at) - _utc(session.started_at)).total_seconds())))
        if bounded > counter:
            counter, checkpoint_at = bounded, _utc(at)
        elif bounded == counter:
            checkpoint_at = max(checkpoint_at or _utc(at), _utc(at))
    if session.ended_at is None and checkpoint_at is not None:
        # A fresh active timeline projects work since the last heartbeat too.
        # Include that SAME tail in the display anchor, otherwise the local
        # ticker adds it again. A stale/offline/idle tail contains no work here.
        counter += sum(max(0, int((item["ended_at"] - max(item["started_at"], checkpoint_at)).total_seconds()))
                       for item in intervals if item["session_id"] == session.id and item["type"] == "worked")
    return counter


def _assemble_workday_timeline(
    *,
    sessions: list[WorkSession],
    session_context: dict,
    events_by_session: dict,
    heartbeats_by_session: dict,
    observations: dict,
    freshness_limit: timedelta,
    day_start: datetime,
    day_end: datetime,
    now_utc: datetime,
    zone: ZoneInfo,
    selected_date: date,
    approved_leave: bool,
    idle_threshold_seconds: int,
    trusted_counter_min_version: str = DEFAULT_REQUIRED_AGENT_VERSION,
    corrected_start_at: datetime | None = None,
    corrected_end_at: datetime | None = None,
    excluded_intervals: list[dict] | None = None,
) -> dict:
    """Pure timeline assembly shared by the single- and batch-fetch paths.

    Every database read for one employee/day happens in the callers; this
    function only transforms already-fetched rows so a payroll build can fetch
    all employees' data in a handful of queries and reuse identical logic.
    """
    intervals: list[dict] = []
    evidence_issues: list[dict] = []
    offline_gaps_by_session: dict[UUID, list[tuple[datetime, datetime]]] = {}
    restart_gaps: list[tuple[datetime, datetime]] = []
    has_open_session = False
    continued_session_starts: list[datetime] = []
    for session in sessions:
        session_start = _utc(session.started_at)
        session_events = events_by_session[session.id]
        continued_session_start = _continued_session_started_at(session_events)
        session_heartbeats = heartbeats_by_session[session.id]
        offline_gaps_by_session[session.id] = _offline_gaps(
            session_heartbeats,
            freshness_limit=freshness_limit,
            trusted_counter_min_version=trusted_counter_min_version,
        )
        by_start = dict(offline_gaps_by_session[session.id])
        restart_gaps.extend((previous_at, by_start[previous_at])
            for (previous_at, previous), (_, following) in zip(session_heartbeats, session_heartbeats[1:])
            if previous_at in by_start and _observation_restarted(previous, following))
        observation = observations[session.id]
        is_fresh = observation["is_fresh"]
        session_end = observation["effective_end_at"]
        session_end = min(session_end, day_end)
        visible_start = max(session_start, day_start)
        visible_end = session_end
        if visible_end <= visible_start:
            continue

        state = "worked"
        state_source = "activity"
        cursor = visible_start
        terminated = False
        context = session_context[session.id]
        interval_count_before_session = len(intervals)

        for event_at, next_state, next_source, event_terminal in _timeline_transitions(
            session_events, session_heartbeats, session_id=session.id, session_started_at=session_start,
            freshness_limit=freshness_limit,
            trusted_counter_min_version=trusted_counter_min_version,
            issues=evidence_issues,
        ):
            if event_at <= visible_start:
                if event_terminal:
                    terminated = True
                    break
                state, state_source = next_state, next_source
                continue
            if event_at >= visible_end:
                break

            intervals.append(
                {
                    "type": state,
                    "source": state_source,
                    "started_at": cursor,
                    "ended_at": event_at,
                    "session_id": session.id,
                    **context,
                }
            )
            cursor = event_at
            if event_terminal:
                terminated = True
                break
            state, state_source = next_state, next_source

        if not terminated and cursor < visible_end:
            intervals.append(
                {
                    "type": state,
                    "source": state_source,
                    "started_at": cursor,
                    "ended_at": visible_end,
                    "session_id": session.id,
                    **context,
                }
            )

        if len(intervals) > interval_count_before_session:
            if session_start < day_start:
                continued_session_starts.append(session_start)
            elif continued_session_start is not None and continued_session_start < day_start:
                continued_session_starts.append(continued_session_start)

        if (
            session.ended_at is None
            and not terminated
            and is_fresh
            and visible_end == now_utc
            and day_start <= now_utc < day_end
        ):
            has_open_session = True

    # A restart or delayed offline sync can briefly leave overlapping sessions.
    # Turn them into one disjoint timeline so the same wall-clock second can
    # never be counted twice. Any active input wins over idle/locked signals
    # from an older session or another enrolled device.
    connected_intervals = [
        segment
        for item in intervals
        for segment in _exclude_gaps(
            item,
            offline_gaps_by_session.get(item["session_id"], []),
        )
    ]
    if corrected_start_at is not None or corrected_end_at is not None:
        lower = _utc(corrected_start_at) if corrected_start_at is not None else day_start
        upper = _utc(corrected_end_at) if corrected_end_at is not None else day_end
        connected_intervals = [
            {**item, "started_at": max(item["started_at"], lower),
             "ended_at": min(item["ended_at"], upper)}
            for item in connected_intervals
        ]
    # Explicit, reviewed gaps within a day must preserve work on both sides
    # (e.g. leaving at 18:10 and returning for a ticket at 22:13). They affect
    # projected work only; the original events and session counters stay intact.
    exclusions: list[tuple[datetime, datetime]] = []
    for item in excluded_intervals or []:
        try:
            lower = max(day_start, _utc(datetime.fromisoformat(item["start_at"])))
            upper = min(day_end, _utc(datetime.fromisoformat(item["end_at"])))
        except (KeyError, TypeError, ValueError):
            continue
        if upper > lower:
            exclusions.append((lower, upper))
    if exclusions:
        corrected_intervals = []
        for item in connected_intervals:
            if item["type"] != "worked":
                corrected_intervals.append(item)
                continue
            corrected_intervals.extend(_exclude_gaps(item, exclusions))
            for lower, upper in exclusions:
                start = max(item["started_at"], lower)
                end = min(item["ended_at"], upper)
                if end > start:
                    corrected_intervals.append({**item, "type": "untracked",
                        "source": "attendance_correction", "started_at": start, "ended_at": end})
        connected_intervals = corrected_intervals
    valid_intervals = [
        item for item in connected_intervals if item["ended_at"] > item["started_at"]
    ]
    boundaries = sorted(
        {point for item in valid_intervals for point in (item["started_at"], item["ended_at"])}
    )
    state_priority = {"worked": 4, "idle": 3, "locked": 2, "sleeping": 1}
    disjoint: list[dict] = []
    for start_at, end_at in zip(boundaries, boundaries[1:], strict=False):
        covering = [
            item
            for item in valid_intervals
            if item["started_at"] < end_at and item["ended_at"] > start_at
        ]
        if not covering:
            continue
        selected = max(
            covering,
            key=lambda item: (state_priority.get(item["type"], 0), item["started_at"]),
        ).copy()
        selected["started_at"] = start_at
        selected["ended_at"] = end_at
        disjoint.append(selected)

    merged: list[dict] = []
    for interval in disjoint:
        previous = merged[-1] if merged else None
        if (
            previous
            and previous["type"] == interval["type"]
            and previous["source"] == interval["source"]
            and previous["ended_at"] == interval["started_at"]
            and previous.get("session_id") == interval.get("session_id")
            and previous.get("task_id") == interval.get("task_id")
            and previous.get("project_id") == interval.get("project_id")
            and previous["task_name"] == interval["task_name"]
            and previous["project_name"] == interval["project_name"]
        ):
            previous["ended_at"] = interval["ended_at"]
        else:
            merged.append(interval)

    merged = _insert_untracked_gaps(merged)
    for item in merged:
        if item["type"] == "untracked" and any(
            start <= item["started_at"] and item["ended_at"] <= end for start, end in restart_gaps
        ):
            item["source"] = "agent_restart"

    totals = {
        "worked": 0,
        "idle": 0,
        "locked": 0,
        "sleeping": 0,
        "untracked": 0,
    }
    serialized_intervals = []
    for index, interval in enumerate(merged):
        duration_seconds = max(
            0,
            int((interval["ended_at"] - interval["started_at"]).total_seconds()),
        )
        totals[interval["type"]] += duration_seconds
        is_current = (
            has_open_session and index == len(merged) - 1 and interval["ended_at"] == now_utc
        )
        serialized_intervals.append(
            {
                "type": interval["type"],
                "source": interval["source"],
                "started_at": interval["started_at"].isoformat(),
                "ended_at": None if is_current else interval["ended_at"].isoformat(),
                "duration_seconds": duration_seconds,
                "session_id": (str(interval["session_id"]) if interval.get("session_id") else None),
                "project_id": (str(interval["project_id"]) if interval.get("project_id") else None),
                "task_id": str(interval["task_id"]) if interval.get("task_id") else None,
                "project_name": interval["project_name"],
                "task_name": interval["task_name"],
                "is_current": is_current,
                "work_category": (
                    "extra" if approved_leave and interval["type"] == "worked" else None
                ),
            }
        )

    leave_seconds = totals["idle"] + totals["locked"] + totals["sleeping"] if approved_leave else 0
    first_signal_at = min(
        (interval["started_at"] for interval in merged),
        default=None,
    )
    # The day starts where sustained work starts. Touching a machine for a few
    # minutes and then leaving it for hours used to set the workday start hours
    # before the employee actually sat down.
    first_started_at = (
        sustained_work_start(
            [
                (interval["type"], interval["started_at"], interval["ended_at"])
                for interval in merged
            ],
            idle_threshold_seconds,
        )
        or first_signal_at
    )
    last_visible_end = max((interval["ended_at"] for interval in merged), default=None)
    # Admin screenshot deletions remove proven work from the session ledger via
    # WorkSession.deducted_seconds. Attendance is a projection of that ledger, so
    # surface the deduction for the day (attributed to the session's start day so
    # a midnight-spanning session is never double-counted) and let attendance
    # subtract it from payable worked time (W3).
    deducted_seconds = sum(
        max(0, session.deducted_seconds or 0)
        for session in sessions
        if _utc(session.started_at).astimezone(zone).date() == selected_date
    )
    return {
        "date": selected_date.isoformat(),
        "timezone": zone.key,
        "day_started_at": day_start.isoformat(),
        "day_ended_at": day_end.isoformat(),
        "deducted_seconds": deducted_seconds,
        "first_started_at": max(first_started_at, day_start).isoformat()
        if first_started_at
        else None,
        "first_signal_at": max(first_signal_at, day_start).isoformat() if first_signal_at else None,
        "last_ended_at": None
        if has_open_session
        else last_visible_end.isoformat()
        if last_visible_end
        else None,
        "last_activity_at": last_visible_end.isoformat() if last_visible_end else None,
        "is_running": has_open_session,
        "continued_from_previous_day": bool(continued_session_starts),
        "continued_session_started_at": (
            min(continued_session_starts).isoformat() if continued_session_starts else None
        ),
        "worked_seconds": totals["worked"],
        "evidence_issues": evidence_issues[:100],
        "evidence_issue_count": len(evidence_issues),
        # Paired with the projection from these same loaded sessions. The
        # desktop uses them to preserve unsynced live deltas after a correction
        # without resurrecting excluded work from an immutable raw counter.
        "session_counters": {str(session.id): _display_counter_snapshot(
                                session, events_by_session[session.id], heartbeats_by_session[session.id], intervals)
                             for session in sessions
                             if _utc(session.started_at) >= day_start},
        "idle_seconds": 0 if approved_leave else totals["idle"],
        "locked_seconds": totals["locked"],
        "sleeping_seconds": totals["sleeping"],
        "untracked_seconds": totals["untracked"],
        "approved_leave": approved_leave,
        "leave_seconds": leave_seconds,
        "intervals": serialized_intervals,
    }


def build_workday_timelines(
    db: Session,
    *,
    company_id: UUID,
    requests: list[tuple[UUID, str, date]],
    now: datetime | None = None,
    device_id: UUID | None = None,
) -> dict[tuple[UUID, date], dict]:
    """Batch equivalent of ``build_workday_timeline`` for many employees.

    ``requests`` is a list of ``(employee_id, timezone_name, target_date)``.
    Sessions, activity events, heartbeats and per-session observations for every
    request are fetched in a fixed handful of queries, then the same pure
    assembly runs per request. Callers with no device filter (payroll) collapse
    ~6 queries per employee for the current day into a constant total.

    Each request is assembled from exactly the rows the single-employee path
    would have fetched for that (employee, timezone, date), so the result is
    byte-identical to calling ``build_workday_timeline`` for each request.
    """
    now_utc = _utc(now or datetime.now(UTC))
    if not requests:
        return {}

    bounds: dict[tuple[UUID, date], tuple[datetime, datetime, ZoneInfo]] = {}
    employee_ids: set[UUID] = set()
    for employee_id, timezone_name, target_date in requests:
        day_start, day_end, zone = _day_bounds(target_date, timezone_name)
        bounds[(employee_id, target_date)] = (day_start, day_end, zone)
        employee_ids.add(employee_id)
    window_start = min(day_start for day_start, _, _ in bounds.values())
    window_end = max(day_end for _, day_end, _ in bounds.values())

    corrections = {
        (row.employee_id, row.work_date): row
        for row in db.scalars(select(AttendanceCorrection).where(
            AttendanceCorrection.company_id == company_id,
            AttendanceCorrection.employee_id.in_(employee_ids),
            AttendanceCorrection.work_date.in_({target_date for _, target_date in bounds}),
        )).all()
    }

    # Approved leave rows overlapping the window; membership resolved per request.
    leave_rows = db.execute(
        select(
            LeaveRequest.employee_id,
            LeaveRequest.start_date,
            LeaveRequest.end_date,
        ).where(
            LeaveRequest.company_id == company_id,
            LeaveRequest.employee_id.in_(employee_ids),
            LeaveRequest.status == "approved",
            LeaveRequest.start_date <= window_end.date(),
            LeaveRequest.end_date >= window_start.date(),
        )
    ).all()
    leaves_by_employee: dict[UUID, list[tuple[date, date]]] = defaultdict(list)
    for employee_id, start_date, end_date in leave_rows:
        leaves_by_employee[employee_id].append((start_date, end_date))

    # Sessions overlapping the window for every requested employee (one query).
    session_statement = (
        select(WorkSession, AuctionHouse, Task.name)
        .outerjoin(Task, Task.id == WorkSession.task_id)
        .outerjoin(AuctionHouse, AuctionHouse.id == Task.house_id)
        .where(
            WorkSession.company_id == company_id,
            WorkSession.employee_id.in_(employee_ids),
            WorkSession.started_at < window_end,
            or_(WorkSession.ended_at.is_(None), WorkSession.ended_at > window_start),
        )
        .order_by(WorkSession.started_at)
    )
    if device_id is not None:
        session_statement = session_statement.where(WorkSession.device_id == device_id)
    session_rows = db.execute(session_statement).all()
    sessions_by_employee: dict[UUID, list[WorkSession]] = defaultdict(list)
    session_context: dict[UUID, dict] = {}
    all_sessions: list[WorkSession] = []
    # Sparse payroll requests can span a week while asking for only one
    # employee-day per person. Apply the exact day_sessions predicate before
    # loading events, so intervening shifts never pull in unrelated heartbeats.
    requested_windows: dict[UUID, list[tuple[datetime, datetime]]] = defaultdict(list)
    for (owner, _), (start, end, _) in bounds.items():
        requested_windows[owner].append((start, end))
    for session, house, task_name in session_rows:
        if not any(
            _utc(session.started_at) < end
            and (session.ended_at is None or _utc(session.ended_at) > start)
            for start, end in requested_windows[session.employee_id]
        ):
            continue
        sessions_by_employee[session.employee_id].append(session)
        all_sessions.append(session)
        session_context[session.id] = {
            "project_id": None,
            "task_id": session.task_id,
            "project_name": house_name(house) if house else None,
            "task_name": task_name or NO_TASK,
        }

    events_by_session: dict[UUID, list[ActivityEvent]] = defaultdict(list)
    heartbeats_by_session: dict[UUID, list[tuple[datetime, dict | None]]] = defaultdict(list)
    if all_sessions:
        session_ids = [session.id for session in all_sessions]
        events = db.scalars(
            select(ActivityEvent)
            .join(WorkSession, WorkSession.id == ActivityEvent.session_id)
            .where(
                ActivityEvent.company_id == company_id,
                ActivityEvent.session_id.in_(session_ids),
                ActivityEvent.event_type.in_(TIMELINE_EVENTS),
                ActivityEvent.event_timestamp >= WorkSession.started_at,
                or_(
                    WorkSession.ended_at.is_(None),
                    ActivityEvent.event_timestamp <= WorkSession.ended_at,
                ),
                ActivityEvent.event_timestamp < window_end,
            )
            .order_by(ActivityEvent.event_timestamp, ActivityEvent.created_at)
        ).all()
        for event in events:
            events_by_session[event.session_id].append(event)
        heartbeat_rows = db.execute(
            select(
                ActivityEvent.session_id,
                ActivityEvent.event_timestamp,
                heartbeat_evidence_payload(ActivityEvent.payload),
            )
            .join(WorkSession, WorkSession.id == ActivityEvent.session_id)
            .where(
                ActivityEvent.company_id == company_id,
                ActivityEvent.session_id.in_(session_ids),
                ActivityEvent.event_type == "heartbeat",
                ActivityEvent.event_timestamp >= WorkSession.started_at,
                or_(
                    WorkSession.ended_at.is_(None),
                    ActivityEvent.event_timestamp <= WorkSession.ended_at,
                ),
                ActivityEvent.event_timestamp < window_end,
            )
            .order_by(
                ActivityEvent.session_id,
                ActivityEvent.event_timestamp,
                ActivityEvent.created_at,
            )
        ).all()
        for session_id, heartbeat_at, payload in heartbeat_rows:
            heartbeats_by_session[session_id].append((_utc(heartbeat_at), payload))

    observations = session_observation_bounds(
        db,
        company_id=company_id,
        sessions=all_sessions,
        now=now_utc,
    )
    idle_threshold_seconds = company_idle_threshold_seconds(db, company_id)

    results: dict[tuple[UUID, date], dict] = {}
    for (employee_id, target_date), (day_start, day_end, zone) in bounds.items():
        approved_leave = any(
            start_date <= target_date <= end_date
            for start_date, end_date in leaves_by_employee.get(employee_id, [])
        )
        # Replicate the single-employee query predicates for this exact day so
        # the assembled timeline matches build_workday_timeline byte for byte.
        day_sessions = [
            session
            for session in sessions_by_employee.get(employee_id, [])
            if _utc(session.started_at) < day_end
            and (session.ended_at is None or _utc(session.ended_at) > day_start)
        ]
        day_session_ids = {session.id for session in day_sessions}
        day_events = {
            session.id: [
                event
                for event in events_by_session.get(session.id, [])
                if _utc(event.event_timestamp) < day_end
            ]
            for session in day_sessions
        }
        day_heartbeats = {
            session.id: [
                (heartbeat_at, payload)
                for heartbeat_at, payload in heartbeats_by_session.get(session.id, [])
                if heartbeat_at < day_end
            ]
            for session in day_sessions
        }
        day_events_map: dict[UUID, list[ActivityEvent]] = defaultdict(list, day_events)
        day_heartbeats_map: dict[UUID, list[tuple[datetime, dict | None]]] = defaultdict(
            list, day_heartbeats
        )
        day_observations = {
            session_id: observation
            for session_id, observation in observations.items()
            if session_id in day_session_ids
        }
        results[(employee_id, target_date)] = _assemble_corrected_workday_timeline(
            correction=corrections.get((employee_id, target_date)),
            sessions=day_sessions,
            session_context=session_context,
            events_by_session=day_events_map,
            heartbeats_by_session=day_heartbeats_map,
            observations=day_observations,
            freshness_limit=timedelta(
                minutes=max(1, int(_company_tracking_settings(db, company_id)[1] or 3))
            ),
            day_start=day_start,
            day_end=day_end,
            now_utc=now_utc,
            zone=zone,
            selected_date=target_date,
            approved_leave=approved_leave,
            idle_threshold_seconds=idle_threshold_seconds,
            trusted_counter_min_version=_required_agent_version(),
        )
    return results
