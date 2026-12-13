# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 013 review fixes: survey holding table, pause cap, device confirmation.

Written by the lead; not run in this change (the owner runs the suites).
"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.orm import undefer

from app.core.config import settings
from app.core.hci_private import unseal
from app.domain.assessments import open_schedule
from app.models import Device
from app.models.assessments import (
    AssessmentCapturePause,
    AssessmentCapturePauseUsage,
    AssessmentSurveyParticipation,
    AssessmentSurveyPendingResponse,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.services import assessment_survey
from test_assessment_survey import (  # noqa: F401
    FIRST,
    SECOND,
    T,
    Clock,
    admin,
    agent_state,
    answer,
    device_headers,
    enabled,
    h,
    me,
    open_survey,
    tick,
    window,
)
from test_hci_foundation import data, hci_api  # noqa: F401


def pause(h, reason="survey", key="visible"):
    return me(h, "POST", "/capture-pause", key=key, json={"reason": reason})


def status(h, reason="survey", key="visible"):
    return data(me(h, "GET", f"/capture-pause?reason={reason}", key=key))


def seen_now(h, key, when):
    """Mark his synthetic desktop as seen at ``when`` (it could be capturing)."""
    with h.factory() as db:
        db.execute(
            update(Device)
            .where(Device.employee_id == h.employees[key].id)
            .values(last_seen_at=when)
        )
        db.commit()


# ---- pure grant rule -------------------------------------------------------------


def test_pause_grant_charges_only_new_cover_and_stops_at_the_cap():
    now = datetime(2030, 3, 12, 12, tzinfo=UTC)
    # First pause: 120 s.
    assert open_schedule.pause_grant(now, None, 0, 1800) == (now + timedelta(seconds=120), 120)
    # Renew after 60 s: only the extra 60 s is charged.
    later = now + timedelta(seconds=60)
    assert open_schedule.pause_grant(later, now + timedelta(seconds=120), 120, 1800) == (
        later + timedelta(seconds=120),
        60,
    )
    # Near the cap: cut to what is left.
    assert open_schedule.pause_grant(now, None, 1750, 1800) == (now + timedelta(seconds=50), 50)
    # Used up and nothing covered any more: refused.
    assert open_schedule.pause_grant(now, now - timedelta(seconds=1), 1800, 1800) is None
    # Used up but still covered: no extension, no charge.
    covered = now + timedelta(seconds=30)
    assert open_schedule.pause_grant(now, covered, 1800, 1800) == (covered, 0)
    with pytest.raises(ValueError):
        open_schedule.pause_grant(datetime(2030, 3, 12, 12), None, 0, 1800)


# ---- cap on the server -------------------------------------------------------------


def test_cumulative_pause_is_capped_per_window_and_renewals_past_it_are_refused(
    h, monkeypatch
):
    monkeypatch.setattr(settings, "assessment_capture_pause_cap_minutes", 5)
    clock = open_survey(h, monkeypatch)
    clock.value = T
    first = data(pause(h))
    assert first["cap_seconds"] == 300 and first["remaining_seconds"] == 180
    # Renew every 60 s: 120 + 60 + 60 + 60 = 300 s granted after three renewals.
    for step in (1, 2, 3):
        clock.value = T + timedelta(seconds=60 * step)
        renewed = data(pause(h))
    assert renewed["remaining_seconds"] == 0
    assert renewed["paused_until"] == (T + timedelta(seconds=300)).isoformat()
    # Still covered: a renewal neither extends nor fails.
    clock.value = T + timedelta(seconds=240)
    assert data(pause(h))["paused_until"] == (T + timedelta(seconds=300)).isoformat()
    # Cover ended and the cap is used: refused, and the desktop is not paused.
    clock.value = T + timedelta(seconds=301)
    refused = pause(h)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "CAPTURE_PAUSE_LIMIT"
    with h.factory() as db:
        usage = db.scalar(select(AssessmentCapturePauseUsage))
        assert usage.granted_seconds == 300 and usage.scope_id == window(h).id
    # Another employee has his own allowance.
    assert pause(h, key="hidden").status_code == 200


def test_stopping_gives_back_the_unused_part(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    clock.value = T
    data(pause(h))
    clock.value = T + timedelta(seconds=30)
    assert me(h, "DELETE", "/capture-pause").status_code == 204
    with h.factory() as db:
        usage = db.scalar(select(AssessmentCapturePauseUsage))
        assert usage.granted_seconds == 30
        assert db.scalar(select(func.count()).select_from(AssessmentCapturePause)) == 0


def test_hr_sees_paused_minutes_as_a_window_total_only(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    clock.value = T
    data(pause(h))
    data(pause(h, key="hidden"))
    windows = data(admin(h, "GET", "/assessments/survey/windows"))
    row = next(item for item in windows if item["status"] == "open")
    assert row["paused_minutes"] == 4  # 120 s + 120 s
    text = admin(h, "GET", "/assessments/survey/windows").text
    for key in ("visible", "hidden"):
        assert str(h.employees[key].id) not in text
    participation = data(admin(h, "GET", f"/assessments/survey/windows/{row['id']}/participation"))
    assert participation["paused_minutes"] == 4


# ---- questions wait for the desktop ----------------------------------------------


def test_questions_wait_until_his_recently_seen_desktop_confirms(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    clock.value = T
    headers = device_headers(h, "visible")
    seen_now(h, "visible", T - timedelta(seconds=10))
    started = data(pause(h))
    assert started["capture_confirmed"] is False
    assert status(h)["capture_confirmed"] is False
    # The heartbeat hint is the server side of "poll now"; the fetch confirms.
    with h.factory() as db:
        employee = h.employees["visible"]
        assert assessment_survey.pause_needs_device(db, employee.company_id, employee.id)
    assert agent_state(h, headers)["paused"] is True
    assert status(h)["capture_confirmed"] is True
    with h.factory() as db:
        assert not assessment_survey.pause_needs_device(db, employee.company_id, employee.id)
    # A renewal keeps the confirmation (the pause never lapsed).
    clock.value = T + timedelta(seconds=60)
    assert data(pause(h))["capture_confirmed"] is True
    # After a lapse the new pause must be confirmed again.
    clock.value = T + timedelta(seconds=200)
    seen_now(h, "visible", clock.value)
    assert data(pause(h))["capture_confirmed"] is False


def test_no_capturing_desktop_means_no_wait(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    clock.value = T
    device_headers(h, "visible")
    # Seen long ago (or never): it cannot be taking screenshots now.
    seen_now(h, "visible", T - timedelta(hours=2))
    assert data(pause(h))["capture_confirmed"] is True


def test_heartbeat_carries_the_poll_hint_only_with_the_feature_on(h, monkeypatch):
    # The heartbeat route adds capture_pause_check only when ASSESSMENTS_ENABLED.
    from app.api.v1 import agent

    source = open(agent.__file__, encoding="utf8").read()
    assert '"capture_pause_check": assessment_survey.pause_needs_device(' in source
    assert "if settings.assessments_enabled:" in source


# ---- holding table ---------------------------------------------------------------------


def test_answers_wait_while_open_and_move_reshuffled_under_new_ids_on_close(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST)
    answer(h, SECOND, key="hidden")
    current = window(h)
    with h.factory() as db:
        held = {
            row.id: unseal(
                row.encrypted_answers, row.company_id, row.id, assessment_survey.SEALED_PURPOSE
            )
            for row in db.scalars(
                select(AssessmentSurveyPendingResponse).options(
                    undefer(AssessmentSurveyPendingResponse.encrypted_answers)
                )
            )
        }
        assert len(held) == 2
        assert db.scalar(select(func.count()).select_from(AssessmentSurveyResponse)) == 0
    # HR's count includes waiting answers.
    listed = data(admin(h, "GET", "/assessments/survey/windows"))
    assert next(row for row in listed if row["id"] == str(current.id))["response_count"] == 2
    clock.value = datetime(2030, 3, 17, 9, 1, tzinfo=UTC)
    result = tick(h, clock.value)
    assert result["closed"] == 1 and result["moved"] == 2
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentSurveyPendingResponse)) == 0
        stored = list(
            db.scalars(
                select(AssessmentSurveyResponse).options(
                    undefer(AssessmentSurveyResponse.encrypted_answers)
                )
            )
        )
        assert len(stored) == 2
        assert not {row.id for row in stored} & set(held)  # new ids
        moved = [
            unseal(row.encrypted_answers, row.company_id, row.id, assessment_survey.SEALED_PURPOSE)
            for row in stored
        ]
        key = lambda value: repr(sorted(value["answers"].items()))  # noqa: E731
        assert sorted(map(key, moved)) == sorted(map(key, held.values()))
        # Participation flags are untouched.
        assert db.scalar(select(func.count()).select_from(AssessmentSurveyParticipation)) == 2


def test_a_window_closed_outside_the_job_is_moved_before_insights(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    with h.factory() as db:
        db.execute(
            update(AssessmentSurveyWindow)
            .where(AssessmentSurveyWindow.id == current.id)
            .values(status="closed", closes_at=T - timedelta(minutes=1))
        )
        db.commit()
    clock.value = T + timedelta(minutes=1)
    insights = data(admin(h, "GET", f"/assessments/survey/insights?window_id={current.id}"))
    assert insights["company"]["response_count"] == 1
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentSurveyPendingResponse)) == 0


def test_tick_sweeps_closed_windows_with_waiting_answers(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    with h.factory() as db:
        db.execute(
            update(AssessmentSurveyWindow)
            .where(AssessmentSurveyWindow.id == current.id)
            .values(status="closed")
        )
        db.commit()
    assert tick(h, clock.value)["moved"] == 1


def test_no_answer_is_accepted_once_the_window_is_closed(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    clock.value = datetime(2030, 3, 17, 9, 1, tzinfo=UTC)
    closed = me(h, "POST", "/survey/current/responses", json={"answers": {"JS": FIRST}})
    assert closed.status_code == 404
    assert closed.json()["error"]["code"] == "SURVEY_CLOSED"


def test_holding_table_has_the_same_anonymous_shape():
    from app.database.base import Base

    pending = set(Base.metadata.tables["assessment_survey_pending_responses"].c.keys())
    responses = set(Base.metadata.tables["assessment_survey_responses"].c.keys())
    assert pending == responses
    assert not pending & {"employee_id", "created_at", "updated_at", "device_id", "ip"}
