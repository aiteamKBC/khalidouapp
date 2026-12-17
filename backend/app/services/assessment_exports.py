"""Spec 018: bulk export jobs of assessment results, and "generate missing summaries".

Contract: specs/018-results-export/contracts.md ("Jobs and API"). HR and
general admin only (``access.require_hr``) in every use case.

- ``start_export`` previews the scope; up to ``assessment_export_sync_limit``
  people it builds the file in the request and returns a ready job, above it
  queues the job and ``run_export`` builds it after the response (FastAPI
  ``BackgroundTasks``, own session, the AI marking pattern).
- Files are written atomically under
  ``assessment_export_storage_path/<company>/<job id>.<ext>`` and expire
  ``assessment_export_ttl_hours`` after they are ready.
- Only the admin who asked for a job sees, polls or downloads it. Another HR
  admin of the same company gets 404, like another company's job.
- ``start_summaries`` writes missing AI summaries (at most 50 people, always in
  the background, ``assessment_report.generate_summary`` per person). An export
  never starts it.
- ``maintain_exports`` (worker step in ``app/jobs/hci.py``) deletes expired
  files and fails jobs that stopped part way.

Nothing here logs names, answers or file contents; job errors are short fixed
messages; audit details hold ids and counts only.
"""

import logging
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

from sqlalchemy import exists, or_, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import ApiError
from app.domain.assessments import export_scope
from app.models import AdminUser, Employee, TaskNotification
from app.models.assessments import (
    AssessmentCandidate,
    AssessmentExport,
    AssessmentReportSummary,
)
from app.models.hci_delivery import HciAssignment
from app.services import (
    assessment_export_data,
    assessment_export_files,
    assessment_export_pdf,
    assessment_report,
)
from app.services.assessment_access import AssessmentAccess, access_for, candidates_enabled
from app.services.audit import record_audit_log

logger = logging.getLogger(__name__)

LIST_DAYS = 7
LIST_LIMIT = 50
STALE_MINUTES = 30
MAINTAIN_LIMIT = 100
ENTITY = "assessment_export"
FORMAT_LABELS = {"xlsx": "Excel", "csv": "CSV", "pdf": "comparison PDF", "zip": "report ZIP"}
MEDIA = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv; charset=utf-8",
    "pdf": "application/pdf",
    "zip": "application/zip",
}
FAILED_MESSAGE = "The export could not be built. Try again."
STOPPED_MESSAGE = "The export stopped before it finished. Try again."
ACCESS_MESSAGE = "Your access changed, so the export was not built."


def now() -> datetime:
    """The one clock for export jobs (tests monkeypatch it)."""
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def _iso(value: datetime | None) -> str | None:
    value = _aware(value)
    return value.isoformat() if value else None


# ---- scope and views ------------------------------------------------------------


def _scope(body, *, require_format: bool) -> export_scope.ExportScope:
    try:
        scope = export_scope.parse_scope(body, require_format=require_format)
    except export_scope.ScopeTooLarge as error:
        raise ApiError("EXPORT_TOO_LARGE", str(error), 400) from None
    except ValueError as error:
        raise ApiError("EXPORT_SCOPE_INVALID", str(error), 400) from None
    if scope.filters.person_type == "candidate" and not candidates_enabled():
        raise ApiError("CANDIDATES_DISABLED", "Candidate assessments are not enabled.", 404)
    return scope


def job_view(job: AssessmentExport, current: datetime | None = None) -> dict:
    current = current or now()
    expires = _aware(job.expires_at)
    ready = (
        job.kind == "export"
        and job.status == "ready"
        and bool(job.file_path)
        and expires is not None
        and expires > current
    )
    return {
        "id": str(job.id),
        "kind": job.kind,
        "format": job.format,
        "status": job.status,
        "progress_done": job.progress_done or 0,
        "progress_total": job.progress_total or 0,
        "people_count": job.people_count or 0,
        "attempt_count": job.attempt_count or 0,
        "row_count": job.row_count or 0,
        "file_name": job.file_name,
        "error": job.error or "",
        "created_at": _iso(job.created_at),
        "finished_at": _iso(job.finished_at),
        "expires_at": _iso(job.expires_at),
        "download_ready": ready,
    }


