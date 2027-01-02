"""Device-initiated pairing for the single-company MB20 pilot. No profile changes."""

import hmac
import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.core.security import hash_token
from app.models import (
    AdminUser,
    AuditLog,
    Company,
    TerminalEvent,
    TerminalPair,
    TerminalRoster,
    TerminalRosterPerson,
)
from app.services.terminal_attendance import store_punches
from app.services.audit import record_audit_log
from app.services.terminal_roster import require_access
from app.services import terminal_leases as leases

LIFETIME = timedelta(minutes=10)


def _invalid() -> ApiError:
    return ApiError("PAIR_INVALID", "Device number expired, unavailable or already used.", 403)


def _code(company_id, code):
    return hash_token(f"terminal-approval:{company_id}:{code}")


def _expired(when):
    return (when if when.tzinfo else when.replace(tzinfo=UTC)) <= datetime.now(UTC)


def start(db: Session, terminal_tag: str, supports_lease: bool = False) -> dict:
    # A generic installer must never let an unrelated tenant claim a number.
    # Bind before display, and fail closed when a company cannot be identified.
    companies = db.scalars(select(Company.id).where(Company.status == "active").limit(2)).all()
    if len(companies) != 1:
        raise ApiError("COMPANY_REQUIRED", "Company-specific setup required.", 409)
    company = companies[0]
    now = datetime.now(UTC)
    db.execute(
        delete(TerminalPair)
        .execution_options(synchronize_session="fetch")
        .where(
            TerminalPair.company_id == company,
            TerminalPair.active.is_(None),
            TerminalPair.backup_for.is_(None),
            TerminalPair.expires_at <= now,
        )
    )
    token = secrets.token_hex(32)
    code = f"{secrets.randbelow(10**10):010d}"
    db.add(
        TerminalPair(
            company_id=company,
            terminal_tag=terminal_tag,
            supports_lease=supports_lease,
            token_digest=hash_token("terminal-station:" + token),
            code_digest=_code(company, code),
            expires_at=now + LIFETIME,
        )
    )
    db.commit()
    return {"device_number": code, "token": token, "expires_in": 600}


def _company_lock(db, admin):
    require_access(admin)
    if not db.scalar(
        select(Company.id)
        .where(Company.id == admin.company_id, Company.status == "active")
        .with_for_update()
    ):
        raise _invalid()


