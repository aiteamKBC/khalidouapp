"""Spec 023: a house-only account beside the screens for people and users (contract-managers.md): it
cannot sign in, is in no list, follows its employee when they leave and return, and becomes their
dashboard account when they get one.

"mia" manages "Fixture house" without a dashboard account, together with "lead". Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import UTC, datetime, timedelta

import pytest

from auction_manager_world import (
    account_of,
    accounts,
    dashboard_token,
    from_portal,
    house_only,
    managers_of,
)
from auction_routine_world import again, bid_and_win, next_form, start
from auction_world import (
    accept,
    fixture_team,
    hand_in,
    handed_in,
    ledger,
    person_id,
    refused,
    task_row,
)
from test_auction_tasks import dash, h, rows  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from test_identity_workflows import employee_onboarding_payload
from app.api.v1 import auth, employee_auth
from app.core.security import hash_password, verify_password
from app.models import AdminUser, Employee, TeamOwner
from app.models.admin_user import HOUSE_ONLY

EMAIL, PASSWORD = "mia@example.com", "Invented-first-1"


@pytest.fixture()
def mia(h, monkeypatch):
    """The house-only account; its employee has a portal password."""
    for module in (auth, employee_auth):  # these tests sign in more often than a person does
        monkeypatch.setattr(module, "enforce_rate_limit", lambda *_args, **_kwargs: None)
    house_only(h, "mia")
    with h.factory() as db:
        person = db.get(Employee, h.employees["mia"].id)
        person.email, person.portal_password_hash = EMAIL, hash_password(PASSWORD)
        db.commit()
    return account_of(h, "mia")


def owner(h, method, path, **body):
    """A request of the company's owner outside auction houses."""
    return h.client.request(
        method, "/api/v1" + path, headers=h.headers["owner"], json=body or None
    )


def sign_in(h, where="/auth", password=PASSWORD, email=EMAIL):
    body = {"email": email, "password": password}
    return h.client.post(f"/api/v1{where}/login", json=body)


def portal_opens(h, password=PASSWORD):
    data(sign_in(h, "/employee-auth", password))


def person_path(h, action=""):
    return f"/people/employee/{person_id(h, 'mia')}{action}"


def archive(h):
    yesterday = (datetime.now(UTC) - timedelta(days=1)).date().isoformat()
    return owner(h, "POST", person_path(h, "/archive"), reason="resigned", last_working_day=yesterday)