def _own_job(db: Session, access: AssessmentAccess, job_id: UUID) -> AssessmentExport:
    """The caller's own job in his company; anything else is 404 (not 403)."""
    job = db.scalar(
        select(AssessmentExport).where(
            AssessmentExport.id == job_id,
            AssessmentExport.company_id == access.admin.company_id,
            AssessmentExport.requested_by_admin_user_id == access.admin.id,
        )
    )
    if job is None:
        raise ApiError("EXPORT_NOT_FOUND", "Not found.", 404)
    return job


# ---- files ----------------------------------------------------------------------


def _root() -> Path:
    return Path(settings.assessment_export_storage_path).resolve()


def _resolve(relative: str | None) -> Path | None:
    """A stored relative path, only if it stays inside the storage folder."""
    if not relative:
        return None
    root = _root()
    path = (root / relative).resolve()
    if root not in path.parents:
        return None
    return path


def _write(company_id: UUID, job_id: UUID, extension: str, content: bytes) -> str:
    folder = _root() / str(company_id)
    folder.mkdir(parents=True, exist_ok=True)
    final = folder / f"{job_id}.{extension}"
    temporary = folder / f".{job_id}.{extension}.tmp"
    try:
        temporary.write_bytes(content)
        os.replace(temporary, final)
    finally:
        temporary.unlink(missing_ok=True)
    return f"{company_id}/{job_id}.{extension}"


def _remove(job: AssessmentExport) -> None:
    path = _resolve(job.file_path)
    if path is not None:
        path.unlink(missing_ok=True)
    if job.format:
        folder = _root() / str(job.company_id)
        (folder / f".{job.id}.{job.format}.tmp").unlink(missing_ok=True)


def _expire(job: AssessmentExport) -> None:
    _remove(job)
    job.status = "expired"
    job.file_path = None


# ---- notifications and audit ----------------------------------------------------


def _notify(db: Session, job: AssessmentExport, ready: bool, message: str) -> None:
    key = f"assessment-export:{job.id}"
    if db.scalar(select(TaskNotification.id).where(TaskNotification.dedupe_key == key)):
        return
    db.add(
        TaskNotification(
            company_id=job.company_id,
            admin_user_id=job.requested_by_admin_user_id,
            notification_type="assessment_export_ready" if ready else "assessment_export_failed",
            title="Assessment export ready" if ready else "Assessment export failed",
            message=message[:1000],
            dedupe_key=key,
        )
    )


def _export_message(job: AssessmentExport, ready: bool) -> str:
    label = FORMAT_LABELS.get(job.format or "", "export")
    people = job.people_count or 0
    noun = "person" if people == 1 else "people"
    if ready:
        return f"Your {label} export of {people} {noun} is ready to download."
    return f"Your {label} export of {people} {noun} could not be built. Try again."


def _audit_scope(scope: export_scope.ExportScope) -> dict:
    """The validated scope: ids, filters and options, never names."""
    data = scope.to_json()
    data.pop("format", None)
    # The typed search may be a name: the audit keeps only that one was used.
    filters = data.get("filters") or {}
    filters["search"] = bool(filters.get("search"))
    return data


def _audit_export(db: Session, admin: AdminUser, job: AssessmentExport, scope) -> None:
    details = {
        "format": job.format,
        "scope": _audit_scope(scope),
        "people_count": job.people_count,
        "attempt_count": job.attempt_count,
        "row_count": job.row_count,
        "background": job.progress_total > settings.assessment_export_sync_limit,
    }
    if job.format == "zip":
        # Owner decision 16 Dec: the ZIP holds the individual reports with keys.
        details["contains_answer_keys"] = True
    record_audit_log(
        db, admin, "assessment_results_exported", ENTITY, entity_id=job.id, details=details
    )


# ---- building -------------------------------------------------------------------


