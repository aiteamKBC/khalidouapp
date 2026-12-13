# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Owner request 13 Dec, part C: "Who is this for?" assignment rules (CRUD and access).

Black-box over HTTP with the synthetic SQLite fixture of the exam tests.
Expected values are worked out by hand from the contract
(specs/014-candidate-assessments/assignments-contract.md section 4), not from
the implementation.

The fixture company has three active employees: ``visible`` and ``leademp``
(Fixture team, led by admin ``lead``; ``leademp`` is that leader's own employee
row) and ``hidden`` (Other team, no leader). ``foreign`` belongs to another
company and must never be counted.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from app.models import AuditLog, Employee
from app.models.assessments import AssessmentAssignmentRule, AssessmentCandidate
from app.models.hci_content import HciInstrument
from test_assessment_exam import (  # noqa: F401
    exam,
    paper,
)
from test_hci_foundation import data, hci_api  # noqa: F401


def teams(*team_ids):
    return {
        "include": [{"conditions": [{"type": "teams", "team_ids": [str(t) for t in team_ids]}]}],
        "exclude": [],
    }


def people(*employee_ids):
    return {
        "include": [
            {"conditions": [{"type": "people", "employee_ids": [str(e) for e in employee_ids]}]}
        ],
        "exclude": [],
    }


EVERYONE = {"include": [{"conditions": [{"type": "everyone"}]}], "exclude": []}


def create_rule(h, instrument_id, audience, actor="hr", status=201, **timing):
    body = {
        "instrument_id": instrument_id,
        "audience": audience,
        "delivery": "on_request",
        "request_key": f"rule-{uuid4()}",
        **timing,
    }
    response = h.api("POST", "/assessments/rules", actor, json=body)
    assert response.status_code == status, response.text
    return response.json()["data"] if status < 300 else response.json()["error"]


def actions(h, rule_id):
    with h.factory() as db:
        return sorted(
            db.scalars(
                select(AuditLog.action).where(
                    AuditLog.company_id == h.company_id, AuditLog.entity_id == UUID(rule_id)
                )
            )
        )


# ---- create, list, edit, status, duplicate ----------------------------------------------


