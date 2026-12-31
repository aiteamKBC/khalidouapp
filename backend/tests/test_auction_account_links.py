"""Spec 023: which dashboard account belongs to which employee (contract-managers.md, "Linking").

"owner" is the protected owner of the company, "hr" an admin, "lead" manages "Fixture house" and "empty"
nothing. None of them is linked at the start. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from uuid import UUID

import pytest

from auction_manager_world import account_row, from_portal, house_only, managers_of
from auction_strike_world import second_house
from auction_world import (
    accept,
    acceptors,
    add_person,
    award,
    bids,
    close,
    handed_in,
    ledger,
    link_account,
    nobody,
    person_id,
    publish_new,
    queue,
    refused,
    send_bid,
    set_admin_status,
    set_status,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    PERSON_KEYS,
    dash,
    h,
    make_house,
    rows,
    rule,
)
from test_auction_veil import managers_bid  # noqa: F401 - a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuditLog,
    TaskAcceptanceStep,
    TaskBidReader,
    TaskNotification,
)

ACCOUNT_KEYS = {"id", "name", "email", "role", "is_admin", "houses", "employee", "can_change"}


def path_of(h, account):
    return f"/accounts/{person_id(h, f'admin {account}')}/employee"


def link(h, account, key, actor="owner"):
    body = {"employee_id": person_id(h, key)}
    return dash(h, "PUT", path_of(h, account), actor, json=body)


def unlink(h, account, actor="owner"):
    return dash(h, "DELETE", path_of(h, account), actor)


def listed(h, actor="owner"):
    """The two lists, each by the name of the account."""
    shown = data(dash(h, "GET", "/accounts", actor))
    assert set(shown) == {"unlinked", "linked"}
    names = {str(admin.id): key for key, admin in h.admins.items()}
    return {kind: {names[one["id"]]: one for one in found} for kind, found in shown.items()}


def linked_to(h, account):
    return account_row(h, account).employee_id


def logged(h):
    found = rows(h, AuditLog, AuditLog.action.in_(["account_linked", "account_unlinked"]))
    return [
        (row.action, row.entity_type, row.entity_id, row.admin_user_id, row.details)
        for row in sorted(found, key=lambda row: row.created_at)
    ]


# ---- the lists -------------------------------------------------------------------------


def test_the_accounts_of_nobody_and_the_linked_ones(h):
    link_account(h, "hr", "visible")
    add_person(h, "empty", team=None)  # an employee with the email of the account "empty"
    shown = listed(h)
    assert (set(shown["unlinked"]), set(shown["linked"])) == ({"owner", "lead", "empty"}, {"hr"})
    for one in [*shown["unlinked"].values(), *shown["linked"].values()]:
        assert set(one) == ACCOUNT_KEYS

    lead = shown["unlinked"]["lead"]
    assert (lead["name"], lead["email"], lead["role"], lead["is_admin"]) == (
        "Fixture lead", "lead@example.invalid", "team_owner", False,
    )  # fmt: skip
    assert lead["houses"] == [{"en": "Fixture house", "ar": ""}]
    assert (lead["employee"], lead["can_change"]) == (None, True)
    # The one with the same email is only suggested. Nothing is linked by looking.
    assert shown["unlinked"]["empty"]["employee"]["id"] == person_id(h, "empty")
    assert linked_to(h, "empty") is None
    hr = shown["linked"]["hr"]
    assert set(hr["employee"]) == PERSON_KEYS and hr["employee"]["id"] == person_id(h, "visible")
    assert (hr["is_admin"], hr["houses"]) == (True, [])
    # Not one's own.
    assert shown["unlinked"]["owner"]["can_change"] is False


def test_accounts_out_of_use_and_house_only_ones_are_not_there(h):
    house_only(h, "mia")
    set_admin_status(h, "empty")
    shown = listed(h)
    assert set(shown["unlinked"]) | set(shown["linked"]) == {"owner", "hr", "lead"}
    assert "foreign" not in shown["unlinked"]


def test_an_archived_house_is_not_named(h):
    old = second_house(h, "lead")
    with h.factory() as db:
        db.get(AuctionHouse, old).status = "archived"
        db.commit()
    assert [one["en"] for one in listed(h)["unlinked"]["lead"]["houses"]] == ["Fixture house"]


# ---- linking ---------------------------------------------------------------------------


def test_linking_and_taking_it_back(h):
    saved = data(link(h, "lead", "visible"))
    assert person_id(h, "admin lead") in {one["id"] for one in saved["linked"]}
    assert linked_to(h, "lead") == h.employees["visible"].id
    # They run the same house as before, now as somebody the rules recognise.
    assert data(dash(h, "GET", "/status"))["house_count"] == 1
    (house,) = data(dash(h, "GET", "", "owner"))["houses"]
    assert house["managers"][0]["employee_id"] == person_id(h, "visible")

    saved = data(unlink(h, "lead"))
    assert person_id(h, "admin lead") in {one["id"] for one in saved["unlinked"]}
    assert linked_to(h, "lead") is None
    details = {"employee_id": person_id(h, "visible"), "employee": "Fixture visible"}
    who = (h.admins["lead"].id, h.admins["owner"].id)
    assert logged(h) == [
        ("account_linked", "admin_user", *who, details),
        ("account_unlinked", "admin_user", *who, details),
    ]


def test_asking_for_what_is_so_already_writes_nothing(h):
    data(unlink(h, "lead"))
    assert logged(h) == []
    data(link(h, "lead", "visible"))
    data(link(h, "lead", "visible"))
    assert [row[0] for row in logged(h)] == ["account_linked"]


def test_an_account_nobody_can_use_lets_go(h):
    link_account(h, "empty", "visible")
    set_admin_status(h, "empty", "deleted")
    data(link(h, "lead", "visible"))
    assert (linked_to(h, "lead"), linked_to(h, "empty")) == (h.employees["visible"].id, None)


# ---- refusals --------------------------------------------------------------------------


def test_only_company_admins(h):
    house_only(h, "mia")
    for actor in ("lead", "empty", "mia"):
        refused(dash(h, "GET", "/accounts", actor), "ADMINS_ONLY", 403)
        refused(link(h, "empty", "visible", actor), "ADMINS_ONLY", 403)
        refused(unlink(h, "empty", actor), "ADMINS_ONLY", 403)
    assert logged(h) == [] and linked_to(h, "empty") is None


def test_an_account_that_is_not_there(h):
    house_only(h, "mia")  # not a dashboard account, so it is not found either
    set_admin_status(h, "empty")
    for account in ("foreign", "empty", "mia"):
        refused(link(h, account, "visible"), "ACCOUNT_NOT_FOUND", 404)
        refused(unlink(h, account), "ACCOUNT_NOT_FOUND", 404)
    body = {"employee_id": person_id(h, "visible")}
    refused(
        dash(h, "PUT", f"/accounts/{nobody()}/employee", "owner", json=body),
        "ACCOUNT_NOT_FOUND", 404,
    )  # fmt: skip


def test_an_employee_who_is_not_there(h):
    add_person(h, "ana")
    set_status(h, "ana")
    for key in ("foreign", "ana"):
        refused(link(h, "lead", key), "EMPLOYEE_NOT_FOUND", 404)
    body = {"employee_id": nobody()}
    refused(dash(h, "PUT", path_of(h, "lead"), "owner", json=body), "EMPLOYEE_NOT_FOUND", 404)
    assert linked_to(h, "lead") is None


@pytest.mark.parametrize(
    ("actor", "account"), [("owner", "owner"), ("hr", "hr"), ("hr", "owner")]
)
def test_ones_own_account_and_the_owners_are_protected(h, actor, account):
    refused(link(h, account, "visible", actor), "ACCOUNT_PROTECTED", 403)
    link_account(h, account, "visible")
    refused(unlink(h, account, actor), "ACCOUNT_PROTECTED", 403)
    assert linked_to(h, account) == h.employees["visible"].id


def test_an_account_has_one_employee_and_an_employee_one_account(h):
    add_person(h, "ana")
    link_account(h, "lead", "visible")
    refused(link(h, "lead", "ana"), "ACCOUNT_ALREADY_LINKED", 409)
    refused(link(h, "empty", "visible"), "EMPLOYEE_ALREADY_LINKED", 409)
    assert (linked_to(h, "lead"), linked_to(h, "empty")) == (h.employees["visible"].id, None)
    assert logged(h) == []


def test_a_manager_stays_linked_where_managers_may_bid(h, managers_bid):
    refused(unlink(h, "lead"), "MANAGERS_NOT_LINKED", 409)
    assert linked_to(h, "lead") == h.employees["boss"].id
    # Another house does not ask for it.
    add_person(h, "cara")
    second_house(h)
    link_account(h, "empty", "cara")
    data(unlink(h, "empty"))


# ---- in place of a house-only account --------------------------------------------------


def test_it_takes_over_from_the_house_only_account(h):
    """"mia" managed two houses from the portal; "empty", who runs one of them too, turns out to be
    the same person."""
    second = second_house(h)
    mia = house_only(h, "mia")
    house_only(h, "mia", house=second)
    acceptors(h, "admin mia")
    decided, waiting = handed_in(h, title="Decided"), handed_in(h, title="Waiting")
    data(accept(h, decided, "admin mia"))
    with h.factory() as db:
        db.add(
            TaskNotification(
                company_id=h.company_id, admin_user_id=mia.id, task_id=UUID(waiting),
                notification_type="house_comment", title="Kept", message="Kept", dedupe_key="kept",
            )
        )
        db.commit()

    data(link(h, "empty", "mia"))
    empty = h.admins["empty"].id
    assert linked_to(h, "empty") == h.employees["mia"].id
    # Every house once, and the old account in none.
    assert managers_of(h) == {h.admins["lead"].id, empty}
    assert managers_of(h, second) == {empty}
    assert rows(h, AuctionHouseManager, AuctionHouseManager.admin_user_id == mia.id) == []
    assert data(dash(h, "GET", "/status", "empty"))["house_count"] == 2
    (old,) = rows(h, AdminUser, AdminUser.id == mia.id)
    assert (old.status, old.employee_id) == ("deleted", None)

    # What waited for them waits for the account; what they decided stays as it was written.
    named = {
        str(row.task_id): row.admin_user_id
        for row in rows(h, TaskAcceptanceStep, TaskAcceptanceStep.admin_user_id.is_not(None))
    }
    assert named == {waiting: empty, decided: mia.id}
    assert waiting in {item["task_id"] for item in queue(h, "admin empty")["items"]}
    (notice,) = rows(h, TaskNotification, TaskNotification.title == "Kept")
    assert notice.admin_user_id == empty
    assert rows(h, TaskNotification, TaskNotification.admin_user_id == mia.id) == []
    data(accept(h, waiting, "admin empty"))
    data(accept(h, waiting))
    assert ledger(h, waiting) == {"visible": 55}
    # Work handed in from now on asks the account too: the rule names it.
    later = handed_in(h, title="Later")
    assert later in {item["task_id"] for item in queue(h, "admin empty")["items"]}
    # They have a dashboard account now, so the portal no longer opens the houses.
    refused(from_portal(h, "GET", "/status"), "NOT_A_HOUSE_MANAGER", 403)


def test_a_refused_link_takes_nothing_over(h):
    mia = house_only(h, "mia")
    link_account(h, "empty", "visible")
    refused(link(h, "empty", "mia"), "ACCOUNT_ALREADY_LINKED", 409)
    assert mia.id in managers_of(h)
    data(from_portal(h, "GET", "/status"))


# ---- auctions that are still undecided -------------------------------------------------


def test_the_owner_of_a_newly_linked_account_does_not_start_bidding(h, managers_bid):
    """Until now "hr" read every bid as nobody's, and "ana" could bid beside that."""
    open_, closed, decided = (
        publish_new(h, title)["id"] for title in ("Open", "Closed", "Decided")
    )
    with_bid = publish_new(h, "With a bid")["id"]
    data(send_bid(h, with_bid, "ana", 30))
    for task_id in (closed, decided):
        data(send_bid(h, task_id, "ben", 20))
        data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "hr"))
    (chosen,) = bids(h, decided)
    data(dash(h, "POST", f"/tasks/{decided}/award", "hr", json={"bid_id": str(chosen.id)}))

    data(link(h, "hr", "ana"))
    refused(send_bid(h, open_, "ana"), "BIDS_READ", 409)
    readers = rows(h, TaskBidReader, TaskBidReader.employee_id == h.employees["ana"].id)
    assert {str(row.task_id) for row in readers} == {open_, closed}
    (kept,) = bids(h, with_bid)
    assert (kept.employee_id, kept.state, kept.points) == (h.employees["ana"].id, "sent", 30)
    # From the next one on they are like every admin where managers may bid.
    data(send_bid(h, publish_new(h, "Later")["id"], "ana"))


def test_only_in_the_houses_the_account_could_read(h):
    """"empty" runs no house here, so its owner bids as before."""
    add_person(h, "ana")
    task_id = publish_new(h)["id"]
    other = publish_new(h, "In the other house", house=make_house(h, "Other house"))["id"]
    data(link(h, "empty", "ana"))
    assert rows(h, TaskBidReader) == []
    for one in (task_id, other):
        data(send_bid(h, one, "ana"))
    close(h, task_id)
    data(award(h, task_id, "ana"))
