import asyncio
import logging
import re
from contextlib import asynccontextmanager, contextmanager, suppress
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from anyio.to_thread import current_default_thread_limiter

from app.api.v1.router import api_router
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.responses import error_response
from app.database.session import get_db, get_sessionmaker
from app.services.agent_ingestion import (
    AgentIngestionAdmission,
    AgentReadAdmission,
    agent_ingestion_kind,
    is_expensive_agent_read,
)
from app.services.attendance_refresh import Cursor, refresh_tracking_page
from app.services.screenshot_retention import cleanup_expired_screenshots, cleanup_orphan_screenshot_files
from app.storage.local import LocalScreenshotStorage
from datetime import UTC, datetime

logger = logging.getLogger(__name__)


def _is_agent_ingestion_path(path: str, method: str = "POST") -> bool:
    return agent_ingestion_kind(path, method) is not None


async def retention_worker() -> None:
    while True:
        try:
            with get_sessionmaker()() as db:
                await asyncio.to_thread(cleanup_expired_screenshots, db)
            await asyncio.to_thread(cleanup_orphan_screenshot_files, LocalScreenshotStorage(), now=datetime.now(UTC))
        except Exception:
            # The next scheduled pass retries; API startup and requests remain available.
            logger.exception("Screenshot retention cleanup failed; it will retry later")
        await asyncio.sleep(max(1, settings.screenshot_cleanup_interval_hours) * 3600)


EXPORT_CLEANUP_SECONDS = 15 * 60


async def export_cleanup_worker() -> None:
    """Spec 018: expire result-export files (24 h) and fail export jobs a restart
    stopped. Runs at start and every 15 minutes in the API itself, so it does
    not depend on the optional HCI worker. Idempotent across API processes."""
    from app.services.assessment_exports import maintain_all_exports

    while True:
        try:
            with get_sessionmaker()() as db:
                await asyncio.to_thread(maintain_all_exports, db)
        except Exception:
            logger.exception("Assessment export cleanup failed; it will retry later")
        await asyncio.sleep(EXPORT_CLEANUP_SECONDS)


async def assessment_log_cleanup_worker() -> None:
    """Spec 021: delete Assessments > Logs entries, and resolved problem reports,
    older than ASSESSMENT_LOG_RETENTION_DAYS. Same 15-minute rhythm as the export
    clean-up; idempotent across API processes."""
    from app.services.assessment_logs import cleanup

    while True:
        try:
            with get_sessionmaker()() as db:
                await asyncio.to_thread(cleanup, db)
        except Exception:
            logger.exception("Assessment log clean-up failed; it will retry later")
        await asyncio.sleep(EXPORT_CLEANUP_SECONDS)


ATTENDANCE_REFRESH_SECONDS = 60


def _refresh_attendance(cursor: Cursor | None) -> Cursor | None:
    with get_sessionmaker().begin() as db:
        next_cursor, refreshed = refresh_tracking_page(db, now=datetime.now(UTC), after=cursor)
    if refreshed:
        logger.info("Refreshed %d daily attendance snapshots", refreshed)
    return next_cursor


async def attendance_refresh_worker() -> None:
    cursor = None
    while True:
        await asyncio.sleep(ATTENDANCE_REFRESH_SECONDS)
        try:
            cursor = await asyncio.to_thread(_refresh_attendance, cursor)
        except Exception as error:
            # SQL exception parameters can contain private attendance details.
            logger.error("Attendance refresh failed (%s), will retry", type(error).__name__)


JOB_DESCRIPTION_REMINDER_SECONDS = 60 * 60


async def job_description_reminder_worker() -> None:
    """Spec 022: one reminder per sent job description version after
    JOB_DESCRIPTION_REMINDER_DAYS. Hourly; ``reminder_sent_at`` makes it once only."""
    from app.services.job_descriptions import send_due_reminders

    while True:
        try:
            with get_sessionmaker()() as db:
                await asyncio.to_thread(send_due_reminders, db)
        except Exception:
            logger.exception("Job description reminders failed; they will retry later")
        await asyncio.sleep(JOB_DESCRIPTION_REMINDER_SECONDS)


AUCTION_ROUNDS_SECONDS = 60


