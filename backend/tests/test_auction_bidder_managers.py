"""Spec 023 M3: managers who may bid themselves (contract-m3.md, "A bidder who can read bids").

"boss" is an employee and, with the account "lead", a manager of the house. They may read the bids or
bid, never both. "admin hr" is another manager; "ana" and "ben" only bid. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_world import (
    PAST,
    add_manager,
    add_person,
    ask,
    auction,
    auctions,
    bids,
    closes_in,
    everything,
    in_days,
    link_account,
    person_id,
    publish_new,
    refused,
    rounds,
    send_bid,
    task_row,
    terms,
    told,
    withdraw,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    portal,
    rows,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import TaskAward, TaskBidReader

NOTHING = {"close": False, "extend": False, "cancel": False, "award": False, "rest": False}
SECRETS = ("Zephyrina Quillfeather", "ANA-PROPOSAL", "ana-link.invalid", "ana-plan.txt", "43217")


@pytest.fixture()
def lot(h):
    """An open round that lets managers bid. "ana" has bid 43217 points with a file."""
    add_person(h, "ana", name="Zephyrina Quillfeather")
    add_person(h, "ben")
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    rule(h, "auction.managers_may_bid", True)
    task_id = publish_new(h, auction=terms(max_points=90000))["id"]
    anas_bid(h, task_id)
    return task_id


def anas_bid(h, task_id):
    data(
        send_bid(
            h, task_id, "ana", 43217, proposal="ANA-PROPOSAL", link="https://ana-link.invalid/a",
            files=[("ana-plan.txt", b"ANA-CONTENT", "text/plain")],
        )
    )  # fmt: skip


def compare(h, task_id, actor="lead"):
    return data(dash(h, "GET", f"/tasks/{task_id}/bids", actor))


def read(h, task_id, actor="lead"):
    return dash(h, "POST", f"/tasks/{task_id}/bids/read", actor)


def do(h, task_id, action, actor="lead", **body):
    return dash(h, "POST", f"/tasks/{task_id}/{action}", actor, json=body or None)


def assert_sealed(h, answer):
    text = everything(answer)
    for secret in (*SECRETS, person_id(h, "ana")):
        assert secret not in text, secret


# ---- the three viewers -----------------------------------------------------------------


def test_who_may_bid_sees_that_there_are_bids_and_nothing_of_them(h, lot):
    shown = compare(h, lot)
    assert (shown["viewer"], shown["bid_count"], shown["bids"]) == ("may_bid", 1, [])
    assert shown["can"] == {
        "close": True, "extend": True, "cancel": True, "award": False, "rest": False,
    }  # fmt: skip
    assert_sealed(h, shown)


def test_another_manager_reads_as_before(h, lot):
    shown = compare(h, lot, "hr")
    assert (shown["viewer"], shown["bid_count"]) == ("reader", None)
    assert [bid["points"] for bid in shown["bids"]] == [43217]


def test_whoever_bid_sees_only_their_own_bid(h, lot):
    data(send_bid(h, lot, "boss", 20, proposal="Own words"))
    shown = compare(h, lot)
    assert (shown["viewer"], shown["bid_count"], shown["can"]) == ("bidder", 2, NOTHING)
    (own,) = shown["bids"]
    assert (own["person"]["id"], own["points"], own["proposal"]) == (
        person_id(h, "boss"), 20, "Own words",
    )  # fmt: skip
    assert_sealed(h, shown)


def test_a_manager_who_could_never_bid_reads_at_once(h):
    """The rule is off, so nothing has to be chosen."""
    add_person(h, "ana")
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "ana"))
    shown = compare(h, task_id)
    assert (shown["viewer"], len(shown["bids"])) == ("reader", 1)


def test_a_manager_outside_the_audience_reads_at_once(h, lot):
    other = publish_new(
        h, auction=terms(audience="people", employee_ids=[person_id(h, "ben")])
    )["id"]
    data(send_bid(h, other, "ben"))
    assert compare(h, other)["viewer"] == "reader"


def another_round_for_everyone(h, task_id):
    data(do(h, task_id, "auction/cancel", "hr", reason="Invented"))
    data(do(h, task_id, "publish", "hr", min_points=10, max_points=50, audience="house"))


def test_whoever_was_shown_bids_never_bids_on_that_task(h, lot):
    """Outside the audience the bids open at once, and a later round may include this person."""
    bens = terms(audience="people", employee_ids=[person_id(h, "ben")])
    other = publish_new(h, auction=bens)["id"]
    data(send_bid(h, other, "ben"))
    assert len(compare(h, other)["bids"]) == 1
    another_round_for_everyone(h, other)
    refused(send_bid(h, other, "boss"), "BIDS_READ", 409)
    assert compare(h, other)["viewer"] == "reader"
    # Only that task.
    assert compare(h, lot)["viewer"] == "may_bid"
    data(send_bid(h, lot, "boss", 20))


def test_whoever_opened_an_empty_comparison_may_still_bid(h, lot):
    # Ambiguous: "was shown bids" is read as at least one bid on the screen.
    bens = terms(audience="people", employee_ids=[person_id(h, "ben")])
    other = publish_new(h, auction=bens)["id"]
    assert compare(h, other)["bids"] == []
    another_round_for_everyone(h, other)
    data(send_bid(h, other, "boss"))


def test_the_right_follows_the_person_to_another_account(h, lot):
    """One employee has one account. Whichever it is sees no more than a bidder may."""
    data(send_bid(h, lot, "boss", 20))
    assert compare(h, lot)["viewer"] == "bidder"
    link_account(h, "hr", "boss")
    shown = compare(h, lot, "hr")
    assert (shown["viewer"], len(shown["bids"])) == ("bidder", 1)
    refused(do(h, lot, "auction/close", "hr"), "OWN_BID", 409)
    assert compare(h, lot, "owner")["viewer"] == "reader"


# ---- choosing to read ------------------------------------------------------------------


def test_reading_the_bids_ends_the_right_to_bid(h, lot):
    shown = data(read(h, lot))
    assert (shown["viewer"], [bid["points"] for bid in shown["bids"]]) == ("reader", [43217])
    (reader,) = rows(h, TaskBidReader)
    assert str(reader.employee_id) == person_id(h, "boss")
    refused(send_bid(h, lot, "boss"), "BIDS_READ", 409)
    assert auctions(h, "boss")["open"] == []
    assert len(bids(h, lot)) == 1
    # A second click changes nothing.
    assert data(read(h, lot))["viewer"] == "reader"
    assert len(rows(h, TaskBidReader)) == 1
    data(do(h, lot, "auction/close"))
    winner = compare(h, lot)["bids"][0]["id"]
    data(do(h, lot, "award", bid_id=winner))


def test_the_choice_stands_for_every_later_round(h, lot):
    data(read(h, lot))
    data(do(h, lot, "auction/cancel", reason="Invented"))
    data(do(h, lot, "publish", min_points=10, max_points=50))
    refused(send_bid(h, lot, "boss"), "BIDS_READ", 409)
    assert compare(h, lot)["viewer"] == "reader"


def test_whoever_bid_cannot_choose_to_read(h, lot):
    data(send_bid(h, lot, "boss", 20))
    response = read(h, lot)
    refused(response, "OWN_BID", 409)
    assert_sealed(h, response.json())
    assert rows(h, TaskBidReader) == []
    assert compare(h, lot)["viewer"] == "bidder"


# ---- in every state of the round -------------------------------------------------------


def closed_early(h, task_id):
    data(do(h, task_id, "auction/close", "hr"))


def out_of_time(h, task_id):
    closes_in(h, task_id, PAST)


def cancelled(h, task_id):
    data(do(h, task_id, "auction/cancel", "hr", reason="Invented"))


@pytest.mark.parametrize("end", [closed_early, out_of_time, cancelled])
def test_the_bids_stay_sealed_after_the_round_ends(h, lot, end):
    """A closed round can be opened again and a cancelled one published again."""
    end(h, lot)
    shown = compare(h, lot)
    assert (shown["viewer"], shown["bids"], shown["can"]["award"]) == ("may_bid", [], False)
    assert_sealed(h, shown)


@pytest.mark.parametrize("end", [closed_early, cancelled])
def test_a_bidder_stays_a_bidder_after_the_round_ends(h, lot, end):
    data(send_bid(h, lot, "boss", 20))
    end(h, lot)
    shown = compare(h, lot)
    assert (shown["viewer"], shown["can"]) == ("bidder", NOTHING)
    assert_sealed(h, shown)


def test_a_bidder_does_not_learn_who_won(h, lot):
    data(send_bid(h, lot, "boss", 20))
    data(do(h, lot, "auction/close", "hr"))
    winner = next(row["id"] for row in compare(h, lot, "hr")["bids"] if row["points"] == 43217)
    data(do(h, lot, "award", "hr", bid_id=winner, choice_reason="Invented"))
    shown = compare(h, lot)
    assert (shown["viewer"], [row["state"] for row in shown["bids"]]) == ("bidder", ["lost"])
    assert_sealed(h, shown)
    # The managers' entry about the award holds the winning points, so it is not shown.
    history = data(dash(h, "GET", f"/tasks/{lot}"))["activity"]
    assert "43217" not in everything(history)
    seen = data(dash(h, "GET", f"/tasks/{lot}", "hr"))["activity"]
    assert "43217" in everything(seen)


@pytest.mark.parametrize("feature_on", [True, False])
def test_the_audit_log_does_not_tell_an_admin_who_bid_the_winning_points(
    h, lot, monkeypatch, feature_on
):
    """Also with auction houses switched off: what was sealed stays sealed."""
    data(send_bid(h, lot, "boss", 20))
    data(do(h, lot, "auction/close", "hr"))
    winner = next(row["id"] for row in compare(h, lot, "hr")["bids"] if row["points"] == 43217)
    data(do(h, lot, "award", "hr", bid_id=winner, choice_reason="Invented"))
    monkeypatch.setattr(settings, "auction_houses_enabled", feature_on)

    def awarded():
        params = {"entity_type": "house_task", "action": "awarded"}
        answer = h.client.get("/api/v1/audit-log", headers=h.headers["owner"], params=params)
        (row,) = data(answer)
        assert row["entity_id"] == lot
        return row

    assert "43217" in everything(awarded())  # an admin who did not bid reads it
    link_account(h, "owner", "boss")
    assert "43217" not in everything(awarded())
    link_account(h, "owner", "ben")  # invited, but the work is given and ben never bid
    assert "43217" not in everything(awarded())  # it can be published again, so ben may still bid


def test_whoever_bid_does_not_move_the_deadline_of_the_live_auction(h, lot):
    """Editing the task was a way around closing or extending it (final-review.md, 77a9d176)."""
    data(send_bid(h, lot, "boss", 20))

    def edit(actor, **body):
        return dash(h, "PATCH", f"/tasks/{lot}", actor, json=body)

    def deadline():
        return auction(h, lot, "ana")["deadline"]

    refused(edit("lead", deadline="2031-02-01"), "OWN_BID", 409)
    refused(edit("lead", title="Renamed", deadline="2031-02-01"), "OWN_BID", 409)
    assert deadline() is None and auction(h, lot, "ana")["title"] != "Renamed"
    data(edit("lead", title="Renamed"))  # the rest of the task is open to them
    data(edit("hr", deadline="2031-02-01"))
    assert deadline() == "2031-02-01"  # and the bidders see the new one


def test_a_withdrawn_bid_is_still_a_bid(h, lot):
    data(send_bid(h, lot, "boss", 20))
    data(withdraw(h, lot, "boss"))
    shown = compare(h, lot)
    assert (shown["viewer"], [row["state"] for row in shown["bids"]]) == ("bidder", ["withdrawn"])
    assert (shown["bid_count"], shown["can"]) == (1, NOTHING)
    assert_sealed(h, shown)
    refused(do(h, lot, "auction/close"), "OWN_BID", 409)


def test_a_bid_in_an_earlier_round_counts_in_every_later_one(h, lot):
    data(send_bid(h, lot, "boss", 20))
    data(do(h, lot, "auction/cancel", "hr", reason="Invented"))
    data(do(h, lot, "publish", "hr", min_points=10, max_points=90000))
    anas_bid(h, lot)
    shown = compare(h, lot)
    assert (shown["viewer"], shown["can"]) == ("bidder", NOTHING)
    assert_sealed(h, shown)
    refused(do(h, lot, "auction/close"), "OWN_BID", 409)
    data(send_bid(h, lot, "boss", 25))
    assert [row["points"] for row in compare(h, lot)["bids"]] == [25]


# ---- deciding on one's own bid ---------------------------------------------------------


def test_a_bidder_decides_nothing_about_the_round(h, lot):
    data(send_bid(h, lot, "boss", 20))
    other = compare(h, lot, "hr")["bids"]
    anas = next(row for row in other if row["points"] == 43217)
    own = next(row for row in other if row["points"] == 20)
    for action, body in (
        ("auction/close", {}),
        ("auction/extend", {"closes_at": in_days(5)}),
        ("auction/cancel", {"reason": "Invented"}),
        ("assign", {"employee_id": person_id(h, "ben"), "points": 5}),
        ("publish", {"min_points": 10, "max_points": 50}),
        ("award", {"bid_id": own["id"]}),
        ("award", {"bid_id": anas["id"], "choice_reason": "Invented"}),
    ):
        refused(do(h, lot, action, **body), "OWN_BID", 409)
    data(do(h, lot, "auction/close", "hr"))
    for bid in (own, anas):
        refused(do(h, lot, "award", bid_id=bid["id"], choice_reason="Invented"), "OWN_BID", 409)
    data(do(h, lot, "auction/cancel", "hr", reason="Invented"))
    # Nor after the round: no assignment past the bids, and no new round of their own making.
    for action, body in (
        ("assign", {"employee_id": person_id(h, "ben"), "points": 5}),
        ("publish", {"min_points": 10, "max_points": 50}),
    ):
        refused(do(h, lot, action, **body), "OWN_BID", 409)
    assert [row.state for row in rounds(h, lot)] == ["cancelled"]
    assert rows(h, TaskAward) == []


def test_a_bidder_does_not_move_the_deadline_of_the_live_auction(h, lot):
    def move(deadline, actor="lead", **more):
        return dash(h, "PATCH", f"/tasks/{lot}", actor, json={"deadline": deadline, **more})

    def deadlines():
        (round_,) = rounds(h, lot)
        found = task_row(h, lot).deadline, round_.deadline
        return [day and day.isoformat() for day in found]

    data(move("2031-01-10"))  # before their own bid
    data(send_bid(h, lot, "boss", 20))
    refused(move("2031-02-01"), "OWN_BID", 409)
    refused(move(None, title="Renamed"), "OWN_BID", 409)
    assert deadlines() == ["2031-01-10", "2031-01-10"]
    data(do(h, lot, "auction/close", "hr"))  # closed is still live: it can be opened again
    refused(move("2031-02-01"), "OWN_BID", 409)
    data(move("2031-01-10", title="Renamed"))  # the same day is no change
    assert (task_row(h, lot).name, deadlines()) == ("Renamed", ["2031-01-10"] * 2)
    data(move("2031-02-01", "hr"))
    assert deadlines() == ["2031-02-01", "2031-02-01"]


@pytest.mark.parametrize("how", ["auction/cancel", "archive"])
@pytest.mark.parametrize(
    ("roles", "hear"),
    [
        (["managers"], ["admin empty"]),
        (["entrants", "managers"], ["admin empty", "ana", "boss"]),
        (["entrants"], ["ana", "boss"]),
        ([], []),
    ],
)
def test_who_hears_that_the_auction_was_cancelled(h, lot, how, roles, hear):
    """A manager who bid has the bidder's notice only. Whoever cancelled it knows already."""
    add_manager(h, "hr")
    add_manager(h, "empty")
    rule(h, "notifications.result", roles)
    data(send_bid(h, lot, "boss", 20))
    data(do(h, lot, how, "hr", reason="Invented"))
    assert told(h, "house_auction_cancelled") == hear


