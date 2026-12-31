"""Spec 013 agent A: catalogue, requests, two-step approval, scope and results.

Black-box over HTTP with synthetic people and papers. Expected values are
worked out by hand from spec.md / contracts.md, not from the implementation.
"""

import json
import re
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.core.security import create_employee_access_token, hash_password
from app.models import AdminUser, Employee, Team, TeamMember, TeamOwner
from app.models.assessments import AssessmentSubject
from app.models.hci_content import HciInstrument
from test_hci_foundation import data, hci_api  # noqa: F401

PASSWORD = "Synthetic-pass-1"
# Distinctive key/methodology values so a leak would be visible in any JSON.
NUMERIC_KEY = "0.75"
METHODOLOGY = "Synthetic restricted methodology text"
KEYS = {"Q1": "A", "Q2": "B", "Q3": "C", "Q4": "D", "Q5": NUMERIC_KEY}
FORBIDDEN_FIELDS = {"keys", "rules", "answer_keys", "scoring_methodology", "correct_answer"}


@pytest.fixture()
def exam(hci_api, monkeypatch):  # noqa: F811
    from app.core.config import settings

    monkeypatch.setattr(settings, "assessments_enabled", True)
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    h = hci_api
    with h.factory() as db:
        team = db.scalar(
            select(Team).where(Team.company_id == h.company_id, Team.name == "Fixture team")
        )
        other = Team(company_id=h.company_id, name="Other team", status="active")
        db.add(other)
        leademp = Employee(
            company_id=h.company_id,
            name="Fixture leader person",
            email="leader-person@example.invalid",
            employee_code="leademp",
            job_title="Leader",
            status="active",
        )
        db.add(leademp)
        db.flush()
        for key in ("visible", "hidden", "foreign"):
            db.get(Employee, h.employees[key].id).portal_password_hash = hash_password(PASSWORD)
        leademp.portal_password_hash = hash_password(PASSWORD)
        db.get(AdminUser, h.admins["lead"].id).employee_id = leademp.id
        db.add(TeamMember(team_id=team.id, employee_id=leademp.id, status="active", role="member"))
        db.add(
            TeamMember(
                team_id=other.id,
                employee_id=h.employees["hidden"].id,
                status="active",
                role="member",
            )
        )
        subject = AssessmentSubject(
            company_id=h.company_id,
            code="PY",
            name="Python",
            created_by_admin_user_id=h.admins["owner"].id,
        )
        db.add(subject)
        db.commit()
        h.team_id, h.other_team_id, h.subject_id = team.id, other.id, subject.id
        h.employees["leademp"] = leademp
    h.emp_headers = {
        ("foreign_emp" if key == "foreign" else key): {
            "Authorization": "Bearer "
            + create_employee_access_token(employee_id=row.id, company_id=row.company_id)
        }
        for key, row in h.employees.items()
    }

    def api(method, path, actor="hr", **kwargs):
        headers = h.emp_headers[actor] if actor in h.emp_headers else h.headers[actor]
        headers = {**headers, **kwargs.pop("headers", {})}
        return h.client.request(method, "/api/v1" + path, headers=headers, **kwargs)

    h.api = api
    h.mapped = {}
    try:
        yield h
    finally:
        with h.engine.begin() as connection:
            teams = [h.team_id, h.other_team_id]
            connection.execute(TeamMember.__table__.delete().where(TeamMember.team_id.in_(teams)))
            connection.execute(TeamOwner.__table__.delete().where(TeamOwner.team_id.in_(teams)))
            connection.execute(
                AdminUser.__table__.update()
                .where(AdminUser.company_id == h.company_id)
                .values(employee_id=None)
            )


