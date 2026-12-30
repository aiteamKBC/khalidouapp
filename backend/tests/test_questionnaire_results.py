# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 024 phase 4: own results in the portal, the desktop app and the HR tab.

Synthetic data only. "Now" is 20 March 2030 in a London company. Expected values
are worked out by hand from the scores each test writes.
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.domain.assessments import own_trends, profile_roles
from app.models import AuditLog, Employee
from app.models.assessments import AssessmentSurveyWindow
from app.models.hci_content import HciContentVersion
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import assessment_open, assessment_personal_analysis, questionnaire_results
from questionnaire_seed import World, moment
from test_assessment_exam import exam  # noqa: F401
from test_assessment_open import enabled, hci_me, roll  # noqa: F401
from test_assessment_survey import device_headers
from test_hci_foundation import data, hci_api  # noqa: F401

NOW = datetime(2030, 3, 20, 12, 0, tzinfo=UTC)
PORTAL = "/employee-portal/assessments/questionnaires"
AGENT = "/api/v1/agent/me/assessments/questionnaires"


@pytest.fixture()
def world(exam, monkeypatch):
    for module in (questionnaire_results, assessment_personal_analysis):
        monkeypatch.setattr(module, "now", lambda: NOW)
    return World(exam)


@pytest.fixture()
def answered(world):
    """The visible employee over three months, and a colleague with other scores."""
    h = world.h
    me, colleague = h.employees["visible"].id, h.employees["hidden"].id
    big_five = world.test("BFT", "person", "profile", title="Big Five traits")
    clarity = world.test("RCL", "person", "checkin", title="Role clarity")
    company = world.test("OJ", "company", title="Fairness at work")
    turnover = world.test("TI", "company", title="Plans to stay", ai_excluded=True)
    care = world.test(
        "WELLBEING",
        "person",
        "checkin",
        title="Well-being check-in",
        ai_excluded=True,
        assessment_kind="wellbeing",
    )
    traits = {
        "Openness": 8.0,
        "Conscientiousness": 6.5,
        "Extraversion": 4.0,
        "Agreeableness": 7.0,
        "Neuroticism": 3.2,
    }
    world.answer(big_five, me, "2030-01-10T10:00", traits)
    world.answer(clarity, me, "2030-01-11T10:00", {"Goals": 5.0, "Limits": 6.0})
    world.answer(clarity, me, "2030-02-11T10:00", {"Goals": 6.0, "Limits": 6.0})
    # Two attempts in March: the later one counts, both are listed.
    world.answer(clarity, me, "2030-03-02T10:00", {"Goals": 2.0, "Limits": 2.0})
    world.answer(clarity, me, "2030-03-12T10:00", {"Goals": 7.3, "Limits": 4.9})
    world.answer(company, me, "2030-02-12T10:00", {"Respect": 9.0})
    world.answer(company, me, "2030-03-13T10:00", {"Respect": 6.0})
    world.answer(turnover, me, "2030-02-14T10:00", {"Intention to leave": 1.0})
    world.answer(turnover, me, "2030-03-14T10:00", {"Intention to leave": 10.0})
    world.answer(care, me, "2030-02-15T10:00", {"Energy": 1.0})
    world.answer(care, me, "2030-03-15T10:00", {"Energy": 1.5})
    world.answer(clarity, colleague, "2030-03-12T10:00", {"Goals": 9.9, "Limits": 9.8})
    # Still due: open now. Not due: closed, or answered.
    due = world.test("PSY", "person", "checkin", title="Psychological capital")
    world.attempt(world.campaign(due, "2030-03-15T09:00", "2030-03-27T09:00"), me)
    late = world.test("PCO", "person", "profile", title="Career orientation")
    world.attempt(world.campaign(late, "2030-03-01T09:00", "2030-03-10T09:00"), me)
    return world


def portal(world, who="visible"):
    return data(world.h.api("GET", PORTAL, who))


def test_the_three_places_give_the_same_payload(answered):
    h = answered.h
    mine = portal(answered)
    agent = data(h.client.get(AGENT, headers=device_headers(h)))
    tab = data(
        h.api("GET", f"/assessments/people/{h.employees['visible'].id}/questionnaires", "owner")
    )
    assert mine == agent == tab
    assert mine["schema"] == 1 and mine["period"] == "2030-03" and mine["hidden"] == []


