# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 013 admin results list and profile tab (HR vs team leader).

Synthetic people and papers. Expected values follow spec.md section 3:
- HR's results list shows exam attempts and identified open-track papers
  (questionnaire, conduct, reasoning) with their dimension scores; leaders see
  exam scores of their own teams only.
- The profile tab shows the latest development plan to HR and to a leader of
  the plan's team, and the open-track status list to HR only.
"""

from datetime import date, timedelta
from uuid import UUID, uuid4

from app.core.config import settings
from app.models.assessments import AssessmentDevPlan
from app.models.hci_content import HciInstrument
from app.models.hci_delivery import HciAssignment, HciCampaign
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import GOOD, approved_code, paired_device, take
from test_assessment_survey import employee_headers
from test_hci_delivery import source
from test_hci_foundation import data, hci_api  # noqa: F401


def roll_bft(h):
    version = source(h, code="BFT")
    rolled = data(
        h.api(
            "POST",
            "/assessments/schedule/rollouts",
            json={
                "instrument_id": version["instrument_id"],
                "title": "Synthetic open questionnaire",
                "closes_on": (date.today() + timedelta(days=14)).isoformat(),
                "request_key": f"rollout-{uuid4().hex}",
            },
        ),
        201,
    )
    return version, rolled


def submit_open(h, who="visible", answers=None):
    headers = employee_headers(h, who)
    base = "/api/v1/hci/me/assignments"
    listed = data(h.client.get(base, headers=headers))[0]
    started = data(
        h.client.post(
            f"{base}/{listed['id']}/start",
            headers=headers,
            json={"expected_revision": 1, "consent": True},
        )
    )
    data(
        h.client.post(
            f"{base}/{listed['id']}/submit",
            headers=headers,
            json={
                "expected_revision": started["revision"],
                "answers": answers or {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3},
            },
        )
    )
    return listed["id"]


def results(h, query="", actor="hr"):
    response = h.api("GET", "/assessments/results" + query, actor)
    assert response.status_code == 200, response.text
    return response.json()


def test_hr_results_mix_exam_and_open_papers_leaders_see_exams_only(exam, monkeypatch):
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = exam
    one = paper(h, "PY-1", level=1)
    _, code = approved_code(h, "visible", one)
    _, credential = paired_device(h)
    exam_attempt, _ = take(h, credential, "visible", code, GOOD)
    roll_bft(h)
    open_attempt = submit_open(h, "visible")

    hr = results(h)
    assert hr["meta"]["total"] == 2
    rows = {row["attempt_id"]: row for row in hr["data"]}
    assert rows[exam_attempt]["track"] == "exam"
    assert (rows[exam_attempt]["score_total"], rows[exam_attempt]["state"]) == (8.0, "released")
    opened = rows[open_attempt]
    assert opened["track"] == "open" and opened["state"] == "submitted"
    assert opened["exam"]["code"] == "BFT" and opened["exam"]["kind"] == "questionnaire"
    assert opened["exam"]["subject"] is None and opened["exam"]["level"] is None
    assert (opened["score_total"], opened["passed"], opened["pass_mark"]) == (None, None, None)
    # Mean of 6, 7, 8 and reverse-scored 3 on the source's 1-10 scale.
    assert {s["name"]: s["score"] for s in opened["sections"]} == {"Orientation": 7.3}
    assert opened["employee"]["name"] == "Fixture visible"
    assert "answers" not in str(opened) and "Q1" not in str(opened)

    # Kind, team and employee filters apply to both tracks.
    only_open = results(h, "?kind=questionnaire")["data"]
    assert [row["attempt_id"] for row in only_open] == [open_attempt]
    only_exam = results(h, "?kind=exam")["data"]
    assert [row["attempt_id"] for row in only_exam] == [exam_attempt]
    in_team = results(h, f"?team_id={h.team_id}")["data"]
    assert {row["attempt_id"] for row in in_team} == {exam_attempt, open_attempt}
    assert results(h, f"?team_id={h.other_team_id}")["data"] == []
    hidden = h.employees["hidden"].id
    assert results(h, f"?employee_id={hidden}")["data"] == []

    # The leader keeps exam scores only, even when asking for the open kind.
    lead = results(h, actor="lead")
    assert [row["attempt_id"] for row in lead["data"]] == [exam_attempt]
    assert results(h, "?kind=questionnaire", actor="lead")["data"] == []

    # Deleted answers leave the list (DELETE is HR only, owned by the open track).
    assert h.api("DELETE", f"/assessments/attempts/{open_attempt}", "lead").status_code == 403
    data(h.api("DELETE", f"/assessments/attempts/{open_attempt}"))
    assert [row["attempt_id"] for row in results(h)["data"]] == [exam_attempt]


def test_anonymous_and_checkin_papers_never_join_the_results_list(exam, monkeypatch):
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = exam
    roll_bft(h)
    attempt = submit_open(h, "visible")
    assert [row["attempt_id"] for row in results(h)["data"]] == [attempt]
    # Same submission once its paper is a check-in kind: not listed here.
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(attempt))
        campaign = db.get(HciCampaign, row.campaign_id)
        instrument = db.query(HciInstrument).filter_by(company_id=h.company_id, code="BFT").one()
        instrument.assessment_kind = "checkin"
        db.commit()
        assert results(h)["data"] == []
        instrument.assessment_kind = "questionnaire"
        campaign.classification = "anonymous"
        db.commit()
    assert results(h)["data"] == []


def add_plan(h, team_id, period, status="draft", trigger="monthly"):
    with h.factory() as db:
        plan = AssessmentDevPlan(
            company_id=h.company_id,
            employee_id=h.employees["visible"].id,
            team_id=team_id,
            period=period,
            status=status,
            trigger=trigger,
            language="en",
            leader_note="Synthetic note",
        )
        db.add(plan)
        db.commit()
        return str(plan.id)


def profile(h, actor="hr", who="visible"):
    response = h.api("GET", f"/assessments/employees/{h.employees[who].id}/assessments", actor)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_profile_tab_plan_for_hr_and_team_leader_open_list_for_hr(exam, monkeypatch):
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = exam
    assert profile(h)["plan"] is None and profile(h, "lead")["plan"] is None
    roll_bft(h)
    submit_open(h, "visible")
    opened = profile(h)["open_assessments"]
    assert [(row["instrument_code"], row["kind"], row["status"]) for row in opened] == [
        ("BFT", "questionnaire", "submitted")
    ]
    assert profile(h, "lead")["open_assessments"] is None

    # Latest non-superseded, non-test plan wins.
    add_plan(h, h.team_id, date(2026, 10, 1))
    add_plan(h, h.team_id, date(2026, 12, 1), status="superseded")
    add_plan(h, h.team_id, date(2026, 12, 1), trigger="test")
    latest = add_plan(h, h.team_id, date(2026, 11, 1), status="published")
    for actor in ("hr", "lead"):
        plan = profile(h, actor)["plan"]
        assert (plan["id"], plan["period"], plan["status"]) == (latest, "2026-11-01", "published")
        assert plan["team"]["id"] == str(h.team_id)
        assert plan["note_for_team_leader"] == "Synthetic note"

    # A newer plan owned by another team: HR sees it, the leader keeps his team's.
    other = add_plan(h, h.other_team_id, date(2027, 1, 1))
    assert profile(h)["plan"]["id"] == other
    assert profile(h, "lead")["plan"]["id"] == latest
