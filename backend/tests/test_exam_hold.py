# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 022 agent X: exam hold for the tracker's idle alert, tracker focus
events and tracker-window exits (contracts.md section 2, "Exam hold").

Expected values from the contract: hold active while an exam attempt is in
progress and now < deadline + 5 minutes; an exit overlapping a tracker window
is stored with ``tracker_window`` and never counted (so it never forces a
submit).
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.domain.assessments import exam_exits as exit_rules
from app.models.assessments import AssessmentExamExit, AssessmentTrackerFocusEvent
from app.models.hci_content import HciInstrument
from app.services import assessment_ai_marking, assessment_exam_hold, assessment_exams
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import (
    answer_sheet,
    assign_direct,
    open_from_code,
    reveal_code,
    sign_in,
    station,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from test_own_device_exams import make_device

REAL = datetime.now(UTC)


@pytest.fixture(autouse=True)
def no_marking(monkeypatch):
    # A fresh clock per test: one taken at import goes stale behind slow files.
    global REAL
    REAL = datetime.now(UTC)
    monkeypatch.setattr(assessment_ai_marking, "after_submit", lambda *args: None)


def clock(monkeypatch, minutes):
    monkeypatch.setattr(assessment_exams, "now", lambda: REAL + timedelta(minutes=minutes))


def started(h, limit=None):
    """An exam (30 minutes) started at REAL by the visible employee: (token, attempt)."""
    instrument_id = paper(h, f"EH{uuid4().hex[:4].upper()}")
    if limit is not None:
        with h.factory() as db:
            db.get(HciInstrument, UUID(instrument_id)).exam_exit_limit = limit
            db.commit()
    request = assign_direct(h, "visible", instrument_id)
    code = data(reveal_code(h, "visible"))["code"]
    token = sign_in(h)
    intro = open_from_code(h, token, code, request["id"])
    body = {"language": "en", "expected_revision": intro["revision"]}
    if limit is not None:
        body["exit_rule_acknowledged"] = True
    attempt = data(station(h, "POST", "/attempt/start", token, json=body))
    return token, attempt


def hold(h, headers):
    return data(h.client.get("/api/v1/agent/exam-hold", headers=headers))


def focus(h, headers, shown, hidden=None, kind="idle_alert", cid=None):
    body = {
        "client_event_id": cid or uuid4().hex,
        "kind": kind,
        "shown_at": shown.isoformat(),
        "hidden_at": hidden.isoformat() if hidden else None,
    }
    return h.client.post("/api/v1/agent/focus-events", headers=headers, json=body)


def send_exit(h, token, left, seconds):
    return data(
        station(
            h,
            "POST",
            "/attempt/exits",
            token,
            json={
                "client_exit_id": uuid4().hex,
                "left_at": left.isoformat(),
                "returned_at": (left + timedelta(seconds=seconds)).isoformat(),
            },
        )
    )


def test_hold_follows_the_running_exam_until_deadline_plus_grace(exam, monkeypatch):
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    assert hold(h, headers)["active"] is False
    with h.factory() as db:
        assert not assessment_exam_hold.has_exam_in_progress(
            db, h.company_id, h.employees["visible"].id
        )
    _token, attempt = started(h)
    state = hold(h, headers)
    deadline = datetime.fromisoformat(attempt["deadline"])
    assert state["active"] is True and state["attempt_id"] == attempt["attempt_id"]
    assert datetime.fromisoformat(state["hold_until"]) == deadline + timedelta(minutes=5)
    # The heartbeat flag is on while an exam attempt is in progress.
    with h.factory() as db:
        assert assessment_exam_hold.has_exam_in_progress(
            db, h.company_id, h.employees["visible"].id
        )
        assert not assessment_exam_hold.has_exam_in_progress(
            db, h.company_id, h.employees["hidden"].id
        )
    # Still held after the deadline, within the 5 minutes of grace...
    clock(monkeypatch, 34)
    assert hold(h, headers)["active"] is True
    # ...and over once they have passed.
    clock(monkeypatch, 36)
    over = hold(h, headers)
    assert over == {
        "active": False,
        "hold_until": None,
        "attempt_id": None,
        "server_time": over["server_time"],
    }
    # Another employee's tracker is never held by his exam.
    clock(monkeypatch, 1)
    _, other = make_device(h, "hidden")
    assert hold(h, other)["active"] is False


def test_heartbeat_carries_the_exam_hold_flag_beside_capture_pause():
    from app.api.v1 import agent

    source = open(agent.__file__, encoding="utf8").read()
    pause = source.index('"capture_pause_check": assessment_survey.pause_needs_device(')
    flag = source.index('"exam_hold_check": assessment_exam_hold.has_exam_in_progress(')
    assert 0 < flag - pause < 400


def test_focus_events_are_upserted_by_client_id(exam, monkeypatch):
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    started(h)
    clock(monkeypatch, 2)
    shown = REAL + timedelta(minutes=2)
    first = data(focus(h, headers, shown, cid="evt-1"))
    assert first["hidden_at"] is None
    second = data(focus(h, headers, shown, shown + timedelta(seconds=20), cid="evt-1"))
    assert second["id"] == first["id"] and second["hidden_at"] is not None
    assert focus(h, headers, shown, kind="something").status_code == 422
    with h.factory() as db:
        assert len(db.scalars(select(AssessmentTrackerFocusEvent)).all()) == 1


def test_an_exit_during_a_tracker_window_is_stored_but_never_counted(exam, monkeypatch):
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    token, attempt = started(h, limit=1)
    # The tracker showed its idle alert from minute 2 for 30 seconds and
    # reported it live.
    clock(monkeypatch, 2)
    shown = REAL + timedelta(minutes=2)
    assert data(focus(h, headers, shown, shown + timedelta(seconds=30)))["accepted"] is True
    clock(monkeypatch, 10)
    # An exit of 8 s inside it: stored, not counted, no forced submit at limit 1.
    inside = send_exit(h, token, shown + timedelta(seconds=5), 8)
    assert inside["counted"] is False and inside["used"] == 0 and inside["forced"] is False
    # An exit at minute 5 (no tracker window) counts and, at limit 1, submits.
    outside = send_exit(h, token, REAL + timedelta(minutes=5), 8)
    assert outside["counted"] is True and outside["forced"] is True
    with h.factory() as db:
        rows = db.scalars(select(AssessmentExamExit).order_by(AssessmentExamExit.left_at)).all()
        assert [(row.tracker_window, row.counted) for row in rows] == [(True, False), (False, True)]
    sheet = answer_sheet(h, attempt["attempt_id"])
    exits = sheet["exit_log"]["exits"]
    assert [(row["tracker_window"], row["counted"]) for row in exits] == [
        (True, False),
        (False, True),
    ]


def test_an_open_tracker_window_counts_as_open_for_at_most_thirty_minutes():
    shown = datetime(2027, 1, 10, 9, 0, tzinfo=UTC)
    now = shown + timedelta(hours=2)
    minute = timedelta(minutes=1)
    # Never hidden: open until now, but no longer than 30 minutes.
    assert exit_rules.overlaps_focus_event(
        shown + 20 * minute, shown + 21 * minute, shown, None, now
    )
    assert not exit_rules.overlaps_focus_event(
        shown + 40 * minute, shown + 41 * minute, shown, None, now
    )
    # Hidden: only its own span (with a 5 s margin for the clocks).
    hidden = shown + minute
    assert exit_rules.overlaps_focus_event(
        hidden + timedelta(seconds=4), hidden + 9 * minute, shown, hidden, now
    )
    assert not exit_rules.overlaps_focus_event(
        hidden + timedelta(seconds=6), hidden + 9 * minute, shown, hidden, now
    )
    # An exit that ends before the window opens does not overlap.
    assert not exit_rules.overlaps_focus_event(
        shown - 2 * minute, shown - minute, shown, hidden, now
    )


def test_late_or_out_of_exam_focus_reports_cannot_hide_an_exit(exam, monkeypatch):
    """R08: only a live report during a running exam can make an exit uncounted."""
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    # No exam running yet: refused.
    assert data(focus(h, headers, REAL, REAL + timedelta(seconds=30)))["accepted"] is False
    token, _ = started(h, limit=1)
    clock(monkeypatch, 10)
    # Reported 8 minutes after it was "shown": refused.
    late = REAL + timedelta(minutes=2)
    assert data(focus(h, headers, late, late + timedelta(seconds=30)))["accepted"] is False
    # Dated in the future: refused.
    ahead = REAL + timedelta(minutes=15)
    assert data(focus(h, headers, ahead, ahead + timedelta(seconds=30)))["accepted"] is False
    with h.factory() as db:
        assert db.scalars(select(AssessmentTrackerFocusEvent)).all() == []
    exit_row = send_exit(h, token, late + timedelta(seconds=5), 8)
    assert exit_row["counted"] is True and exit_row["forced"] is True


# ---- review fixes H1 / H2 --------------------------------------------------------------


def focus_sent(h, headers, shown, hidden=None, sent=None, cid=None):
    body = {
        "client_event_id": cid or uuid4().hex,
        "kind": "idle_alert",
        "shown_at": shown.isoformat(),
        "hidden_at": hidden.isoformat() if hidden else None,
        "sent_at": sent.isoformat() if sent else None,
    }
    return data(h.client.post("/api/v1/agent/focus-events", headers=headers, json=body))


def stored(cid):
    def read(h):
        with h.factory() as db:
            return db.scalar(
                select(AssessmentTrackerFocusEvent).where(
                    AssessmentTrackerFocusEvent.client_event_id == cid
                )
            )

    return read


def test_sent_at_moves_times_by_at_most_sixty_seconds(exam, monkeypatch):
    """H1: a sent_at that would make an old window look live is ignored."""
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    started(h)
    clock(monkeypatch, 20)
    now = REAL + timedelta(minutes=20)
    old = now - timedelta(minutes=15)
    # Shown 15 minutes ago, "sent" then: the 15-minute shift is ignored, so
    # the raw time is too old and the report is refused.
    assert focus_sent(h, headers, old, sent=old)["accepted"] is False
    # A tracker clock 40 s behind: the shift is applied.
    behind = now - timedelta(seconds=40)
    row = focus_sent(h, headers, behind - timedelta(seconds=5), sent=behind, cid="skew")
    assert row["accepted"] is True
    assert abs(datetime.fromisoformat(row["shown_at"]) - (now - timedelta(seconds=5))) < timedelta(
        seconds=1
    )


def test_hidden_is_clamped_to_now_and_thirty_minutes(exam, monkeypatch):
    """H1: hidden_at never later than the server clock + 5 s, never more than
    30 minutes after shown, on insert and on update."""
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    started(h)
    clock(monkeypatch, 2)
    now = REAL + timedelta(minutes=2)
    row = focus_sent(h, headers, now, now + timedelta(hours=3), cid="far")
    assert datetime.fromisoformat(row["hidden_at"]) == now + exit_rules.FOCUS_MARGIN
    # Update path: shown now, closed "in two hours" a minute later.
    first = focus_sent(h, headers, now, cid="upd")
    assert first["hidden_at"] is None
    clock(monkeypatch, 3)
    later = REAL + timedelta(minutes=3)
    closed = focus_sent(h, headers, now, later + timedelta(hours=2), cid="upd")
    assert datetime.fromisoformat(closed["hidden_at"]) == later + exit_rules.FOCUS_MARGIN
    # The domain cap: a stored hidden time beyond 30 minutes never counts past it.
    shown = datetime(2027, 1, 10, 9, 0, tzinfo=UTC)
    hidden = shown + timedelta(hours=3)
    assert exit_rules.focus_event_end(shown, hidden, shown + timedelta(hours=5)) == shown + (
        exit_rules.OPEN_FOCUS_EVENT_MAX
    )
    assert not exit_rules.overlaps_focus_event(
        shown + timedelta(minutes=40), shown + timedelta(minutes=41), shown, hidden, hidden
    )


def test_a_closed_or_stale_event_is_never_updated(exam, monkeypatch):
    """H1: once hidden_at is set it is final; an open event can be closed
    only within 32 minutes (30 min open limit + 2 min live delay)."""
    h = exam
    _, headers = make_device(h)
    clock(monkeypatch, 0)
    started(h)
    clock(monkeypatch, 1)
    shown = REAL + timedelta(minutes=1)
    focus_sent(h, headers, shown, shown + timedelta(seconds=3), cid="once")
    again = focus_sent(h, headers, shown, shown + timedelta(seconds=50), cid="once")
    assert again["accepted"] is False
    assert core_utc(stored("once")(h).hidden_at) == shown + timedelta(seconds=3)
    focus_sent(h, headers, shown, cid="stale")
    clock(monkeypatch, 34)
    late = focus_sent(h, headers, shown, REAL + timedelta(minutes=34), cid="stale")
    assert late["accepted"] is False
    assert stored("stale")(h).hidden_at is None


def core_utc(value):
    return assessment_exams.utc(value)


def test_only_the_tracking_computer_excuses_an_exit(exam, monkeypatch):
    """H2: in a code session only the employee's assigned computer's windows
    count; another install of his (or another person's) does not."""
    h = exam
    # The exam device HR chose and a second install of his.
    assigned_id, assigned_headers = make_device(h, seen_minutes_ago=1)
    _, other_headers = make_device(h, seen_minutes_ago=600)
    marked = h.client.post(f"/api/v1/devices/{assigned_id}/exam-device", headers=h.headers["hr"])
    assert marked.status_code == 200, marked.text
    clock(monkeypatch, 0)
    token, _ = started(h, limit=3)
    clock(monkeypatch, 2)
    shown = REAL + timedelta(minutes=2)
    assert focus_sent(h, other_headers, shown, shown + timedelta(seconds=30))["accepted"] is True
    clock(monkeypatch, 10)
    outside = send_exit(h, token, shown + timedelta(seconds=5), 8)
    assert outside["counted"] is True
    clock(monkeypatch, 12)
    shown = REAL + timedelta(minutes=12)
    focus_sent(h, assigned_headers, shown, shown + timedelta(seconds=30))
    clock(monkeypatch, 14)
    inside = send_exit(h, token, shown + timedelta(seconds=5), 8)
    assert inside["counted"] is False
