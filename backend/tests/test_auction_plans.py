"""Synthetic employees. Compare shares to fixed, independent expectations."""

# ruff: noqa: F811, F401
import pytest
from auction_world import (
    add_person,
    answer_share,
    auction,
    award,
    bid_of,
    close,
    give,
    in_force,
    lot,
    offer,
    person_id,
    publish_new,
    refused,
    send_bid,
    set_status,
    told,
    withdraw,
    hand_in,
    accept,
    ledger,
    set_shares,
)
from test_auction_tasks import h, payload, portal, send_task
from test_hci_foundation import data, hci_api


def crew(h):
    return {
        "lead_job": "Integration",
        "members": [
            {"employee_id": add_person(h, "ada"), "percent": 30, "job": "Interface"},
            {"employee_id": add_person(h, "bob"), "percent": 20, "job": "Tests"},
        ],
    }


def sale(h, mode="team", **terms):
    return publish_new(
        h, execution_mode=mode, auction={"min_points": 1, "max_points": 100, **terms}
    )["id"]


def reply(h, task, key, invitation, yes=True):
    return portal(
        h, "POST", f"/auctions/{task}/invitations/{invitation}", key=key, json={"accept": yes}
    )


def test_points(h):
    for amount in (0, 1.5, 101):
        assert send_task(h, payload(h, execution_mode="solo", points=amount)).status_code == 422
    for amount in [1, 10, 11, 50, 99, 100]:
        add_person(h, f"worker{amount}")
        data(
            send_task(
                h, payload(h, execution_mode="solo", points=amount, employee=f"worker{amount}")
            ),
            201,
        )
    refused(
        send_task(h, lot(execution_mode="team", auction={"min_points": 1, "max_points": 101})),
        "TASK_WEIGHT",
    )


def test_direct(h):
    task = give(h, points=10, execution_mode="team", crew=crew(h))
    assert in_force(h, task) == {}
    data(answer_share(h, task, "ada"))
    assert in_force(h, task) == {"ada": 30}
    assert hand_in(h, task).status_code == 409
    data(answer_share(h, task, "bob"))
    assert in_force(h, task) == {"ada": 30, "bob": 20}


def test_solo_and_bad_shares(h):
    team = crew(h)
    refused(
        send_task(h, payload(h, points=10, execution_mode="solo", crew=team)), "TEAM_NOT_ALLOWED"
    )
    task = sale(h)
    refused(send_bid(h, task, points=5), "TEAM_REQUIRED")
    team["members"][1]["employee_id"] = team["members"][0]["employee_id"]
    assert send_bid(h, task, points=5, crew=team).status_code == 422


def test_team_bid(h):
    team = crew(h)
    add_person(h, "outside")
    task = sale(h, "either")
    data(send_bid(h, task, points=100, crew=team))
    assert len(told(h, "house_bid_invitation")) == 2
    assert told(h, "house_bid_received")
    assert not auction(h, task, "outside")["invitations"]
    (invite,) = auction(h, task, "ada")["invitations"]
    assert invite["points"] == 30 and invite["job"] == "Interface"
    assert reply(h, task, "outside", invite["id"]).status_code == 409
    for person in ("ada", "bob"):
        (entry,) = auction(h, task, person)["invitations"]
        data(reply(h, task, person, entry["id"]))
        data(reply(h, task, person, entry["id"]))
    refused(send_bid(h, task, key="ada", points=4), "TEAM_COMMITTED")
    close(h, task)
    assert len(bid_of(h, task, "visible")["participants"]) == 2
    data(award(h, task, "visible"))
    assert award(h, task, "visible").status_code == 409
    assert in_force(h, task) == {"ada": 30, "bob": 20}
    data(hand_in(h, task))
    data(accept(h, task))
    assert ledger(h, task) == {"visible": 50, "ada": 30, "bob": 20}
    from test_auction_tasks import dash

    history = data(dash(h, "GET", "/task-history"))
    assert history["counts"] == {"done": 1}
    assert history["items"][0]["points"] == 100
    assert data(dash(h, "GET", "/task-history", actor="foreign"))["items"] == []
    for who, expected in [("visible", 50), ("ada", 30), ("bob", 20)]:
        mine = data(portal(h, "GET", "/task-history", key=who))
        assert mine["items"][0]["points"] == expected
        scope = data(dash(h, "GET", "/task-history", params={"employee_id": person_id(h, who)}))
        assert scope["items"][0]["points"] == expected
    assert not data(
        portal(
            h, "GET", "/task-history", key="outside", params={"employee_id": person_id(h, "ada")}
        )
    )["items"]


