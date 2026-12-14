# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 015 section 6: assign several tests at once (one rule per test).

Black-box over HTTP with the synthetic SQLite fixture of the exam tests.
Expected values are worked out by hand from specs/015-exam-access/spec.md
section 6 and contracts.md (``/rules/bulk-assign``), not from the code.

Fixture people: ``visible`` and ``leademp`` in Fixture team (led by admin
``lead``, whose employee row is ``leademp``); ``hidden`` in Other team (no
leader); ``foreign`` in another company.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import AuditLog, Employee
from app.models.assessments import (
    AssessmentAssignmentRule,
    AssessmentCandidate,
    AssessmentExamRequest,
)
from test_assessment_exam import (  # noqa: F401
    exam,
    paper,
)
from test_hci_foundation import data, hci_api  # noqa: F401

PREVIEW = "/assessments/rules/bulk-assign/preview"
SAVE = "/assessments/rules/bulk-assign"


def ids(*rows):
    return [str(row) for row in rows]


def preview(h, body, actor="hr", status=200):
    response = h.api("POST", PREVIEW, actor, json=body)
    assert response.status_code == status, response.text
    body = response.json()
    return body["data"] if status < 300 else body.get("error", body)


def save(h, body, actor="hr", status=201):
    response = h.api("POST", SAVE, actor, json=body)
    assert response.status_code == status, response.text
    body = response.json()
    return body["data"] if status < 300 else body.get("error", body)


def requests_of(h, instrument_id):
    with h.factory() as db:
        return dict(
            db.execute(
                select(AssessmentExamRequest.employee_id, AssessmentExamRequest.status).where(
                    AssessmentExamRequest.company_id == h.company_id,
                    AssessmentExamRequest.instrument_id == UUID(instrument_id),
                )
            ).all()
        )


def rules_of(h, instrument_id):
    with h.factory() as db:
        return db.scalars(
            select(AssessmentAssignmentRule).where(
                AssessmentAssignmentRule.company_id == h.company_id,
                AssessmentAssignmentRule.instrument_id == UUID(instrument_id),
            )
        ).all()


def created_audits(h):
    with h.factory() as db:
        return db.scalars(
            select(AuditLog).where(
                AuditLog.company_id == h.company_id,
                AuditLog.action == "assessment_rule_created",
            )
        ).all()


def add_candidate(h):
    with h.factory() as db:
        candidate = Employee(
            company_id=h.company_id,
            name="Synthetic candidate",
            email="candidate@example.invalid",
            employee_code="cand-1",
            status="candidate",
        )
        db.add(candidate)
        db.flush()
        db.add(
            AssessmentCandidate(
                company_id=h.company_id,
                employee_id=candidate.id,
                position="Synthetic role",
                account_expires_at=datetime.now(UTC) + timedelta(days=30),
                created_by_admin_user_id=h.admins["hr"].id,
            )
        )
        db.commit()
        return candidate.id


# ---- HR ----------------------------------------------------------------------------------


def test_hr_assigns_several_tests_to_named_people(exam):
    h = exam
    first = paper(h, "PY-1", level=1, team=None)
    second = paper(h, "PY-2", level=2, team=None)
    visible, hidden = h.employees["visible"].id, h.employees["hidden"].id
    body = {"instrument_ids": [first, second], "employee_ids": ids(visible, hidden, visible)}
    shown = preview(h, body)
    assert shown["reach"] == 2 and shown["refused"] == []
    assert len(shown["people"]) == 2 and all(row["name"] for row in shown["people"])
    assert {row["employee_id"] for row in shown["people"]} == set(ids(visible, hidden))
    teams = {row["employee_id"]: row["team"] for row in shown["people"]}
    assert teams[str(hidden)] == "Other team" and teams[str(visible)] == "Fixture team"

    due = (datetime.now(UTC) + timedelta(days=7)).isoformat()
    made = save(h, {**body, "due_at": due, "confirmed_reach": 2})
    assert [row["instrument_id"] for row in made["rules"]] == [first, second]
    assert [row["reach"] for row in made["rules"]] == [2, 2]
    for test in (first, second):
        (rule,) = rules_of(h, test)
        assert (rule.delivery, rule.status, rule.source) == ("assigned", "active", "manual")
        assert rule.due_at is not None
        # Exam tests assigned by HR: approved requests, no request or approval step.
        assert requests_of(h, test) == {visible: "approved", hidden: "approved"}
    audits = created_audits(h)
    assert len(audits) == 2 and all(row.details["bulk"] is True for row in audits)
    assert {row.entity_id for row in audits} == {UUID(row["rule_id"]) for row in made["rules"]}


def test_hr_assigns_to_a_team_and_the_author_is_included(exam):
    h = exam
    by_lead = paper(h, "LEAD-OWN", level=1, author="lead", team=None)
    by_hr = paper(h, "HR-TEST", level=1, team=None)
    visible, leademp = h.employees["visible"].id, h.employees["leademp"].id
    body = {"instrument_ids": [by_lead, by_hr], "team_id": str(h.team_id)}
    # Fixture team = visible + leademp. leademp wrote one test and is reached by both.
    shown = preview(h, body)
    assert shown["reach"] == 2
    made = save(h, {**body, "confirmed_reach": 2})
    assert {row["instrument_id"]: row["reach"] for row in made["rules"]} == {by_lead: 2, by_hr: 2}
    assert requests_of(h, by_lead) == {visible: "approved", leademp: "approved"}
    assert requests_of(h, by_hr) == {visible: "approved", leademp: "approved"}
    assert preview(h, {"instrument_ids": [by_lead], "team_id": str(h.team_id)})["reach"] == 2


