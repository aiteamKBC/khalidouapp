from datetime import datetime
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator


class SessionStartRequest(BaseModel):
    started_at: datetime | None = None
    task_id: UUID | None = None
    offline_recovery: bool = False
    offline_recovery_id: UUID | None = None


class InputIntegrityObservation(BaseModel):
    sensor: Literal["windows_low_level_input"]
    sensor_available: bool
    observed_seconds: int = Field(ge=0, le=300)
    real_mouse_events: int = Field(ge=0, le=1_000_000)
    real_keyboard_events: int = Field(ge=0, le=1_000_000)
    injected_mouse_events: int = Field(ge=0, le=1_000_000)
    injected_keyboard_events: int = Field(ge=0, le=1_000_000)


class TrackingStateSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[1]
    session_id: UUID
    manual_pause_active: StrictBool
    screen_locked: StrictBool
    system_sleeping: StrictBool


class ScreenshotCleanupEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    retention_days: Literal[30]
    checked_at: datetime
    removed_screenshots: int = Field(ge=0, le=2_147_483_647)
    removed_bytes: int = Field(ge=0, le=9_007_199_254_740_991)
    removed_queue_rows: int = Field(ge=0, le=2_147_483_647)
    failures: int = Field(ge=0, le=2_147_483_647)
    unknown_age: int = Field(ge=0, le=2_147_483_647)
    complete: StrictBool


class SyncStorageEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    database_ready: StrictBool
    pending_events: int = Field(ge=0, le=2_147_483_647)
    pending_screenshots: int = Field(ge=0, le=2_147_483_647)
    pending_sessions: int = Field(ge=0, le=2_147_483_647)
    retained_records: int = Field(ge=0, le=2_147_483_647)
    screenshot_cleanup: ScreenshotCleanupEvidence | None = Field(default=None, exclude_if=lambda value: value is None)


class HeartbeatRequest(BaseModel):
    sync_health: SyncStorageEvidence | None = None
    event_id: UUID
    timestamp: datetime
    status: str = Field(pattern="^(active|idle|locked|offline|sleeping)$")
    idle_seconds: int = Field(ge=0)
    active_seconds: int | None = Field(default=None, ge=0)
    observation_run_id: UUID | None = None
    observed_idle_seconds: int | None = Field(default=None, ge=0)
    agent_version: str = Field(min_length=1, max_length=50)
    mac_address: str | None = Field(default=None, max_length=32)
    timezone: str | None = Field(default=None, min_length=1, max_length=80)
    input_integrity: InputIntegrityObservation | None = None
    state_snapshot: TrackingStateSnapshot | None = None

    @model_validator(mode="after")
    def observation_counter_pair(self) -> Self:
        if (self.observation_run_id is None) != (self.observed_idle_seconds is None):
            raise ValueError("Observed idle requires both the counter and its observation run.")
        return self


class HeartbeatHistoryRequest(BaseModel):
    heartbeats: list[HeartbeatRequest] = Field(min_length=1, max_length=100)


class ActivityEventRequest(BaseModel):
    event_id: UUID
    event_type: str = Field(min_length=1, max_length=80)
    event_timestamp: datetime
    payload: dict[str, Any] | None = None


class ClosedSessionRecoveryRequest(BaseModel):
    offline_recovery_id: UUID
    started_at: datetime
    ended_at: datetime
    active_seconds: int = Field(ge=0)
    idle_seconds: int = Field(ge=0)
    agent_version: str = Field(min_length=1, max_length=50)
    events: list[ActivityEventRequest] = Field(default_factory=list, max_length=5000)


class SessionEndRequest(BaseModel):
    event_id: UUID | None = None
    ended_at: datetime | None = None
    active_seconds: int | None = Field(default=None, ge=0)
    idle_seconds: int | None = Field(default=None, ge=0)
    reason: str | None = Field(default=None, max_length=120)


class SessionTaskUpdateRequest(BaseModel):
    task_id: UUID | None = None


class PauseStartRequest(BaseModel):
    requested_minutes: int = Field(ge=1, le=240)
    reason: str | None = Field(default=None, max_length=500)
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=120)