def test_a_bidder_cannot_end_the_auction_by_archiving_the_task(h, lot):
    def archive(actor="lead"):
        return do(h, lot, "archive", actor, reason="Invented")

    data(send_bid(h, lot, "boss", 20))
    refused(archive(), "OWN_BID", 409)
    data(do(h, lot, "auction/close", "hr"))  # closed is still live: nobody has decided
    refused(archive(), "OWN_BID", 409)
    assert [row.state for row in rounds(h, lot)] == ["closed"]
    assert {row.state for row in bids(h, lot)} == {"sent"}
    assert task_row(h, lot).status == "active"
    data(do(h, lot, "auction/cancel", "hr", reason="Invented"))
    data(archive())  # the auction is over, so nothing of theirs is decided
    assert task_row(h, lot).status == "archived"


def test_another_manager_may_archive_it(h, lot):
    data(send_bid(h, lot, "boss", 20))
    data(do(h, lot, "archive", "hr", reason="Invented"))
    assert [row.state for row in rounds(h, lot)] == ["cancelled"]


def test_only_ones_own_file_opens(h, lot):
    data(send_bid(h, lot, "boss", 20, files=[("own.txt", b"own words", "text/plain")]))
    address = {
        row["points"]: f"/tasks/{lot}/bids/{row['id']}/files/{row['files'][0]['id']}"
        for row in compare(h, lot, "hr")["bids"]
    }
    assert dash(h, "GET", address[43217]).status_code == 404
    assert dash(h, "GET", address[43217], "hr").content == b"ANA-CONTENT"
    assert dash(h, "GET", address[20]).content == b"own words"


