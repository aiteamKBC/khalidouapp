# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 013/015 agent A: /exam sessions, one code per employee, timer, scoring, reset.

Black-box over HTTP with synthetic people and papers. Expected scores are worked
by hand: 5 auto items (4 single choice + 1 numeric, key 3/4), 1 point each,
total = 10 x points / scored items, one decimal half up; pass mark 8.0.

Spec 015: no exam device. An employee signs in (password or portal session),
enters the one code HR revealed for him, and picks exams from its list.
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.routing import APIRoute
from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.core.hci_private import unseal
from app.main import app
from app.models import AuditLog
from app.models.assessments import (
    AssessmentAttemptReset,
    AssessmentExamSignInFailure,
    AssessmentExamStationSession,
)
from app.models.hci_delivery import HciAssignment
from app.services import assessment_exams
from test_assessment_exam import (  # noqa: F401
    PASSWORD,
    approve,
    assert_no_keys,
    catalogue,
    exam,
    paper,
    request_exam,
    walk_keys,
)
from test_hci_foundation import data, hci_api  # noqa: F401

# Q3 wrong -> 4 of 5 correct -> 8.0 (pass). Numbers section (Q5 only) -> 10.0.
GOOD = {"Q1": "A", "Q2": "B", "Q3": "A", "Q4": "D", "Q5": "3/4"}
# Q2 and Q4 wrong -> 3 of 5 -> 6.0 (not yet).
WEAK = {"Q1": "A", "Q2": "A", "Q3": "C", "Q4": "A", "Q5": "0.750"}
WRONG_TEXT = "Email or password is incorrect."
LOCKED_TEXT = "Too many attempts. Try again in 15 minutes."


def station(h, method, path, token=None, **kwargs):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    headers.update(kwargs.pop("headers", {}))
    return h.client.request(method, "/api/v1/exam-station" + path, headers=headers, **kwargs)


def error(response):
    return response.status_code, response.json()["error"]["code"]


def sign_in_body(h, who="visible"):
    response = station(
        h, "POST", "/sign-in", json={"email": h.employees[who].email, "password": PASSWORD}
    )
    body = data(response)
    assert body["session_token"].startswith("kxs_")
    return body


def sign_in(h, who="visible"):
    return sign_in_body(h, who)["session_token"]


def reveal_code(h, who, actor="hr"):
    """Spec 015: one code for every exam ready for this employee now."""
    return h.api("POST", f"/assessments/employees/{h.employees[who].id}/exam-code", actor)


def assign_direct(h, who, instrument_id):
    """HR assigns an exam directly: an approved request, ready at once."""
    return data(
        h.api(
            "POST",
            "/assessments/exam-assignments",
            json={
                "instrument_id": instrument_id,
                "employee_ids": [str(h.employees[who].id)],
                "request_key": f"direct-{uuid4()}",
            },
        ),
        201,
    )[0]


def current_request(h, request_id):
    rows = data(h.api("GET", "/assessments/exam-requests?page_size=100"))
    return next(row for row in rows if row["id"] == request_id)


def approved_code(h, who, instrument_id):
    request = approve(h, request_exam(h, who, instrument_id))
    return request, data(reveal_code(h, who))["code"]


def open_from_code(h, token, code, request_id=None):
    """Redeem the code, then open one exam of its list; the intro."""
    listed = data(station(h, "POST", "/redeem", token, json={"code": code}))
    if request_id is None:
        request_id = next(row for row in listed["exams"] if row["state"] == "available")[
            "request_id"
        ]
    return data(station(h, "POST", f"/exams/{request_id}/open", token))


def start(h, token, intro, language="en"):
    return data(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": language, "expected_revision": intro["revision"]},
        )
    )


def take(h, who, code, answers, language="en", request_id=None):
    token = sign_in(h, who)
    intro = open_from_code(h, token, code, request_id)
    started = start(h, token, intro, language)
    done = data(
        station(
            h,
            "POST",
            "/attempt/submit",
            token,
            json={"answers": answers, "flags": [], "expected_revision": started["revision"]},
        )
    )
    assert done == {"status": "submitted"}
    return intro["attempt_id"], token


def my_results(h, who="visible"):
    return data(h.api("GET", "/employee-portal/assessments/results", who))


def shift_clock(monkeypatch, delta):
    real = datetime.now(UTC)
    monkeypatch.setattr(assessment_exams, "now", lambda: real + delta)


def answer_sheet(h, attempt_id, actor="hr"):
    return data(h.api("GET", f"/assessments/attempts/{attempt_id}/answers", actor))


# ---- no exam devices ------------------------------------------------------------------


def _dependency_names(dependant):
    for inner in dependant.dependencies:
        yield getattr(inner.call, "__name__", "")
        yield from _dependency_names(inner)


def _header_aliases(dependant):
    for param in dependant.header_params:
        yield (param.alias or param.name).lower()
    for inner in dependant.dependencies:
        yield from _header_aliases(inner)


def _api_routes(routes):
    """Every APIRoute, including those of included routers."""
    for route in routes:
        if isinstance(route, APIRoute):
            yield route
        original = getattr(route, "original_router", None)
        if original is not None:
            yield from _api_routes(original.routes)