def _content(
    db: Session, access: AssessmentAccess, scope, data: dict, job: AssessmentExport | None = None
) -> bytes:
    file_format = scope.format
    if file_format == "xlsx":
        return assessment_export_files.xlsx(data)
    if file_format == "csv":
        return assessment_export_files.csv_bytes(data)
    if file_format == "pdf":
        return assessment_export_pdf.comparison_pdf(data, scope.language)
    employee_ids = [UUID(str(person["employee_id"])) for person in data.get("people") or []]

    def progress(done: int) -> None:
        if job is not None:
            job.progress_done = done
            db.commit()

    return assessment_export_pdf.zip_bytes(
        db, access, employee_ids, scope.language, on_progress=progress
    )


def _build(db: Session, access: AssessmentAccess, job: AssessmentExport, scope) -> None:
    """Collect, lay out and store the file, then mark the job ready (caller commits)."""
    data = assessment_export_data.collect(db, access, scope)
    people = data.get("people") or []
    job.people_count = int(data.get("people_count", len(people)))
    job.attempt_count = int(data.get("attempt_count", 0))
    job.progress_total = max(job.progress_total or 0, job.people_count)
    db.commit()  # never hold a transaction while the file is laid out
    content = _content(db, access, scope, data, job)
    if scope.format in {"xlsx", "csv"}:
        job.row_count = sum(len(person.get("attempts") or []) for person in people)
    else:
        job.row_count = len(people)
    job.file_path = _write(job.company_id, job.id, scope.format, content)
    finished = now()
    job.file_name = export_scope.export_file_name(scope.format, finished.date())
    job.status = "ready"
    job.progress_done = job.progress_total
    job.finished_at = finished
    job.expires_at = finished + timedelta(hours=settings.assessment_export_ttl_hours)
    job.error = ""
    _audit_export(db, access.admin, job, scope)


def _fail(job: AssessmentExport, message: str) -> None:
    _remove(job)
    job.status = "failed"
    job.file_path = None
    job.error = message[:500]
    job.finished_at = now()
    _log_failed(job, message)


def _log_failed(job: AssessmentExport, message: str) -> None:
    """Spec 021: ``export_failed`` on Assessments > Logs, committed with the job."""
    from sqlalchemy.orm import object_session

    from app.services import assessment_log

    db = object_session(job)
    if db is None:
        return
    assessment_log.error(
        db,
        "export_failed",
        company_id=job.company_id,
        summary=f"Export failed: {message[:200]}",
        admin_user_id=job.requested_by_admin_user_id,
        details={
            "job_id": str(job.id),
            "job_kind": job.kind,
            "format": job.format,
            "people": job.people_count,
        },
        group_key=f"export_failed:{job.kind}:{job.format or 'none'}",
    )


def _safe_error(error: Exception) -> str:
    # ApiError messages are written for users and never hold personal data.
    return error.message if isinstance(error, ApiError) else FAILED_MESSAGE


def _job_access(db: Session, job: AssessmentExport) -> AssessmentAccess | None:
    """The requesting admin's access, re-evaluated now (revoked HR stops the job)."""
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.id == job.requested_by_admin_user_id,
            AdminUser.company_id == job.company_id,
            AdminUser.status == "active",
        )
    )
    if admin is None:
        return None
    access = access_for(db, admin)
    return access if access.is_hr else None


# ---- use cases ------------------------------------------------------------------


def preview_export(db: Session, access: AssessmentAccess, body) -> dict:
    access.require_hr()
    scope = _scope(body, require_format=False)
    return assessment_export_data.preview(db, access, scope)


def start_export(db: Session, access: AssessmentAccess, body, background_tasks) -> dict:
    access.require_hr()
    scope = _scope(body, require_format=True)
    summary = assessment_export_data.preview(db, access, scope)
    people = int(summary.get("people_count") or 0)
    if people > export_scope.MAX_PEOPLE:
        raise ApiError("EXPORT_TOO_LARGE", f"Choose at most {export_scope.MAX_PEOPLE} people.", 400)
    if people == 0:
        raise ApiError("EXPORT_EMPTY", "No released results match this export.", 400)
    sync = people <= settings.assessment_export_sync_limit
    job = AssessmentExport(
        company_id=access.admin.company_id,
        requested_by_admin_user_id=access.admin.id,
        kind="export",
        format=scope.format,
        scope=scope.to_json(),
        status="running" if sync else "queued",
        progress_done=0,
        progress_total=people,
        people_count=people,
        attempt_count=int(summary.get("attempt_count") or 0),
        row_count=0,
        error="",
        started_at=now() if sync else None,
    )
    db.add(job)
    db.commit()
    if not sync:
        background_tasks.add_task(run_export, db.get_bind(), job.id)
        return job_view(job)
    try:
        _build(db, access, job, scope)
        db.commit()
    except Exception as error:
        db.rollback()
        logger.warning("Assessment export did not finish: %s", type(error).__name__)
        job = db.get(AssessmentExport, job.id)
        _fail(job, _safe_error(error))
        db.commit()
        if isinstance(error, ApiError):
            raise
        raise ApiError("EXPORT_FAILED", FAILED_MESSAGE, 500) from None
    return job_view(job)


