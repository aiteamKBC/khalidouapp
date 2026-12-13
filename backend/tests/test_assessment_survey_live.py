# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Owner request of 13 Dec 2026, part A: live staff-survey results and "Close survey now".

Written by agent A from the contract (specs/014-candidate-assessments/
assignments-contract.md section 2); not run in this change. Synthetic data only.

Expected values by hand (same answers as test_assessment_survey):
- FIRST -> JS Orientation 7.3, SECOND -> 10.0, company mean 8.65.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.assessments import survey_anonymity
from app.models import AuditLog, TaskNotification
from app.models.assessments import (
    AssessmentSurveyParticipation,
    AssessmentSurveyReading,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.services import assessment_survey
from app.services.hci_delivery import utc
from test_assessment_survey import (  # noqa: F401
    FIRST,
    SECOND,
    T,
    admin,
    answer,
    enabled,
    h,
    me,
    open_survey,
    tick,
    window,
)
from test_hci_foundation import data, hci_api  # noqa: F401


def counts(h):
    with h.factory() as db:
        return (
            db.scalar(select(func.count()).select_from(AssessmentSurveyParticipation)),
            db.scalar(select(func.count()).select_from(AssessmentSurveyResponse)),
        )


# ---- submit: two transactions, never a flag without an answer --------------------


def test_a_failed_response_removes_the_flag_and_the_employee_can_retry(h, monkeypatch):
    open_survey(h, monkeypatch)
    real = assessment_survey.AssessmentSurveyResponse

    def broken(**values):
        # NOT NULL violation: the response commit fails after the flag committed.
        return real(**{**values, "encrypted_answers": None})

    monkeypatch.setattr(assessment_survey, "AssessmentSurveyResponse", broken)
    failed = answer(h, FIRST, status=503)
    assert failed.json()["error"]["code"] == "SURVEY_NOT_SAVED"
    assert counts(h) == (0, 0)  # neither a flag without an answer nor the reverse
    assert data(me(h, "GET", "/open"))["survey"]["answered"] is False
    monkeypatch.setattr(assessment_survey, "AssessmentSurveyResponse", real)
    answer(h, FIRST)
    assert counts(h) == (1, 1)
    assert answer(h, FIRST, status=409).json()["error"]["code"] == "SURVEY_ALREADY_ANSWERED"
    assert counts(h) == (1, 1)


def test_flag_and_response_are_committed_in_separate_transactions(h, monkeypatch):
    """Step 1 commits the flag alone; step 2 commits the response alone, afterwards."""
    open_survey(h, monkeypatch)
    survey_rows = {"AssessmentSurveyParticipation", "AssessmentSurveyResponse"}
    commits = []
    real_commit = Session.commit

    def spy(self):
        written = sorted(
            type(row).__name__ for row in self.new if type(row).__name__ in survey_rows
        )
        if written:
            commits.append(written)
        return real_commit(self)

    monkeypatch.setattr(Session, "commit", spy)
    answer(h, FIRST)
    assert commits == [["AssessmentSurveyParticipation"], ["AssessmentSurveyResponse"]]
    assert counts(h) == (1, 1)


def test_rows_share_no_id_and_carry_no_time(h, monkeypatch):
    open_survey(h, monkeypatch)
    answer(h, FIRST)
    with h.factory() as db:
        flag = db.scalar(select(AssessmentSurveyParticipation))
        response = db.scalar(select(AssessmentSurveyResponse))
        assert flag.id != response.id
        assert set(AssessmentSurveyResponse.__table__.c.keys()) == (
            survey_anonymity.RESPONSE_COLUMNS
        )
        assert set(AssessmentSurveyParticipation.__table__.c.keys()) == (
            survey_anonymity.PARTICIPATION_COLUMNS
        )


# ---- insights: open by default, counts, not before opening --------------------------


def test_default_insights_window_is_the_open_one(h, monkeypatch):
    open_survey(h, monkeypatch)
    current = window(h)
    empty = data(admin(h, "GET", "/assessments/survey/insights"))
    # Open with no answer yet: real zero counts and no invented figures.
    assert empty["window_id"] == str(current.id) and empty["status"] == "open"
    assert empty["response_count"] == 0 and empty["participation_count"] == 0
    assert empty["eligible_count"] == 2
    assert empty["company"] == {"response_count": 0, "dimensions": {}}
    assert empty["dimension_labels"] == [] and empty["teams"] == []


def test_a_window_that_has_not_opened_has_no_insights(h, monkeypatch):
    open_survey(h, monkeypatch)
    with h.factory() as db:
        upcoming = db.scalar(
            select(AssessmentSurveyWindow.id).where(AssessmentSurveyWindow.status == "scheduled")
        )
    response = admin(h, "GET", f"/assessments/survey/insights?window_id={upcoming}")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "SURVEY_NOT_STARTED"


def test_before_any_window_insights_are_not_found(h, monkeypatch):
    response = admin(h, "GET", "/assessments/survey/insights")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "SURVEY_NOT_FOUND"


# ---- HR "Close survey now" ------------------------------------------------------------


def test_hr_closes_the_survey_now_with_confirmation(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    path = f"/assessments/survey/windows/{current.id}/close"
    assert admin(h, "POST", path, json={}).status_code == 422
    assert admin(h, "POST", path, json={"confirm": False}).status_code == 422
    assert admin(h, "POST", path, "lead", json={"confirm": True}).status_code == 403
    clock.value = T + timedelta(hours=1)
    closed = data(admin(h, "POST", path, "hr", json={"confirm": True}))
    assert closed["status"] == "closed"
    assert closed["closes_at"] == clock.value.isoformat()
    assert (closed["participation_count"], closed["response_count"]) == (1, 1)
    with h.factory() as db:
        row = db.get(AssessmentSurveyWindow, current.id)
        assert row.status == "closed" and utc(row.closes_at) == clock.value
        audit = db.scalar(
            select(AuditLog).where(AuditLog.action == "assessment_survey_closed_early")
        )
        assert audit.admin_user_id == h.admins["hr"].id
        assert audit.details["participation_count"] == 1
        assert audit.details["scheduled_close"] == datetime(2030, 3, 17, 9, tzinfo=UTC).isoformat()
        # Counts only: nobody's identity in the audit row.
        for employee in h.employees.values():
            assert str(employee.id) not in str(audit.details)
        readings = db.scalars(select(AssessmentSurveyReading)).all()
        assert [(r.state, r.trigger, r.window_id) for r in readings] == [
            ("queued", "close", current.id)
        ]
    again = admin(h, "POST", path, json={"confirm": True})
    assert again.status_code == 409 and again.json()["error"]["code"] == "SURVEY_NOT_OPEN"
    # Nobody can answer any more; insights stay available.
    late = answer(h, SECOND, key="hidden", status=404)
    assert late.json()["error"]["code"] == "SURVEY_CLOSED"
    insights = data(admin(h, "GET", f"/assessments/survey/insights?window_id={current.id}"))
    assert insights["status"] == "closed" and insights["response_count"] == 1


def test_the_job_closing_a_window_queues_one_closing_reading(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    answer(h, FIRST)
    clock.value = datetime(2030, 3, 17, 9, 1, tzinfo=UTC)
    assert tick(h, clock.value)["closed"] == 1
    assert tick(h, clock.value)["closed"] == 0
    with h.factory() as db:
        assert [
            (row.trigger, row.state) for row in db.scalars(select(AssessmentSurveyReading))
        ] == [("close", "queued")]


# ---- notifications agree with the notice ------------------------------------------


def test_open_and_reminder_notifications_say_results_are_seen_at_once(h, monkeypatch):
    open_survey(h, monkeypatch)
    current = window(h)
    data(admin(h, "POST", f"/assessments/survey/windows/{current.id}/remind"))
    with h.factory() as db:
        bodies = db.scalars(
            select(TaskNotification.message).where(
                TaskNotification.notification_type.in_(
                    ["assessment.survey_open", "assessment.survey_reminder"]
                )
            )
        ).all()
    assert bodies
    for body in bodies:
        assert "No name or employee ID is stored with your answers." in body
        assert "as soon as you submit" in body
        assert "may be recognisable" in body
        assert "never" not in body.lower() and "anonymous" not in body.lower()