def test_no_route_requires_an_exam_device(exam):
    h = exam
    routes = list(_api_routes(app.routes))
    assert any(route.path.startswith("/exam-station") for route in routes)
    for route in routes:
        assert "station_device" not in set(_dependency_names(route.dependant)), route.path
        assert "x-exam-device" not in set(_header_aliases(route.dependant)), route.path
    paths = app.openapi()["paths"]
    assert "/api/v1/exam-station/sign-in" in paths and "/api/v1/exam-station/exams" in paths
    for path, operations in paths.items():
        assert "exam-devices" not in path and not path.endswith("/pair"), path
        for operation in operations.values():
            headers = {
                parameter["name"].lower()
                for parameter in operation.get("parameters", [])
                if parameter.get("in") == "header"
            }
            assert "x-exam-device" not in headers, path
    gone = [
        ("POST", "/api/v1/exam-station/pair"),
        ("GET", "/api/v1/exam-station/device"),
        ("POST", "/api/v1/exam-station/candidate/unlock"),
        ("GET", "/api/v1/exam-station/candidate/exams"),
        ("POST", f"/api/v1/exam-station/candidate/exams/{uuid4()}/open"),
        ("GET", "/api/v1/assessments/exam-devices"),
        ("POST", "/api/v1/assessments/exam-devices"),
        ("POST", f"/api/v1/assessments/exam-devices/{uuid4()}/pairing-code"),
        ("POST", f"/api/v1/assessments/exam-requests/{uuid4()}/code"),
    ]
    for method, path in gone:
        response = h.client.request(method, path, headers=h.headers["hr"], json={})
        assert response.status_code == 404, (method, path)
    # An old page that still sends the device header is simply ignored.
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    token = sign_in(h)
    listed = station(
        h, "POST", "/redeem", token, json={"code": code}, headers={"X-Exam-Device": "kxd_old"}
    )
    assert [row["title"] for row in data(listed)["exams"]] == ["Exam PY-1"]


