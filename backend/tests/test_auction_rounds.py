"""Spec 023 M2: publishing a task for bids and running the round (contract-m2.md).

Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import json
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import event

from auction_world import (
    PAST,
    SOON,
    add_manager,
    add_person,
    add_team,
    auction,
    auctions,
    award,
    bid_of,
    bids,
    cancel,
    close,
    closes_in,
    comparison,
    fixture_team,
    lot,
    minute,
    moment,
    nobody,
    publish,
    publish_new,
    refused,
    rounds,
    run,
    send_bid,
    set_status,
    stored_files,
    task_row,
    terms,
    titles,
    told,
    withdraw,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    CARD_KEYS,
    DETAIL_KEYS,
    PERSON_KEYS,
    dash,
    h,
    make_house,
    new,
    payload,
    portal,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import (
    AuctionHouse,
    AuctionHouseTeam,
    AuctionSettingValue,
    AuditLog,
    Employee,
    Task,
    TaskActivity,
    TaskAttachment,
    TaskAuction,
    TaskAward,
    TaskNotification,
    TeamMember,
)

NOTE = ("brief.txt", b"invented brief", "text/plain")
DAY = timedelta(hours=24)

BADGE_KEYS = {"id", "name", "everyone", "teams"}
COMPARISON_KEYS = {
    "viewer", "bid_count", "task", "house", "lot", "auction", "rules", "bids", "can", "server_time",
}  # fmt: skip
ROUND_KEYS = {
    "id", "state", "opens_at", "closes_at", "closing_soon_hours", "min_points", "max_points",
    "negotiable", "audience", "teams", "people", "invited_count", "cancel_reason",
}  # fmt: skip
MANAGED_BID_KEYS = {
    "id", "state", "points", "proposed_deadline", "deadline_reason", "proposal", "link", "files",
    "sent_at", "withdrawn_at", "person", "lowest", "open_tasks", "at_limit", "still_member",
    "choice_reason", "over_limit_reason", "units", "unit_points", "take_fewer", "won_units",
    "won_points", "parts", "room", "banned", "set_aside",
}  # fmt: skip


def three_bidders(h):
    """Bidders "low" asks for 15, "mid" for 20 and "high" for 30, on one closed round."""
    task_id = publish_new(h)["id"]
    for key, points in (("low", 15), ("mid", 20), ("high", 30)):
        add_person(h, key)
        data(send_bid(h, task_id, key, points))
    close(h, task_id)
    return task_id


def unpublished(h, **task):
    """A task nobody holds, with no live round: published once and cancelled."""
    task_id = publish_new(h, **task)["id"]
    cancel(h, task_id)
    return task_id


# ---- publishing ----------------------------------------------------------------------


def test_publishing_a_new_task_opens_a_round_and_gives_it_to_nobody(h):
    task = publish_new(h, description="Invented", checklist=["One"])
    assert set(task) == DETAIL_KEYS
    assert (task["meaning"], task["column_id"]) == ("auction", "c1")
    assert (task["holder"], task["points"], task["can_move"]) == (None, None, False)
    assert set(task["auction"]) == {"state", "opens_at", "closes_at", "bid_count"}
    assert (task["auction"]["state"], task["auction"]["bid_count"]) == ("open", 0)
    assert (task["can"]["publish"], task["can"]["run_auction"]) == (False, True)

    (row,) = rounds(h)
    assert (row.state, row.audience, row.house_id) == ("open", "house", h.house)
    assert (row.min_points, row.max_points) == (Decimal(10), Decimal(50))
    assert row.published_by_admin_id == h.admins["lead"].id
    assert row.closes_at - row.opens_at == DAY  # the default length
    assert rows(h, TaskAward) == []
    assert task_row(h, task["id"]).assignee_employee_id is None
    # Bidders only, by default: not the manager, and not someone outside the house.
    assert told(h, "house_auction_opened") == ["visible"]


@pytest.mark.parametrize("both", [True, False])
def test_a_task_is_given_or_published_never_both_or_neither(h, both):
    body = {**payload(h), "auction": terms()} if both else {"title": "Invented"}
    assert send_task(h, body).status_code == 422
    assert rows(h, Task) == []


def test_terms_left_out_follow_the_rules(h):
    rule(h, "auction.length_hours", 5)
    rule(h, "deadline.negotiable", False)
    publish_new(h, deadline="2031-01-10")
    (row,) = rounds(h)
    assert row.closes_at - row.opens_at == timedelta(hours=5)
    assert (row.negotiable, row.audience) == (False, "house")


def test_terms_sent_win_over_the_rules(h):
    publish_new(h, deadline="2031-01-10", auction=terms(length_hours=2, negotiable=True))
    (row,) = rounds(h)
    assert (row.closes_at - row.opens_at, row.negotiable) == (timedelta(hours=2), True)


def test_without_a_deadline_there_is_nothing_to_negotiate(h):
    publish_new(h, auction=terms(negotiable=True))
    assert rounds(h)[0].negotiable is False


@pytest.mark.parametrize("side", ["minimum", "maximum"])
def test_a_points_limit_is_required_or_hidden_by_its_rule(h, side):
    field = {"minimum": "min_points", "maximum": "max_points"}[side]
    without = {key: value for key, value in terms().items() if key != field}
    details = refused(send_task(h, lot(auction=without)), "FIELD_REQUIRED", 422)
    assert details["field"] == field
    rule(h, f"points.use_{side}", False)
    assert refused(send_task(h, lot()), "FIELD_HIDDEN", 422)["field"] == field
    assert rows(h, Task) == [] and rounds(h) == []
    publish_new(h, auction=without)


def test_limits_follow_the_points_precision_of_the_house(h):
    body = lot(auction=terms(min_points=10.5))
    refused(send_task(h, body), "POINTS_PRECISION", 422)
    rule(h, "points.precision", "half")
    data(send_task(h, body), 201)


def test_a_maximum_under_the_minimum_is_refused(h):
    assert send_task(h, lot(auction=terms(max_points=9))).status_code == 422


# ---- who may bid -----------------------------------------------------------------------


def test_a_round_for_one_team_is_invisible_to_the_other(h):
    design = add_team(h, "Design", house=h.house)
    add_person(h, "designer", team=design)
    task_id = publish_new(h, auction=terms(audience="teams", team_ids=[str(design)]))["id"]
    assert titles(auctions(h, "designer")["open"]) == ["Invented lot"]
    assert auctions(h, "visible")["open"] == []
    refused(portal(h, "GET", f"/auctions/{task_id}"), "AUCTION_NOT_FOUND", 404)
    shown = comparison(h, task_id)["auction"]
    assert [team["id"] for team in shown["teams"]] == [str(design)]
    assert (shown["audience"], shown["people"], shown["invited_count"]) == ("teams", [], 1)
    assert told(h, "house_auction_opened") == ["designer"]


def test_a_member_of_a_chosen_team_must_also_take_part_in_the_house(h):
    """The chosen team leaves the house while the round is open."""
    design = add_team(h, "Design", house=h.house)
    add_person(h, "outside", team=design)
    add_person(h, "both", team=design)
    with h.factory() as db:
        db.add(
            TeamMember(
                team_id=fixture_team(h), employee_id=h.employees["both"].id, status="active"
            )
        )
        db.commit()
    task_id = publish_new(h, auction=terms(audience="teams", team_ids=[str(design)]))["id"]
    assert comparison(h, task_id)["auction"]["invited_count"] == 2
    with h.factory() as db:
        db.query(AuctionHouseTeam).filter(AuctionHouseTeam.team_id == design).delete()
        db.commit()
    assert auctions(h, "outside")["open"] == []
    refused(send_bid(h, task_id, "outside"), "AUCTION_NOT_FOUND", 404)
    data(send_bid(h, task_id, "both"))
    # In the house, but not in the chosen team.
    refused(send_bid(h, task_id, "visible"), "AUCTION_NOT_FOUND", 404)
    assert comparison(h, task_id)["auction"]["invited_count"] == 1


def test_a_round_for_chosen_people(h):
    chosen = add_person(h, "chosen")
    task_id = publish_new(h, auction=terms(audience="people", employee_ids=[chosen]))["id"]
    assert titles(auctions(h, "chosen")["open"]) == ["Invented lot"]
    assert auctions(h, "visible")["open"] == []
    shown = comparison(h, task_id)["auction"]
    assert [person["id"] for person in shown["people"]] == [chosen]
    assert (shown["teams"], shown["invited_count"]) == ([], 1)


@pytest.mark.parametrize("audience", ["teams", "people"])
def test_an_empty_or_foreign_audience_is_refused(h, audience):
    field = {"teams": "team_ids", "people": "employee_ids"}[audience]
    outside = {
        "teams": str(add_team(h, "Not in this house")),
        "people": str(h.employees["hidden"].id),
    }[audience]
    for chosen in ([], [outside], [nobody()]):
        body = lot(auction=terms(audience=audience, **{field: chosen}))
        refused(send_task(h, body), "AUDIENCE_NOT_IN_HOUSE", 422)
    # The rule may ask for a choice that the manager did not make.
    rule(h, "auction.audience", audience)
    refused(send_task(h, lot()), "AUDIENCE_NOT_IN_HOUSE", 422)
    assert rows(h, Task) == []


def test_in_a_house_open_to_everyone_people_without_a_team_may_bid(h):
    house = make_house(h, "Everyone", everyone=True)
    set_status(h, "visible")
    task_id = publish_new(h, house=house)["id"]
    assert comparison(h, task_id)["auction"]["invited_count"] == 1
    data(send_bid(h, task_id, "hidden"))
    # Someone hired after it was published may bid too.
    add_person(h, "new hire", team=None)
    data(send_bid(h, task_id, "new hire", 25))


# ---- publishing an existing task -----------------------------------------------------


def test_publishing_again_starts_a_second_round_with_its_own_terms(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    cancel(h, task_id)
    task = data(publish(h, task_id, min_points=5, max_points=8))
    assert (task["auction"]["state"], task["auction"]["bid_count"]) == ("open", 0)
    lot_now = auction(h, task_id)
    assert (lot_now["min_points"], lot_now["max_points"], lot_now["bid"]) == (5, 8, None)
    assert sorted(row.state for row in rounds(h, task_id)) == ["cancelled", "open"]
    # A bid that was never withdrawn does not stop a new one.
    data(send_bid(h, task_id, points=6))


def test_publishing_checks_the_saved_task_against_the_form(h):
    task_id = unpublished(h)
    rule(h, "task_form.description", "required")
    assert refused(publish(h, task_id), "FIELD_REQUIRED", 422)["field"] == "description"
    data(dash(h, "PATCH", f"/tasks/{task_id}", json={"description": "Invented"}))
    data(publish(h, task_id))


def test_publishing_refusals(h):
    held = new(h)["id"]
    refused(publish(h, held), "TASK_HAS_HOLDER", 409)
    live = publish_new(h)["id"]
    refused(publish(h, live), "AUCTION_LIVE", 409)
    close(h, live)
    refused(publish(h, live), "AUCTION_LIVE", 409)  # closed still waits for a decision
    free = unpublished(h)
    with h.factory() as db:
        db.get(Task, UUID(free)).stage = "done"
        db.commit()
    refused(publish(h, free), "TASK_FINISHED", 409)


def test_an_archived_house_publishes_nothing(h):
    free = unpublished(h)
    with h.factory() as db:
        db.get(AuctionHouse, h.house).status = "archived"
        db.commit()
    refused(publish(h, free), "HOUSE_ARCHIVED", 409)
    refused(send_task(h, lot()), "HOUSE_ARCHIVED", 409)


def test_direct_assignment_may_be_off_in_a_house_that_auctions(h):
    rule(h, "assignment.direct", False)
    publish_new(h)


# ---- files on the task ---------------------------------------------------------------


def test_files_travel_with_the_new_task(h):
    task = publish_new(h, files=[NOTE, ("photo.png", b"invented photo", "image/png")])
    assert {file["file_name"] for file in task["attachments"]} == {"brief.txt", "photo.png"}
    given = new(h, files=[NOTE])
    assert [file["file_name"] for file in given["attachments"]] == ["brief.txt"]
    file_id = given["attachments"][0]["id"]
    path = f"/tasks/{given['id']}/attachments/{file_id}/file"
    assert dash(h, "GET", path).content == b"invented brief"


BAD_FILES = {
    "one is empty": [NOTE, ("empty.txt", b"", "text/plain")],
    "one is over 20 MB": [NOTE, ("big.bin", b"x" * (20 * 1024 * 1024 + 1), "image/png")],
    "21 files": [NOTE] * 21,
}


@pytest.mark.parametrize("files", list(BAD_FILES.values()), ids=list(BAD_FILES))
@pytest.mark.parametrize("way", ["given", "published"])
def test_a_refused_file_leaves_no_task_behind(h, tmp_path, files, way):
    body = payload(h) if way == "given" else lot()
    response = send_task(h, body, files=files)
    assert 400 <= response.status_code < 500, response.text
    for model in (Task, TaskAuction, TaskAward, TaskAttachment, TaskNotification, TaskActivity):
        assert rows(h, model) == [], model.__name__
    assert stored_files(tmp_path) == []


def test_a_refused_task_leaves_no_file_behind(h, tmp_path):
    refused(send_task(h, payload(h, employee="hidden"), files=[NOTE]), "NOT_IN_HOUSE", 422)
    refused(send_task(h, lot(auction={}), files=[NOTE]), "FIELD_REQUIRED", 422)
    assert rows(h, Task) == [] and stored_files(tmp_path) == []


@pytest.mark.parametrize("way", ["given", "published"])
def test_required_files_are_asked_for_when_creating(h, way):
    rule(h, "task_form.attachments", "required")
    body = payload(h) if way == "given" else lot()
    assert refused(send_task(h, body), "FIELD_REQUIRED", 422)["field"] == "attachments"
    assert rows(h, Task) == []
    data(send_task(h, body, files=[NOTE]), 201)


def test_required_files_are_asked_for_when_publishing_or_giving(h):
    free, held = unpublished(h), new(h)["id"]
    add_person(h, "other")
    rule(h, "task_form.attachments", "required")

    def give(task_id, key, points=9, **more):
        body = {"employee_id": str(h.employees[key].id), "points": points, **more}
        return dash(h, "POST", f"/tasks/{task_id}/assign", json=body)

    for response in (publish(h, free), give(free, "visible"), give(held, "other")):
        assert refused(response, "FIELD_REQUIRED", 422)["field"] == "attachments"
    # Other points for the person who has it already: not asked.
    assert data(give(held, "visible", 70, reason="Invented"))["points"] == 70
    data(dash(h, "POST", f"/tasks/{free}/attachments", files={"file": NOTE}))
    data(publish(h, free))


def test_hidden_files_are_refused(h):
    rule(h, "task_form.attachments", "off")
    refused(send_task(h, lot(), files=[NOTE]), "FIELD_HIDDEN", 422)
    refused(send_task(h, payload(h), files=[NOTE]), "FIELD_HIDDEN", 422)
    publish_new(h)


# ---- the comparison ------------------------------------------------------------------


def test_the_comparison_is_exactly_this(h):
    add_person(h, "mid")
    task_id = publish_new(h, deadline="2031-01-10")["id"]
    data(
        send_bid(
            h, task_id, "visible", 30, proposal="Invented proposal", link="https://example.invalid/a",
            proposed_deadline="2031-01-20", deadline_reason="Invented reason",
            files=[("plan.txt", b"invented plan", "text/plain")],
        )
    )  # fmt: skip
    data(send_bid(h, task_id, "mid", 20))
    shown = comparison(h, task_id)
    assert set(shown) == COMPARISON_KEYS
    assert (shown["viewer"], shown["bid_count"]) == ("reader", None)
    assert shown["task"] == {"id": task_id, "title": "Invented lot", "deadline": "2031-01-10"}
    assert set(shown["house"]) == BADGE_KEYS and set(shown["auction"]) == ROUND_KEYS
    assert (shown["auction"]["min_points"], shown["auction"]["max_points"]) == (10, 50)
    assert (shown["auction"]["negotiable"], shown["auction"]["closing_soon_hours"]) == (True, 6)
    assert shown["rules"] == {
        "reason_for_non_lowest": True, "limit_action": "warn", "max_open_tasks": None,
    }  # fmt: skip
    assert shown["can"] == {
        "close": True, "extend": True, "cancel": True, "award": False, "rest": False,
    }  # fmt: skip
    assert shown["lot"] is None
    low, high = shown["bids"]  # lowest points first
    assert set(high) == MANAGED_BID_KEYS and set(high["person"]) == PERSON_KEYS
    assert (low["points"], low["lowest"]) == (20, True)
    assert (high["points"], high["lowest"], high["state"]) == (30, False, "sent")
    assert (high["proposal"], high["link"]) == ("Invented proposal", "https://example.invalid/a")
    assert (high["proposed_deadline"], high["deadline_reason"]) == ("2031-01-20", "Invented reason")
    assert (high["open_tasks"], high["at_limit"], high["still_member"]) == (0, False, True)
    assert high["room"] is None  # this house has no limit
    for only_other_kinds in ("units", "unit_points", "take_fewer", "won_units", "parts"):
        assert high[only_other_kinds] is None, only_other_kinds
    (file,) = high["files"]
    assert set(file) == {"id", "file_name", "content_type", "size_bytes"}
    opened = dash(h, "GET", f"/tasks/{task_id}/bids/{high['id']}/files/{file['id']}")
    assert opened.content == b"invented plan"
    # The file belongs to one bid; another bid's address does not open it.
    wrong = dash(h, "GET", f"/tasks/{task_id}/bids/{low['id']}/files/{file['id']}")
    assert wrong.status_code == 404


def test_a_task_that_was_never_published_has_no_comparison(h):
    refused(dash(h, "GET", f"/tasks/{new(h)['id']}/bids"), "AUCTION_NOT_FOUND", 404)


def test_withdrawn_bids_come_last_and_are_never_the_lowest(h):
    add_person(h, "low")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "low", 15))
    data(send_bid(h, task_id, "visible", 30))
    data(withdraw(h, task_id, "low"))
    found = [(row["points"], row["state"], row["lowest"]) for row in comparison(h, task_id)["bids"]]
    assert found == [(30, "sent", True), (15, "withdrawn", False)]


def test_ties_are_all_lowest(h):
    add_person(h, "same")
    task_id = publish_new(h)["id"]
    for key in ("visible", "same"):
        data(send_bid(h, task_id, key, 20))
    assert [row["lowest"] for row in comparison(h, task_id)["bids"]] == [True, True]


def test_open_work_is_shown_next_to_a_bid_when_the_house_wants_it(h):
    rule(h, "work.max_open_tasks", 1)
    new(h)
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    (row,) = comparison(h, task_id)["bids"]
    assert (row["open_tasks"], row["at_limit"]) == (1, True)
    rule(h, "award.show_open_tasks", False)
    assert comparison(h, task_id)["bids"][0]["open_tasks"] is None


# ---- closing, more time, cancelling --------------------------------------------------


def test_closing_early_ends_bidding_now(h):
    add_person(h, "late")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    shown = close(h, task_id)
    assert shown["auction"]["state"] == "closed"
    assert moment(shown["auction"]["closes_at"]) <= datetime.now(UTC)
    assert shown["can"] == {
        "close": False, "extend": True, "cancel": True, "award": True, "rest": False,
    }  # fmt: skip
    refused(send_bid(h, task_id, "late"), "AUCTION_CLOSED", 409)


def test_a_round_whose_time_has_passed_is_closed_everywhere_before_the_job_runs(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    closes_in(h, task_id, PAST)
    assert rounds(h)[0].state == "open"
    (card,) = data(dash(h, "GET", f"/{h.house}/board"))["cards"]
    assert set(card) == CARD_KEYS
    assert (card["auction"]["state"], card["auction"]["bid_count"]) == ("closed", 1)
    assert comparison(h, task_id)["auction"]["state"] == "closed"
    mine = auctions(h)
    assert mine["open"] == [] and [item["state"] for item in mine["past"]] == ["closed"]
    assert auction(h, task_id)["state"] == "closed"
    (house,) = data(dash(h, "GET", ""))["houses"]
    assert (house["open_auctions"], house["waiting_decisions"], house["next_close"]) == (0, 1, None)


def test_the_house_list_counts_rounds(h):
    first, second = publish_new(h, "First")["id"], publish_new(h, "Second")["id"]
    closes_in(h, first, timedelta(hours=2))
    closes_in(h, second, timedelta(hours=20))
    third = publish_new(h, "Third")["id"]
    close(h, third)
    listed = data(dash(h, "GET", ""))
    # Six hours is the default for "closing soon".
    assert (listed["summary"]["open_auctions"], listed["summary"]["closing_soon"]) == (2, 1)
    (house,) = listed["houses"]
    assert (house["open_auctions"], house["waiting_decisions"]) == (2, 1)
    assert house["closing_soon_hours"] == 6
    left = moment(house["next_close"]) - datetime.now(UTC)
    assert timedelta(hours=1, minutes=55) < left <= timedelta(hours=2)


def in_hours(hours):
    return (datetime.now(UTC) + timedelta(hours=hours)).isoformat()


def test_more_time_must_be_later_and_within_thirty_days(h):
    task_id = publish_new(h)["id"]  # closes in 24 hours
    for hours in (-1, 23, 721):
        refused(run(h, task_id, "auction/extend", closes_at=in_hours(hours)), "CLOSING_TIME", 422)
    wanted = in_hours(48)
    shown = data(run(h, task_id, "auction/extend", closes_at=wanted))
    assert moment(shown["auction"]["closes_at"]) == moment(wanted)


def test_more_time_opens_a_closed_round_with_its_bids(h):
    add_person(h, "late")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    closes_in(h, task_id, PAST)
    minute(h)
    refused(run(h, task_id, "auction/extend", closes_at=in_hours(-0.01)), "CLOSING_TIME", 422)
    shown = data(run(h, task_id, "auction/extend", closes_at=in_hours(3)))
    assert shown["auction"]["state"] == "open" and len(shown["bids"]) == 1
    assert len(rounds(h)) == 1  # the same round
    data(send_bid(h, task_id, "late", 25))
    refused(send_bid(h, task_id), "ALREADY_BID", 409)


def test_more_time_reminds_again(h):
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, SOON)
    minute(h)
    assert rounds(h)[0].reminded_at is not None
    data(run(h, task_id, "auction/extend", closes_at=in_hours(3)))
    assert rounds(h)[0].reminded_at is None


def test_cancelling_tells_only_those_whose_bid_stood(h):
    for key in ("stays", "leaves"):
        add_person(h, key)
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "stays"))
    data(send_bid(h, task_id, "leaves", 21))
    data(withdraw(h, task_id, "leaves"))
    assert dash(h, "POST", f"/tasks/{task_id}/auction/cancel", json={"reason": " "}).status_code == 422
    task = cancel(h, task_id, "Invented cancel reason")
    assert (task["meaning"], task["holder"], task["auction"]) == ("auction", None, None)
    assert (task["can"]["publish"], task["can"]["run_auction"]) == (True, False)
    assert told(h, "house_auction_cancelled") == ["stays"]
    shown = comparison(h, task_id)
    assert shown["auction"]["state"] == "cancelled"
    assert shown["auction"]["cancel_reason"] == "Invented cancel reason"
    assert not any(shown["can"].values())
    (row,) = rounds(h)
    assert row.ended_by_admin_id == h.admins["lead"].id and row.ended_at is not None


# ---- choosing the winner -------------------------------------------------------------


def test_the_lowest_bid_wins_without_a_reason(h):
    task_id = three_bidders(h)
    task = data(award(h, task_id, "low"))
    assert (task["meaning"], task["column_id"], task["points"]) == ("held", "c2", 15)
    assert task["holder"]["id"] == str(h.employees["low"].id)
    assert (task["auction"], task["can"]["run_auction"], task["can"]["publish"]) == (
        None, False, False,
    )  # fmt: skip
    states = {row.employee_id: row.state for row in bids(h, task_id)}
    assert states == {
        h.employees["low"].id: "won",
        h.employees["mid"].id: "lost",
        h.employees["high"].id: "lost",
    }
    (given,) = rows(h, TaskAward)
    assert (given.source, given.state, given.agreed_points) == ("bid", "active", Decimal(15))
    assert given.employee_id == h.employees["low"].id
    assert str(given.bid_id) == bid_of(h, task_id, "low")["id"]
    assert (given.choice_reason, given.over_limit_reason) == (None, None)
    assert task_row(h, task_id).assignee_employee_id == h.employees["low"].id
    (row,) = rounds(h)
    assert (row.state, row.ended_by_admin_id) == ("awarded", h.admins["lead"].id)
    assert told(h, "house_bid_won") == ["low"]
    assert told(h, "house_bid_lost") == ["high", "mid"]


def test_a_dearer_bid_needs_a_reason(h):
    task_id = three_bidders(h)
    refused(award(h, task_id, "mid"), "CHOICE_REASON_REQUIRED", 409)
    assert rows(h, TaskAward) == [] and {row.state for row in bids(h, task_id)} == {"sent"}
    assert told(h, "house_bid_won") == [] and told(h, "house_bid_lost") == []
    data(award(h, task_id, "mid", choice_reason="Invented choice"))
    assert rows(h, TaskAward)[0].choice_reason == "Invented choice"
    assert bid_of(h, task_id, "mid")["choice_reason"] == "Invented choice"
    assert bid_of(h, task_id, "low")["choice_reason"] is None


def test_the_reason_for_a_dearer_bid_is_a_rule(h):
    task_id = three_bidders(h)
    rule(h, "award.reason_for_non_lowest", False)
    assert data(award(h, task_id, "high"))["points"] == 30


def test_a_withdrawn_lower_bid_asks_for_no_reason(h):
    add_person(h, "low")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "low", 15))
    data(send_bid(h, task_id, "visible", 30))
    data(withdraw(h, task_id, "low"))
    close(h, task_id)
    refused(award(h, task_id, "low"), "BID_NOT_AVAILABLE", 409)
    data(award(h, task_id, "visible"))
    # Someone who withdrew is told no result.
    assert told(h, "house_bid_lost") == []


def test_either_of_two_equal_lowest_bids_wins_without_a_reason(h):
    add_person(h, "same")
    for winner in ("visible", "same"):
        task_id = publish_new(h)["id"]
        for key in ("visible", "same"):
            data(send_bid(h, task_id, key, 20))
        close(h, task_id)
        assert data(award(h, task_id, winner))["holder"]["id"] == str(h.employees[winner].id)


def test_nobody_wins_while_bidding_is_open(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    refused(award(h, task_id, "visible"), "AUCTION_STILL_OPEN", 409)
    closes_in(h, task_id, PAST)  # time decides, even if the minute job is late
    data(award(h, task_id, "visible"))


def test_a_second_winner_is_impossible(h):
    task_id = three_bidders(h)
    data(award(h, task_id, "low"))
    response = award(h, task_id, "mid", choice_reason="Invented")
    assert 400 <= response.status_code < 500
    assert len(rows(h, TaskAward)) == 1


@pytest.mark.parametrize("how", ["left the team", "left the company"])
def test_someone_who_left_cannot_win(h, how):
    task_id = three_bidders(h)
    with h.factory() as db:
        if how == "left the team":
            db.query(TeamMember).filter(
                TeamMember.employee_id == h.employees["low"].id
            ).update({"status": "inactive"})
        else:
            db.get(Employee, h.employees["low"].id).status = "archived"
        db.commit()
    assert bid_of(h, task_id, "low")["still_member"] is False
    refused(award(h, task_id, "low"), "NOT_IN_HOUSE", 409)


def test_a_bid_of_another_task_cannot_win_this_one(h):
    first, second = three_bidders(h), publish_new(h, "Other lot")["id"]
    data(send_bid(h, second))
    close(h, second)
    stranger = bid_of(h, first, "low")["id"]
    response = run(h, second, "award", bid_id=stranger)
    assert response.status_code in {404, 409}, response.text
    assert rows(h, TaskAward) == []


def busy(h, key, action):
    """``key`` already holds one task in a house that allows one."""
    rule(h, "work.max_open_tasks", 1)
    rule(h, "work.limit_action", action)
    new(h, "Already mine", employee=key)


def test_a_full_bidder_needs_a_reason(h):
    task_id = three_bidders(h)
    busy(h, "low", "warn")
    details = refused(award(h, task_id, "low"), "LIMIT_REASON_REQUIRED", 409)
    assert (details["open_tasks"], details["limit"]) == (1, 1)
    data(award(h, task_id, "low", over_limit_reason="Invented limit"))
    given = rows(h, TaskAward, TaskAward.task_id == UUID(task_id))[0]
    assert (given.over_limit_reason, given.choice_reason) == ("Invented limit", None)
    assert bid_of(h, task_id, "low")["over_limit_reason"] == "Invented limit"


def test_a_full_bidder_is_refused_where_the_house_blocks(h):
    task_id = three_bidders(h)
    busy(h, "low", "block")
    response = award(h, task_id, "low", over_limit_reason="Invented limit")
    details = refused(response, "OPEN_TASK_LIMIT", 409)
    assert (details["open_tasks"], details["limit"]) == (1, 1)


def test_two_missing_reasons_are_named_in_one_answer(h):
    task_id = three_bidders(h)
    busy(h, "mid", "warn")
    response = award(h, task_id, "mid")
    both = {"CHOICE_REASON_REQUIRED", "LIMIT_REASON_REQUIRED"}
    code = response.json()["error"]["code"]
    assert response.status_code == 409 and code in both
    assert response.json()["error"]["details"]["also_needs"]
    refused(award(h, task_id, "mid", choice_reason="Invented"), "LIMIT_REASON_REQUIRED", 409)
    refused(award(h, task_id, "mid", over_limit_reason="Invented"), "CHOICE_REASON_REQUIRED", 409)
    data(award(h, task_id, "mid", choice_reason="Choice", over_limit_reason="Limit"))
    given = rows(h, TaskAward, TaskAward.task_id == UUID(task_id))[0]
    assert (given.choice_reason, given.over_limit_reason) == ("Choice", "Limit")


def test_the_winners_date_becomes_the_deadline(h):
    task_id = publish_new(h, deadline="2031-01-10")["id"]
    data(send_bid(h, task_id, proposed_deadline="2031-02-01", deadline_reason="Invented"))
    assert task_row(h, task_id).deadline == date(2031, 1, 10)
    close(h, task_id)
    assert data(award(h, task_id, "visible"))["deadline"] == "2031-02-01"


def test_a_winner_without_a_proposed_date_keeps_the_deadline(h):
    task_id = publish_new(h, deadline="2031-01-10")["id"]
    data(send_bid(h, task_id))
    close(h, task_id)
    assert data(award(h, task_id, "visible"))["deadline"] == "2031-01-10"


def test_managers_hear_the_result_only_when_the_rule_says_so(h):
    add_manager(h, "hr")
    rule(h, "notifications.result", ["managers"])
    task_id = three_bidders(h)
    before = {row.id for row in rows(h, TaskNotification)}
    data(award(h, task_id, "low"))
    added = [row for row in rows(h, TaskNotification) if row.id not in before]
    # The other manager only: the one who chose knows already, and bidders are not in the rule.
    assert [(row.admin_user_id, row.employee_id) for row in added] == [(h.admins["hr"].id, None)]


# ---- giving or archiving during a round ----------------------------------------------


def give(h, task_id):
    body = {"employee_id": str(h.employees["visible"].id), "points": 9}
    return dash(h, "POST", f"/tasks/{task_id}/assign", json=body)


def test_work_is_not_given_away_under_a_live_round(h):
    task_id = publish_new(h)["id"]
    refused(give(h, task_id), "AUCTION_LIVE", 409)
    close(h, task_id)
    refused(give(h, task_id), "AUCTION_LIVE", 409)
    cancel(h, task_id)
    task = data(give(h, task_id))
    assert (task["meaning"], task["points"]) == ("held", 9)


def test_archiving_ends_the_round_and_tells_its_bidders(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    data(dash(h, "POST", f"/tasks/{task_id}/archive", json={"reason": "Invented"}))
    assert rounds(h)[0].state == "cancelled"
    assert told(h, "house_auction_cancelled") == ["visible"]
    assert auctions(h)["open"] == []
    refused(publish(h, task_id), "TASK_ARCHIVED", 409)


# ---- the record, and the size of a page ----------------------------------------------


def test_each_step_of_a_round_is_recorded(h):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    data(run(h, task_id, "auction/extend", closes_at=in_hours(30)))
    close(h, task_id)
    cancel(h, task_id)
    data(publish(h, task_id))
    data(send_bid(h, task_id))
    close(h, task_id)
    data(award(h, task_id, "visible"))
    expected = {"published", "auction_extended", "auction_closed", "auction_cancelled", "awarded"}
    activity = {row.action for row in rows(h, TaskActivity) if row.admin_user_id}
    audit = {row.action for row in rows(h, AuditLog, AuditLog.entity_type == "house_task")}
    assert expected <= activity and expected <= audit
    shown = data(dash(h, "GET", f"/tasks/{task_id}"))["activity"]
    assert expected <= {entry["action"] for entry in shown}


def test_lists_of_auctions_do_not_ask_the_database_once_per_card(h):
    add_person(h, "other")

    def count(call):
        seen = []

        def note(*_args):
            seen.append(1)

        event.listen(h.engine, "before_cursor_execute", note)
        try:
            data(call())
        finally:
            event.remove(h.engine, "before_cursor_execute", note)
        return len(seen)

    def pages():
        return [
            count(lambda: dash(h, "GET", f"/{h.house}/board")),
            count(lambda: dash(h, "GET", "")),
            count(lambda: portal(h, "GET", "/auctions")),
        ]

    def publish_some(names):
        task_id = None
        for name in names:
            task_id = publish_new(h, name)["id"]
            for key in ("visible", "other"):
                data(send_bid(h, task_id, key))
        close(h, task_id)

    publish_some("AB")
    before = pages()
    publish_some("CDEFGH")
    assert pages() == before


def test_a_rule_changed_after_publishing_does_not_change_the_round(h):
    """The terms are fixed when it is published."""
    task_id = publish_new(h, deadline="2031-01-10")["id"]
    before = json.dumps(comparison(h, task_id)["auction"], sort_keys=True)
    for key, value in (
        ("auction.length_hours", 1), ("deadline.negotiable", False), ("points.use_maximum", False),
    ):  # fmt: skip
        rule(h, key, value)
    assert len(rows(h, AuctionSettingValue)) == 3
    assert json.dumps(comparison(h, task_id)["auction"], sort_keys=True) == before
