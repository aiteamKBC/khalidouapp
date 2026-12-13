"""Spec 013 staff survey, participation flag, live insights and screenshot pause.

Synthetic data only. Expected values are worked by hand from spec.md:
- JS answers {Q1: 6, Q2: 7, Q3: 8, Q4: 3 (reversed -> 8)} -> (6+7+8+8)/4 = 7.25 -> 7.3
- JS answers {Q1: 10, Q2: 10, Q3: 10, Q4: 1 (reversed -> 10)} -> 10.0
- company mean of 7.3 and 10.0 = 8.65; no minimum group size, so one response shows.
Owner decision 13 Dec 2026: insights are live (also while the window is open).
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import undefer

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import source
from app.core.config import settings
from app.core.security import create_device_token, create_jwt_token, hash_token
from app.database.base import Base
from app.domain.assessments import survey_anonymity
from app.models import AuditLog, Device, DeviceToken, EmailDelivery, TaskNotification, Team
from app.models.assessments import (
    AssessmentCapturePause,
    AssessmentSurveyParticipation,
    AssessmentSurveyResponse,
    AssessmentSurveyWindow,
)
from app.services import assessment_survey
from app.services.hci_delivery import utc

# Inside the March 2030 window (10 March 09:00 London = 09:00 UTC, for 7 days).
T = datetime(2030, 3, 12, 12, 0, tzinfo=UTC)
FIRST = {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3}
SECOND = {"Q1": 10, "Q2": 10, "Q3": 10, "Q4": 1}


@pytest.fixture()
def h(hci_api):  # noqa: F811 - the shared HCI fixture
    return hci_api


@pytest.fixture(autouse=True)
def enabled(monkeypatch):
    monkeypatch.setattr(settings, "assessments_enabled", True)
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)


class Clock:
    def __init__(self, monkeypatch, value=T):
        self.value = value
        monkeypatch.setattr(assessment_survey, "now", lambda: self.value)


def employee_headers(h, key="visible"):
    token = create_jwt_token(
        subject=h.employees[key].id,
        company_id=h.employees[key].company_id,
        token_type="employee_access",
        expires_delta=timedelta(minutes=30),
    )
    return {"Authorization": f"Bearer {token}"}


def admin(h, method, path, actor="owner", **kwargs):
    return h.client.request(method, "/api/v1" + path, headers=h.headers[actor], **kwargs)


def me(h, method, path, key="visible", **kwargs):
    return h.client.request(
        method,
        "/api/v1/employee-portal/assessments" + path,
        headers=employee_headers(h, key),
        **kwargs,
    )


def device_headers(h, key="visible"):
    employee = h.employees[key]
    with h.factory() as db:
        device = Device(
            company_id=employee.company_id,
            employee_id=employee.id,
            device_name=f"Synthetic {key} desktop",
            installation_id=str(uuid4()),
            operating_system="Windows",
            agent_version="test",
            status="active",
        )
        db.add(device)
        db.flush()
        token = create_device_token(
            device_id=device.id, employee_id=employee.id, company_id=employee.company_id
        )
        db.add(
            DeviceToken(
                company_id=employee.company_id,
                device_id=device.id,
                token_hash=hash_token(token),
                issued_at=datetime.now(UTC),
            )
        )
        db.commit()
    return {"Authorization": f"Bearer {token}"}


def agent_state(h, headers):
    return data(h.client.get("/api/v1/agent/capture-pause", headers=headers))


def survey_sources(h):
    js = source(h, code="JS", module="M4", classification="anonymous")
    pu = source(h, code="PU", module="M4", classification="anonymous")
    return [js["instrument_id"], pu["instrument_id"]]


def tick(h, when=T):
    with h.factory() as db:
        result = assessment_survey.tick(db, h.company_id, when)
        db.commit()
    return result


def open_survey(h, monkeypatch, notice=None):
    clock = Clock(monkeypatch)
    body = {
        "enabled": True,
        "notice_text": notice or survey_anonymity.SURVEY_NOTICE_DEFAULT,
        "instrument_ids": survey_sources(h),
    }
    saved = data(admin(h, "PUT", "/assessments/schedule/survey", json=body))
    assert saved["enabled"] is True and saved["next_window"]["period"] == "2030-03"
    assert [row["instrument_code"] for row in saved["instruments"]] == ["JS", "PU"]
    assert tick(h)["opened"] == 1
    return clock


def window(h):
    with h.factory() as db:
        return db.scalar(
            select(AssessmentSurveyWindow).where(
                AssessmentSurveyWindow.company_id == h.company_id,
                AssessmentSurveyWindow.status == "open",
            )
        )


def answer(h, answers, key="visible", team_id=None, status=200):
    body = {"answers": {"JS": answers}}
    if team_id is not None:
        body["team_id"] = str(team_id)
    response = me(h, "POST", "/survey/current/responses", key=key, json=body)
    assert response.status_code == status, response.text
    return response


def fixture_team(h):
    with h.factory() as db:
        return db.scalar(select(Team.id).where(Team.company_id == h.company_id))


# ---- settings and notice --------------------------------------------------------


def test_notice_must_say_no_name_or_id_and_must_not_overpromise(h, monkeypatch):
    Clock(monkeypatch)
    ids = survey_sources(h)
    bad = {
        "enabled": True,
        "notice_text": "Your name and ID are not stored; you can never be identified at all.",
        "instrument_ids": ids,
    }
    response = admin(h, "PUT", "/assessments/schedule/survey", json=bad)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "SURVEY_NOTICE_INVALID"
    missing = {**bad, "notice_text": "Answers are private and kept safe by the HR department."}
    problems = admin(h, "PUT", "/assessments/schedule/survey", json=missing).json()
    assert len(problems["error"]["details"]["problems"]) == 2
    custom = {**bad, "notice_text": "No name or employee ID is stored with your answers here."}
    saved = data(admin(h, "PUT", "/assessments/schedule/survey", json=custom))
    assert saved["notice_text"] == custom["notice_text"]
    assert saved["effective_notice"] == custom["notice_text"]
    default = data(
        admin(
            h,
            "PUT",
            "/assessments/schedule/survey",
            json={**bad, "notice_text": survey_anonymity.SURVEY_NOTICE_DEFAULT},
        )
    )
    assert default["notice_text"] == "" and default["effective_notice"] == (
        survey_anonymity.SURVEY_NOTICE_DEFAULT
    )
    assert admin(h, "PUT", "/assessments/schedule/survey", "lead", json=custom).status_code == 403
    # Off keeps the settings but the window never opens.
    off = data(admin(h, "PUT", "/assessments/schedule/survey", json={**custom, "enabled": False}))
    assert off["enabled"] is False and off["next_window"] is None
    assert tick(h)["opened"] == 0


def test_default_notice_states_no_name_or_id_and_screenshot_pause():
    notice = survey_anonymity.SURVEY_NOTICE_DEFAULT
    assert survey_anonymity.notice_problems(notice) == []
    assert "Screenshots are paused" in notice
    # Live results (13 Dec 2026): the notice says HR sees them at once and that
    # few answers may be recognisable.
    assert "does not store your name or employee ID" in notice
    assert "as soon as you submit" in notice
    assert "may be recognisable" in notice


# ---- windows: 10th for seven days, notifications ------------------------------


def test_job_opens_on_the_tenth_notifies_everyone_and_closes_after_seven_days(h, monkeypatch):
    with h.factory() as db:
        db.get(
            type(h.employees["visible"]), h.employees["visible"].id
        ).email = "visible.person@synthetic-mail.org"
        db.commit()
    open_survey(h, monkeypatch)
    row = window(h)
    assert utc(row.opens_at) == datetime(2030, 3, 10, 9, tzinfo=UTC)
    assert utc(row.closes_at) == datetime(2030, 3, 17, 9, tzinfo=UTC)
    assert [entry["instrument_code"] for entry in row.version_snapshot] == ["JS", "PU"]
    with h.factory() as db:
        sent = db.scalars(
            select(TaskNotification.employee_id).where(
                TaskNotification.notification_type == "assessment.survey_open"
            )
        ).all()
        assert sorted(sent, key=str) == sorted(
            [h.employees["visible"].id, h.employees["hidden"].id], key=str
        )
        emails = db.scalars(
            select(EmailDelivery).where(EmailDelivery.category == "assessment_notification")
        ).all()
        # Testing never sends; reserved .invalid addresses are refused.
        assert [(e.recipient, e.status) for e in emails] == [
            ("visible.person@synthetic-mail.org", "suppressed")
        ]
    assert tick(h)["opened"] == 0  # idempotent
    result = tick(h, datetime(2030, 3, 17, 9, tzinfo=UTC))
    assert result["closed"] == 1 and result["created"] == 0  # April was scheduled at opening
    with h.factory() as db:
        periods = db.scalars(
            select(AssessmentSurveyWindow.period)
            .where(AssessmentSurveyWindow.company_id == h.company_id)
            .order_by(AssessmentSurveyWindow.period)
        ).all()
        assert [p.strftime("%Y-%m") for p in periods] == ["2030-03", "2030-04"]


# ---- anonymous response ------------------------------------------------------------


def test_anonymous_response_carries_no_identity_and_the_id_is_never_returned(h, monkeypatch):
    open_survey(h, monkeypatch)
    team = fixture_team(h)
    overview = data(me(h, "GET", "/open"))
    assert overview["survey"]["answered"] is False
    form = data(me(h, "GET", "/survey/current"))
    assert form["notice"] == survey_anonymity.SURVEY_NOTICE_DEFAULT
    assert form["teams"] == [{"id": str(team), "name": "Fixture team"}]
    assert [section["instrument_code"] for section in form["sections"]] == ["JS", "PU"]
    assert "rules" not in str(form) and "keys" not in str(form)
    with h.factory() as db:
        audits_before = db.scalar(select(func.count()).select_from(AuditLog))
    response = answer(h, FIRST, team_id=team)
    assert response.json() == {"success": True, "data": {"answered": True}, "meta": {}}
    texts = [response.text]
    texts.append(me(h, "GET", "/open").text)
    again = answer(h, FIRST, team_id=team, status=409)
    assert again.json()["error"]["code"] == "SURVEY_ALREADY_ANSWERED"
    texts.append(again.text)
    assert me(h, "GET", "/survey/current").status_code == 409
    assert data(me(h, "GET", "/open"))["survey"]["answered"] is True
    with h.factory() as db:
        # Live results: the answer is stored straight away (no holding table).
        rows = db.scalars(
            select(AssessmentSurveyResponse).options(
                undefer(AssessmentSurveyResponse.encrypted_answers)
            )
        ).all()
        assert len(rows) == 1
        row = rows[0]
        columns = set(Base.metadata.tables["assessment_survey_responses"].c.keys())
        assert columns == survey_anonymity.RESPONSE_COLUMNS
        values = {name: getattr(row, name) for name in columns}
        employee = h.employees["visible"]
        identity = {str(employee.id), employee.email, employee.name, employee.employee_code}
        assert not identity & {str(value) for value in values.values()}
        assert values["team_id"] == team and values["window_id"] == window(h).id
        assert "Orientation" not in row.encrypted_answers  # sealed, not plain JSON
        flags = db.scalars(select(AssessmentSurveyParticipation)).all()
        assert [(flag.employee_id, flag.window_id) for flag in flags] == [
            (employee.id, row.window_id)
        ]
        # No audit row re-links the submission to a person and a time.
        assert db.scalar(select(func.count()).select_from(AuditLog)) == audits_before
        for text in texts:
            assert str(row.id) not in text
    # HR's views never show the response id either.
    windows = admin(h, "GET", "/assessments/survey/windows")
    assert str(row.id) not in windows.text
    listed = {row["period"]: row for row in data(windows)}
    # The next month's window is scheduled as soon as this one opens.
    assert listed["2030-04"]["status"] == "scheduled"
    assert listed["2030-03"]["response_count"] == 1
    assert listed["2030-03"]["participation_count"] == 1


def test_team_is_optional_and_only_one_of_his_own_teams(h, monkeypatch):
    open_survey(h, monkeypatch)
    team = fixture_team(h)
    # "hidden" is in no team: stating the fixture team is refused, none is fine.
    refused = answer(h, SECOND, key="hidden", team_id=team, status=422)
    assert refused.json()["error"]["code"] == "SURVEY_TEAM_INVALID"
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentSurveyParticipation)) == 0
    answer(h, SECOND, key="hidden")
    with h.factory() as db:
        assert db.scalars(select(AssessmentSurveyResponse.team_id)).all() == [None]
    bad = me(h, "POST", "/survey/current/responses", json={"answers": {"JS": {"Q1": 11}}})
    assert bad.status_code == 422
    extra = me(
        h,
        "POST",
        "/survey/current/responses",
        json={"answers": {"JS": FIRST}, "employee_id": str(h.employees["visible"].id)},
    )
    assert extra.status_code == 422  # identity fields are refused by the schema
    empty = me(h, "POST", "/survey/current/responses", json={"answers": {"JS": {}}})
    assert empty.json()["error"]["code"] == "SURVEY_EMPTY"


def test_survey_closed_outside_the_window(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    clock.value = datetime(2030, 3, 17, 9, tzinfo=UTC)
    assert me(h, "GET", "/survey/current").json()["error"]["code"] == "SURVEY_CLOSED"
    assert data(me(h, "GET", "/open"))["survey"] is None


# ---- insights: live, no minimum, by team and company ----------------------------


def test_insights_are_live_while_open_and_stay_after_closing(h, monkeypatch):
    clock = open_survey(h, monkeypatch)
    team = fixture_team(h)
    answer(h, FIRST, team_id=team)
    current = window(h)
    # Owner decision 13 Dec 2026: shown while the window is open, by default.
    live = data(admin(h, "GET", "/assessments/survey/insights"))
    assert live["window_id"] == str(current.id)
    assert live["status"] == "open"
    assert live["opens_at"] == datetime(2030, 3, 10, 9, tzinfo=UTC).isoformat()
    assert live["closes_at"] == datetime(2030, 3, 17, 9, tzinfo=UTC).isoformat()
    assert live["as_of"] == T.isoformat()
    assert (live["eligible_count"], live["participation_count"], live["response_count"]) == (
        2,
        1,
        1,
    )
    assert live["company"]["dimensions"] == {"JS:Orientation": 7.3}
    answer(h, SECOND, key="hidden")
    again = data(admin(h, "GET", f"/assessments/survey/insights?window_id={current.id}"))
    assert again["response_count"] == 2 and again["participation_count"] == 2
    clock.value = datetime(2030, 3, 17, 9, 1, tzinfo=UTC)
    tick(h, clock.value)
    result = data(admin(h, "GET", "/assessments/survey/insights"))
    assert result["window_id"] == str(current.id) and result["minimum_group_size"] == 1
    assert result["status"] == "closed" and result["as_of"] == clock.value.isoformat()
    assert result["company"] == {
        "response_count": 2,
        "dimensions": {"JS:Orientation": 8.65},
    }
    # One response in the team: shown anyway (owner decision, no 7-person rule).
    assert result["teams"] == [
        {
            "team_id": str(team),
            "name": "Fixture team",
            "response_count": 1,
            "dimensions": {"JS:Orientation": 7.3},
        }
    ]
    assert {"key": "JS:Orientation", "instrument_code": "JS", "dimension": "Orientation"} in (
        result["dimension_labels"]
    )
    filtered = data(admin(h, "GET", f"/assessments/survey/insights?team_id={team}"))
    assert filtered["teams"][0]["response_count"] == 1
    assert admin(h, "GET", f"/assessments/survey/insights?team_id={uuid4()}").status_code == 404


def test_dimension_means_have_no_minimum_and_never_invent_zero():
    assert survey_anonymity.dimension_means([{"A:x": 4.0}]) == {"A:x": 4.0}
    assert survey_anonymity.dimension_means([{"A:x": None}, {"A:x": 6}]) == {"A:x": 6.0}
    assert survey_anonymity.dimension_means([{"A:x": None}]) == {"A:x": None}
    assert survey_anonymity.dimension_means([]) == {}


# ---- reminders: non-participants only, HR sees counts only -----------------------


def test_reminders_skip_participants_and_hr_never_sees_who(h, monkeypatch):
    open_survey(h, monkeypatch)
    answer(h, FIRST)
    current = window(h)
    counts = data(admin(h, "GET", f"/assessments/survey/windows/{current.id}/participation"))
    assert counts == {
        "window_id": str(current.id),
        "status": "open",
        "eligible_count": 2,
        "participation_count": 1,
        "response_count": 1,
        "remaining_count": 1,
        "can_remind": True,
        "paused_minutes": 0,
    }
    reminded = admin(h, "POST", f"/assessments/survey/windows/{current.id}/remind")
    assert data(reminded) == {"window_id": str(current.id), "reminders_sent": 1}
    again = data(admin(h, "POST", f"/assessments/survey/windows/{current.id}/remind"))
    assert again["reminders_sent"] == 0  # one reminder per person per day
    for employee in h.employees.values():
        for text in (reminded.text, str(counts)):
            assert str(employee.id) not in text and employee.name not in text
    with h.factory() as db:
        targets = db.scalars(
            select(TaskNotification.employee_id).where(
                TaskNotification.notification_type == "assessment.survey_reminder"
            )
        ).all()
        assert targets == [h.employees["hidden"].id]
    portal = h.client.get(
        "/api/v1/employee-portal/notifications", headers=employee_headers(h, "hidden")
    )
    assert "assessment.survey_reminder" in {row["type"] for row in data(portal)}


def test_leaders_and_employees_cannot_read_survey_data(h, monkeypatch):
    open_survey(h, monkeypatch)
    answer(h, FIRST, team_id=fixture_team(h))
    current = window(h)
    paths = [
        ("GET", "/assessments/survey/windows"),
        ("GET", f"/assessments/survey/windows/{current.id}/participation"),
        ("POST", f"/assessments/survey/windows/{current.id}/remind"),
        ("GET", "/assessments/survey/insights"),
        ("POST", f"/assessments/survey/windows/{current.id}/close"),
        ("GET", f"/assessments/survey/windows/{current.id}/reading"),
        ("POST", f"/assessments/survey/windows/{current.id}/reading"),
        ("GET", "/assessments/survey/actions"),
        ("GET", "/assessments/schedule"),
        ("GET", "/assessments/schedule/survey"),
    ]
    for method, path in paths:
        # A valid body, so the refusal is about access, not the request shape.
        body = {"json": {"confirm": True}} if path.endswith("/close") else {}
        assert admin(h, method, path, "lead", **body).status_code == 403, path
        assert admin(h, method, path, "empty", **body).status_code == 403, path
        employee = h.client.request(method, "/api/v1" + path, headers=employee_headers(h), **body)
        assert employee.status_code == 401, path
    foreign = admin(h, "GET", f"/assessments/survey/windows/{current.id}/participation", "foreign")
    assert foreign.status_code == 404


def test_feature_flag_hides_every_route(h, monkeypatch):
    monkeypatch.setattr(settings, "assessments_enabled", False)
    assert me(h, "GET", "/open").status_code == 404
    assert admin(h, "GET", "/assessments/schedule").status_code == 404
    response = h.client.get("/api/v1/agent/capture-pause", headers=device_headers(h))
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ASSESSMENTS_DISABLED"


# ---- H10 actions -------------------------------------------------------------------


def test_survey_actions_have_owner_due_date_and_revision(h, monkeypatch):
    open_survey(h, monkeypatch)
    current = window(h)
    created = data(
        admin(
            h,
            "POST",
            "/assessments/survey/actions",
            json={
                "window_id": str(current.id),
                "team_id": str(fixture_team(h)),
                "dimension": "JS:Orientation",
                "title": "Weekly one-to-ones",
                "owner_admin_user_id": str(h.admins["hr"].id),
                "owner_name": "Fixture hr",
                "due_date": "2030-04-30",
            },
        ),
        201,
    )
    assert created["status"] == "open" and created["revision"] == 1
    assert created["due_date"] == "2030-04-30"
    path = f"/assessments/survey/actions/{created['id']}"
    done = data(admin(h, "PATCH", path, json={"expected_revision": 1, "status": "done"}))
    assert done["status"] == "done" and done["revision"] == 2
    stale = admin(h, "PATCH", path, json={"expected_revision": 1, "status": "open"})
    assert stale.status_code == 409
    listed = data(admin(h, "GET", f"/assessments/survey/actions?window_id={current.id}"))
    assert [row["id"] for row in listed] == [created["id"]]
    foreign_owner = admin(
        h,
        "POST",
        "/assessments/survey/actions",
        json={"title": "Bad owner", "owner_admin_user_id": str(h.admins["foreign"].id)},
    )
    assert foreign_owner.status_code == 404
    assert admin(h, "PATCH", path, "foreign", json={"expected_revision": 2}).status_code == 404


# ---- screenshot pause (R09) --------------------------------------------------------


def test_capture_pause_only_while_his_survey_is_open_and_it_expires(h, monkeypatch):
    visible_device, hidden_device = device_headers(h, "visible"), device_headers(h, "hidden")
    clock = Clock(monkeypatch, datetime(2030, 3, 9, 12, tzinfo=UTC))
    early = me(h, "POST", "/capture-pause", json={"reason": "survey"})
    assert early.status_code == 409
    assert early.json()["error"]["code"] == "CAPTURE_PAUSE_NOT_ALLOWED"
    open_survey(h, monkeypatch)
    clock.value = T
    monkeypatch.setattr(assessment_survey, "now", lambda: clock.value)
    paused = data(me(h, "POST", "/capture-pause", json={"reason": "survey"}))
    assert paused == {
        "paused_until": (T + timedelta(seconds=120)).isoformat(),
        "renew_after_seconds": 60,
        "ttl_seconds": 120,
        # The synthetic desktop has never been seen, so nothing can capture.
        "capture_confirmed": True,
        "cap_seconds": 1800,
        "remaining_seconds": 1680,
    }
    state = agent_state(h, visible_device)
    assert state["paused"] is True and state["paused_until"] == paused["paused_until"]
    assert set(state) == {"paused", "paused_until", "server_time"}  # never a reason
    assert agent_state(h, hidden_device)["paused"] is False
    # Renewal after 60 s extends; one row per employee and reason.
    clock.value = T + timedelta(seconds=60)
    renewed = data(me(h, "POST", "/capture-pause", json={"reason": "survey"}))
    assert renewed["paused_until"] == (T + timedelta(seconds=180)).isoformat()
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AssessmentCapturePause)) == 1
    # Expiry: the agent stops pausing on its own once paused_until passes.
    clock.value = T + timedelta(seconds=181)
    assert agent_state(h, visible_device) == {
        "paused": False,
        "paused_until": None,
        "server_time": clock.value.isoformat(),
    }
    with h.factory() as db:
        assert assessment_survey.cleanup_pauses(db, h.company_id, clock.value) == 1
        db.commit()
    # Explicit stop, then no pause after answering.
    data(me(h, "POST", "/capture-pause", json={"reason": "survey"}))
    assert me(h, "DELETE", "/capture-pause").status_code == 204
    assert agent_state(h, visible_device)["paused"] is False
    answer(h, FIRST)
    assert me(h, "POST", "/capture-pause", json={"reason": "survey"}).status_code == 409
    # Wellbeing needs an open check-in assignment; there is none here.
    assert me(h, "POST", "/capture-pause", json={"reason": "wellbeing"}).status_code == 409
    assert me(h, "POST", "/capture-pause", json={"reason": "other"}).status_code == 422


def test_job_removes_expired_pauses(h, monkeypatch):
    from app.services import assessment_open

    open_survey(h, monkeypatch)
    data(me(h, "POST", "/capture-pause", json={"reason": "survey"}))
    monkeypatch.setattr(assessment_open, "now", lambda: T + timedelta(seconds=121))
    with h.factory() as db:
        result = assessment_open.maintain(db, h.company_id)
        db.commit()
        assert result["capture_pauses_removed"] == 1
        assert db.scalar(select(func.count()).select_from(AssessmentCapturePause)) == 0


def test_window_row_and_flag_have_no_time_columns():
    responses = set(Base.metadata.tables["assessment_survey_responses"].c.keys())
    flags = set(Base.metadata.tables["assessment_survey_participation"].c.keys())
    assert not {"created_at", "updated_at", "submitted_at"} & (responses | flags)
