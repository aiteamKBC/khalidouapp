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
from test_assessment_station import WEAK, approved_code, take
from test_assessment_survey import employee_headers
from test_candidate_admin import cand, candidate_detail  # noqa: F401
from test_candidate_station import Recorder, setup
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
    attempt_id, _ = take(h, who, code, answers)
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
    candidate, password = setup(h, exams=[h.paper_a])
    call = Recorder(h)
    token = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    listed = data(call("GET", "/exams", token))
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

    # His exam session has no admin route: the answer sheet is not reachable.
    refused = h.client.get(
        f"/api/v1/assessments/attempts/{attempt_id}/answers",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert refused.status_code in (401, 403)


def test_person_marked_attempt_shows_right_wrong_from_the_key(exam):
    """Owner, 15 Dec: display by the question, not the attempt's marker mode."""
    from test_assessment_exam import paper as make_paper

    h = exam
    unlink_leader_employee(h)
    instrument = make_paper(h, "AS-HUM", level=1, free_text=True, marker_mode="human")
    _, code = approved_code(h, "visible", instrument)
    # Q4 left blank: not answered. W1 is the typed question.
    answers = {**{k: v for k, v in WEAK.items() if k != "Q4"}, "W1": "My design answer"}
    attempt_id, _ = take(h, "visible", code, answers)
    queue = h.api("GET", "/assessments/marking", "hr").json()["data"]
    entry = next(row for row in queue if row["attempt_id"] == attempt_id)
    # A person marks all six; Q1 (right) gets 0 and Q2 (wrong) gets 1 on purpose.
    given = {"Q1": 0, "Q2": 1, "Q3": 1, "Q4": 0, "Q5": 1, "W1": 3}
    released = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/marks",
        "hr",
        json={
            "expected_revision": entry["revision"],
            "marks": [{"item_id": key, "mark": mark} for key, mark in given.items()],
        },
    )
    assert released.status_code == 200, released.text
    stored_total = released.json()["data"]["score_total"]

    body = sheet(h, attempt_id)
    items = {row["item_id"]: row for row in body["items"]}
    assert {key: row["outcome"] for key, row in items.items()} == {
        "Q1": "correct",
        "Q2": "wrong",
        "Q3": "correct",
        "Q4": "blank",
        "Q5": "correct",
        "W1": "marked",
    }
    outcomes = [row["outcome"] for row in body["items"]]
    counts = {name: outcomes.count(name) for name in ("correct", "wrong", "blank", "marked")}
    assert counts == {"correct": 3, "wrong": 1, "blank": 1, "marked": 1}
    assert sum(counts.values()) == len(body["items"])
    # Display only: every saved mark is still shown and the total is unchanged.
    assert {key: row["mark"] for key, row in items.items()} == {
        key: float(mark) for key, mark in given.items()
    }
    assert body["score_total"] == stored_total
    # A saved mark that disagrees with the key gets the HR note.
    assert items["Q1"]["mark_differs"] is True and items["Q2"]["mark_differs"] is True
    assert items["Q3"]["mark_differs"] is False and items["Q4"]["mark_differs"] is False
    assert "mark_differs" not in items["W1"]
    assert items["Q1"]["correct_answer"] == KEYS["Q1"]

    # The leader sees right / wrong but never the key or the note.
    led = sheet(h, attempt_id, actor="lead")
    for row in led["items"]:
        assert "correct_answer" not in row and "mark_differs" not in row
    assert {row["item_id"]: row["outcome"] for row in led["items"]}["Q2"] == "wrong"


def test_auto_marked_attempt_counts_are_unchanged(exam):
    h = exam
    body = sheet(h, taken(h))
    outcomes = [row["outcome"] for row in body["items"]]
    assert outcomes.count("correct") == 3 and outcomes.count("wrong") == 2
    assert all("mark_differs" not in row for row in body["items"])


def test_blank_means_nothing_spaces_or_only_punctuation():
    from app.services.assessment_results import is_blank_answer

    for value in (None, "", "   ", " ?! ", "...", "،؟"):
        assert is_blank_answer(value) is True
    for value in ("A", "0", "3/4", "نعم", 0, 1.5):
        assert is_blank_answer(value) is False
