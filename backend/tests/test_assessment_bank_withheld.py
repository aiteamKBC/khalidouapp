"""A team leader's bank is the tests he wrote. Synthetic people and questions only.

History: the spec 013 review hid the questions of an exam a leader can be
given. The owner decision of 2026-12-13 goes further: a leader sees only the
tests he wrote, so every other test is "not found" for him whatever its
mapping, requests or attempts.

Expected results, written from the owner decision (not from the code):
- a test written by HR is absent from the leader's bank list, and its detail,
  preview, copy and image routes answer 404, in every case the old withheld
  rule covered (assigned to him, open request, target team he belongs to)
  and in the cases it did not (a team he only leads, another employee's
  request, a leader without an employee row);
- HR keeps every test with keys and copy, even with its own requests;
- the author always sees his own test with its questions.
"""

from hashlib import sha256
from uuid import UUID, uuid4

import pytest

from app.models import AdminUser, Employee, Team, TeamMember
from app.models.assessments import AssessmentAssignmentRule, AssessmentExamRequest
from app.models.hci_content import HciContentAsset
from test_assessment_bank import bank_api, publish, ready_test  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

PNG = b"\x89PNG\r\n\x1a\n" + b"synthetic-withheld-figure"


@pytest.fixture()
def withheld_api(bank_api):  # noqa: F811
    """The bank fixture plus an employee row for the leader ``lead``."""
    b = bank_api
    with b.h.factory() as db:
        own = Employee(
            company_id=b.h.company_id,
            name="Fixture leader self",
            email="leader-self@example.invalid",
            employee_code="leader-self",
            job_title="Team leader",
            status="active",
        )
        db.add(own)
        db.flush()
        lead = db.get(AdminUser, b.h.admins["lead"].id)
        lead.employee_id = own.id
        db.commit()
        b.leader_employee_id = own.id
    yield b
    with b.h.factory() as db:
        lead = db.get(AdminUser, b.h.admins["lead"].id)
        lead.employee_id = None
        db.commit()


def published_by_hr(b, code):
    return data(publish(b, ready_test(b, "hr", code), "hr"))


def add_request(b, instrument_id, employee_id, status):
    with b.h.factory() as db:
        db.add(
            AssessmentExamRequest(
                company_id=b.h.company_id,
                employee_id=employee_id,
                instrument_id=UUID(instrument_id),
                origin="hr_assign" if status == "approved" else "employee",
                status=status,
                request_key=f"withheld-{uuid4()}",
                revision=1,
            )
        )
        db.commit()


def target_team(b, instrument_id, *, member_id=None, team_id=None):
    """Offer the test to a team on request (an assignment rule since the owner
    request of 13 Dec); with ``member_id`` a new team with that member."""
    with b.h.factory() as db:
        if team_id is None:
            team = Team(company_id=b.h.company_id, name=f"Team {uuid4()}", status="active")
            db.add(team)
            db.flush()
            team_id = team.id
            db.add(
                TeamMember(team_id=team_id, employee_id=member_id, status="active", role="member")
            )
        db.add(
            AssessmentAssignmentRule(
                company_id=b.h.company_id,
                instrument_id=UUID(instrument_id),
                audience={
                    "include": [{"conditions": [{"type": "teams", "team_ids": [str(team_id)]}]}],
                    "exclude": [],
                },
                delivery="on_request",
                repeat="once",
                include_future=True,
                status="active",
                source="manual",
                created_by_admin_user_id=b.h.admins["hr"].id,
            )
        )
        db.commit()


def detail(b, test, actor):
    return data(b.call("GET", f"/bank/{test['instrument_id']}", actor))


def assert_hidden(b, test, actor="lead"):
    """Not in his bank: every route answers 404 and no question text leaks."""
    for path in (f"/bank/{test['instrument_id']}", f"/bank/{test['instrument_id']}/preview"):
        response = b.call("GET", path, actor)
        assert response.status_code == 404, path
        assert "Synthetic question" not in response.text
    copy = b.call(
        "POST", f"/bank/{test['instrument_id']}/copy", actor, json={"code": f"CP-{test['code']}"}
    )
    assert copy.status_code == 404
    assert test["code"] not in {row["code"] for row in data(b.call("GET", "/bank", actor))}


def assert_visible(b, test, actor):
    seen = detail(b, test, actor)
    assert seen["content_withheld"] is False
    assert [item["original_id"] for item in seen["current_version"]["items"]] == ["Q1", "Q2"]
    preview = data(b.call("GET", f"/bank/{test['instrument_id']}/preview", actor))
    assert preview["content_withheld"] is False
    assert [item["original_id"] for item in preview["items"]] == ["Q1", "Q2"]


