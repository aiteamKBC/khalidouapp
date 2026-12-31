"""Auction houses (spec 023): two people press at the same moment, only in the disposable PG harness.

SQLite lets one writer in at a time, so the backend tests send the second request after the first one ended.
Here both leave together, each on its own connection, and meet at the real row locks. Whoever comes first,
the result must be as if one had come after the other: work, units and points are given out once, the
other request says why it was refused, and none hangs. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID

import pytest
from sqlalchemy import delete, select

from app.models import (
    AdminUser,
    AuctionHouse,
    AuctionHouseManager,
    AuctionHouseTeam,
    RoutineVersion,
    Task,
)
from auction_points_world import APRIL, MARCH, earned, leaders, paid, statistics
from auction_routine_world import follows, start
from auction_strike_world import bans, fail, strike, strike_rows
from auction_world import (
    accept,
    add_person,
    answer_share,
    award,
    bid_of,
    bid_parts_of,
    bid_units,
    bids,
    bulk,
    close,
    cut_from,
    give,
    hand_in,
    held_by,
    in_force,
    latest_id,
    ledger,
    lot,
    lot_of,
    lot_row,
    offer,
    part_ids,
    person_id,
    piece_of,
    present_step,
    publish_new,
    rest,
    run,
    send_bid,
    split,
    task_row,
)
from test_auction_tasks import dash, h, rows, send_task  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401


@pytest.fixture()
def pg(h):
    """The fixture house, run by "lead"; "hr" may do the same as an admin."""
    if h.engine.dialect.name != "postgresql":
        pytest.skip("Run through the guarded PostgreSQL contract harness.")
    for key in ("ana", "ben"):
        add_person(h, key)
    yield h
    # The shared fixture deletes by company, and these two tables do not name one.
    with h.factory() as db:
        own = select(AuctionHouse.id).where(
            AuctionHouse.company_id.in_([h.company_id, h.other_company_id])
        )
        for model in (AuctionHouseManager, AuctionHouseTeam):
            db.execute(delete(model).where(model.house_id.in_(own)))
        db.commit()


def race(first, second):
    """Both at once; their answers in this order. A deadlock or a wait without end fails here."""
    gate = Barrier(2)

    def go(operation):
        gate.wait(timeout=10)
        return operation()

    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(go, operation) for operation in (first, second)]
        return [job.result(timeout=25) for job in jobs]


def result(response):
    """ "ok", or the code of a refusal. A server error is neither."""
    assert response.status_code < 500, response.text
    return "ok" if response.status_code < 400 else response.json()["error"]["code"]


def one_of(responses, *refusals):
    """Exactly one got through. Returns which, 0 or 1."""
    found = [result(response) for response in responses]
    assert found.count("ok") == 1, found
    winner = found.index("ok")
    assert found[1 - winner] in refusals, found
    return winner


# ---- bidding and linking ---------------------------------------------------------------


def test_two_people_bid_together(pg):
    task_id = publish_new(pg)["id"]
    answers = race(
        lambda: send_bid(pg, task_id, "ana", 20), lambda: send_bid(pg, task_id, "ben", 21)
    )
    assert [result(answer) for answer in answers] == ["ok", "ok"]
    assert sorted((bid.employee_id, float(bid.points)) for bid in bids(pg, task_id)) == sorted(
        [(pg.employees["ana"].id, 20.0), (pg.employees["ben"].id, 21.0)]
    )


def test_one_person_bids_twice_together(pg):
    """The same person in the portal and in the tracker. One bid remains, one of the two."""
    task_id = publish_new(pg)["id"]
    answers = race(
        lambda: send_bid(pg, task_id, "ana", 20), lambda: send_bid(pg, task_id, "ana", 25)
    )
    assert "ok" in [result(answer) for answer in answers]
    (bid,) = [one for one in bids(pg, task_id) if one.state == "sent"]
    assert float(bid.points) in {20.0, 25.0}


def test_two_accounts_linked_to_one_employee_together(pg):
    body = {"employee_id": person_id(pg, "ana")}

    def link(account):
        path = f"/accounts/{person_id(pg, f'admin {account}')}/employee"
        return lambda: dash(pg, "PUT", path, "owner", json=body)

    answers = race(link("lead"), link("empty"))
    assert [result(answer) for answer in answers].count("ok") == 1
    linked = rows(pg, AdminUser, AdminUser.employee_id == UUID(person_id(pg, "ana")))
    assert len(linked) == 1


# ---- awarding --------------------------------------------------------------------------


def test_two_awards_of_the_same_quantity(pg):
    """1,000 units; "ana" and "ben" want 600 each, so both cannot have them."""
    task_id = publish_new(pg, auction=bulk(1000))["id"]
    for key in ("ana", "ben"):
        data(bid_units(pg, task_id, key, 600, 0.4))
    close(pg, task_id)
    picks = {
        key: [{"bid_id": bid_of(pg, task_id, key)["id"], "units": 600}] for key in ("ana", "ben")
    }
    winner = one_of(
        race(
            lambda: run(pg, task_id, "award-units", "lead", picks=picks["ana"]),
            lambda: run(pg, task_id, "award-units", "hr", picks=picks["ben"]),
        ),
        "AUCTION_ENDED", "AWARD_CHANGED",
    )  # fmt: skip
    (piece,) = cut_from(pg, task_id)
    assert held_by(pg, piece) == ("ana", "ben")[winner]
    assert (lot_row(pg, piece).units, lot_of(pg, task_id)["left"]) == (600, 400)


def test_two_awards_of_the_same_part(pg):
    task_id = publish_new(pg, auction=split())["id"]
    for key in ("ana", "ben"):
        data(bid_parts_of(pg, task_id, key, {"Header": 30}))
    close(pg, task_id)
    header = part_ids(pg, task_id)["Header"]
    picks = {
        key: [{"part_id": header, "bid_id": bid_of(pg, task_id, key)["id"]}]
        for key in ("ana", "ben")
    }
    winner = one_of(
        race(
            lambda: run(pg, task_id, "award-parts", "lead", picks=picks["ana"]),
            lambda: run(pg, task_id, "award-parts", "hr", picks=picks["ben"]),
        ),
        "AUCTION_ENDED", "UNKNOWN_PART",
    )  # fmt: skip
    (piece,) = cut_from(pg, task_id)
    assert held_by(pg, piece) == ("ana", "ben")[winner]


def test_the_rest_back_in_auction_and_to_a_person(pg):
    """400 of 1,000 units are left, and two managers decide about them."""
    task_id = publish_new(pg, auction=bulk(1000))["id"]
    data(bid_units(pg, task_id, "ana", 600, 0.4))
    close(pg, task_id)
    picks = [{"bid_id": bid_of(pg, task_id, "ana")["id"], "units": 600}]
    data(run(pg, task_id, "award-units", picks=picks))
    first = set(cut_from(pg, task_id))
    direct = {"employee_id": person_id(pg, "ben"), "units": 400, "unit_points": 0.4}
    winner = one_of(
        race(
            lambda: rest(pg, task_id, "relist", left=400, min_points=0.3, max_points=0.5),
            lambda: rest(pg, task_id, "assign", "hr", left=400, **direct),
        ),
        "REST_CHANGED",
    )
    (piece,) = set(cut_from(pg, task_id)) - first
    assert held_by(pg, piece) == (None, "ben")[winner]
    assert (lot_row(pg, piece).units, lot_of(pg, task_id)["left"]) == (400, 0)


# ---- accepting -------------------------------------------------------------------------


def seen(h, task_id):
    """What a reviewer's screen shows before they press."""
    return {"submission_id": latest_id(h, task_id), "step_id": present_step(h, task_id)}