def test_who_may_still_bid_opens_no_file(h, lot):
    (bid,) = compare(h, lot, "hr")["bids"]
    path = f"/tasks/{lot}/bids/{bid['id']}/files/{bid['files'][0]['id']}"
    # The bids are sealed until they choose to read them, files included.
    response = dash(h, "GET", path)
    refused(response, "ATTACHMENT_NOT_FOUND", 404)
    assert b"ANA-CONTENT" not in response.content
    data(read(h, lot))
    opened = dash(h, "GET", path)
    assert opened.content == b"ANA-CONTENT"
    assert "no-store" in opened.headers["cache-control"]


def test_who_may_bid_still_runs_the_round_but_does_not_choose(h, lot):
    data(do(h, lot, "auction/extend", closes_at=in_days(5)))
    data(do(h, lot, "auction/close"))
    (bid,) = compare(h, lot, "hr")["bids"]
    response = do(h, lot, "award", bid_id=bid["id"])
    refused(response, "BIDS_SEALED", 409)
    assert_sealed(h, response.json())
    assert rows(h, TaskAward) == []


# ---- the number of bids ----------------------------------------------------------------


def test_a_hidden_count_is_hidden_from_managers_who_may_bid(h, lot):
    def counts(actor):
        (card,) = data(dash(h, "GET", f"/{h.house}/board", actor))["cards"]
        detail = data(dash(h, "GET", f"/tasks/{lot}", actor))
        return card["auction"]["bid_count"], detail["auction"]["bid_count"]

    assert counts("lead") == counts("hr") == (1, 1)
    rule(h, "auction.show_bidder_count", False)
    assert (counts("lead"), counts("hr")) == ((None, None), (1, 1))
    assert compare(h, lot)["bid_count"] is None
    data(send_bid(h, lot, "boss", 20))
    assert counts("lead") == (None, None)
    assert compare(h, lot)["bid_count"] is None


