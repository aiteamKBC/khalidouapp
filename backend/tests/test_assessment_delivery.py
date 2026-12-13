# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Owner request 13 Dec, part C: delivering assignment rules.

Grants, approval modes, per-test limits, the worker (people matching later),
reminders, the HR-review hold, and "ending never deletes". Synthetic data
only; expected values are worked out by hand from the contract
(specs/014-candidate-assessments/assignments-contract.md sections 4 and 5).

Fixture people: ``visible`` and ``leademp`` in Fixture team (led by admin
``lead``, whose employee row is ``leademp``); ``hidden`` in Other team (no
leader).
"""

from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import Employee, TaskNotification, TeamMember
from app.models.assessments import (
    AssessmentAssignmentRule,
    AssessmentExamRequest,
    AssessmentRuleGrant,
)
from app.models.hci_content import HciInstrument
from app.services import assessment_delivery
from test_assessment_exam import (  # noqa: F401
    catalogue,
    exam,
    offer,
    paper,
    request_exam,
)
from test_assessment_rules import create_rule, teams
from test_assessment_station import GOOD, my_results, paired_device, take
from test_hci_foundation import data, hci_api  # noqa: F401


def set_test(h, instrument_id, **values):
    with h.factory() as db:
        row = db.get(HciInstrument, UUID(instrument_id))
        for key, value in values.items():
            setattr(row, key, value)
        db.commit()


def requests_of(h, instrument_id):
    """{employee id: status} for the test's requests."""
    with h.factory() as db:
        return {
            employee: status
            for employee, status in db.execute(
                select(AssessmentExamRequest.employee_id, AssessmentExamRequest.status).where(
                    AssessmentExamRequest.company_id == h.company_id,
                    AssessmentExamRequest.instrument_id == UUID(instrument_id),
                )
            )
        }


def assign(h, instrument_id, audience, actor="hr", **timing):
    return create_rule(h, instrument_id, audience, actor, delivery="assigned", **timing)


def run_worker(h, current):
    with h.factory() as db:
        result = assessment_delivery.maintain(db, h.company_id, current)
        db.commit()
    return result


# ---- assigned exams -------------------------------------------------------------------------


def test_hr_assignment_gives_approved_requests_once_and_never_to_the_author(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None, author="lead")
    rule = assign(h, test, teams(h.team_id))
    visible, leademp = h.employees["visible"].id, h.employees["leademp"].id
    # Fixture team = visible + leademp; leademp is the author's employee row.
    assert requests_of(h, test) == {visible: "approved"}
    assert rule["reached_count"] == 1
    with h.factory() as db:
        request = db.scalar(
            select(AssessmentExamRequest).where(
                AssessmentExamRequest.instrument_id == UUID(test),
            )
        )
        assert request.origin == "hr_assign" and request.rule_id == UUID(rule["id"])
        grants = db.scalars(
            select(AssessmentRuleGrant).where(AssessmentRuleGrant.rule_id == UUID(rule["id"]))
        ).all()
        assert [(grant.employee_id, grant.exam_request_id) for grant in grants] == [
            (visible, request.id)
        ]
    assert leademp not in requests_of(h, test)
    # Running the worker again gives nothing twice.
    assert run_worker(h, assessment_delivery.now() + timedelta(hours=2))["granted"] == 0
    assert len(requests_of(h, test)) == 1


def test_a_leader_assignment_waits_for_hr(exam):
    h = exam
    own = paper(h, "LEAD-OWN", level=1, author="lead", team=None)
    rule = assign(h, own, teams(h.team_id), "lead")
    assert requests_of(h, own) == {h.employees["visible"].id: "pending_hr"}
    assert rule["reached_count"] == 1


