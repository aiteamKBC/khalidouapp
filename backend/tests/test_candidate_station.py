# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 014/015 agent A: candidates at /exam (password only), outcome and deletion.

Black-box over HTTP with synthetic people and papers. The papers are the spec
013 ones (5 auto items, pass mark 8.0); GOOD answers score 8.0 by hand.
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import func, select

from app.domain.assessments.candidates import add_months
from app.models import (
    AuditLog,
    EmailDelivery,
    Employee,
    EmployeeInvitation,
    TaskNotification,
    TeamMember,
)
from app.models.assessments import (
    AssessmentCandidate,
    AssessmentCandidateCode,
    AssessmentDevPlan,
    AssessmentExamRequest,
    AssessmentExamStationSession,
)
from app.models.hci_delivery import HciAssignment
from app.services import assessment_candidates, assessment_exams
from test_assessment_exam import (  # noqa: F401
    PASSWORD,
    assert_no_keys,
    exam,
    walk_keys,
)
from test_assessment_station import GOOD, error, station
from test_candidate_admin import cand, candidate_detail, new_candidate, set_outcome  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

# Nothing a candidate can reach may carry any of these keys.
RESULT_KEYS = {
    "score_total",
    "score",
    "passed",
    "sections",
    "pass_mark",
    "result",
    "results",
    "feedback",
    "item_feedback",
    "marks",
    "keys",
    "answer_keys",
    "correct_answer",
    "released_at",
    "last_result",
}


def candidate_sign_in(h, email, password) -> str:
    body = data(station(h, "POST", "/sign-in", json={"email": email, "password": password}))
    assert body["person"] == "candidate" and body["list_open"] is True
    return body["session_token"]


def exams_of(h, token) -> dict:
    return data(station(h, "GET", "/exams", token))


def shift(monkeypatch, delta):
    real = datetime.now(UTC)
    monkeypatch.setattr(assessment_exams, "now", lambda: real + delta)


class Recorder:
    """Every exam response body a candidate received, for the walker."""

    def __init__(self, h):
        self.h, self.bodies = h, []

    def __call__(self, method, path, token=None, **kwargs):
        response = station(self.h, method, path, token, **kwargs)
        if response.content:
            self.bodies.append((path, response.json()))
        return response


def assert_no_result(bodies):
    for path, body in bodies:
        found = RESULT_KEYS & set(walk_keys(body))
        assert not found, (path, found)
        assert_no_keys(body)
        text = json.dumps(body)
        assert "Your result" not in text and "not yet" not in text.lower(), path