def test_the_board_and_the_task_hold_nothing_of_the_bids(h, lot):
    for choose in (lambda: None, lambda: data(send_bid(h, lot, "boss", 20))):
        choose()
        for path in (f"/{h.house}/board", f"/tasks/{lot}"):
            answer = data(dash(h, "GET", path))
            text = everything(answer)
            assert "ANA-PROPOSAL" not in text and "43217" not in text


# ---- publishing again ------------------------------------------------------------------


def test_bids_managers_may_have_read_keep_managers_out_of_later_rounds(h):
    """While the rule was off every manager could read ana's bid."""
    add_person(h, "ana")
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "ana"))
    data(do(h, task_id, "auction/cancel", reason="Invented"))
    rule(h, "auction.managers_may_bid", True)
    data(do(h, task_id, "publish", min_points=10, max_points=50))
    assert sorted(row.managers_may_bid for row in rounds(h, task_id)) == [False, False]
    refused(send_bid(h, task_id, "boss"), "AUCTION_NOT_FOUND", 404)
    assert compare(h, task_id)["viewer"] == "reader"


def test_an_earlier_round_without_bids_keeps_nobody_out(h):
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    task_id = publish_new(h)["id"]
    data(do(h, task_id, "auction/cancel", reason="Invented"))
    rule(h, "auction.managers_may_bid", True)
    data(do(h, task_id, "publish", min_points=10, max_points=50))
    data(send_bid(h, task_id, "boss"))
    assert compare(h, task_id)["viewer"] == "bidder"


# ---- on the employee side --------------------------------------------------------------


def test_the_bidding_manager_reads_the_same_as_any_bidder(h, lot):
    data(send_bid(h, lot, "boss", 20))
    for path in ("/auctions", f"/auctions/{lot}", "/work", "/status", f"/place/{lot}"):
        assert_sealed(h, data(portal(h, "GET", path, key="boss")))
    assert ask(h, "boss", "GET", f"/tasks/{lot}").status_code == 404
