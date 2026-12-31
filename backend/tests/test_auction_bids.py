"""Spec 023 M2: what a bidder sends and may do (contract-m2.md).

Expected answers are written by hand from the contract. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import json
from datetime import UTC, date, datetime, timedelta

import pytest

from auction_world import (
    PAST,
    add_person,
    auction,
    auctions,
    award,
    bids,
    cancel,
    close,
    closes_in,
    comparison,
    moment,
    nobody,
    publish,
    publish_new,
    refused,
    send_bid,
    set_status,
    stored_files,
    terms,
    titles,
    tracker,
    withdraw,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    make_house,
    new,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import HouseBid, HouseBidFile

PLAN = ("plan.txt", b"invented plan", "text/plain")
SOONER = (date.today() + timedelta(days=2)).isoformat()
LONG_GONE = (date.today() - timedelta(days=2)).isoformat()
DEADLINE = "2031-01-10"

LOT_KEYS = {
    "task_id", "house", "title", "priority", "labels", "state", "opens_at", "closes_at",
    "closing_soon_hours", "min_points", "max_points", "deadline", "negotiable", "bidder_count",
    "my_bid", "can_bid", "kind", "units", "unit", "least_units", "most_units", "part_count",
    "routine",
}  # fmt: skip
DETAIL_KEYS = LOT_KEYS | {
    "description", "start_date", "estimated_minutes", "metrics", "checklist", "attachments",
    "parts", "form", "bid", "can_withdraw", "withdrew_before", "me", "server_time",
    "my_versions",
}  # fmt: skip
OWN_BID_KEYS = {
    "state", "points", "proposed_deadline", "deadline_reason", "proposal", "link", "files",
    "sent_at", "withdrawn_at", "units", "unit_points", "take_fewer", "won_units", "won_points",
    "parts",
}  # fmt: skip


@pytest.fixture()
def lot_id(h):
    """Open for 24 hours, 10 to 50 points, with a deadline that may be negotiated."""
    return publish_new(h, deadline=DEADLINE)["id"]


# ---- what a bidder reads ---------------------------------------------------------------


def test_the_auction_page_is_exactly_this(h):
    task = publish_new(
        h,
        description="Invented description",
        deadline=DEADLINE,
        estimated_minutes=90,
        labels=["Alpha"],
        priority="high",
        metrics=[{"metric_id": "m1", "score": 7}],
        checklist=["First", "Second"],
        files=[("brief.txt", b"invented brief", "text/plain")],
    )
    shown = auction(h, task["id"])
    assert set(shown) == DETAIL_KEYS
    assert shown["me"]["id"] == str(h.employees["visible"].id)
    assert (shown["task_id"], shown["title"], shown["state"]) == (task["id"], "Invented lot", "open")
    assert (shown["min_points"], shown["max_points"]) == (10, 50)
    assert (shown["deadline"], shown["negotiable"]) == (DEADLINE, True)
    assert (shown["bidder_count"], shown["my_bid"], shown["bid"]) == (0, None, None)
    assert (shown["can_bid"], shown["can_withdraw"], shown["withdrew_before"]) == (
        True, False, False,
    )  # fmt: skip
    assert (shown["kind"], shown["parts"]) == ("single", [])
    assert (shown["routine"], shown["my_versions"]) == (None, [])
    for other_kinds in ("units", "unit", "least_units", "most_units", "part_count"):
        assert shown[other_kinds] is None, other_kinds
    assert shown["checklist"] == ["First", "Second"]
    assert [(row["id"], row["score"]) for row in shown["metrics"]] == [("m1", 7)]
    assert shown["form"] == {
        "points_step": 1,
        "ask_fewer": False,
        "whole_bids": False,
        "deadline": "shown",
        "text": "shown",
        "link": "shown",
        "files": "shown",
        "max_files": 5,
        "max_file_mb": 20,
    }
    (file,) = shown["attachments"]
    assert set(file) == {"id", "file_name", "content_type", "size_bytes"}
    opened = portal(h, "GET", f"/auctions/{task['id']}/attachments/{file['id']}/file")
    assert opened.content == b"invented brief"
    assert opened.headers["content-disposition"].startswith("attachment")
    assert opened.headers["x-content-type-options"] == "nosniff"


def test_the_tracker_reads_the_same_as_the_portal(h, lot_id):
    data(send_bid(h, lot_id))
    for path in ("/auctions", f"/auctions/{lot_id}", f"/place/{lot_id}", "/status"):
        mine, theirs = data(portal(h, "GET", path)), data(tracker(h, "GET", path))
        for answer in (mine, theirs):
            answer.pop("server_time", None)
        assert mine == theirs, path


def test_the_list_has_open_rounds_by_closing_time_and_ones_own_past(h):
    for title, hours in (("Later", 9), ("Sooner", 3)):
        closes_in(h, publish_new(h, title)["id"], timedelta(hours=hours))
    for title in ("Bid on", "Not bid on"):
        task_id = publish_new(h, title)["id"]
        if title == "Bid on":
            data(send_bid(h, task_id))
        close(h, task_id)
    found = auctions(h)
    assert set(found) == {"houses", "open", "past", "server_time"}
    assert titles(found["open"]) == ["Sooner", "Later"]
    assert titles(found["past"]) == ["Bid on"]
    assert set(found["open"][0]) == LOT_KEYS
    assert [house["id"] for house in found["houses"]] == [str(h.house)]


def test_the_status_counts_open_rounds_not_yet_bid_on(h):
    def count():
        return data(portal(h, "GET", "/status"))["auction_count"]

    first, second = publish_new(h)["id"], publish_new(h)["id"]
    assert count() == 2
    data(send_bid(h, first))
    assert count() == 1
    closes_in(h, second, PAST)
    assert count() == 0


def test_the_number_of_bidders_counts_standing_bids_and_can_be_hidden(h, lot_id):
    add_person(h, "other")
    data(send_bid(h, lot_id))
    assert data(send_bid(h, lot_id, "other", 25))["bidder_count"] == 2
    data(withdraw(h, lot_id, "other"))
    assert auction(h, lot_id)["bidder_count"] == 1
    rule(h, "auction.show_bidder_count", False)
    assert auction(h, lot_id)["bidder_count"] is None
    assert auctions(h)["open"][0]["bidder_count"] is None


# ---- one bid, and it is final ----------------------------------------------------------


def test_a_bid_is_kept_as_it_was_sent(h, lot_id):
    shown = data(
        send_bid(
            h, lot_id, points=20, proposal="Invented proposal", link="https://example.invalid/a",
            proposed_deadline="2031-01-20", deadline_reason="Invented reason", files=[PLAN],
        )
    )
    mine = shown["bid"]
    assert set(shown) == DETAIL_KEYS and set(mine) == OWN_BID_KEYS
    assert (mine["state"], mine["points"], mine["withdrawn_at"]) == ("sent", 20, None)
    assert (mine["proposal"], mine["link"]) == ("Invented proposal", "https://example.invalid/a")
    assert (mine["proposed_deadline"], mine["deadline_reason"]) == ("2031-01-20", "Invented reason")
    assert shown["my_bid"] == {
        "state": "sent", "points": 20, "won_points": None, "sent_at": mine["sent_at"],
    }  # fmt: skip
    for other_kinds in ("units", "unit_points", "take_fewer", "won_units", "won_points", "parts"):
        assert mine[other_kinds] is None, other_kinds
    assert (shown["can_bid"], shown["can_withdraw"], shown["bidder_count"]) == (False, True, 1)
    (file,) = mine["files"]
    assert (file["file_name"], file["size_bytes"]) == ("plan.txt", len(PLAN[1]))
    opened = portal(h, "GET", f"/auctions/{lot_id}/bid/files/{file['id']}")
    assert opened.content == PLAN[1]
    assert opened.headers["content-disposition"].startswith("attachment")
    assert opened.headers["x-content-type-options"] == "nosniff"


def test_a_second_bid_is_refused_and_changes_nothing(h, lot_id):
    data(send_bid(h, lot_id, points=20))
    refused(send_bid(h, lot_id, points=11), "ALREADY_BID", 409)
    assert [int(row.points) for row in bids(h, lot_id)] == [20]


def test_a_withdrawn_bid_is_final(h, lot_id):
    data(send_bid(h, lot_id))
    shown = data(withdraw(h, lot_id))
    assert shown["my_bid"]["state"] == shown["bid"]["state"] == "withdrawn"
    assert shown["bid"]["withdrawn_at"] is not None
    assert (shown["can_bid"], shown["can_withdraw"], shown["bidder_count"]) == (False, False, 0)
    refused(send_bid(h, lot_id), "BID_WITHDRAWN", 409)
    refused(withdraw(h, lot_id), "NOT_BID")


def test_a_withdrawal_also_counts_in_a_later_round(h, lot_id):
    data(send_bid(h, lot_id))
    data(withdraw(h, lot_id))
    cancel(h, lot_id)
    data(publish(h, lot_id))
    shown = auction(h, lot_id)
    assert (shown["withdrew_before"], shown["can_bid"], shown["bid"]) == (True, False, None)
    refused(send_bid(h, lot_id), "BID_WITHDRAWN", 409)
    # On other work they bid as before.
    data(send_bid(h, publish_new(h, "Other lot")["id"]))


def test_withdrawing_needs_a_bid_an_open_round_and_the_rule(h, lot_id):
    refused(withdraw(h, lot_id), "NOT_BID")
    data(send_bid(h, lot_id))
    rule(h, "auction.allow_withdrawal", False)
    assert auction(h, lot_id)["can_withdraw"] is False
    refused(withdraw(h, lot_id), "WITHDRAWAL_OFF", 409)


def test_nothing_is_withdrawn_after_closing(h, lot_id):
    data(send_bid(h, lot_id))
    closes_in(h, lot_id, PAST)
    assert auction(h, lot_id)["can_withdraw"] is False
    refused(withdraw(h, lot_id), "AUCTION_CLOSED")
    assert bids(h, lot_id)[0].state == "sent"


# ---- the points ------------------------------------------------------------------------


def test_points_stay_inside_the_limits(h):
    for points in (10, 50):  # the limits themselves are allowed
        data(send_bid(h, publish_new(h)["id"], points=points))
    task_id = publish_new(h)["id"]
    assert refused(send_bid(h, task_id, points=9), "BID_TOO_LOW", 422)["limit"] == 10
    assert refused(send_bid(h, task_id, points=51), "BID_TOO_HIGH", 422)["limit"] == 50
    for points in (0, -5):
        assert send_bid(h, task_id, points=points).status_code == 422
    assert bids(h, task_id) == []


def test_without_a_limit_any_points_may_be_asked(h):
    rule(h, "points.use_minimum", False)
    rule(h, "points.use_maximum", False)
    task_id = publish_new(h, auction={})["id"]
    data(send_bid(h, task_id, points=9999))


def test_points_follow_the_precision_of_the_house(h, lot_id):
    refused(send_bid(h, lot_id, points=20.5), "POINTS_PRECISION", 422)
    rule(h, "points.precision", "half")
    assert auction(h, lot_id)["form"]["points_step"] == 0.5
    refused(send_bid(h, lot_id, points=20.25), "POINTS_PRECISION", 422)
    assert data(send_bid(h, lot_id, points=20.5))["bid"]["points"] == 20.5


# ---- the date --------------------------------------------------------------------------


def test_a_date_is_refused_when_the_deadline_is_fixed(h):
    task_id = publish_new(h, deadline=DEADLINE, auction=terms(negotiable=False))["id"]
    response = send_bid(h, task_id, proposed_deadline="2031-01-20", deadline_reason="Invented")
    refused(response, "DEADLINE_NOT_NEGOTIABLE", 422)


def test_another_date_needs_a_reason_and_may_be_earlier_or_later(h):
    for wanted in (SOONER, "2031-06-01"):
        task_id = publish_new(h, deadline=DEADLINE)["id"]
        refused(
            send_bid(h, task_id, proposed_deadline=wanted), "DEADLINE_REASON_REQUIRED", 422
        )
        data(send_bid(h, task_id, proposed_deadline=wanted, deadline_reason="Invented"))


def test_the_same_date_needs_no_reason(h, lot_id):
    data(send_bid(h, lot_id, proposed_deadline=DEADLINE))


def test_a_date_in_the_past_is_refused(h, lot_id):
    response = send_bid(h, lot_id, proposed_deadline=LONG_GONE, deadline_reason="Invented")
    refused(response, "DEADLINE_PAST", 422)


def test_the_date_rule_applies_only_while_the_deadline_is_negotiable(h, lot_id):
    fixed = publish_new(h, deadline=DEADLINE, auction=terms(negotiable=False))["id"]
    rule(h, "bid_form.deadline", "required")
    refused(send_bid(h, lot_id), "FIELD_REQUIRED", 422)
    data(send_bid(h, fixed))


def test_a_hidden_date_is_refused(h, lot_id):
    rule(h, "bid_form.deadline", "off")
    response = send_bid(h, lot_id, proposed_deadline="2031-01-20", deadline_reason="Invented")
    refused(response, "FIELD_HIDDEN", 422)
    data(send_bid(h, lot_id))


# ---- the proposal ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("key", "filled"),
    [
        ("text", {"proposal": "Invented"}),
        ("link", {"link": "https://example.invalid/a"}),
        ("files", {"files": [PLAN]}),
    ],
)
def test_each_part_of_the_proposal_follows_its_rule(h, lot_id, tmp_path, key, filled):
    rule(h, f"bid_form.{key}", "required")
    assert auction(h, lot_id)["form"][key] == "required"
    refused(send_bid(h, lot_id), "FIELD_REQUIRED", 422)
    data(send_bid(h, lot_id, **filled))
    # One lot may differ from its house, so the next one hides it.
    hidden = publish_new(h, task_settings={f"bid_form.{key}": "off"})["id"]
    before = stored_files(tmp_path)
    refused(send_bid(h, hidden, **filled), "FIELD_HIDDEN", 422)
    assert bids(h, hidden) == [] and stored_files(tmp_path) == before
    data(send_bid(h, hidden))


@pytest.mark.parametrize("link", ["example.invalid/a", "ftp://example.invalid", "javascript:alert(1)"])
def test_a_link_is_a_web_address(h, lot_id, link):
    assert send_bid(h, lot_id, link=link).status_code == 422
    assert bids(h, lot_id) == []


def test_unknown_fields_are_refused(h, lot_id):
    assert send_bid(h, lot_id, employee_id=nobody()).status_code == 422
    assert bids(h, lot_id) == []


def test_too_many_or_too_large_files_send_nothing(h, lot_id, tmp_path):
    rule(h, "bid_form.max_files", 1)
    rule(h, "bid_form.max_file_mb", 1)
    form = auction(h, lot_id)["form"]
    assert (form["max_files"], form["max_file_mb"]) == (1, 1)
    refused(send_bid(h, lot_id, files=[PLAN, PLAN]), "TOO_MANY_FILES", 422)
    large = ("large.bin", b"x" * (1024 * 1024 + 1), "application/octet-stream")
    refused(send_bid(h, lot_id, files=[large]), "ATTACHMENT_TOO_LARGE", 413)
    assert rows(h, HouseBid) == [] and rows(h, HouseBidFile) == []
    assert stored_files(tmp_path) == []
    # The refusal did not use up the one bid.
    data(send_bid(h, lot_id, files=[PLAN]))


def test_a_bid_with_one_bad_file_sends_nothing(h, lot_id, tmp_path):
    response = send_bid(h, lot_id, files=[PLAN, ("empty.txt", b"", "text/plain")])
    assert 400 <= response.status_code < 500, response.text
    assert rows(h, HouseBid) == [] and rows(h, HouseBidFile) == []
    assert stored_files(tmp_path) == []


def test_the_name_of_a_file_is_never_a_path(h, lot_id, tmp_path):
    name = "..\\..\\outside/plan.txt"
    shown = data(send_bid(h, lot_id, files=[(name, b"invented", "text/plain")]))
    assert shown["bid"]["files"][0]["file_name"] == "plan.txt"
    (stored,) = stored_files(tmp_path)
    assert "plan" not in stored.name


# ---- who, and until when ---------------------------------------------------------------


def test_time_decides_and_not_the_minute_job(h, lot_id):
    closes_in(h, lot_id, PAST)
    refused(send_bid(h, lot_id), "AUCTION_CLOSED", 409)
    assert bids(h, lot_id) == []


def test_someone_outside_the_house_finds_no_auction(h, lot_id):
    refused(portal(h, "GET", f"/auctions/{lot_id}", key="hidden"), "AUCTION_NOT_FOUND", 404)
    refused(send_bid(h, lot_id, "hidden"), "AUCTION_NOT_FOUND", 404)
    refused(withdraw(h, lot_id, "hidden"), "AUCTION_NOT_FOUND", 404)
    refused(send_bid(h, nobody()), "AUCTION_NOT_FOUND", 404)
    assert auctions(h, "hidden")["open"] == []


def test_work_given_directly_is_no_auction(h):
    task_id = new(h)["id"]
    refused(portal(h, "GET", f"/auctions/{task_id}"), "AUCTION_NOT_FOUND", 404)
    refused(send_bid(h, task_id), "AUCTION_NOT_FOUND", 404)


def test_after_closing_only_its_bidders_open_it(h, lot_id):
    add_person(h, "watcher")
    assert auction(h, lot_id, "watcher")["can_bid"] is True
    data(send_bid(h, lot_id))
    close(h, lot_id)
    assert auction(h, lot_id)["state"] == "closed"
    refused(portal(h, "GET", f"/auctions/{lot_id}", key="watcher"), "AUCTION_NOT_FOUND", 404)


def test_people_who_left_bid_on_nothing(h, lot_id):
    add_person(h, "leaver")
    set_status(h, "leaver")
    # The account itself no longer signs in.
    response = send_bid(h, lot_id, "leaver")
    assert response.status_code in {401, 403, 404}, response.text
    assert bids(h, lot_id) == []


def test_a_bidder_reads_the_round_they_may_see(h, lot_id):
    """They bid in the first round. The second is for someone else."""
    other = add_person(h, "other")
    data(send_bid(h, lot_id, points=33))
    cancel(h, lot_id)
    data(publish(h, lot_id, min_points=1, audience="people", employee_ids=[other]))
    shown = auction(h, lot_id)
    assert (shown["state"], shown["min_points"], shown["bid"]["points"]) == ("cancelled", 10, 33)
    assert 400 <= send_bid(h, lot_id).status_code < 500
    assert len(bids(h, lot_id)) == 1
    assert auction(h, lot_id, "other")["min_points"] == 1


def test_winner_and_loser_each_read_their_own_result(h, lot_id):
    add_person(h, "loser")
    data(send_bid(h, lot_id, points=20))
    data(send_bid(h, lot_id, "loser", 25))
    close(h, lot_id)
    data(award(h, lot_id, "visible"))
    for key, state in (("visible", "won"), ("loser", "lost")):
        shown = auction(h, lot_id, key)
        assert (shown["state"], shown["bid"]["state"]) == ("awarded", state)
        assert (shown["can_bid"], shown["can_withdraw"]) == (False, False)


# ---- which screen shows a task ---------------------------------------------------------


def test_place_follows_the_person_and_the_moment(h, lot_id):
    add_person(h, "loser")
    add_person(h, "watcher")

    def places():
        return [
            data(portal(h, "GET", f"/place/{lot_id}", key=key))["view"]
            for key in ("visible", "loser", "watcher", "hidden")
        ]

    assert places() == ["auction", "auction", "auction", None]
    data(send_bid(h, lot_id))
    data(send_bid(h, lot_id, "loser", 25))
    close(h, lot_id)
    assert places() == ["auction", "auction", None, None]
    data(award(h, lot_id, "visible"))
    assert places() == ["work", "auction", None, None]
    assert data(portal(h, "GET", f"/place/{nobody()}")) == {"view": None}


def test_the_winner_starts_the_work_like_any_other(h, lot_id):
    data(send_bid(h, lot_id))
    close(h, lot_id)
    data(award(h, lot_id, "visible"))
    (card,) = data(portal(h, "GET", "/work"))["cards"]
    assert (card["id"], card["points"], card["auction"]) == (lot_id, 20, None)
    moved = data(portal(h, "POST", f"/tasks/{lot_id}/move", json={"column_id": "c3"}))
    assert moved["meaning"] == "working"


def test_someone_in_no_team_bids_in_a_house_open_to_everyone(h):
    house = make_house(h, "Everyone", everyone=True)
    task_id = publish_new(h, house=house)["id"]
    assert titles(auctions(h, "hidden")["open"]) == ["Invented lot"]
    data(send_bid(h, task_id, "hidden"))
    assert [row["person"]["team_id"] for row in comparison(h, task_id)["bids"]] == [None]


def test_the_server_says_what_time_it_is(h, lot_id):
    """The countdown runs on the server's clock, so it is sent with a zone."""
    for shown in (auctions(h), auction(h, lot_id), comparison(h, lot_id)):
        assert datetime.fromisoformat(shown["server_time"]).tzinfo is not None
        assert abs(moment(shown["server_time"]) - datetime.now(UTC)) < timedelta(minutes=1)
    sent = auction(h, lot_id)
    for name in ("opens_at", "closes_at"):
        assert datetime.fromisoformat(sent[name]).tzinfo is not None, name


def test_a_bid_that_is_not_json_is_refused(h, lot_id):
    for text in ("", "not json", json.dumps([1])):
        response = portal(
            h, "POST", f"/auctions/{lot_id}/bid", files=[("bid", (None, text))]
        )
        assert response.status_code == 422, response.text
    assert dash(h, "GET", f"/tasks/{lot_id}/bids").json()["data"]["bids"] == []
