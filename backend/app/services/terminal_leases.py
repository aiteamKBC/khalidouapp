"""Only the server clock and the locked primary row decide who may read the MB20."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.security import hash_token
from app.models import TerminalPair

SECONDS = 105
MAX_BACKUPS = 3


def live(until: datetime | None, at: datetime) -> bool:
    return until is not None and (until if until.tzinfo else until.replace(tzinfo=UTC)) > at


def primary_for(db: Session, station: TerminalPair) -> TerminalPair:
    if station.active:
        return station
    primary = db.scalar(
        select(TerminalPair)
        .where(
            TerminalPair.id == station.backup_for,
            TerminalPair.company_id == station.company_id,
            TerminalPair.terminal_tag == station.terminal_tag,
            TerminalPair.active.is_(True),
            TerminalPair.supports_lease.is_(True),
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if primary is None:
        raise ApiError("PAIR_INVALID", "Station approval was revoked.", 403)
    return primary


def require_owner(db: Session, station: TerminalPair, fence: str | None) -> TerminalPair:
    primary = primary_for(db, station)
    if not primary.supports_lease and fence is None:
        return primary  # Pre-upgrade primary only. It cannot have backups.
    if (
        primary.reader_id != station.id
        or not primary.lease_id
        or fence != str(primary.lease_id)
        or not live(primary.lease_until, datetime.now(UTC))
    ):
        raise ApiError("LEASE_LOST", "This PC must wait for a new turn.", 409)
    return primary


def handoff(
    db: Session, station: TerminalPair, previous: UUID | None, mode: str, release: bool
) -> dict:
    primary = primary_for(db, station)
    now = datetime.now(UTC)
    standby = station.id != primary.id
    busy = live(primary.lease_until, now)
    owns = busy and primary.reader_id == station.id and previous == primary.lease_id
    reference = str(station.id)[:8]
    waiting = {"granted": False, "backup": standby, "station_ref": reference}
    if release:
        if owns:
            primary.lease_until = now
            primary.mode = "offline"
            if not standby:
                primary.priority_until = None
        return waiting
    if previous and not owns:
        return waiting  # Delayed renewal cannot start a new session.
    if busy and not owns:
        if not standby and primary.reader_id != primary.id:
            primary.priority_until = now + timedelta(seconds=SECONDS + 60)
        return waiting
    if standby and live(primary.priority_until, now):
        # Stop renewing the standby. Never grant the primary until the old
        # worker has closed and released, or the original lease has expired.
        return waiting
    if not owns:
        primary.reader_id = station.id
        primary.lease_id = uuid4()
        primary.mode = "reconciling"
        primary.priority_until = None
    else:
        primary.mode = mode
    primary.supports_lease = True
    primary.lease_until = now + timedelta(seconds=SECONDS)
    primary.last_seen = now
    if standby:
        station.last_seen = now
    result = {
        "granted": True,
        "station_ref": reference,
        "backup": standby,
        "lease_id": str(primary.lease_id),
        "seconds": SECONDS,
        "needs_directory": not owns or primary.refresh_directory,
    }
    if not owns and standby:
        # Only the current, explicitly approved substitute for this pilot
        # may use the existing embedded recovery permit. Never a station token.
        result["backup_proof"] = hash_token("resume-from-20261230:" + primary.token_digest)
    return result


def current_mode(primary: TerminalPair) -> str:
    if (
        primary.supports_lease
        and primary.lease_until is not None
        and not live(primary.lease_until, datetime.now(UTC))
    ):
        return "offline"
    return primary.mode


def overview(db: Session, primary: TerminalPair) -> dict:
    if not primary.supports_lease:
        return {"failover_ready": False, "backups": [], "reader": None}
    backups = db.scalars(
        select(TerminalPair.id)
        .where(TerminalPair.company_id == primary.company_id, TerminalPair.backup_for == primary.id)
        .order_by(TerminalPair.expires_at, TerminalPair.id)
        .limit(MAX_BACKUPS)
    )
    active = primary.reader_id if live(primary.lease_until, datetime.now(UTC)) else None
    return {
        "failover_ready": primary.lease_until is not None,
        "reader": str(active) if active else None,
        "backups": [{"id": str(station_id)} for station_id in backups],
    }
