# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 013 agent G: station resume and attempts redeemed but never started.

Behaviour under test (worked by hand, not read from the code):
- The attempt view names the exam (title, code, subject, level) in every state,
  so a resumed exam is never shown as just "Exam".
- An attempt opened with a code stays "ready" until Start. 15 minutes after the
  code was redeemed, or once no live station session holds it, it is voided:
  the row is kept (status voided, reset_at set, no score), a system audit row is
  written, and the request stays approved so HR can reveal a new code.
- Signing in again on the device within the 15 minutes resumes the ready attempt.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select

from app.models import AuditLog
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams
from test_assessment_exam import (  # noqa: F401
    PASSWORD,
    exam,
    paper,
    reveal,
)
from test_assessment_station import (
    approved_code,
    current_request,
    error,
    paired_device,
    shift_clock,
    sign_in,
    station,
)
from test_hci_foundation import data, hci_api  # noqa: F401

PYTHON_HEADER = {"title": "Exam PY-1", "code": "PY-1", "subject": "Python", "level": 1}


def redeem(h, credential, token, code):
    return data(station(h, credential, "POST", "/redeem", token, json={"code": code}))


def attempt_row(h, attempt_id):
    with h.factory() as db:
        return db.get(HciAssignment, UUID(attempt_id))


def void_audits(h, attempt_id):
    with h.factory() as db:
        return list(
            db.scalars(
                select(AuditLog).where(
                    AuditLog.action == "assessment_exam_attempt_voided",
                    AuditLog.entity_id == UUID(attempt_id),
                )
            )
        )


def header(view):
    return {key: view["exam"][key] for key in ("title", "code", "subject", "level")}


def test_resume_shows_the_exam_and_keeps_a_ready_attempt(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = redeem(h, credential, token, code)
    assert header(intro) == PYTHON_HEADER
    start_by = datetime.fromisoformat(intro["start_by"])
    assert timedelta(minutes=14) < start_by - datetime.now(UTC) <= timedelta(minutes=15)

    # Same device, signed in again before starting (e.g. the page was reloaded).
    body = data(
        station(
            h,
            credential,
            "POST",
            "/sign-in",
            json={"email": h.employees["visible"].email, "password": PASSWORD},
        )
    )
    assert body["attempt_id"] == intro["attempt_id"]
    token = body["session_token"]
    ready = data(station(h, credential, "GET", "/attempt", token))
    assert ready["status"] == "ready" and ready["attempt_id"] == intro["attempt_id"]
    assert header(ready) == PYTHON_HEADER and ready["start_by"] == intro["start_by"]
    assert ready["items"] == [] and ready["deadline"] is None
    resumed_intro = data(station(h, credential, "GET", "/attempt/intro", token))
    assert resumed_intro["attempt_id"] == intro["attempt_id"]

    started = data(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": resumed_intro["revision"]},
        )
    )
    assert started["status"] == "in_progress" and started["start_by"] is None
    assert header(started) == PYTHON_HEADER

    # Resume after the exam started: still named, never just "Exam".
    token = sign_in(h, credential)
    running = data(station(h, credential, "GET", "/attempt", token))
    assert running["status"] == "in_progress" and header(running) == PYTHON_HEADER
    assert len(running["items"]) == 5 and void_audits(h, intro["attempt_id"]) == []


