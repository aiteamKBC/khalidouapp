"""Spec 022: import job descriptions in the handbook JSON format.

Shared by the HR screen (preview, then confirm) and the CLI
(``app.jobs.import_job_descriptions``). Nothing is created before Confirm,
everything is created as a Draft (never sent), and the uploaded file is not
kept: the preview holds the parsed file for 30 minutes under
``JOB_DESCRIPTION_STORAGE_PATH/tmp`` (deleted on confirm or expiry), never in
the database. Counts only in logs and the audit log, never names or text.

Format::

    {"handbook": {"acknowledgement_text": str, ...},
     "job_descriptions": [{"handbook_ref", "name_in_handbook", "job_title",
        "department", "details", "note", "role_purpose",
        "sections": [{"heading", "list_label", "items": [...]} | {"heading", "text"}],
        "outputs_and_performance_indicators", "skills", "effective_date",
        "khaliduo_match_hint": {"name_in_khaliduo", "confidence"}}]}
"""

from __future__ import annotations

import json
import os
import re
import secrets
import tempfile
import time
from dataclasses import asdict, dataclass, field
from datetime import date
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.job_descriptions.content import (
    ContentError,
    clean_title,
    guess_language,
    name_key,
    normalise_content,
    parse_effective_date,
)
from app.models import AdminUser, Employee, JobDescription, JobDescriptionVersion, Team, TeamMember
from app.services import job_descriptions as jd_service
from app.services.audit import record_audit_log
from app.services.employee_archive import current_employee_clause

PRESELECT = frozenset({"sure", "likely", "confirmed by owner"})
CONFIDENCES = PRESELECT | {"none"}
RECORDS_MAX = 500
FILE_MAX_BYTES = 5 * 1024 * 1024
PREVIEW_SECONDS = 30 * 60
_TOKEN = re.compile(r"^[A-Za-z0-9_-]{20,64}$")


@dataclass
class ParsedRecord:
    index: int
    handbook_ref: str | None
    name_in_handbook: str | None
    job_title: str
    department: str
    language: str
    effective_date: str | None  # ISO date or None
    content: dict
    hint_name: str | None
    confidence: str


@dataclass
class ParsedFile:
    records: list[ParsedRecord] = field(default_factory=list)


def _invalid(index: int | None, field_name: str, problem: str) -> ApiError:
    details = {"field": field_name, "problem": problem}
    if index is not None:
        details["index"] = index
    return ApiError("JD_IMPORT_INVALID", "This file is not in the job description import format.", 422, details)


def _short(value, index: int, name: str, limit: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise _invalid(index, name, "must be text")
    text = value.strip()
    if len(text) > limit:
        raise _invalid(index, name, f"longer than {limit} characters")
    return text or None


def load_json(raw: bytes | str | dict) -> dict:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, bytes):
        if len(raw) > FILE_MAX_BYTES:
            raise _invalid(None, "file", "larger than 5 MB")
        try:
            raw = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise _invalid(None, "file", "not UTF-8 text") from None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        raise _invalid(None, "file", "not JSON") from None
    if not isinstance(data, dict):
        raise _invalid(None, "file", "must be an object")
    return data