def test_ending_a_rule_never_deletes_what_was_given(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    rule = assign(h, test, teams(h.team_id))
    before = requests_of(h, test)
    assert len(before) == 2
    ended = data(
        h.api(
            "POST",
            f"/assessments/rules/{rule['id']}/status",
            json={"action": "end", "expected_revision": rule["revision"]},
        )
    )
    assert ended["status"] == "ended"
    assert requests_of(h, test) == before
    with h.factory() as db:
        grants = db.scalars(
            select(AssessmentRuleGrant.id).where(AssessmentRuleGrant.rule_id == UUID(rule["id"]))
        ).all()
        assert len(grants) == 2
        assert db.get(AssessmentAssignmentRule, UUID(rule["id"])).next_run_at is None


def test_include_future_reaches_people_who_match_later(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    assign(h, test, teams(h.team_id), include_future=True)
    assert len(requests_of(h, test)) == 2
    with h.factory() as db:
        newcomer = Employee(
            company_id=h.company_id,
            name="Synthetic newcomer",
            email="newcomer@example.invalid",
            employee_code="newcomer",
            status="active",
        )
        db.add(newcomer)
        db.flush()
        db.add(TeamMember(team_id=h.team_id, employee_id=newcomer.id, status="active"))
        db.commit()
        newcomer_id = newcomer.id
    # The worker looks again an hour after the save.
    early = run_worker(h, assessment_delivery.now() + timedelta(minutes=5))
    assert early["granted"] == 0
    later = run_worker(h, assessment_delivery.now() + timedelta(hours=2))
    assert later["granted"] == 1
    assert requests_of(h, test)[newcomer_id] == "approved"


def test_reminders_before_due_and_once_when_overdue_employees_only(exam, monkeypatch):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    rule = assign(h, test, teams(h.team_id), due_days=3, remind_days_before=1, remind_overdue=True)
    assert rule["due_days"] == 3
    start = assessment_delivery.now()

    def notices(kind):
        with h.factory() as db:
            return sorted(
                db.scalars(
                    select(TaskNotification.employee_id).where(
                        TaskNotification.company_id == h.company_id,
                        TaskNotification.notification_type == f"assessment.{kind}",
                    )
                ),
                key=str,
            )

    members = sorted([h.employees["visible"].id, h.employees["leademp"].id], key=str)
    # Day 1: nothing yet (the reminder is one day before the due date).
    assert run_worker(h, start + timedelta(days=1))["reminders"] == 0
    assert run_worker(h, start + timedelta(days=2, hours=12))["reminders"] == 2
    assert notices("assignment_due") == members
    # Not twice.
    assert run_worker(h, start + timedelta(days=2, hours=18))["reminders"] == 0
    assert run_worker(h, start + timedelta(days=4))["overdue_notices"] == 2
    assert run_worker(h, start + timedelta(days=5))["overdue_notices"] == 0
    assert notices("assignment_overdue") == members
    # Four days on, both people are counted overdue on the rule.
    monkeypatch.setattr(assessment_delivery, "now", lambda: start + timedelta(days=4))
    listed = data(h.api("GET", f"/assessments/rules/{rule['id']}"))
    assert listed["overdue_count"] == 2


# ---- approval modes and limits on requests ----------------------------------------------------


def test_approval_modes_on_requests(exam):
    h = exam
    none = paper(h, "NONE-1", level=1)
    hr_only = paper(h, "HR-1", level=1)
    leader = paper(h, "LEADER-1", level=1)
    set_test(h, none, approval_mode="none")
    set_test(h, hr_only, approval_mode="hr")
    set_test(h, leader, approval_mode="leader")
    assert request_exam(h, "visible", none)["status"] == "approved"
    assert request_exam(h, "visible", hr_only)["status"] == "pending_hr"
    pending = request_exam(h, "visible", leader)
    assert pending["status"] == "pending_leader"
    decided = data(
        h.api(
            "POST",
            f"/assessments/exam-requests/{pending['id']}/leader-decision",
            "lead",
            json={"approve": True, "expected_revision": pending["revision"]},
        )
    )
    # Mode "leader": the leader's approval is the last step.
    assert decided["status"] == "approved"
    # A team with no leader skips the leader step.
    offer(h, leader, h.other_team_id)
    assert request_exam(h, "hidden", leader)["status"] == "approved"
    # The default stays leader then HR; a leader asking for himself skips himself.
    default = paper(h, "DEFAULT-1", level=1)
    assert request_exam(h, "visible", default)["status"] == "pending_leader"
    assert request_exam(h, "leademp", default)["status"] == "pending_hr"


def test_level_order_and_prerequisite_limits(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "PY-2", level=2)
    assert catalogue(h)[two]["state"] == "locked"
    set_test(h, two, level_order=False)
    assert catalogue(h)[two]["state"] == "available"
    gated = paper(h, "GATED", subject=False)
    set_test(h, gated, prerequisite_instrument_id=UUID(one))
    assert catalogue(h)[gated]["limit"] == "Pass the required test first."
    refused = h.api(
        "POST",
        "/employee-portal/assessments/exam-requests",
        "visible",
        json={"instrument_id": gated, "request_key": f"gated-{uuid4()}"},
    )
    assert (refused.status_code, refused.json()["error"]["code"]) == (
        409,
        "ASSESSMENT_LIMIT_REACHED",
    )


# ---- result released after HR review -------------------------------------------------------


def test_hr_review_holds_the_result_until_hr_releases_it(exam):
    h = exam
    test = paper(h, "PY-1", level=1)
    two = paper(h, "PY-2", level=2)
    set_test(h, test, result_release="hr_review")
    request = data(
        h.api(
            "POST",
            "/assessments/exam-assignments",
            json={
                "instrument_id": test,
                "employee_ids": [str(h.employees["visible"].id)],
                "request_key": "hold-assign-1",
            },
        ),
        201,
    )[0]
    code = data(
        h.api(
            "POST",
            f"/assessments/exam-requests/{request['id']}/code",
            json={"expected_revision": request["revision"]},
        )
    )["code"]
    _, credential = paired_device(h)
    attempt_id, _ = take(h, credential, "visible", code, GOOD)
    mine = my_results(h)["results"][0]
    assert mine["state"] == "held_for_review" and mine["score_total"] is None
    # The next level stays locked until the result is released.
    assert catalogue(h)[two]["state"] == "locked"
    hr_row = next(
        row for row in data(h.api("GET", "/assessments/results")) if row["attempt_id"] == attempt_id
    )
    assert hr_row["state"] == "held_for_review" and hr_row["score_total"] == 8.0
    leader = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/release",
        "lead",
        json={"expected_revision": hr_row["revision"]},
    )
    assert leader.status_code == 403
    released = data(
        h.api(
            "POST",
            f"/assessments/attempts/{attempt_id}/release",
            json={"expected_revision": hr_row["revision"]},
        )
    )
    assert released["state"] == "released"
    mine = my_results(h)["results"][0]
    assert mine["state"] == "released" and mine["score_total"] == 8.0 and mine["passed"] is True
    assert catalogue(h)[two]["state"] == "available"
    again = h.api(
        "POST",
        f"/assessments/attempts/{attempt_id}/release",
        json={"expected_revision": released["revision"]},
    )
    assert (again.status_code, again.json()["error"]["code"]) == (
        409,
        "ASSESSMENT_RESULT_NOT_HELD",
    )


def _held_attempt(h, test, key, credential):
    request = data(
        h.api(
            "POST",
            "/assessments/exam-assignments",
            json={
                "instrument_id": test,
                "employee_ids": [str(h.employees["visible"].id)],
                "request_key": key,
            },
        ),
        201,
    )[0]
    code = data(
        h.api(
            "POST",
            f"/assessments/exam-requests/{request['id']}/code",
            json={"expected_revision": request["revision"]},
        )
    )["code"]
    attempt_id, _ = take(h, credential, "visible", code, GOOD)
    row = next(
        row for row in data(h.api("GET", "/assessments/results")) if row["attempt_id"] == attempt_id
    )
    return attempt_id, row


def test_release_result_route_checks_revision_state_and_audits(exam):
    """POST /assessments/attempts/{id}/release on its own (lead integration)."""
    from app.models import AuditLog

    h = exam
    held_test = paper(h, "PY-HOLD", level=1)
    set_test(h, held_test, result_release="hr_review")
    _, credential = paired_device(h)
    attempt_id, row = _held_attempt(h, held_test, "release-route-1", credential)
    url = f"/assessments/attempts/{attempt_id}/release"

    # An unknown attempt, and a stale revision, change nothing.
    unknown = h.api(
        "POST", f"/assessments/attempts/{uuid4()}/release", json={"expected_revision": 1}
    )
    assert unknown.status_code == 404
    stale = h.api("POST", url, json={"expected_revision": row["revision"] + 5})
    assert (stale.status_code, stale.json()["error"]["code"]) == (409, "HCI_REVISION_CONFLICT")
    assert my_results(h)["results"][0]["state"] == "held_for_review"

    released = data(h.api("POST", url, json={"expected_revision": row["revision"]}))
    assert released["state"] == "released" and released["score_total"] == 8.0
    assert released["revision"] == row["revision"] + 1
    with h.factory() as db:
        logged = db.scalars(
            select(AuditLog).where(AuditLog.action == "assessment_result_released")
        ).all()
        assert [entry.entity_id for entry in logged] == [UUID(attempt_id)]

    # A result released straight away was never held: nothing to release.
    auto_test = paper(h, "PY-AUTO", level=1)
    auto_id, auto_row = _held_attempt(h, auto_test, "release-route-2", credential)
    assert auto_row["state"] == "released"
    refused = h.api(
        "POST",
        f"/assessments/attempts/{auto_id}/release",
        json={"expected_revision": auto_row["revision"]},
    )
    assert (refused.status_code, refused.json()["error"]["code"]) == (
        409,
        "ASSESSMENT_RESULT_NOT_HELD",
    )


# ---- old endpoints are thin wrappers ---------------------------------------------------------


def test_direct_assignment_is_recorded_as_a_rule_and_replays(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    body = {
        "instrument_id": test,
        "employee_ids": [str(h.employees["visible"].id), str(h.employees["hidden"].id)],
        "request_key": "direct-wrapper-1",
    }
    first = data(h.api("POST", "/assessments/exam-assignments", json=body), 201)
    assert {row["status"] for row in first} == {"approved"} and len(first) == 2
    again = data(h.api("POST", "/assessments/exam-assignments", json=body), 201)
    assert sorted(row["id"] for row in again) == sorted(row["id"] for row in first)
    rules = data(h.api("GET", "/assessments/rules?source=direct"))["items"]
    assert len(rules) == 1 and rules[0]["delivery"] == "assigned"
    assert rules[0]["reached_count"] == 2


def test_worker_refreshes_reach_of_on_request_rules_it_does_not_otherwise_visit(exam):
    """Lead integration: rules converted by the migration start with no count."""
    from app.models.assessments import AssessmentAssignmentRule

    h = exam
    test = paper(h, "PY-REACH", level=1, team=None)
    rule = create_rule(h, test, teams(h.team_id), "hr", delivery="on_request")
    with h.factory() as db:
        row = db.get(AssessmentAssignmentRule, UUID(rule["id"]))
        row.reached_count, row.last_evaluated_at = 0, None
        db.commit()
    result = run_worker(h, assessment_delivery.now())
    assert result["counts_refreshed"] >= 1
    with h.factory() as db:
        row = db.get(AssessmentAssignmentRule, UUID(rule["id"]))
        assert row.reached_count == 2 and row.last_evaluated_at is not None
