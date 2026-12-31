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

LIFETIME = timedelta(minutes=10)


def _invalid() -> ApiError:
    return ApiError("PAIR_INVALID", "Device number expired, unavailable or already used.", 403)


def _code(company_id, code):
    return hash_token(f"terminal-approval:{company_id}:{code}")


def _expired(when):
    return (when if when.tzinfo else when.replace(tzinfo=UTC)) <= datetime.now(UTC)


def start(db: Session, terminal_tag: str) -> dict:
    # A generic installer must never let an unrelated tenant claim a number.
    # Bind before display, and fail closed when a company cannot be identified.
    companies = db.scalars(select(Company.id).where(Company.status == "active").limit(2)).all()
    if len(companies) != 1:
        raise ApiError("COMPANY_REQUIRED", "Company-specific setup required.", 409)
    company = companies[0]
    now = datetime.now(UTC)
    db.execute(
        delete(TerminalPair).where(
            TerminalPair.company_id == company,
            TerminalPair.active.is_(None),
            TerminalPair.expires_at <= now,
        )
    )
    token = secrets.token_hex(32)
    code = f"{secrets.randbelow(10**10):010d}"
    db.add(
        TerminalPair(
            company_id=company,
            terminal_tag=terminal_tag,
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


def approve(db: Session, admin: AdminUser, code: str) -> dict:
    _company_lock(db, admin)
    pair = db.scalar(
        select(TerminalPair)
        .where(
            TerminalPair.company_id == admin.company_id,
            TerminalPair.active.is_(None),
            TerminalPair.code_digest == _code(admin.company_id, code),
        )
        .with_for_update()
    )
    if not pair or _expired(pair.expires_at):
        raise _invalid()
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
            TerminalPair.id != pair.id,
        )
    )
    record_audit_log(db, admin, "terminal_paired", "terminal_pair", entity_id=pair.id)
    db.commit()
    return {"approved": True}


def disconnect(db: Session, admin: AdminUser, connection_id: UUID) -> dict:
    _company_lock(db, admin)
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
    )
    if not pair:
        raise _invalid()
    if not pair.active:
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


def capabilities(db: Session, token: str, observations: dict) -> dict:
    # The station row lock serializes retries and revocation. This is a
    # client report, not license attestation, an admin action or a heartbeat.
    pair, _ = _station(db, token)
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


def status(db: Session, token: str, mode: str, include_receipts: bool = False) -> dict:
    pair, roster = _station(db, token, pending=True)
    if not pair.active:
        return {"approved": False}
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
        result["check_mb20_build12"] = not _capability_recorded(db, pair)
        # Reconnect only. Include raw repeats so the helper need not re-send them.
        event = TerminalEvent
        known = db.execute(
            select(event.number, event.occurred_at, event.kind)
            .where(event.roster_id == roster.id)
            .order_by(event.occurred_at.desc())
            .limit(4000)
        )
        result["receipts"] = [
            hmac.digest(
                token.encode(),
                f"{number}|{at.isoformat(timespec='seconds')}|{kind}".encode(),
                "sha256",
            ).hex()[:32]
            for number, at, kind in known
        ]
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


def directory(db: Session, token: str, request_id: UUID, people: list[dict]) -> dict:
    pair, roster = _station(db, token)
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


def events(db: Session, token: str, request_id: UUID, items: list[dict], mode: str) -> dict:
    pair, roster = _station(db, token)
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