def test_results_trends_and_statistics(answered):
    view = portal(answered)
    assert len(view["results"]) == 11
    newest = view["results"][0]
    assert newest["code"] == "WELLBEING" and newest["submitted_at"].startswith("2030-03-15")
    march = [row for row in view["results"] if row["code"] == "RCL" and row["period"] == "2030-03"]
    assert [row["topics"][0]["score"] for row in march] == [7.3, 2.0]

    trends = {row["title"]: row for row in view["trends"]}
    # One month only: no line. Company tests are included: these are his own answers.
    assert set(trends) == {
        "Role clarity",
        "Fairness at work",
        "Plans to stay",
        "Well-being check-in",
    }
    goals, limits = trends["Role clarity"]["topics"]
    assert goals["points"] == [
        {"period": "2030-01", "score": 5.0},
        {"period": "2030-02", "score": 6.0},
        {"period": "2030-03", "score": 7.3},
    ]
    assert goals["change"] == 1.3 and limits["change"] == -1.1
    assert trends["Fairness at work"]["topics"][0]["change"] == -3.0
    assert all(row["stopped_after"] is None for row in view["trends"])

    stats = view["statistics"]
    # March: role clarity, fairness, plans to stay, well-being. Due: one is still open.
    assert stats["completed_this_month"] == 4 and stats["due_this_month"] == 1
    assert stats["months_in_a_row"] == 3
    # Turnover (10.0) and well-being (1.5) are never the highest or the lowest.
    assert (stats["highest"]["title"], stats["highest"]["name"]) == ("Role clarity", "Goals")
    assert stats["highest"]["score"] == 7.3
    assert (stats["lowest"]["name"], stats["lowest"]["score"]) == ("Limits", 4.9)
    assert (stats["rise"]["name"], stats["rise"]["previous"], stats["rise"]["change"]) == (
        "Goals",
        6.0,
        1.3,
    )
    assert (stats["fall"]["name"], stats["fall"]["previous"], stats["fall"]["change"]) == (
        "Respect",
        9.0,
        -3.0,
    )
    assert view["profile"]["personality"]["title"] == "Big Five traits"
    assert view["profile"]["interests"] is None
    # AI is not set up in tests: charts stay, the analysis says so.
    assert view["analysis"]["state"] == "not_configured" and view["analysis"]["bodies"] == {}


def test_nothing_of_anyone_else_and_no_answers(answered):
    h = answered.h
    text = json.dumps(portal(answered))
    for private in (
        "9.9",
        "9.8",
        str(h.employees["hidden"].id),
        "Fixture",
        "answers",
        "Q1",
        "mean",
    ):
        assert private not in text
    colleague = portal(answered, "hidden")
    assert [row["topics"][0]["score"] for row in colleague["results"]] == [9.9]


def test_only_his_own_data_everywhere(answered):
    h = answered.h
    other = h.employees["hidden"].id
    # An id in the address is not accepted on either side; an extra one changes nothing.
    assert h.api("GET", f"{PORTAL}/{other}", "visible").status_code == 404
    headers = device_headers(h)
    assert h.client.get(f"{AGENT}/{other}", headers=headers).status_code == 404
    asked = data(h.client.get(AGENT, headers=headers, params={"employee_id": str(other)}))
    assert asked == portal(answered)
    # The HR address refuses employees, leaders (also of his own team) and other companies.
    address = f"/assessments/people/{h.employees['visible'].id}/questionnaires"
    assert h.api("GET", address, "visible").status_code in (401, 403)
    assert h.client.get("/api/v1" + address, headers=headers).status_code in (401, 403)
    assert h.api("GET", address, "lead").status_code == 403
    assert h.api("GET", address, "foreign").status_code == 404
    assert h.client.get(AGENT).status_code == 401


def test_hr_without_the_wellbeing_grant(answered):
    h = answered.h
    address = f"/assessments/people/{h.employees['visible'].id}/questionnaires"
    view = data(h.api("GET", address, "hr"))
    assert view["hidden"] == ["wellbeing"]
    assert "Well-being" not in json.dumps(view) and "Energy" not in json.dumps(view)
    assert view["statistics"]["completed_this_month"] == 3
    with h.factory() as db:
        row = db.scalar(
            select(AuditLog).where(AuditLog.action == "assessment_questionnaire_results_viewed")
        )
        assert "7.3" not in json.dumps(row.details)


def test_candidates_get_nothing(answered):
    h = answered.h
    with h.factory() as db:
        db.get(Employee, h.employees["hidden"].id).status = "candidate"
        db.commit()
    assert h.api("GET", PORTAL, "hidden").status_code in (401, 403, 404)
    address = f"/assessments/people/{h.employees['hidden'].id}/questionnaires"
    assert h.api("GET", address, "owner").status_code == 404


def test_history_stops_when_a_company_test_becomes_anonymous(answered):
    h = answered.h
    with h.factory() as db:
        instrument = db.scalar(
            select(HciContentVersion.instrument_id)
            .join(HciCampaign, HciCampaign.version_id == HciContentVersion.id)
            .join(HciAssignment, HciAssignment.campaign_id == HciCampaign.id)
            .where(HciAssignment.submitted_at == moment("2030-03-13T10:00"))
        )
        db.add(
            AssessmentSurveyWindow(
                company_id=h.company_id,
                period=NOW.date().replace(day=1),
                opens_at=NOW - timedelta(days=1),
                closes_at=NOW + timedelta(days=6),
                status="open",
                version_snapshot=[{"instrument_id": str(instrument), "instrument_code": "OJ"}],
            )
        )
        db.commit()
    view = portal(answered)
    stopped = {row["title"]: row["stopped_after"] for row in view["trends"]}
    assert stopped["Fairness at work"] == "2030-03" and stopped["Role clarity"] is None
    assert [(n["code"], n["period"], n["title"]) for n in view["notices"]] == [
        ("history_stopped", "2030-03", "Fairness at work")
    ]