def _run_auction_rounds() -> None:
    from app.services.auction_round_clock import run_due

    with get_sessionmaker()() as db:
        run_due(db)
        from app.services.auction_scheduled_work import run

        run(db)


def _prepare_briefs() -> None:
    from datetime import UTC, datetime

    from app.services.auction_brief import prepare

    with get_sessionmaker()() as db:
        prepare(db, datetime.now(UTC))


async def task_brief_worker() -> None:
    await asyncio.sleep(15)
    while True:
        try:
            await asyncio.to_thread(_prepare_briefs)
        except Exception as error:
            logger.error("Weekly brief unavailable (%s)", type(error).__name__)
        await asyncio.sleep(1800)


async def auction_rounds_worker() -> None:
    """Spec 023: close auctions whose time has passed and remind before closing. Every API
    process runs it; ``run_due`` locks each auction, so only one of them handles it."""
    while True:
        await asyncio.sleep(AUCTION_ROUNDS_SECONDS)
        try:
            await asyncio.to_thread(_run_auction_rounds)
        except Exception as error:
            # SQL errors carry their parameters, so only the kind of error is logged.
            logger.error("Auction rounds were not checked (%s), will retry", type(error).__name__)


_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def _request_id(request: Request) -> str:
    """Spec 021: the caller's X-Request-ID when it is a plain token, else a new one."""
    given = request.headers.get("x-request-id", "")
    return given if _REQUEST_ID.match(given) else uuid4().hex


def _log_session_factory(app: FastAPI):
    """Sessions for a Logs entry written outside the failed request's own work.

    Follows a ``get_db`` override (tests) so an entry never reaches another database."""
    override = app.dependency_overrides.get(get_db)
    if override is None:
        return get_sessionmaker()

    @contextmanager
    def factory():
        sessions = override()
        try:
            yield next(sessions)
        finally:
            sessions.close()

    return factory


