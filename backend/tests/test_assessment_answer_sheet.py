# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Answer sheet: GET /assessments/attempts/{id}/answers (written, not run yet).

Owner decision 2026-12-13: HR sees each question, the answer given, right /
wrong and the correct answer. The leader of the request's frozen team sees the
same without correct answers, and only scores for a test he can be given
himself. Nobody else, and never the person tested.
"""

from uuid import uuid4

from sqlalchemy import select

from app.models import AdminUser
from app.models.audit_log import AuditLog
from test_assessment_exam import KEYS, exam, paper  # noqa: F401
from test_assessment_station import WEAK, approved_code, paired_device, take
from test_assessment_survey import employee_headers
from test_candidate_admin import cand, candidate_detail  # noqa: F401
from test_candidate_station import Recorder, reveal_candidate_code, setup
from test_candidate_station import take as candidate_take
from test_hci_foundation import data, hci_api  # noqa: F401


def sheet(h, attempt_id, actor="hr", status=200):
    response = h.api("GET", f"/assessments/attempts/{attempt_id}/answers", actor)
    assert response.status_code == status, response.text
    return response.json()["data"] if status == 200 else response.json()


def taken(h, who="visible", answers=WEAK, team="team"):
    # The paper reaches only its team's members (assignment rules, 13 Dec).
    instrument = paper(h, f"AS-{uuid4().hex[:4].upper()}", level=1, team=team)
    _, code = approved_code(h, who, instrument)
    _, credential = paired_device(h, name=f"Device {uuid4().hex[:4]}")
    attempt_id, _ = take(h, credential, who, code, answers)
    return attempt_id


def unlink_leader_employee(h):
    """Without his own employee row nothing can be given to the leader."""
    with h.factory() as db:
        db.get(AdminUser, h.admins["lead"].id).employee_id = None
        db.commit()


def test_hr_sees_answers_right_wrong_and_correct_answers(exam):
    h = exam
    attempt_id = taken(h)
    body = sheet(h, attempt_id)
    assert body["person"]["kind"] == "employee"
    assert body["person"]["name"] == "Fixture visible"
    assert body["keys_included"] is True and body["content_withheld"] is False
    items = {row["item_id"]: row for row in body["items"]}
    assert [row["number"] for row in body["items"]] == list(range(1, len(body["items"]) + 1))
    # WEAK: Q1 A (right), Q2 A (wrong), Q3 C (right), Q4 A (wrong), Q5 0.750 (right).
    assert {key: row["outcome"] for key, row in items.items()} == {
        "Q1": "correct",
        "Q2": "wrong",
        "Q3": "correct",
        "Q4": "wrong",
        "Q5": "correct",
    }
    assert items["Q2"]["answer"] == "A" and items["Q2"]["answer_text"].startswith("Option")
    assert {key: row["correct_answer"] for key, row in items.items()} == KEYS
    assert body["score_total"] == 6.0 and body["passed"] is False


def test_leader_gets_no_correct_answers_and_nothing_for_a_test_he_can_be_given(exam):
    h = exam
    attempt_id = taken(h)
    # The fixture leader is a member of the team the paper targets: withheld.
    withheld = sheet(h, attempt_id, actor="lead")
    assert withheld["content_withheld"] is True
    assert withheld["items"] == [] and withheld["passages"] == []
    assert withheld["keys_included"] is False
    assert withheld["score_total"] == 6.0 and withheld["sections"]
    assert "correct_answer" not in str(withheld)

    unlink_leader_employee(h)
    visible = sheet(h, attempt_id, actor="lead")
    assert visible["content_withheld"] is False and visible["keys_included"] is False
    assert len(visible["items"]) == 5
    assert all("correct_answer" not in row for row in visible["items"])
    assert all("correct_answer_text" not in row for row in visible["items"])
    assert {row["outcome"] for row in visible["items"]} == {"correct", "wrong"}


def test_leader_outside_the_frozen_team_and_employees_are_refused(exam):
    h = exam
    attempt_id = taken(h, who="hidden", team="other")
    unlink_leader_employee(h)
    # "hidden" is in the other team: the leader does not lead the frozen team.
    assert sheet(h, attempt_id, actor="lead", status=404)
    # The employee portal has no answer sheet route at all.
    response = h.client.get(
        f"/api/v1/assessments/attempts/{attempt_id}/answers",
        headers=employee_headers(h, "hidden"),
    )
    assert response.status_code in (401, 403)


def test_unknown_attempt_is_not_found_and_every_view_is_audited(exam):
    h = exam
    sheet(h, uuid4(), status=404)
    attempt_id = taken(h)
    sheet(h, attempt_id)
    sheet(h, attempt_id)
    with h.factory() as db:
        rows = db.scalars(
            select(AuditLog).where(AuditLog.action == "assessment_answer_sheet_viewed")
        ).all()
    assert len(rows) == 2
    assert all("answer" not in str(row.details).replace("answer_sheet", "") for row in rows)


# ---- candidates (spec 014) ---------------------------------------------------------


def test_candidate_answers_for_hr_and_applied_team_leader_never_for_him(cand):
    h = cand
    candidate, password, credential = setup(h, exams=[h.paper_a])
    call = Recorder(h, credential)
    token = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    code = reveal_candidate_code(h, candidate["id"])["code"]
    listed = data(call("POST", "/candidate/unlock", token, json={"code": code}))
    candidate_take(call, token, listed["exams"][0]["request_id"])
    attempt_id = candidate_detail(h, candidate["id"])["exams"][0]["attempt_id"]

    hr = sheet(h, attempt_id)
    assert hr["person"]["kind"] == "candidate"
    assert hr["person"]["code"].startswith("CAND-")
    assert hr["keys_included"] is True and len(hr["items"]) == 5

    # Candidates are HR only (owner decision 2026-12-13), even for the leader
    # of the team he applied to.
    unlink_leader_employee(h)
    assert sheet(h, attempt_id, actor="lead", status=404)

    # His exam-device session has no admin route: the answer sheet is not reachable.
    refused = h.client.get(
        f"/api/v1/assessments/attempts/{attempt_id}/answers",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert refused.status_code in (401, 403)