def run_export(bind: Engine, job_id: UUID) -> None:
    """Background build of one queued export. Never raises; logs the error type only."""
    try:
        with Session(bind=bind, expire_on_commit=False, autoflush=False) as db:
            job = db.get(AssessmentExport, job_id)
            if job is None or job.kind != "export" or job.status != "queued":
                return
            access = _job_access(db, job)
            if access is None:
                _fail(job, ACCESS_MESSAGE)
                _notify(db, job, False, _export_message(job, False))
                db.commit()
                return
            job.status, job.started_at = "running", now()
            db.commit()
            try:
                scope = export_scope.parse_scope(job.scope, require_format=True)
                _build(db, access, job, scope)
                _notify(db, job, True, _export_message(job, True))
                db.commit()
            except Exception as error:  # noqa: BLE001 - recorded on the job
                db.rollback()
                logger.warning("Assessment export did not finish: %s", type(error).__name__)
                job = db.get(AssessmentExport, job_id)
                _fail(job, _safe_error(error))
                _notify(db, job, False, _export_message(job, False))
                db.commit()
    except Exception as error:  # noqa: BLE001 - the worker fails a stuck job later
        logger.warning("Assessment export job could not be updated: %s", type(error).__name__)


def list_exports(db: Session, access: AssessmentAccess) -> list[dict]:
    access.require_hr()
    current = now()
    rows = db.scalars(
        select(AssessmentExport)
        .where(
            AssessmentExport.company_id == access.admin.company_id,
            AssessmentExport.requested_by_admin_user_id == access.admin.id,
            AssessmentExport.created_at >= current - timedelta(days=LIST_DAYS),
        )
        .order_by(AssessmentExport.created_at.desc(), AssessmentExport.id)
        .limit(LIST_LIMIT)
    )
    return [job_view(row, current) for row in rows]


def get_export(db: Session, access: AssessmentAccess, job_id: UUID) -> dict:
    access.require_hr()
    return job_view(_own_job(db, access, job_id))


def download_export(db: Session, access: AssessmentAccess, job_id: UUID) -> dict:
    """The stored file of a ready export: ``{path, file_name, media_type}``.

    410 EXPORT_EXPIRED when it has expired or its file is gone (the file is
    then deleted and the job set ``expired``); 409 EXPORT_NOT_READY before.
    """
    access.require_hr()
    job = _own_job(db, access, job_id)
    if job.kind != "export":
        raise ApiError("EXPORT_NOT_FOUND", "Not found.", 404)
    if job.status == "expired":
        raise ApiError("EXPORT_EXPIRED", "This export has expired. Export again.", 410)
    if job.status != "ready":
        raise ApiError("EXPORT_NOT_READY", "This export is not ready yet.", 409)
    path = _resolve(job.file_path)
    expires = _aware(job.expires_at)
    if path is None or not path.is_file() or expires is None or expires <= now():
        _expire(job)
        db.commit()
        raise ApiError("EXPORT_EXPIRED", "This export has expired. Export again.", 410)
    record_audit_log(
        db,
        access.admin,
        "assessment_export_downloaded",
        ENTITY,
        entity_id=job.id,
        details={"format": job.format, "people_count": job.people_count},
    )
    db.commit()
    return {"path": path, "file_name": job.file_name, "media_type": MEDIA[job.format]}


# ---- missing AI summaries -------------------------------------------------------


