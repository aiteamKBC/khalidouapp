"""Direct and sealed-bid recovery with unchanged totals, role isolation and real API calls."""

# ruff: noqa: F401,F811
import pytest
from auction_world import (
    accept,
    add_person,
    answer_share,
    auction,
    award,
    close,
    give,
    hand_in,
    in_force,
    ledger,
    offer_on,
    send_bid,
    told,
)
from test_auction_tasks import h, portal, dash, rule
from test_hci_foundation import data, hci_api
from test_auction_plans import crew, sale, reply


def board(h, task):
    return data(portal(h, "GET", f"/shares/{task}"))


def plan(h, task, team=None, *, points=50, version=None, key="visible"):
    version = version or board(h, task)["choice"]["version"]
    return portal(
        h,
        "POST",
        f"/shares/{task}/plan",
        key=key,
        json=dict(version=version, points=points, crew=team),
    )


def test_direct_lead_confirms_full_total_and_solo(h):
    task = give(h, execution_mode="either", points=50)
    assert hand_in(h, task).status_code == 409
    assert plan(h, task, points=25).status_code == 409
    assert plan(h, task, key="hidden").status_code in (403, 404)
    assert data(plan(h, task))["choice"]["confirmed"]
    data(hand_in(h, task))
    assert "choice" not in board(h, task)
    data(accept(h, task))
    assert ledger(h, task) == {"visible": 50}


def test_direct_decline_replace_and_protect_accepted_share(h):
    task = give(h, execution_mode="either", points=50)
    team = crew(h)
    version = board(h, task)["choice"]["version"]
    data(plan(h, task, team))
    assert plan(h, task, team, version=version).status_code == 409
    data(plan(h, task, team))
    assert told(h, "house_share_offered").count("ada") == 1
    assert told(h, "house_share_offered").count("bob") == 1
    before = board(h, task)["choice"]["version"]
    assert offer_on(h, task, "bob")["share"]["points"] == 10
    assert hand_in(h, task).status_code == 409
    data(answer_share(h, task, "ada"))
    data(answer_share(h, task, "bob", "decline"))
    assert plan(h, task, version=before).status_code == 409
    assert plan(h, task).status_code == 409
    assert plan(h, task, team).status_code == 409
    assert hand_in(h, task).status_code == 409
    team["members"][1]["employee_id"] = add_person(h, "replacement")
    data(plan(h, task, team))
    assert in_force(h, task) == {"ada": 30}
    data(answer_share(h, task, "replacement"))
    data(hand_in(h, task))
    data(accept(h, task))
    assert ledger(h, task) == {"visible": 25, "ada": 15, "replacement": 10}


def test_direct_cancel_before_response_and_old_invite_is_stale(h):
    task = give(h, execution_mode="either", points=50)
    data(plan(h, task, crew(h)))
    pending = offer_on(h, task, "bob")["share"]
    data(plan(h, task))
    assert (
        portal(
            h,
            "POST",
            f"/offers/{task}/accept",
            key="bob",
            json=dict(share_id=pending["id"], points=10),
        ).status_code
        == 409
    )
    data(hand_in(h, task))
    data(accept(h, task))
    assert ledger(h, task) == {"visible": 50}


def change(h, task, id, replacement=None, key="visible"):
    return portal(
        h,
        "POST",
        f"/auctions/{task}/invitations/{id}/replace",
        key=key,
        json=dict(replacement=replacement),
    )


def test_sealed_replacement_keeps_price_and_commitment(h):
    team = crew(h)
    other = add_person(h, "other")
    task = sale(h, "either")
    data(send_bid(h, task, points=50, crew=team))
    a = auction(h, task, "ada")["invitations"][0]["id"]
    b = auction(h, task, "bob")["invitations"][0]["id"]
    data(reply(h, task, "ada", a))
    assert change(h, task, a).status_code == 409
    assert change(h, task, b, key="other").status_code in (403, 404, 409)
    data(reply(h, task, "bob", b, False))
    assert change(h, task, b, team["members"][0]["employee_id"]).status_code == 409
    data(change(h, task, b, other))
    assert change(h, task, b, other).status_code == 409
    assert not auction(h, task, "bob")["invitations"]
    available = data(portal(h, "GET", f"/auctions/{task}/teammates?search="))
    assert {p["id"] for p in available}.isdisjoint(
        {other, *(p["employee_id"] for p in team["members"])}
    )
    [fresh] = auction(h, task, "other")["invitations"]
    assert (fresh["points"], fresh["job"]) == (10, "Tests")
    data(reply(h, task, "other", fresh["id"]))
    close(h, task)
    data(award(h, task, "visible"))
    data(hand_in(h, task))
    data(accept(h, task))
    assert ledger(h, task) == {"visible": 25, "ada": 15, "other": 10}


@pytest.mark.parametrize("mode", ["team", "either"])
def test_last_invite_released_only_on_flexible_bid(h, mode):
    team = crew(h)
    team["members"].pop()
    task = sale(h, mode)
    data(send_bid(h, task, points=20, crew=team))
    [invite] = auction(h, task, "ada")["invitations"]
    [mine] = auction(h, task, "visible")["participants"]
    assert mine["invitation_id"] == invite["id"]
    if mode == "team":
        assert change(h, task, invite["id"]).status_code == 409
        close(h, task)
        assert change(h, task, invite["id"]).status_code == 409
        assert award(h, task, "visible").status_code == 409
    else:
        data(change(h, task, invite["id"]))
        assert reply(h, task, "ada", invite["id"]).status_code == 409
        close(h, task)
        data(award(h, task, "visible"))
        data(hand_in(h, task))
        data(accept(h, task))
        assert ledger(h, task) == {"visible": 20}


def test_direct_approval_cannot_be_evaded_by_revising_the_plan(h):
    rule(h, "helpers.manager_approves", True)
    rule(h, "helpers.must_accept", False)
    team = crew(h)
    team["members"].pop()
    task = give(h, execution_mode="either", points=50)
    data(plan(h, task, team))
    pending = offer_on(h, task, "ada")["share"]
    assert pending["state"] == "waiting"
    data(answer_share(h, task, "ada"))
    assert in_force(h, task) == {}
    assert plan(h, task).status_code == 409
    assert hand_in(h, task).status_code == 409
    data(dash(h, "POST", f"/tasks/{task}/shares/{pending['id']}/decide", json={"approve": True}))
    assert in_force(h, task) == {"ada": 30}
    data(hand_in(h, task))
    assert ledger(h, task) == {}
    data(accept(h, task))
    assert ledger(h, task) == {"visible": 35, "ada": 15}


def test_direct_fixed_solo_and_unconfirmed_share_edits_are_distinct(h):
    task = give(h, execution_mode="solo", points=50)
    assert "choice" not in board(h, task)
    assert plan(h, task, crew(h), version="0" * 64).status_code == 409
    data(hand_in(h, task))