def test_the_last_two_pieces_accepted_together(pg):
    """Whoever comes last has to close the task they were cut from."""
    task_id = publish_new(pg, auction=bulk(1000))["id"]
    data(bid_units(pg, task_id, "ana", 600, 0.4))
    data(bid_units(pg, task_id, "ben", 400, 0.3))
    close(pg, task_id)
    picks = [
        {"bid_id": bid_of(pg, task_id, key)["id"], "units": units}
        for key, units in (("ben", 400), ("ana", 600))
    ]
    data(run(pg, task_id, "award-units", picks=picks))
    pieces = {key: piece_of(pg, task_id, key) for key in ("ana", "ben")}
    for key, piece in pieces.items():
        data(hand_in(pg, piece, key))
    looked = {key: seen(pg, piece) for key, piece in pieces.items()}
    responses = race(
        lambda: accept(pg, pieces["ana"], "admin lead", **looked["ana"]),
        lambda: accept(pg, pieces["ben"], "admin hr", **looked["ben"]),
    )
    assert [result(response) for response in responses] == ["ok", "ok"]
    assert task_row(pg, task_id).stage == "done"
    # 600 x 0.4 and 400 x 0.3.
    assert ledger(pg, pieces["ana"]) == {"ana": 240}
    assert ledger(pg, pieces["ben"]) == {"ben": 120}


def test_two_managers_accept_the_same_work(pg):
    """Both hold the last step. The points post once.

    The second is told that the work changed, that it no longer waits, or, when both were
    already past the first look, that its points are posted.
    """
    task_id = give(pg)
    data(hand_in(pg, task_id))
    looked = seen(pg, task_id)
    one_of(
        race(
            lambda: accept(pg, task_id, "admin lead", **looked),
            lambda: accept(pg, task_id, "admin hr", **looked),
        ),
        "DELIVERY_CHANGED", "REVIEW_NOT_FOUND", "POINTS_POSTED",
    )  # fmt: skip
    assert ledger(pg, task_id) == {"visible": 55}


