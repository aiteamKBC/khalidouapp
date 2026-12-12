"""Revision-verified numeric idle reads for closed historical task sessions.

No attendance/pay result, raw event, credential or employee profile is cached.
Every hit first reads the scoped database revision. The five-minute TTL is a
memory/recovery bound, never evidence that a value is current. ActivityEvent
rows follow the immutable ledger contract: delivery appends facts, and late
delivery changes their count/creation revision. Administrative mutations append
audits, covering insert/delete cycles even when their final row set is identical.
Arbitrarily rewriting an old event payload or bypassing audited mutation paths
outside those contracts would need an explicit persisted revision.
"""

from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256
import json
from threading import RLock
from time import monotonic
from typing import Hashable
from uuid import UUID

from sqlalchemy import String, cast, func, literal, or_, select, union_all
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import (
    ActivityEvent, AttendanceCorrection, AuditLog, Employee, EmployeeWorkProfile,
    LeaveRequest, TeamMember, TrackingSettings, WorkScheduleOverride, WorkSession,
)
from app.services.agent_versions import DEFAULT_REQUIRED_AGENT_VERSION


@dataclass(frozen=True)
class HistoryRevision:
    digest: str
    cacheable: bool


@dataclass(frozen=True)
class _Entry:
    revision: str
    expires_at: float
    idle: dict[UUID, int]


class ClosedTaskIdleCache:
    def __init__(self, *, max_entries: int = 128, max_tasks: int = 1024, ttl_seconds: float = 300) -> None:
        self.max_entries = max_entries
        self.max_tasks = max_tasks
        self.ttl_seconds = ttl_seconds
        self._entries: OrderedDict[Hashable, _Entry] = OrderedDict()
        self._lock = RLock()

    def get(self, scope: Hashable, revision: str, *, at: float | None = None) -> dict[UUID, int] | None:
        now = monotonic() if at is None else at
        with self._lock:
            entry = self._entries.get(scope)
            if entry is None:
                return None
            if entry.revision != revision or entry.expires_at <= now:
                self._entries.pop(scope, None)
                return None
            self._entries.move_to_end(scope)
            return dict(entry.idle)

    def put(self, scope: Hashable, revision: str, idle: dict[UUID, int], *, at: float | None = None) -> None:
        if len(idle) > self.max_tasks:
            return
        if any(type(value) is not int or value < 0 for value in idle.values()):
            raise ValueError("Task idle cache accepts only nonnegative integer seconds")
        now = monotonic() if at is None else at
        with self._lock:
            self._entries[scope] = _Entry(revision, now + self.ttl_seconds, dict(idle))
            self._entries.move_to_end(scope)
            while len(self._entries) > self.max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)


closed_task_idle_cache = ClosedTaskIdleCache()