def take(call, token, request_id, answers=GOOD):
    intro = data(call("POST", f"/exams/{request_id}/open", token))
    started = data(
        call(
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    data(call("GET", "/attempt", token))
    data(call("GET", "/attempt/intro", token))
    saved = data(
        call(
            "PUT",
            "/attempt/answers",
            token,
            json={"answers": answers, "flags": [], "expected_revision": started["revision"]},
        )
    )
    done = data(
        call(
            "POST",
            "/attempt/submit",
            token,
            json={"answers": answers, "flags": [], "expected_revision": saved["revision"]},
        )
    )
    assert done == {"status": "submitted"}
    return intro


def setup(h, exams=None, team="team"):
    created = new_candidate(
        h,
        exams=exams if exams is not None else [h.paper_a, h.paper_b],
        team=h.team_id if team == "team" else None,
    )
    return created["candidate"], created["temporary_password"]


# ---- sign-in ----------------------------------------------------------------------


def test_candidate_signs_in_with_his_password_alone_and_sees_his_list(cand, monkeypatch):
    h = cand
    candidate, password = setup(h)
    signed = data(
        station(
            h, "POST", "/sign-in", json={"email": candidate["email"].upper(), "password": password}
        )
    )
    assert signed["person"] == "candidate" and signed["name"] == candidate["name"]
    assert signed["list_open"] is True and signed["attempt_id"] is None
    token = signed["session_token"]
    assert token.startswith("kxs_")
    listed = exams_of(h, token)
    assert listed["person"] == "candidate" and listed["name"] == candidate["name"]
    assert listed["all_done"] is False and listed["notice"]["heading"] == "Before you start"
    assert {row["title"] for row in listed["exams"]} == {"Exam CA1", "Exam CB1"}
    assert {row["state"] for row in listed["exams"]} == {"available"}
    assert_no_result([("/exams", listed)])
    # An employee still signs in and is told so.
    employee = data(
        station(
            h,
            "POST",
            "/sign-in",
            json={"email": h.employees["visible"].email, "password": PASSWORD},
        )
    )
    assert employee["person"] == "employee"
    # No portal: neither the portal login nor an exam token opens it.
    portal = h.client.post(
        "/api/v1/employee-auth/login", json={"email": candidate["email"], "password": password}
    )
    assert portal.status_code == 401
    refused = h.client.get(
        "/api/v1/employee-portal/assessments/catalogue",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert refused.status_code == 401
    # Candidates have no code step and HR has no code for them.
    assert error(station(h, "POST", "/redeem", token, json={"code": "ABCD-EFGH"})) == (
        403,
        "EXAM_STATION_EMPLOYEE_ONLY",
    )
    assert error(h.api("POST", f"/assessments/employees/{candidate['id']}/exam-code")) == (
        409,
        "EXAM_CODE_NOT_FOR_CANDIDATES",
    )
    assert h.api("POST", f"/assessments/candidates/{candidate['id']}/code").status_code == 404
    # A wrong password, an unknown email and an expired account answer the same way.
    wrong = station(
        h, "POST", "/sign-in", json={"email": candidate["email"], "password": "WRNG-PASS-WORD"}
    )
    assert error(wrong) == (401, "UNAUTHORIZED")
    unknown = station(
        h, "POST", "/sign-in", json={"email": "no-cand@example.invalid", "password": password}
    )
    assert unknown.json() == wrong.json()
    shift(monkeypatch, timedelta(days=14, seconds=1))
    expired = station(
        h, "POST", "/sign-in", json={"email": candidate["email"], "password": password}
    )
    assert expired.json() == wrong.json()


def test_outcome_closes_sign_in_and_open_sessions(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    exams_of(h, token)
    data(set_outcome(h, candidate["id"], "not_hired"))
    assert error(station(h, "GET", "/exams", token)) == (401, "EXAM_SESSION_ENDED")
    again = station(h, "POST", "/sign-in", json={"email": candidate["email"], "password": password})
    assert error(again) == (401, "UNAUTHORIZED")


def test_reset_password_ends_old_sessions_and_keeps_the_running_exam(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    first = exams_of(h, token)["exams"][0]
    intro = data(station(h, "POST", f"/exams/{first['request_id']}/open", token))
    started = data(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={"answers": {"Q1": "A"}, "flags": [], "expected_revision": started["revision"]},
        )
    )
    current = candidate_detail(h, candidate["id"])
    assert "code" not in current
    reset = data(
        h.api(
            "POST",
            f"/assessments/candidates/{candidate['id']}/password",
            json={"expected_revision": current["revision"]},
        )
    )
    fresh = reset["temporary_password"]
    assert fresh != password
    assert error(station(h, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
    old = station(h, "POST", "/sign-in", json={"email": candidate["email"], "password": password})
    assert error(old) == (401, "UNAUTHORIZED")
    signed = data(
        station(h, "POST", "/sign-in", json={"email": candidate["email"], "password": fresh})
    )
    assert signed["attempt_id"] == intro["attempt_id"]
    view = data(station(h, "GET", "/attempt", signed["session_token"]))
    assert view["answers"] == {"Q1": "A"} and view["deadline"] == started["deadline"]
    with h.factory() as db:
        logged = db.scalars(
            select(AuditLog).where(
                AuditLog.action == "candidate_password_reset",
                AuditLog.entity_id == UUID(candidate["id"]),
            )
        ).all()
        assert len(logged) == 1
        assert password not in json.dumps(logged[0].details or {})
        assert fresh not in json.dumps(logged[0].details or {})
        ended = db.scalar(
            select(AssessmentExamStationSession.end_reason).where(
                AssessmentExamStationSession.employee_id == UUID(candidate["id"]),
                AssessmentExamStationSession.end_reason == "password_reset",
            )
        )
        assert ended == "password_reset"


# ---- taking exams ---------------------------------------------------------------------


def test_two_exams_never_a_result_and_sign_in_closes_after_the_last(cand):
    h = cand
    candidate, password = setup(h)
    call = Recorder(h)
    signed = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )
    token = signed["session_token"]
    listed = data(call("GET", "/exams", token))
    assert listed["name"] == candidate["name"]
    notice = listed["notice"]
    assert "answers" in notice["collected"] and "scores" in notice["collected"]
    # Candidates are HR only (owner decision 2026-12-13); the notice says so, in both languages.
    assert "Only HR" in notice["who_sees"] and "team" not in notice["who_sees"]
    assert notice["who_sees_ar"] and notice["collected_ar"] and "6 أشهر" in notice["deletion_ar"]
    assert "six months" in notice["deletion"] and "not hired" in notice["deletion"]
    exams = {row["title"]: row for row in listed["exams"]}
    assert {row["state"] for row in exams.values()} == {"available"}
    first, second = exams["Exam CA1"], exams["Exam CB1"]
    assert first["time_limit_minutes"] == 30 and first["item_count"] == 5
    intro = take(call, token, first["request_id"])
    assert "No score is shown to you" in " ".join(intro["rules"])
    after = data(call("GET", "/exams", token))
    states = {row["request_id"]: row["state"] for row in after["exams"]}
    assert states == {first["request_id"]: "taken", second["request_id"]: "available"}
    assert after["all_done"] is False
    assert error(call("GET", "/attempt", token)) == (404, "EXAM_NO_ATTEMPT")
    taken = call("POST", f"/exams/{first['request_id']}/open", token)
    assert error(taken) == (409, "EXAM_ALREADY_TAKEN")
    # Still allowed to sign in while one exam is left.
    assert candidate_sign_in(h, candidate["email"], password)
    token = data(
        call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    )["session_token"]
    take(call, token, second["request_id"], answers={"Q1": "B"})
    final = data(call("GET", "/exams", token))
    assert {row["state"] for row in final["exams"]} == {"taken"} and final["all_done"] is True
    # The list is done: the session ends and sign-in is refused like a wrong password.
    assert error(call("GET", "/exams", token)) == (401, "EXAM_SESSION_ENDED")
    closed = call("POST", "/sign-in", json={"email": candidate["email"], "password": password})
    wrong = station(
        h, "POST", "/sign-in", json={"email": candidate["email"], "password": "WRNG-PASS-WORD"}
    )
    assert error(closed) == (401, "UNAUTHORIZED") and closed.json() == wrong.json()
    assert_no_result(call.bodies)
    # HR sees the scores worked by hand (candidates are HR only, 2026-12-13).
    assert h.api("GET", f"/assessments/candidates/{candidate['id']}", "lead").status_code == 403
    detail = candidate_detail(h, candidate["id"], "hr")
    scored = {row["title"]: row for row in detail["exams"]}
    assert (scored["Exam CA1"]["score_total"], scored["Exam CA1"]["passed"]) == ("8.0", True)
    assert scored["Exam CA1"]["state"] == "released"
    # Q1 = B is wrong (key A); nothing else answered -> 0.0.
    assert (scored["Exam CB1"]["score_total"], scored["Exam CB1"]["passed"]) == ("0.0", False)
    assert detail["exams_done"] == 2
    # Never a notice, an email or a plan for a candidate.
    with h.factory() as db:
        employee_id = UUID(candidate["id"])
        assert not db.scalar(
            select(func.count())
            .select_from(TaskNotification)
            .where(TaskNotification.employee_id == employee_id)
        )
        assert not db.scalar(
            select(func.count())
            .select_from(EmailDelivery)
            .where(func.lower(EmailDelivery.recipient) == candidate["email"].lower())
        )
        assert not db.scalar(
            select(func.count())
            .select_from(AssessmentDevPlan)
            .where(AssessmentDevPlan.employee_id == employee_id)
        )
    # Spec 019: HR's Results list now shows his exams as candidate rows; the
    # staff filter (person_type=employee) and leaders still leave him out.
    results = data(h.api("GET", "/assessments/results?page_size=100"))
    mine = [row for row in results if row["employee"]["id"] == candidate["id"]]
    assert len(mine) == 2 and {row["person_type"] for row in mine} == {"candidate"}
    staff = data(h.api("GET", "/assessments/results?page_size=100&person_type=employee"))
    assert candidate["id"] not in {row["employee"]["id"] for row in staff}
    lead_results = data(h.api("GET", "/assessments/results?page_size=100", "lead"))
    assert candidate["id"] not in {row["employee"]["id"] for row in lead_results}


def test_candidate_with_no_exam_cannot_sign_in(cand):
    h = cand
    created = new_candidate(h)
    candidate, password = created["candidate"], created["temporary_password"]
    refused = station(
        h, "POST", "/sign-in", json={"email": candidate["email"], "password": password}
    )
    assert error(refused) == (401, "UNAUTHORIZED")
    assert refused.json()["error"]["message"] == "Email or password is incorrect."


def test_unstarted_exam_returns_to_the_list_after_fifteen_minutes(cand, monkeypatch):
    h = cand
    candidate, password = setup(h, exams=None)
    token = candidate_sign_in(h, candidate["email"], password)
    listed = exams_of(h, token)
    request_id = listed["exams"][0]["request_id"]
    data(station(h, "POST", f"/exams/{request_id}/open", token))
    opened = exams_of(h, token)
    assert opened["exams"][0]["state"] == "in_progress"
    # Another exam cannot be opened while this one is open.
    other = listed["exams"][1]["request_id"]
    busy = station(h, "POST", f"/exams/{other}/open", token)
    assert error(busy) == (409, "EXAM_ATTEMPT_ACTIVE")
    shift(monkeypatch, timedelta(minutes=16))
    later = exams_of(h, token)
    assert later["exams"][0]["state"] == "available"
    detail = candidate_detail(h, candidate["id"])
    voided = next(row for row in detail["exams"] if row["request_id"] == request_id)
    assert voided["state"] == "voided" and voided["can_remove"] is True
    reopened = data(station(h, "POST", f"/exams/{request_id}/open", token))
    assert reopened["attempt_id"] != voided["attempt_id"]


def test_sign_in_again_resumes_the_open_exam(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    request_id = exams_of(h, token)["exams"][0]["request_id"]
    intro = data(station(h, "POST", f"/exams/{request_id}/open", token))
    data(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    again = data(
        station(
            h,
            "POST",
            "/sign-in",
            json={"email": candidate["email"], "password": password},
        )
    )
    assert again["attempt_id"] == intro["attempt_id"]
    assert error(station(h, "GET", "/attempt", token)) == (401, "EXAM_SESSION_ENDED")
    view = data(station(h, "GET", "/attempt", again["session_token"]))
    assert view["status"] == "in_progress"
    assert not RESULT_KEYS & set(walk_keys(view))
    # A started exam cannot be removed by HR.
    current = candidate_detail(h, candidate["id"])
    refused = h.api(
        "DELETE",
        f"/assessments/candidates/{candidate['id']}/exams/{request_id}"
        f"?expected_revision={current['revision']}",
    )
    assert error(refused) == (409, "CANDIDATE_EXAM_STARTED")


# ---- outcome and deletion ----------------------------------------------------------------


def test_hire_converts_him_and_sends_the_invitation(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    listed = exams_of(h, token)
    take(Recorder(h), token, listed["exams"][0]["request_id"])
    hired = data(set_outcome(h, candidate["id"], "hired"))
    assert hired == {"employee_id": candidate["id"], "invitation_sent": True}
    assert error(station(h, "GET", "/exams", token)) == (
        401,
        "EXAM_SESSION_ENDED",
    )
    with h.factory() as db:
        employee_id = UUID(candidate["id"])
        employee = db.get(Employee, employee_id)
        record = db.scalar(
            select(AssessmentCandidate).where(AssessmentCandidate.employee_id == employee_id)
        )
        assert employee.status == "invited" and employee.primary_team_id == h.team_id
        assert db.scalar(
            select(TeamMember).where(
                TeamMember.employee_id == employee_id, TeamMember.team_id == h.team_id
            )
        )
        assert record.outcome == "hired" and record.temp_password_hash is None
        assert record.delete_after is None
        assert db.scalar(
            select(EmployeeInvitation).where(EmployeeInvitation.employee_id == employee_id)
        )
        assert db.scalar(
            select(EmailDelivery).where(
                EmailDelivery.recipient == candidate["email"].lower(),
                EmailDelivery.category == "employee_invitation",
            )
        )
        # His results stay on his record.
        assert (
            db.scalar(
                select(func.count())
                .select_from(HciAssignment)
                .where(
                    HciAssignment.employee_id == employee_id, HciAssignment.status == "submitted"
                )
            )
            == 1
        )
    again = station(h, "POST", "/sign-in", json={"email": candidate["email"], "password": password})
    assert error(again) == (401, "UNAUTHORIZED")
    # The job never deletes a hired candidate.
    with h.factory() as db:
        far = datetime.now(UTC) + timedelta(days=3650)
        assert assessment_candidates.delete_due(db, far, company_id=h.company_id) == 0
        assert db.get(Employee, UUID(candidate["id"])) is not None


def test_scheduled_deletion_removes_everything_and_audits_without_answers(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    listed = exams_of(h, token)
    take(Recorder(h), token, listed["exams"][0]["request_id"])
    decided = data(set_outcome(h, candidate["id"], "not_hired"))
    due = datetime.fromisoformat(decided["delete_after"])
    employee_id = UUID(candidate["id"])
    with h.factory() as db:
        # Not yet due: nothing happens.
        assert assessment_candidates.delete_due(db, due - timedelta(seconds=1)) == 0
        assert assessment_candidates.delete_due(db, due + timedelta(seconds=1)) == 1
    with h.factory() as db:
        for model, column in (
            (Employee, Employee.id),
            (AssessmentCandidate, AssessmentCandidate.employee_id),
            (AssessmentCandidateCode, AssessmentCandidateCode.employee_id),
            (AssessmentExamRequest, AssessmentExamRequest.employee_id),
            (AssessmentExamStationSession, AssessmentExamStationSession.employee_id),
            (HciAssignment, HciAssignment.employee_id),
        ):
            remaining = select(func.count()).select_from(model).where(column == employee_id)
            assert db.scalar(remaining) == 0
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.action == "candidate.deleted_automatically",
                AuditLog.entity_id == employee_id,
            )
        )
        assert audit.admin_user_id is None and audit.details == {"reason": "retention"}
        assert audit.entity_name == candidate["employee_code"]
        text = json.dumps({"details": audit.details, "name": audit.entity_name})
        assert candidate["email"] not in text and candidate["name"] not in text
        assert all(value not in text for value in GOOD.values() if len(value) > 1)
    # The HCI maintenance job reports the step.
    report = data(h.request("POST", "/maintenance"))
    assert report["candidates_deleted"] == 0


def test_no_outcome_deletion_counts_from_the_account_expiry(cand):
    h = cand
    candidate = new_candidate(h, exams=[h.paper_a])["candidate"]
    expires = datetime.fromisoformat(candidate["account_expires_at"])
    assert datetime.fromisoformat(candidate["delete_after"]) == add_months(expires, 6)
    with h.factory() as db:
        assert assessment_candidates.delete_due(db, add_months(expires, 6) - timedelta(days=1)) == 0
        assert assessment_candidates.delete_due(db, add_months(expires, 6) + timedelta(days=1)) == 1


# ---- owner decision: expiry never ends a running exam ----------------------------


def _expire_account_now(h, candidate_id):
    with h.factory() as db:
        row = db.scalar(
            select(AssessmentCandidate).where(AssessmentCandidate.employee_id == UUID(candidate_id))
        )
        row.account_expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()


def test_account_expiry_lets_a_running_exam_finish_and_blocks_new_sign_ins(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    listed = exams_of(h, token)
    first = listed["exams"][0]
    intro = data(station(h, "POST", f"/exams/{first['request_id']}/open", token))
    started = data(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    _expire_account_now(h, candidate["id"])
    # The running exam keeps working: read, autosave and submit.
    data(station(h, "GET", "/attempt", token))
    saved = data(
        station(
            h,
            "PUT",
            "/attempt/answers",
            token,
            json={"answers": GOOD, "flags": [], "expected_revision": started["revision"]},
        )
    )
    done = data(
        station(
            h,
            "POST",
            "/attempt/submit",
            token,
            json={"answers": GOOD, "flags": [], "expected_revision": saved["revision"]},
        )
    )
    assert done == {"status": "submitted"}
    # Once nothing is running, the expired account is closed for everything else.
    assert error(station(h, "GET", "/exams", token)) == (
        401,
        "EXAM_SESSION_ENDED",
    )
    again = station(h, "POST", "/sign-in", json={"email": candidate["email"], "password": password})
    assert error(again) == (401, "UNAUTHORIZED")
    detail = candidate_detail(h, candidate["id"], "hr")
    assert {
        row["state"] for row in detail["exams"] if row["request_id"] == first["request_id"]
    } == {"released"}


def test_account_expiry_does_not_keep_an_unstarted_exam_open(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    listed = exams_of(h, token)
    data(
        station(
            h,
            "POST",
            f"/exams/{listed['exams'][0]['request_id']}/open",
            token,
        )
    )
    _expire_account_now(h, candidate["id"])
    assert error(station(h, "GET", "/attempt/intro", token)) == (
        401,
        "EXAM_SESSION_ENDED",
    )


def test_an_hr_outcome_still_ends_a_running_exam_session(cand):
    h = cand
    candidate, password = setup(h)
    token = candidate_sign_in(h, candidate["email"], password)
    listed = exams_of(h, token)
    intro = data(
        station(
            h,
            "POST",
            f"/exams/{listed['exams'][0]['request_id']}/open",
            token,
        )
    )
    data(
        station(
            h,
            "POST",
            "/attempt/start",
            token,
            json={"language": "en", "expected_revision": intro["revision"]},
        )
    )
    data(set_outcome(h, candidate["id"], "not_hired"))
    assert error(station(h, "GET", "/attempt", token)) == (
        401,
        "EXAM_SESSION_ENDED",
    )


def test_temporary_password_works_as_hr_sees_it(cand):
    """HR's panel shows the password in groups; any case, dashes optional."""
    h = cand
    candidate, password = setup(h)
    typed = password.replace("-", " ").lower()
    token = candidate_sign_in(h, candidate["email"], typed)
    assert token
