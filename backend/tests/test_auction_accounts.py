"""Spec 023, the owner's answer after the final review: a manager or admin account that is linked to
no employee record gets around none of the rules about own bids and own work.

"visible" and "ana" take part in the house; "lead" manages it. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_world import (
    answer_share,
    add_person,
    auctions,
    bid_of,
    close,
    employee_of,
    give,
    held_by,
    link_account,
    offer,
    person_id,
    publish_new,
    refused,
    run,
    send_bid,
    terms,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    make_house,
    rule,
    rows,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AdminUser, Employee, TaskAuction

BIDS = "auction.managers_may_bid"


def same_email(h, account, key):
    """The account is this employee's by email, and nobody has linked the two."""
    with h.factory() as db:
        row = db.get(AdminUser, h.admins[account].id)
        row.employee_id, row.email = None, f"{key}@example.invalid"
        db.get(Employee, h.employees[key].id).email = f"{key.capitalize()}@Example.invalid"
        db.commit()


def save(h, level="house", owner=None, actor="owner", clear=(), **values):
    body = {"level": level, "set": {BIDS: values["on"]} if values else {}, "clear": list(clear)}
    if level != "company":
        body["owner_id"] = str(owner or h.house)
    return dash(h, "PUT", "/settings", actor, json=body)


def warned(h, level="house", owner=None, actor="owner"):
    asked = {"level": level} | ({} if level == "company" else {"owner_id": str(owner or h.house)})
    found = data(dash(h, "GET", "/settings", actor, params=asked))["unlinked"]
    names = {person_id(h, f"admin {key}"): key for key in h.admins}
    return {(names[one["id"]], one["role"]) for one in found}


# ---- the warning -----------------------------------------------------------------------


def test_the_settings_name_every_unlinked_account(h):
    add_person(h, "ana")
    shown = warned(h)
    assert ("lead", "manager") in shown and {("hr", "admin"), ("owner", "admin")} <= shown
    link_account(h, "hr", "ana")
    link_account(h, "lead", "visible")
    assert {who for who, _role in warned(h)}.isdisjoint({"lead", "hr"})
    assert {who for who, _role in warned(h, "company")}.isdisjoint({"lead", "hr"})
    # A manager of the house reads the warning too.
    assert ("owner", "admin") in warned(h, actor="lead")


def test_a_house_is_not_warned_about_another_houses_manager(h):
    other = make_house(h, "Second house", manager="empty")
    link_account(h, "lead", "visible")
    assert ("empty", "manager") in warned(h, owner=other)
    assert "empty" not in {who for who, _role in warned(h)}
    assert ("empty", "manager") in warned(h, "company")


# ---- "managers may bid" ----------------------------------------------------------------


def test_managers_may_bid_waits_for_every_manager_of_the_house(h):
    details = refused(save(h, on=True), "MANAGERS_NOT_LINKED", 409)
    assert details["key"] == BIDS and details["names"]
    data(save(h, on=False))
    link_account(h, "lead", "visible")
    data(save(h, on=True))


def test_nor_for_the_company_while_a_house_follows_it(h):
    refused(save(h, "company", on=True), "MANAGERS_NOT_LINKED", 409)
    data(save(h, on=False))  # this house says no for itself
    data(save(h, "company", on=True))
    # Following the company again would turn it on here.
    refused(save(h, clear=[BIDS]), "MANAGERS_NOT_LINKED", 409)


def test_an_unlinked_manager_does_not_join_a_house_where_managers_bid(h):
    link_account(h, "lead", "visible")
    data(save(h, on=True))
    lead, empty = (person_id(h, f"admin {key}") for key in ("lead", "empty"))

    def managers(*people, **more):
        body = {"manager_ids": list(people), **more}
        return dash(h, "PATCH", f"/{h.house}", "owner", json=body)

    # A new manager is chosen as an employee, so an account of nobody has no way in.
    for sent in (
        managers(employee_of(h, "lead"), empty),
        managers(employee_of(h, "lead"), unlinked_manager_ids=[empty]),
    ):
        refused(sent, "INVALID_MANAGER", 422)
    assert [row["id"] for row in data(dash(h, "GET", "", "owner"))["houses"][0]["managers"]] == [lead]
    add_person(h, "ana")
    link_account(h, "empty", "ana")
    saved = data(managers(employee_of(h, "lead"), employee_of(h, "empty")))
    assert {row["id"] for row in saved["managers"]} == {lead, empty}


