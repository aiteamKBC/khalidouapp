"""Spec 013 open track: HR rollouts, check-ins, schedule, deletion, notifications.

Synthetic data only. Expected values come from spec.md: rollouts reach all
current employees (conduct: the teams its assignment rules name), open at once and close
on the chosen date (spec 024: no fixed day for check-ins), check-ins repeat monthly, PCO
every three months, BFT once; answers are kept until HR or an admin deletes them.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import undefer

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import source
from test_assessment_survey import admin, device_headers, employee_headers, me
from app.core.config import settings
from app.domain.assessments import open_schedule


def london_today() -> date:
    # Rollout dates are judged in the company zone, not this machine's zone.
    return datetime.now(open_schedule.ZoneInfo("Europe/London")).date()


from app.domain.hci.privacy import CHECKIN_NOTICE, IDENTITY_LINKED_NOTICE
from app.models import AdminUser, AuditLog, EmailDelivery, Employee, TaskNotification, Team
from app.models.assessments import AssessmentAssignmentRule
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign, HciNotification
from app.services import assessment_notifications, assessment_open, assessment_survey


@pytest.fixture()
def h(hci_api):  # noqa: F811 - the shared HCI fixture
    return hci_api


@pytest.fixture(autouse=True)
def enabled(monkeypatch):
    monkeypatch.setattr(settings, "assessments_enabled", True)
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)


def roll(h, version, actor="owner", status=201, **changes):
    body = {
        "instrument_id": version["instrument_id"],
        "title": "Synthetic open questionnaire",
        "closes_on": (london_today() + timedelta(days=14)).isoformat(),
        "request_key": f"rollout-{uuid4().hex}",
        **changes,
    }
    response = admin(h, "POST", "/assessments/schedule/rollouts", actor, json=body)
    assert response.status_code == status, response.text
    return response.json()["data"] if status < 300 else response.json()


def set_instrument(h, version, **values):
    with h.factory() as db:
        row = db.get(HciInstrument, UUID(version["instrument_id"]))
        for key, value in values.items():
            setattr(row, key, value)
        db.commit()


def hci_me(h, method, path="", key="visible", **kwargs):
    return h.client.request(
        method,
        "/api/v1/hci/me/assignments" + path,
        headers=employee_headers(h, key),
        **kwargs,
    )


def campaign_row(h, campaign_id):
    with h.factory() as db:
        return db.get(HciCampaign, UUID(campaign_id))


# ---- rollouts ----------------------------------------------------------------------


def test_rollout_reaches_all_current_employees_once_and_keeps_answers(h):
    version = source(h, code="BFT")
    first = roll(h, version, request_key="bft-rollout-1")
    assert first["created"] == 2 and first["assigned_count"] == 2
    assert first["repeat_months"] is None and first["pauses_screenshots"] is False
    again = roll(h, version, request_key="bft-rollout-1")
    assert again["campaign_id"] == first["campaign_id"] and again["created"] == 0
    row = campaign_row(h, first["campaign_id"])
    assert row.retention_days is None and row.purge_after is None
    assert row.privacy_notice == IDENTITY_LINKED_NOTICE and row.status == "active"
    with h.factory() as db:
        people = db.scalars(
            select(HciAssignment.employee_id).where(
                HciAssignment.campaign_id == UUID(first["campaign_id"])
            )
        ).all()
        assert sorted(people, key=str) == sorted(
            [h.employees["visible"].id, h.employees["hidden"].id], key=str
        )
    overview = data(me(h, "GET", "/open"))
    assert [row["instrument_code"] for row in overview["assignments"]] == ["BFT"]
    assert overview["assignments"][0]["pauses_screenshots"] is False
    assert overview["checkin"] is None
    # The existing player works with no retention date (kept until deleted).
    listed = data(hci_me(h, "GET"))[0]
    assert listed["responses_retained_until"] is None
    started = data(
        hci_me(h, "POST", f"/{listed['id']}/start", json={"expected_revision": 1, "consent": True})
    )
    submitted = data(
        hci_me(
            h,
            "POST",
            f"/{listed['id']}/submit",
            json={
                "expected_revision": started["revision"],
                "answers": {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3},
            },
        )
    )
    assert submitted["status"] == "submitted"
    detail = data(hci_me(h, "GET", f"/{listed['id']}"))
    assert detail["result"]["dimensions"]["Orientation"]["score"] == 7.3
    # No automatic purge: a year later the job keeps the answers.
    from app.services import hci_jobs

    later = datetime.now(UTC) + timedelta(days=400)
    original = hci_jobs.now
    hci_jobs.now = lambda: later
    try:
        result = data(h.request("POST", "/maintenance"))
    finally:
        hci_jobs.now = original
    assert "responses_purged" not in result
    with h.factory() as db:
        kept = db.scalar(
            select(HciAssignment)
            .where(HciAssignment.id == UUID(listed["id"]))
            .options(undefer(HciAssignment.encrypted_answers))
        )
        assert kept.status == "submitted" and kept.encrypted_answers is not None


def test_conduct_paper_goes_only_to_the_teams_its_rules_name(h):
    """Owner request 13 Dec: the team mapping became an assignment rule.

    A conduct rollout reaches only the teams named by the paper's rules
    (Fixture team: the visible employee), and is itself recorded as a rule.
    """
    version = source(h, code="COCAI")
    set_instrument(h, version, assessment_kind="conduct")
    refused = roll(h, version, status=422)
    assert refused["error"]["code"] == "ASSESSMENT_AUDIENCE_INVALID"
    with h.factory() as db:
        team = db.scalar(
            select(Team.id).where(Team.company_id == h.company_id, Team.name == "Fixture team")
        )
    offered = admin(
        h,
        "POST",
        "/assessments/rules",
        "owner",
        json={
            "instrument_id": version["instrument_id"],
            "audience": {"include": [{"conditions": [{"type": "teams", "team_ids": [str(team)]}]}]},
            "delivery": "on_request",
            "request_key": "conduct-team-1",
        },
    )
    assert offered.status_code == 201, offered.text
    result = roll(h, version)
    assert result["created"] == 1
    assert data(hci_me(h, "GET", key="hidden")) == []
    assert len(data(hci_me(h, "GET"))) == 1
    with h.factory() as db:
        sources = sorted(
            db.scalars(
                select(AssessmentAssignmentRule.source).where(
                    AssessmentAssignmentRule.instrument_id == UUID(version["instrument_id"])
                )
            )
        )
    assert sources == ["manual", "rollout"]


def test_the_author_is_assigned_his_own_paper_like_everyone_else(h):
    # Owner decision, 14 Dec 2026: the author of a test may be assigned it and
    # take it (the old "author is never assigned" rule was removed).
    version = source(h, code="AUTH")
    with h.factory() as db:
        db.get(AdminUser, h.admins["lead"].id).employee_id = h.employees["visible"].id
        db.commit()
    set_instrument(h, version, author_admin_user_id=h.admins["lead"].id)
    assert roll(h, version)["created"] == 2
    assert len(data(hci_me(h, "GET"))) == 1


def test_rollout_refuses_exams_survey_and_non_hr(h):
    version = source(h, code="EXM")
    set_instrument(h, version, track="exam", assessment_kind="exam")
    assert roll(h, version, status=409)["error"]["code"] == "ASSESSMENT_NOT_OPEN_TRACK"
    survey = source(h, code="JS", module="M4", classification="anonymous")
    set_instrument(h, survey, assessment_kind="staff_survey")
    assert roll(h, survey, status=409)["error"]["code"] == "ASSESSMENT_NOT_OPEN_TRACK"
    plain = source(h, code="BFT")
    assert roll(h, plain, actor="lead", status=403)["error"]["code"] == "ASSESSMENTS_FORBIDDEN"
    assert roll(h, plain, actor="foreign", status=404)
    past = roll(h, plain, status=422, closes_on=(london_today() - timedelta(days=1)).isoformat())
    assert past["error"]["code"] == "HCI_WINDOW_CLOSED"


def test_pco_repeats_every_three_months(h):
    version = source(h, code="PCO")
    result = roll(h, version)
    assert result["repeat_months"] == 3 and result["next_cycle_at"]


# ---- check-in: opens like any other rollout, monthly, screenshot pause -----------------


def test_checkin_opens_when_it_is_sent_repeats_monthly_and_pauses_screenshots(h, monkeypatch):
    version = source(h, code="PSY", module="M2", classification="restricted")
    before = datetime.now(UTC)
    result = roll(h, version)
    opens = datetime.fromisoformat(result["opens_at"])
    closes = datetime.fromisoformat(result["closes_at"])
    assert before - timedelta(minutes=2) <= opens <= before
    local = closes.astimezone(open_schedule.ZoneInfo("Europe/London"))
    assert local.date() == london_today() + timedelta(days=14)
    assert (local.hour, local.minute) == (23, 59)
    assert result["repeat_months"] == 1 and result["pauses_screenshots"] is True
    row = campaign_row(h, result["campaign_id"])
    assert row.privacy_notice == CHECKIN_NOTICE and row.classification == "restricted"
    schedule = data(admin(h, "GET", "/assessments/schedule"))
    assert [item["campaign_id"] for item in schedule["checkins"]] == [result["campaign_id"]]
    assert schedule["rollouts"] == []
    for employee in h.employees.values():
        assert str(employee.id) not in str(schedule)
    # Pause only while the check-in is open for him.
    monkeypatch.setattr(assessment_survey, "now", lambda: opens - timedelta(hours=1))
    assert me(h, "POST", "/capture-pause", json={"reason": "wellbeing"}).status_code == 409
    inside = opens + timedelta(hours=1)
    monkeypatch.setattr(assessment_survey, "now", lambda: inside)
    monkeypatch.setattr(assessment_open, "now", lambda: inside)
    paused = data(me(h, "POST", "/capture-pause", json={"reason": "wellbeing"}))
    assert paused["paused_until"] == (inside + timedelta(seconds=120)).isoformat()
    state = data(h.client.get("/api/v1/agent/capture-pause", headers=device_headers(h)))
    assert state["paused"] is True
    overview = data(me(h, "GET", "/open"))
    assert overview["checkin"]["assignment_ids"] == [overview["assignments"][0]["id"]]
    assert overview["assignments"][0]["kind"] == "checkin"
    assert overview["assignments"][0]["pauses_screenshots"] is True


def test_each_checkin_has_its_own_pause_time_and_hr_can_reset_it(h, monkeypatch):
    for code in ("PSY", "RCL"):
        sent = roll(h, source(h, code=code, module="M2", classification="restricted"))
    opens = datetime.fromisoformat(sent["opens_at"])
    clock = {"now": opens + timedelta(hours=1)}
    monkeypatch.setattr(assessment_survey, "now", lambda: clock["now"])
    monkeypatch.setattr(assessment_open, "now", lambda: clock["now"])
    monkeypatch.setattr(assessment_survey, "cap_seconds", lambda: 120)
    # Sent one after the other, so they do not open at the same instant.
    first, second = [row["id"] for row in data(me(h, "GET", "/open"))["assignments"]]

    def pause(assignment):
        body = {"reason": "wellbeing", "assignment_id": assignment}
        return me(h, "POST", "/capture-pause", json=body)

    assert data(pause(first))["remaining_seconds"] == 0
    clock["now"] += timedelta(seconds=121)
    refused = pause(first)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "CAPTURE_PAUSE_LIMIT"
    # The other check-in is not blocked by the first one, in either order.
    assert pause(second).status_code == 200
    # Another person's check-in, or an unknown one, never pauses.
    assert pause(str(uuid4())).status_code == 409

    employee = h.employees["visible"].id
    rows = data(admin(h, "GET", f"/assessments/employees/{employee}/assessments"))["assessments"]
    used = {row["attempt_id"]: row["pause_seconds_used"] for row in rows}
    assert used == {first: 120, second: 120}

    path = f"/assessments/attempts/{first}/pause-time/reset"
    assert admin(h, "POST", path, "lead").status_code == 403
    assert admin(h, "POST", f"/assessments/attempts/{uuid4()}/pause-time/reset").status_code == 404
    clock["now"] += timedelta(seconds=121)
    assert data(admin(h, "POST", path))["remaining_seconds"] == 120
    assert pause(first).status_code == 200
    assert pause(second).status_code == 409
    with h.factory() as db:
        entry = db.scalar(select(AuditLog).where(AuditLog.action == "assessment.pause_time_reset"))
        assert entry.entity_id == UUID(first) and entry.details["previous_seconds"] == 120


def test_pause_time_reset_is_only_for_checkins(h):
    roll(h, source(h, code="BFT"))
    attempt = data(me(h, "GET", "/open"))["assignments"][0]["id"]
    refused = admin(h, "POST", f"/assessments/attempts/{attempt}/pause-time/reset")
    assert refused.status_code == 409


def test_wellbeing_needs_care_details_and_stays_private_from_leaders(h):
    version = source(h, code="MWB", module="M2", classification="restricted")
    refused = roll(h, version, status=409)
    assert refused["error"]["code"] == "HCI_WELLBEING_GOVERNANCE_REQUIRED"
    result = roll(
        h,
        version,
        care_protocol_reference="Synthetic reviewed care pathway",
        care_support_contact="Synthetic support line",
    )
    assert result["created"] == 2 and result["repeat_months"] == 1
    with h.factory() as db:
        attempt = db.scalar(
            select(HciAssignment.id).where(
                HciAssignment.campaign_id == UUID(result["campaign_id"]),
                HciAssignment.employee_id == h.employees["visible"].id,
            )
        )
    # Leaders and HR without the explicit wellbeing grant never read MWB results.
    assert h.request("GET", f"/results/{attempt}", "lead").status_code == 403
    assert h.request("GET", f"/results/{attempt}", "hr").status_code == 403
    from app.services.assessment_access import access_for

    with h.factory() as db:
        for actor, expected in (("lead", False), ("hr", False), ("owner", True)):
            row = db.get(AdminUser, h.admins[actor].id)
            assert assessment_open.can_view_wellbeing(db, access_for(db, row)) is expected


# ---- explicit deletion -------------------------------------------------------------


def test_hr_deletes_an_attempts_answers_explicitly_and_it_is_audited(h):
    version = source(h, code="BFT")
    roll(h, version)
    listed = data(hci_me(h, "GET"))[0]
    started = data(
        hci_me(h, "POST", f"/{listed['id']}/start", json={"expected_revision": 1, "consent": True})
    )
    data(
        hci_me(
            h,
            "POST",
            f"/{listed['id']}/submit",
            json={"expected_revision": started["revision"], "answers": {"Q1": 9}},
        )
    )
    path = f"/assessments/attempts/{listed['id']}"
    assert admin(h, "DELETE", path, "lead").status_code == 403
    assert admin(h, "DELETE", path, "foreign").status_code == 404
    deleted = data(admin(h, "DELETE", path, "hr"))
    assert deleted["status"] == "purged"
    assert data(admin(h, "DELETE", path, "hr"))["revision"] == deleted["revision"]
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment)
            .where(HciAssignment.id == UUID(listed["id"]))
            .options(
                undefer(HciAssignment.encrypted_answers), undefer(HciAssignment.encrypted_result)
            )
        )
        assert row.encrypted_answers is None and row.encrypted_result is None
        assert row.score_total is None and row.passed is None
        audits = db.scalars(
            select(AuditLog).where(AuditLog.action == "assessment.attempt_answers_deleted")
        ).all()
        assert len(audits) == 1 and audits[0].entity_id == row.id
        assert audits[0].details == {"track": "open"}
        assert audits[0].admin_user_id == h.admins["hr"].id
    assert admin(h, "DELETE", f"/assessments/attempts/{uuid4()}", "hr").status_code == 404


# ---- notifications -----------------------------------------------------------------


def test_notify_writes_portal_and_admin_lists_and_respects_email_rules(h):
    visible, company = h.employees["visible"], h.company_id
    with h.factory() as db:
        db.get(Employee, visible.id).email = "visible.person@synthetic-mail.org"
        db.commit()
    with h.factory() as db:
        assert assessment_notifications.notify(
            db,
            company_id=company,
            kind="exam_result_ready",
            title="Your result is ready",
            body="Open My assessments to see it.",
            link="/employee?tab=assessments",
            employee_id=visible.id,
            dedupe_key="attempt-1",
        )
        # Same key: no second notice. A second email inside the cooldown is skipped.
        assert not assessment_notifications.notify(
            db,
            company_id=company,
            kind="exam_result_ready",
            title="Your result is ready",
            body="Open My assessments to see it.",
            employee_id=visible.id,
            dedupe_key="attempt-1",
        )
        assert assessment_notifications.notify(
            db,
            company_id=company,
            kind="plan_published",
            title="Your development plan is ready",
            body="Open My assessments to see it.",
            employee_id=visible.id,
        )
        assert assessment_notifications.notify(
            db,
            company_id=company,
            kind="exam_request_submitted",
            title="An exam request needs your decision",
            body="Open Assessments to review it.",
            admin_user_id=h.admins["lead"].id,
        )
        # Another company's person is never notified.
        assert not assessment_notifications.notify(
            db,
            company_id=company,
            kind="survey_open",
            title="x",
            body="y",
            employee_id=h.employees["foreign"].id,
        )
        with pytest.raises(ValueError):
            assessment_notifications.notify(
                db, company_id=company, kind="unknown", title="x", body="y", employee_id=visible.id
            )
        with pytest.raises(ValueError):
            assessment_notifications.notify(
                db,
                company_id=company,
                kind="survey_open",
                title="x",
                body="y",
                employee_id=visible.id,
                admin_user_id=h.admins["hr"].id,
            )
        db.commit()
    portal = data(
        h.client.get("/api/v1/employee-portal/notifications", headers=employee_headers(h))
    )
    assert sorted(row["type"] for row in portal) == [
        "assessment.exam_result_ready",
        "assessment.plan_published",
    ]
    leader = data(h.client.get("/api/v1/notifications", headers=h.headers["lead"]))
    assert [row["type"] for row in leader] == ["assessment.exam_request_submitted"]
    with h.factory() as db:
        emails = db.scalars(
            select(EmailDelivery).where(EmailDelivery.category == "assessment_notification")
        ).all()
        # One email (cooldown), suppressed in testing; lead@example.invalid is refused.
        assert [(e.recipient, e.status, e.subject) for e in emails] == [
            ("visible.person@synthetic-mail.org", "suppressed", "Your result is ready")
        ]


def test_job_mirrors_assignment_events_to_the_portal_once(h):
    version = source(h, code="BFT")
    roll(h, version)
    first = data(h.request("POST", "/maintenance"))
    assert first["notifications_created"] == 2 and first["assessment_notifications"] == 2
    second = data(h.request("POST", "/maintenance"))
    assert second["assessment_notifications"] == 0
    assert first["open_track"]["enabled"] is True
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciNotification)) == 2
        kinds = db.scalars(
            select(TaskNotification.notification_type).where(
                TaskNotification.employee_id == h.employees["visible"].id
            )
        ).all()
        assert kinds == ["assessment.assignment_open"]