def test_hr_may_name_candidates(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    candidate = add_candidate(h)
    body = {"instrument_ids": [test], "employee_ids": ids(candidate)}
    assert preview(h, body)["reach"] == 1
    save(h, {**body, "confirmed_reach": 1})
    assert requests_of(h, test) == {candidate: "approved"}


def test_reach_must_match_and_a_retry_with_the_same_key_makes_nothing_twice(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    body = {"instrument_ids": [test], "team_id": str(h.team_id)}
    changed = save(h, {**body, "confirmed_reach": 5}, status=409)
    assert changed["code"] == "ASSESSMENT_REACH_CHANGED" and changed["details"] == {"reach": 2}
    assert rules_of(h, test) == []
    key = f"bulk-{uuid4()}"
    first = save(h, {**body, "confirmed_reach": 2, "request_key": key})
    again = save(h, {**body, "confirmed_reach": 2, "request_key": key})
    assert again["rules"][0]["rule_id"] == first["rules"][0]["rule_id"]
    assert len(rules_of(h, test)) == 1


def test_validation(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    visible = str(h.employees["visible"].id)
    # Exactly one of people or team.
    preview(h, {"instrument_ids": [test]}, status=422)
    preview(
        h,
        {"instrument_ids": [test], "employee_ids": [visible], "team_id": str(h.team_id)},
        status=422,
    )
    # 1..20 tests, 1..500 people.
    preview(h, {"instrument_ids": [], "employee_ids": [visible]}, status=422)
    many = [str(uuid4()) for _ in range(21)]
    preview(h, {"instrument_ids": many, "employee_ids": [visible]}, status=422)
    save(h, {"instrument_ids": many, "employee_ids": [visible], "confirmed_reach": 1}, status=422)
    crowd = [str(uuid4()) for _ in range(501)]
    preview(h, {"instrument_ids": [test], "employee_ids": crowd}, status=422)
    preview(h, {"instrument_ids": [test], "employee_ids": []}, status=422)
    # A due date in the past.
    past = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    save(
        h,
        {"instrument_ids": [test], "employee_ids": [visible], "confirmed_reach": 1, "due_at": past},
        status=422,
    )
    # An unknown team.
    assert preview(h, {"instrument_ids": [test], "team_id": str(uuid4())}, status=404)


# ---- team leaders ------------------------------------------------------------------------


def test_leader_assigns_his_tests_to_his_team(exam):
    h = exam
    first = paper(h, "LEAD-1", level=1, author="lead", team=None)
    second = paper(h, "LEAD-2", level=2, author="lead", team=None)
    visible, leademp = h.employees["visible"].id, h.employees["leademp"].id
    body = {"instrument_ids": [first, second], "team_id": str(h.team_id)}
    shown = preview(h, body, "lead")
    # His own employee row wrote both tests and is reached too (owner, 14 Dec).
    assert shown["reach"] == 2 and shown["refused"] == []
    assert {row["employee_id"] for row in shown["people"]} == {str(visible), str(leademp)}
    made = save(h, {**body, "confirmed_reach": 2}, "lead")
    assert len(made["rules"]) == 2
    for test in (first, second):
        (rule,) = rules_of(h, test)
        assert rule.delivery == "assigned" and rule.created_by_admin_user_id == h.admins["lead"].id
        # The engine's rule for exam tests a leader assigns: HR still approves.
        assert requests_of(h, test) == {visible: "pending_hr", leademp: "pending_hr"}
    # Named people inside his team work too.
    third = paper(h, "LEAD-3", level=3, author="lead", team=None)
    people = {"instrument_ids": [third], "employee_ids": ids(visible)}
    assert preview(h, people, "lead")["reach"] == 1
    save(h, {**people, "confirmed_reach": 1}, "lead")


def test_leader_is_refused_outside_his_limits(exam):
    h = exam
    own = paper(h, "LEAD-OWN", level=1, author="lead", team=None)
    hr_test = paper(h, "HR-TEST", level=1, team=None)
    forbidden = "ASSESSMENT_AUDIENCE_FORBIDDEN"
    # Another team.
    other = {"instrument_ids": [own], "team_id": str(h.other_team_id)}
    assert preview(h, other, "lead", status=403)["code"] == forbidden
    assert save(h, {**other, "confirmed_reach": 1}, "lead", status=403)["code"] == forbidden
    # A person outside his teams.
    outsider = {"instrument_ids": [own], "employee_ids": ids(h.employees["hidden"].id)}
    assert preview(h, outsider, "lead", status=403)["code"] == forbidden
    # A candidate.
    candidate = {"instrument_ids": [own], "employee_ids": ids(add_candidate(h))}
    assert preview(h, candidate, "lead", status=403)["code"] == forbidden
    assert save(h, {**candidate, "confirmed_reach": 1}, "lead", status=403)["code"] == forbidden
    # A test he did not write: listed as refused, and the save refuses everything.
    mixed = {"instrument_ids": [own, hr_test], "team_id": str(h.team_id)}
    shown = preview(h, mixed, "lead")
    assert shown["refused"] == [
        {"instrument_id": hr_test, "reason": "You can assign only tests you wrote."}
    ]
    assert shown["reach"] == 2
    refused = save(h, {**mixed, "confirmed_reach": 2}, "lead", status=409)
    assert refused["code"] == "ASSESSMENT_BULK_REFUSED"
    assert refused["details"]["refused"][0]["instrument_id"] == hr_test
    assert rules_of(h, own) == [] and rules_of(h, hr_test) == []
    assert created_audits(h) == []
    # Another company's admin cannot use this company's tests or teams.
    assert h.api("POST", PREVIEW, "foreign", json=other).status_code in (403, 404)
    # An admin with no assessment role is refused.
    assert h.api("POST", PREVIEW, "empty", json=other).status_code == 403