def test_a_round_published_with_an_unlinked_manager_keeps_managers_out(h):
    """The rule was on, and the account came later."""
    rule(h, BIDS, True)
    task_id = publish_new(h)["id"]
    (round_,) = rows(h, TaskAuction)
    assert round_.managers_may_bid is False
    link_account(h, "lead", "visible")
    refused(send_bid(h, task_id), "AUCTION_NOT_FOUND", 404)


# ---- the person behind it --------------------------------------------------------------


@pytest.mark.parametrize("managers_bid", [True, False])
@pytest.mark.parametrize("account", ["lead", "hr"])
def test_the_person_of_an_unlinked_account_does_not_bid(h, account, managers_bid):
    add_person(h, "ana")
    if managers_bid:
        link_account(h, "lead", "ana")
        rule(h, BIDS, True)
    task_id = publish_new(h)["id"]
    assert len(auctions(h)["open"]) == 1
    same_email(h, account, "visible")
    refused(send_bid(h, task_id), "AUCTION_NOT_FOUND", 404)
    assert auctions(h)["open"] == []
    # Linked, the rule of the house decides again.
    link_account(h, account, "visible")
    assert len(auctions(h)["open"]) == int(managers_bid)


@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nor_get_work_or_a_share_of_it(h, account):
    actor = "owner"
    add_person(h, "ana")
    task_id = give(h, employee="ana")
    lot = publish_new(h)["id"]
    data(send_bid(h, lot))
    close(h, lot)
    offered = give(h, employee="ana", title="Offered")
    data(offer(h, offered, "visible", 30, by="ana"))
    bid_id = bid_of(h, lot, "visible")["id"]
    same_email(h, account, "visible")
    to_them = {"employee_id": person_id(h, "visible"), "points": 40}
    refused(run(h, task_id, "assign", actor, **to_them), "MANAGER_NOT_LINKED", 409)
    refused(offer(h, task_id, "visible", 30, by="ana"), "MANAGER_NOT_LINKED", 409)
    refused(answer_share(h, offered, "visible"), "MANAGER_NOT_LINKED", 409)
    refused(run(h, lot, "award", actor, bid_id=bid_id), "MANAGER_NOT_LINKED", 409)
    assert held_by(h, task_id) == "ana"
    link_account(h, account, "visible")
    data(run(h, task_id, "assign", actor, **to_them))


@pytest.mark.parametrize("account", ["lead", "hr"])
def test_the_account_itself_does_nothing_until_it_is_linked(h, account):
    """Not even reading: it would be shown what a bidder must not see."""
    task_id = publish_new(h, auction=terms())["id"]
    data(dash(h, "GET", f"/tasks/{task_id}/bids", account))  # nobody's account is no problem
    same_email(h, account, "visible")
    for method, path in (
        ("GET", ""), ("GET", f"/{h.house}/board"), ("GET", f"/tasks/{task_id}"),
        ("GET", f"/tasks/{task_id}/bids"), ("POST", f"/tasks/{task_id}/auction/close"),
        ("GET", "/reviews"), ("GET", "/strikes"), ("GET", "/statistics"), ("GET", "/leaderboard"),
    ):  # fmt: skip
        refused(dash(h, method, path, account), "ACCOUNT_NOT_LINKED", 409)
    link_account(h, account, "visible")
    data(dash(h, "GET", "", account))


def test_signing_in_links_it(h):
    """What the warning tells them to do."""
    from app.services.person_access import enforce_admin_tracking_policy

    same_email(h, "lead", "visible")
    with h.factory() as db:
        # A link is found by the stored email, which is always in small letters.
        db.get(Employee, h.employees["visible"].id).email = "visible@example.invalid"
        db.flush()
        enforce_admin_tracking_policy(db, db.get(AdminUser, h.admins["lead"].id))
        db.commit()
    assert "lead" not in {who for who, _role in warned(h)}
    data(dash(h, "GET", "", "lead"))