def promoted(h, mia, role="team_owner", password=PASSWORD):
    """The same row is now an ordinary dashboard account that still manages the house."""
    (same,) = rows(h, AdminUser, AdminUser.employee_id == h.employees["mia"].id)
    assert (same.id, same.status, same.role, same.email) == (mia.id, "active", role, EMAIL)
    assert same.id in managers_of(h)
    token = data(sign_in(h, password=password))["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    status = data(h.client.get("/api/v1/auction-houses/status", headers=headers))
    assert status["account_id"] == str(mia.id) and status["house_count"] >= 1
    listed = data(h.client.get("/api/v1/auction-houses", headers=headers))["houses"]
    assert str(h.house) in {house["id"] for house in listed}
    # The portal still opens, and no longer opens the managers' routes.
    portal_opens(h, password)
    refused(from_portal(h, "GET", "/status"), "NOT_A_HOUSE_MANAGER", 403)


# ---- what it is not --------------------------------------------------------------------


def test_nobody_signs_in_to_the_dashboard_with_it(h, mia):
    portal_opens(h)
    refused(sign_in(h), "INVALID_CREDENTIALS", 401)
    for password in ("!", "house_manager", PASSWORD):
        # An address like the account's own is not even accepted as one.
        assert sign_in(h, password=password, email=mia.email).status_code in {401, 422}
    me = h.client.get("/api/v1/auth/me", headers=dashboard_token(mia))
    assert me.status_code == 401


def test_it_is_not_among_the_users(h, mia):
    listed = data(owner(h, "GET", "/users"))
    assert str(mia.id) not in {one["id"] for one in listed}
    assert "accounts.invalid" not in str(listed)
    # Listing them gave nobody a dashboard.
    assert account_of(h, "mia").status == HOUSE_ONLY


def test_it_cannot_lead_a_team(h, mia):
    path = f"/teams/{fixture_team(h)}/owners"
    answer = owner(h, "POST", path, admin_user_id=str(mia.id))
    refused(answer, "TEAM_MANAGER_UNAVAILABLE", 409)
    assert rows(h, TeamOwner, TeamOwner.admin_user_id == mia.id) == []


# ---- leaving and coming back -----------------------------------------------------------


def test_archiving_and_restoring_the_employee(h, mia):
    data(archive(h))
    assert from_portal(h, "GET", "/status").status_code == 401
    (house,) = data(dash(h, "GET", "", "owner"))["houses"]
    assert [one["name"] for one in house["managers"]] == ["Fixture lead"]

    data(owner(h, "POST", person_path(h, "/restore")))
    back = account_of(h, "mia")
    assert (back.id, back.status) == (mia.id, HOUSE_ONLY)
    portal_opens(h)
    assert data(from_portal(h, "GET", "/status"))["house_count"] == 1
    refused(sign_in(h), "INVALID_CREDENTIALS", 401)


def test_deleting_the_employee(h, mia):
    refused(owner(h, "DELETE", person_path(h)), "PERSON_MUST_BE_ARCHIVED", 409)
    data(archive(h))
    data(owner(h, "DELETE", person_path(h)))
    (gone,) = rows(h, AdminUser, AdminUser.id == mia.id)
    assert gone.status == "deleted" and gone.email != mia.email
    assert from_portal(h, "GET", "/status").status_code == 401
    # The house and what was done in it stay, and it can be given another manager.
    (house,) = data(dash(h, "GET", "", "owner"))["houses"]
    assert (house["id"], [one["name"] for one in house["managers"]]) == (
        str(h.house), ["Fixture lead"],
    )  # fmt: skip


# ---- getting a dashboard account -------------------------------------------------------


@pytest.mark.parametrize("role", ["team_owner", "hr"])
def test_a_new_role_in_people_makes_it_their_dashboard_account(h, mia, role):
    done = handed_in(h, title="Accepted before")
    data(accept(h, done, "admin mia"))
    before = accounts(h)
    teams = [str(fixture_team(h))] if role == "team_owner" else []
    data(owner(h, "PATCH", person_path(h, "/role"), role=role, team_ids=teams))
    assert accounts(h) == before
    promoted(h, mia, role)
    # What they decided before is theirs still.
    assert ledger(h, done) == {"visible": 55}


def test_a_new_role_with_a_new_password(h, mia):
    """Asked for on the screen, so it replaces both, as for everybody else."""
    changed = "Invented-second-2"
    body = {"role": "hr", "team_ids": [], "password": changed}
    data(owner(h, "PATCH", person_path(h, "/role"), **body))
    promoted(h, mia, "hr", changed)


def test_an_invitation_as_a_team_manager(h, mia):
    before = accounts(h)
    answer = data(
        owner(
            h, "POST", "/people/invitations", name="Mia Invented", email=EMAIL,
            kind="team_manager", team_ids=[str(fixture_team(h))], timezone="Africa/Cairo",
            **employee_onboarding_payload(),
        )
    )  # fmt: skip
    # They work here already and have a password, so nothing waits for them to accept.
    assert (answer["admin_user_id"], answer["invitation"]) == (str(mia.id), None)
    assert accounts(h) == before
    promoted(h, mia)


def test_a_user_created_with_their_email(h, mia):
    before, typed = accounts(h), "Invented-third-3"
    answer = data(
        owner(
            h, "POST", "/users", name="Mia Invented", email=EMAIL, password=typed,
            role="team_owner", status="active",
        )
    )  # fmt: skip
    assert (answer["id"], accounts(h)) == (str(mia.id), before)
    # That screen sets one password for both, and never one that nothing can match.
    (person,) = rows(h, Employee, Employee.id == h.employees["mia"].id)
    assert verify_password(typed, person.portal_password_hash)
    promoted(h, mia, password=typed)


def test_being_made_an_employee_changes_nothing(h, mia):
    """People shows them as an employee, and somebody presses that role again."""
    data(owner(h, "PATCH", person_path(h, "/role"), role="employee"))
    same = account_of(h, "mia")
    assert (same.id, same.status) == (mia.id, HOUSE_ONLY)
    portal_opens(h)
    assert data(from_portal(h, "GET", "/status"))["house_count"] == 1


def test_and_back_from_a_dashboard_account_to_the_houses_only(h, mia):
    data(owner(h, "PATCH", person_path(h, "/role"), role="hr", team_ids=[]))
    data(owner(h, "PATCH", person_path(h, "/role"), role="employee"))
    assert account_of(h, "mia").status == "deleted"
    refused(sign_in(h), "INVALID_CREDENTIALS", 401)
    portal_opens(h)
    # An account taken away manages nothing until an admin chooses the person again.
    refused(from_portal(h, "GET", "/status"), "NOT_A_HOUSE_MANAGER", 403)
    house_only(h, "mia")
    assert account_of(h, "mia").id == mia.id
    portal_opens(h)
    assert data(from_portal(h, "GET", "/status"))["house_count"] == 1


def test_somebody_who_left_is_invited_back_as_a_team_manager(h, mia):
    """The archived house-only account becomes theirs: an employee never gets a second one."""
    data(archive(h))
    before = accounts(h)
    answer = data(
        owner(
            h, "POST", "/people/invitations", name="Mia Invented", email=EMAIL,
            kind="team_manager", team_ids=[str(fixture_team(h))], timezone="Africa/Cairo",
            **employee_onboarding_payload(),
        )
    )  # fmt: skip
    assert (answer["admin_user_id"], accounts(h)) == (str(mia.id), before)
    (same,) = rows(h, AdminUser, AdminUser.employee_id == h.employees["mia"].id)
    assert (same.email, same.status, same.archived_at) == (EMAIL, "invited", None)


def test_it_was_no_dashboard_account_after_they_left_either(h, mia):
    data(archive(h))
    (gone,) = [
        one for one in data(owner(h, "GET", "/people/archived-employees"))
        if one["id"] == person_id(h, "mia")
    ]  # fmt: skip
    assert (gone["admin_user_id"], gone["admin_role"]) == (None, None)


@pytest.mark.parametrize("left", [False, True])
def test_the_users_screen_cannot_change_it(h, mia, left):
    """Saving it there would put its address and its missing password on the employee."""
    if left:
        data(archive(h))
    for method, tail, body in (("GET", "/access", {}), ("PATCH", "", {"name": "Changed"})):
        refused(owner(h, method, f"/users/{mia.id}{tail}", **body), "ADMIN_NOT_FOUND", 404)
    assert str(mia.id) not in {one["id"] for one in data(owner(h, "GET", "/users"))}
    (person,) = rows(h, Employee, Employee.id == h.employees["mia"].id)
    assert person.email == EMAIL and verify_password(PASSWORD, person.portal_password_hash)


@pytest.mark.parametrize("left", [False, True])
def test_nor_one_that_was_a_dashboard_account_before(h, mia, left):
    """It still has the real email address, and no password to hand on."""
    data(owner(h, "PATCH", person_path(h, "/role"), role="hr", team_ids=[]))
    data(owner(h, "PATCH", person_path(h, "/role"), role="employee"))
    house_only(h, "mia")
    assert account_of(h, "mia").email == EMAIL
    if left:
        data(archive(h))
    refused(owner(h, "PATCH", f"/users/{mia.id}", name="Changed"), "ADMIN_NOT_FOUND", 404)
    assert str(mia.id) not in {one["id"] for one in data(owner(h, "GET", "/users"))}
    (person,) = rows(h, Employee, Employee.id == h.employees["mia"].id)
    assert person.name != "Changed" and verify_password(PASSWORD, person.portal_password_hash)


def test_a_new_role_brings_back_an_earlier_account_with_the_same_email(h, mia):
    with h.factory() as db:
        earlier = AdminUser(
            company_id=h.company_id, name="Mia Invented", email=EMAIL, password_hash="!",
            role="team_owner", status="deleted", permission_mode="role",
            data_scope="assigned_teams",
        )  # fmt: skip
        db.add(earlier)
        db.commit()
        earlier_id = earlier.id
    data(owner(h, "PATCH", person_path(h, "/role"), role="hr", team_ids=[]))
    (theirs,) = rows(h, AdminUser, AdminUser.employee_id == h.employees["mia"].id)
    assert (theirs.id, theirs.status, theirs.role) == (earlier_id, "active", "hr")
    (old,) = rows(h, AdminUser, AdminUser.id == mia.id)
    assert (old.status, old.employee_id) == ("deleted", None)
    # Their house came along.
    assert earlier_id in managers_of(h) and mia.id not in managers_of(h)


def test_a_routine_keeps_a_house_only_manager_who_accepts(h):
    """Version 1 names them; the next version, published with what the form offers, still does."""
    house_only(h)
    account = f"admin:{person_id(h, 'admin mia')}"
    first, routine_id = start(h, task_settings={"acceptance.steps": [account]})
    offered = data(next_form(h, routine_id))["task_settings"]
    assert offered["acceptance.steps"] == [account]
    second = again(h, routine_id, 2, task_settings=offered)
    for task_id in (first, second):
        bid_and_win(h, task_id, "visible", visible=20)
        hand_in(h, task_id)
        assert task_id in str(data(from_portal(h, "GET", "/reviews")))
        data(accept(h, task_id, "admin mia"))
        data(accept(h, task_id))  # the managers of the house come after the named step
        assert task_row(h, task_id).stage == "done"
