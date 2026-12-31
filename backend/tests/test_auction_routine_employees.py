"""Spec 023 M5: what employees learn of a routine (contract-m5.md, "Employees"): the name and number
of the version, and their own earlier versions. Never anyone else's. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_routine_world import (
    NAME,
    again,
    archive,
    at,
    back_in_auction,
    bid_and_win,
    dated,
    do_work,
    follows,
    given,
    share_out,
    start,
    wide,
)
from auction_world import (
    add_person,
    auction,
    auctions,
    bulk,
    everything,
    hand_in,
    moment,
    person_id,
    publish_new,
    refused,
    set_shares,
    share,
    task_of,
    tracker,
)
from test_auction_lot_sealed import numbers_in
from test_auction_tasks import CARD_KEYS, h, portal  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401

OWN_KEYS = {"number", "points", "units", "days", "accepted_at"}


def card_of(h, task_id, key="visible"):
    (found,) = [
        card for card in data(portal(h, "GET", "/work", key=key))["cards"] if card["id"] == task_id
    ]
    return found


def own(h, task_id, key):
    return auction(h, task_id, key)["my_versions"]


# ---- the name of the version -------------------------------------------------------------


def test_the_work_and_the_auction_name_the_version(h):
    first = given(h, new_routine=NAME)
    routine_id = first["routine"]["id"]
    second = again(h, routine_id, 2)
    ref = {"id": routine_id, "name": NAME, "number": 1}
    card = card_of(h, first["id"])
    assert set(card) == CARD_KEYS
    assert (card["routine"], task_of(h, first["id"], "visible")["routine"]) == (ref, ref)

    ref = {**ref, "number": 2}
    (listed,) = auctions(h)["open"]
    assert (listed["task_id"], listed["routine"], auction(h, second)["routine"]) == (second, ref, ref)
    for path in ("/auctions", f"/auctions/{second}", f"/tasks/{first['id']}"):
        mine, theirs = data(portal(h, "GET", path)), data(tracker(h, "GET", path))
        for answer in (mine, theirs):
            answer.pop("server_time", None)
        assert mine == theirs, path


def test_a_piece_names_the_version_it_was_cut_from(h):
    task_id, routine_id = start(h, auction=bulk(300, 1))
    piece = share_out(h, task_id, ana=(100, 0.3))["ana"]
    (relisted,) = back_in_auction(h, task_id, 200)
    ref = {"id": routine_id, "name": NAME, "number": 1}
    assert card_of(h, piece, "ana")["routine"] == ref
    assert auction(h, relisted, "ana")["routine"] == ref


def test_an_ordinary_auction_has_no_versions(h):
    shown = auction(h, publish_new(h)["id"])
    assert (shown["routine"], shown["my_versions"]) == (None, [])


# ---- one's own versions ------------------------------------------------------------------


@pytest.fixture()
def weekly(h):
    """1: "visible" and "ana" for 4,327 points. 2: "ben" for 5,119. 3: "visible", for 7,717.
    4 is open."""
    first, routine_id = start(h, auction=wide())
    add_person(h, "ana", name="Zephyrina Quillfeather")
    add_person(h, "ben", name="Barnaby Oxtail")
    add_person(h, "cara")
    bid_and_win(h, first, "visible", visible=4327)
    share(h, first, "ana", 30)
    do_work(h, first, "visible")
    dated(h, first, awarded="2031-01-02 08:00", posted="2031-01-12 20:00")
    second = again(h, routine_id, 2, auction=wide())
    bid_and_win(h, second, "ben", ben=5119)
    do_work(h, second, "ben")
    dated(h, second, awarded="2031-02-01 08:00", posted="2031-02-03 08:00")
    third = given(h, points=7717, next_version=follows(routine_id, 3))["id"]
    do_work(h, third, "visible")
    dated(h, third, awarded="2031-03-01 08:00", posted="2031-03-04 08:00")
    return again(h, routine_id, 4, auction=wide())


def test_a_bidder_reads_their_own_earlier_versions_newest_first(h, weekly):
    third, first = own(h, weekly, "visible")
    assert set(third) == set(first) == OWN_KEYS
    assert (third["number"], third["points"], third["units"], third["days"]) == (
        3, 7717, None, 3,
    )  # fmt: skip
    assert moment(third["accepted_at"]) == at("2031-03-04 08:00")
    # 70% of 4,327: a helper has the other 30%.
    assert (first["number"], first["points"], first["units"], first["days"]) == (
        1, 3028.9, None, 10.5,
    )  # fmt: skip
    # Whoever helped was paid too, and reads their own part.
    (helped,) = own(h, weekly, "ana")
    assert (helped["number"], helped["points"]) == (1, 1298.1)
    (bens,) = own(h, weekly, "ben")
    assert (bens["number"], bens["points"]) == (2, 5119)
    assert own(h, weekly, "cara") == []


def test_nothing_tells_what_others_did_or_got(h, weekly):
    amounts = {
        "visible": [3028.9, 7717], "ana": [1298.1], "ben": [5119], "cara": [],
    }  # fmt: skip
    # Version 1, versions 1 and 3, and all three together.
    whole = [4327, 12044, 17163]
    names = {"ana": "Zephyrina Quillfeather", "ben": "Barnaby Oxtail"}
    for reader in amounts:
        for side in (portal, tracker):
            for path in ("/auctions", f"/auctions/{weekly}"):
                answer = data(side(h, "GET", path, key=reader))
                for owner, theirs in amounts.items():
                    if owner == reader:
                        continue
                    assert numbers_in(answer, theirs) == set(), (reader, path, owner)
                    assert person_id(h, owner) not in everything(answer), (reader, path, owner)
                    if owner in names:
                        assert names[owner] not in everything(answer), (reader, path, owner)
                # 4,327 is also what "visible" bid, and the list of auctions keeps one's own bids.
                own_bid = {4327} if (reader, path) == ("visible", "/auctions") else set()
                assert numbers_in(answer, whole) == own_bid, (reader, path)


def test_only_paid_work_is_a_version_of_ones_own(h):
    """Held, handed in, archived, and work that went to someone else."""
    add_person(h, "ana")
    first = given(h, new_routine=NAME)
    routine_id = first["routine"]["id"]
    given(h, next_version=follows(routine_id, 2))
    data(hand_in(h, given(h, next_version=follows(routine_id, 3))["id"]))
    archive(h, first["id"])
    lost = given(h, points=20, next_version=follows(routine_id, 4))["id"]
    share(h, lost, "ana", 30)
    data(set_shares(h, lost, {}))  # she left before it was accepted
    do_work(h, lost, "visible")
    fifth = again(h, routine_id, 5)
    assert own(h, fifth, "ana") == []
    assert [row["number"] for row in own(h, fifth, "visible")] == [4]


def test_ones_own_units_and_points_of_a_quantity(h):
    task_id, routine_id = start(h, auction=bulk(300, 1))
    pieces = share_out(h, task_id, ana=(100, 0.3), ben=(200, 0.5))
    for key, piece in pieces.items():
        do_work(h, piece, key)
    second = again(h, routine_id, 2, auction=bulk(300, 1))
    for key, units, points in (("ana", 100, 30), ("ben", 200, 100)):
        (mine,) = own(h, second, key)
        assert (mine["number"], mine["units"], mine["points"]) == (1, units, points)


def test_two_pieces_of_one_version_are_one_line(h):
    task_id, routine_id = start(h, auction=bulk(300, 1))
    pieces = [share_out(h, task_id, ana=(100, 0.3))["ana"]]
    (relisted,) = back_in_auction(h, task_id, 200)
    pieces.append(share_out(h, relisted, ana=(200, 0.4))["ana"])
    for piece in pieces:
        do_work(h, piece, "ana")
    (mine,) = own(h, again(h, routine_id, 2), "ana")
    assert (mine["number"], mine["units"], mine["points"]) == (1, 300, 110)  # 30 + 80


def test_versions_of_another_routine_are_not_listed(h):
    task = given(h, new_routine={"en": "Another", "ar": ""})
    do_work(h, task["id"], "visible")
    task_id, _routine_id = start(h)
    assert own(h, task_id, "visible") == []


def test_a_routine_opens_no_work_to_anyone(h, weekly):
    """Naming a version gives no right to the task behind it."""
    first = next(
        card["id"]
        for card in data(portal(h, "GET", "/work"))["cards"]
        if card["routine"]["number"] == 1
    )
    refused(portal(h, "GET", f"/tasks/{first}", key="ben"), "TASK_NOT_FOUND", 404)
    refused(portal(h, "GET", f"/tasks/{first}", key="cara"), "TASK_NOT_FOUND", 404)
