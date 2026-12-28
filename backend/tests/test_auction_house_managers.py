"""Spec 023: house managers are employees (contract-managers.md, "Accounts" and "Shapes"): who can be
chosen, and with which account they manage.

In "Fixture house" the manager is the dashboard account "lead", which is linked to nobody. What a
manager without a dashboard account may open is in ``test_auction_portal_managers.py``. Invented
people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest
from sqlalchemy import select

from auction_manager_world import (
    account_of,
    account_row,
    accounts,
    dashboard_token,
    house_only,
    managers_of,
    new_house,
    set_managers,
)
from auction_world import (
    accept,
    add_person,
    add_team,
    bids,
    fixture_team,
    give,
    hand_in,
    ledger,
    link_account,
    lot,
    nobody,
    person_id,
    publish_new,
    refused,
    run,
    send_bid,
    set_admin_status,
    set_status,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    API,
    PERSON_KEYS,
    dash,
    h,
    make_house,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    AdminPermissionOverride,
    AdminUser,
    AuctionHouse,
    AuditLog,
    Employee,
    Team,
    TeamOwner,
)
from app.models.admin_user import HOUSE_ONLY

BIDS = "auction.managers_may_bid"


def same_email(h, account, key):
    """An account nobody linked, with this employee's email in other letters."""
    with h.factory() as db:
        db.get(AdminUser, h.admins[account].id).email = f"{key}@example.invalid"
        db.get(Employee, h.employees[key].id).email = f"{key.capitalize()}@Example.invalid"
        db.commit()


def shown_managers(card):
    return {
        one["employee_id"]: (one["id"], one["name"], one["has_account"]) for one in card["managers"]
    }


# ---- how many --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {"manager_ids": []},
        {"manager_ids": [], "unlinked_manager_ids": []},
        {"unlinked_manager_ids": ["{lead}"]},  # without the list it belongs to
    ],
)
def test_a_house_keeps_at_least_one_manager(h, body):
    body = {
        key: [one.format(lead=h.admins["lead"].id) for one in ids] for key, ids in body.items()
    }
    assert dash(h, "PATCH", f"/{h.house}", "owner", json=body).status_code == 422
    assert managers_of(h) == {h.admins["lead"].id}


def test_a_new_house_needs_one_too(h):
    assert new_house(h).status_code == 422
    # And takes no accounts of nobody: there is no "before" for them to be from.
    lead = person_id(h, "admin lead")
    assert new_house(h, "visible", unlinked_manager_ids=[lead]).status_code == 422
    assert len(rows(h, AuctionHouse)) == 1


# ---- which account ---------------------------------------------------------------------


def test_each_employee_manages_with_the_account_they_have(h):
    add_person(h, "ana")
    add_person(h, "ben")
    link_account(h, "hr", "ana")
    same_email(h, "empty", "ben")
    card = data(new_house(h, "ana", "ben", "visible", "ana"), 201)

    made = account_of(h, "visible")
    assert shown_managers(card) == {
        person_id(h, "ana"): (person_id(h, "admin hr"), "Fixture hr", True),
        person_id(h, "ben"): (person_id(h, "admin empty"), "Fixture empty", True),
        person_id(h, "visible"): (str(made.id), "Fixture visible", False),
    }
    assert set(card["managers"][0]) == PERSON_KEYS | {"employee_id", "has_account"}
    # What the next sign-in to the dashboard would have done.
    assert account_row(h, "empty").employee_id == h.employees["ben"].id
    assert account_row(h, "empty").status == "active"


def test_a_house_only_account_opens_nothing_by_itself(h):
    data(new_house(h, "visible"), 201)
    made = account_of(h, "visible")
    assert (made.status, made.company_id) == (HOUSE_ONLY, h.company_id)
    assert (made.is_super_admin, made.permission_mode, made.data_scope) == (
        False, "role", "assigned_teams",
    )  # fmt: skip
    assert rows(h, AdminPermissionOverride, AdminPermissionOverride.admin_user_id == made.id) == []
    assert rows(h, TeamOwner, TeamOwner.admin_user_id == made.id) == []
    # Not a hash of anything, and an address nobody can receive a password at.
    assert not made.password_hash.startswith("$")
    assert made.email.endswith(".invalid") and made.email != h.employees["visible"].email
    # Even a dashboard token written for it is refused, on the house routes too.
    for path in (f"{API}/status", API, "/api/v1/auth/me", "/api/v1/teams"):
        response = h.client.get(path, headers=dashboard_token(made))
        assert response.status_code == 401, path


def test_the_same_account_is_used_for_every_house(h):
    first = data(new_house(h, "visible"), 201)
    before = accounts(h)
    second = data(new_house(h, "visible"), 201)
    assert first["managers"][0]["id"] == second["managers"][0]["id"]
    assert accounts(h) == before


def test_it_carries_the_name_of_the_employee(h):
    house_only(h, "mia")
    with h.factory() as db:
        db.get(Employee, h.employees["mia"].id).name = "Renamed Person"
        db.commit()
    (card,) = data(dash(h, "GET", "", "owner"))["houses"]
    assert {one["name"] for one in card["managers"]} == {"Fixture lead", "Renamed Person"}