def parse(data: dict) -> ParsedFile:
    """Validate and normalise the handbook file. Errors name a field, never text."""
    handbook = data.get("handbook")
    if not isinstance(handbook, dict):
        raise _invalid(None, "handbook", "required")
    acknowledgement = handbook.get("acknowledgement_text")
    records = data.get("job_descriptions")
    if not isinstance(records, list) or not records:
        raise _invalid(None, "job_descriptions", "required")
    if len(records) > RECORDS_MAX:
        raise _invalid(None, "job_descriptions", f"more than {RECORDS_MAX} records")
    parsed = ParsedFile()
    for index, record in enumerate(records):
        if not isinstance(record, dict):
            raise _invalid(index, "record", "must be an object")
        hint = record.get("khaliduo_match_hint") or {}
        if not isinstance(hint, dict):
            raise _invalid(index, "khaliduo_match_hint", "must be an object")
        confidence = hint.get("confidence") or "none"
        if confidence not in CONFIDENCES:
            raise _invalid(index, "khaliduo_match_hint.confidence", "unknown value")
        effective_text = _short(record.get("effective_date"), index, "effective_date", 200)
        try:
            job_title = clean_title(record.get("job_title"))
            department = clean_title(record.get("department"), "department")
            content = normalise_content(
                {
                    "details": record.get("details") or {},
                    "note": record.get("note"),
                    "role_purpose": record.get("role_purpose"),
                    "sections": record.get("sections") or [],
                    "outputs_and_performance_indicators": record.get("outputs_and_performance_indicators"),
                    "skills": record.get("skills"),
                    "effective_date_text": effective_text,
                    "acknowledgement_text": acknowledgement,
                }
            )
        except ContentError as error:
            raise _invalid(index, error.field, error.problem) from None
        effective = parse_effective_date(effective_text)
        parsed.records.append(
            ParsedRecord(
                index=index,
                handbook_ref=_short(record.get("handbook_ref"), index, "handbook_ref", 60),
                name_in_handbook=_short(record.get("name_in_handbook"), index, "name_in_handbook", 200),
                job_title=job_title,
                department=department,
                language=guess_language(job_title, content.get("role_purpose")),
                effective_date=effective.isoformat() if effective else None,
                content=content,
                hint_name=_short(hint.get("name_in_khaliduo"), index, "khaliduo_match_hint.name_in_khaliduo", 255),
                confidence=confidence,
            )
        )
    return parsed


# ---- matching ------------------------------------------------------------------------


def _people(db: Session, company_id: UUID) -> tuple[dict[str, list[Employee]], dict, set]:
    employees = list(
        db.scalars(select(Employee).where(Employee.company_id == company_id, current_employee_clause()))
    )
    by_name: dict[str, list[Employee]] = {}
    for employee in employees:
        by_name.setdefault(name_key(employee.name), []).append(employee)
    teams: dict[UUID, list[str]] = {}
    for employee_id, name in db.execute(
        select(TeamMember.employee_id, Team.name)
        .join(Team, Team.id == TeamMember.team_id)
        .where(Team.company_id == company_id, TeamMember.status == "active")
        .order_by(Team.name)
    ).all():
        teams.setdefault(employee_id, []).append(name)
    with_jd = set(
        db.scalars(
            select(JobDescription.employee_id).where(
                JobDescription.company_id == company_id, JobDescription.employee_id.is_not(None)
            )
        )
    )
    return by_name, teams, with_jd


def match(db: Session, company_id: UUID, records: list[ParsedRecord]) -> list[dict]:
    """Pre-select only for a sure/likely/confirmed hint and exactly one current employee with that name."""
    by_name, teams, with_jd = _people(db, company_id)
    suggestions = []
    for record in records:
        found = by_name.get(name_key(record.hint_name), []) if record.hint_name else []
        if not found and record.name_in_handbook:
            found = by_name.get(name_key(record.name_in_handbook), [])
        suggested = found[0] if len(found) == 1 and record.confidence in PRESELECT and record.hint_name and name_key(found[0].name) == name_key(record.hint_name) else None
        suggestions.append(
            {
                "index": record.index,
                "handbook_ref": record.handbook_ref,
                "name_in_handbook": record.name_in_handbook,
                "name_in_khaliduo": record.hint_name,
                "job_title": record.job_title,
                "department": record.department,
                "confidence": record.confidence,
                "suggested_employee_id": str(suggested.id) if suggested else None,
                "candidates": [
                    {
                        "id": str(employee.id),
                        "name": employee.name,
                        "team": ", ".join(teams.get(employee.id, [])) or None,
                        "job_title": employee.job_title,
                        "status": employee.status,
                        "has_job_description": employee.id in with_jd,
                    }
                    for employee in sorted(found, key=lambda person: (person.name, str(person.id)))
                ],
            }
        )
    return suggestions