def approve(db: Session, admin: AdminUser, code: str, backup_for: UUID | None = None) -> dict:
    _company_lock(db, admin)
    pair = db.scalar(
        select(TerminalPair)
        .where(
            TerminalPair.company_id == admin.company_id,
            TerminalPair.active.is_(None),
            TerminalPair.backup_for.is_(None),
            TerminalPair.code_digest == _code(admin.company_id, code),
        )
        .with_for_update()
    )
    if not pair or _expired(pair.expires_at):
        raise _invalid()
    if backup_for is not None:
        primary = db.scalar(
            select(TerminalPair)
            .where(
                TerminalPair.company_id == admin.company_id,
                TerminalPair.id == backup_for,
                TerminalPair.active.is_(True),
                TerminalPair.terminal_tag == pair.terminal_tag,
                TerminalPair.supports_lease.is_(True),
                TerminalPair.lease_until.is_not(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if not primary or not pair.supports_lease:
            raise ApiError(
                "BACKUP_INVALID", "Check the terminal and update both HR computers.", 409
            )
        existing = db.scalars(
            select(TerminalPair.id)
            .where(
                TerminalPair.company_id == admin.company_id, TerminalPair.backup_for == primary.id
            )
            .limit(leases.MAX_BACKUPS)
        ).all()
        if len(existing) >= leases.MAX_BACKUPS:
            raise ApiError("BACKUP_LIMIT", "Remove an unused backup first.", 409)
        pair.backup_for = primary.id
        pair.approved_by = admin.id
        pair.code_digest = None
        record_audit_log(db, admin, "terminal_backup_paired", "terminal_pair", entity_id=pair.id)
        db.commit()
        return {"approved": True}
    if db.scalar(
        select(TerminalPair.id).where(
            TerminalPair.company_id == admin.company_id, TerminalPair.active.is_(True)
        )
    ):
        raise ApiError("PC_EXISTS", "Disconnect the current HR computer first.", 409)
    roster = db.scalar(
        select(TerminalRoster)
        .where(TerminalRoster.company_id == admin.company_id)
        .with_for_update()
    )
    if roster and roster.terminal_tag and roster.terminal_tag != pair.terminal_tag:
        raise ApiError("TERMINAL_CHANGED", "This roster belongs to another terminal.", 409)
    if not roster:
        roster = TerminalRoster(company_id=admin.company_id)
        db.add(roster)
    # Invalidate any outstanding legacy one-shot grant.
    roster.expires_at = datetime.now(UTC)
    roster.grant_digest = hash_token(secrets.token_hex(32))
    roster.issued_by = admin.id
    roster.terminal_tag = pair.terminal_tag
    pair.active = True
    pair.approved_by = admin.id
    pair.code_digest = None
    db.execute(
        delete(TerminalPair).where(
            TerminalPair.company_id == admin.company_id,
            TerminalPair.active.is_(None),
            TerminalPair.backup_for.is_(None),
            TerminalPair.id != pair.id,
        )
    )
    record_audit_log(db, admin, "terminal_paired", "terminal_pair", entity_id=pair.id)
    db.commit()
    return {"approved": True}


def disconnect(db: Session, admin: AdminUser, connection_id: UUID) -> dict:
    _company_lock(db, admin)
    # Readers lock their own row before the primary. Follow the same order.
    backups = db.scalars(
        select(TerminalPair)
        .where(TerminalPair.company_id == admin.company_id, TerminalPair.backup_for.is_not(None))
        .order_by(TerminalPair.id)
        .with_for_update()
    ).all()
    for backup in backups:
        if backup.id == connection_id:
            # Keep the original deadline as a safety interval for an offline reader.
            primary = leases.primary_for(db, backup)
            if primary.reader_id == backup.id:
                primary.mode = "offline"
                primary.reader_id = None
                primary.lease_id = None
            db.delete(backup)
            record_audit_log(
                db, admin, "terminal_backup_removed", "terminal_pair", entity_id=connection_id
            )
            db.commit()
            return {"disconnected": True}
    pair = db.scalar(
        select(TerminalPair)
        .where(
            TerminalPair.company_id == admin.company_id,
            TerminalPair.id == connection_id,
            TerminalPair.active.is_(True),
        )
        .with_for_update()
    )
    if not pair:
        raise _invalid()
    db.execute(delete(TerminalPair).where(TerminalPair.company_id == admin.company_id))
    record_audit_log(db, admin, "terminal_disconnected", "terminal_pair", entity_id=connection_id)
    db.commit()
    return {"disconnected": True}


def _station(db: Session, token: str, pending=False):
    if not re.fullmatch("[a-f0-9]{64}", token):
        raise _invalid()
    pair = db.scalar(
        select(TerminalPair)
        .where(TerminalPair.token_digest == hash_token("terminal-station:" + token))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not pair:
        raise _invalid()
    if not pair.active and pair.backup_for is None:
        if pending and not _expired(pair.expires_at):
            return pair, None
        raise _invalid()
    roster = db.scalar(
        select(TerminalRoster)
        .join(Company, Company.id == TerminalRoster.company_id)
        .where(
            TerminalRoster.company_id == pair.company_id,
            Company.status == "active",
            TerminalRoster.terminal_tag == pair.terminal_tag,
        )
    )
    if not roster:
        raise _invalid()
    return pair, roster


def _capability_recorded(db: Session, pair: TerminalPair) -> bool:
    return (
        db.scalar(
            select(AuditLog.id)
            .where(
                AuditLog.company_id == pair.company_id,
                AuditLog.entity_type == "terminal_pair",
                AuditLog.entity_id == pair.id,
                AuditLog.action == "terminal_capabilities_build12",
            )
            .limit(1)
        )
        is not None
    )


def capabilities(db: Session, token: str, observations: dict, fence: str | None = None) -> dict:
    # The station row lock serializes retries and revocation. This is a
    # client report, not license attestation, an admin action or a heartbeat.
    pair, _ = _station(db, token)
    leases.require_owner(db, pair, fence)
    if pair.backup_for:
        raise _invalid()
    if not _capability_recorded(db, pair):
        db.add(
            AuditLog(
                company_id=pair.company_id,
                entity_type="terminal_pair",
                entity_id=pair.id,
                action="terminal_capabilities_build12",
                details=observations,
            )
        )
    db.commit()
    return {"recorded": True}


def _receipts(db, roster, token):
    known = db.execute(
        select(TerminalEvent.number, TerminalEvent.occurred_at, TerminalEvent.kind)
        .where(TerminalEvent.roster_id == roster.id)
        .order_by(TerminalEvent.occurred_at.desc())
        .limit(4000)
    )
    return [
        hmac.digest(
            token.encode(),
            f"{number}|{at.isoformat(timespec='seconds')}|{kind}".encode(),
            "sha256",
        ).hex()[:32]
        for number, at, kind in known
    ]


def lease(db: Session, token: str, previous: UUID | None, mode: str, release: bool) -> dict:
    pair, roster = _station(db, token)
    result = leases.handoff(db, pair, previous, mode, release)
    if result["granted"] and not previous:
        result["receipts"] = _receipts(db, roster, token)
        result["check_mb20_build12"] = not pair.backup_for and not _capability_recorded(db, pair)
    db.commit()
    return result


def status(
    db: Session, token: str, mode: str, include_receipts: bool = False, fence: str | None = None
) -> dict:
    pair, roster = _station(db, token, pending=True)
    if not pair.active and pair.backup_for is None:
        return {"approved": False}
    if pair.supports_lease and mode == "waiting" and not include_receipts and not fence:
        return {"approved": True, "needs_directory": True}
    station = pair
    pair = leases.require_owner(db, station, fence)
    pair.last_seen = datetime.now(UTC)
    if mode != "waiting":
        pair.mode = mode
    result = {
        "approved": True,
        "needs_directory": pair.directory_at is None or pair.refresh_directory,
        "count": roster.count,
    }
    if include_receipts:
        # One lookup on an approved station reconnect only. No new periodic request.
        result["check_mb20_build12"] = not station.backup_for and not _capability_recorded(db, pair)
        result["receipts"] = _receipts(db, roster, token)
    db.commit()
    return result


def _flag(person: TerminalRosterPerson, reason: str, now: datetime) -> None:
    if person.change_token is None:
        person.previous_name = None if reason == "added" else person.name
    if reason in ("missing", "returned", "added"):
        person.eligible_from = now.astimezone(ZoneInfo("Africa/Cairo")).replace(tzinfo=None)
    person.change_kind = reason
    person.change_token = uuid4()
    person.changed_at = now


def directory(
    db: Session, token: str, request_id: UUID, people: list[dict], fence: str | None = None
) -> dict:
    pair, roster = _station(db, token)
    pair = leases.require_owner(db, pair, fence)
    # Serialize station snapshots with the administrator's identity decisions.
    roster = db.scalars(
        select(TerminalRoster)
        .where(TerminalRoster.id == roster.id, TerminalRoster.company_id == pair.company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if roster.request_id != request_id:
        current = {
            p.number: p
            for p in db.scalars(
                select(TerminalRosterPerson)
                .where(TerminalRosterPerson.roster_id == roster.id)
                .limit(4001)
            )
        }
        numbers = {p["number"] for p in people}
        if len(set(current) | numbers) > 4000:
            raise ApiError("ARCHIVE_FULL", "Review inactive terminal registrations.", 409)
        now = datetime.now(UTC)
        incoming = {item["number"]: item["name"] for item in people}
        for number, person in current.items():
            present = number in incoming
            name = incoming.get(number, person.name)
            if person.present == present and person.name == name and person.change_kind != "verify":
                continue
            if not present:
                reason = "missing"
            elif not person.present and not (
                person.change_kind == "verify" and name != person.name
            ):
                reason = "returned"
            else:
                reason = "renamed"
            _flag(person, reason, now)
            person.present = present
            person.name = name
            # A registration label must not follow a reused number.
            person.label = None
        for number in numbers - current.keys():
            person = TerminalRosterPerson(roster_id=roster.id, number=number, name=incoming[number])
            if roster.imported_at is not None:
                _flag(person, "added", now)
            db.add(person)
        roster.imported_at = now
        roster.request_id = request_id
        roster.count = len(set(current) | numbers)
        pair.refresh_directory = False
    pair.directory_at = pair.last_seen = datetime.now(UTC)
    if pair.mode == "waiting":
        pair.mode = "directory"
    db.commit()
    return {"request_id": str(request_id), "count": len(people)}


def events(
    db: Session,
    token: str,
    request_id: UUID,
    items: list[dict],
    mode: str,
    fence: str | None = None,
) -> dict:
    pair, roster = _station(db, token)
    pair = leases.require_owner(db, pair, fence)
    if pair.directory_at is None:
        raise ApiError("DIRECTORY_REQUIRED", "Sync directory first.", 409)
    now = datetime.now(ZoneInfo("Africa/Cairo")).replace(tzinfo=None)
    added = store_punches(db, roster, items, "terminal", now)
    pair.last_seen = datetime.now(UTC)
    if added:
        pair.last_delivery_at = pair.last_seen
        latest = max(item["occurred_at"] for item in items)
        pair.last_device_at = max(pair.last_device_at or latest, latest)
    pair.mode = mode
    db.commit()
    return {"request_id": str(request_id), "count": len(items)}