def test_portal_and_exam_tokens_are_not_interchangeable(exam):
    h = exam
    portal = h.emp_headers["visible"]["Authorization"].split(" ", 1)[1]
    assert error(station(h, "GET", "/attempt", portal)) == (401, "EXAM_SESSION_ENDED")
    admin = h.headers["hr"]["Authorization"].split(" ", 1)[1]
    assert error(station(h, "GET", "/attempt", admin)) == (401, "EXAM_SESSION_ENDED")
    assert error(station(h, "GET", "/exams", admin)) == (401, "EXAM_SESSION_ENDED")
    token = sign_in(h)
    refused = h.client.get(
        "/api/v1/employee-portal/assessments/catalogue",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert refused.status_code == 401
    assert (
        h.client.get(
            "/api/v1/assessments/exam-requests", headers={"Authorization": f"Bearer {token}"}
        ).status_code
        == 401
    )
    # The exam token never opens the portal-token sign-in either.
    assert station(h, "POST", "/sign-in/portal", token).status_code == 401
    assert error(station(h, "GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")
    wrong = station(
        h,
        "POST",
        "/sign-in",
        json={"email": h.employees["visible"].email, "password": "not-the-password"},
    )
    assert error(wrong) == (401, "UNAUTHORIZED")
    # Any company: the person's own company comes from his account.
    other = sign_in_body(h, "foreign")
    assert other["person"] == "employee" and other["name"] == "Fixture foreign"
    with h.factory() as db:
        row = db.scalar(
            select(AssessmentExamStationSession).where(
                AssessmentExamStationSession.employee_id == h.employees["foreign"].id
            )
        )
        assert row.company_id == h.other_company_id and row.device_id is None


def test_portal_session_skips_the_password_but_never_the_code(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    portal = h.emp_headers["visible"]
    body = data(station(h, "POST", "/sign-in/portal", headers=portal))
    assert body["person"] == "employee" and body["name"] == "Fixture visible"
    assert body["list_open"] is False and body["attempt_id"] is None
    token = body["session_token"]
    assert token.startswith("kxs_") and token != portal["Authorization"]
    # The portal session alone never shows or opens an exam.
    assert error(station(h, "GET", "/exams", token)) == (409, "EXAM_CODE_REQUIRED")
    rows = data(h.api("GET", "/assessments/exam-requests?stage=approved"))
    request_id = rows[0]["id"]
    assert error(station(h, "POST", f"/exams/{request_id}/open", token)) == (
        409,
        "EXAM_CODE_REQUIRED",
    )
    listed = data(station(h, "POST", "/redeem", token, json={"code": code}))
    assert [row["request_id"] for row in listed["exams"]] == [request_id]
    # Ending the exam session leaves the portal session alone.
    assert station(h, "POST", "/sign-out", token).status_code == 204
    assert error(station(h, "GET", "/exams", token)) == (401, "EXAM_SESSION_ENDED")
    assert h.api("GET", "/employee-portal/assessments/catalogue", "visible").status_code == 200
    # Without a valid portal token there is no exam session.
    assert station(h, "POST", "/sign-in/portal").status_code == 401
    assert station(h, "POST", "/sign-in/portal", headers=h.headers["hr"]).status_code == 401


# ---- one session per person ---------------------------------------------------------------


def test_second_sign_in_takes_over_without_losing_answers_time_or_list(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "GN-1", subject=False, team=None)
    first_request = approve(h, request_exam(h, "visible", one))
    second_request = assign_direct(h, "visible", two)
    code = data(reveal_code(h, "visible"))["code"]
    first = sign_in(h)
    intro = open_from_code(h, first, code, first_request["id"])
    started = start(h, first, intro)
    saved = data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            first,
            json={
                "answers": {"Q1": "A"},
                "flags": ["Q2"],
                "expected_revision": started["revision"],
            },
        )
    )
    # Another browser: the older session ends, the attempt and list move over.
    taken_over = sign_in_body(h)
    second = taken_over["session_token"]
    assert taken_over["attempt_id"] == intro["attempt_id"] and taken_over["list_open"] is True
    assert error(station(h, "GET", "/attempt", first)) == (401, "EXAM_SESSION_ENDED")
    view = data(station(h, "GET", "/attempt", second))
    assert view["answers"] == {"Q1": "A"} and view["flags"] == ["Q2"]
    assert view["deadline"] == started["deadline"] and view["revision"] == saved["revision"]
    states = {
        row["request_id"]: row["state"]
        for row in data(station(h, "GET", "/exams", second))["exams"]
    }
    assert states == {first_request["id"]: "in_progress", second_request["id"]: "available"}
    with h.factory() as db:
        rows = list(
            db.scalars(
                select(AssessmentExamStationSession).where(
                    AssessmentExamStationSession.employee_id == h.employees["visible"].id
                )
            )
        )
        assert sorted(row.end_reason or "open" for row in rows) == ["open", "replaced"]
        assert {row.person for row in rows} == {"employee"}
    # After signing out the code list is not carried (only the running exam is).
    assert station(h, "POST", "/sign-out", second).status_code == 204
    again = sign_in_body(h)
    assert again["list_open"] is False and again["attempt_id"] == intro["attempt_id"]
    assert error(station(h, "GET", "/exams", again["session_token"])) == (
        409,
        "EXAM_CODE_REQUIRED",
    )


# ---- sign-in lock ---------------------------------------------------------------------------


def _try(h, email, password="not-the-password"):
    return station(h, "POST", "/sign-in", json={"email": email, "password": password})


def test_five_wrong_passwords_lock_the_email_and_unknown_emails_lock_the_same(exam, monkeypatch):
    h = exam
    known = h.employees["visible"].email
    unknown = "nobody-here@example.invalid"
    for email in (known, unknown):
        answers = [_try(h, email) for _ in range(5)]
        assert [error(r) for r in answers[:4]] == [(401, "UNAUTHORIZED")] * 4
        assert error(answers[4]) == (429, "EXAM_SIGN_IN_LOCKED")
        assert {r.json()["error"]["message"] for r in answers[:4]} == {WRONG_TEXT}
        assert answers[4].json()["error"]["message"] == LOCKED_TEXT
    # Locked: even the right password is refused, with the same text; the
    # email is matched trimmed and in any case.
    right = _try(h, f"  {known.upper()} ", PASSWORD)
    assert error(right) == (429, "EXAM_SIGN_IN_LOCKED")
    assert right.json()["error"]["message"] == LOCKED_TEXT
    assert _try(h, unknown, PASSWORD).json() == right.json()
    # Another email is not affected.
    assert data(_try(h, h.employees["hidden"].email, PASSWORD))["person"] == "employee"
    with h.factory() as db:
        keys = set(db.scalars(select(AssessmentExamSignInFailure.account_key)))
        assert len(keys) == 2 and all(len(key) == 64 and "@" not in key for key in keys)
    # 15 minutes after the failures the lock is over; success clears the count.
    shift_clock(monkeypatch, timedelta(minutes=15, seconds=1))
    assert data(_try(h, known, PASSWORD))["person"] == "employee"
    for _ in range(4):
        assert error(_try(h, known)) == (401, "UNAUTHORIZED")
    assert data(_try(h, known, PASSWORD))["person"] == "employee"
    assert error(_try(h, known)) == (401, "UNAUTHORIZED")


def test_unknown_email_and_wrong_password_answer_identically(exam):
    h = exam
    unknown = _try(h, "nobody-else@example.invalid")
    wrong = _try(h, h.employees["visible"].email)
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json() == wrong.json()
    assert unknown.json()["error"]["message"] == WRONG_TEXT


# ---- one code per employee ------------------------------------------------------------------


def test_one_code_lists_every_ready_exam_and_none_made_ready_later(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "GN-1", subject=False, team=None)
    three = paper(h, "GN-2", subject=False, team=None)
    # Nothing ready yet: no code.
    assert error(reveal_code(h, "visible")) == (409, "EXAM_NOTHING_READY")
    assert reveal_code(h, "visible", "lead").status_code == 403
    requested = approve(h, request_exam(h, "visible", one))
    assigned = assign_direct(h, "visible", two)
    ready = data(h.api("GET", "/assessments/exam-codes/ready"))
    assert [row["name"] for row in ready] == ["Fixture visible"]
    assert {row["request_id"] for row in ready[0]["exams"]} == {requested["id"], assigned["id"]}
    assert ready[0]["team"] == "Fixture team" or ready[0]["team"] is None
    assert ready[0]["active_code_expires_at"] is None
    assert data(h.api("GET", "/assessments/exam-codes/ready?search=nobody")) == []
    assert h.api("GET", "/assessments/exam-codes/ready", "lead").status_code == 403
    first = data(reveal_code(h, "visible"))
    assert {row["request_id"] for row in first["exams"]} == {requested["id"], assigned["id"]}
    # A new reveal revokes the earlier unused code.
    revealed = data(reveal_code(h, "visible"))
    code = revealed["code"]
    expires = datetime.fromisoformat(revealed["expires_at"])
    assert timedelta(minutes=14) < expires - datetime.now(UTC) <= timedelta(minutes=15)
    listed = data(h.api("GET", "/assessments/exam-codes/ready"))
    assert listed[0]["active_code_expires_at"] == revealed["expires_at"]
    audit_text = json.dumps([row.details for row in data_audit(h, "assessment_exam_code_revealed")])
    assert first["code"] not in audit_text and code not in audit_text
    token = sign_in(h)
    assert error(station(h, "POST", "/redeem", token, json={"code": first["code"]})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    # Bound to the employee: another person's code is refused the same way.
    other = sign_in(h, "hidden")
    assert error(station(h, "POST", "/redeem", other, json={"code": code})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    # Ready after the reveal: not on this code's list.
    later = assign_direct(h, "visible", three)
    listed = data(station(h, "POST", "/redeem", token, json={"code": code.lower()}))
    assert listed["person"] == "employee" and listed["notice"] is None
    assert listed["name"] == "Fixture visible" and listed["all_done"] is False
    assert {row["request_id"] for row in listed["exams"]} == {requested["id"], assigned["id"]}
    assert {row["state"] for row in listed["exams"]} == {"available"}
    assert error(station(h, "POST", f"/exams/{later['id']}/open", token)) == (
        404,
        "EXAM_NOT_ON_LIST",
    )
    assert error(station(h, "POST", f"/exams/{uuid4()}/open", token)) == (404, "EXAM_NOT_ON_LIST")
    # Single use: a second sign-in cannot redeem it again.
    again = sign_in(h, "hidden")
    assert error(station(h, "POST", "/redeem", again, json={"code": code})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    # The list stays open until all its exams are submitted.
    take_on(h, token, requested["id"], GOOD)
    states = {
        row["request_id"]: row["state"] for row in data(station(h, "GET", "/exams", token))["exams"]
    }
    assert states == {requested["id"]: "taken", assigned["id"]: "available"}
    assert error(station(h, "POST", f"/exams/{requested['id']}/open", token)) == (
        409,
        "EXAM_ALREADY_TAKEN",
    )
    take_on(h, token, assigned["id"], WEAK)
    finished = data(station(h, "GET", "/exams", token))
    assert finished["all_done"] is True and {row["state"] for row in finished["exams"]} == {"taken"}
    assert_no_keys(finished)
    assert error(station(h, "GET", "/exams", token)) == (401, "EXAM_SESSION_ENDED")
    # The later exam needs a new code, which covers only it.
    newer = data(reveal_code(h, "visible"))
    assert [row["request_id"] for row in newer["exams"]] == [later["id"]]
    # 15 minutes from reveal: refused at 15:00 exactly.
    shift_clock(monkeypatch, timedelta(minutes=15, seconds=1))
    late = sign_in(h)
    assert error(station(h, "POST", "/redeem", late, json={"code": newer["code"]})) == (
        422,
        "EXAM_CODE_INVALID",
    )


def data_audit(h, action):
    with h.factory() as db:
        return list(db.scalars(select(AuditLog).where(AuditLog.action == action)))


def take_on(h, token, request_id, answers):
    intro = data(station(h, "POST", f"/exams/{request_id}/open", token))
    started = start(h, token, intro)
    done = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": answers, "flags": [], "expected_revision": started["revision"]},
    )
    assert data(done) == {"status": "submitted"}
    return intro["attempt_id"]


def test_candidates_get_no_employee_code(exam, monkeypatch):
    from app.core.config import settings
    from test_candidate_admin import new_candidate

    monkeypatch.setattr(settings, "candidates_enabled", True)
    h = exam
    test = paper(h, "CA-1", team=None)
    candidate = new_candidate(h, exams=[test])["candidate"]
    refused = h.api("POST", f"/assessments/employees/{candidate['id']}/exam-code")
    assert error(refused) == (409, "EXAM_CODE_NOT_FOR_CANDIDATES")
    assert candidate["id"] not in {
        row["employee_id"] for row in data(h.api("GET", "/assessments/exam-codes/ready"))
    }
    foreign = h.api("POST", f"/assessments/employees/{h.employees['foreign'].id}/exam-code")
    assert foreign.status_code == 404


def test_wrong_codes_lock_code_entry_per_employee(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    token = sign_in(h)
    for attempt in range(4):
        wrong = station(h, "POST", "/redeem", token, json={"code": "ABCD-EFGH"})
        assert error(wrong) == (422, "EXAM_CODE_INVALID"), attempt
    locked = station(h, "POST", "/redeem", token, json={"code": code + "X"})
    assert error(locked) == (429, "EXAM_CODE_LOCKED")
    assert error(station(h, "POST", "/redeem", token, json={"code": code})) == (
        401,
        "EXAM_SESSION_ENDED",
    )
    # Signing in again does not reset the count: within 15 minutes even his own
    # code is refused at once (the per-employee window is covered in
    # test_assessment_review_fixes_lock_scope.py).
    token = sign_in(h)
    assert error(station(h, "POST", "/redeem", token, json={"code": code})) == (
        429,
        "EXAM_CODE_LOCKED",
    )


# ---- HR sessions -----------------------------------------------------------------------------


def test_hr_lists_and_closes_exam_sessions(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "GN-1", subject=False, team=None)
    request = approve(h, request_exam(h, "visible", one))
    assign_direct(h, "visible", two)
    code = data(reveal_code(h, "visible"))["code"]
    token = sign_in(h)
    intro = open_from_code(h, token, code, request["id"])
    started = start(h, token, intro)
    data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={"answers": {"Q1": "A"}, "flags": [], "expected_revision": started["revision"]},
        )
    )
    sign_in(h, "hidden")
    rows = data(h.api("GET", "/assessments/exam-sessions"))
    mine = next(row for row in rows if row["name"] == "Fixture visible")
    assert mine["person"] == "employee" and mine["exams_left"] == 2
    assert mine["running"] == {"title": "Exam PY-1", "deadline": started["deadline"]}
    assert mine["employee_id"] == str(h.employees["visible"].id)
    theirs = next(row for row in rows if row["name"] == "Fixture hidden")
    assert theirs["exams_left"] == 0 and theirs["running"] is None
    assert h.api("GET", "/assessments/exam-sessions", "lead").status_code == 403
    path = f"/assessments/exam-sessions/{mine['session_id']}/close"
    assert h.api("POST", path, "lead").status_code == 403
    assert h.api("POST", path, "foreign").status_code == 404
    assert data(h.api("POST", path)) == {"closed": True}
    assert data(h.api("POST", path)) == {"closed": True}  # already closed: no change
    assert error(station(h, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
    logged = data_audit(h, "exam_session_closed")
    assert [entry.entity_id for entry in logged] == [UUID(mine["session_id"])]
    remaining = data(h.api("GET", "/assessments/exam-sessions"))
    assert [row["name"] for row in remaining] == ["Fixture hidden"]
    # The code's list ended with it; the running exam keeps answers and deadline.
    again = sign_in_body(h)
    assert again["list_open"] is False and again["attempt_id"] == intro["attempt_id"]
    view = data(station(h, "GET", "/attempt", again["session_token"]))
    assert view["answers"] == {"Q1": "A"} and view["deadline"] == started["deadline"]
    assert error(station(h, "GET", "/exams", again["session_token"])) == (
        409,
        "EXAM_CODE_REQUIRED",
    )
    # The portal session was never touched.
    assert h.api("GET", "/employee-portal/assessments/catalogue", "visible").status_code == 200


# ---- leaving the exam page --------------------------------------------------------------------


def test_leaving_the_page_is_kept_max_only_capped_and_shown_to_hr_only(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    token = sign_in(h)
    bodies = []

    def call(method, path, **kwargs):
        response = station(h, method, path, token, **kwargs)
        bodies.append(response.json())
        return response

    intro = open_from_code(h, token, code)
    started = data(
        call(
            "POST",
            "/attempt/start",
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    saved = data(
        call(
            "PUT",
            "/attempt/answers",
            json={
                "answers": {"Q1": "A"},
                "flags": [],
                "expected_revision": started["revision"],
                "leave": {"count": 3, "seconds": 40},
            },
        )
    )

    def stored():
        with h.factory() as db:
            row = db.get(HciAssignment, UUID(intro["attempt_id"]))
            return row.exam_leave_count, row.exam_leave_seconds

    assert stored() == (3, 40)
    # Totals never go down; an unchanged autosave still records them.
    data(
        call(
            "PUT",
            "/attempt/answers",
            json={
                "answers": {"Q1": "A"},
                "flags": [],
                "expected_revision": saved["revision"],
                "leave": {"count": 2, "seconds": 70},
            },
        )
    )
    assert stored() == (3, 70)
    negative = call(
        "PUT",
        "/attempt/answers",
        json={
            "answers": {"Q1": "A"},
            "flags": [],
            "expected_revision": saved["revision"],
            "leave": {"count": -1, "seconds": 0},
        },
    )
    assert negative.status_code == 422
    # Capped: 10 000 times, and the attempt length (30 min) + 1 hour = 5400 s.
    data(
        call(
            "POST",
            "/attempt/submit",
            json={
                "answers": GOOD,
                "flags": [],
                "expected_revision": saved["revision"],
                "leave": {"count": 20000, "seconds": 999999},
            },
        )
    )
    assert stored() == (10000, 5400)
    # Not in progress any more: ignored.
    again = call(
        "POST",
        "/attempt/submit",
        json={
            "answers": GOOD,
            "flags": [],
            "expected_revision": saved["revision"],
            "leave": {"count": 1, "seconds": 1},
        },
    )
    assert error(again) == (404, "EXAM_NO_ATTEMPT")  # back on the list
    assert stored() == (10000, 5400)
    assert answer_sheet(h, intro["attempt_id"])["left_page"] == {"count": 10000, "seconds": 5400}
    # A team leader sees the sheet without it.
    assert answer_sheet(h, intro["attempt_id"], "lead")["left_page"] is None
    # Lead, spec 015: "Reset attempt" now lives on the answer sheet, HR only.
    sheet = answer_sheet(h, intro["attempt_id"])
    assert sheet["can_reset"] is True
    assert answer_sheet(h, intro["attempt_id"], "lead")["can_reset"] is False
    reset = h.api(
        "POST",
        f"/assessments/attempts/{intro['attempt_id']}/reset",
        json={"reason": "Fire alarm during the exam", "expected_revision": sheet["revision"]},
    )
    assert reset.status_code == 200, reset.text
    assert answer_sheet(h, intro["attempt_id"])["can_reset"] is False
    # Never in anything the employee receives.
    bodies.append(my_results(h))
    bodies.append(data(station(h, "GET", "/exams", token)))
    for body in bodies:
        keys = set(walk_keys(body))
        assert not {"left_page", "exam_leave_count", "exam_leave_seconds", "leave"} & keys


# ---- full journey ---------------------------------------------------------------------


def test_journey_auto_release_unlocks_next_level_and_never_leaks_keys(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "PY-2", level=2)
    request, code = approved_code(h, "visible", one)
    token = sign_in(h)
    intro = open_from_code(h, token, code)
    # title_ar: the Arabic title for the page's Arabic mode (empty when the paper has none).
    assert intro["exam"] == {
        "title": "Exam PY-1",
        "title_ar": "",
        "code": "PY-1",
        "subject": "Python",
        "level": 1,
    }
    assert intro["employee_name"] == "Fixture visible"
    assert intro["time_limit_minutes"] == 30 and intro["item_count"] == 5
    assert intro["languages"] == ["en"]
    assert_no_keys(intro)
    # One live attempt per approval: nothing ready for a new code while it is open.
    assert error(reveal_code(h, "visible")) == (409, "EXAM_NOTHING_READY")
    ready = data(station(h, "GET", "/attempt", token))
    assert ready["status"] == "ready" and ready["items"] == [] and ready["deadline"] is None
    assert error(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": "ar", "expected_revision": intro["revision"]},
        )
    ) == (422, "EXAM_LANGUAGE_UNAVAILABLE")
    started = start(h, token, intro)
    assert started["status"] == "in_progress" and len(started["items"]) == 5
    deadline = datetime.fromisoformat(started["deadline"])
    assert deadline - datetime.fromisoformat(started["started_at"]) == timedelta(minutes=30)
    assert [choice["id"] for choice in started["items"][0]["choices"]] == ["A", "B", "C", "D"]
    assert_no_keys(started)
    saved = data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={
                "answers": {"Q1": "A"},
                "flags": ["Q2"],
                "expected_revision": started["revision"],
            },
        )
    )
    assert saved["revision"] == started["revision"] + 1
    resumed = data(station(h, "GET", "/attempt", token))
    assert resumed["answers"] == {"Q1": "A"} and resumed["flags"] == ["Q2"]
    bad = station(
        h,
        "PUT",
        "/attempt/answers",
        token,
        json={"answers": {"Q1": "Z"}, "flags": [], "expected_revision": saved["revision"]},
    )
    assert error(bad) == (422, "EXAM_INVALID_ANSWER")
    assert error(station(h, "GET", f"/attempt/figures/{uuid4()}", token)) == (
        404,
        "HCI_FIGURE_NOT_FOUND",
    )
    submitted = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": GOOD, "flags": [], "expected_revision": saved["revision"]},
    )
    assert data(submitted) == {"status": "submitted"}
    # Back to the list in the same session; nothing is open now.
    assert error(station(h, "GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")
    results = my_results(h)
    result = results["results"][0]
    assert (result["score_total"], result["passed"], result["state"]) == (8.0, True, "released")
    assert {row["name"]: row["score"] for row in result["sections"]} == {
        "All questions": 8.0,
        "Numbers": 10.0,
    }
    assert result["released_at"] == result["submitted_at"]
    assert results["progress"] == [
        {
            "subject": "Python",
            "subject_id": str(h.subject_id),
            "passed_levels": [1],
            "next_level": 2,
        }
    ]
    assert_no_keys(results)
    rows = catalogue(h)
    assert rows[one]["state"] == "passed" and rows[two]["state"] == "available"
    assert rows[one]["last_result"]["score_total"] == 8.0
    again = h.api(
        "POST",
        "/employee-portal/assessments/exam-requests",
        "visible",
        json={"instrument_id": one, "request_key": "again-after-pass"},
    )
    assert error(again) == (409, "ASSESSMENT_ALREADY_PASSED")
    assert (
        data(h.api("GET", "/employee-portal/assessments/exam-requests", "visible"))[0]["status"]
        == "completed"
    )
    # Leader: own team only (grid, results, profile tab).
    grid = data(h.api("GET", "/assessments/results/grid", "lead"))
    row = next(r for r in grid["rows"] if r["employee"]["name"] == "Fixture visible")
    assert row["cells"][one] == {"level": 1, "score_total": 8.0, "passed": True, "attempts": 1}
    assert row["cells"][two] is None
    assert (
        h.api("GET", f"/assessments/results/grid?team_id={h.other_team_id}", "lead").status_code
        == 404
    )
    listed = data(h.api("GET", "/assessments/results", "lead"))
    assert [r["attempt_id"] for r in listed] == [intro["attempt_id"]]
    assert_no_keys(listed)
    assert (
        h.api("GET", f"/assessments/results?team_id={h.other_team_id}", "lead").status_code == 404
    )
    profile = data(
        h.api("GET", f"/assessments/employees/{h.employees['visible'].id}/assessments", "lead")
    )
    assert profile["results"][0]["score_total"] == 8.0 and profile["open_assessments"] is None
    assert (
        h.api(
            "GET", f"/assessments/employees/{h.employees['hidden'].id}/assessments", "lead"
        ).status_code
        == 404
    )
    assert (
        data(h.api("GET", f"/assessments/employees/{h.employees['visible'].id}/assessments"))[
            "open_assessments"
        ]
        == []
    )
    assert request["id"]


def test_arabic_attempt_uses_arabic_text(exam):
    h = exam
    one = paper(h, "PY-AR", level=1, bilingual=True)
    _, code = approved_code(h, "visible", one)
    token = sign_in(h)
    intro = open_from_code(h, token, code)
    assert intro["languages"] == ["en", "ar"]
    started = start(h, token, intro, "ar")
    assert started["items"][0]["prompt"] == "سؤال Q1"
    assert started["items"][0]["choices"][0]["text"] == "خيار A"
    assert "prompt_ar" not in started["items"][0]


# ---- timer ------------------------------------------------------------------------------


def test_deadline_submits_saved_answers_on_next_call(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    token = sign_in(h)
    intro = open_from_code(h, token, code)
    started = start(h, token, intro)
    data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={
                "answers": {"Q1": "A", "Q2": "B"},
                "flags": [],
                "expected_revision": started["revision"],
            },
        )
    )
    shift_clock(monkeypatch, timedelta(minutes=30, seconds=1))
    late = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": GOOD, "flags": [], "expected_revision": started["revision"] + 1},
    )
    assert error(late) == (409, "EXAM_ATTEMPT_EXPIRED")
    assert late.json()["error"]["message"] == (
        "Time is up. Your saved answers have been submitted."
    )
    assert late.headers["Cache-Control"] == "no-store"
    # Only the two saved answers counted: 2 of 5 -> 4.0, not yet.
    result = my_results(h)["results"][0]
    assert (result["score_total"], result["passed"]) == (4.0, False)
    assert result["submitted_at"] == started["deadline"]
    assert error(station(h, "GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")


def test_maintenance_job_submits_expired_attempts_of_a_closed_page(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    theirs = paper(h, "OT-1", level=1, team="other")
    for who, instrument in (("visible", one), ("hidden", theirs)):
        _, code = approved_code(h, who, instrument)
        token = sign_in(h, who)
        intro = open_from_code(h, token, code)
        started = start(h, token, intro)
        data(
            station(
                h,
                "PUT",
                "/attempt/answers",
                token,
                json={
                    "answers": {"Q1": "A"},
                    "flags": [],
                    "expected_revision": started["revision"],
                },
            )
        )
    # Before the deadline nothing is touched.
    from app.services import hci_jobs
    from app.services.assessment_station import finalize_expired

    with h.factory() as db:
        assert finalize_expired(db, datetime.now(UTC), 100) == 0
        db.commit()
    later = datetime.now(UTC) + timedelta(minutes=31)
    monkeypatch.setattr(hci_jobs, "now", lambda: later)
    monkeypatch.setattr(assessment_exams, "now", lambda: later)
    with h.factory() as db:
        assert finalize_expired(db, later, 1, company_id=h.company_id) == 1
        db.commit()
    report = data(h.request("POST", "/maintenance"))
    assert report["exam_attempts_submitted"] == 1
    for who in ("visible", "hidden"):
        result = my_results(h, who)["results"][0]
        # 1 of 5 saved answers correct -> 2.0.
        assert (result["score_total"], result["passed"], result["state"]) == (
            2.0,
            False,
            "released",
        )
    with h.factory() as db:
        assert finalize_expired(db, later, 100) == 0


# ---- reset --------------------------------------------------------------------------------


def test_reset_keeps_every_attempt_and_allows_a_new_code(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "PY-2", level=2)
    request, code = approved_code(h, "visible", one)
    first_attempt, _ = take(h, "visible", code, WEAK)
    result = my_results(h)["results"][0]
    assert (result["score_total"], result["passed"]) == (6.0, False)
    assert catalogue(h)[two]["state"] == "locked"
    sheet = answer_sheet(h, first_attempt)
    assert sheet["attempt_number"] == 1
    short = h.api(
        "POST",
        f"/assessments/attempts/{first_attempt}/reset",
        json={"expected_revision": sheet["revision"], "reason": "x"},
    )
    assert short.status_code == 422
    reset = data(
        h.api(
            "POST",
            f"/assessments/attempts/{first_attempt}/reset",
            json={"expected_revision": sheet["revision"], "reason": "Power cut in the room"},
        )
    )
    assert reset["state"] == "waiting" and reset["attempt_id"] is None
    assert reset["device"] is None
    assert [row["reason"] for row in reset["resets"]] == ["Power cut in the room"]
    again = h.api(
        "POST",
        f"/assessments/attempts/{first_attempt}/reset",
        json={"expected_revision": sheet["revision"] + 1, "reason": "Second reset"},
    )
    assert error(again) == (409, "ASSESSMENT_ATTEMPT_RESET")
    assert current_request(h, request["id"])["status"] == "approved"
    assert my_results(h)["results"] == []  # the reset attempt is no longer a result
    code = data(reveal_code(h, "visible"))["code"]
    second_attempt, _ = take(h, "visible", code, GOOD)
    result = my_results(h)["results"][0]
    assert (result["attempt_id"], result["score_total"], result["passed"]) == (
        second_attempt,
        8.0,
        True,
    )
    assert catalogue(h)[two]["state"] == "available"
    with h.factory() as db:
        rows = list(
            db.scalars(
                select(HciAssignment)
                .where(HciAssignment.exam_request_id == UUID(request["id"]))
                .order_by(HciAssignment.attempt_number)
            )
        )
        assert [row.attempt_number for row in rows] == [1, 2]
        assert rows[0].reset_at is not None and rows[0].score_total is not None
        assert rows[1].reset_at is None
        assert all(row.exam_device_id is None for row in rows)
        assert (
            db.scalar(
                select(AssessmentAttemptReset.reason).where(
                    AssessmentAttemptReset.attempt_id == UUID(first_attempt)
                )
            )
            == "Power cut in the room"
        )
    grid = data(h.api("GET", f"/assessments/results/grid?team_id={h.team_id}"))
    row = next(r for r in grid["rows"] if r["employee"]["name"] == "Fixture visible")
    assert row["cells"][one] == {"level": 1, "score_total": 8.0, "passed": True, "attempts": 2}


# ---- human marking ---------------------------------------------------------------------------


def test_human_part_waits_for_marker_then_releases(exam):
    h = exam
    one = paper(h, "PY-W", level=1, free_text=True)
    _, code = approved_code(h, "visible", one)
    attempt_id, _ = take(h, "visible", code, {**GOOD, "W1": "My design answer"})
    waiting = my_results(h)["results"][0]
    assert (waiting["state"], waiting["score_total"], waiting["passed"]) == (
        "awaiting_marking",
        None,
        None,
    )
    assert waiting["sections"] == []
    assert catalogue(h)[one]["state"] == "available"
    assert data(h.api("GET", "/assessments/marking", "lead")) == []
    queue = data(h.api("GET", "/assessments/marking"))
    assert len(queue) == 1 and queue[0]["attempt_id"] == attempt_id
    assert queue[0]["items"] == [
        {
            "item_id": "W1",
            "prompt": "Explain your design",
            "response": "My design answer",
            "mark_min": 0.0,
            "mark_max": 4.0,
            # Owner request 14 Dec: weight, marking guide and AI suggestion.
            "kind": "free_text",
            "weight": 1,
            "marking_guide": "",
            "can_suggest": True,
            "suggestion": None,
            # Owner decision 14 Dec: only set on a test with AI marking.
            "ai_issue": None,
            "ai_waiting": False,
        }
    ]
    assert_no_keys(queue)
    revision = queue[0]["revision"]
    marks = f"/assessments/attempts/{attempt_id}/marks"
    assert (
        h.api(
            "POST",
            marks,
            "lead",
            json={"expected_revision": revision, "marks": [{"item_id": "W1", "mark": 3}]},
        ).status_code
        == 404
    )
    out_of_range = h.api(
        "POST", marks, json={"expected_revision": revision, "marks": [{"item_id": "W1", "mark": 5}]}
    )
    assert error(out_of_range) == (422, "ASSESSMENT_MARK_OUT_OF_RANGE")
    wrong_item = h.api(
        "POST", marks, json={"expected_revision": revision, "marks": [{"item_id": "Q1", "mark": 1}]}
    )
    assert error(wrong_item) == (422, "ASSESSMENT_MARKS_INCOMPLETE")
    released = data(
        h.api(
            "POST",
            marks,
            json={
                "expected_revision": revision,
                "marks": [{"item_id": "W1", "mark": 3}],
                "feedback": "Clear structure; add tests.",
            },
        )
    )
    # 4 auto points + 3/4 of a point = 4.75 of 6 items -> 7.9166 -> 7.9: not yet.
    assert (released["score_total"], released["passed"], released["state"]) == (
        7.9,
        False,
        "released",
    )
    mine = my_results(h)["results"][0]
    assert mine["feedback"] == "Clear structure; add tests."
    assert {row["name"]: row["score"] for row in mine["sections"]} == {
        "All questions": 8.0,
        "Numbers": 10.0,
        "Writing": 7.5,
    }
    assert data(h.api("GET", "/assessments/marking")) == []


def test_exam_form_fingerprint_contains_only_participant_material(exam):
    """Same rule as the open track (hci_delivery): the exam packet is
    fingerprinted without its sealed "rules", and no item carries a key."""
    from test_hci_delivery import assert_public_part_has_no_scoring_material

    h = exam
    test = paper(h, "FP-1", level=1)
    request, code = approved_code(h, "visible", test)
    token = sign_in(h)
    open_from_code(h, token, code)
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_form))
            .where(HciAssignment.exam_request_id == UUID(request["id"]))
        )
        packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
    assert packet["rules"]["keys"], "an exam's keys are sealed in the rules"
    assert_public_part_has_no_scoring_material(packet, row.form_sha256)


def test_a_finished_list_is_not_carried_to_a_new_sign_in(exam):
    """Lead, spec 015: an open session whose code list is all taken hands
    nothing over; the employee is asked for the code of his new exams."""
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "GN-1", subject=False, team=None)
    _, code = approved_code(h, "visible", one)
    _, token = take(h, "visible", code, GOOD)  # the session stays open
    assign_direct(h, "visible", two)
    fresh = sign_in_body(h)
    assert fresh["list_open"] is False
    assert error(station(h, "GET", "/exams", fresh["session_token"])) == (
        409,
        "EXAM_CODE_REQUIRED",
    )
    # The older session was replaced all the same.
    assert error(station(h, "GET", "/exams", token)) == (401, "EXAM_SESSION_ENDED")