def counts(suggestions: list[dict]) -> dict:
    matched = sum(1 for item in suggestions if item["suggested_employee_id"])
    ambiguous = sum(1 for item in suggestions if not item["suggested_employee_id"] and len(item["candidates"]) > 1)
    return {
        "records": len(suggestions),
        "matched": matched,
        "ambiguous": ambiguous,
        "unmatched": len(suggestions) - matched - ambiguous,
    }


# ---- apply ---------------------------------------------------------------------------


def default_decisions(suggestions: list[dict]) -> list[dict]:
    """Pre-selected rows go to their employee; every other row becomes Unassigned."""
    return [
        {"index": item["index"], "employee_id": item["suggested_employee_id"], "skip": False}
        for item in suggestions
    ]


def apply(
    db: Session, company_id: UUID, admin: AdminUser | None, parsed: ParsedFile, decisions: list[dict], *, source: str
) -> dict:
    """Create Drafts (or a new draft version) and Unassigned records; one audit entry. Commits."""
    records = {record.index: record for record in parsed.records}
    chosen: dict[int, dict] = {}
    for decision in decisions:
        index = decision.get("index")
        if index not in records or index in chosen:
            raise ApiError("JD_IMPORT_DECISION_INVALID", "A decision does not match the file.", 422, {"index": index})
        chosen[index] = decision
    for record in parsed.records:
        chosen.setdefault(record.index, {"index": record.index, "employee_id": None, "skip": False})
    targets: dict[UUID, int] = {}
    current = {
        employee.id: employee
        for employee in db.scalars(select(Employee).where(Employee.company_id == company_id, current_employee_clause()))
    }
    for index, decision in sorted(chosen.items()):
        if decision.get("skip") or not decision.get("employee_id"):
            continue
        try:
            employee_id = UUID(str(decision["employee_id"]))
        except ValueError:
            raise ApiError("JD_IMPORT_EMPLOYEE_INVALID", "Choose a current employee.", 422, {"index": index}) from None
        if employee_id not in current:
            raise ApiError("JD_IMPORT_EMPLOYEE_INVALID", "Choose a current employee.", 422, {"index": index})
        if employee_id in targets:
            raise ApiError(
                "JD_DUPLICATE_EMPLOYEE",
                "Two records cannot go to the same employee.",
                422,
                {"indexes": [targets[employee_id], index]},
            )
        targets[employee_id] = index
    existing = {
        jd.employee_id: jd
        for jd in db.scalars(
            select(JobDescription).where(
                JobDescription.company_id == company_id, JobDescription.employee_id.in_(list(targets))
            )
        )
    } if targets else {}
    if existing:
        drafts = set(
            db.scalars(
                select(JobDescriptionVersion.job_description_id).where(
                    JobDescriptionVersion.job_description_id.in_([jd.id for jd in existing.values()]),
                    JobDescriptionVersion.state == "draft",
                )
            )
        )
        blocked = sorted(targets[employee_id] for employee_id, jd in existing.items() if jd.id in drafts)
        if blocked:
            raise ApiError(
                "JD_DRAFT_EXISTS",
                "An employee already has a draft. Send or change it before importing.",
                409,
                {"indexes": blocked},
            )
    moment = jd_service.now_utc()
    created = {"drafts_created": 0, "versions_added": 0, "unassigned_created": 0, "skipped": 0}
    for index, decision in sorted(chosen.items()):
        record = records[index]
        if decision.get("skip"):
            created["skipped"] += 1
            continue
        employee_id = UUID(str(decision["employee_id"])) if decision.get("employee_id") else None
        jd = existing.get(employee_id) if employee_id else None
        if jd is None:
            jd = JobDescription(
                company_id=company_id,
                employee_id=employee_id,
                handbook_ref=record.handbook_ref,
                source_name=None if employee_id else (record.name_in_handbook or record.hint_name),
                created_by_admin_user_id=admin.id if admin else None,
                created_at=moment,
                updated_at=moment,
            )
            db.add(jd)
            db.flush()
            created["drafts_created" if employee_id else "unassigned_created"] += 1
        else:
            jd.updated_at = moment
            if record.handbook_ref and not jd.handbook_ref:
                jd.handbook_ref = record.handbook_ref
            created["versions_added"] += 1
        jd_service.new_version(
            db,
            jd,
            admin=admin,
            data=jd_service.VersionInput(
                job_title=record.job_title,
                department=record.department,
                language=record.language,
                effective_date=date.fromisoformat(record.effective_date) if record.effective_date else None,
                effective_date_set=True,
                content=record.content,
            ),
            at=moment,
            event_detail={"source": "import"},
        )
    if admin is not None:
        record_audit_log(
            db,
            admin,
            "job_descriptions_imported",
            "job_description",
            details={"records": len(parsed.records), "source": source, **created},
        )
    db.commit()
    return created