@pytest.mark.parametrize("case", ["decline", "expired", "archived", "withdrawn"])
def test_ineligible(h, case):
    team = crew(h)
    task = sale(h)
    data(send_bid(h, task, points=8, crew=team))
    for person in ("ada", "bob"):
        (invite,) = auction(h, task, person)["invitations"]
        if person == "bob":
            if case == "withdrawn":
                data(withdraw(h, task))
                assert reply(h, task, person, invite["id"]).status_code == 409
                return
            if case == "expired":
                break
        data(reply(h, task, person, invite["id"], case != "decline"))
    close(h, task)
    if case == "archived":
        set_status(h, "ada")
    refused(
        award(h, task, "visible"),
        "TEAM_INELIGIBLE" if case == "archived" else "TEAM_UNCONFIRMED",
        409,
    )
    assert not in_force(h, task)


def test_all_one_hundred_weights():
    from app.services.auction_plans import weight
    from decimal import Decimal

    for n in range(1, 101):
        weight(Decimal(n))


def test_private_preview(h, monkeypatch):
    from uuid import uuid4
    from pydantic import SecretStr
    from app.core.config import settings
    from app.services import auction_dictation as service
    from test_auction_tasks import dash, rows
    from app.models import Task

    calls = []

    def preview(text, today):
        calls.append(text)
        return service.TaskSuggestion(
            title="Prototype",
            description=text,
            points=100,
            reason="Integration",
            checklist=["Demo"],
            execution="team",
            method="auction",
        ), 350

    monkeypatch.setattr(service, "_generate", preview)
    monkeypatch.setattr(settings, "task_draft_key", SecretStr("fixture"))
    path = f"/{h.house}/task-draft"
    text = {"text": "Build an integration", "request_id": str(uuid4())}
    assert dash(h, "POST", path, actor="foreign", json=text).status_code in (403, 404)
    assert not calls
    assert data(dash(h, "POST", path, json=text))["points"] == 100
    refused(dash(h, "POST", path, json=text), "DRAFT_CONFLICT", 409)
    assert calls == [text["text"]]
    assert not rows(h, Task)
    monkeypatch.setattr(
        service, "_generate", lambda *a: service.TaskSuggestion.model_validate({"points": 101})
    )
    answer = dash(h, "POST", path, json={**text, "request_id": str(uuid4())})
    assert answer.status_code == 503 and answer.json()["error"]["code"] == "DRAFT_UNAVAILABLE"
    monkeypatch.setattr(service, "MAX_SLOTS", 2)
    refused(dash(h, "POST", path, json={**text, "request_id": str(uuid4())}), "AI_BUDGET", 429)
    assert not rows(h, Task)


def test_single_create_if_connection_lost(h):
    from uuid import uuid4

    body = payload(h, points=8, execution_mode="solo", creation_token=str(uuid4()))
    data(send_task(h, body), 201)
    refused(send_task(h, body), "TASK_ALREADY_CREATED", 409)


def test_declined_role_needs_consent_again(h):
    from test_auction_tasks import dash

    team = crew(h)
    task = give(h, points=10, execution_mode="team", crew=team)
    data(answer_share(h, task, "ada"))
    data(answer_share(h, task, "bob", "decline"))
    assert hand_in(h, task).status_code == 409

    def change(members):
        return dash(
            h,
            "PUT",
            f"/tasks/{task}/shares",
            json={"shares": members, "reason": "Replace declined role"},
        )

    refused(change(team["members"][1:]), "PLAN_LOCKED", 409)
    team["members"][1]["employee_id"] = add_person(h, "new_member")
    data(change(team["members"]))
    assert in_force(h, task) == {"ada": 30}
    assert hand_in(h, task).status_code == 409
    data(answer_share(h, task, "new_member"))
    assert in_force(h, task) == {"ada": 30, "new_member": 20}


def test_pending_team_does_not_force_nonlowest_reason(h):
    team = crew(h)
    add_person(h, "solo")
    task = sale(h, "either")
    data(send_bid(h, task, points=3, crew=team))
    data(send_bid(h, task, key="solo", points=5))
    close(h, task)
    data(award(h, task, "solo"))


def test_newest_revision_takes_precedence(h):
    from auction_world import open_ticket, on_ticket

    task = give(h, points=26, execution_mode="solo")

    def phases():
        return data(portal(h, "GET", "/task-history", key="visible"))["counts"]

    data(hand_in(h, task))
    data(open_ticket(h, task))
    assert phases() == {"returned": 1}
    data(on_ticket(h, task, "close"))
    data(hand_in(h, task))
    assert phases() == {"submitted": 1}
    data(accept(h, task))
    assert phases() == {"done": 1}


def test_result_notice_for_other_team(h):
    team = crew(h)
    add_person(h, "other")
    task = sale(h, "either")
    data(send_bid(h, task, points=25, crew=team))
    for key in ["ada", "bob"]:
        (invite,) = auction(h, task, key)["invitations"]
        data(reply(h, task, key, invite["id"]))
    data(send_bid(h, task, key="other", points=20))
    close(h, task)
    data(award(h, task, "other"))
    assert sorted(told(h, "house_bid_lost")) == ["ada", "bob", "visible"]