def _summary_people(
    db: Session, company: UUID, people: tuple[UUID, ...], current: datetime
) -> list[UUID]:
    """The asked people in the company with a released exam result, no live
    summary, and (candidates) not past retention. One bounded query."""
    released = exists().where(
        HciAssignment.company_id == company,
        HciAssignment.employee_id == Employee.id,
        HciAssignment.track == "exam",
        HciAssignment.status == "submitted",
        HciAssignment.reset_at.is_(None),
        HciAssignment.result_released_at.is_not(None),
    )
    live = exists().where(
        AssessmentReportSummary.company_id == company,
        AssessmentReportSummary.employee_id == Employee.id,
        AssessmentReportSummary.superseded_at.is_(None),
    )
    retired = exists().where(
        AssessmentCandidate.company_id == company,
        AssessmentCandidate.employee_id == Employee.id,
        AssessmentCandidate.delete_after.is_not(None),
        AssessmentCandidate.delete_after <= current,
    )
    found = set(
        db.scalars(
            select(Employee.id).where(
                Employee.company_id == company,
                Employee.id.in_(people),
                released,
                ~live,
                ~retired,
            )
        )
    )
    return [person for person in people if person in found]


def start_summaries(db: Session, access: AssessmentAccess, body, background_tasks) -> dict:
    access.require_hr()
    try:
        request = export_scope.parse_summaries(body)
    except export_scope.TooManySummaries as error:
        raise ApiError("EXPORT_SUMMARIES_TOO_MANY", str(error), 400) from None
    except ValueError as error:
        raise ApiError("EXPORT_SCOPE_INVALID", str(error), 400) from None
    if not assessment_report.ai_configured():
        raise ApiError("REPORT_AI_NOT_CONFIGURED", "The AI summary is not set up.", 503)
    company = access.admin.company_id
    people = _summary_people(db, company, request.people, now())
    job = AssessmentExport(
        company_id=company,
        requested_by_admin_user_id=access.admin.id,
        kind="summaries",
        format=None,
        scope={
            "people": [str(value) for value in people],
            "language": request.language,
            "requested_count": len(request.people),
            "skipped_count": len(request.people) - len(people),
        },
        status="queued",
        progress_done=0,
        progress_total=len(people),
        people_count=len(people),
        attempt_count=0,
        row_count=0,
        error="",
    )
    db.add(job)
    db.commit()
    background_tasks.add_task(run_summaries, db.get_bind(), job.id)
    return job_view(job)


def run_summaries(bind: Engine, job_id: UUID) -> None:
    """Write one summary per person; one failure does not stop the others."""
    try:
        with Session(bind=bind, expire_on_commit=False, autoflush=False) as db:
            job = db.get(AssessmentExport, job_id)
            if job is None or job.kind != "summaries" or job.status != "queued":
                return
            access = _job_access(db, job)
            if access is None:
                _fail(job, ACCESS_MESSAGE)
                _notify(db, job, False, "The AI summaries were not written: your access changed.")
                db.commit()
                return
            job.status, job.started_at = "running", now()
            db.commit()
            scope = dict(job.scope or {})
            language = scope.get("language") or "en"
            written = failed = 0
            for value in scope.get("people") or []:
                try:
                    assessment_report.generate_summary(db, access, UUID(value), None, language)
                    written += 1
                except Exception as error:  # noqa: BLE001 - counted, the loop goes on
                    db.rollback()
                    failed += 1
                    logger.warning("AI summary in a job did not finish: %s", type(error).__name__)
                job = db.get(AssessmentExport, job_id)
                job.progress_done = written + failed
                db.commit()
            job.row_count = written
            job.scope = {**scope, "written_count": written, "failed_count": failed}
            job.finished_at = now()
            ok = written > 0 or failed == 0
            job.status = "ready" if ok else "failed"
            job.error = f"{failed} summaries could not be written." if failed else ""
            message = f"AI summaries: {written} written" + (
                f", {failed} could not be written." if failed else "."
            )
            _notify(db, job, ok, message)
            record_audit_log(
                db,
                access.admin,
                "assessment_summaries_generated",
                ENTITY,
                entity_id=job.id,
                details={
                    "format": None,
                    "scope": {"people": scope.get("people") or [], "language": language},
                    "people_count": job.people_count,
                    "attempt_count": 0,
                    "row_count": written,
                    "written_count": written,
                    "failed_count": failed,
                    "skipped_count": scope.get("skipped_count", 0),
                },
            )
            db.commit()
    except Exception as error:  # noqa: BLE001 - the worker fails a stuck job later
        logger.warning("AI summaries job could not be updated: %s", type(error).__name__)


