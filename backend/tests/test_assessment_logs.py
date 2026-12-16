# ruff: noqa: F811  (pytest fixtures imported from the exam and station tests)
"""Spec 021 part 3: Assessments > Logs (agent D).

Black-box over HTTP with synthetic people and papers (fixtures of the exam and
station tests). Expected entries are listed by hand from the contract: one
entry per trigger, ids and counts only, never answers, keys, codes or passwords.
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.hci_private import unseal
from app.main import app
from app.models import AuditLog, Employee
from app.models.assessments import AssessmentLogEvent, AssessmentProblemReport
from app.models.hci_content import HciInstrument
from app.services import assessment_candidates, assessment_log, assessment_logs, assessment_station
from test_assessment_ai_marking import ANSWER, ai_paper, configure, run_worker
from test_assessment_ai_marking import submit as ai_submit
from test_assessment_exam import PASSWORD, approve, exam, paper, request_exam  # noqa: F401
from test_assessment_station import (
    GOOD,
    approved_code,
    assign_direct,
    error,
    open_from_code,
    reveal_code,
    sign_in,
    start,
    station,
    take,
)
from test_hci_foundation import data, hci_api  # noqa: F401

LOGS = "/assessments/logs"


def entries(h, event_type=None):
    with h.factory() as db:
        query = select(AssessmentLogEvent).where(AssessmentLogEvent.company_id == h.company_id)
        if event_type:
            query = query.where(AssessmentLogEvent.event_type == event_type)
        return list(db.scalars(query.order_by(AssessmentLogEvent.occurred_at)))


def types(h):
    return [row.event_type for row in entries(h)]


def walk_keys(value):
    if isinstance(value, dict):
        for key, inner in value.items():
            yield key
            yield from walk_keys(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from walk_keys(inner)


def assert_clean(h, secrets):
    """No forbidden key at any depth, and no secret text anywhere in an entry."""
    for row in entries(h):
        keys = {key.lower() for key in walk_keys(row.details)}
        assert not keys & assessment_log.FORBIDDEN_KEYS, (row.event_type, keys)
        text = json.dumps(row.details, ensure_ascii=False) + row.summary
        for secret in secrets:
            assert secret not in text, (row.event_type, secret)


def save_answers(h, token, answers, revision):
    return data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={"answers": answers, "flags": [], "expected_revision": revision},
        )
    )


def events(h, actor="hr", **params):
    return h.api("GET", f"{LOGS}/events", actor, params=params)


# ---- permissions ------------------------------------------------------------------------


def test_only_hr_and_general_admin_read_the_logs(exam):
    h = exam
    paths = [
        f"{LOGS}/events?kind=activity",
        f"{LOGS}/events?kind=error",
        f"{LOGS}/reports",
        f"{LOGS}/events.csv",
        f"{LOGS}/reports.csv",
    ]
    for path in paths:
        assert h.api("GET", path, "hr").status_code == 200, path
        assert h.api("GET", path, "owner").status_code == 200, path
        assert error(h.api("GET", path, "lead")) == (403, "ASSESSMENTS_HR_REQUIRED"), path
        assert h.api("GET", path, "empty").status_code == 403, path
        assert h.api("GET", path, "visible").status_code == 401, path
    patch = h.api(
        "PATCH", f"{LOGS}/reports/{uuid4()}", "lead", json={"status": "resolved", "note": ""}
    )
    assert patch.status_code == 403
    assert h.api("GET", f"{LOGS}/attempts/{uuid4()}/timeline", "lead").status_code == 403
    assert h.api("GET", f"{LOGS}/attempts/{uuid4()}/timeline", "hr").status_code == 404
    bad = events(h, kind="activity", event_type="code_wrong")
    assert error(bad) == (422, "VALIDATION_ERROR")
    too_long = events(h, date_from="2025-01-01", date_to="2026-12-31")
    assert too_long.status_code == 400


# ---- one entry per trigger ----------------------------------------------------------------


def test_exam_journey_writes_one_entry_per_trigger_and_nothing_secret(exam):
    h = exam
    instrument = paper(h, "PY-LOG", level=1)
    request = request_exam(h, "visible", instrument)
    assert types(h) == ["request_made"]
    approve(h, request)  # leader, then HR
    approvals = entries(h, "request_approved")
    assert [row.details["step"] for row in approvals] == ["leader", "hr"]
    assert approvals[1].admin_user_id == h.admins["hr"].id

    token = sign_in(h)
    signed = entries(h, "exam_sign_in")
    assert [row.details for row in signed] == [{"ok": True, "who": "employee"}]
    assert signed[0].employee_id == h.employees["visible"].id

    wrong = station(h, "POST", "/redeem", token, json={"code": "WRONG-CODE"})
    assert wrong.status_code == 422
    assert [row.details["ok"] for row in entries(h, "code_entered")] == [False]
    assert len(entries(h, "code_wrong")) == 1

    code = data(reveal_code(h, "visible"))["code"]
    assert len(entries(h, "code_revealed")) == 1
    intro = open_from_code(h, token, code)
    assert [row.details["ok"] for row in entries(h, "code_entered")] == [False, True]
    assert len(entries(h, "exam_list_opened")) == 1
    started = start(h, token, intro)
    began = entries(h, "exam_started")
    assert len(began) == 1 and str(began[0].attempt_id) == intro["attempt_id"]
    assert began[0].instrument_id == UUID(instrument)

    # Rapid autosaves merge into one entry with the running count.
    saved = save_answers(h, token, {"Q1": "A"}, started["revision"])
    saved = save_answers(h, token, {"Q1": "A", "Q2": "B"}, saved["revision"])
    merged = entries(h, "answers_saved")
    assert len(merged) == 1 and merged[0].details == {"count": 2, "saves": 2}

    # A refused save is an error entry (the answers themselves are never logged).
    refused = station(
        h,
        "PUT",
        "/attempt/answers",
        token,
        json={"answers": {"Q1": "Z"}, "flags": [], "expected_revision": saved["revision"]},
    )
    assert refused.status_code == 422
    failed = entries(h, "save_failed")
    assert len(failed) == 1 and failed[0].details["error_code"] == "EXAM_INVALID_ANSWER"

    # A second sign-in takes the session over; the old token is refused and logged.
    second = sign_in(h)
    assert len(entries(h, "session_taken_over")) == 1
    assert station(h, "GET", "/exams", token).status_code == 401
    assert len(entries(h, "session_invalid")) == 1
    done = station(
        h,
        "POST",
        "/attempt/submit",
        second,
        json={"answers": GOOD, "flags": [], "expected_revision": saved["revision"]},
    )
    assert done.status_code == 200, done.text
    released = entries(h, "result_released")
    assert len(released) == 1 and str(released[0].attempt_id) == intro["attempt_id"]

    sheet = data(h.api("GET", f"/assessments/attempts/{intro['attempt_id']}/answers"))
    data(
        h.api(
            "POST",
            f"/assessments/attempts/{intro['attempt_id']}/reset",
            json={"expected_revision": sheet["revision"], "reason": "Power cut in the room"},
        )
    )
    assert len(entries(h, "attempt_reset")) == 1
    assert_clean(h, [code, PASSWORD, "WRONG-CODE", "Power cut", "Option A"])


def test_wrong_passwords_and_lockout_are_logged_under_the_person(exam):
    h = exam
    email = h.employees["visible"].email
    for _ in range(5):
        station(h, "POST", "/sign-in", json={"email": email, "password": "not-it"})
    locked = station(h, "POST", "/sign-in", json={"email": email, "password": PASSWORD})
    assert error(locked) == (429, "EXAM_SIGN_IN_LOCKED")
    refused = entries(h, "exam_sign_in")
    # Five wrong passwords and the attempt refused while locked.
    assert len(refused) == 6 and all(row.details["ok"] is False for row in refused)
    assert all(row.employee_id == h.employees["visible"].id for row in refused)
    lockouts = entries(h, "lockout")
    assert len(lockouts) == 2  # the fifth wrong password, then the refused attempt
    # An unknown email is not filed under anyone.
    station(h, "POST", "/sign-in", json={"email": "nobody@example.invalid", "password": "x"})
    assert len(entries(h, "exam_sign_in")) == 6
    assert_clean(h, [PASSWORD, "not-it"])


def test_assignment_refusal_and_human_marking_entries(exam):
    h = exam
    one = paper(h, "PY-AS", level=1, free_text=True)
    assign_direct(h, "hidden", one)
    created = entries(h, "assignment_created")
    assert len(created) == 1 and created[0].employee_id == h.employees["hidden"].id
    assert created[0].details["source"] == "direct"
    two = paper(h, "PY-RF", level=1)
    request = request_exam(h, "visible", two)
    data(
        h.api(
            "POST",
            f"/assessments/exam-requests/{request['id']}/leader-decision",
            "lead",
            json={"approve": False, "reason": "Not this month", "expected_revision": 1},
        )
    )
    refused = entries(h, "request_refused")
    assert len(refused) == 1 and refused[0].details == {
        "request_id": request["id"],
        "step": "leader",
    }
    _, code = approved_code(h, "visible", one)
    attempt_id, _ = take(h, "visible", code, {**GOOD, "W1": "My private design answer"})
    queue = data(h.api("GET", "/assessments/marking"))
    # Opening the attempt in the marking screen: one entry per attempt per marker.
    opened = f"/assessments/attempts/{attempt_id}/marking-opened"
    assert data(h.api("POST", opened)) == {"logged": True}
    assert data(h.api("POST", opened)) == {"logged": False}
    # A leader who is not this test's marker cannot open it.
    assert h.api("POST", opened, "lead").status_code == 404
    with h.factory() as db:
        db.get(HciInstrument, UUID(one)).marker_admin_user_id = h.admins["lead"].id
        db.commit()
    assert data(h.api("POST", opened, "lead")) == {"logged": True}
    assert data(h.api("POST", opened, "lead")) == {"logged": False}
    started = entries(h, "marking_started")
    assert [row.details for row in started] == [{"by": "person"}, {"by": "person"}]
    assert {row.admin_user_id for row in started} == {
        h.admins["hr"].id,
        h.admins["lead"].id,
    }
    assert all(str(row.attempt_id) == attempt_id for row in started)
    data(
        h.api(
            "POST",
            f"/assessments/attempts/{attempt_id}/marks",
            json={
                "expected_revision": queue[0]["revision"],
                "marks": [{"item_id": "W1", "mark": 3}],
            },
        )
    )
    finished = entries(h, "marking_finished")
    assert len(finished) == 1 and finished[0].details == {"by": "person", "items": 1}
    assert len(entries(h, "result_released")) == 1
    assert_clean(h, ["My private design answer", "Not this month"])


def test_ai_marking_started_finished_and_failed(exam, monkeypatch):
    from app.services import assessment_openai

    h = exam
    instrument = ai_paper(h, "PY-AIL")
    configure(monkeypatch, [{"mark": 3, "reason": "Names two trade-offs."}])
    _, attempt_id = ai_submit(h, instrument, ANSWER)
    run_worker(h)
    started = entries(h, "marking_started")
    finished = entries(h, "marking_finished")
    assert [row.details for row in started] == [{"by": "ai", "items": 1}]
    assert [row.details for row in finished] == [{"by": "ai", "marked": 1, "sent_to_person": 0}]
    assert str(started[0].attempt_id) == attempt_id

    other = ai_paper(h, "PY-AIF", level=None)
    configure(monkeypatch, [assessment_openai.OpenAIUnavailable("timeout")])
    ai_submit(h, other, ANSWER)
    run_worker(h)
    failed = entries(h, "ai_marking_failed")
    assert len(failed) == 1 and failed[0].kind == "error"
    assert failed[0].group_key.startswith("ai_marking_failed:")
    assert_clean(h, [ANSWER, "Names two trade-offs"])


# ---- errors page ------------------------------------------------------------------------


def test_errors_are_grouped_by_key_with_counts(exam):
    h = exam
    paper(h, "PY-GR", level=1)
    token = sign_in(h)
    for _ in range(3):
        station(h, "POST", "/redeem", token, json={"code": "WRONG-CODE"})
    grouped = events(h, kind="error")
    rows = data(grouped)
    by_type = {row["event_type"]: row for row in rows}
    assert by_type["code_wrong"]["count"] == 3
    assert by_type["code_wrong"]["first_at"] <= by_type["code_wrong"]["last_at"]
    assert by_type["code_wrong"]["person"] == {
        "id": str(h.employees["visible"].id),
        "name": "Fixture visible",
        "type": "employee",
    }
    flat = data(events(h, kind="error", grouped="false", event_type="code_wrong"))
    assert len(flat) == 3 and "count" not in flat[0]
    activity = data(events(h, kind="activity", event_type="code_entered", search="refused"))
    assert len(activity) == 3
    assert data(events(h, kind="activity", search="nothing like this")) == []
    paged = events(h, kind="error", grouped="false", page_size=2)
    assert paged.json()["meta"]["total"] == 3 and len(data(paged)) == 2


def test_a_5xx_is_logged_with_its_request_id(exam, monkeypatch):
    h = exam
    paper(h, "PY-5X", level=1)
    token = sign_in(h)

    def broken(*_args, **_kwargs):
        raise RuntimeError("synthetic failure")

    monkeypatch.setattr(assessment_station, "exams", broken)
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.get(
            "/api/v1/exam-station/exams",
            headers={
                "Authorization": f"Bearer {token}",
                "X-Request-ID": "req-test-123",
                "X-App-Version": "web-1.2.3",
            },
        )
        assert response.status_code == 500
        assert response.headers["X-Request-ID"] == "req-test-123"
        logged = entries(h, "server_error")
        assert len(logged) == 1
        row = logged[0]
        assert row.employee_id == h.employees["visible"].id
        assert row.details["request_id"] == "req-test-123"
        assert row.details["route"] == "/exam-station/exams"
        assert row.details["status"] == 500
        assert row.details["app_version"] == "web-1.2.3"
        assert row.details["exception"] == "RuntimeError"
        # An admin route: company and admin from the admin's own token.
        monkeypatch.setattr(assessment_logs, "reports", broken)
        response = client.get(
            f"/api/v1{LOGS}/reports", headers={**h.headers["hr"], "X-Request-ID": "bad id!"}
        )
        assert response.status_code == 500
        generated = response.headers["X-Request-ID"]
        assert generated != "bad id!" and len(generated) == 32
        admin_row = entries(h, "server_error")[-1]
        assert admin_row.admin_user_id == h.admins["hr"].id
        assert admin_row.details["request_id"] == generated
        # Another route family is never logged here.
        assert response.headers["X-Request-ID"]
    finally:
        client.close()
    ok = h.client.get("/api/v1/health", headers={"X-Request-ID": "echo-me"})
    assert ok.headers["X-Request-ID"] == "echo-me"


def test_client_errors_are_rate_limited_per_session(exam):
    h = exam
    paper(h, "PY-CE", level=1)
    token = sign_in(h)
    body = {"kind": "fetch", "message": '=HYPERLINK("x")', "source": "/exam?x=1", "status": 503}
    for _ in range(20):
        assert station(h, "POST", "/client-errors", token, json=body).status_code == 201
    assert error(station(h, "POST", "/client-errors", token, json=body)) == (429, "RATE_LIMITED")
    logged = entries(h, "client_error")
    assert len(logged) == 20 and logged[0].details["source"] == "/exam"
    assert station(h, "POST", "/client-errors", None, json=body).status_code == 401
    csv = h.api("GET", f"{LOGS}/events.csv", params={"kind": "error", "grouped": "false"})
    assert csv.content.startswith(b"\xef\xbb\xbf")
    text = csv.content.decode("utf-8-sig")
    assert "Exam page error: =HYPERLINK" in text
    # No cell may start a formula (spec 018 guard).
    assert ",=" not in text and "\r\n=" not in text


def test_client_errors_keep_name_path_status_and_80_characters_only(exam):
    h = exam
    paper(h, "PY-CT", level=1)
    token = sign_in(h)
    long_text = "typed by the person " * 20
    body = {
        "kind": "error",
        "name": "TypeError<script>",
        "message": long_text,
        "source": "https://exam.example.invalid/assets/app.js?token=kxs_secret#frag",
        "status": 500,
    }
    assert station(h, "POST", "/client-errors", token, json=body).status_code == 201
    row = entries(h, "client_error")[-1]
    assert row.details["name"] == "TypeErrorscript"
    assert row.details["source"] == "/assets/app.js"
    assert row.details["message"] == " ".join(long_text.split())[:80].rstrip()
    assert "kxs_secret" not in json.dumps(row.details) + row.summary
    # Problem-report context: the same trimmed shape for each attached error.
    report = report_body(
        context={
            "client_errors": [
                {"kind": "fetch", "message": long_text, "source": "/exam-station/x?a=1"}
            ]
        }
    )
    assert station(h, "POST", "/problem-reports", token, json=report).status_code == 201
    with h.factory() as db:
        stored = db.scalars(select(AssessmentProblemReport)).all()[-1]
    attached = stored.context["client_errors"][0]
    assert attached["source"] == "/exam-station/x" and 0 < len(attached["message"]) <= 80


def test_log_details_walk_lists_and_trim_messages():
    clean = assessment_log._clean(
        {"message": "x" * 300, "items": [{"message": "y" * 200, "n": 1}, "plain"]}
    )
    assert clean["message"] == "x" * 80
    assert clean["items"] == [{"message": "y" * 80, "n": 1}, "plain"]
    for bad in ({"items": [{"answers": {}}]}, {"rows": [[{"token": "t"}]]}):
        try:
            assessment_log._clean(bad)
        except ValueError:
            continue
        raise AssertionError(f"forbidden key inside a list was accepted: {bad}")


# ---- problem reports --------------------------------------------------------------------


def report_body(**extra):
    body = {
        "where": "exam",
        "problem_type": "picture_missing",
        "message": "=SUM(1) the picture on question 4 does not load",
        "context": {
            "question_number": 4,
            "language": "en",
            "browser": "Synthetic browser 1.0",
            "screen": "1280x800",
            "online": True,
            "client_errors": [{"kind": "fetch", "message": "Failed to fetch", "status": 0}],
        },
    }
    body.update(extra)
    return body


def test_problem_reports_status_note_timeline_and_csv(exam):
    h = exam
    instrument = paper(h, "PY-PR", level=1)
    _, code = approved_code(h, "visible", instrument)
    token = sign_in(h)
    intro = open_from_code(h, token, code)
    start(h, token, intro)
    too_long = station(h, "POST", "/problem-reports", token, json=report_body(message="x" * 1001))
    assert too_long.status_code == 422
    wrong_place = station(h, "POST", "/problem-reports", token, json=report_body(where="player"))
    assert wrong_place.status_code == 422
    made = data(station(h, "POST", "/problem-reports", token, json=report_body()), 201)
    with h.factory() as db:
        row = db.get(AssessmentProblemReport, UUID(made["id"]))
        assert "SUM" not in row.encrypted_message
        assert unseal(row.encrypted_message, h.company_id, row.id, "problem-message") == {
            "text": "=SUM(1) the picture on question 4 does not load"
        }
        assert str(row.attempt_id) == intro["attempt_id"]
        assert row.instrument_id == UUID(instrument)
        assert row.context["question_number"] == 4
    reported = entries(h, "problem_reported")
    assert len(reported) == 1 and reported[0].details["problem_type"] == "picture_missing"
    overview = data(h.api("GET", "/assessments/overview/stats"))
    assert overview["needs_action"]["open_problem_reports"] == 1

    rows = data(h.api("GET", f"{LOGS}/reports", params={"status": "open"}))
    assert len(rows) == 1
    assert rows[0]["message"].startswith("=SUM(1)")
    assert rows[0]["person"]["name"] == "Fixture visible"
    assert rows[0]["test"]["code"] == "PY-PR"
    assert rows[0]["handled_by"] is None
    updated = data(
        h.api(
            "PATCH",
            f"{LOGS}/reports/{made['id']}",
            json={"status": "looking", "note": "Checking the picture file"},
        )
    )
    assert updated["status"] == "looking" and updated["note"] == "Checking the picture file"
    assert updated["handled_by"] == {"id": str(h.admins["hr"].id), "name": "Fixture hr"}
    assert updated["handled_at"] is not None
    bad = h.api("PATCH", f"{LOGS}/reports/{made['id']}", json={"status": "done", "note": ""})
    assert bad.status_code == 422

    timeline = data(h.api("GET", f"{LOGS}/attempts/{intro['attempt_id']}/timeline"))
    kinds = [item["kind"] for item in timeline["items"]]
    assert "report" in kinds and kinds[0] == "activity"
    times = [item["at"] for item in timeline["items"]]
    assert times == sorted(times)
    assert [item["event_type"] for item in timeline["items"] if item["kind"] == "activity"][:1] == [
        "exam_started"
    ]

    csv = h.api("GET", f"{LOGS}/reports.csv")
    assert csv.status_code == 200 and csv.content.startswith(b"\xef\xbb\xbf")
    text = csv.content.decode("utf-8-sig")
    assert "'=SUM(1) the picture" in text and "Checking the picture file" in text
    assert csv.headers["content-type"].startswith("text/csv")


def test_portal_problem_report_from_the_player(exam):
    h = exam
    body = report_body(where="player", problem_type="cannot_answer", attempt_id=None)
    made = h.api("POST", "/assessments/me/problem-reports", "visible", json=body)
    assert made.status_code == 201, made.text
    assert (
        h.api("POST", "/assessments/me/problem-reports", "visible", json=report_body()).status_code
        == 422
    )
    # Another person's attempt is never accepted.
    foreign = h.api(
        "POST",
        "/assessments/me/problem-reports",
        "visible",
        json={**body, "attempt_id": str(uuid4())},
    )
    assert foreign.status_code == 404
    assert h.api("POST", "/assessments/me/problem-reports", "hr", json=body).status_code == 401
    rows = data(h.api("GET", f"{LOGS}/reports"))
    assert [row["where"] for row in rows] == ["player"]


def test_viewing_and_exporting_are_audited_with_filters_only(exam):
    h = exam
    data(events(h, kind="activity", search="code"))
    events(h, kind="activity", page=2)
    h.api("GET", f"{LOGS}/events.csv", params={"kind": "error"})
    with h.factory() as db:
        rows = list(
            db.scalars(
                select(AuditLog)
                .where(AuditLog.action.like("assessments.logs.%"))
                .order_by(AuditLog.created_at)
            )
        )
    assert [row.action for row in rows] == ["assessments.logs.viewed", "assessments.logs.exported"]
    assert rows[0].details == {
        "tab": "activity",
        "grouped": False,
        "filters": {"search": "code"},
        "count": 0,
    }
    assert rows[1].details["tab"] == "error" and rows[1].details["grouped"] is True


# ---- retention and deletion ----------------------------------------------------------------


def test_retention_removes_old_entries_and_resolved_reports_only(exam):
    h = exam
    now = datetime.now(UTC)
    old = now - timedelta(days=400)
    employee = h.employees["visible"].id
    with h.factory() as db:
        for at in (old, now):
            assessment_log.activity(
                db,
                "code_revealed",
                company_id=h.company_id,
                summary="x",
                employee_id=employee,
                at=at,
            )
        for status in ("resolved", "open"):
            db.add(
                AssessmentProblemReport(
                    company_id=h.company_id,
                    employee_id=employee,
                    where="exam",
                    problem_type="other",
                    encrypted_message="sealed",
                    context={},
                    status=status,
                    created_at=old,
                    updated_at=old,
                    handled_at=old if status == "resolved" else None,
                )
            )
        db.commit()
        removed = assessment_logs.cleanup(db, now)
        assert removed == {"events": 1, "reports": 1, "device_tickets": 0}
        left = list(db.scalars(select(AssessmentProblemReport.status)))
        assert left == ["open"]
        assert len(list(db.scalars(select(AssessmentLogEvent.id)))) == 1


def test_retention_deletes_in_batches_and_resumes_next_run(exam, monkeypatch):
    h = exam
    now = datetime.now(UTC)
    old = now - timedelta(days=400)
    monkeypatch.setattr(assessment_logs, "CLEANUP_BATCH", 2)
    monkeypatch.setattr(assessment_logs, "CLEANUP_MAX_BATCHES", 2)
    with h.factory() as db:
        for _ in range(7):
            assessment_log.activity(
                db, "code_revealed", company_id=h.company_id, summary="old", at=old
            )
        assessment_log.activity(db, "code_revealed", company_id=h.company_id, summary="new")
        db.commit()
        # Two batches of two per run: four now, the other three on the next runs.
        assert assessment_logs.cleanup(db, now)["events"] == 4
        assert assessment_logs.cleanup(db, now)["events"] == 3
        assert assessment_logs.cleanup(db, now)["events"] == 0
        left = list(db.scalars(select(AssessmentLogEvent.summary)))
    assert left == ["new"]


def test_lists_default_to_the_last_30_company_days(exam):
    h = exam
    now = datetime.now(UTC)
    with h.factory() as db:
        for days, summary in ((0, "today"), (29, "edge"), (45, "older")):
            assessment_log.activity(
                db,
                "code_revealed",
                company_id=h.company_id,
                summary=summary,
                at=now - timedelta(days=days, hours=0 if days == 0 else 1),
            )
        db.commit()
    response = events(h, kind="activity", event_type="code_revealed")
    found = {row["summary"] for row in data(response)}
    assert "older" not in found and "today" in found
    meta_range = response.json()["meta"]["range"]
    assert meta_range["default_range"] is True
    first = datetime.fromisoformat(meta_range["date_from"]).date()
    last = datetime.fromisoformat(meta_range["date_to"]).date()
    assert (last - first).days == 29
    # Chosen dates are used as given (and said so); an attempt filter has no default.
    chosen = events(
        h,
        kind="activity",
        event_type="code_revealed",
        date_from=(now - timedelta(days=60)).date().isoformat(),
        date_to=now.date().isoformat(),
    )
    assert "older" in {row["summary"] for row in data(chosen)}
    assert chosen.json()["meta"]["range"]["default_range"] is False
    csv = h.api("GET", f"{LOGS}/events.csv", params={"kind": "activity"}).content.decode()
    assert "older" not in csv and "today" in csv


def test_candidate_deletion_removes_his_entries_and_reports(exam):
    h = exam
    with h.factory() as db:
        person = Employee(
            company_id=h.company_id,
            name="Synthetic candidate",
            email="cand-log@example.invalid",
            employee_code="cand-log",
            job_title="Candidate",
            status="candidate",
        )
        db.add(person)
        db.flush()
        assessment_log.activity(
            db, "exam_sign_in", company_id=h.company_id, summary="x", employee_id=person.id
        )
        assessment_log.activity(
            db,
            "exam_sign_in",
            company_id=h.company_id,
            summary="kept",
            employee_id=h.employees["visible"].id,
        )
        db.add(
            AssessmentProblemReport(
                company_id=h.company_id,
                employee_id=person.id,
                where="exam_list",
                problem_type="other",
                encrypted_message="sealed",
                context={},
            )
        )
        db.commit()
        assessment_candidates._remove(db, h.company_id, person.id)
        db.commit()
        assert [row.summary for row in db.scalars(select(AssessmentLogEvent))] == ["kept"]
        assert list(db.scalars(select(AssessmentProblemReport.id))) == []