def test_ready_attempt_is_voided_after_fifteen_minutes(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    request, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = redeem(h, credential, token, code)

    shift_clock(monkeypatch, timedelta(minutes=14))
    assert data(station(h, credential, "GET", "/attempt", token))["status"] == "ready"

    shift_clock(monkeypatch, timedelta(minutes=15, seconds=1))
    assert error(station(h, credential, "GET", "/attempt", token)) == (409, "EXAM_ATTEMPT_VOIDED")
    assert error(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    ) == (409, "EXAM_ATTEMPT_VOIDED")

    row = attempt_row(h, intro["attempt_id"])
    assert (row.status, row.score_total, row.started_at) == ("voided", None, None)
    assert row.reset_at is not None
    [audit] = void_audits(h, intro["attempt_id"])
    assert audit.admin_user_id is None
    assert audit.details == {
        "request_id": request["id"],
        "attempt_number": 1,
        "reason": "not_started_in_time",
    }

    # The approval is free again: HR reveals a new code, the same session redeems it.
    assert current_request(h, request["id"])["status"] == "approved"
    session = data(h.api("GET", "/assessments/exam-sessions?state=waiting"))[0]
    assert session["attempt_id"] is None and session["state"] == "waiting"
    new_code = data(reveal(h, current_request(h, request["id"])))["code"]
    second = redeem(h, credential, token, new_code)
    assert second["attempt_id"] != intro["attempt_id"]
    assert attempt_row(h, second["attempt_id"]).attempt_number == 2
    assert my_results_empty(h)


def my_results_empty(h):
    return data(h.api("GET", "/employee-portal/assessments/results", "visible"))["results"] == []


def test_signing_out_before_start_voids_on_the_next_portal_read(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    request, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = redeem(h, credential, token, code)
    assert station(h, credential, "POST", "/sign-out", token).status_code == 204
    assert attempt_row(h, intro["attempt_id"]).status == "assigned"

    rows = data(h.api("GET", "/employee-portal/assessments/exam-requests", "visible"))
    assert [row["status"] for row in rows] == ["approved"]
    row = attempt_row(h, intro["attempt_id"])
    assert row.status == "voided" and row.reset_at is not None
    [audit] = void_audits(h, intro["attempt_id"])
    assert audit.details["reason"] == "station_session_ended"
    # A second read changes nothing more.
    data(h.api("GET", "/employee-portal/assessments/catalogue", "visible"))
    assert len(void_audits(h, intro["attempt_id"])) == 1
    assert data(reveal(h, current_request(h, request["id"])))["code"]

    # Signing in again finds nothing to resume.
    token = sign_in(h, credential)
    assert error(station(h, credential, "GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")


def test_another_employee_on_the_device_voids_at_sign_in_of_the_owner(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = redeem(h, credential, token, code)
    sign_in(h, credential, "hidden")  # replaces the first session on this device
    body = data(
        station(
            h,
            credential,
            "POST",
            "/sign-in",
            json={"email": h.employees["visible"].email, "password": PASSWORD},
        )
    )
    assert body["attempt_id"] is None
    assert attempt_row(h, intro["attempt_id"]).status == "voided"


def test_maintenance_voids_stale_ready_attempts_and_leaves_live_ones(exam, monkeypatch):
    from app.services import hci_jobs
    from app.services.assessment_station import finalize_expired

    h = exam
    one = paper(h, "PY-1", level=1)
    theirs = paper(h, "OT-1", level=1, team="other")
    _, credential = paired_device(h)
    _, other_credential = paired_device(h, "Device 2")
    _, code = approved_code(h, "visible", one)
    token = sign_in(h, credential)
    stale = redeem(h, credential, token, code)
    _, code = approved_code(h, "hidden", theirs)
    other_token = sign_in(h, other_credential, "hidden")
    fresh = redeem(h, other_credential, other_token, code)

    with h.factory() as db:
        assert finalize_expired(db, datetime.now(UTC), 100, company_id=h.company_id) == 0
        db.commit()
    assert attempt_row(h, stale["attempt_id"]).status == "assigned"

    later = datetime.now(UTC) + timedelta(minutes=16)
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(fresh["attempt_id"]))
        row.created_at = later - timedelta(minutes=1)  # redeemed a minute before "later"
        db.commit()
    monkeypatch.setattr(hci_jobs, "now", lambda: later)
    monkeypatch.setattr(assessment_exams, "now", lambda: later)
    report = data(h.request("POST", "/maintenance"))
    assert report["exam_attempts_submitted"] == 0
    assert attempt_row(h, stale["attempt_id"]).status == "voided"
    assert attempt_row(h, fresh["attempt_id"]).status == "assigned"
    assert len(void_audits(h, stale["attempt_id"])) == 1