def paper(
    h,
    code,
    *,
    level=None,
    subject=True,
    free_text=False,
    marker_mode="auto",
    author=None,
    time_limit=30,
    pass_mark="8.0",
    bilingual=False,
    team="team",
):
    """Publish a synthetic exam through the existing HCI content API."""
    instrument = data(
        h.request(
            "POST",
            "/content/instruments",
            json={
                "code": code,
                "title": f"Exam {code}",
                "module": "M1",
                "classification": "identified",
            },
        ),
        201,
    )
    items = [
        {
            "original_id": f"Q{i}",
            "prompt": f"Synthetic question {i}",
            "kind": "single_choice",
            "choices": [{"id": c, "text": f"Option {c}"} for c in "ABCD"],
        }
        for i in range(1, 5)
    ]
    items.append({"original_id": "Q5", "prompt": "Type three quarters", "kind": "numeric_entry"})
    if bilingual:
        for item in items:
            item["prompt_ar"] = "سؤال " + item["original_id"]
            for choice in item.get("choices", []):
                choice["text_ar"] = "خيار " + choice["id"]
    dimensions = [
        {
            "name": "All questions",
            "item_ids": [f"Q{i}" for i in range(1, 6)],
            "method": "objective",
        },
        {"name": "Numbers", "item_ids": ["Q5"], "method": "objective"},
    ]
    if free_text:
        items.append({"original_id": "W1", "prompt": "Explain your design", "kind": "free_text"})
        dimensions.append(
            {
                "name": "Writing",
                "item_ids": ["W1"],
                "method": "human",
                "rubric_reference": "Synthetic rubric 0-4",
                "mark_min": 0,
                "mark_max": 4,
                "mark_step": 1,
            }
        )
    version = data(
        h.request(
            "POST",
            f"/content/instruments/{instrument['id']}/versions",
            json={
                "label": "v1",
                "source": {
                    "document_name": "Synthetic exam",
                    "source_version": "1",
                    "sha256": "c" * 64,
                    "scientific_references": ["Synthetic"],
                    "instructions": "Answer every question.",
                },
                "items": items,
            },
        ),
        201,
    )
    current = data(
        h.request(
            "PUT",
            f"/content/versions/{version['id']}/assessor?expected_revision=1",
            json={
                "scoring_methodology": METHODOLOGY,
                "answer_keys": [{"item_id": k, "answer": v} for k, v in KEYS.items()],
            },
        )
    )
    current = data(
        h.request(
            "PUT",
            f"/versions/{version['id']}/scoring",
            json={
                "expected_revision": current["revision"],
                "source_reference": "Synthetic scoring",
                "keys": KEYS,
                "dimensions": dimensions,
            },
        )
    )
    current = data(
        h.request(
            "POST",
            f"/content/versions/{version['id']}/actions/submit",
            json={"expected_revision": current["revision"]},
        )
    )
    data(
        h.request(
            "POST",
            f"/content/versions/{version['id']}/publish",
            json={
                "expected_revision": current["revision"],
                "source_fidelity_confirmed": True,
                "rights_confirmed": True,
                "approval_reference": "Synthetic approval",
            },
        )
    )
    with h.factory() as db:
        row = db.get(HciInstrument, UUID(instrument["id"]))
        row.track, row.assessment_kind = "exam", "exam"
        row.subject_id = h.subject_id if subject else None
        row.level = level
        row.time_limit_minutes = time_limit
        row.pass_mark = pass_mark
        row.languages = ["en", "ar"] if bilingual else ["en"]
        row.marker_mode = marker_mode
        row.author_admin_user_id = h.admins[author].id if author else None
        db.commit()
    if team:
        offer(h, instrument["id"], h.team_id if team == "team" else h.other_team_id)
    return instrument["id"]


def offer(h, instrument_id, team_id, actor="hr"):
    """Offer a test on request to one team (owner request 13 Dec: an assignment
    rule replaced the old team-to-paper mapping)."""
    h.mapped.setdefault(team_id, []).append(instrument_id)
    return data(
        h.api(
            "POST",
            "/assessments/rules",
            actor,
            json={
                "instrument_id": instrument_id,
                "audience": {
                    "include": [{"conditions": [{"type": "teams", "team_ids": [str(team_id)]}]}],
                    "exclude": [],
                },
                "delivery": "on_request",
                "request_key": f"offer-{uuid4()}",
            },
        ),
        201,
    )


