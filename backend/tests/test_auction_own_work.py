"""Spec 023: the owner's answers after M3 and M4 (contract-m4.md, contract-m5.md). A manager who holds
a task or has a share in it changes neither its points nor who has it; another manager does, and says
why. Nobody, admins included, gives work to themselves.

"visible" holds the work for 55 points; "ana" helps. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_world import (
    add_person,
    award_row,
    bulk,
    cancel,
    cut_from,
    everything,
    give,
    held_by,
    link_account,
    offer,
    part,
    part_ids,
    person_id,
    publish_new,
    refused,
    rest,
    run,
    share,
    split,
    task_of,
    tracker,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    payload,
    portal,
    rows,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import Task, TaskAward

WHY = "Invented why walnut"


@pytest.fixture()
def work(h):
    add_person(h, "ana")
    add_person(h, "ben")
    return give(h)


def assign(h, task_id, key, points, actor="lead", **more):
    body = {"employee_id": person_id(h, key), "points": points, **more}
    return run(h, task_id, "assign", actor, **body)


@pytest.mark.parametrize("part", ["holds it", "helps", "was offered a share"])
@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nobody_changes_the_points_of_their_own_work(h, work, part, account):
    """An admin account counts through its person like any other."""
    if part == "helps":
        share(h, work, "ana", 30)
    elif part == "was offered a share":
        data(offer(h, work, "ana", 30))
    own = "visible" if part == "holds it" else "ana"
    link_account(h, account, own)
    for key, points in (("visible", 90), ("ben", 55), ("ana", 55)):
        response = assign(h, work, key, points, account, reason=WHY)
        if key != own:
            refused(response, "OWN_WORK", 403)
            continue
        # Ambiguous: their own work and also themselves. Either code is true.
        assert response.status_code == 403, response.text
        assert response.json()["error"]["code"] in {"OWN_WORK", "OWN_ASSIGNMENT"}
    assert task_of(h, work, f"admin {account}")["can"]["assign"] is False
    (row,) = rows(h, TaskAward)
    assert (row.state, row.agreed_points, held_by(h, work)) == ("active", 55, "visible")

    other = "hr" if account == "lead" else "lead"
    assert task_of(h, work, f"admin {other}")["can"]["assign"] is True
    assert data(assign(h, work, "visible", 90, other, reason=WHY))["points"] == 90


def test_another_manager_says_why(h, work):
    for more in ({}, {"reason": None}, {"reason": ""}):
        response = assign(h, work, "visible", 90, **more)
        assert refused(response, "FIELD_REQUIRED", 422)["field"] == "reason"
    assert award_row(h, work).agreed_points == 55
    data(assign(h, work, "visible", 55))  # nothing changes, so nothing to explain
    data(assign(h, work, "visible", 90, reason=WHY))
    (entry,) = [
        row for row in task_of(h, work)["activity"] if row["action"] == "points_changed"
    ]
    assert (entry["details"]["reason"], entry["details"]["points"]) == (WHY, 90)


def test_the_reason_is_for_managers_only(h, work):
    share(h, work, "ana", 30)
    data(assign(h, work, "visible", 90, reason=WHY))
    for key in ("visible", "ana"):
        for answer in (
            data(portal(h, "GET", f"/tasks/{work}", key=key)),
            data(tracker(h, "GET", f"/tasks/{work}", key)),
        ):
            assert WHY not in everything(answer), key


def test_giving_it_to_someone_else_needs_no_reason(h, work):
    data(assign(h, work, "ben", 40))
    assert (held_by(h, work), award_row(h, work).agreed_points) == ("ben", 40)


# ---- nobody gives work to themselves ---------------------------------------------------


# "lead" manages the house; "hr" and "owner" are admins of the company.
ACCOUNTS = ["lead", "hr", "owner"]


def others(account):
    return next(one for one in ACCOUNTS if one != account)


@pytest.mark.parametrize("account", ACCOUNTS)
def test_nobody_assigns_a_task_to_themselves(h, work, account):
    link_account(h, account, "ben")
    refused(assign(h, work, "ben", 40, account), "OWN_ASSIGNMENT", 403)
    assert (held_by(h, work), award_row(h, work).agreed_points) == ("visible", 55)
    # Someone else is no problem, and someone else may give it to them.
    data(assign(h, work, "ana", 40, account))
    data(assign(h, work, "ben", 40, others(account)))
    assert held_by(h, work) == "ben"


@pytest.mark.parametrize("account", ACCOUNTS)
def test_nobody_creates_a_task_for_themselves(h, account):
    add_person(h, "ben")
    link_account(h, account, "ben")
    body = payload(h, employee="ben")
    refused(send_task(h, body, actor=account), "OWN_ASSIGNMENT", 403)
    assert rows(h, Task) == [] and rows(h, TaskAward) == []
    data(send_task(h, payload(h), actor=account), 201)
    data(send_task(h, body, actor=others(account)), 201)


@pytest.mark.parametrize("kind", ["bulk", "split"])
@pytest.mark.parametrize("account", ACCOUNTS)
def test_nobody_takes_what_is_left_for_themselves(h, account, kind):
    add_person(h, "ben")
    link_account(h, account, "ben")
    terms = bulk(100, 1) if kind == "bulk" else split(part("Header"), part("Footer"))
    task_id = publish_new(h, auction=terms)["id"]
    cancel(h, task_id)
    if kind == "bulk":
        body = {"left": 100, "units": 10, "unit_points": 0.3}
    else:
        body = {"part_id": part_ids(h, task_id)["Header"], "points": 20}

    def send(key, actor):
        return rest(h, task_id, "assign", actor, employee_id=person_id(h, key), **body)

    refused(send("ben", account), "OWN_ASSIGNMENT", 403)
    assert cut_from(h, task_id) == []
    data(send("ben", others(account)))
    (piece,) = cut_from(h, task_id)
    assert held_by(h, piece) == "ben"


def test_the_rule_follows_the_person_to_another_account(h, work):
    """One employee has one account, so moving the link moves the rule."""
    for account in ("lead", "hr"):
        link_account(h, account, "ben")
        refused(assign(h, work, "ben", 40, account), "OWN_ASSIGNMENT", 403)
    data(assign(h, work, "ben", 40, "owner"))


def test_the_form_says_who_you_are(h, work):
    def you(account):
        members = data(dash(h, "GET", f"/{h.house}/form", account))["members"]
        assert {one["id"] for one in members} == {
            person_id(h, key) for key in ("visible", "ana", "ben")
        }
        return [one["id"] for one in members if one["is_you"]]

    assert you("lead") == you("hr") == []
    link_account(h, "lead", "ben")
    link_account(h, "hr", "hidden")  # not a member of this house
    assert (you("lead"), you("hr"), you("owner")) == ([person_id(h, "ben")], [], [])