def test_a_dashboard_account_taken_away_is_used_again_for_the_houses_only(h):
    """"hr" was a company admin until People made them an employee."""
    add_person(h, "ana")
    link_account(h, "hr", "ana")
    with h.factory() as db:
        db.add(
            AdminPermissionOverride(
                company_id=h.company_id, admin_user_id=h.admins["hr"].id,
                permission_key="payroll.manage", allowed=True,
            )
        )
        db.commit()
    changed = h.client.patch(
        f"/api/v1/people/employee/{person_id(h, 'ana')}/role",
        headers=h.headers["owner"], json={"role": "employee"},
    )  # fmt: skip
    assert data(changed)["role"] == "employee"
    assert account_row(h, "hr").status == "deleted"

    before = accounts(h)
    card = data(new_house(h, "ana"), 201)
    assert shown_managers(card) == {
        person_id(h, "ana"): (person_id(h, "admin hr"), "Fixture ana", False)
    }
    again = account_row(h, "hr")
    assert (again.status, again.role, again.data_scope) == (
        HOUSE_ONLY, "team_owner", "assigned_teams",
    )  # fmt: skip
    assert accounts(h) == before
    kept = AdminPermissionOverride.admin_user_id == again.id
    assert rows(h, AdminPermissionOverride, kept) == []
    # The old sign-in does not come back to life with it.
    assert dash(h, "GET", "/status", "hr").status_code == 401


def test_the_owner_account_is_never_turned_into_one(h):
    add_person(h, "ana")
    link_account(h, "owner", "ana")
    set_admin_status(h, "owner")
    refused(new_house(h, "ana", actor="hr"), "INVALID_MANAGER", 422)
    kept = account_row(h, "owner")
    assert (kept.status, kept.role, kept.is_super_admin) == ("disabled", "general_admin", True)


# ---- who cannot be chosen --------------------------------------------------------------


@pytest.mark.parametrize("status", ["archived", "inactive", "invited"])
def test_only_active_employees_are_chosen(h, status):
    add_person(h, "ana")
    set_status(h, "ana", status)
    before = accounts(h)
    refused(new_house(h, "visible", "ana"), "INVALID_MANAGER", 422)
    refused(set_managers(h, "ana", keep=["lead"]), "INVALID_MANAGER", 422)
    # Nothing is left behind of a refused list, for the good one in it either.
    assert accounts(h) == before and account_of(h, "visible") is None
    assert managers_of(h) == {h.admins["lead"].id}


def test_nor_anyone_from_another_company_or_an_account(h):
    before = accounts(h)
    for wrong in (person_id(h, "foreign"), person_id(h, "admin lead"), nobody()):
        body = {"manager_ids": [wrong]}
        refused(dash(h, "PATCH", f"/{h.house}", "owner", json=body), "INVALID_MANAGER", 422)
        refused(new_house(h, manager_ids=[wrong]), "INVALID_MANAGER", 422)
    assert accounts(h) == before


# ---- managers from before --------------------------------------------------------------


def test_an_unlinked_manager_from_before_stays_only_when_named(h):
    card = data(set_managers(h, "visible", keep=["lead"]))
    lead = next(one for one in card["managers"] if one["id"] == person_id(h, "admin lead"))
    assert (lead["employee_id"], lead["has_account"]) == (None, True)
    assert managers_of(h) == {h.admins["lead"].id, account_of(h, "visible").id}
    assert data(dash(h, "GET", "", "lead"))["houses"][0]["id"] == str(h.house)
    # They may be the only one.
    data(set_managers(h, keep=["lead"]))
    assert managers_of(h) == {h.admins["lead"].id}
    data(set_managers(h, "visible"))
    assert managers_of(h) == {account_of(h, "visible").id}
    # And once gone there is no way back but as an employee.
    refused(set_managers(h, "visible", keep=["lead"]), "INVALID_MANAGER", 422)


def test_a_new_account_of_nobody_cannot_be_added(h):
    for other in ("empty", "hr", "foreign"):
        refused(set_managers(h, "visible", keep=["lead", other]), "INVALID_MANAGER", 422)
    # Nor is a linked one kept by its account: the list of employees says who manages.
    add_person(h, "ana")
    link_account(h, "lead", "ana")
    refused(set_managers(h, "visible", keep=["lead"]), "INVALID_MANAGER", 422)
    assert managers_of(h) == {h.admins["lead"].id}


def test_the_change_is_in_the_audit_log(h):
    data(set_managers(h, "visible"))
    (log,) = rows(h, AuditLog, AuditLog.entity_type == "auction_house")
    assert (log.action, log.entity_id) == ("updated", h.house)
    assert log.details["manager_ids"] == [str(account_of(h, "visible").id)]


# ---- the rules about own bids and own work ---------------------------------------------


