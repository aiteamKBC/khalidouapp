# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 021 section 2: leaving the exam page, forced submit, exemption, HR data.

Black-box over HTTP with synthetic people and papers (spec 013/015 fixtures).
Expected values come from specs/021-exam-rules-and-logs/contracts.md section 2:
threshold 3 s (2.9 s not counted, 3.0 s counted), final warning at limit - 1,
forced submit at the limit with the saved answers, 409 after submit.
"""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.domain.assessments import exam_exits as exit_rules
from app.models import AdminUser, AuditLog
from app.models.assessments import AssessmentExamExit, AssessmentLogEvent
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services import assessment_ai_marking, assessment_exams, assessment_station
from app.services import assessment_export_files as export_files
from app.services import assessment_overview as overview
from app.services import assessment_report_render as render
from app.services import assessment_results as results
from app.services.assessment_access import access_for
from app.services.assessment_log import FORBIDDEN_KEYS
from report_sample import report as sample_report
from test_assessment_exam import approve, exam, paper, request_exam  # noqa: F401
from test_candidate_admin import cand  # noqa: F401
from test_assessment_station import (
    answer_sheet,
    error,
    my_results,
    open_from_code,
    reveal_code,
    sign_in,
    station,
    walk_keys,
)
from test_hci_foundation import data, hci_api  # noqa: F401

REAL = datetime.now(UTC)


@pytest.fixture(autouse=True)
def marking_calls(monkeypatch):
    """Record the after-submit AI marking task instead of running it.

    Also restarts the test clock: a clock taken once at import went stale when
    slower test files ran first (tokens and codes then looked expired)."""
    global REAL
    REAL = datetime.now(UTC)
    calls = []
    monkeypatch.setattr(
        assessment_ai_marking, "after_submit", lambda bind, company, attempt: calls.append(attempt)
    )
    overview.clear_cache()
    yield calls
    overview.clear_cache()


def exit_paper(h, code, limit, **kwargs):
    instrument_id = paper(h, code, **kwargs)
    with h.factory() as db:
        db.get(HciInstrument, UUID(instrument_id)).exam_exit_limit = limit
        db.commit()
    return instrument_id


def opened(h, instrument_id, who="visible"):
    """Approve, reveal the code, sign in, open the exam: (token, intro)."""
    approve(h, request_exam(h, who, instrument_id))
    code = data(reveal_code(h, who))["code"]
    token = sign_in(h, who)
    return token, open_from_code(h, token, code)


def start_call(h, token, revision, **extra):
    return station(
        h,
        "POST",
        "/attempt/start",
        token,
        json={"language": "en", "expected_revision": revision, **extra},
    )


def at_clock(monkeypatch, minutes):
    """The server clock ``minutes`` after the test began."""
    monkeypatch.setattr(assessment_exams, "now", lambda: REAL + timedelta(minutes=minutes))


def send_exit(h, token, seconds, *, cid=None, minute=2, attempt_id=None):
    left = REAL + timedelta(minutes=minute)
    body = {
        "client_exit_id": cid or uuid4().hex,
        "left_at": left.isoformat(),
        "returned_at": (left + timedelta(seconds=seconds)).isoformat(),
    }
    if attempt_id:
        body["attempt_id"] = attempt_id
    return station(h, "POST", "/attempt/exits", token, json=body)


def save(h, token, revision, answers):
    return data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={"answers": answers, "flags": [], "expected_revision": revision},
        )
    )


def attempt_row(h, attempt_id) -> HciAssignment:
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment)
            .options(undefer(HciAssignment.encrypted_answers))
            .where(HciAssignment.id == UUID(attempt_id))
        )
        db.expunge(row)
        return row


def log_rows(h, attempt_id, event_type=None):
    with h.factory() as db:
        query = select(AssessmentLogEvent).where(AssessmentLogEvent.attempt_id == UUID(attempt_id))
        if event_type:
            query = query.where(AssessmentLogEvent.event_type == event_type)
        return list(db.scalars(query.order_by(AssessmentLogEvent.occurred_at)))


def assert_clean_logs(h, attempt_id):
    for row in log_rows(h, attempt_id):
        assert not {key.lower() for key in walk_keys(row.details)} & FORBIDDEN_KEYS
        assert "kxs_" not in str(row.details) and "kxs_" not in row.summary


def stats(h, actor="hr"):
    today = REAL.date()
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins[actor].id))
        return overview.overview_stats(db, access, today - timedelta(days=13), today, None, None)


# ---- pure rules ---------------------------------------------------------------------


def test_rules_threshold_clamp_and_warning():
    start = REAL
    left, returned, seconds = exit_rules.clamp_exit(
        start + timedelta(seconds=10), start + timedelta(seconds=12.99), start, start + timedelta(1)
    )
    assert seconds == Decimal("2.9") and not exit_rules.is_counted(seconds, 3)
    assert exit_rules.is_counted(Decimal("3.0"), 3)
    # Before the start and after "now" are clamped; returned before left is 0 s.
    left, returned, seconds = exit_rules.clamp_exit(
        start - timedelta(hours=1), start + timedelta(hours=5), start, start + timedelta(minutes=1)
    )
    assert (left, returned, seconds) == (start, start + timedelta(minutes=1), Decimal("60.0"))
    assert exit_rules.clamp_exit(start + timedelta(2), start, start, start + timedelta(3))[2] == 0
    assert exit_rules.final_warning(2, 3) and not exit_rules.final_warning(1, 3)
    assert not exit_rules.final_warning(5, None) and not exit_rules.must_force(9, None)
    assert exit_rules.rule_en(3) == (
        "If you leave this page 3 times, your exam is submitted automatically."
    )
    assert "3 مرات" in exit_rules.rule_ar(3) and "مرتين" in exit_rules.rule_ar(2)


def test_rules_away_ms_and_clock_shift():
    start = REAL
    until = start + timedelta(minutes=5)
    receipt = until
    honest_left = start + timedelta(minutes=2)

    def placed(skew, away_ms):
        return exit_rules.place_exit(
            honest_left + skew,
            honest_left + timedelta(milliseconds=away_ms) + skew,
            start,
            until,
            away_ms=away_ms,
            sent_at=receipt + skew,
            received_at=receipt,
        )

    for skew in (timedelta(seconds=30), timedelta(minutes=-25), timedelta(0)):
        left, returned, seconds = placed(skew, 20_000)
        assert seconds == Decimal("20.0") and exit_rules.is_counted(seconds, 3)
        assert left == honest_left and returned == honest_left + timedelta(seconds=20)
    assert placed(timedelta(0), 2_900)[2] == Decimal("2.9")
    assert not exit_rules.is_counted(placed(timedelta(0), 2_900)[2], 3)
    assert exit_rules.is_counted(placed(timedelta(0), 3_000)[2], 3)
    assert placed(timedelta(0), 2_999)[2] == Decimal("2.9")
    # away_ms never exceeds the attempt's own span; the exit stays inside it.
    left, returned, seconds = exit_rules.place_exit(
        start, start, start, until, away_ms=10**9, sent_at=None, received_at=None
    )
    assert (left, returned, seconds) == (start, until, Decimal("300.0"))
    # Older pages (no away_ms, no sent_at): the clamped client times, as before.
    assert exit_rules.place_exit(
        start + timedelta(seconds=10), start + timedelta(seconds=12.99), start, until
    ) == exit_rules.clamp_exit(
        start + timedelta(seconds=10), start + timedelta(seconds=12.99), start, until
    )


# ---- the full forced journey --------------------------------------------------------------


def test_counted_exits_force_the_submit_at_the_limit(exam, monkeypatch, marking_calls):
    h = exam
    instrument_id = exit_paper(h, "EX-F1", 3, free_text=True, marker_mode="human")
    token, intro = opened(h, instrument_id)
    attempt_id = intro["attempt_id"]
    assert intro["exit_rule"] == {
        "limit": 3,
        "exempt": False,
        "acknowledged": False,
        "threshold_seconds": 3.0,
    }
    assert intro["rules"][-1] == exit_rules.rule_en(3)
    assert intro["rules_ar"][-1] == exit_rules.rule_ar(3)

    # Start refused until "I understand" is ticked; the tick is kept once.
    assert error(start_call(h, token, intro["revision"])) == (
        409,
        "EXAM_EXIT_RULE_NOT_ACKNOWLEDGED",
    )
    first = data(station(h, "POST", "/attempt/acknowledge-exits", token))
    again = data(station(h, "POST", "/attempt/acknowledge-exits", token))
    assert first["acknowledged_at"] == again["acknowledged_at"]
    assert again["exit_rule"]["acknowledged"] is True
    started = data(start_call(h, token, intro["revision"]))
    saved = save(h, token, started["revision"], {"Q1": "A", "Q2": "B"})

    at_clock(monkeypatch, 5)
    short = data(send_exit(h, token, 2.9))
    assert short == {
        "counted": False,
        "seconds_away": 2.9,
        "used": 0,
        "limit": 3,
        "final_warning": False,
        "forced": False,
    }
    counted = data(send_exit(h, token, 3.0, cid="exit-two", minute=2.5))
    assert counted["counted"] is True and counted["used"] == 1
    assert counted["final_warning"] is False and counted["forced"] is False
    # A retry of the same exit changes nothing.
    assert data(send_exit(h, token, 3.0, cid="exit-two", minute=2.5)) == counted

    # A second sign-in takes the attempt over; the count stays on the server.
    old_token, token = token, sign_in(h)
    assert station(h, "GET", "/attempt", old_token).status_code == 401
    warned = data(send_exit(h, token, 5, minute=3))
    assert warned["used"] == 2 and warned["final_warning"] is True
    row = attempt_row(h, attempt_id)
    assert (row.exam_leave_count, row.exam_leave_seconds) == (2, 8)
    # Autosave totals never drive the count, but are kept for HR when they say
    # more (leaves the page never sent as exits).
    current = data(station(h, "GET", "/attempt", token))
    data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={
                "answers": {"Q1": "A", "Q2": "B"},
                "flags": [],
                "expected_revision": current["revision"],
                "leave": {"count": 50, "seconds": 900},
            },
        )
    )
    row = attempt_row(h, attempt_id)
    assert (row.exam_leave_count, row.exam_leave_seconds) == (50, 900)

    forced = data(send_exit(h, token, 4, minute=4))
    assert forced == {
        "counted": True,
        "seconds_away": 4.0,
        "used": 3,
        "limit": 3,
        "final_warning": False,
        "forced": True,
    }
    row = attempt_row(h, attempt_id)
    assert row.status == "submitted" and row.submit_reason == "forced"
    assert results.answers_of(row)[0] == {"Q1": "A", "Q2": "B"}
    assert saved["revision"] >= 1
    # The station session is freed (back to the list) and AI marking was scheduled.
    assert error(station(h, "GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")
    assert marking_calls == [UUID(attempt_id)]
    # Later exits: 409, telling the page it was forced.
    late = send_exit(h, token, 9, minute=5, attempt_id=attempt_id)
    assert error(late) == (409, "EXAM_ATTEMPT_SUBMITTED")
    assert late.json()["error"]["details"]["forced"] is True
    assert error(send_exit(h, token, 9, minute=5)) == (404, "EXAM_NO_ATTEMPT")
    with h.factory() as db:
        stored = db.scalars(
            select(AssessmentExamExit).where(AssessmentExamExit.attempt_id == UUID(attempt_id))
        ).all()
    assert len(stored) == 4 and sum(1 for exit_row in stored if exit_row.counted) == 3

    # Logs: once per event, no answers, keys, codes or tokens.
    assert len(log_rows(h, attempt_id, "exit_rule_acknowledged")) == 1
    assert len(log_rows(h, attempt_id, "exam_exit")) == 4
    submitted = log_rows(h, attempt_id, "exam_submitted")
    assert [entry.details for entry in submitted] == [{"reason": "forced"}]
    assert_clean_logs(h, attempt_id)

    # Answer sheet: HR sees the exit log, a team leader does not.
    sheet = answer_sheet(h, attempt_id)
    assert sheet["submit_reason"] == "forced" and sheet["forced"] is True
    log = sheet["exit_log"]
    assert log["limit"] == 3 and log["exempt"] is False and log["acknowledged_at"]
    assert log["submit_reason"] == "forced"
    assert [entry["counted"] for entry in log["exits"]] == [False, True, True, True]
    assert [entry["seconds_away"] for entry in log["exits"]] == [2.9, 3.0, 5.0, 4.0]
    # 50 leaves in the page's own totals, 4 exits sent: HR sees the difference.
    assert log["unsent_leaves"] == 46
    lines = render._exit_lines(log, render.SHEET_LABELS["en"], "en")
    assert lines[-1] == "The page also reported 46 leaves that were not sent as exits"
    assert answer_sheet(h, attempt_id, "lead")["exit_log"] is None

    # Results list and marking queue: data for the red chip and the filter.
    def listed(path, **params):
        return {row["attempt_id"]: row for row in data(h.api("GET", path, params=params))}

    forced_rows = listed("/assessments/results", submit_reason="forced")
    assert forced_rows[attempt_id]["forced"] is True
    assert forced_rows[attempt_id]["submit_reason"] == "forced"
    assert attempt_id not in listed("/assessments/results", submit_reason="person")
    assert h.api("GET", "/assessments/results", params={"submit_reason": "x"}).status_code == 422
    assert listed("/assessments/marking", submit_reason="forced")[attempt_id]["forced"] is True
    assert attempt_id not in listed("/assessments/marking", submit_reason="time_up")
    # Employees person panel (results and the unified rows).
    panel = data(h.api("GET", f"/assessments/employees/{h.employees['visible'].id}/assessments"))
    assert {row["attempt_id"]: row for row in panel["results"]}[attempt_id]["forced"] is True
    unified = [row for row in panel["assessments"] if row["attempt_id"] == attempt_id]
    assert unified[0]["submit_reason"] == "forced" and unified[0]["forced"] is True
    # Never in anything the person receives.
    keys = set(walk_keys(my_results(h)))
    assert not {"submit_reason", "forced", "exit_log"} & keys

    # Overview: force-submitted exams to review, the Results list's own count.
    total = h.api(
        "GET", "/assessments/results", params={"submit_reason": "forced", "page": 50}
    ).json()["meta"]["total"]
    assert stats(h)["needs_action"]["forced_to_review"] == total >= 1


def test_count_only_exam_never_forces_and_reasons_person_and_time_up(exam, monkeypatch):
    h = exam
    # An existing published test (no limit): today's behaviour, count only.
    instrument_id = paper(h, "EX-C1")
    token, intro = opened(h, instrument_id)
    attempt_id = intro["attempt_id"]
    assert intro["exit_rule"] == {
        "limit": None,
        "exempt": False,
        "acknowledged": False,
        "threshold_seconds": 3.0,
    }
    assert len(intro["rules"]) == len(assessment_station.STATION_RULES)
    started = data(start_call(h, token, intro["revision"]))
    at_clock(monkeypatch, 10)
    for minute in range(1, 6):
        body = data(send_exit(h, token, 10, minute=minute))
        assert body["forced"] is False and body["final_warning"] is False
        assert body["limit"] is None and body["used"] == minute
    done = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": {"Q1": "A"}, "flags": [], "expected_revision": started["revision"]},
    )
    assert data(done) == {"status": "submitted"}
    assert attempt_row(h, attempt_id).submit_reason == "person"
    assert [row.details for row in log_rows(h, attempt_id, "exam_submitted")] == [
        {"reason": "person"}
    ]
    assert answer_sheet(h, attempt_id)["exit_log"]["limit"] is None

    # Time running out: the next call submits the saved answers as time_up.
    monkeypatch.setattr(assessment_exams, "now", lambda: datetime.now(UTC))
    late_id = paper(h, "EX-C2")
    token, intro = opened(h, late_id)
    data(start_call(h, token, intro["revision"]))
    at_clock(monkeypatch, 31)
    assert error(station(h, "GET", "/attempt", token)) == (409, "EXAM_ATTEMPT_EXPIRED")
    assert attempt_row(h, intro["attempt_id"]).submit_reason == "time_up"

    # The maintenance job's path too.
    monkeypatch.setattr(assessment_exams, "now", lambda: datetime.now(UTC))
    job_id = paper(h, "EX-C3")
    token, intro = opened(h, job_id)
    data(start_call(h, token, intro["revision"]))
    with h.factory() as db:
        assert assessment_station.finalize_expired(db, REAL + timedelta(hours=2)) >= 1
        db.commit()
    assert attempt_row(h, intro["attempt_id"]).submit_reason == "time_up"
    assert len(log_rows(h, intro["attempt_id"], "exam_submitted")) == 1


def test_exemption_is_hr_only_before_start_and_never_forces(exam, monkeypatch):
    h = exam
    instrument_id = exit_paper(h, "EX-E1", 2)
    token, intro = opened(h, instrument_id)
    attempt_id = intro["attempt_id"]
    path = f"/assessments/attempts/{attempt_id}/exit-exemption"
    # Codes & sessions shows the opened, not started exam.
    sessions = data(h.api("GET", "/assessments/exam-sessions"))
    ready = [row["ready"] for row in sessions if row["ready"]]
    assert {"attempt_id": attempt_id, "exit_limit": 2, "exit_exempt": False} == {
        key: value
        for row in ready
        if row["attempt_id"] == attempt_id
        for key, value in row.items()
        if key in ("attempt_id", "exit_limit", "exit_exempt")
    }
    assert h.api("PUT", path, "lead", json={"reason": "Medical reason"}).status_code == 403
    assert h.api("PUT", path, json={"reason": "ab"}).status_code == 422
    body = data(h.api("PUT", path, json={"reason": "Needs a screen reader"}))
    assert body["exempt"] is True and body["limit"] is None
    assert body["reason"] == "Needs a screen reader" and body["exempt_by"]["name"]
    # The person's intro changed: a stale Start refreshes, then no tick is needed.
    assert error(start_call(h, token, intro["revision"])) == (409, "HCI_REVISION_CONFLICT")
    fresh = data(station(h, "GET", "/attempt/intro", token))
    assert fresh["exit_rule"] == {
        "limit": None,
        "exempt": True,
        "acknowledged": False,
        "threshold_seconds": 3.0,
    }
    assert len(fresh["rules"]) == len(assessment_station.STATION_RULES)
    data(start_call(h, token, fresh["revision"]))
    assert error(h.api("PUT", path, json={"reason": "Too late now"})) == (
        409,
        "EXAM_ATTEMPT_STARTED",
    )
    assert error(h.api("DELETE", path)) == (409, "EXAM_ATTEMPT_STARTED")
    at_clock(monkeypatch, 5)
    for minute in range(1, 5):
        body = data(send_exit(h, token, 6, minute=minute))
        assert body["forced"] is False and body["used"] == minute and body["limit"] is None
    assert attempt_row(h, attempt_id).status == "in_progress"
    with h.factory() as db:
        audits = db.scalars(
            select(AuditLog.action).where(AuditLog.entity_id == UUID(attempt_id))
        ).all()
    assert "assessment_exit_exemption_set" in audits
    assert len(log_rows(h, attempt_id, "exit_exemption_set")) == 1
    assert_clean_logs(h, attempt_id)
    # The reason is sealed, never stored in the clear.
    assert "screen reader" not in (attempt_row(h, attempt_id).encrypted_exit_exempt_reason or "")
    current = data(station(h, "GET", "/attempt", token))
    done = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": {}, "flags": [], "expected_revision": current["revision"]},
    )
    assert data(done) == {"status": "submitted"}
    monkeypatch.setattr(assessment_exams, "now", lambda: datetime.now(UTC))

    # Removing it before Start puts the frozen limit back.
    other = exit_paper(h, "EX-E2", 2)
    token, intro = opened(h, other)
    other_path = f"/assessments/attempts/{intro['attempt_id']}/exit-exemption"
    data(h.api("PUT", other_path, json={"reason": "Temporary"}))
    cleared = data(h.api("DELETE", other_path))
    assert cleared["exempt"] is False and cleared["limit"] == 2 and cleared["reason"] is None
    fresh = data(station(h, "GET", "/attempt/intro", token))
    assert fresh["exit_rule"] == {
        "limit": 2,
        "exempt": False,
        "acknowledged": False,
        "threshold_seconds": 3.0,
    }
    assert (
        h.api(
            "PUT",
            f"/assessments/attempts/{uuid4()}/exit-exemption",
            json={"reason": "Unknown attempt"},
        ).status_code
        == 404
    )


def test_exemption_on_the_request_before_the_exam_is_opened(exam, monkeypatch):
    h = exam
    instrument_id = exit_paper(h, "EX-R1", 2)
    request = approve(h, request_exam(h, "visible", instrument_id))
    path = f"/assessments/exam-requests/{request['id']}/exit-exemption"
    employee_id = h.employees["visible"].id

    def ready_exam():
        rows = data(h.api("GET", "/assessments/exam-codes/ready"))
        return next(
            row for person in rows for row in person["exams"] if row["request_id"] == request["id"]
        )

    def person_row():
        profile = data(h.api("GET", f"/assessments/employees/{employee_id}/assessments"))
        return next(row for row in profile["assessments"] if row["request_id"] == request["id"])

    assert ready_exam()["exit_exempt"] is False and ready_exam()["exit_limit"] == 2
    assert person_row()["exit_exempt"] is False
    # HR only: a leader gets 403, a short reason 422, an unknown request 404.
    assert error(h.api("PUT", path, "lead", json={"reason": "Medical reason"})) == (
        403,
        "ASSESSMENTS_HR_REQUIRED",
    )
    assert h.api("PUT", path, json={"reason": "ab"}).status_code == 422
    unknown = f"/assessments/exam-requests/{uuid4()}/exit-exemption"
    assert h.api("PUT", unknown, json={"reason": "Unknown one"}).status_code == 404
    body = data(h.api("PUT", path, json={"reason": "Needs a screen reader"}))
    assert body["exempt"] is True and body["attempt_id"] is None and body["limit"] is None
    assert body["request_id"] == request["id"] and body["reason"] == "Needs a screen reader"
    assert body["exempt_by"]["name"]
    assert ready_exam()["exit_exempt"] is True and ready_exam()["exit_limit"] is None
    assert person_row()["exit_exempt"] is True
    with h.factory() as db:
        from app.models.assessments import AssessmentExamRequest

        row = db.get(AssessmentExamRequest, UUID(request["id"]))
        assert "screen reader" not in (row.encrypted_exit_exempt_reason or "")
        logged = db.scalars(
            select(AssessmentLogEvent).where(
                AssessmentLogEvent.event_type == "exit_exemption_set",
                AssessmentLogEvent.employee_id == employee_id,
            )
        ).all()
        audits = db.scalars(
            select(AuditLog.action).where(AuditLog.entity_id == UUID(request["id"]))
        ).all()
    assert len(logged) == 1 and logged[0].details["exempt"] is True
    assert "assessment_exit_exemption_set" in audits

    # Open copies it onto the attempt: no rule, no tick, exits counted, never forced.
    code = data(reveal_code(h, "visible"))["code"]
    token = sign_in(h, "visible")
    intro = open_from_code(h, token, code, request["id"])
    attempt_id = intro["attempt_id"]
    assert intro["exit_rule"] == {
        "limit": None,
        "exempt": True,
        "acknowledged": False,
        "threshold_seconds": 3.0,
    }
    opened_row = attempt_row(h, attempt_id)
    assert opened_row.exit_exempt_at is not None and opened_row.exit_limit is None
    assert "screen reader" not in (opened_row.encrypted_exit_exempt_reason or "")
    sheet_path = f"/assessments/attempts/{attempt_id}/exit-exemption"
    # Still changeable before Start through either route; the attempt answers.
    again = data(h.api("PUT", path, json={"reason": "Needs a screen reader too"}))
    assert again["attempt_id"] == attempt_id and again["limit"] is None
    data(start_call(h, token, again["revision"]))
    at_clock(monkeypatch, 5)
    for minute in range(1, 4):
        sent = data(send_exit(h, token, 6, minute=minute))
        assert sent["forced"] is False and sent["used"] == minute and sent["limit"] is None
    assert attempt_row(h, attempt_id).status == "in_progress"
    assert error(h.api("PUT", path, json={"reason": "Too late now"})) == (
        409,
        "EXAM_ATTEMPT_STARTED",
    )
    assert error(h.api("DELETE", path)) == (409, "EXAM_ATTEMPT_STARTED")
    assert error(h.api("DELETE", sheet_path)) == (409, "EXAM_ATTEMPT_STARTED")
    assert_clean_logs(h, attempt_id)
    current = data(station(h, "GET", "/attempt", token))
    done = station(
        h,
        "POST",
        "/attempt/submit",
        token,
        json={"answers": {}, "flags": [], "expected_revision": current["revision"]},
    )
    assert data(done) == {"status": "submitted"}
    assert attempt_row(h, attempt_id).submit_reason == "person"
    monkeypatch.setattr(assessment_exams, "now", lambda: datetime.now(UTC))

    # DELETE before open removes it: the next open freezes the test's limit.
    other = exit_paper(h, "EX-R2", 2)
    second = approve(h, request_exam(h, "visible", other))
    other_path = f"/assessments/exam-requests/{second['id']}/exit-exemption"
    data(h.api("PUT", other_path, json={"reason": "Temporary"}))
    cleared = data(h.api("DELETE", other_path))
    assert cleared["exempt"] is False and cleared["limit"] == 2 and cleared["reason"] is None
    code = data(reveal_code(h, "visible"))["code"]
    token = sign_in(h, "visible")
    intro = open_from_code(h, token, code, second["id"])
    assert intro["exit_rule"] == {
        "limit": 2,
        "exempt": False,
        "acknowledged": False,
        "threshold_seconds": 3.0,
    }
    # The attempt route mirrors onto the request, so a re-open keeps it.
    data(
        h.api(
            "PUT",
            f"/assessments/attempts/{intro['attempt_id']}/exit-exemption",
            json={"reason": "Set on the opened exam"},
        )
    )
    with h.factory() as db:
        from app.models.assessments import AssessmentExamRequest

        assert db.get(AssessmentExamRequest, UUID(second["id"])).exit_exempt_at is not None


# ---- the test setting -------------------------------------------------------------------


def test_bank_setting_defaults_validation_and_copy(exam):
    h = exam

    def call(method, path, **kwargs):
        return h.api(method, "/assessments" + path, **kwargs)

    def create(code, kind, track="exam", **extra):
        body = {"code": code, "title": "Synthetic", "track": track, "assessment_kind": kind}
        return data(call("POST", "/bank", json={**body, **extra}), 201)

    # Owner decision: every new test starts as "count only"; HR picks a limit.
    made = create("EXB-1", "exam")
    assert made["exam_exit_limit"] is None
    assert create("EXB-2", "reasoning")["exam_exit_limit"] is None
    assert create("EXB-3", "conduct")["exam_exit_limit"] is None
    survey = create("EXB-4", "questionnaire", track="open")
    assert survey["exam_exit_limit"] is None
    bad = call(
        "PATCH",
        f"/bank/{survey['instrument_id']}",
        json={"expected_revision": survey["revision"], "exam_exit_limit": 2},
    )
    assert error(bad) == (422, "ASSESSMENT_EXIT_LIMIT_NOT_ALLOWED")
    too_many = call(
        "PATCH",
        f"/bank/{made['instrument_id']}",
        json={"expected_revision": made["revision"], "exam_exit_limit": 11},
    )
    assert too_many.status_code == 422
    changed = data(
        call(
            "PATCH",
            f"/bank/{made['instrument_id']}",
            json={"expected_revision": made["revision"], "exam_exit_limit": 5},
        )
    )
    assert changed["exam_exit_limit"] == 5
    count_only = data(
        call(
            "PATCH",
            f"/bank/{made['instrument_id']}",
            json={"expected_revision": changed["revision"], "exam_exit_limit": None},
        )
    )
    assert count_only["exam_exit_limit"] is None
    data(
        call(
            "PATCH",
            f"/bank/{made['instrument_id']}",
            json={"expected_revision": count_only["revision"], "exam_exit_limit": 4},
        )
    )
    copied = data(call("POST", f"/bank/{made['instrument_id']}/copy", json={"code": "EXB-5"}), 201)
    assert copied["exam_exit_limit"] == 4
    listed = {row["code"]: row for row in data(call("GET", "/bank"))}
    assert listed["EXB-5"]["exam_exit_limit"] == 4


# ---- report and export ------------------------------------------------------------------


def test_report_block_and_export_column():
    report = sample_report()
    sheet = report["sheets"][0]
    sheet["submit_reason"] = "forced"
    sheet["exit_log"] = {
        "limit": 3,
        "exempt": False,
        "exempt_reason": None,
        "acknowledged_at": REAL.isoformat(),
        "submit_reason": "forced",
        "exits": [
            {"left_at": None, "returned_at": None, "seconds_away": 2.9, "counted": False},
            {"left_at": None, "returned_at": None, "seconds_away": 65, "counted": True},
        ],
    }
    html = render.render_person_html(report, {})
    assert "Forced: left the exam page" in html
    assert "Submitted automatically after 3 exits; 1 counted" in html
    assert "Exit 2: 1 min 5 s away, counted" in html
    # A leader's sheet (no exit_log): neither the block nor the reason.
    sheet["exit_log"] = None
    html = render.render_person_html(report, {})
    assert "Forced: left the exam page" not in html and "Leaving the page" not in html
    arabic = sample_report("ar")
    arabic["sheets"][0]["language"] = "ar"
    arabic["sheets"][0]["submit_reason"] = "time_up"
    arabic["sheets"][0]["exit_log"] = {"limit": None, "exempt": True, "exits": []}
    html = render.render_person_html(arabic, {})
    assert "انتهى الوقت" in html and "لا تسليم إجباري لهذه المحاولة" in html

    headers = list(export_files.RESULTS_HEADERS)
    assert headers.index("Submit reason") == headers.index("Times left the exam page") + 1
    assert len(export_files.RESULTS_WIDTHS) == len(headers)
    attempt = {"code": "X", "title": "Y", "submit_reason": "forced"}
    person = {"type": "employee", "name": "Synthetic", "attempts": [attempt]}
    rows = export_files.results_rows({"people": [person]})
    assert rows[0][headers.index("Submit reason")] == "Forced: left the exam page"
    for reason, text in (("person", "Person"), ("time_up", "Time ran out"), (None, "")):
        attempt["submit_reason"] = reason
        row = export_files.results_rows({"people": [person]})[0]
        assert row[headers.index("Submit reason")] == text


def test_candidate_page_rows_carry_the_forced_chip(cand, monkeypatch):
    from test_candidate_admin import candidate_detail, new_candidate
    from test_candidate_station import candidate_sign_in, exams_of

    h = cand
    instrument_id = exit_paper(h, "EX-K1", 1, team=None)
    created = new_candidate(h, exams=[instrument_id])
    candidate = created["candidate"]
    token = candidate_sign_in(h, candidate["email"], created["temporary_password"])
    request_id = exams_of(h, token)["exams"][0]["request_id"]
    intro = data(station(h, "POST", f"/exams/{request_id}/open", token))
    assert intro["exit_rule"]["limit"] == 1
    data(start_call(h, token, intro["revision"], exit_rule_acknowledged=True))
    at_clock(monkeypatch, 5)
    body = data(send_exit(h, token, 4))
    assert body["forced"] is True and body["used"] == 1
    row = candidate_detail(h, candidate["id"])["exams"][0]
    assert row["forced"] is True and row["submit_reason"] == "forced"
    assert row["exit_exempt"] is False
    # The candidate never sees a reason or a score.
    assert not {"submit_reason", "forced"} & set(walk_keys(exams_of(h, token)))


# ---- client clock skew ------------------------------------------------------------------------


def send_timed_exit(h, token, *, skew, away_ms, minute=2, server_minute=5, cid=None):
    """An honest exit at ``minute`` reported by a page whose clock is off by ``skew``
    and sent when the server clock reads ``server_minute``."""
    left = REAL + timedelta(minutes=minute) + skew
    return station(
        h,
        "POST",
        "/attempt/exits",
        token,
        json={
            "client_exit_id": cid or uuid4().hex,
            "left_at": left.isoformat(),
            "returned_at": (left + timedelta(milliseconds=away_ms)).isoformat(),
            "away_ms": away_ms,
            "sent_at": (REAL + timedelta(minutes=server_minute) + skew).isoformat(),
        },
    )


def test_a_wrong_computer_clock_never_changes_an_honest_exit(exam, monkeypatch):
    h = exam
    instrument_id = paper(h, "EX-SK1")
    token, intro = opened(h, instrument_id)
    attempt_id = intro["attempt_id"]
    data(start_call(h, token, intro["revision"]))
    at_clock(monkeypatch, 5)
    fast = data(send_timed_exit(h, token, skew=timedelta(seconds=30), away_ms=20_000))
    slow = data(send_timed_exit(h, token, skew=timedelta(minutes=-25), away_ms=20_000, minute=3))
    for body in (fast, slow):
        assert body["counted"] is True and body["seconds_away"] == 20.0
    short = data(send_timed_exit(h, token, skew=timedelta(0), away_ms=2_900, minute=4))
    edge = data(send_timed_exit(h, token, skew=timedelta(0), away_ms=3_000, minute=4))
    assert (short["counted"], short["seconds_away"]) == (False, 2.9)
    assert (edge["counted"], edge["seconds_away"]) == (True, 3.0)
    assert edge["used"] == 3
    with h.factory() as db:
        rows = db.scalars(
            select(AssessmentExamExit)
            .where(AssessmentExamExit.attempt_id == UUID(attempt_id))
            .order_by(AssessmentExamExit.left_at)
        ).all()
    # Placed on the server's clock: within a second of the honest times.
    for row, minute in zip(rows[:2], (2, 3), strict=True):
        honest = REAL + timedelta(minutes=minute)
        assert abs((assessment_exams.utc(row.left_at) - honest).total_seconds()) < 1
        assert row.seconds_away == Decimal("20.0")


def test_exit_rule_sends_the_server_threshold(monkeypatch):
    """The page decides whether a reload was an exit with the server's setting."""
    from types import SimpleNamespace

    from app.core.config import settings
    from app.services import assessment_exam_exits as exam_exits

    monkeypatch.setattr(settings, "assessment_exit_threshold_seconds", 5.0)
    attempt = SimpleNamespace(exit_limit=None, exit_exempt_at=None, exit_rule_acknowledged_at=None)
    rule = exam_exits.exit_rule(attempt)
    assert rule == {"limit": None, "exempt": False, "acknowledged": False, "threshold_seconds": 5.0}