def test_withdrawn_and_deleted_answers_disappear(answered):
    h = answered.h
    with h.factory() as db:
        attempts = list(
            db.scalars(
                select(HciAssignment)
                .where(HciAssignment.employee_id == h.employees["visible"].id)
                .where(HciAssignment.submitted_at >= moment("2030-03-12T00:00"))
                .order_by(HciAssignment.submitted_at)
            )
        )
        attempts[0].status, attempts[0].encrypted_result = "withdrawn", None
        attempts[1].status, attempts[1].encrypted_result = "purged", None
        db.commit()
    view = portal(answered)
    assert len(view["results"]) == 9
    # The earlier March attempt of role clarity now counts for the month.
    assert view["statistics"]["highest"]["score"] == 2.0


def test_the_view_uses_a_fixed_number_of_queries(answered):
    from sqlalchemy import event

    h, seen = answered.h, []

    def count(*_args):
        seen.append(1)

    event.listen(h.engine, "before_cursor_execute", count)
    try:
        portal(answered)
        few = len(seen)
        test = answered.test("CPC", "person", "checkin")
        for month in range(1, 13):
            answered.answer(test, h.employees["visible"].id, f"2029-{month:02d}-05T10:00", {"A": 5})
        seen.clear()
        portal(answered)
    finally:
        event.remove(h.engine, "before_cursor_execute", count)
    assert len(seen) == few <= 14


def test_real_submission_reverses_big_five_items_and_deletion_removes_it(exam):
    """BFT Q4 is reversed: 3 counts as 8, so (6 + 7 + 8 + 8) / 4 = 7.25 -> 7.3."""
    from test_questionnaire_periods import personality, submit

    h = exam
    roll(h, personality(h))
    attempt = submit(h, None, "visible", {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3})
    view = data(h.api("GET", PORTAL, "visible"))
    assert view["results"][0]["attempt_id"] == attempt
    assert view["results"][0]["topics"][0]["score"] == 7.3
    assert view["statistics"]["months_in_a_row"] == 1
    with h.factory() as db:
        from app.services.assessment_access import access_for

        assessment_open.delete_attempt(db, access_for(db, h.admins["owner"]), UUID(attempt))
    assert data(h.api("GET", PORTAL, "visible"))["results"] == []


# ---- pure rules --------------------------------------------------------------------------


def test_months_in_a_row_counts_back_from_this_or_the_last_month():
    assert own_trends.months_in_a_row({"2029-12", "2030-01", "2030-02"}, "2030-02") == 3
    assert own_trends.months_in_a_row({"2029-12", "2030-01"}, "2030-02") == 2
    assert own_trends.months_in_a_row({"2029-12"}, "2030-02") == 0
    assert own_trends.months_in_a_row(set(), "2030-02") == 0


def test_scores_are_compared_on_one_footing():
    # 0-10 scale: 5 -> 1 + 5 * 9 / 10 = 5.5; 1-5 scale: 4 -> 1 + 3 * 9 / 4 = 7.75.
    assert float(own_trends.out_of_ten(5, 0, 10)) == 5.5
    assert float(own_trends.out_of_ten(4, 1, 5)) == 7.75
    assert own_trends.tenth(7.25) == 7.3 and own_trends.tenth(None) is None


def test_profile_roles_come_from_the_topics_then_the_title():
    role = profile_roles.role_of
    five = ["Openness", "Conscientiousness", "Extraversion", "Agreeableness", "Neuroticism"]
    assert role("profile", "Openness", five) == "personality"
    themes = ["Realistic", "Investigative", "Artistic", "Social", "Enterprising", "Conventional"]
    assert role("profile", "Social", themes) == "interests"
    arabic = ["الواقعي", "البحثي", "الفني", "الاجتماعي", "المبادر", "التقليدي"]
    assert role("profile", arabic[0], arabic) == "interests"
    assert role("profile", "Leadership", ["Growth"], title="Career aspiration") == "aspiration"
    assert role("profile", "Self-direction", [], title="Career orientation") == "orientation"
    assert role("profile", "Leadership", [], code="ASP") == "aspiration"
    assert role("checkin", "Openness", five) is None
    assert role("profile", "Demands", ["Control"], title="Work load") is None


def test_agent_summary_keeps_its_shape_for_older_trackers(answered):
    h = answered.h
    body = data(h.client.get("/api/v1/agent/me/assessments/summary", headers=device_headers(h)))
    assert set(body) == {
        "exams",
        "requests",
        "due",
        "results",
        "time_zone",
        "exam_device",
        "badge",
    }
    assert body["results"] == []


def test_no_named_attempt_is_ever_counted_for_another_company(answered):
    h = answered.h
    assert data(h.api("GET", PORTAL, "foreign_emp"))["results"] == []
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciAssignment)) == 14