def test_managers_may_bid_once_all_of_them_are_employees(h):
    data(set_managers(h, "visible", keep=["lead"]))
    body = {"level": "house", "owner_id": str(h.house), "set": {BIDS: True}}
    refused(dash(h, "PUT", "/settings", "owner", json=body), "MANAGERS_NOT_LINKED", 409)
    data(set_managers(h, "visible"))
    data(dash(h, "PUT", "/settings", "owner", json=body))
    data(send_bid(h, data(send_task(h, lot(), actor="owner"), 201)["id"]))


def test_a_manager_from_the_portal_decides_nothing_about_an_auction_they_bid_on(h):
    link_account(h, "lead", "hidden")
    house_only(h, "mia", team=True)
    add_person(h, "ana")
    rule(h, BIDS, True)
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "ana", 21))
    data(send_bid(h, task_id, "mia", 34))
    shown = data(dash(h, "GET", f"/tasks/{task_id}/bids", "mia"))
    assert (shown["viewer"], [bid["points"] for bid in shown["bids"]]) == ("bidder", [34])
    refused(run(h, task_id, "auction/close", "mia"), "OWN_BID", 409)
    data(run(h, task_id, "auction/close"))
    (own,) = [bid for bid in bids(h, task_id) if bid.employee_id == h.employees["mia"].id]
    refused(run(h, task_id, "award", "mia", bid_id=str(own.id)), "OWN_BID", 409)


def test_nor_bids_where_managers_may_not(h):
    house_only(h, "mia", team=True)
    refused(send_bid(h, publish_new(h)["id"], "mia"), "AUCTION_NOT_FOUND", 404)


def test_nor_accepts_their_own_work(h):
    house_only(h, "mia", team=True)
    task_id = give(h, employee="mia")
    data(hand_in(h, task_id, "mia"))
    refused(accept(h, task_id, "admin mia"), "OWN_WORK", 403)
    assert ledger(h, task_id) == {}
    data(accept(h, task_id))
    assert ledger(h, task_id) == {"mia": 55}


def test_but_accepts_the_work_of_others(h):
    house_only(h, "mia")
    task_id = give(h)
    data(hand_in(h, task_id))
    data(accept(h, task_id, "admin mia"))
    assert ledger(h, task_id) == {"visible": 55}


# ---- the directory ---------------------------------------------------------------------


def leaders(h, actor="owner"):
    """(team, employee) by name, in the order given."""
    teams = {str(team.id): team.name for team in rows(h, Team)}
    names = {str(person.id): person.name for person in rows(h, Employee)}
    found = data(dash(h, "GET", "/directory", actor))["leaders"]
    assert all(set(one) == {"team_id", "employee_id"} for one in found)
    return [(teams[one["team_id"]], names[one["employee_id"]]) for one in found]


def lead_team(h, team_id, account):
    with h.factory() as db:
        db.add(TeamOwner(team_id=team_id, admin_user_id=h.admins[account].id))
        db.commit()


def test_leaders_are_the_team_leaders_set_in_khaliduo(h):
    """"lead" owns "Fixture team" from the start."""
    assert leaders(h) == []  # an account of nobody is no employee to suggest
    add_person(h, "ana")
    add_person(h, "ben")
    link_account(h, "lead", "ana")
    lead_team(h, add_team(h, "Another team"), "empty")
    same_email(h, "empty", "ben")
    assert leaders(h) == [("Another team", "Fixture ben"), ("Fixture team", "Fixture ana")]


@pytest.mark.parametrize("gone", ["account", "employee", "team"])
def test_only_leaders_still_there_are_suggested(h, gone):
    add_person(h, "ana")
    link_account(h, "lead", "ana")
    assert leaders(h) == [("Fixture team", "Fixture ana")]
    if gone == "account":
        set_admin_status(h, "lead")
    elif gone == "employee":
        set_status(h, "ana")
    else:
        with h.factory() as db:
            db.scalar(select(Team).where(Team.id == fixture_team(h))).status = "deleted"
            db.commit()
    assert leaders(h) == []


def test_a_manager_reads_only_the_leaders_of_their_own_teams(h):
    add_person(h, "ana")
    add_person(h, "ben")
    link_account(h, "lead", "ana")
    link_account(h, "empty", "ben")
    outside = add_team(h, "Outside team")
    lead_team(h, outside, "empty")
    assert len(leaders(h)) == 2
    assert leaders(h, "lead") == [("Fixture team", "Fixture ana")]
    house_only(h, "mia")
    assert leaders(h, "mia") == [("Fixture team", "Fixture ana")]
    make_house(h, "Open house", everyone=True, manager="lead")
    assert len(leaders(h, "lead")) == 2


def test_the_directory_names_the_job_and_leaves_out_house_only_accounts(h):
    house_only(h, "mia", team=True)
    link_account(h, "hr", "visible")
    shown = data(dash(h, "GET", "/directory", "owner"))
    assert "Fixture mia" not in {one["name"] for one in shown["admins"]}
    mia = next(one for one in shown["employees"] if one["id"] == person_id(h, "mia"))
    assert set(mia) >= PERSON_KEYS | {"job_title"}
    assert (mia["kind"], mia["job_title"], mia["has_account"]) == ("employee", "Engineer", False)
    visible = next(one for one in shown["employees"] if one["id"] == person_id(h, "visible"))
    assert visible["has_account"] is True
