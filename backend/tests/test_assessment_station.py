# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 013 agent A: exam devices, station sessions, codes, timer, scoring, reset.

Black-box over HTTP with synthetic people and papers. Expected scores are worked
by hand: 5 auto items (4 single choice + 1 numeric, key 3/4), 1 point each,
total = 10 x points / scored items, one decimal half up; pass mark 8.0.
"""

from datetime import UTC, datetime, timedelta
import json
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.models.assessments import AssessmentAttemptReset
from app.core.hci_private import unseal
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
    reveal,
)
from test_hci_foundation import data, hci_api  # noqa: F401

# Q3 wrong -> 4 of 5 correct -> 8.0 (pass). Numbers section (Q5 only) -> 10.0.
GOOD = {"Q1": "A", "Q2": "B", "Q3": "A", "Q4": "D", "Q5": "3/4"}
# Q2 and Q4 wrong -> 3 of 5 -> 6.0 (not yet).
WEAK = {"Q1": "A", "Q2": "A", "Q3": "C", "Q4": "A", "Q5": "0.750"}


def station(h, credential, method, path, token=None, **kwargs):
    headers = {"X-Exam-Device": credential} if credential else {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    headers.update(kwargs.pop("headers", {}))
    return h.client.request(method, "/api/v1/exam-station" + path, headers=headers, **kwargs)


def error(response):
    return response.status_code, response.json()["error"]["code"]


def paired_device(h, name="Device 1"):
    device = data(h.api("POST", "/assessments/exam-devices", json={"name": name}), 201)
    pairing = data(
        h.api(
            "POST",
            f"/assessments/exam-devices/{device['id']}/pairing-code",
            json={"expected_revision": device["revision"]},
        )
    )
    paired = data(
        h.client.post("/api/v1/exam-station/pair", json={"pairing_code": pairing["pairing_code"]})
    )
    assert paired["device_id"] == device["id"] and paired["credential"].startswith("kxd_")
    return device["id"], paired["credential"]


def sign_in(h, credential, who="visible"):
    response = station(
        h,
        credential,
        "POST",
        "/sign-in",
        json={"email": h.employees[who].email, "password": PASSWORD},
    )
    body = data(response)
    assert body["session_token"].startswith("kxs_")
    return body["session_token"]


def current_request(h, request_id):
    rows = data(h.api("GET", "/assessments/exam-requests?page_size=100"))
    return next(row for row in rows if row["id"] == request_id)


def approved_code(h, who, instrument_id):
    request = approve(h, request_exam(h, who, instrument_id))
    return request, data(reveal(h, request))["code"]


def take(h, credential, who, code, answers, language="en"):
    token = sign_in(h, credential, who)
    intro = data(station(h, credential, "POST", "/redeem", token, json={"code": code}))
    started = data(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": language, "expected_revision": intro["revision"]},
        )
    )
    done = data(
        station(
            h,
            credential,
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


# ---- devices -----------------------------------------------------------------------


def test_device_credential_pairing_rotation_and_disable(exam, monkeypatch):
    h = exam
    assert error(station(h, None, "GET", "/device")) == (401, "EXAM_DEVICE_UNKNOWN")
    assert error(station(h, "kxd_" + "x" * 43, "GET", "/device")) == (401, "EXAM_DEVICE_UNKNOWN")
    device_id, credential = paired_device(h)
    assert data(station(h, credential, "GET", "/device"))["device_name"] == "Device 1"
    listed = data(h.api("GET", "/assessments/exam-devices"))
    assert listed[0]["paired"] is True and "credential" not in json.dumps(listed).replace(
        "credential_issued_at", ""
    )
    # Pairing codes are one-use and last 10 minutes.
    device = listed[0]
    pairing = data(
        h.api(
            "POST",
            f"/assessments/exam-devices/{device_id}/pairing-code",
            json={"expected_revision": device["revision"]},
        )
    )
    shift_clock(monkeypatch, timedelta(minutes=10, seconds=1))
    late = h.client.post(
        "/api/v1/exam-station/pair", json={"pairing_code": pairing["pairing_code"]}
    )
    assert error(late) == (422, "EXAM_PAIRING_INVALID")
    monkeypatch.undo()
    from app.core.config import settings

    monkeypatch.setattr(settings, "assessments_enabled", True)
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    device = data(h.api("GET", "/assessments/exam-devices"))[0]
    pairing = data(
        h.api(
            "POST",
            f"/assessments/exam-devices/{device_id}/pairing-code",
            json={"expected_revision": device["revision"]},
        )
    )
    token = sign_in(h, credential)
    rotated = data(
        h.client.post("/api/v1/exam-station/pair", json={"pairing_code": pairing["pairing_code"]})
    )["credential"]
    reused = h.client.post(
        "/api/v1/exam-station/pair", json={"pairing_code": pairing["pairing_code"]}
    )
    assert error(reused) == (422, "EXAM_PAIRING_INVALID")
    assert rotated != credential
    assert error(station(h, credential, "GET", "/device")) == (401, "EXAM_DEVICE_UNKNOWN")
    # Re-pairing ended the earlier sign-in too.
    assert error(station(h, rotated, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
    token = sign_in(h, rotated)
    assert data(h.api("GET", "/assessments/exam-devices"))[0]["in_use_by"] == "Fixture visible"
    device = data(h.api("GET", "/assessments/exam-devices"))[0]
    disabled = data(
        h.api(
            "PATCH",
            f"/assessments/exam-devices/{device_id}",
            json={"status": "disabled", "expected_revision": device["revision"]},
        )
    )
    assert disabled["status"] == "disabled" and disabled["in_use_by"] is None
    assert error(station(h, rotated, "GET", "/device")) == (403, "EXAM_DEVICE_DISABLED")
    enabled = data(
        h.api(
            "PATCH",
            f"/assessments/exam-devices/{device_id}",
            json={"status": "active", "expected_revision": disabled["revision"]},
        )
    )
    assert error(station(h, rotated, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
    data(h.api("POST", "/assessments/exam-devices", json={"name": "Device 2"}), 201)
    duplicate = h.api(
        "PATCH",
        f"/assessments/exam-devices/{device_id}",
        json={"name": "Device 2", "expected_revision": enabled["revision"]},
    )
    assert error(duplicate) == (409, "ASSESSMENT_DEVICE_NAME_TAKEN")
    assert (
        h.api(
            "PATCH",
            f"/assessments/exam-devices/{device_id}",
            "foreign",
            json={"name": "Taken over", "expected_revision": enabled["revision"]},
        ).status_code
        == 404
    )


def test_portal_and_station_tokens_are_not_interchangeable(exam):
    h = exam
    _, credential = paired_device(h)
    portal = h.emp_headers["visible"]["Authorization"].split(" ", 1)[1]
    assert error(station(h, credential, "GET", "/attempt", portal)) == (401, "EXAM_SESSION_ENDED")
    admin = h.headers["hr"]["Authorization"].split(" ", 1)[1]
    assert error(station(h, credential, "GET", "/attempt", admin)) == (401, "EXAM_SESSION_ENDED")
    token = sign_in(h, credential)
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
    # The station token is bound to its device.
    _, second = paired_device(h, "Device 2")
    assert error(station(h, second, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
    assert error(station(h, credential, "GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")
    wrong = station(
        h,
        credential,
        "POST",
        "/sign-in",
        json={"email": h.employees["visible"].email, "password": "not-the-password"},
    )
    assert error(wrong) == (401, "UNAUTHORIZED")
    other_company = station(
        h,
        credential,
        "POST",
        "/sign-in",
        json={"email": h.employees["foreign"].email, "password": PASSWORD},
    )
    assert error(other_company) == (401, "UNAUTHORIZED")


def test_second_sign_in_ends_the_first_session(exam):
    h = exam
    _, credential = paired_device(h)
    first = sign_in(h, credential, "visible")
    second = sign_in(h, credential, "hidden")
    assert error(station(h, credential, "GET", "/attempt", first)) == (401, "EXAM_SESSION_ENDED")
    assert error(station(h, credential, "GET", "/attempt", second)) == (404, "EXAM_NO_ATTEMPT")
    assert station(h, credential, "POST", "/sign-out", second).status_code == 204
    assert station(h, credential, "POST", "/sign-out", second).status_code == 204
    assert error(station(h, credential, "GET", "/attempt", second)) == (401, "EXAM_SESSION_ENDED")


# ---- codes -------------------------------------------------------------------------


def test_code_is_bound_single_use_expiring_revocable_and_locks_out(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    theirs = paper(h, "OT-1", level=1, team="other")
    mine, first_code = approved_code(h, "visible", one)
    _, their_code = approved_code(h, "hidden", theirs)
    _, credential = paired_device(h)
    # Bound to the employee: another person's code is refused with the same error.
    hidden = sign_in(h, credential, "hidden")
    assert error(station(h, credential, "POST", "/redeem", hidden, json={"code": first_code})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    # A new reveal revokes the earlier, unredeemed code.
    second_code = data(reveal(h, current_request(h, mine["id"])))["code"]
    token = sign_in(h, credential, "visible")
    assert error(station(h, credential, "POST", "/redeem", token, json={"code": first_code})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    # 15 minutes from reveal: refused at 15:00 exactly.
    shift_clock(monkeypatch, timedelta(minutes=15, seconds=1))
    token = sign_in(h, credential, "visible")
    assert error(station(h, credential, "POST", "/redeem", token, json={"code": second_code})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    monkeypatch.setattr(assessment_exams, "now", lambda: datetime.now(UTC))
    third_code = data(reveal(h, current_request(h, mine["id"])))["code"]
    token = sign_in(h, credential, "visible")
    intro = data(
        station(h, credential, "POST", "/redeem", token, json={"code": third_code.lower()})
    )
    # title_ar: the Arabic title for the device's Arabic mode (empty when the paper has none).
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
    # One live attempt per approval: no new code while it is open.
    assert error(reveal(h, current_request(h, mine["id"]))) == (409, "ASSESSMENT_ATTEMPT_EXISTS")
    # A second sign-in resumes the same attempt; a code cannot open another.
    token = sign_in(h, credential, "visible")
    assert data(station(h, credential, "GET", "/attempt", token))["status"] == "ready"
    assert error(station(h, credential, "POST", "/redeem", token, json={"code": third_code})) == (
        409,
        "EXAM_ATTEMPT_ACTIVE",
    )
    started = data(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    data(
        station(
            h,
            credential,
            "POST",
            "/attempt/submit",
            token,
            json={"answers": GOOD, "flags": [], "expected_revision": started["revision"]},
        )
    )
    # Used: the same code never opens a second attempt.
    token = sign_in(h, credential, "visible")
    assert error(station(h, credential, "POST", "/redeem", token, json={"code": third_code})) == (
        422,
        "EXAM_CODE_INVALID",
    )
    # Five wrong codes per employee within 15 minutes: locked and signed out.
    # "hidden" already entered one wrong code above (visible's code), so three
    # more are refused as invalid and the fifth locks.
    token = sign_in(h, credential, "hidden")
    for attempt in range(3):
        wrong = station(h, credential, "POST", "/redeem", token, json={"code": "ABCD-EFGH"})
        assert error(wrong) == (422, "EXAM_CODE_INVALID"), attempt
    locked = station(h, credential, "POST", "/redeem", token, json={"code": their_code + "X"})
    assert error(locked) == (429, "EXAM_CODE_LOCKED")
    assert error(station(h, credential, "POST", "/redeem", token, json={"code": their_code})) == (
        401,
        "EXAM_SESSION_ENDED",
    )
    # Signing in again does not reset the count: within 15 minutes even his own
    # code is refused at once (the per-employee window is covered in
    # test_assessment_review_fixes_lock_scope.py).
    token = sign_in(h, credential, "hidden")
    assert error(station(h, credential, "POST", "/redeem", token, json={"code": their_code})) == (
        429,
        "EXAM_CODE_LOCKED",
    )


# ---- full journey ---------------------------------------------------------------------


def test_journey_auto_release_unlocks_next_level_and_never_leaks_keys(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "PY-2", level=2)
    request, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = data(station(h, credential, "POST", "/redeem", token, json={"code": code}))
    ready = data(station(h, credential, "GET", "/attempt", token))
    assert ready["status"] == "ready" and ready["items"] == [] and ready["deadline"] is None
    assert error(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "ar", "expected_revision": intro["revision"]},
        )
    ) == (422, "EXAM_LANGUAGE_UNAVAILABLE")
    started = data(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    assert started["status"] == "in_progress" and len(started["items"]) == 5
    deadline = datetime.fromisoformat(started["deadline"])
    assert deadline - datetime.fromisoformat(started["started_at"]) == timedelta(minutes=30)
    assert [choice["id"] for choice in started["items"][0]["choices"]] == ["A", "B", "C", "D"]
    assert_no_keys(started)
    saved = data(
        station(
            h,
            credential,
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
    resumed = data(station(h, credential, "GET", "/attempt", token))
    assert resumed["answers"] == {"Q1": "A"} and resumed["flags"] == ["Q2"]
    bad = station(
        h,
        credential,
        "PUT",
        "/attempt/answers",
        token,
        json={"answers": {"Q1": "Z"}, "flags": [], "expected_revision": saved["revision"]},
    )
    assert error(bad) == (422, "EXAM_INVALID_ANSWER")
    assert error(station(h, credential, "GET", f"/attempt/figures/{uuid4()}", token)) == (
        404,
        "HCI_FIGURE_NOT_FOUND",
    )
    submitted = station(
        h,
        credential,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": GOOD, "flags": [], "expected_revision": saved["revision"]},
    )
    assert data(submitted) == {"status": "submitted"}
    assert error(station(h, credential, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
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
    finished = data(h.api("GET", "/assessments/exam-sessions?state=finished"))
    assert finished[0]["state"] == "released" and finished[0]["device"]["name"] == "Device 1"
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
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = data(station(h, credential, "POST", "/redeem", token, json={"code": code}))
    assert intro["languages"] == ["en", "ar"]
    started = data(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "ar", "expected_revision": intro["revision"]},
        )
    )
    assert started["items"][0]["prompt"] == "سؤال Q1"
    assert started["items"][0]["choices"][0]["text"] == "خيار A"
    assert "prompt_ar" not in started["items"][0]


# ---- timer ------------------------------------------------------------------------------


def test_deadline_submits_saved_answers_on_next_call(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    token = sign_in(h, credential)
    intro = data(station(h, credential, "POST", "/redeem", token, json={"code": code}))
    started = data(
        station(
            h,
            credential,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    data(
        station(
            h,
            credential,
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
        credential,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": GOOD, "flags": [], "expected_revision": started["revision"] + 1},
    )
    assert error(late) == (409, "EXAM_ATTEMPT_EXPIRED")
    # Only the two saved answers counted: 2 of 5 -> 4.0, not yet.
    result = my_results(h)["results"][0]
    assert (result["score_total"], result["passed"]) == (4.0, False)
    assert result["submitted_at"] == started["deadline"]
    assert error(station(h, credential, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")


def test_maintenance_job_submits_expired_attempts_of_a_closed_device(exam, monkeypatch):
    h = exam
    one = paper(h, "PY-1", level=1)
    theirs = paper(h, "OT-1", level=1, team="other")
    _, credential = paired_device(h)
    tokens = {}
    for who, instrument in (("visible", one), ("hidden", theirs)):
        _, code = approved_code(h, who, instrument)
        token = sign_in(h, credential, who)
        intro = data(station(h, credential, "POST", "/redeem", token, json={"code": code}))
        started = data(
            station(
                h,
                credential,
                "POST",
                "/attempt/start",
                token,
                json={"language": "en", "expected_revision": intro["revision"]},
            )
        )
        data(
            station(
                h,
                credential,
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
        tokens[who] = token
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
    _, credential = paired_device(h)
    first_attempt, _ = take(h, credential, "visible", code, WEAK)
    result = my_results(h)["results"][0]
    assert (result["score_total"], result["passed"]) == (6.0, False)
    assert catalogue(h)[two]["state"] == "locked"
    session = data(h.api("GET", "/assessments/exam-sessions?state=finished"))[0]
    assert session["attempt_id"] == first_attempt and session["attempt_number"] == 1
    short = h.api(
        "POST",
        f"/assessments/attempts/{first_attempt}/reset",
        json={"expected_revision": session["revision"], "reason": "x"},
    )
    assert short.status_code == 422
    reset = data(
        h.api(
            "POST",
            f"/assessments/attempts/{first_attempt}/reset",
            json={"expected_revision": session["revision"], "reason": "Power cut in the room"},
        )
    )
    assert reset["state"] == "waiting" and reset["attempt_id"] is None
    assert [row["reason"] for row in reset["resets"]] == ["Power cut in the room"]
    again = h.api(
        "POST",
        f"/assessments/attempts/{first_attempt}/reset",
        json={"expected_revision": session["revision"] + 1, "reason": "Second reset"},
    )
    assert error(again) == (409, "ASSESSMENT_ATTEMPT_RESET")
    assert current_request(h, request["id"])["status"] == "approved"
    assert my_results(h)["results"] == []  # the reset attempt is no longer a result
    code = data(reveal(h, current_request(h, request["id"])))["code"]
    second_attempt, _ = take(h, credential, "visible", code, GOOD)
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
    _, credential = paired_device(h)
    attempt_id, _ = take(h, credential, "visible", code, {**GOOD, "W1": "My design answer"})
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


def test_exam_device_form_fingerprint_contains_only_participant_material(exam):
    """Same rule as the open track (hci_delivery): the exam device's packet is
    fingerprinted without its sealed "rules", and no item carries a key."""
    from test_hci_delivery import assert_public_part_has_no_scoring_material

    h = exam
    test = paper(h, "FP-1", level=1)
    request, code = approved_code(h, "visible", test)
    _, credential = paired_device(h)
    token = sign_in(h, credential, "visible")
    data(station(h, credential, "POST", "/redeem", token, json={"code": code}))
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_form))
            .where(HciAssignment.exam_request_id == UUID(request["id"]))
        )
        packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
    assert packet["rules"]["keys"], "an exam's keys are sealed in the rules"
    assert_public_part_has_no_scoring_material(packet, row.form_sha256)
