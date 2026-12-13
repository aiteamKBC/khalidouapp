# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 014 agent A: candidate admin API (create, scope, email, secrets, flag).

Black-box over HTTP with synthetic people and papers. Expected values come
from specs/014-candidate-assessments/spec.md and contracts.md, not from the
implementation.
"""

import json
import logging
from datetime import datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.core.security import verify_password
from app.domain.assessments.candidates import add_months
from app.models import AuditLog, Employee, TeamMember
from app.models.assessments import AssessmentCandidate, AssessmentExamRequest
from test_assessment_exam import exam, paper  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

CANDIDATE_DOMAIN = "synthetic-candidates.org"
HR_ONLY = {"email", "phone", "employee_code", "delete_after", "revision"}


@pytest.fixture()
def cand(exam, monkeypatch):  # noqa: F811
    from app.core.config import settings

    monkeypatch.setattr(settings, "candidates_enabled", True)
    h = exam
    # Exam-track papers from any team: not mapped to a team on purpose.
    h.paper_a = paper(h, "CA1", team=None)
    h.paper_b = paper(h, "CB1", team=None)
    return h


def candidate_email() -> str:
    return f"cand-{uuid4().hex[:10]}@{CANDIDATE_DOMAIN}"


def create_candidate(
    h, *, email=None, exams=(), team=None, name="Synthetic Candidate", actor="hr"
):
    return h.api(
        "POST",
        "/assessments/candidates",
        actor,
        json={
            "name": name,
            "email": email or candidate_email(),
            "phone": "+20 100 000 0000",
            "position": "Python developer",
            "applied_team_id": str(team) if team else None,
            "interview_date": "2026-12-20",
            "instrument_ids": [str(value) for value in exams],
            "request_key": f"cand-{uuid4()}",
        },
    )


def new_candidate(h, **kwargs) -> dict:
    """Created body: {"candidate": CandidateDetail, "temporary_password", ...}."""
    return data(create_candidate(h, **kwargs), 201)


def error(response):
    return response.status_code, response.json()["error"]["code"]


def candidate_detail(h, candidate_id, actor="hr"):
    return data(h.api("GET", f"/assessments/candidates/{candidate_id}", actor))


def set_outcome(h, candidate_id, outcome, actor="hr"):
    current = candidate_detail(h, candidate_id)
    return h.api(
        "POST",
        f"/assessments/candidates/{candidate_id}/outcome",
        actor,
        json={"outcome": outcome, "expected_revision": current["revision"]},
    )


def all_audit(h) -> list[AuditLog]:
    with h.factory() as db:
        return list(db.scalars(select(AuditLog).where(AuditLog.company_id == h.company_id)))


# ---- create ----------------------------------------------------------------------


def test_create_returns_the_password_once_and_stores_only_its_hash(cand):
    h = cand
    created = new_candidate(h, exams=[h.paper_a, h.paper_b], team=h.team_id)
    password = created["temporary_password"]
    # 12 symbols in three groups of four.
    assert len(password) == 14 and password.count("-") == 2
    candidate = created["candidate"]
    assert candidate["employee_code"] == "CAND-0001"
    assert candidate["exams_assigned"] == 2 and candidate["exams_done"] == 0
    assert candidate["applied_team"]["id"] == str(h.team_id)
    assert candidate["password_issued_at"] and candidate["can_sign_in"] is True
    assert candidate["days_left"] == 14
    with h.factory() as db:
        employee = db.get(Employee, UUID(candidate["id"]))
        record = db.scalar(
            select(AssessmentCandidate).where(AssessmentCandidate.employee_id == employee.id)
        )
        assert employee.status == "candidate"
        assert employee.portal_password_hash is None
        assert employee.primary_team_id is None
        assert record.temp_password_hash != password
        assert verify_password(password, record.temp_password_hash)
        # Not a team member until hired.
        assert db.scalar(select(TeamMember).where(TeamMember.employee_id == employee.id)) is None
        requests = list(
            db.scalars(
                select(AssessmentExamRequest).where(
                    AssessmentExamRequest.employee_id == employee.id
                )
            )
        )
        assert {row.instrument_id for row in requests} == {
            UUID(h.paper_a),
            UUID(h.paper_b),
        }
        assert {(row.origin, row.status, row.team_id) for row in requests} == {
            ("hr_assign", "approved", h.team_id)
        }
    # Never shown again.
    again = h.api("GET", f"/assessments/candidates/{candidate['id']}")
    assert "temporary_password" not in again.json()["data"]
    assert password not in again.text
    listed = h.api("GET", "/assessments/candidates")
    assert password not in listed.text
    assert [row["id"] for row in data(listed)] == [candidate["id"]]


def test_new_password_replaces_the_old_one(cand):
    h = cand
    created = new_candidate(h)
    candidate_id = created["candidate"]["id"]
    revision = created["candidate"]["revision"]
    stale = h.api(
        "POST",
        f"/assessments/candidates/{candidate_id}/password",
        json={"expected_revision": revision + 5},
    )
    assert error(stale) == (409, "HCI_REVISION_CONFLICT")
    fresh = data(
        h.api(
            "POST",
            f"/assessments/candidates/{candidate_id}/password",
            json={"expected_revision": revision},
        )
    )
    assert fresh["temporary_password"] != created["temporary_password"]
    with h.factory() as db:
        record = db.scalar(
            select(AssessmentCandidate).where(
                AssessmentCandidate.employee_id == UUID(candidate_id)
            )
        )
        assert verify_password(fresh["temporary_password"], record.temp_password_hash)
        assert not verify_password(created["temporary_password"], record.temp_password_hash)


def test_candidate_codes_count_up_in_the_company(cand):
    h = cand
    codes = [new_candidate(h)["candidate"]["employee_code"] for _ in range(3)]
    assert codes == ["CAND-0001", "CAND-0002", "CAND-0003"]
    with h.factory() as db:
        db.add(
            Employee(
                company_id=h.company_id,
                name="Imported",
                email=f"imported@{CANDIDATE_DOMAIN}",
                employee_code="CAND-0007",
                status="candidate",
            )
        )
        db.commit()
    assert new_candidate(h)["candidate"]["employee_code"] == "CAND-0008"
    # Another company numbers on its own (no shared sequence).
    with h.factory() as db:
        assert (
            db.scalar(
                select(Employee).where(
                    Employee.company_id == h.other_company_id,
                    Employee.employee_code.like("CAND-%"),
                )
            )
            is None
        )


def test_email_must_be_free_across_employees_admins_and_candidates(cand):
    h = cand
    # An employee (case-insensitive).
    taken = create_candidate(h, email=h.employees["visible"].email.upper())
    assert error(taken) == (409, "CANDIDATE_EMAIL_TAKEN")
    assert "employee" in taken.json()["error"]["message"]
    # An admin user: portal identity checks match by email, so refuse it too.
    admin = create_candidate(h, email=h.admins["hr"].email)
    assert error(admin) == (409, "CANDIDATE_EMAIL_TAKEN")
    assert "admin" in admin.json()["error"]["message"]
    # Another open candidate.
    email = candidate_email()
    first = new_candidate(h, email=email)
    duplicate = create_candidate(h, email=email.upper())
    assert error(duplicate) == (409, "CANDIDATE_EMAIL_TAKEN")
    assert "open candidate" in duplicate.json()["error"]["message"]
    # A past candidate whose record is kept until its deletion date.
    decided = data(set_outcome(h, first["candidate"]["id"], "not_hired"))
    until = decided["delete_after"][:10]
    past = create_candidate(h, email=email)
    assert error(past) == (409, "CANDIDATE_EMAIL_TAKEN")
    assert until in past.json()["error"]["message"]
    # The other company's employee email is not this company's business.
    assert create_candidate(h, email=h.employees["foreign"].email).status_code == 201


# ---- scope -----------------------------------------------------------------------


def test_leader_sees_only_candidates_of_his_teams_without_hr_fields(cand):
    h = cand
    mine = new_candidate(h, team=h.team_id, name="Mine", exams=[h.paper_a])["candidate"]
    other = new_candidate(h, team=h.other_team_id, name="Other")["candidate"]
    none = new_candidate(h, name="No team")["candidate"]
    rows = data(h.api("GET", "/assessments/candidates?status=all", "lead"))
    assert [row["id"] for row in rows] == [mine["id"]]
    assert not HR_ONLY & set(rows[0])
    detail = candidate_detail(h, mine["id"], "lead")
    assert not HR_ONLY & set(detail)
    assert not {"code", "password_issued_at", "can_sign_in"} & set(detail)
    # Results fields are present for the leader of the applied team.
    assert {"score_total", "passed", "sections"} <= set(detail["exams"][0])
    for candidate in (other, none):
        refused = h.api("GET", f"/assessments/candidates/{candidate['id']}", "lead")
        assert error(refused) == (404, "CANDIDATE_NOT_FOUND")
    # HR sees all three with HR fields.
    hr_rows = data(h.api("GET", "/assessments/candidates?status=all"))
    assert {row["id"] for row in hr_rows} == {mine["id"], other["id"], none["id"]}
    assert HR_ONLY <= set(hr_rows[0])
    # Leaders and admins without a team cannot write or read.
    assert error(create_candidate(h, actor="lead")) == (403, "ASSESSMENTS_FORBIDDEN")
    assert error(h.api("GET", "/assessments/candidates", "empty")) == (
        403,
        "ASSESSMENTS_FORBIDDEN",
    )
    for path in ("/password", "/code"):
        response = h.api(
            "POST",
            f"/assessments/candidates/{mine['id']}{path}",
            "lead",
            json={"expected_revision": 1},
        )
        assert error(response) == (403, "ASSESSMENTS_FORBIDDEN")
    # Another company never sees them.
    assert error(h.api("GET", f"/assessments/candidates/{mine['id']}", "foreign")) == (
        404,
        "CANDIDATE_NOT_FOUND",
    )


def test_list_filters_by_outcome_and_search(cand):
    h = cand
    open_one = new_candidate(h, name="Alpha Open")["candidate"]
    gone = new_candidate(h, name="Beta Gone")["candidate"]
    data(set_outcome(h, gone["id"], "not_hired"))
    assert [row["id"] for row in data(h.api("GET", "/assessments/candidates"))] == [
        open_one["id"]
    ]
    assert [
        row["id"] for row in data(h.api("GET", "/assessments/candidates?status=not_hired"))
    ] == [gone["id"]]
    found = data(h.api("GET", "/assessments/candidates?status=all&search=beta"))
    assert [row["id"] for row in found] == [gone["id"]]


# ---- exams, expiry -----------------------------------------------------------------


def test_exam_options_add_and_remove_exams(cand):
    h = cand
    options = data(h.api("GET", "/assessments/candidates/exam-options"))
    assert {h.paper_a, h.paper_b} <= {row["instrument_id"] for row in options}
    assert error(h.api("GET", "/assessments/candidates/exam-options", "lead")) == (
        403,
        "ASSESSMENTS_FORBIDDEN",
    )
    candidate = new_candidate(h, exams=[h.paper_a])["candidate"]
    added = data(
        h.api(
            "POST",
            f"/assessments/candidates/{candidate['id']}/exams",
            json={
                "instrument_ids": [h.paper_b],
                "expected_revision": candidate["revision"],
                "request_key": f"add-{uuid4()}",
            },
        )
    )
    assert added["exams_assigned"] == 2
    again = h.api(
        "POST",
        f"/assessments/candidates/{candidate['id']}/exams",
        json={
            "instrument_ids": [h.paper_b],
            "expected_revision": added["revision"],
            "request_key": f"add-{uuid4()}",
        },
    )
    assert error(again) == (409, "ASSESSMENT_REQUEST_OPEN")
    exam_b = next(row for row in added["exams"] if row["instrument_id"] == h.paper_b)
    assert exam_b["state"] == "not_started" and exam_b["can_remove"] is True
    removed = data(
        h.api(
            "DELETE",
            f"/assessments/candidates/{candidate['id']}/exams/{exam_b['request_id']}"
            f"?expected_revision={added['revision']}",
        )
    )
    assert removed["exams_assigned"] == 1
    assert [row["instrument_id"] for row in removed["exams"]] == [h.paper_a]


def test_extend_moves_expiry_and_recomputes_deletion(cand):
    h = cand
    candidate = new_candidate(h)["candidate"]
    expires = datetime.fromisoformat(candidate["account_expires_at"])
    assert datetime.fromisoformat(candidate["delete_after"]) == add_months(expires, 6)
    extended = data(
        h.api(
            "POST",
            f"/assessments/candidates/{candidate['id']}/extend",
            json={"days": 10, "expected_revision": candidate["revision"]},
        )
    )
    new_expiry = datetime.fromisoformat(extended["account_expires_at"])
    assert new_expiry - expires == timedelta(days=10)
    assert datetime.fromisoformat(extended["delete_after"]) == add_months(new_expiry, 6)
    too_long = h.api(
        "POST",
        f"/assessments/candidates/{candidate['id']}/extend",
        json={"days": 91, "expected_revision": extended["revision"]},
    )
    assert too_long.status_code == 422


def test_not_hired_schedules_deletion_six_months_after_the_decision(cand):
    h = cand
    candidate = new_candidate(h)["candidate"]
    decided = data(set_outcome(h, candidate["id"], "not_hired"))
    assert decided["outcome"] == "not_hired" and decided["can_sign_in"] is False
    outcome_at = datetime.fromisoformat(decided["outcome_at"])
    assert datetime.fromisoformat(decided["delete_after"]) == add_months(outcome_at, 6)
    assert error(set_outcome(h, candidate["id"], "hired")) == (409, "CANDIDATE_DECIDED")
    extend = h.api(
        "POST",
        f"/assessments/candidates/{candidate['id']}/extend",
        json={"days": 5, "expected_revision": decided["revision"]},
    )
    assert error(extend) == (409, "CANDIDATE_DECIDED")


# ---- flag, secrets ------------------------------------------------------------------


def test_flag_off_hides_every_candidate_route(cand, monkeypatch):
    from app.core.config import settings

    h = cand
    candidate = new_candidate(h)["candidate"]
    base = f"/assessments/candidates/{candidate['id']}"
    calls = [
        ("GET", "/assessments/candidates"),
        ("GET", "/assessments/candidates/exam-options"),
        ("POST", "/assessments/candidates"),
        ("GET", base),
        ("PATCH", base),
        ("POST", f"{base}/exams"),
        ("DELETE", f"{base}/exams/{uuid4()}?expected_revision=1"),
        ("POST", f"{base}/password"),
        ("POST", f"{base}/code"),
        ("POST", f"{base}/extend"),
        ("POST", f"{base}/outcome"),
        ("DELETE", f"{base}?confirm=x"),
    ]
    for switch in ("candidates_enabled", "assessments_enabled"):
        monkeypatch.setattr(settings, switch, False)
        for method, path in calls:
            response = h.api(method, path, json={})
            assert response.status_code == 404, (switch, method, path)
        for method, path in (
            ("POST", "/candidate/unlock"),
            ("GET", "/candidate/exams"),
            ("POST", f"/candidate/exams/{uuid4()}/open"),
        ):
            response = h.client.request(method, "/api/v1/exam-station" + path, json={})
            assert response.status_code == 404, (switch, method, path)
        monkeypatch.setattr(settings, switch, True)


def test_secrets_never_reach_audit_entries_or_logs(cand, caplog):
    from test_candidate_station import candidate_sign_in, paired_device, unlock

    h = cand
    caplog.set_level(logging.DEBUG)
    created = new_candidate(h, exams=[h.paper_a], team=h.team_id)
    candidate = created["candidate"]
    fresh = data(
        h.api(
            "POST",
            f"/assessments/candidates/{candidate['id']}/password",
            json={"expected_revision": candidate["revision"]},
        )
    )
    code = data(h.api("POST", f"/assessments/candidates/{candidate['id']}/code"))["code"]
    _, credential = paired_device(h)
    token = candidate_sign_in(h, credential, candidate["email"], fresh["temporary_password"])
    unlock(h, credential, token, code)
    secrets = [created["temporary_password"], fresh["temporary_password"], code]
    rows = all_audit(h)
    actions = {row.action for row in rows}
    assert {"candidate.created", "candidate.password_issued", "candidate.code_revealed"} <= actions
    for row in rows:
        text = json.dumps(
            {"details": row.details, "name": row.entity_name}, default=str
        )
        for secret in secrets:
            assert secret not in text
            assert secret.replace("-", "") not in text
        if row.action.startswith("candidate."):
            # The CAND code identifies him; his name and email are not kept.
            assert row.entity_name == candidate["employee_code"]
            assert candidate["email"] not in text
    for secret in secrets:
        assert secret not in caplog.text
        assert secret.replace("-", "") not in caplog.text


def test_hr_delete_needs_the_name_and_keeps_hired_people(cand):
    h = cand
    candidate = new_candidate(h, name="Delete Me", exams=[h.paper_a])["candidate"]
    wrong = h.api("DELETE", f"/assessments/candidates/{candidate['id']}?confirm=Someone")
    assert error(wrong) == (422, "CANDIDATE_CONFIRM_MISMATCH")
    assert (
        h.api(
            "DELETE", f"/assessments/candidates/{candidate['id']}?confirm=delete%20me"
        ).status_code
        == 204
    )
    with h.factory() as db:
        assert db.get(Employee, UUID(candidate["id"])) is None
        assert (
            db.scalar(
                select(AssessmentExamRequest).where(
                    AssessmentExamRequest.employee_id == UUID(candidate["id"])
                )
            )
            is None
        )
    assert "candidate.deleted" in {row.action for row in all_audit(h)}
    hired = new_candidate(h, name="Hired One", team=h.team_id)["candidate"]
    assert data(set_outcome(h, hired["id"], "hired"))["employee_id"] == hired["id"]
    refused = h.api("DELETE", f"/assessments/candidates/{hired['id']}?confirm=Hired%20One")
    assert error(refused) == (409, "CANDIDATE_DECIDED")


def test_candidate_is_not_a_staff_member_in_spec_013_lists(cand):
    h = cand
    candidate = new_candidate(h, exams=[h.paper_a], team=h.team_id)["candidate"]
    requests = data(h.api("GET", "/assessments/exam-requests?page_size=100"))
    assert candidate["id"] not in {row["employee"]["id"] for row in requests}
    sessions = data(h.api("GET", "/assessments/exam-sessions?page_size=100"))
    assert candidate["id"] not in {row["employee"]["id"] for row in sessions}
    leader = data(h.api("GET", "/assessments/exam-requests", "lead"))
    assert candidate["id"] not in {row["employee"]["id"] for row in leader}
    # The spec 013 per-exam code and direct assignment refuse a candidate.
    request_id = candidate_detail(h, candidate["id"])["exams"][0]["request_id"]
    per_exam = h.api(
        "POST",
        f"/assessments/exam-requests/{request_id}/code",
        json={"expected_revision": 1},
    )
    assert error(per_exam) == (409, "CANDIDATE_USE_CANDIDATE_CODE")
    direct = h.api(
        "POST",
        "/assessments/exam-assignments",
        json={
            "instrument_id": h.paper_b,
            "employee_ids": [candidate["id"]],
            "request_key": f"direct-{uuid4()}",
        },
    )
    assert direct.status_code == 404
    # No development plan can be generated for him.
    plan = h.api("POST", "/assessments/plans/generate", json={"employee_id": candidate["id"]})
    assert error(plan) == (404, "ASSESSMENTS_NOT_FOUND")
