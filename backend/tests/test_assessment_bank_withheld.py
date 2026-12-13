"""Spec 013 review fix: a team leader never sees the questions of an exam he can
be given. Synthetic people and questions only.

Expected results, written from the owner decision (not from the code):
- withheld when (a) the test is assigned to the leader's own employee row,
  (b) he has an open request for it, or (c) it targets a team where that
  employee row is an active member;
- withheld means: detail and preview keep title, subject, level and status
  but carry no instructions, passages or items, the image route and copy are
  refused with BANK_TEST_WITHHELD, and the bank list flags the row;
- HR, an unrelated leader, the author, a declined request and a team the
  leader only leads (team_owners) leave the questions visible.
"""

from hashlib import sha256
from uuid import UUID, uuid4

import pytest

from app.models import AdminUser, Employee, Team, TeamMember
from app.models.assessments import AssessmentExamRequest, AssessmentTeamPaper
from app.models.hci_content import HciContentAsset
from test_assessment_bank import bank_api, publish, ready_test  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

WITHHELD = "BANK_TEST_WITHHELD"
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
    """Map the test to a team; with ``member_id`` a new team with that member."""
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
            AssessmentTeamPaper(
                company_id=b.h.company_id,
                team_id=team_id,
                instrument_id=UUID(instrument_id),
                role="specialist",
                created_by_admin_user_id=b.h.admins["hr"].id,
            )
        )
        db.commit()


def detail(b, test, actor):
    return data(b.call("GET", f"/bank/{test['instrument_id']}", actor))


def assert_withheld(b, test, actor="lead"):
    seen = detail(b, test, actor)
    assert seen["content_withheld"] is True
    # Metadata stays.
    assert seen["title"] == "Synthetic Python"
    assert seen["code"] == test["code"]
    assert seen["state"] == "published"
    assert seen["level"] == test["level"] and seen["subject"] == test["subject"]
    assert seen["can_edit"] is False and seen["can_view_keys"] is False
    current = seen["current_version"]
    assert current["status"] == "published" and current["item_count"] == 2
    assert current["items"] == [] and current["passages"] == []
    assert current["instructions"] == ""
    response = b.call("GET", f"/bank/{test['instrument_id']}", actor)
    assert "Synthetic question" not in response.text
    preview = b.call("GET", f"/bank/{test['instrument_id']}/preview", actor)
    body = data(preview)
    assert body["content_withheld"] is True
    assert body["items"] == [] and body["passages"] == [] and body["instructions"] == ""
    assert body["title"] == "Synthetic Python"
    assert "Synthetic question" not in preview.text
    copy = b.call(
        "POST", f"/bank/{test['instrument_id']}/copy", actor, json={"code": f"CP-{test['code']}"}
    )
    assert copy.status_code == 403
    assert copy.json()["error"]["code"] == WITHHELD
    rows = {row["code"]: row for row in data(b.call("GET", "/bank", actor))}
    assert rows[test["code"]]["content_withheld"] is True
    assert "items" not in rows[test["code"]]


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
    assert_visible(b, test, "lead")
    add_request(b, test["instrument_id"], b.leader_employee_id, "approved")
    assert_withheld(b, test)


def test_a_completed_attempt_still_withholds(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-AC")
    add_request(b, test["instrument_id"], b.leader_employee_id, "completed")
    assert_withheld(b, test)


def test_b_open_request_from_the_leader_withholds_questions(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-B")
    add_request(b, test["instrument_id"], b.leader_employee_id, "pending_hr")
    assert_withheld(b, test)


def test_declined_or_cancelled_request_does_not_withhold(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-BD")
    add_request(b, test["instrument_id"], b.leader_employee_id, "declined")
    add_request(b, test["instrument_id"], b.leader_employee_id, "cancelled")
    assert_visible(b, test, "lead")


def test_c_target_team_where_the_leader_is_a_member_withholds(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-C")
    target_team(b, test["instrument_id"], member_id=b.leader_employee_id)
    assert_withheld(b, test)


def test_team_he_only_leads_does_not_withhold(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-CL")
    # ``lead`` owns b.h.team_id (team_owners) but is not a member of it.
    target_team(b, test["instrument_id"], team_id=b.h.team_id)
    assert_visible(b, test, "lead")


def test_another_employees_request_does_not_withhold(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-OTHER")
    add_request(b, test["instrument_id"], b.h.employees["visible"].id, "approved")
    assert_visible(b, test, "lead")


def test_hr_and_an_unrelated_leader_still_see_questions(withheld_api):
    b = withheld_api
    test = published_by_hr(b, "WH-HR")
    add_request(b, test["instrument_id"], b.leader_employee_id, "approved")
    target_team(b, test["instrument_id"], member_id=b.leader_employee_id)
    assert_withheld(b, test, "lead")
    assert_visible(b, test, "lead2")  # leader without an employee row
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
    assert b.call("GET", path, "lead").status_code == 200
    add_request(b, test["instrument_id"], b.leader_employee_id, "pending_leader")
    refused = b.call("GET", path, "lead")
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == WITHHELD
    assert b.call("GET", path, "hr").status_code == 200
    assert b.call("GET", path, "lead2").status_code == 200