def test_rule_lifecycle_is_revisioned_and_audited(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    rule = create_rule(h, test, teams(h.team_id), request_key="lifecycle-key-1")
    assert rule["status"] == "active" and rule["source"] == "manual"
    assert rule["revision"] == 1 and rule["delivery"] == "on_request"
    assert rule["instrument"]["id"] == test and rule["instrument"]["track"] == "exam"
    assert rule["audience_phrase"] == "Fixture team"
    # On request: it reaches (offers to) the two Fixture team members.
    assert rule["reached_count"] == 2
    assert rule["completed_count"] == 0 and rule["overdue_count"] == 0
    # Same request key: the same rule, not a second one.
    again = create_rule(h, test, teams(h.team_id), request_key="lifecycle-key-1")
    assert again["id"] == rule["id"]

    listed = data(h.api("GET", "/assessments/rules"))
    assert [row["id"] for row in listed["items"]] == [rule["id"]]
    assert listed["total"] == 1 and listed["page"] == 1
    assert listed["fixed"][0]["kind"] == "staff_survey"
    assert listed["fixed"][0]["audience_phrase"] == "Everyone"
    assert data(h.api("GET", f"/assessments/rules/{rule['id']}"))["id"] == rule["id"]

    stale = h.api(
        "PUT",
        f"/assessments/rules/{rule['id']}",
        json={"audience": teams(h.other_team_id), "delivery": "on_request", "expected_revision": 9},
    )
    assert (stale.status_code, stale.json()["error"]["code"]) == (409, "HCI_REVISION_CONFLICT")
    edited = data(
        h.api(
            "PUT",
            f"/assessments/rules/{rule['id']}",
            json={
                "audience": teams(h.other_team_id),
                "delivery": "on_request",
                "expected_revision": 1,
            },
        )
    )
    assert edited["revision"] == 2 and edited["audience_phrase"] == "Other team"
    assert edited["reached_count"] == 1

    paused = data(
        h.api(
            "POST",
            f"/assessments/rules/{rule['id']}/status",
            json={"action": "pause", "expected_revision": 2},
        )
    )
    assert paused["status"] == "paused"
    twice = h.api(
        "POST",
        f"/assessments/rules/{rule['id']}/status",
        json={"action": "pause", "expected_revision": 3},
    )
    assert (twice.status_code, twice.json()["error"]["code"]) == (409, "ASSESSMENT_RULE_STATUS")
    resumed = data(
        h.api(
            "POST",
            f"/assessments/rules/{rule['id']}/status",
            json={"action": "resume", "expected_revision": 3},
        )
    )
    assert resumed["status"] == "active"
    copy = data(
        h.api(
            "POST",
            f"/assessments/rules/{rule['id']}/duplicate",
            json={"request_key": "duplicate-key-1"},
        ),
        201,
    )
    assert copy["id"] != rule["id"] and copy["status"] == "paused"
    assert copy["audience"] == edited["audience"]
    ended = data(
        h.api(
            "POST",
            f"/assessments/rules/{rule['id']}/status",
            json={"action": "end", "expected_revision": 4},
        )
    )
    assert ended["status"] == "ended" and ended["can_edit"] is False
    frozen = h.api(
        "PUT",
        f"/assessments/rules/{rule['id']}",
        json={"audience": teams(h.team_id), "delivery": "on_request", "expected_revision": 5},
    )
    assert (frozen.status_code, frozen.json()["error"]["code"]) == (409, "ASSESSMENT_RULE_ENDED")
    assert actions(h, rule["id"]) == [
        "assessment_rule_created",
        "assessment_rule_ended",
        "assessment_rule_paused",
        "assessment_rule_resumed",
        "assessment_rule_updated",
    ]
    assert actions(h, copy["id"]) == ["assessment_rule_duplicated"]
    # Filters.
    active = data(h.api("GET", "/assessments/rules?status=paused"))
    assert [row["id"] for row in active["items"]] == [copy["id"]]


def test_everyone_or_more_than_fifty_needs_the_confirmed_count(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    refused = create_rule(h, test, EVERYONE, status=409)
    # visible, hidden and leademp; never the other company's employee.
    assert refused["code"] == "ASSESSMENT_RULE_CONFIRM" and refused["details"] == {"count": 3}
    wrong = create_rule(h, test, EVERYONE, status=409, confirm_count=2)
    assert wrong["details"] == {"count": 3}
    rule = create_rule(h, test, EVERYONE, confirm_count=3)
    assert rule["audience_phrase"] == "Everyone" and rule["reached_count"] == 3
    # A small team audience needs no confirmation.
    assert create_rule(h, test, teams(h.other_team_id))["reached_count"] == 1


def test_validation_and_the_staff_survey_is_not_a_rule(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    both = h.api(
        "POST",
        "/assessments/rules",
        json={
            "instrument_id": test,
            "delivery": "on_request",
            "request_key": "validation-key-1",
        },
    )
    assert both.status_code == 422
    due_on_request = h.api(
        "POST",
        "/assessments/rules",
        json={
            "instrument_id": test,
            "audience": teams(h.team_id),
            "delivery": "on_request",
            "due_days": 3,
            "request_key": "validation-key-2",
        },
    )
    assert due_on_request.status_code == 422
    invalid = create_rule(h, test, {"include": [{"conditions": [{"type": "nope"}]}]}, status=422)
    assert invalid["code"] == "ASSESSMENT_AUDIENCE_INVALID"
    with h.factory() as db:
        db.get(HciInstrument, UUID(test)).assessment_kind = "staff_survey"
        db.commit()
    survey = create_rule(h, test, teams(h.team_id), status=409)
    assert survey["code"] == "ASSESSMENT_RULE_STAFF_SURVEY"


# ---- team leaders --------------------------------------------------------------------------


def test_leader_rules_only_his_tests_his_teams_never_everyone_or_candidates(exam):
    h = exam
    own = paper(h, "LEAD-OWN", level=1, author="lead", team=None)
    hr_test = paper(h, "HR-TEST", level=1, team=None)
    # HR's test is not found for him.
    assert create_rule(h, hr_test, teams(h.team_id), "lead", status=404)
    forbidden = "ASSESSMENT_AUDIENCE_FORBIDDEN"
    assert create_rule(h, own, EVERYONE, "lead", status=403, confirm_count=3)["code"] == forbidden
    assert create_rule(h, own, teams(h.other_team_id), "lead", status=403)["code"] == forbidden
    candidates = {"include": [{"conditions": [{"type": "candidates", "scope": "all"}]}]}
    assert create_rule(h, own, candidates, "lead", status=403)["code"] == forbidden
    # A named person outside his teams is refused; a member of his team is fine.
    outsider = people(h.employees["hidden"].id)
    assert create_rule(h, own, outsider, "lead", status=403)["code"] == forbidden
    rule = create_rule(h, own, teams(h.team_id), "lead")
    # The author (his own employee row) is never reached: only ``visible``.
    assert rule["reached_count"] == 1
    # His list shows only rules on tests he wrote.
    hr_rule = create_rule(h, hr_test, teams(h.team_id))
    mine = data(h.api("GET", "/assessments/rules", "lead"))
    assert [row["id"] for row in mine["items"]] == [rule["id"]]
    assert h.api("GET", f"/assessments/rules/{hr_rule['id']}", "lead").status_code == 404
    # A team owner with no assessment role at all is refused.
    assert h.api("GET", "/assessments/rules", "empty").status_code == 403
    # Another company's admin never sees this company's rules.
    assert h.api("GET", f"/assessments/rules/{rule['id']}", "foreign").status_code == 404


def test_leader_cannot_remove_the_hr_step_from_an_exam(exam):
    h = exam
    own = paper(h, "LEAD-OWN", level=1, author="lead", team=None)

    def revision():
        with h.factory() as db:
            return db.get(HciInstrument, UUID(own)).revision

    for mode in ("none", "leader"):
        refused = h.api(
            "PATCH",
            f"/assessments/bank/tests/{own}/limits",
            "lead",
            json={"approval_mode": mode, "expected_revision": revision()},
        )
        assert (refused.status_code, refused.json()["error"]["code"]) == (
            403,
            "ASSESSMENT_APPROVAL_FORBIDDEN",
        )
    allowed = data(
        h.api(
            "PATCH",
            f"/assessments/bank/tests/{own}/limits",
            "lead",
            json={"approval_mode": "hr", "max_attempts": 2, "expected_revision": revision()},
        )
    )
    assert allowed["limits"]["approval_mode"] == "hr" and allowed["limits"]["max_attempts"] == 2
    cleared = data(
        h.api(
            "PATCH",
            f"/assessments/bank/tests/{own}/limits",
            json={
                "approval_mode": "none",
                "clear": ["max_attempts"],
                "expected_revision": revision(),
            },
        )
    )
    assert cleared["limits"]["approval_mode"] == "none"
    assert cleared["limits"]["max_attempts"] is None


# ---- preview, saved audiences, options --------------------------------------------------


def test_preview_counts_lists_and_leaves_out_the_author(exam):
    h = exam
    own = paper(h, "LEAD-OWN", level=1, author="lead", team=None)
    body = data(
        h.api(
            "POST",
            "/assessments/audiences/preview",
            json={"audience": teams(h.team_id), "page_size": 10},
        )
    )
    assert body["count"] == 2 and body["phrase"] == "Fixture team"
    assert body["people"]["total"] == 2
    names = sorted(row["name"] for row in body["people"]["items"])
    assert names == ["Fixture leader person", "Fixture visible"]
    without_author = data(
        h.api(
            "POST",
            "/assessments/audiences/preview",
            json={"audience": teams(h.team_id), "instrument_id": own},
        )
    )
    assert without_author["count"] == 1
    assert [row["name"] for row in without_author["people"]["items"]] == ["Fixture visible"]
    # A leader previews only inside his teams and never sees e-mail addresses.
    led = data(
        h.api("POST", "/assessments/audiences/preview", "lead", json={"audience": teams(h.team_id)})
    )
    assert led["count"] == 2 and all(row["email"] is None for row in led["people"]["items"])
    assert (
        h.api(
            "POST", "/assessments/audiences/preview", "lead", json={"audience": EVERYONE}
        ).status_code
        == 403
    )


def test_saved_audiences_are_hr_managed_and_rules_follow_them(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
    refused = h.api(
        "POST",
        "/assessments/audiences",
        "lead",
        json={"name": "Leaders", "definition": teams(h.team_id)},
    )
    assert (refused.status_code, refused.json()["error"]["code"]) == (
        403,
        "ASSESSMENTS_HR_REQUIRED",
    )
    saved = data(
        h.api(
            "POST",
            "/assessments/audiences",
            json={"name": "Fixture people", "definition": teams(h.team_id)},
        ),
        201,
    )
    assert saved["phrase"] == "Fixture team" and saved["revision"] == 1
    taken = h.api(
        "POST",
        "/assessments/audiences",
        json={"name": "fixture PEOPLE", "definition": teams(h.other_team_id)},
    )
    assert (taken.status_code, taken.json()["error"]["code"]) == (
        409,
        "ASSESSMENT_AUDIENCE_NAME_TAKEN",
    )
    response = h.api(
        "POST",
        "/assessments/rules",
        json={
            "instrument_id": test,
            "saved_audience_id": saved["id"],
            "delivery": "on_request",
            "request_key": "saved-rule-1",
        },
    )
    rule = data(response, 201)
    assert rule["saved_audience"]["name"] == "Fixture people"
    # The leader sees the saved audience because it stays inside his team.
    assert [row["id"] for row in data(h.api("GET", "/assessments/audiences", "lead"))["items"]] == [
        saved["id"]
    ]
    updated = data(
        h.api(
            "PUT",
            f"/assessments/audiences/{saved['id']}",
            json={"definition": teams(h.other_team_id), "expected_revision": 1},
        )
    )
    assert updated["phrase"] == "Other team"
    assert data(h.api("GET", f"/assessments/rules/{rule['id']}"))["audience_phrase"] == "Other team"
    # Now outside his team: hidden from the leader's list.
    assert data(h.api("GET", "/assessments/audiences", "lead"))["items"] == []
    stale = h.api("DELETE", f"/assessments/audiences/{saved['id']}?expected_revision=1")
    assert stale.status_code == 409
    archived = h.api("DELETE", f"/assessments/audiences/{saved['id']}?expected_revision=2")
    assert archived.status_code == 204
    assert data(h.api("GET", "/assessments/audiences"))["items"] == []
    # The rule keeps its own copy of the definition.
    assert data(h.api("GET", f"/assessments/rules/{rule['id']}"))["audience"] == teams(
        h.other_team_id
    )


def test_options_are_scoped_for_leaders(exam):
    h = exam
    with h.factory() as db:
        db.get(Employee, h.employees["hidden"].id).job_title = "Designer"
        db.commit()
    hr = data(h.api("GET", "/assessments/audiences/options"))
    assert {row["name"] for row in hr["teams"]} >= {"Fixture team", "Other team"}
    assert set(hr["job_titles"]) == {"Designer", "Engineer", "Leader"}
    lead = data(h.api("GET", "/assessments/audiences/options", "lead"))
    assert [row["name"] for row in lead["teams"]] == ["Fixture team"]
    assert set(lead["job_titles"]) == {"Engineer", "Leader"}
    assert lead["positions"] == []


# ---- team and person views ------------------------------------------------------------------


def test_team_and_person_views_explain_why(exam):
    h = exam
    team_test = paper(h, "PY-1", level=1, team=None)
    person_test = paper(h, "PY-2", level=1, team=None)
    everyone_test = paper(h, "PY-3", level=1, team=None)
    other_test = paper(h, "PY-4", level=1, team=None)
    create_rule(h, team_test, teams(h.team_id))
    create_rule(h, person_test, people(h.employees["visible"].id))
    create_rule(h, everyone_test, EVERYONE, confirm_count=3)
    create_rule(h, other_test, teams(h.other_team_id))
    view = data(h.api("GET", f"/assessments/teams/{h.team_id}/tests"))
    reasons = {row["rule"]["instrument"]["id"]: row for row in view["items"]}
    assert set(reasons) == {team_test, person_test, everyone_test}
    assert reasons[team_test]["reason"].startswith("Fixture team is in the audience")
    assert reasons[team_test]["members_reached"] == 2
    assert reasons[person_test]["reason"].startswith("Some members match")
    assert reasons[person_test]["members_reached"] == 1
    assert reasons[everyone_test]["reason"] == "Everyone"
    # A leader cannot open another team's view.
    assert h.api("GET", f"/assessments/teams/{h.other_team_id}/tests", "lead").status_code == 404
    person = data(h.api("GET", f"/assessments/people/{h.employees['visible'].id}/rules"))
    states = {row["rule"]["instrument"]["id"]: row["state"] for row in person["items"]}
    assert states == {team_test: "available", person_test: "available", everyone_test: "available"}
    # A leader sees only members of his teams.
    hidden = h.employees["hidden"].id
    assert h.api("GET", f"/assessments/people/{hidden}/rules", "lead").status_code == 404


def test_candidate_audiences_are_hr_only_and_exam_track_only(exam):
    h = exam
    test = paper(h, "PY-1", level=1, team=None)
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
    audience = {"include": [{"conditions": [{"type": "candidates", "scope": "all"}]}]}
    rule = create_rule(h, test, audience)
    assert rule["reached_count"] == 1
    # Candidates never appear in staff counts.
    assert create_rule(h, test, EVERYONE, confirm_count=3)["reached_count"] == 3
    with h.factory() as db:
        db.get(HciInstrument, UUID(test)).track = "open"
        db.commit()
    assert create_rule(h, test, audience, status=422)["code"] == "ASSESSMENT_AUDIENCE_INVALID"
    with h.factory() as db:
        assert db.scalar(
            select(AssessmentAssignmentRule.id).where(
                AssessmentAssignmentRule.company_id == h.company_id,
                AssessmentAssignmentRule.instrument_id == UUID(test),
                AssessmentAssignmentRule.source == "manual",
            )
        )