def test_a_assigned_to_the_leader_withholds_questions(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-A")
    assert_hidden(b, test, "lead")
    add_request(b, test["instrument_id"], b.leader_employee_id, "approved")
    assert_hidden(b, test)


def test_a_completed_attempt_still_withholds(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-AC")
    add_request(b, test["instrument_id"], b.leader_employee_id, "completed")
    assert_hidden(b, test)


def test_b_open_request_from_the_leader_withholds_questions(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-B")
    add_request(b, test["instrument_id"], b.leader_employee_id, "pending_hr")
    assert_hidden(b, test)


def test_declined_or_cancelled_request_does_not_withhold(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-BD")
    add_request(b, test["instrument_id"], b.leader_employee_id, "declined")
    add_request(b, test["instrument_id"], b.leader_employee_id, "cancelled")
    assert_hidden(b, test, "lead")


def test_c_target_team_where_the_leader_is_a_member_withholds(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-C")
    target_team(b, test["instrument_id"], member_id=b.leader_employee_id)
    assert_hidden(b, test)


def test_team_he_only_leads_does_not_withhold(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-CL")
    # ``lead`` owns b.h.team_id (team_owners) but is not a member of it.
    target_team(b, test["instrument_id"], team_id=b.h.team_id)
    assert_hidden(b, test, "lead")


def test_another_employees_request_does_not_withhold(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-OTHER")
    add_request(b, test["instrument_id"], b.h.employees["visible"].id, "approved")
    assert_hidden(b, test, "lead")


def test_hr_and_an_unrelated_leader_still_see_questions(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-HR")
    add_request(b, test["instrument_id"], b.leader_employee_id, "approved")
    target_team(b, test["instrument_id"], member_id=b.leader_employee_id)
    assert_hidden(b, test, "lead")
    assert_hidden(b, test, "lead2")  # leader without an employee row
    assert_visible(b, test, "hr")
    # HR keeps keys and copy even when HR's own employee row has a request.
    with b.h.factory() as db:
        own = Employee(
            company_id=b.h.company_id,
            name="Fixture hr self",
            email="hr-self@example.invalid",
            employee_code="hr-self",
            job_title="HR",
            status="active",
        )
        db.add(own)
        db.flush()
        db.get(AdminUser, b.h.admins["hr"].id).employee_id = own.id
        db.commit()
        hr_employee = own.id
    add_request(b, test["instrument_id"], hr_employee, "pending_hr")
    assert_visible(b, test, "hr")
    assert detail(b, test, "hr")["can_view_keys"] is True
    copied = b.call("POST", f"/bank/{test['instrument_id']}/copy", "hr", json={"code": "WH-HR-C"})
    assert copied.status_code == 201
    with b.h.factory() as db:
        db.get(AdminUser, b.h.admins["hr"].id).employee_id = None
        db.commit()


def test_the_author_is_never_withheld(withheld_api):
    b = withheld_api
    test = data(publish(b, ready_test(b, "lead", "WH-AUTH"), "lead"))
    target_team(b, test["instrument_id"], member_id=b.leader_employee_id)
    assert_visible(b, test, "lead")
    assert detail(b, test, "lead")["can_edit"] is True


def test_images_of_a_withheld_test_are_refused(withheld_api):
    from app.core.config import settings

    b = withheld_api
    test = published_by_hr(b, "WH-IMG")
    storage = settings.hci_content_storage_path
    storage.mkdir(parents=True, exist_ok=True)
    key = f"withheld-figure-{uuid4()}.png"
    (storage / key).write_bytes(PNG)
    with b.h.factory() as db:
        asset = HciContentAsset(
            company_id=b.h.company_id,
            instrument_id=UUID(test["instrument_id"]),
            storage_key=key,
            original_name="figure.png",
            content_type="image/png",
            byte_size=len(PNG),
            sha256=sha256(PNG).hexdigest(),
        )
        db.add(asset)
        db.commit()
        asset_id = asset.id
    path = f"/bank/{test['instrument_id']}/images/{asset_id}"
    assert b.call("GET", path, "lead").status_code == 404
    add_request(b, test["instrument_id"], b.leader_employee_id, "pending_leader")
    assert b.call("GET", path, "lead").status_code == 404
    assert b.call("GET", path, "lead2").status_code == 404
    assert b.call("GET", path, "hr").status_code == 200