async def _log_server_error(
    request: Request, status: int, code: str, exception: str | None = None
) -> None:
    """Spec 021: any 5xx on /exam-station/* and /assessments/* becomes a ``server_error``."""
    from app.services.assessment_logs import is_logged_path, record_server_error

    if status < 500 or not is_logged_path(request.url.path):
        return
    state = request.state
    await asyncio.to_thread(
        record_server_error,
        _log_session_factory(request.app),
        path=request.url.path,
        method=request.method,
        status=status,
        error_code=code,
        request_id=getattr(state, "request_id", None),
        app_version=request.headers.get("x-app-version"),
        user_agent=request.headers.get("user-agent"),
        authorization=request.headers.get("authorization"),
        company_id=getattr(state, "log_company_id", None),
        employee_id=getattr(state, "log_employee_id", None),
        exception=exception,
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Synchronous SQLAlchemy endpoints run in AnyIO's worker pool. Keep that
    # pool aligned with the bounded database capacity so agent retry bursts do
    # not open dozens of transactions and starve interactive admin requests.
    current_default_thread_limiter().total_tokens = settings.api_thread_pool_size
    tasks = [
        asyncio.create_task(retention_worker()),
        asyncio.create_task(export_cleanup_worker()),
        asyncio.create_task(assessment_log_cleanup_worker()),
        asyncio.create_task(job_description_reminder_worker()),
    ]
    if settings.app_env.lower() == "production":
        tasks.append(asyncio.create_task(attendance_refresh_worker()))
    if settings.auction_houses_enabled:
        tasks.append(asyncio.create_task(auction_rounds_worker()))
        if settings.app_env.lower() == "production":
            tasks.append(asyncio.create_task(task_brief_worker()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError):
                await task


def create_app() -> FastAPI:
    production = settings.app_env.lower() == "production"
    agent_ingestion = AgentIngestionAdmission(settings.agent_ingestion_concurrency)
    agent_reads = AgentReadAdmission(max(1, settings.api_thread_pool_size - settings.agent_ingestion_concurrency))
    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        docs_url=None if production else "/docs",
        redoc_url=None if production else "/redoc",
        openapi_url=None if production else "/openapi.json",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        # Spec 016: report downloads name their file in Content-Disposition;
        # a cross-origin browser can read it only when it is exposed.
        expose_headers=["Content-Disposition"],
    )

    @app.middleware("http")
    async def add_security_headers(request: Request, call_next):
        started_at = perf_counter()
        request_id = _request_id(request)
        request.state.request_id = request_id
        ingestion_slot_acquired = False
        read_slot_acquired = False
        ingestion_kind = agent_ingestion_kind(request.url.path, request.method)
        if ingestion_kind is not None:
            ingestion_slot_acquired = await agent_ingestion.acquire(ingestion_kind)
            if not ingestion_slot_acquired:
                response = error_response(
                    code="AGENT_INGESTION_BUSY",
                    message="The server is catching up. Please retry this tracking update shortly.",
                    status_code=429,
                    details={"retry_after_seconds": 2},
                )
                response.headers["Retry-After"] = "2"
            else:
                response = None
        elif is_expensive_agent_read(request.url.path, request.method):
            read_slot_acquired = await agent_reads.acquire()
            if not read_slot_acquired:
                response = error_response(
                    code="AGENT_READ_BUSY",
                    message="The server is catching up. Please retry this view shortly.",
                    status_code=429,
                    details={"retry_after_seconds": 2},
                )
                response.headers["Retry-After"] = "2"
            else:
                response = None
        else:
            response = None
        try:
            if response is None:
                response = await call_next(request)
        finally:
            if ingestion_slot_acquired and ingestion_kind is not None:
                agent_ingestion.release(ingestion_kind)
            if read_slot_acquired:
                agent_reads.release()
        duration_ms = (perf_counter() - started_at) * 1000
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), payment=()",
        )
        if production:
            response.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        response.headers["X-Request-ID"] = request_id
        response.headers.setdefault("Server-Timing", f"app;dur={duration_ms:.1f}")
        if request.url.path.startswith(("/api/v1/auth", "/api/v1/employee-auth")):
            response.headers["Cache-Control"] = "no-store"
        elif request.url.path.startswith("/api/v1/hci/"):
            response.headers.setdefault("Cache-Control", "no-store")
        if duration_ms >= 750:
            logger.warning(
                "Slow API request method=%s path=%s status=%s duration_ms=%.1f",
                request.method,
                request.url.path,
                response.status_code,
                duration_ms,
            )
        return response

    def _apply_cors_headers(request: Request, response) -> None:
        # Unhandled exceptions are turned into a 500 by Starlette's outermost
        # ServerErrorMiddleware, which sits ABOVE CORSMiddleware, so that error
        # response never passes back through the CORS layer and would otherwise
        # reach the browser without Access-Control-Allow-Origin (surfacing a
        # real backend 500 as a misleading CORS/network failure). Re-apply the
        # same allowlist + credentials policy here so error responses are
        # readable by permitted origins while disallowed origins stay denied.
        origin = request.headers.get("origin")
        if not origin:
            return
        allowed = settings.cors_origins
        if origin in allowed or "*" in allowed:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Credentials"] = "true"
            existing_vary = response.headers.get("Vary")
            response.headers["Vary"] = f"{existing_vary}, Origin" if existing_vary else "Origin"

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception("Unhandled API exception", exc_info=exc)
        await _log_server_error(request, 500, "INTERNAL_SERVER_ERROR", exc.__class__.__name__)
        response = error_response(
            code="INTERNAL_SERVER_ERROR",
            message="An unexpected server error occurred.",
            status_code=500,
            details={} if production else {"type": exc.__class__.__name__},
        )
        _apply_cors_headers(request, response)
        if request.url.path.startswith("/api/v1/hci/"):
            response.headers["Cache-Control"] = "no-store"
        request_id = getattr(request.state, "request_id", None)
        if request_id:
            response.headers["X-Request-ID"] = request_id
        return response

    @app.exception_handler(ApiError)
    async def api_error_handler(request: Request, exc: ApiError):
        await _log_server_error(request, exc.status_code, exc.code)
        response = error_response(
            code=exc.code,
            message=exc.message,
            status_code=exc.status_code,
            details=exc.details,
        )
        retry_after = exc.details.get("retry_after_seconds")
        if exc.status_code == 429 and retry_after is not None:
            response.headers["Retry-After"] = str(retry_after)
        return response

    app.include_router(api_router, prefix="/api/v1")
    return app


app = create_app()