# ---- preview cache (screen) ----------------------------------------------------------


def _tmp_dir() -> Path:
    # The system temporary folder: always present and writable by the API, and the
    # file lives at most PREVIEW_SECONDS. Nothing about imports is kept on disk.
    path = Path(tempfile.gettempdir()).resolve() / "khaliduo-jd-import"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _sweep(now: float) -> None:
    for item in [*_tmp_dir().glob("*.json"), *_tmp_dir().glob("*.claimed")]:
        try:
            if now - item.stat().st_mtime > PREVIEW_SECONDS:
                item.unlink(missing_ok=True)
        except OSError:
            continue


def preview(db: Session, admin: AdminUser, raw: bytes | str | dict) -> dict:
    jd_service.require_hr(admin)
    parsed = parse(load_json(raw))
    suggestions = match(db, admin.company_id, parsed.records)
    now = time.time()
    _sweep(now)
    token = secrets.token_urlsafe(24)
    payload = {
        "company_id": str(admin.company_id),
        "admin_user_id": str(admin.id),
        "expires": now + PREVIEW_SECONDS,
        "records": [asdict(record) for record in parsed.records],
    }
    (_tmp_dir() / f"{token}.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return {"file_token": token, "records": suggestions, "counts": counts(suggestions), "expires_in_seconds": PREVIEW_SECONDS}


def confirm(db: Session, admin: AdminUser, file_token: str, decisions: list[dict]) -> dict:
    jd_service.require_hr(admin)
    expired = ApiError("JD_IMPORT_EXPIRED", "This preview has expired. Upload the file again.", 410)
    if not _TOKEN.match(file_token or ""):
        raise expired
    path = _tmp_dir() / f"{file_token}.json"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise expired from None
    if (
        payload.get("company_id") != str(admin.company_id)
        or payload.get("admin_user_id") != str(admin.id)
    ):
        raise expired
    if payload.get("expires", 0) < time.time():
        path.unlink(missing_ok=True)
        raise expired
    parsed = ParsedFile(records=[ParsedRecord(**record) for record in payload["records"]])
    # M5: claim the preview atomically before applying it, so two confirms of
    # one token (double click, two tabs) never import twice: only one rename
    # succeeds; the other is refused.
    claimed = path.with_name(f"{file_token}.{secrets.token_hex(8)}.claimed")
    try:
        os.replace(path, claimed)
    except OSError:
        raise ApiError(
            "JD_IMPORT_USED", "This preview is already being imported or has expired. Upload the file again.", 409
        ) from None
    keep = False
    try:
        return apply(db, admin.company_id, admin, parsed, decisions, source="screen")
    except ApiError:
        # Refused before anything was created (duplicate employee, existing
        # draft, invalid employee): HR may fix the decisions and confirm again.
        db.rollback()
        try:
            os.replace(claimed, path)
            keep = True
        except OSError:
            pass
        raise
    finally:
        if not keep:
            claimed.unlink(missing_ok=True)