def closed_history_revision(
    db: Session, *, company_id: UUID, employee_id: UUID,
    window_start: datetime, window_end: datetime, today_start: datetime,
) -> HistoryRevision | None:
    """One bounded SQL call covers exact small inputs and event append revision.

    All overlapping employee sessions participate, including other tasks and
    devices: the canonical timeline resolves overlaps before attributing idle.
    Open sessions or sessions ending today make the window ineligible.
    Database errors deliberately propagate; a failed revision read cannot serve
    an earlier cached result.
    """
    dialect = db.get_bind().dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        return None
    array = func.json_build_array if dialect == "postgresql" else func.json_array

    def rows(kind, columns, *conditions):
        return select(literal(kind).label("kind"), cast(array(*columns), String).label("facts")).where(*conditions)

    sessions = (
        WorkSession.company_id == company_id,
        WorkSession.employee_id == employee_id,
        WorkSession.started_at < window_end,
        or_(WorkSession.ended_at.is_(None), WorkSession.ended_at > window_start),
    )
    session_ids = select(WorkSession.id).where(*sessions)
    team_ids = select(TeamMember.team_id).where(TeamMember.employee_id == employee_id, TeamMember.status == "active")
    day_start, day_end = window_start.date(), window_end.date()
    profile_fields = ("shift_start", "shift_end", "working_days", "weekly_off_days", "break_rules",
                      "schedule_type", "flexible_window_start", "flexible_window_end", "required_daily_minutes")
    query = union_all(
        rows("session", list(WorkSession.__table__.columns), *sessions),
        rows("unsafe", [func.count()], *sessions,
             or_(WorkSession.ended_at.is_(None), WorkSession.ended_at > today_start)),
        rows("events", [func.count(), func.max(ActivityEvent.created_at), func.max(ActivityEvent.event_timestamp)],
             ActivityEvent.company_id == company_id,
             ActivityEvent.session_id.in_(session_ids)),
        rows("employee", [Employee.id, Employee.company_id, Employee.timezone, Employee.updated_at],
             Employee.id == employee_id, Employee.company_id == company_id),
        rows("profile", [EmployeeWorkProfile.id, EmployeeWorkProfile.updated_at,
                         *(getattr(EmployeeWorkProfile, field) for field in profile_fields)],
             EmployeeWorkProfile.company_id == company_id, EmployeeWorkProfile.employee_id == employee_id),
        rows("profile_audit", [AuditLog.id, AuditLog.created_at, AuditLog.updated_at, AuditLog.details],
             AuditLog.company_id == company_id, AuditLog.entity_type == "employee_work_profile",
             AuditLog.entity_id == employee_id, AuditLog.action == "updated"),
        # A supported correction can be inserted then removed while a build
        # runs. Its append-only audit survives even when the present row set
        # returns to its earlier shape. Broader company invalidation is safe.
        rows("admin_revision", [func.count(), func.max(AuditLog.created_at), func.max(AuditLog.updated_at)],
             AuditLog.company_id == company_id),
        rows("membership", list(TeamMember.__table__.columns), TeamMember.employee_id == employee_id),
        rows("override", list(WorkScheduleOverride.__table__.columns),
             WorkScheduleOverride.company_id == company_id, WorkScheduleOverride.permanent.is_(False),
             WorkScheduleOverride.effective_date >= day_start, WorkScheduleOverride.effective_date <= day_end,
             or_(WorkScheduleOverride.employee_id == employee_id, WorkScheduleOverride.team_id.in_(team_ids),
                 (WorkScheduleOverride.scope == "company") & WorkScheduleOverride.employee_id.is_(None)
                 & WorkScheduleOverride.team_id.is_(None))),
        rows("correction", list(AttendanceCorrection.__table__.columns),
             AttendanceCorrection.company_id == company_id, AttendanceCorrection.employee_id == employee_id,
             AttendanceCorrection.work_date >= day_start, AttendanceCorrection.work_date <= day_end),
        rows("leave", [LeaveRequest.id, LeaveRequest.start_date, LeaveRequest.end_date,
                       LeaveRequest.status, LeaveRequest.updated_at],
             LeaveRequest.company_id == company_id, LeaveRequest.employee_id == employee_id,
             LeaveRequest.start_date <= day_end, LeaveRequest.end_date >= day_start),
        rows("tracking", [TrackingSettings.id, TrackingSettings.idle_threshold_minutes,
                          TrackingSettings.offline_threshold_minutes, TrackingSettings.updated_at],
             TrackingSettings.company_id == company_id),
    )
    facts = sorted((str(kind), str(value)) for kind, value in db.execute(query))
    config = (settings.required_agent_version or DEFAULT_REQUIRED_AGENT_VERSION,
              settings.prayer_latitude, settings.prayer_longitude)
    digest = sha256(json.dumps((facts, config), separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()
    unsafe = next(json.loads(value)[0] for kind, value in facts if kind == "unsafe")
    return HistoryRevision(digest, cacheable=unsafe == 0)


def expire_history_inputs(db: Session, *, company_id: UUID, employee_id: UUID) -> None:
    """A cache miss must not publish a projection built from old ORM instances."""
    from sqlalchemy import inspect

    employee_models = (WorkSession, EmployeeWorkProfile, AttendanceCorrection, LeaveRequest)
    for instance in list(db.identity_map.values()):
        values = inspect(instance).dict
        # Deferred ownership columns cannot prove that a partially loaded
        # relevant object is unrelated. Expire it conservatively in this clean
        # Session; known other-company/employee instances remain untouched.
        owned = ((isinstance(instance, employee_models) and values.get("company_id", company_id) == company_id
                  and values.get("employee_id", employee_id) == employee_id)
                 or (isinstance(instance, TeamMember) and values.get("employee_id", employee_id) == employee_id)
                 or (isinstance(instance, WorkScheduleOverride) and values.get("company_id", company_id) == company_id)
                 or (isinstance(instance, TrackingSettings) and values.get("company_id", company_id) == company_id)
                 or (isinstance(instance, AuditLog) and values.get("company_id", company_id) == company_id
                     and values.get("entity_type", "employee_work_profile") == "employee_work_profile"
                     and values.get("entity_id", employee_id) == employee_id))
        if owned:
            db.expire(instance)
    db.info.get("_tracking_settings_cache", {}).pop(company_id, None)