def request_exam(h, who, instrument_id, status=201):
    return data(
        h.api(
            "POST",
            "/employee-portal/assessments/exam-requests",
            who,
            json={"instrument_id": instrument_id, "request_key": f"req-{uuid4()}"},
        ),
        status,
    )


def approve(h, request):
    if request["status"] == "pending_leader":
        request = data(
            h.api(
                "POST",
                f"/assessments/exam-requests/{request['id']}/leader-decision",
                "lead",
                json={"approve": True, "expected_revision": request["revision"]},
            )
        )
    assert request["status"] == "pending_hr"
    request = data(
        h.api(
            "POST",
            f"/assessments/exam-requests/{request['id']}/hr-decision",
            json={"approve": True, "expected_revision": request["revision"]},
        )
    )
    assert request["status"] == "approved"
    return request


def reveal(h, request, actor="hr"):
    """Spec 015: one code per employee, covering every exam ready for him now."""
    return h.api("POST", f"/assessments/employees/{request['employee']['id']}/exam-code", actor)


def walk_keys(value):
    if isinstance(value, dict):
        for key, inner in value.items():
            # StationIntro.rules is the list of plain-language exam-room rules.
            if not (key == "rules" and isinstance(inner, list)):
                yield key
            yield from walk_keys(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from walk_keys(inner)


# An exam may start at 02:25:00.755381, which is not the answer 0.75.
MOMENT = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+")


def assert_no_keys(payload):
    text = json.dumps(payload)
    assert NUMERIC_KEY not in MOMENT.sub("", text)
    assert METHODOLOGY not in text
    assert not FORBIDDEN_FIELDS & set(walk_keys(payload))


def test_the_check_for_keys_sees_the_key_and_not_the_time():
    assert_no_keys({"started_at": "2026-12-31T02:25:00.755381+00:00"})
    for shown in ("0.75", 0.75, "The answer is 0.75.", "2026-12-31T02:25:00.755381+00:00 0.75"):
        with pytest.raises(AssertionError):
            assert_no_keys({"items": [{"text": shown}]})


def catalogue(h, who="visible"):
    body = data(h.api("GET", "/employee-portal/assessments/catalogue", who))
    exams = [exam for subject in body["subjects"] for exam in subject["exams"]]
    return {row["instrument_id"]: row for row in exams + body["unlevelled"]}


# ---- tests ----------------------------------------------------------------------


def test_flag_hides_every_exam_route(exam, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "assessments_enabled", False)
    response = exam.api("GET", "/employee-portal/assessments/catalogue", "visible")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ASSESSMENTS_DISABLED"
    assert exam.api("GET", "/assessments/exam-codes/ready").status_code == 404
    assert exam.client.get("/api/v1/exam-station/exams").status_code == 404


def test_catalogue_shows_only_mapped_published_exams_with_level_locks(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    two = paper(h, "PY-2", level=2)
    four = paper(h, "PY-4", level=4)  # gap: there is no level 3
    loose = paper(h, "LOOSE", subject=False)
    elsewhere = paper(h, "PY-OTHER", level=1, team="other")
    rows = catalogue(h)
    assert set(rows) == {one, two, four, loose}
    assert elsewhere not in rows
    assert (rows[one]["state"], rows[one]["requires_level"]) == ("available", None)
    assert (rows[two]["state"], rows[two]["requires_level"]) == ("locked", 1)
    assert (rows[four]["state"], rows[four]["requires_level"]) == ("locked", 2)
    assert rows[loose]["state"] == "available"
    assert rows[one]["pass_mark"] == 8.0 and rows[one]["time_limit_minutes"] == 30
    assert_no_keys(data(h.api("GET", "/employee-portal/assessments/catalogue", "visible")))
    # Locked level cannot be requested; another team's paper is not eligible.
    locked = h.api(
        "POST",
        "/employee-portal/assessments/exam-requests",
        "visible",
        json={"instrument_id": two, "request_key": "locked-request-1"},
    )
    assert (locked.status_code, locked.json()["error"]["code"]) == (409, "ASSESSMENT_LEVEL_LOCKED")
    other = h.api(
        "POST",
        "/employee-portal/assessments/exam-requests",
        "visible",
        json={"instrument_id": elsewhere, "request_key": "elsewhere-request-1"},
    )
    assert (other.status_code, other.json()["error"]["code"]) == (403, "ASSESSMENT_NOT_ELIGIBLE")
    # No team at all: nothing is offered.
    assert catalogue(h, "foreign_emp") == {}


def test_one_open_request_cancel_and_idempotent_replay(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    body = {"instrument_id": one, "request_key": "replay-key-123"}
    first = data(
        h.api("POST", "/employee-portal/assessments/exam-requests", "visible", json=body), 201
    )
    again = data(
        h.api("POST", "/employee-portal/assessments/exam-requests", "visible", json=body), 201
    )
    assert again["id"] == first["id"]
    duplicate = h.api(
        "POST",
        "/employee-portal/assessments/exam-requests",
        "visible",
        json={"instrument_id": one, "request_key": "another-key-123"},
    )
    assert (duplicate.status_code, duplicate.json()["error"]["code"]) == (
        409,
        "ASSESSMENT_REQUEST_OPEN",
    )
    assert catalogue(h)[one]["open_request"] == "pending_leader"
    # Someone else cannot cancel it (not found), the owner can.
    assert (
        h.api(
            "POST",
            f"/employee-portal/assessments/exam-requests/{first['id']}/cancel",
            "hidden",
            json={"expected_revision": 1},
        ).status_code
        == 404
    )
    cancelled = data(
        h.api(
            "POST",
            f"/employee-portal/assessments/exam-requests/{first['id']}/cancel",
            "visible",
            json={"expected_revision": 1},
        )
    )
    assert cancelled["status"] == "cancelled"
    assert request_exam(h, "visible", one)["status"] == "pending_leader"
    own = h.api("GET", "/employee-portal/assessments/exam-requests", "visible")
    assert data(own)[0]["status"] == "pending_leader" and own.json()["meta"]["total"] == 2
    assert "code_state" not in data(own)[0]


def test_author_may_request_and_be_assigned_own_test(exam):
    # Owner decision 14 Dec: the person who wrote a test may take it like anyone else.
    h = exam
    own = paper(h, "LEAD-OWN", level=1, author="lead")
    assert own in catalogue(h, "leademp")
    assert request_exam(h, "leademp", own)["status"] == "pending_hr"
    own_two = paper(h, "LEAD-OWN-2", level=1, author="lead")
    rows = data(
        h.api(
            "POST",
            "/assessments/exam-assignments",
            json={
                "instrument_id": own_two,
                "employee_ids": [str(h.employees["leademp"].id)],
                "request_key": "assign-author-1",
            },
        ),
        201,
    )
    assert [row["status"] for row in rows] == ["approved"]
    # The same leader may take a test written by someone else; his own request
    # skips the leader step because he leads that team himself.
    other = paper(h, "PY-1", level=1)
    assert request_exam(h, "leademp", other)["status"] == "pending_hr"
    # HR may assign directly to a team leader (as an employee).
    other_two = paper(h, "PY-B", level=1)
    rows = data(
        h.api(
            "POST",
            "/assessments/exam-assignments",
            json={
                "instrument_id": other_two,
                "employee_ids": [str(h.employees["leademp"].id), str(h.employees["hidden"].id)],
                "request_key": "assign-two-1",
            },
        ),
        201,
    )
    assert {row["status"] for row in rows} == {"approved"}
    assert {row["origin"] for row in rows} == {"hr_assign"}
    assert all(row["code_state"] == "none" for row in rows)
    assert (
        h.api(
            "POST",
            "/assessments/exam-assignments",
            "lead",
            json={
                "instrument_id": other_two,
                "employee_ids": [str(h.employees["visible"].id)],
                "request_key": "assign-lead-1",
            },
        ).status_code
        == 403
    )


def test_two_step_approval_and_leader_scope(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    other_paper = paper(h, "OT-1", level=1, team="other")
    mine = request_exam(h, "visible", one)
    theirs = request_exam(h, "hidden", other_paper)
    assert mine["status"] == "pending_leader"  # his team has a leader
    assert theirs["status"] == "pending_hr"  # the other team has none
    assert mine["team"]["id"] == str(h.team_id)
    # HR cannot skip the leader step.
    early = h.api(
        "POST",
        f"/assessments/exam-requests/{mine['id']}/hr-decision",
        json={"approve": True, "expected_revision": 1},
    )
    assert (early.status_code, early.json()["error"]["code"]) == (409, "ASSESSMENT_REQUEST_STAGE")
    # The leader sees only his team's waiting requests.
    listed = data(h.api("GET", "/assessments/exam-requests", "lead"))
    assert [row["id"] for row in listed] == [mine["id"]]
    assert "code_state" not in listed[0]
    assert h.api("GET", "/assessments/exam-requests?stage=hr", "lead").status_code == 403
    assert (
        h.api("GET", f"/assessments/exam-requests?team_id={h.other_team_id}", "lead").status_code
        == 404
    )
    hidden = h.api(
        "POST",
        f"/assessments/exam-requests/{theirs['id']}/leader-decision",
        "lead",
        json={"approve": True, "expected_revision": 1},
    )
    assert hidden.status_code == 404
    assert (
        h.api(
            "POST",
            f"/assessments/exam-requests/{mine['id']}/hr-decision",
            "lead",
            json={"approve": True, "expected_revision": 1},
        ).status_code
        == 403
    )
    no_reason = h.api(
        "POST",
        f"/assessments/exam-requests/{mine['id']}/leader-decision",
        "lead",
        json={"approve": False, "expected_revision": 1},
    )
    assert no_reason.status_code == 422
    approved = approve(h, mine)
    assert approved["leader"]["decided_at"] and approved["hr"]["decided_at"]
    assert reveal(h, approved, "lead").status_code == 403
    # HR sees every stage; a decline carries its reason to the employee.
    assert {row["id"] for row in data(h.api("GET", "/assessments/exam-requests?stage=hr"))} == {
        theirs["id"]
    }
    declined = data(
        h.api(
            "POST",
            f"/assessments/exam-requests/{theirs['id']}/hr-decision",
            json={"approve": False, "reason": "Not this month", "expected_revision": 1},
        )
    )
    assert declined["status"] == "declined"
    own = data(h.api("GET", "/employee-portal/assessments/exam-requests", "hidden"))
    assert own[0]["decline_reason"] == "Not this month"
    # Leader cannot reset attempts, reveal codes, see exam sessions or map papers.
    assert (
        h.api(
            "POST",
            f"/assessments/attempts/{uuid4()}/reset",
            "lead",
            json={"expected_revision": 1, "reason": "Leader tries"},
        ).status_code
        == 403
    )
    assert h.api("GET", "/assessments/exam-codes/ready", "lead").status_code == 403
    # The old team-paper mapping routes are gone (assignment rules replaced them).
    assert h.api("GET", "/assessments/team-papers", "lead").status_code == 404
    assert h.api("GET", "/assessments/exam-sessions", "lead").status_code == 403
    # The other company sees none of it.
    assert (
        h.api(
            "POST",
            f"/assessments/exam-requests/{theirs['id']}/hr-decision",
            "foreign",
            json={"approve": True, "expected_revision": 2},
        ).status_code
        == 404
    )


def test_code_reveal_is_hr_only_and_rotates(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    approved = approve(h, request_exam(h, "visible", one))
    first = data(reveal(h, approved))
    assert first["exams"] == [{"request_id": approved["id"], "title": "Exam PY-1"}]
    listed = data(h.api("GET", "/assessments/exam-requests?stage=approved"))
    row = next(item for item in listed if item["id"] == approved["id"])
    assert row["code_state"] == "active"
    assert first["code"] not in json.dumps(listed)
    # Spec 015: a new reveal revokes the earlier unused code (no revision needed).
    second = data(reveal(h, row))
    assert second["code"] != first["code"]
    listed = data(h.api("GET", "/assessments/exam-requests?stage=approved"))
    assert next(item for item in listed if item["id"] == approved["id"])["code_state"] == "active"


def test_on_request_rule_replaces_team_mapping(exam):
    """Owner request 13 Dec: an "on request" rule for a team is the old mapping.

    Expected by hand: the visible employee (Fixture team) sees the test while
    the rule is active; ending the rule removes it from his catalogue; a leader
    cannot offer a test he did not write; an unknown test is not found.
    """
    h = exam
    one = paper(h, "PY-1", level=1, team=None)
    assert catalogue(h) == {}
    rule = offer(h, one, h.team_id)
    assert rule["delivery"] == "on_request" and rule["source"] == "manual"
    assert set(catalogue(h)) == {one}
    # The other team's member is not offered it.
    assert catalogue(h, "hidden") == {}
    team_audience = {"include": [{"conditions": [{"type": "teams", "team_ids": [str(h.team_id)]}]}]}
    unknown = h.api(
        "POST",
        "/assessments/rules",
        json={
            "instrument_id": str(uuid4()),
            "audience": team_audience,
            "delivery": "on_request",
            "request_key": "unknown-test-1",
        },
    )
    assert unknown.status_code == 404
    # A leader may not offer HR's test (he did not write it): not found for him.
    refused = h.api(
        "POST",
        "/assessments/rules",
        "lead",
        json={
            "instrument_id": one,
            "audience": team_audience,
            "delivery": "on_request",
            "request_key": "lead-offer-1",
        },
    )
    assert refused.status_code == 404
    ended = data(
        h.api(
            "POST",
            f"/assessments/rules/{rule['id']}/status",
            json={"action": "end", "expected_revision": rule["revision"]},
        )
    )
    assert ended["status"] == "ended"
    assert catalogue(h) == {}


def test_ready_list_shows_only_approved_exams_and_the_notice_points_to_it(exam):
    """My assessments lists the approved exams under Ready to take, and the
    approval notice sends the employee there (Take the exam, then HR's code)."""
    h = exam
    first = paper(h, "RD-1", level=1)
    second = paper(h, "RE-1", level=1)
    approved = approve(h, request_exam(h, "visible", first))
    waiting = request_exam(h, "visible", second)
    assert waiting["status"] == "pending_leader"

    ready = data(
        h.api("GET", "/employee-portal/assessments/exam-requests?status=approved", "visible")
    )
    assert [row["id"] for row in ready] == [approved["id"]]
    everything = data(h.api("GET", "/employee-portal/assessments/exam-requests", "visible"))
    assert {row["id"] for row in everything} == {approved["id"], waiting["id"]}
    # Only his own: another employee's ready list is empty.
    assert (
        data(h.api("GET", "/employee-portal/assessments/exam-requests?status=approved", "hidden"))
        == []
    )
    bad = h.api("GET", "/employee-portal/assessments/exam-requests?status=anything", "visible")
    assert bad.status_code == 422

    notices = data(h.api("GET", "/employee-portal/notifications", "visible"))
    decided = [row for row in notices if row["type"] == "assessment.exam_request_decided"]
    assert decided and decided[0]["title"] == "Your exam request was approved"
    assert "Take the exam" in decided[0]["message"]
    assert "/exam" not in decided[0]["message"]