def test_two_helpers_accept_their_shares_together(pg):
    task_id = give(pg)
    for key in ("ana", "ben"):
        data(offer(pg, task_id, key, 20))
    responses = race(
        lambda: answer_share(pg, task_id, "ana"), lambda: answer_share(pg, task_id, "ben")
    )
    assert [result(response) for response in responses] == ["ok", "ok"]
    assert in_force(pg, task_id) == {"ana": 20, "ben": 20}


def test_taken_back_and_accepted_together(pg):
    """Either the points are posted or the work is back; never both."""
    task_id = give(pg)
    data(hand_in(pg, task_id))
    looked = seen(pg, task_id)
    responses = race(
        lambda: fail(pg, task_id), lambda: accept(pg, task_id, "admin hr", **looked)
    )
    found = [result(response) for response in responses]
    assert found.count("ok") == 1, found
    if found[0] == "ok":
        assert (ledger(pg, task_id), held_by(pg, task_id)) == ({}, None)
    else:
        assert (ledger(pg, task_id), task_row(pg, task_id).stage) == ({"visible": 55}, "done")


# ---- routine ---------------------------------------------------------------------------


def test_two_managers_publish_the_same_version(pg):
    _first, routine_id = start(pg)
    body = lot("Second time", next_version=follows(routine_id, 2))
    one_of(
        race(lambda: send_task(pg, body), lambda: send_task(pg, body, actor="hr")),
        "VERSION_EXISTS",
    )
    numbers = [
        row.number for row in rows(pg, RoutineVersion, RoutineVersion.routine_id == UUID(routine_id))
    ]
    assert sorted(numbers) == [1, 2]
    # The refused request leaves no task behind.
    assert len(rows(pg, Task, Task.name == "Second time", Task.company_id == pg.company_id)) == 1


# ---- strikes ---------------------------------------------------------------------------


def strikes_before(h, count):
    for _ in range(count):
        data(strike(h, "visible"))


@pytest.mark.parametrize(
    ("before", "refusal", "banned"), [(0, "STRIKES_CHANGED", 0), (2, "ALREADY_BANNED", 1)]
)
def test_two_strikes_on_one_person(pg, before, refusal, banned):
    """Both managers saw the same number. The second is told that it is not true any more."""
    strikes_before(pg, before)
    one_of(
        race(
            lambda: strike(pg, "visible", "lead", seen=before),
            lambda: strike(pg, "visible", "hr", seen=before),
        ),
        refusal,
    )
    assert len(strike_rows(pg, "visible", "active")) == before + 1
    assert len(bans(pg, "visible")) == banned


def test_the_third_strike_against_a_bid(pg):
    """The bid came before the ban, or it is refused. Afterwards nobody can choose it."""
    task_id = publish_new(pg)["id"]
    strikes_before(pg, 2)
    struck, bid = race(
        lambda: strike(pg, "visible", "hr", seen=2), lambda: send_bid(pg, task_id, "visible", 20)
    )
    assert result(struck) == "ok"
    assert result(bid) in {"ok", "BANNED"}
    assert (len(bans(pg, "visible")), len(bids(pg, task_id))) == (1, int(result(bid) == "ok"))
    assert result(send_bid(pg, task_id, "visible", 20)) == "BANNED"
    if result(bid) == "ok":
        close(pg, task_id)
        assert result(award(pg, task_id, "visible")) == "BIDDER_BANNED"


def test_the_third_strike_against_an_award(pg):
    """Work given a moment before the ban stays with them."""
    task_id = publish_new(pg)["id"]
    data(send_bid(pg, task_id, "visible", 20))
    close(pg, task_id)
    strikes_before(pg, 2)
    chosen = bid_of(pg, task_id, "visible")["id"]
    struck, awarded = race(
        lambda: strike(pg, "visible", "hr", seen=2),
        lambda: run(pg, task_id, "award", "lead", bid_id=chosen),
    )
    assert result(struck) == "ok"
    assert result(awarded) in {"ok", "BIDDER_BANNED"}
    assert held_by(pg, task_id) == ("visible" if result(awarded) == "ok" else None)
    assert (len(strike_rows(pg, "visible", "active")), len(bans(pg, "visible"))) == (3, 1)


# ---- time zones ------------------------------------------------------------------------


def test_points_around_midnight_at_the_end_of_a_month(pg):
    """March ends in Cairo at 22:00 UTC. PostgreSQL keeps the zone, which SQLite forgets."""
    paid(pg, "ana", 10, "2025-03-31 21:59")
    paid(pg, "ana", 5, "2025-03-31 22:01")
    for page in (leaders, statistics):
        assert earned(pg, page(pg, period=MARCH))["ana"] == 10
        assert earned(pg, page(pg, period=APRIL))["ana"] == 5