# ---- worker step ----------------------------------------------------------------


def maintain_exports(
    db: Session, company_id: UUID, current: datetime | None = None, limit: int = MAINTAIN_LIMIT
) -> dict:
    """Delete expired files (status ``expired``) and fail jobs stuck for 30 minutes.

    Bounded per run; commits. A queued job older than 30 minutes never started
    (the server restarted), so it fails too.
    """
    current = current or now()
    expired = list(
        db.scalars(
            select(AssessmentExport)
            .where(
                AssessmentExport.company_id == company_id,
                AssessmentExport.status == "ready",
                AssessmentExport.expires_at <= current,
            )
            .order_by(AssessmentExport.expires_at, AssessmentExport.id)
            .limit(limit)
        )
    )
    for job in expired:
        _expire(job)
    cutoff = current - timedelta(minutes=STALE_MINUTES)
    stuck = list(
        db.scalars(
            select(AssessmentExport)
            .where(
                AssessmentExport.company_id == company_id,
                or_(
                    (AssessmentExport.status == "running")
                    & (AssessmentExport.started_at <= cutoff),
                    (AssessmentExport.status == "queued") & (AssessmentExport.created_at <= cutoff),
                ),
            )
            .order_by(AssessmentExport.created_at, AssessmentExport.id)
            .limit(limit)
        )
    )
    for job in stuck:
        _fail(job, STOPPED_MESSAGE)
        if job.kind == "export":
            message = _export_message(job, False)
        else:
            message = "The AI summaries job stopped before it finished."
        _notify(db, job, False, message)
    db.commit()
    return {
        "expired": len(expired),
        "failed": len(stuck),
        "more_work_likely": len(expired) == limit or len(stuck) == limit,
    }


def maintain_all_exports(db: Session, current: datetime | None = None) -> dict:
    """``maintain_exports`` for every company that has an export needing it.

    Runs inside the API process (``app.main.export_cleanup_worker``) on start
    and every 15 minutes, so expiry does not depend on the optional HCI worker.
    Also removes files in the storage folder that no ready job points to (left
    behind by a crash between writing the file and saving the job). Bounded.
    """
    current = current or now()
    cutoff = current - timedelta(minutes=STALE_MINUTES)
    companies = list(
        db.scalars(
            select(AssessmentExport.company_id)
            .where(
                or_(
                    (AssessmentExport.status == "ready") & (AssessmentExport.expires_at <= current),
                    (AssessmentExport.status == "running")
                    & (AssessmentExport.started_at <= cutoff),
                    (AssessmentExport.status == "queued") & (AssessmentExport.created_at <= cutoff),
                )
            )
            .distinct()
            .limit(MAINTAIN_LIMIT)
        )
    )
    totals = {"expired": 0, "failed": 0, "orphans": 0}
    for company_id in companies:
        result = maintain_exports(db, company_id, current)
        totals["expired"] += result["expired"]
        totals["failed"] += result["failed"]
    totals["orphans"] = _remove_orphans(db, current)
    return totals


def _remove_orphans(db: Session, current: datetime, limit: int = 500) -> int:
    """Delete stored files older than the TTL that no ready job points to."""
    root = _root()
    if not root.is_dir():
        return 0
    live = {
        path
        for path in db.scalars(
            select(AssessmentExport.file_path).where(
                AssessmentExport.status == "ready", AssessmentExport.file_path.is_not(None)
            )
        )
    }
    oldest = (current - timedelta(hours=settings.assessment_export_ttl_hours)).timestamp()
    removed = 0
    for path in root.glob("*/*"):
        if removed >= limit:
            break
        if not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        if relative in live or path.stat().st_mtime > oldest:
            continue
        try:
            path.unlink()
            removed += 1
        except OSError:
            logger.warning("Could not remove an expired export file")
    return removed
