# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Result views: bank People tab and the unified per-person table (written, not run).

Rules under test (owner requests 2026-12-13):
- HR and General Admin see everyone; a team leader sees employees whose
  request's frozen team he leads, scores only, never keys.
- Candidates are HR only, and a leader's bank (People tab included) is the
  tests he wrote; any other test is "not found" for him.
- The anonymous staff survey never appears. CSV export is HR only.
- Voided and reset attempts are outside the average and the pass rate.
- The profile tab and the candidate page return the same row shape.
"""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from app.domain.assessments import people as rules
from app.models.hci_content import HciInstrument
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import GOOD, WEAK, approved_code, paired_device, take
from test_assessment_results_admin import roll_bft, submit_open
from test_candidate_admin import cand, candidate_detail  # noqa: F401
from test_candidate_station import Recorder, reveal_candidate_code, setup
from test_candidate_station import take as candidate_take
from test_hci_delivery import source
from test_hci_foundation import data, hci_api  # noqa: F401

ROW_KEYS = {
    "key",
    "track",
    "person",
    "team",
    "instrument",
    "status",
    "origin",
    "request_id",
    "requested_at",
    "attempt_id",
    "taken_at",
    "score_total",
    "passed",
    "sections",
    "feedback",
    "can_view_answers",
    "attempt_count",
    "attempts",
    "can_remove",
}


# ---- pure rules -------------------------------------------------------------------


def facts(status, reset=False, released=False):
    return rules.AttemptFacts(status=status, reset=reset, released=released)


def test_exam_status_follows_request_then_live_attempt():
    assert rules.exam_status("pending_leader", "employee", []) == "waiting_leader"
    assert rules.exam_status("pending_hr", "employee", []) == "waiting_hr"
    assert rules.exam_status("declined", "employee", []) == "declined"
    assert rules.exam_status("approved", "employee", []) == "approved"
    assert rules.exam_status("approved", "hr_assign", []) == "assigned"
    assert rules.exam_status("approved", "employee", [facts("assigned")]) == "opened"
    assert rules.exam_status("approved", "employee", [facts("in_progress")]) == "in_progress"
    assert rules.exam_status("completed", "employee", [facts("submitted")]) == "awaiting_marking"
    released = facts("submitted", released=True)
    assert rules.exam_status("completed", "employee", [released]) == "submitted"
    # Voiding also stamps reset_at; with nothing live the last attempt names the row.
    assert rules.exam_status("approved", "employee", [facts("voided", reset=True)]) == "voided"
    assert rules.exam_status("approved", "employee", [facts("submitted", reset=True)]) == "reset"
    # A later live attempt wins over an earlier reset one.
    assert (
        rules.exam_status("completed", "employee", [facts("submitted", reset=True), released])
        == "submitted"
    )


def test_open_status_and_date_range():
    assert rules.open_status("assigned") == "assigned"
    assert rules.open_status("submitted") == "submitted"
    assert rules.open_status("expired") == "closed"
    day = datetime(2026, 12, 13, 10, tzinfo=UTC)
    assert rules.in_range(None, None, None) is True
    assert rules.in_range(None, day, None) is False
    assert rules.in_range(day, day, None) is True
    assert rules.in_range(day, None, day) is False  # the upper bound is exclusive


def test_summary_has_no_fake_zeroes_and_ignores_unreleased():
    empty = rules.summarize([])
    assert (empty.assigned, empty.taken, empty.average, empty.pass_rate) == (0, 0, None, None)
    summary = rules.summarize(
        [
            ("submitted", 9.0, True),
            ("submitted", 6.0, False),
            ("awaiting_marking", None, None),
            ("voided", None, None),
            ("approved", None, None),
        ]
    )
    assert (summary.assigned, summary.taken) == (5, 3)
    assert (summary.average, summary.pass_rate, summary.scored) == (7.5, 50.0, 2)


# ---- API --------------------------------------------------------------------------


def people(h, instrument_id, query="", actor="hr", status=200):
    response = h.api("GET", f"/assessments/bank/{instrument_id}/people{query}", actor)
    assert response.status_code == status, response.text
    return response.json() if status == 200 else response.json()


def taken_by(h, who, instrument, answers):
    _, code = approved_code(h, who, instrument)
    _, credential = paired_device(h, name=f"Device {uuid4().hex[:4]}")
    attempt_id, _ = take(h, credential, who, code, answers)
    return attempt_id


def author(h, instrument_id, actor="lead"):
    """Make ``actor`` the test's author (a leader's bank is the tests he wrote)."""
    with h.factory() as db:
        db.get(HciInstrument, UUID(instrument_id)).author_admin_user_id = h.admins[actor].id
        db.commit()


def test_hr_sees_everyone_leader_his_frozen_team_only_on_his_own_test(exam):
    h = exam
    instrument = paper(h, "PP-1", level=1)
    taken_by(h, "visible", instrument, GOOD)  # fixture team, 8.0 pass
    hr = people(h, instrument)
    assert hr["data"]["summary"]["assigned"] == 1
    assert hr["data"]["summary"]["average_score"] == 8.0
    assert hr["data"]["summary"]["pass_rate"] == 100.0
    row = hr["data"]["rows"][0]
    assert set(row) == ROW_KEYS
    assert row["person"]["kind"] == "employee" and row["status"] == "submitted"
    assert row["can_view_answers"] is True and row["attempt_count"] == 1
    assert hr["meta"]["total"] == 1

    # Not his test: not found for him.
    people(h, instrument, actor="lead", status=404)
    author(h, instrument)
    lead = people(h, instrument, actor="lead")
    assert [r["person"]["name"] for r in lead["data"]["rows"]] == ["Fixture visible"]
    assert "correct_answer" not in str(lead) and "answer_key" not in str(lead)
    assert lead["data"]["scope"] == "your_teams"


def test_leader_does_not_see_other_teams_and_cannot_export(exam):
    h = exam
    instrument = paper(h, "PP-2", level=1, team="other")
    taken_by(h, "hidden", instrument, GOOD)  # "hidden" is in the other team
    author(h, instrument)
    assert people(h, instrument)["data"]["summary"]["assigned"] == 1
    lead = people(h, instrument, actor="lead")
    assert lead["data"]["rows"] == [] and lead["data"]["summary"]["assigned"] == 0
    assert lead["data"]["summary"]["average_score"] is None
    refused = h.api("GET", f"/assessments/bank/{instrument}/people.csv", "lead")
    assert refused.status_code == 403
    exported = h.api("GET", f"/assessments/bank/{instrument}/people.csv")
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    lines = exported.content.decode("utf-8-sig").splitlines()
    assert lines[0].startswith("Name,Type,Number,Team,Status")
    assert len(lines) == 2 and "@" not in lines[1]  # never an email


def test_reset_attempts_leave_the_average_and_show_in_attempts(exam):
    h = exam
    instrument = paper(h, "PP-3", level=1)
    first = taken_by(h, "visible", instrument, WEAK)  # 6.0
    session = data(h.api("GET", "/assessments/exam-sessions?state=finished"))[0]
    data(
        h.api(
            "POST",
            f"/assessments/attempts/{first}/reset",
            json={"expected_revision": session["revision"], "reason": "Power cut in the room"},
        )
    )
    body = people(h, instrument)["data"]
    row = body["rows"][0]
    assert row["status"] == "reset" and row["score_total"] is None
    assert body["summary"]["average_score"] is None and body["summary"]["pass_rate"] is None
    assert row["attempts"][0]["state"] == "reset" and row["attempt_count"] == 1


def test_filters_status_type_search_and_paging(exam):
    h = exam
    instrument = paper(h, "PP-4", level=1)
    taken_by(h, "visible", instrument, GOOD)
    assert people(h, instrument, "?status=submitted")["meta"]["total"] == 1
    assert people(h, instrument, "?status=waiting_hr")["meta"]["total"] == 0
    assert people(h, instrument, "?person_type=candidate")["meta"]["total"] == 0
    assert people(h, instrument, "?search=VISIBLE")["meta"]["total"] == 1
    assert people(h, instrument, "?search=nobody")["meta"]["total"] == 0
    assert people(h, instrument, "?taken_from=2000-01-01&taken_to=2000-01-02")["meta"]["total"] == 0
    assert people(h, instrument, "?status=nonsense", status=422)
    assert people(h, instrument, "?page_size=1&page=2")["data"]["rows"] == []


def test_staff_survey_never_appears(exam):
    h = exam
    survey = source(h, code="JS", module="M4", classification="anonymous")
    with h.factory() as db:
        db.get(HciInstrument, UUID(survey["instrument_id"])).assessment_kind = "staff_survey"
        db.commit()
    people(h, survey["instrument_id"], status=404)


def test_open_papers_are_hr_only_and_profile_rows_share_the_shape(exam, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    h = exam
    roll_bft(h)
    submit_open(h, "visible")
    employee_id = h.employees["visible"].id
    profile = data(h.api("GET", f"/assessments/employees/{employee_id}/assessments"))
    rows = {row["instrument"]["code"]: row for row in profile["assessments"]}
    assert rows["BFT"]["track"] == "open" and rows["BFT"]["status"] == "submitted"
    assert rows["BFT"]["can_view_answers"] is False
    assert all(set(row) == ROW_KEYS for row in profile["assessments"])
    # Existing fields of the tab are kept.
    assert {"results", "requests", "progress", "open_assessments", "plan"} <= set(profile)
    lead = data(h.api("GET", f"/assessments/employees/{employee_id}/assessments", "lead"))
    assert all(row["track"] == "exam" for row in lead["assessments"])


def test_candidate_rows_match_the_shape_and_are_hr_only(cand):
    h = cand
    candidate, password, credential = setup(h, exams=[h.paper_a])
    call = Recorder(h, credential)
    token = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    code = reveal_candidate_code(h, candidate["id"])["code"]
    listed = data(call("POST", "/candidate/unlock", token, json={"code": code}))
    candidate_take(call, token, listed["exams"][0]["request_id"])

    hr = candidate_detail(h, candidate["id"])
    assert all(set(row) == ROW_KEYS for row in hr["assessments"])
    row = hr["assessments"][0]
    assert row["person"]["kind"] == "candidate" and row["person"]["code"].startswith("CAND-")
    assert row["status"] == "submitted" and row["can_view_answers"] is True
    assert "exams" in hr  # existing field kept

    # Candidates are HR only: no candidate page and no candidate row for a
    # leader, even the leader of the team applied to and on his own test.
    refused = h.api("GET", f"/assessments/candidates/{candidate['id']}", "lead")
    assert refused.status_code == 403
    rows = people(h, h.paper_a)["data"]["rows"]
    assert [r["person"]["kind"] for r in rows] == ["candidate"]
    assert rows[0]["team"]["id"] == str(h.team_id)
    author(h, h.paper_a)
    assert people(h, h.paper_a, actor="lead")["data"]["rows"] == []
