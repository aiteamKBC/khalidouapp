# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 022 agent X: availability window on exam requests (contracts.md section 2).

Black-box over HTTP with invented people and papers. Expected states come
from the contract: not-yet/closed refused at open and start (409
EXAM_NOT_AVAILABLE_YET / EXAM_WINDOW_CLOSED), never put on a code, listed with
``available_from``, ``available_until`` and ``window_state``.
"""

import pytest
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from app.domain.assessments import availability
from app.models import AuditLog
from app.models.assessments import AssessmentExamRequest
from app.services import assessment_exams
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import error, open_from_code, reveal_code, sign_in, station
from test_hci_foundation import data, hci_api  # noqa: F401
from test_own_device_exams import WINDOW, make_device, own_session

REAL = datetime.now(UTC)


@pytest.fixture(autouse=True)
def fresh_clock():
    """A clock per test: one taken at import goes stale behind slow files."""
    global REAL
    REAL = datetime.now(UTC)


def at(minutes):
    return (REAL + timedelta(minutes=minutes)).isoformat()


def clock(monkeypatch, minutes):
    monkeypatch.setattr(assessment_exams, "now", lambda: REAL + timedelta(minutes=minutes))


def assign(h, instrument_id, who="visible", status=201, **window):
    response = h.api(
        "POST",
        "/assessments/exam-assignments",
        json={
            "instrument_id": instrument_id,
            "employee_ids": [str(h.employees[who].id)],
            "request_key": f"direct-{uuid4()}",
            **window,
        },
    )
    if status != 201:
        assert response.status_code == status, response.text
        return response.json()["error"]
    return data(response, 201)[0]


def hr_row(h, request_id):
    rows = data(h.api("GET", "/assessments/exam-requests?page_size=100"))
    return next(row for row in rows if row["id"] == request_id)


def set_until(h, request_id, when):
    """Move the window straight in the database (PUT refuses an end in the past)."""
    with h.factory() as db:
        db.get(AssessmentExamRequest, UUID(request_id)).available_until = when
        db.commit()


# ---- pure rules -------------------------------------------------------------------


def test_window_state_and_list_state_rules():
    now = datetime(2027, 1, 10, 9, 0, tzinfo=UTC)
    hour = timedelta(hours=1)
    assert availability.window_state(now, None, None) == "open"
    assert availability.window_state(now, now + hour, None) == "not_yet"
    assert availability.window_state(now, now, now + hour) == "open"  # from is inclusive
    assert availability.window_state(now, now - hour, now) == "closed"  # until is exclusive
    assert availability.window_problem(now, now + hour, now + hour) is not None
    assert availability.window_problem(now, None, now - hour) is not None
    assert availability.window_problem(now, now - hour, now + hour) is None
    state = availability.list_state
    assert state(request_status="approved", attempt_status=None, window="open") == "ready"
    assert state(request_status="pending_hr", attempt_status=None, window="open") == "waiting_hr"
    assert state(request_status="pending_leader", attempt_status=None, window="x") == "waiting_hr"
    assert state(request_status="approved", attempt_status=None, window="not_yet") == "scheduled"
    assert state(request_status="approved", attempt_status=None, window="closed") == "closed"
    assert state(request_status="approved", attempt_status="in_progress", window="closed") == (
        "in_progress"
    )
    assert state(request_status="completed", attempt_status="submitted", window="open") == "done"


# ---- not yet / closed ------------------------------------------------------------------


def test_not_yet_is_never_on_a_code_and_refused_at_open(exam, monkeypatch):
    h = exam
    request = assign(h, paper(h, "AV1"), available_from=at(60))
    assert request["window_state"] == "not_yet"
    assert request["available_from"] is not None and request["available_until"] is None
    assert hr_row(h, request["id"])["window_state"] == "not_yet"
    # Never put on a code, and HR's ready list does not show him.
    assert error(reveal_code(h, "visible")) == (409, "EXAM_NOTHING_READY")
    assert data(h.api("GET", "/assessments/exam-codes/ready")) == []
    # On his own computer the exam is listed as scheduled and cannot be opened.
    _, headers = make_device(h)
    body, key = own_session(h, headers)
    token = body["session_token"]
    listed = data(station(h, "GET", "/exams", token, headers={WINDOW: key}))
    assert [row["state"] for row in listed["exams"]] == ["scheduled"]
    assert listed["exams"][0]["window_state"] == "not_yet"
    response = station(h, "POST", f"/exams/{request['id']}/open", token, headers={WINDOW: key})
    assert error(response) == (409, "EXAM_NOT_AVAILABLE_YET")
    # Once the window opens it is ready for a code as usual.
    clock(monkeypatch, 61)
    revealed = data(reveal_code(h, "visible"))
    assert [row["request_id"] for row in revealed["exams"]] == [request["id"]]


def test_closed_window_is_refused_at_open_even_with_a_code(exam, monkeypatch):
    h = exam
    request = assign(h, paper(h, "AV2"), available_until=at(10))
    code = data(reveal_code(h, "visible"))["code"]
    clock(monkeypatch, 11)  # the code (15 minutes) is still valid
    token = sign_in(h)
    listed = data(station(h, "POST", "/redeem", token, json={"code": code}))
    assert [row["state"] for row in listed["exams"]] == ["closed"]
    response = station(h, "POST", f"/exams/{request['id']}/open", token)
    assert error(response) == (409, "EXAM_WINDOW_CLOSED")
    assert hr_row(h, request["id"])["window_state"] == "closed"


def test_start_is_refused_once_the_window_closed(exam):
    h = exam
    request = assign(h, paper(h, "AV3"), available_until=at(30))
    code = data(reveal_code(h, "visible"))["code"]
    token = sign_in(h)
    intro = open_from_code(h, token, code, request["id"])
    set_until(h, request["id"], REAL - timedelta(minutes=1))
    response = station(
        h,
        "POST",
        "/attempt/start",
        token,
        json={"language": "en", "expected_revision": intro["revision"]},
    )
    assert error(response) == (409, "EXAM_WINDOW_CLOSED")


def test_assignment_window_must_make_sense(exam):
    h = exam
    instrument_id = paper(h, "AV4")
    wrong = assign(h, instrument_id, status=422, available_from=at(60), available_until=at(30))
    assert wrong["code"] == "ASSESSMENT_WINDOW_INVALID"
    past = assign(h, instrument_id, status=422, available_until=at(-5))
    assert past["code"] == "ASSESSMENT_WINDOW_INVALID"
    assert data(h.api("GET", "/assessments/exam-requests?page_size=100")) == []


# ---- bulk assign and HR edits ------------------------------------------------------------


def test_bulk_assign_puts_the_window_on_every_request(exam):
    h = exam
    first, second = paper(h, "AV5"), paper(h, "AV6")
    body = {
        "instrument_ids": [first, second],
        "employee_ids": [str(h.employees["visible"].id), str(h.employees["hidden"].id)],
        "available_from": at(120),
        "available_until": at(240),
    }
    preview = data(h.api("POST", "/assessments/rules/bulk-assign/preview", json=body))
    assert preview["reach"] == 2
    bad = h.api(
        "POST",
        "/assessments/rules/bulk-assign/preview",
        json={**body, "available_until": at(60)},
    )
    assert bad.status_code == 422
    data(
        h.api("POST", "/assessments/rules/bulk-assign", json={**body, "confirmed_reach": 2}),
        201,
    )
    with h.factory() as db:
        rows = list(db.scalars(select(AssessmentExamRequest)))
    assert len(rows) == 4
    for row in rows:
        assert assessment_exams.utc(row.available_from) == REAL + timedelta(minutes=120)
        assert assessment_exams.utc(row.available_until) == REAL + timedelta(minutes=240)
    states = {row["window_state"] for row in data(h.api("GET", "/assessments/exam-requests"))}
    assert states == {"not_yet"}


def test_hr_edits_the_window_until_the_exam_starts(exam):
    h = exam
    request = assign(h, paper(h, "AV7"))
    path = f"/assessments/exam-requests/{request['id']}/availability"
    window = {"available_from": at(10), "available_until": at(90)}
    # A team leader may not; HR may.
    assert h.api("PUT", path, "lead", json=window).status_code == 403
    updated = data(h.api("PUT", path, json=window))
    assert updated["window_state"] == "not_yet" and updated["available_until"] is not None
    with h.factory() as db:
        assert db.scalar(
            select(AuditLog).where(AuditLog.action == "assessment_exam_window_updated")
        )
    bad = h.api("PUT", path, json={"available_from": at(90), "available_until": at(10)})
    assert bad.status_code == 422
    # Cleared: open again, the code covers it, the exam starts.
    cleared = data(h.api("PUT", path, json={"available_from": None, "available_until": None}))
    assert cleared["window_state"] == "open"
    code = data(reveal_code(h, "visible"))["code"]
    token = sign_in(h)
    intro = open_from_code(h, token, code, request["id"])
    data(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    response = h.api("PUT", path, json=window)
    assert error(response) == (409, "ASSESSMENT_ATTEMPT_STARTED")


# ---- listing ---------------------------------------------------------------------------


def test_every_list_shows_the_window_and_the_tracker_states(exam, monkeypatch):
    h = exam
    scheduled = assign(h, paper(h, "AV8"), available_from=at(60))
    closing = assign(h, paper(h, "AV9"), available_until=at(5))
    ready = assign(h, paper(h, "AV10"))
    clock(monkeypatch, 6)
    # Portal: the employee's own requests.
    own = {
        row["id"]: row
        for row in data(h.api("GET", "/employee-portal/assessments/exam-requests", "visible"))
    }
    assert own[scheduled["id"]]["window_state"] == "not_yet"
    assert own[closing["id"]]["window_state"] == "closed"
    assert own[ready["id"]]["window_state"] == "open"
    # Tracker: one state per exam and the badge counts only what can start now.
    _, headers = make_device(h)
    summary = data(h.client.get("/api/v1/agent/me/assessments/summary", headers=headers))
    states = {row["request_id"]: row["state"] for row in summary["exams"]}
    assert states == {scheduled["id"]: "scheduled", closing["id"]: "closed", ready["id"]: "ready"}
    assert summary["badge"] == 1
    row = next(item for item in summary["exams"] if item["request_id"] == scheduled["id"])
    assert row["test_name"] == "Exam AV8" and row["minutes"] == 30
    assert row["available_from"] is not None
    # HR's ready-for-code list carries the window of each exam it would cover.
    ready_rows = data(h.api("GET", "/assessments/exam-codes/ready"))
    assert [exam["request_id"] for exam in ready_rows[0]["exams"]] == [ready["id"]]
    assert ready_rows[0]["exams"][0]["window_state"] == "open"


# ---- review fix M6: the window is never lost on a later delivery -----------------------


def test_a_windowed_assignment_never_delivers_again_without_its_window(exam):
    """M6: the window lives on the requests only, so a windowed bulk rule is
    delivered to everyone at once and can't be changed, paused or resumed
    (a later delivery would make requests without the window); it can end."""
    h = exam
    instrument = paper(h, "AV9")
    body = {
        "instrument_ids": [instrument],
        "employee_ids": [str(h.employees["visible"].id)],
        "available_from": at(120),
        "available_until": at(240),
    }
    saved = data(
        h.api("POST", "/assessments/rules/bulk-assign", json={**body, "confirmed_reach": 1}), 201
    )
    rule_id = saved["rules"][0]["rule_id"]
    rule = data(h.api("GET", f"/assessments/rules/{rule_id}"))
    with h.factory() as db:
        from app.models.assessments import AssessmentAssignmentRule

        stored = db.get(AssessmentAssignmentRule, UUID(rule_id))
        # Delivered to everyone now: nothing is left for the worker.
        assert stored.next_run_at is None and stored.repeat == "once"
    for action in ("pause", "resume"):
        response = h.api(
            "POST",
            f"/assessments/rules/{rule_id}/status",
            json={"action": action, "expected_revision": rule["revision"]},
        )
        assert response.status_code == 409, response.text
        expected = "ASSESSMENT_RULE_HAS_WINDOW" if action == "pause" else "ASSESSMENT_RULE_STATUS"
        assert response.json()["error"]["code"] == expected
    update = h.api(
        "PUT",
        f"/assessments/rules/{rule_id}",
        json={
            "audience": rule["audience"],
            "delivery": "assigned",
            "include_future": True,
            "expected_revision": rule["revision"],
        },
    )
    assert update.status_code == 409 and update.json()["error"]["code"] == (
        "ASSESSMENT_RULE_HAS_WINDOW"
    )
    ended = h.api(
        "POST",
        f"/assessments/rules/{rule_id}/status",
        json={"action": "end", "expected_revision": rule["revision"]},
    )
    assert ended.status_code == 200, ended.text


def test_a_window_is_refused_on_a_rule_that_would_deliver_later():
    """M6: apply_rule_window refuses a repeating rule, one that includes
    people who join later, or one with the rest left to the worker."""
    from types import SimpleNamespace

    from app.core.exceptions import ApiError

    start = REAL + timedelta(hours=1)
    for rule in (
        SimpleNamespace(repeat="every_months", include_future=False, next_run_at=None),
        SimpleNamespace(repeat="once", include_future=True, next_run_at=None),
        SimpleNamespace(repeat="once", include_future=False, next_run_at=REAL),
    ):
        with pytest.raises(ApiError) as caught:
            assessment_exams.apply_rule_window(None, rule, start, None)
        assert caught.value.code == "ASSESSMENT_WINDOW_NOT_ALLOWED"
        assert caught.value.status_code == 422
