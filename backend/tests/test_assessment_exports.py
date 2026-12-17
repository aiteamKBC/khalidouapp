# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 018 agent C: export jobs, downloads, expiry, worker step and summaries.

The read model and the file builders (agents A and B) are replaced by fakes
that return the contract's shapes; everything else (routes, access, jobs,
files, audit, notifications) runs for real against the shared fixture.
Background tasks run inside the TestClient request, after the response.
"""

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.domain.assessments import export_scope
from app.models import AuditLog, Employee, TaskNotification
from app.models.assessments import AssessmentExport, AssessmentReportSummary
from app.models.hci_delivery import HciAssignment
from app.services import (
    assessment_export_data,
    assessment_export_files,
    assessment_export_pdf,
    assessment_exports,
    assessment_report,
)
from test_assessment_survey import admin, employee_headers, enabled, h  # noqa: F401
from test_hci_foundation import hci_api  # noqa: F401

SECRET = "Secret Person"
BASE = "/assessments/admin/exports"


@pytest.fixture()
def fake(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "assessment_export_storage_path", tmp_path / "exports")
    monkeypatch.setattr(settings, "assessment_export_sync_limit", 25)
    state = SimpleNamespace(people=3, fail=False, scopes=[], zip_ids=None, root=tmp_path)

    def preview(db, access, scope):
        access.require_hr()
        state.scopes.append(scope)
        return {
            "people_count": state.people,
            "attempt_count": state.people * 2,
            "missing_summaries": 1,
            "stale_summaries": 0,
            "sync": state.people <= 25,
        }

    def collect(db, access, scope):
        access.require_hr()
        if state.fail:
            raise RuntimeError(f"{SECRET} could not be read")
        people = [
            {
                "employee_id": str(uuid4()),
                "type": "employee",
                "name": f"{SECRET} {index}",
                "attempts": [{"code": "T1"}, {"code": "T2"}],
            }
            for index in range(state.people)
        ]
        return {
            "people": people,
            "tests": [],
            "people_count": len(people),
            "attempt_count": 2 * len(people),
        }

    def zip_bytes(db, access, employee_ids, language, on_progress=None):
        state.zip_ids = (employee_ids, language)
        return b"PK-zip"

    monkeypatch.setattr(assessment_export_data, "preview", preview)
    monkeypatch.setattr(assessment_export_data, "collect", collect)
    monkeypatch.setattr(assessment_export_files, "xlsx", lambda data: b"PK-xlsx")
    monkeypatch.setattr(assessment_export_files, "csv_bytes", lambda data: b"\xef\xbb\xbfcsv")
    monkeypatch.setattr(assessment_export_pdf, "comparison_pdf", lambda d, lang: b"%PDF-1")
    monkeypatch.setattr(assessment_export_pdf, "zip_bytes", zip_bytes)
    return state


def body(file_format="xlsx", **extra):
    return {"source": "results", "people": None, "filters": {}, "format": file_format, **extra}


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()["data"]


def code(response, status):
    assert response.status_code == status, response.text
    return response.json()["error"]["code"]


def rows(h, model, *where):
    with h.factory() as db:
        return list(db.scalars(select(model).where(*where)))


def export(h, actor="hr", **kwargs):
    return ok(admin(h, "POST", BASE, actor=actor, json=body(**kwargs)))


# ---- access ---------------------------------------------------------------------


def test_leaders_get_403_and_employees_are_refused_on_every_route(h, fake):
    job = export(h)
    routes = [
        ("POST", f"{BASE}/preview", body()),
        ("POST", BASE, body()),
        ("GET", BASE, None),
        ("GET", f"{BASE}/{job['id']}", None),
        ("GET", f"{BASE}/{job['id']}/download", None),
        ("POST", f"{BASE}/summaries", {"people": [str(uuid4())]}),
    ]
    for method, path, payload in routes:
        for actor in ("lead", "empty"):
            response = admin(h, method, path, actor=actor, json=payload)
            assert code(response, 403) == "ASSESSMENTS_HR_REQUIRED", (method, path)
        response = h.client.request(
            method, "/api/v1" + path, headers=employee_headers(h), json=payload
        )
        assert response.status_code == 401, (method, path)
    assert len(rows(h, AssessmentExport)) == 1


def test_feature_switch_hides_the_routes(h, fake, monkeypatch):
    monkeypatch.setattr(settings, "assessments_enabled", False)
    assert code(admin(h, "GET", BASE), 404) == "ASSESSMENTS_DISABLED"


# ---- scope ----------------------------------------------------------------------


def test_preview_returns_the_read_model_figures(h, fake):
    data = ok(admin(h, "POST", f"{BASE}/preview", json={"filters": {"outcome": "pass"}}))
    assert data["people_count"] == 3 and data["sync"] is True
    scope = fake.scopes[-1]
    assert scope.format is None and scope.language == "en"
    assert scope.filters.outcome == "pass" and scope["filters"]["outcome"] == "pass"


def test_scope_errors(h, fake, monkeypatch):
    bad = [
        body("docx"),
        body(filters={"date_from": "2026-12-10", "date_to": "2026-12-01"}),
        body(people=[]),
        body(people=["nope"]),
        body(colour="red"),
        {"source": "results"},  # export needs a format
    ]
    for payload in bad:
        assert code(admin(h, "POST", BASE, json=payload), 400) == "EXPORT_SCOPE_INVALID"
    many = body(people=[str(uuid4()) for _ in range(2001)])
    assert code(admin(h, "POST", BASE, json=many), 400) == "EXPORT_TOO_LARGE"
    fake.people = 2001  # filters that match too many people
    assert code(admin(h, "POST", BASE, json=body()), 400) == "EXPORT_TOO_LARGE"
    fake.people = 0
    assert code(admin(h, "POST", BASE, json=body()), 400) == "EXPORT_EMPTY"
    assert rows(h, AssessmentExport) == []


def test_candidates_source_forces_candidate_person_type(h, fake, monkeypatch):
    monkeypatch.setattr(settings, "candidates_enabled", False)
    payload = body(source="candidates", filters={"person_type": "employee"})
    assert code(admin(h, "POST", BASE, json=payload), 404) == "CANDIDATES_DISABLED"
    monkeypatch.setattr(settings, "candidates_enabled", True)
    ok(admin(h, "POST", BASE, json=payload))
    assert fake.scopes[-1].filters.person_type == "candidate"


def test_parse_scope_is_pure_and_normalises():
    people = [str(uuid4()), str(uuid4())]
    scope = export_scope.parse_scope(
        {"people": people + people[:1], "format": "csv", "language": "ar"}, require_format=True
    )
    assert scope.people == tuple(UUID(value) for value in people)  # duplicates dropped
    assert scope.source == "results" and scope.filters.person_type is None
    assert scope.to_json()["people"] == people
    with pytest.raises(export_scope.TooManySummaries):
        export_scope.parse_summaries({"people": [str(uuid4()) for _ in range(51)]})


# ---- sync export, download, audit -----------------------------------------------


def test_sync_export_is_ready_and_downloads(h, fake):
    job = export(h, file_format="csv")
    assert job["status"] == "ready" and job["download_ready"] is True
    assert (job["people_count"], job["attempt_count"], job["row_count"]) == (3, 6, 6)
    assert job["progress_done"] == job["progress_total"] == 3
    assert job["file_name"].startswith("Assessment results - ") and job["file_name"].endswith(
        ".csv"
    )
    stored = rows(h, AssessmentExport)[0]
    path = fake.root / "exports" / stored.file_path
    assert stored.file_path == f"{h.company_id}/{stored.id}.csv" and path.is_file()
    assert not list(path.parent.glob("*.tmp"))
    expires = stored.expires_at.replace(tzinfo=UTC)
    finished = stored.finished_at.replace(tzinfo=UTC)
    assert expires - finished == timedelta(hours=settings.assessment_export_ttl_hours)

    response = admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr")
    assert response.status_code == 200, response.text
    assert response.content == b"\xef\xbb\xbfcsv"
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"].startswith(
        'attachment; filename="Assessment results - '
    )
    # Sync exports download straight away: no notification.
    assert rows(h, TaskNotification) == []
    assert len(rows(h, AuditLog, AuditLog.action == "assessment_export_downloaded")) == 1


def test_every_export_is_audited_with_counts_and_no_names(h, fake):
    person = str(uuid4())
    export(h, people=[person], filters={"outcome": "not_yet"})
    (row,) = rows(h, AuditLog, AuditLog.action == "assessment_results_exported")
    assert row.entity_type == "assessment_export"
    details = row.details
    assert details["format"] == "xlsx"
    assert (details["people_count"], details["attempt_count"], details["row_count"]) == (3, 6, 6)
    assert details["scope"]["people"] == [person]
    assert details["scope"]["filters"]["outcome"] == "not_yet"
    assert "contains_answer_keys" not in details
    assert SECRET not in json.dumps(details)


def test_zip_passes_the_people_and_is_audited_as_holding_answer_keys(h, fake):
    job = export(h, file_format="zip", language="ar")
    assert job["file_name"].startswith("Assessment reports - ")
    ids, language = fake.zip_ids
    assert len(ids) == 3 and all(isinstance(value, UUID) for value in ids)
    assert language == "ar"
    (row,) = rows(h, AuditLog, AuditLog.action == "assessment_results_exported")
    assert row.details["contains_answer_keys"] is True and row.details["row_count"] == 3


def test_pdf_export_uses_the_comparison_name(h, fake):
    job = export(h, file_format="pdf")
    assert job["file_name"].startswith("Assessment comparison - ")
    assert admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr").content == b"%PDF-1"


def test_sync_failure_marks_the_job_failed_without_leaking(h, fake):
    fake.fail = True
    assert code(admin(h, "POST", BASE, json=body()), 500) == "EXPORT_FAILED"
    (stored,) = rows(h, AssessmentExport)
    assert stored.status == "failed" and SECRET not in stored.error
    assert stored.error == assessment_exports.FAILED_MESSAGE


# ---- background export ----------------------------------------------------------


def test_large_export_runs_in_the_background_and_notifies(h, fake):
    fake.people = 30
    job = export(h)
    assert job["status"] == "queued" and job["download_ready"] is False
    polled = ok(admin(h, "GET", f"{BASE}/{job['id']}", actor="hr"))
    assert polled["status"] == "ready" and polled["download_ready"] is True
    assert polled["progress_done"] == polled["progress_total"] == 30
    assert admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr").content == b"PK-xlsx"
    (notice,) = rows(h, TaskNotification)
    assert notice.admin_user_id == h.admins["hr"].id and notice.employee_id is None
    assert notice.notification_type == "assessment_export_ready"
    assert notice.dedupe_key == f"assessment-export:{job['id']}"
    assert "Excel" in notice.message and "30 people" in notice.message
    assert SECRET not in notice.message
    (row,) = rows(h, AuditLog, AuditLog.action == "assessment_results_exported")
    assert row.admin_user_id == h.admins["hr"].id and row.details["background"] is True


def test_background_failure_is_recorded_and_notified(h, fake):
    fake.people, fake.fail = 30, True
    job = export(h)
    polled = ok(admin(h, "GET", f"{BASE}/{job['id']}", actor="hr"))
    assert polled["status"] == "failed"
    assert polled["error"] == assessment_exports.FAILED_MESSAGE
    (notice,) = rows(h, TaskNotification)
    assert notice.notification_type == "assessment_export_failed"
    assert SECRET not in notice.message
    assert (
        code(admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr"), 409) == "EXPORT_NOT_READY"
    )


def test_list_shows_only_my_recent_jobs_newest_first(h, fake, monkeypatch):
    first = export(h)
    second = export(h, file_format="csv")
    export(h, actor="owner")
    with h.factory() as db:
        old = db.get(AssessmentExport, UUID(first["id"]))
        old.created_at = datetime.now(UTC) - timedelta(days=8)
        db.commit()
    listed = ok(admin(h, "GET", BASE, actor="hr"))
    assert [item["id"] for item in listed] == [second["id"]]


# ---- ownership ------------------------------------------------------------------


def test_other_admins_and_companies_get_404(h, fake):
    job = export(h)
    for actor in ("owner", "foreign"):  # same-company HR, then another company
        assert code(admin(h, "GET", f"{BASE}/{job['id']}", actor=actor), 404) == (
            "EXPORT_NOT_FOUND"
        )
        response = admin(h, "GET", f"{BASE}/{job['id']}/download", actor=actor)
        assert code(response, 404) == "EXPORT_NOT_FOUND"
        assert ok(admin(h, "GET", BASE, actor=actor)) == []


# ---- expiry and the worker step --------------------------------------------------


def test_download_after_expiry_gives_410_and_deletes_the_file(h, fake, monkeypatch):
    job = export(h)
    stored = rows(h, AssessmentExport)[0]
    path = fake.root / "exports" / stored.file_path
    assert path.is_file()
    later = datetime.now(UTC) + timedelta(hours=settings.assessment_export_ttl_hours, minutes=1)
    monkeypatch.setattr(assessment_exports, "now", lambda: later)
    assert ok(admin(h, "GET", f"{BASE}/{job['id']}", actor="hr"))["download_ready"] is False
    response = admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr")
    assert code(response, 410) == "EXPORT_EXPIRED"
    assert not path.exists()
    stored = rows(h, AssessmentExport)[0]
    assert stored.status == "expired" and stored.file_path is None
    assert (
        code(admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr"), 410) == "EXPORT_EXPIRED"
    )


def test_missing_file_gives_410(h, fake):
    job = export(h)
    stored = rows(h, AssessmentExport)[0]
    (fake.root / "exports" / stored.file_path).unlink()
    assert (
        code(admin(h, "GET", f"{BASE}/{job['id']}/download", actor="hr"), 410) == "EXPORT_EXPIRED"
    )
    assert rows(h, AssessmentExport)[0].status == "expired"


def test_maintain_expires_files_and_fails_stuck_jobs(h, fake):
    export(h)
    ready = rows(h, AssessmentExport)[0]
    path = fake.root / "exports" / ready.file_path
    current = datetime.now(UTC) + timedelta(hours=25)
    with h.factory() as db:
        stuck = AssessmentExport(
            company_id=h.company_id,
            requested_by_admin_user_id=h.admins["hr"].id,
            kind="export",
            format="xlsx",
            scope={},
            status="running",
            progress_total=40,
            people_count=40,
            started_at=current - timedelta(minutes=31),
        )
        fresh = AssessmentExport(
            company_id=h.company_id,
            requested_by_admin_user_id=h.admins["hr"].id,
            kind="export",
            format="csv",
            scope={},
            status="running",
            started_at=current - timedelta(minutes=5),
        )
        foreign = AssessmentExport(
            company_id=h.other_company_id,
            requested_by_admin_user_id=h.admins["foreign"].id,
            kind="export",
            format="csv",
            scope={},
            status="running",
            started_at=current - timedelta(hours=2),
        )
        db.add_all([stuck, fresh, foreign])
        db.commit()
        result = assessment_exports.maintain_exports(db, h.company_id, current)
    assert result == {"expired": 1, "failed": 1, "more_work_likely": False}
    assert not path.exists()
    states = {row.id: row for row in rows(h, AssessmentExport)}
    assert states[ready.id].status == "expired" and states[ready.id].file_path is None
    assert states[stuck.id].status == "failed"
    assert states[stuck.id].error == assessment_exports.STOPPED_MESSAGE
    assert states[fresh.id].status == "running"
    assert states[foreign.id].status == "running"  # another company's worker
    (notice,) = rows(h, TaskNotification)
    assert notice.notification_type == "assessment_export_failed"


def test_worker_runs_the_export_step(h, fake, monkeypatch):
    from app.jobs import hci as worker

    calls = []
    monkeypatch.setattr(worker, "get_sessionmaker", lambda: h.factory)
    monkeypatch.setattr(worker, "context_for", lambda db, admin: None)
    monkeypatch.setattr(worker, "maintain", lambda db, context, limit: {"cycles": 0})
    monkeypatch.setattr(worker.assessment_ai_marking, "mark_pending", lambda db, admin, limit: {})
    monkeypatch.setattr(
        assessment_exports,
        "maintain_exports",
        lambda db, company: calls.append(company) or {"expired": 0, "more_work_likely": False},
    )
    result = worker.run(h.company_id, h.admins["owner"].id)
    assert calls == [h.company_id]
    assert result["assessment_exports"]["expired"] == 0


# ---- missing AI summaries ---------------------------------------------------------


def _person(db, h, name, released=True):
    person = Employee(
        company_id=h.company_id,
        name=name,
        email=f"{uuid4().hex}@example.invalid",
        employee_code=uuid4().hex[:8],
        job_title="Engineer",
        status="active",
    )
    db.add(person)
    db.flush()
    db.add(
        HciAssignment(
            company_id=h.company_id,
            employee_id=person.id,
            status="submitted",
            track="exam",
            form_sha256="f" * 64,
            question_sha256="q" * 64,
            encrypted_form="sealed",
            submitted_at=datetime.now(UTC),
            result_released_at=datetime.now(UTC) if released else None,
        )
    )
    return person.id


@pytest.fixture()
def summaries(h, monkeypatch):
    state = SimpleNamespace(calls=[], failing=set())

    def generate_summary(db, access, employee_id, attempt_ids, language):
        access.require_hr()
        state.calls.append((employee_id, attempt_ids, language))
        if employee_id in state.failing:
            raise assessment_report.ApiError("REPORT_AI_FAILED", "AI failed.", 502)
        return {}

    monkeypatch.setattr(assessment_report, "ai_configured", lambda: True)
    monkeypatch.setattr(assessment_report, "generate_summary", generate_summary)
    with h.factory() as db:
        state.a = _person(db, h, "Summary A")
        state.b = _person(db, h, "Summary B")
        state.c = _person(db, h, "Summary C")
        state.has_summary = _person(db, h, "Summary D")
        state.unreleased = _person(db, h, "Summary E", released=False)
        db.add(
            AssessmentReportSummary(
                company_id=h.company_id,
                employee_id=state.has_summary,
                encrypted_result="sealed",
                generated_at=datetime.now(UTC),
            )
        )
        db.commit()
    return state


def test_summaries_skip_live_ones_and_continue_after_a_failure(h, fake, summaries):
    summaries.failing = {summaries.b}
    asked = [
        summaries.a,
        summaries.b,
        summaries.c,
        summaries.has_summary,
        summaries.unreleased,
        h.employees["foreign"].id,  # another company
    ]
    job = ok(
        admin(
            h,
            "POST",
            f"{BASE}/summaries",
            actor="hr",
            json={"people": [str(value) for value in asked], "language": "ar"},
        )
    )
    assert job["kind"] == "summaries" and job["status"] == "queued"
    assert job["progress_total"] == 3 and job["format"] is None
    assert summaries.calls == [
        (summaries.a, None, "ar"),
        (summaries.b, None, "ar"),
        (summaries.c, None, "ar"),
    ]
    polled = ok(admin(h, "GET", f"{BASE}/{job['id']}", actor="hr"))
    assert polled["status"] == "ready" and polled["progress_done"] == 3
    assert polled["row_count"] == 2 and polled["download_ready"] is False
    assert "1 summaries could not be written." == polled["error"]
    (row,) = rows(h, AuditLog, AuditLog.action == "assessment_summaries_generated")
    assert row.details["written_count"] == 2 and row.details["failed_count"] == 1
    assert row.details["skipped_count"] == 3
    (notice,) = rows(h, TaskNotification)
    assert notice.notification_type == "assessment_export_ready"
    assert "2 written" in notice.message
    assert "Summary" not in notice.message + json.dumps(row.details)


def test_summaries_are_limited_to_50_and_need_ai(h, fake, summaries, monkeypatch):
    too_many = {"people": [str(uuid4()) for _ in range(51)]}
    response = admin(h, "POST", f"{BASE}/summaries", json=too_many)
    assert code(response, 400) == "EXPORT_SUMMARIES_TOO_MANY"
    monkeypatch.setattr(assessment_report, "ai_configured", lambda: False)
    response = admin(h, "POST", f"{BASE}/summaries", json={"people": [str(summaries.a)]})
    assert code(response, 503) == "REPORT_AI_NOT_CONFIGURED"
    assert summaries.calls == [] and rows(h, AssessmentExport) == []


def test_an_export_never_writes_summaries(h, fake, summaries):
    fake.people = 30
    export(h)
    export(h, file_format="pdf")
    assert summaries.calls == []
    assert rows(h, AuditLog, AuditLog.action == "assessment_summaries_generated") == []


def test_api_cleanup_covers_every_company_and_orphan_files(h, fake):
    """Expiry runs in the API process (no HCI worker needed), for all companies."""
    import os

    export(h)
    ready = rows(h, AssessmentExport)[0]
    path = fake.root / "exports" / ready.file_path
    current = datetime.now(UTC) + timedelta(hours=25)
    orphan = fake.root / "exports" / str(h.company_id) / "left-behind.xlsx"
    orphan.write_bytes(b"x")
    old = (current - timedelta(hours=30)).timestamp()
    os.utime(orphan, (old, old))
    with h.factory() as db:
        db.add(
            AssessmentExport(
                company_id=h.other_company_id,
                requested_by_admin_user_id=h.admins["foreign"].id,
                kind="export",
                format="csv",
                scope={},
                status="running",
                started_at=current - timedelta(hours=2),
            )
        )
        db.commit()
        result = assessment_exports.maintain_all_exports(db, current)
    assert result == {"expired": 1, "failed": 1, "orphans": 1}
    assert not path.exists() and not orphan.exists()
    assert {row.status for row in rows(h, AssessmentExport)} == {"expired", "failed"}


def test_the_api_starts_the_export_cleanup(monkeypatch):
    import asyncio

    from app import main

    calls = []

    class Stop(BaseException):
        pass

    async def stop_sleeping(seconds):
        assert seconds == main.EXPORT_CLEANUP_SECONDS
        raise Stop

    monkeypatch.setattr(
        "app.services.assessment_exports.maintain_all_exports", lambda db: calls.append(db)
    )
    monkeypatch.setattr(main.asyncio, "sleep", stop_sleeping)

    class Session:
        def __enter__(self):
            return "db"

        def __exit__(self, *_):
            return False

    monkeypatch.setattr(main, "get_sessionmaker", lambda: Session)
    with pytest.raises(Stop):
        asyncio.run(main.export_cleanup_worker())
    assert len(calls) == 1
    lifespan = open(main.__file__, encoding="utf8").read().split("async def lifespan")[1]
    assert "export_cleanup_worker()" in lifespan


# ---- spec 019: the Results page's name search -------------------------------------


def test_search_is_parsed_stored_reused_by_background_jobs_and_never_audited(h, fake):
    parsed = export_scope.parse_scope(
        {"filters": {"search": "  Ali  "}, "format": "csv"}, require_format=True
    )
    assert parsed.filters.search == "Ali" and parsed.to_json()["filters"]["search"] == "Ali"
    blank = export_scope.parse_scope({"filters": {"search": "   "}}, require_format=False)
    assert blank.filters.search is None
    for bad in ({"search": "x" * 121}, {"search": 5}):
        payload = body(filters=bad)
        assert code(admin(h, "POST", BASE, json=payload), 400) == "EXPORT_SCOPE_INVALID"
    # Preview and a sync export see it.
    ok(admin(h, "POST", f"{BASE}/preview", json=body(filters={"search": SECRET})))
    assert fake.scopes[-1].filters.search == SECRET
    export(h, filters={"search": SECRET})
    assert fake.scopes[-1].filters.search == SECRET
    # A background job rebuilds its scope from the stored job and keeps it.
    fake.people = 30
    job = export(h, filters={"search": SECRET})
    stored = next(row for row in rows(h, AssessmentExport) if str(row.id) == job["id"])
    assert stored.scope["filters"]["search"] == SECRET
    assert export_scope.parse_scope(stored.scope, require_format=True).filters.search == SECRET
    # The audit keeps only that a search was used, never the typed text.
    audited = rows(h, AuditLog, AuditLog.action == "assessment_results_exported")
    assert len(audited) == 2
    assert all(row.details["scope"]["filters"]["search"] is True for row in audited)
    assert SECRET not in json.dumps([row.details for row in audited])
