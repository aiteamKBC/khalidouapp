"""Spec 023 M4: what nobody took (contract-m4.md): back in auction, to a person, or dropped.

"photos" is the owner's scenario after the award: 600 of 1,000 given out and 400 left. "ana", "ben"
and "cara" won, "dan" lost and "eve" withdrew. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest

from auction_world import (
    UNIT,
    add_person,
    auction,
    auctions,
    award,
    award_parts,
    award_row,
    award_units,
    bid_parts_of,
    bid_units,
    bids,
    bulk,
    cancel,
    close,
    comparison,
    cut_from,
    entry,
    held_by,
    link_account,
    lot_of,
    lot_row,
    moment,
    nobody,
    on_board,
    part,
    part_ids,
    person_id,
    publish_new,
    refused,
    rest,
    rounds,
    said,
    send_bid,
    set_status,
    split,
    task_of,
    task_row,
    told,
    withdraw,
)
from test_auction_tasks import dash, h, new, portal, rows, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionHouse, AuctionInvite, AuctionPart, TaskBidReader

RANGE = {"min_points": 0.3, "max_points": 0.6}
WANTED = {"ana": (100, 0.3), "ben": (300, 0.35), "cara": (200, 0.4)}


@pytest.fixture()
def photos(h):
    task_id = publish_new(h, "Photos", auction=bulk(1000, 50, 300))["id"]
    for key, (units, price) in {**WANTED, "dan": (100, 0.45), "eve": (100, 0.3)}.items():
        add_person(h, key)
        data(bid_units(h, task_id, key, units, price))
    data(withdraw(h, task_id, "eve"))
    close(h, task_id)
    data(award_units(h, task_id, *((key, units) for key, (units, _price) in WANTED.items())))
    return task_id


@pytest.fixture()
def site(h):
    """Header given to "ana" for 20 points; Footer and Pages had no bid."""
    add_person(h, "ana")
    pages = part("Pages", deadline="2031-01-05")
    auction_terms = split(part("Header"), part("Footer"), pages)
    task_id = publish_new(h, "Site", deadline="2031-01-10", auction=auction_terms)["id"]
    data(bid_parts_of(h, task_id, "ana", {"Header": 20}))
    close(h, task_id)
    data(award_parts(h, task_id, {"Header": "ana"}))
    return task_id


def lots_of(h, task_id):
    """The lots cut from this task and still bulk tasks, largest first."""
    found = [one for one in cut_from(h, task_id) if lot_row(h, one).kind == "bulk"]
    return sorted(found, key=lambda one: -lot_row(h, one).units)


def piece_for(h, task_id, title):
    wanted = part_ids(h, task_id)[title]
    (found,) = [one for one in cut_from(h, task_id) if str(lot_row(h, one).part_id) == wanted]
    return found


# ---- units back in auction -------------------------------------------------------------


def test_what_is_left_goes_back_as_smaller_lots(h, photos):
    shown = data(rest(h, photos, "relist", left=400, lot_size=150, **RANGE))
    assert (shown["lot"]["left"], shown["can"]["rest"]) == (0, False)
    waiting = [piece for piece in shown["lot"]["pieces"] if piece["state"] == "auction"]
    assert sorted(piece["units"] for piece in waiting) == [100, 150, 150]
    assert all((piece["person"], piece["points"]) == (None, None) for piece in waiting)

    lots = lots_of(h, photos)
    assert [lot_row(h, one).units for one in lots] == [150, 150, 100]
    for one in lots:
        (row,) = rounds(h, one)
        units = lot_row(h, one).units
        # The quantities of the round before, never more than the lot holds.
        assert (row.kind, row.state, row.units, row.least_units, row.most_units) == (
            "bulk", "open", units, 50, units,
        )  # fmt: skip
        assert (row.min_points, row.max_points) == (Decimal("0.30"), Decimal("0.60"))
    task = task_of(h, lots[0])
    assert (task["title"], task["meaning"], task["holder"]) == ("Photos", "auction", None)
    assert task["lot"] == {
        "kind": "bulk", "units": 150, "unit": UNIT, "left": 150, "parts": None,
        "from": {"task_id": photos, "title": "Photos", "n": None, "of": None, "units": 1000},
    }  # fmt: skip
    # The task itself is settled: three pieces of work and three lots carry it.
    assert lot_row(h, photos).settled_at is not None
    assert set(on_board(h)) == set(cut_from(h, photos)) and len(on_board(h)) == 6


def test_the_least_is_never_more_than_a_small_lot(h, photos):
    data(rest(h, photos, "relist", left=400, lot_size=190, **RANGE))
    last = lots_of(h, photos)[-1]
    (row,) = rounds(h, last)
    assert (row.units, row.least_units, row.most_units) == (20, 20, 20)


def test_without_a_size_it_is_one_lot(h, photos):
    data(rest(h, photos, "relist", left=400, length_hours=5, **RANGE))
    (one,) = lots_of(h, photos)
    (row,) = rounds(h, one)
    assert (row.units, row.most_units) == (400, 300)
    assert moment(row.closes_at) - moment(row.opens_at) == timedelta(hours=5)


@pytest.mark.parametrize("key", ["ana", "dan", "eve"])
def test_whoever_won_lost_or_withdrew_may_bid_on_the_new_lots(h, photos, key):
    data(rest(h, photos, "relist", left=400, lot_size=200, **RANGE))
    listed = {item["task_id"] for item in auctions(h, key)["open"]}
    lots = lots_of(h, photos)
    assert set(lots) <= listed
    for one in lots:  # each lot is an auction of its own
        data(bid_units(h, one, key, 100, 0.3))
    page = auction(h, lots[0], key)
    assert (page["units"], page["bidder_count"], page["my_bid"]["state"]) == (200, 1, "sent")


def test_the_new_lots_are_awarded_like_any_other(h, photos):
    data(rest(h, photos, "relist", left=400, **RANGE))
    (one,) = lots_of(h, photos)
    data(bid_units(h, one, "dan", 300, 0.55))
    close(h, one)
    shown = data(award_units(h, one, ("dan", 300)))
    assert (shown["lot"]["left"], shown["can"]["rest"]) == (100, True)
    (piece,) = cut_from(h, one)
    assert (held_by(h, piece), award_row(h, piece).agreed_points) == ("dan", Decimal(165))
    assert task_of(h, piece)["lot"]["from"]["units"] == 400


def test_one_notice_for_all_the_lots(h, photos):
    before = told(h, "house_auction_opened")  # published before the others joined
    data(rest(h, photos, "relist", left=400, lot_size=100, **RANGE))
    after = told(h, "house_auction_opened")
    assert before == ["visible"]
    assert after == ["ana", "ben", "cara", "dan", "eve", "visible", "visible"]
    (message,) = said(h, "house_auction_opened", "dan")
    assert "4" in message and "100" in message


def test_at_most_fifty_lots_at_once(h, photos):
    refused(rest(h, photos, "relist", left=400, lot_size=7, **RANGE), "TOO_MANY_LOTS", 422)
    assert lots_of(h, photos) == [] and lot_of(h, photos)["left"] == 400
    data(rest(h, photos, "relist", left=400, lot_size=8, **RANGE))
    assert len(lots_of(h, photos)) == 50


def test_a_new_range_follows_the_rules_of_the_house(h, photos):
    details = refused(rest(h, photos, "relist", left=400, max_points=0.5), "FIELD_REQUIRED", 422)
    assert details["field"] == "min_points"
    refused(
        rest(h, photos, "relist", left=400, min_points=0.3, max_points=5000), "POINTS_TOO_LARGE", 422
    )
    for wrong in (
        {"left": 400, "lot_size": 401, **RANGE},
        {"left": 400, "min_points": 0.5, "max_points": 0.3},
        {**RANGE},
        {"left": 400, "part_id": nobody(), **RANGE},
    ):
        assert rest(h, photos, "relist", **wrong).status_code == 422, wrong
    assert lots_of(h, photos) == []


def test_the_audience_and_the_fixed_deadline_follow_the_round_before(h):
    add_person(h, "ana")
    chosen = {"audience": "people", "employee_ids": [person_id(h, "ana")], "negotiable": False}
    task_id = publish_new(h, deadline="2031-01-10", auction=bulk(**chosen))["id"]
    cancel(h, task_id)
    data(rest(h, task_id, "relist", left=1000, **RANGE))
    (one,) = lots_of(h, task_id)
    (row,) = rounds(h, one)
    assert (row.audience, row.negotiable) == ("people", False)
    (invite,) = rows(h, AuctionInvite, AuctionInvite.auction_id == row.id)
    assert str(invite.employee_id) == person_id(h, "ana")
    assert auction(h, one, "ana")["units"] == 1000
    refused(portal(h, "GET", f"/auctions/{one}"), "AUCTION_NOT_FOUND", 404)


# ---- a part back in auction ------------------------------------------------------------


def test_a_part_goes_back_as_an_ordinary_task(h, site):
    pages = part_ids(h, site)["Pages"]
    shown = data(rest(h, site, "relist", part_id=pages, min_points=40, max_points=90))
    assert (shown["lot"]["left"], shown["can"]["rest"]) == (1, True)
    assert [one["decided"] for one in shown["lot"]["parts"]] == ["given", None, "auction"]
    piece = piece_for(h, site, "Pages")
    task = task_of(h, piece)
    assert (task["title"], task["deadline"], task["lot"]["kind"], task["lot"]["from"]["n"]) == (
        "Pages", "2031-01-05", "single", 3,
    )  # fmt: skip
    (row,) = rounds(h, piece)
    assert (row.kind, row.min_points, row.max_points) == ("single", 40, 90)
    page = auction(h, piece, "ana")
    assert (page["kind"], page["units"], page["parts"]) == ("single", None, [])
    refused(send_bid(h, piece, "ana", 39), "BID_TOO_LOW", 422)
    data(send_bid(h, piece, "ana", 45))
    close(h, piece)
    assert data(award(h, piece, "ana"))["points"] == 45


# ---- straight to a person --------------------------------------------------------------


def test_units_are_given_to_a_person_for_any_price(h, photos):
    """Under the least and above the highest price of the auction: a manager is not bound."""
    body = {"left": 400, "employee_id": person_id(h, "dan"), "units": 10, "unit_points": 1.25}
    shown = data(rest(h, photos, "assign", **body))
    assert (shown["lot"]["left"], shown["can"]["rest"]) == (390, True)
    (piece,) = [one for one in cut_from(h, photos) if held_by(h, one) == "dan"]
    row = award_row(h, piece)
    assert (row.source, row.agreed_points, row.bid_id) == ("direct", Decimal("12.5"), None)
    task = task_of(h, piece)
    assert (task["meaning"], task["lot"]["kind"], task["lot"]["units"]) == ("held", "single", 10)
    assert told(h, "house_assigned") == ["dan"]
    # The same press again would give ten more.
    refused(rest(h, photos, "assign", **body), "REST_CHANGED", 409)
    assert lot_of(h, photos)["left"] == 390


def test_a_part_is_given_to_a_person(h, site):
    footer = part_ids(h, site)["Footer"]
    body = {"part_id": footer, "employee_id": person_id(h, "visible")}
    refused(rest(h, site, "assign", points=10.5, **body), "POINTS_PRECISION", 422)
    shown = data(rest(h, site, "assign", points=500, **body))
    assert [one["decided"] for one in shown["lot"]["parts"]] == ["given", "given", None]
    piece = piece_for(h, site, "Footer")
    assert (held_by(h, piece), award_row(h, piece).agreed_points) == ("visible", 500)
    refused(rest(h, site, "assign", points=500, **body), "REST_CHANGED", 409)


def test_giving_to_a_person_keeps_the_rules_of_assigning(h, photos):
    def send(key="dan", units=10, price: float = 1, **more):
        body = {"employee_id": person_id(h, key), "units": units, "unit_points": price}
        return rest(h, photos, "assign", left=400, **body, **more)

    before = cut_from(h, photos)
    assert send("hidden").json()["error"]["code"] == "NOT_IN_HOUSE"
    assert send(units=401).status_code == 422
    assert send(units=0).status_code == 422
    rule(h, "work.max_open_tasks", 1)
    refused(send("ana"), "LIMIT_REASON_REQUIRED", 409)
    rule(h, "work.limit_action", "block")
    refused(send("ana", over_limit_reason="Invented"), "OPEN_TASK_LIMIT", 409)
    rule(h, "assignment.direct", False)
    refused(send(), "DIRECT_ASSIGNMENT_OFF", 409)
    assert lot_of(h, photos)["rules"]["assign"] is False
    assert cut_from(h, photos) == before


def test_the_reason_for_a_full_person_is_kept(h, photos):
    rule(h, "work.max_open_tasks", 1)
    body = {"employee_id": person_id(h, "ana"), "units": 400, "unit_points": 0.3}
    data(rest(h, photos, "assign", left=400, over_limit_reason="Invented limit", **body))
    kept = [
        award_row(h, one).over_limit_reason for one in cut_from(h, photos) if held_by(h, one) == "ana"
    ]
    assert sorted(kept, key=str) == ["Invented limit", None]


def test_a_total_over_a_million_is_refused(h):
    task_id = publish_new(h, auction=bulk(100_000, 1))["id"]
    cancel(h, task_id)
    body = {"left": 100_000, "employee_id": person_id(h, "visible"), "units": 100_000}
    assert rest(h, task_id, "assign", unit_points=10.01, **body).status_code == 422
    assert cut_from(h, task_id) == []
    data(rest(h, task_id, "assign", unit_points=10, **body))


# ---- no longer needed ------------------------------------------------------------------


def test_dropped_units_settle_the_task(h, photos):
    shown = data(rest(h, photos, "drop", left=400))
    assert (shown["lot"]["left"], shown["lot"]["dropped_units"], shown["can"]["rest"]) == (
        0, 400, False,
    )  # fmt: skip
    assert lot_row(h, photos).settled_at is not None
    assert photos not in on_board(h)
    assert task_row(h, photos).status == "active"  # the pieces go on


def test_parts_are_dropped_one_by_one(h, site):
    ids = part_ids(h, site)
    shown = data(rest(h, site, "drop", part_id=ids["Footer"]))
    assert [one["decided"] for one in shown["lot"]["parts"]] == ["given", "dropped", None]
    assert lot_row(h, site).settled_at is None
    refused(rest(h, site, "drop", part_id=ids["Footer"]), "REST_CHANGED", 409)
    data(rest(h, site, "drop", part_id=ids["Pages"]))
    assert lot_row(h, site).settled_at is not None
    assert sum(row.dropped_at is not None for row in rows(h, AuctionPart)) == 2


@pytest.mark.parametrize("kind", ["bulk", "split"])
def test_when_nothing_was_ever_given_out_dropping_all_archives_the_task(h, kind):
    task_id = publish_new(h, auction=bulk() if kind == "bulk" else split())["id"]
    cancel(h, task_id)
    if kind == "bulk":
        data(rest(h, task_id, "drop", left=1000))
    else:
        for part_id in part_ids(h, task_id).values():
            assert task_row(h, task_id).status == "active"
            data(rest(h, task_id, "drop", part_id=part_id))
    assert task_row(h, task_id).status == "archived"
    assert on_board(h) == {}


# ---- never twice -----------------------------------------------------------------------


def test_two_managers_never_hand_out_the_same_units(h, photos):
    """Both opened the page while 400 were left."""
    to_dan = {"employee_id": person_id(h, "dan"), "units": 400, "unit_points": 0.3}
    data(rest(h, photos, "assign", left=400, **to_dan))
    before = cut_from(h, photos)
    for action, body in (
        ("assign", to_dan), ("relist", RANGE), ("relist", {**RANGE, "lot_size": 100}), ("drop", {}),
    ):  # fmt: skip
        response = rest(h, photos, action, "hr", left=400, **body)
        assert 400 <= response.status_code < 500, response.text
    assert cut_from(h, photos) == before
    assert sum(lot_row(h, one).units for one in before) == 1000


@pytest.mark.parametrize("left", [399, 401, 1000])
def test_the_number_on_the_screen_must_still_be_right(h, photos, left):
    to_dan = {"employee_id": person_id(h, "dan"), "units": 1, "unit_points": 0.3}
    for action, body in (("relist", RANGE), ("assign", to_dan), ("drop", {})):
        refused(rest(h, photos, action, left=left, **body), "REST_CHANGED", 409)
    assert lot_of(h, photos)["left"] == 400


def test_two_managers_never_decide_about_the_same_part(h, site):
    ids = part_ids(h, site)
    give = {"employee_id": person_id(h, "visible"), "points": 20}
    data(rest(h, site, "relist", part_id=ids["Pages"], min_points=10, max_points=50))
    before = cut_from(h, site)
    for part_id in (ids["Header"], ids["Pages"], nobody()):  # given, in auction, unknown
        for action, body in (
            ("relist", {"min_points": 10, "max_points": 50}), ("assign", give), ("drop", {}),
        ):  # fmt: skip
            refused(rest(h, site, action, "hr", part_id=part_id, **body), "REST_CHANGED", 409)
    assert cut_from(h, site) == before


# ---- when nothing can be decided -------------------------------------------------------


def attempts(h, task_id, left):
    to = {"employee_id": person_id(h, "visible"), "units": 1, "unit_points": 0.3}
    for action, body in (("relist", RANGE), ("assign", to), ("drop", {})):
        yield rest(h, task_id, action, left=left, **body)


def test_not_while_a_round_is_live(h):
    task_id = publish_new(h, auction=bulk())["id"]
    data(bid_units(h, task_id, "visible", 100, 0.3))
    assert comparison(h, task_id)["can"]["rest"] is False
    for response in attempts(h, task_id, 1000):
        refused(response, "AUCTION_LIVE", 409)
    close(h, task_id)  # still nobody has decided about the bids
    for response in attempts(h, task_id, 1000):
        refused(response, "AUCTION_LIVE", 409)
    cancel(h, task_id)
    assert comparison(h, task_id)["can"]["rest"] is True
    assert task_of(h, task_id)["can"]["rest"] is True


def test_not_in_an_archived_house(h, photos):
    with h.factory() as db:
        db.get(AuctionHouse, h.house).status = "archived"
        db.commit()
    for response in attempts(h, photos, 400):
        refused(response, "HOUSE_ARCHIVED", 409)


def test_not_for_a_task_won_whole_or_an_ordinary_one(h):
    whole = publish_new(h, auction=split())["id"]
    data(send_bid(h, whole, points=60))
    close(h, whole)
    data(award(h, whole, "visible"))
    footer = part_ids(h, whole)["Footer"]
    refused(rest(h, whole, "drop", part_id=footer), "TASK_HAS_HOLDER", 409)
    single = publish_new(h)["id"]
    cancel(h, single)
    for response in attempts(h, single, 1):
        assert 400 <= response.status_code < 500, response.text
    assert cut_from(h, whole) == cut_from(h, single) == []


def test_a_person_who_left_gets_nothing(h, photos):
    set_status(h, "dan")
    body = {"left": 400, "employee_id": person_id(h, "dan"), "units": 1, "unit_points": 0.3}
    assert rest(h, photos, "assign", **body).json()["error"]["code"] == "NOT_IN_HOUSE"


def test_the_records_name_units_and_no_price(h, photos):
    body = {"employee_id": person_id(h, "dan"), "units": 40, "unit_points": 1.75}
    data(rest(h, photos, "assign", left=400, **body))
    data(rest(h, photos, "relist", left=360, lot_size=180, min_points=0.31, max_points=0.62))
    assigned, relisted = entry(h, photos, "rest_assigned"), entry(h, photos, "rest_relisted")
    assert "40" in assigned and "1.75" not in assigned and "70" not in assigned
    assert "360" in relisted and "2" in relisted
    assert "0.31" not in relisted and "0.62" not in relisted


# ---- managers who may bid themselves ---------------------------------------------------


@pytest.fixture()
def boss(h):
    """"boss" runs the house with the account "lead" and may bid. "hr" is another manager. 100 of 300
    went to "ana"; ``award()`` was made by "hr", so "lead" has read nothing."""
    add_person(h, "ana")
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    rule(h, "auction.managers_may_bid", True)
    task_id = publish_new(h, auction=bulk(300, 1))["id"]
    data(bid_units(h, task_id, "ana", 100, 0.3))

    def give_out():
        data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "hr"))
        (bid,) = [
            row
            for row in data(dash(h, "GET", f"/tasks/{task_id}/bids", "hr"))["bids"]
            if row["person"]["id"] == person_id(h, "ana")
        ]
        picks = [{"bid_id": bid["id"], "units": 100}]
        data(dash(h, "POST", f"/tasks/{task_id}/award-units", "hr", json={"picks": picks}))

    def relist():
        data(rest(h, task_id, "relist", "hr", left=200, **RANGE))
        return lots_of(h, task_id)[0]

    return SimpleNamespace(task_id=task_id, award=give_out, relist=relist)


def read(h, task_id):
    return data(dash(h, "POST", f"/tasks/{task_id}/bids/read"))


def test_a_bidder_decides_nothing_about_the_rest(h, boss):
    data(bid_units(h, boss.task_id, "boss", 50, 0.4))
    boss.award()
    shown = comparison(h, boss.task_id)
    assert (shown["viewer"], shown["can"]["rest"]) == ("bidder", False)
    for response in attempts(h, boss.task_id, 200):
        refused(response, "OWN_BID", 409)
    assert len(cut_from(h, boss.task_id)) == 1


def test_a_manager_who_read_nothing_may_bid_on_the_new_lot(h, boss):
    boss.award()
    data(bid_units(h, boss.relist(), "boss", 50, 0.4))


def test_whoever_read_the_bids_never_bids_on_a_piece(h, boss):
    read(h, boss.task_id)
    boss.award()
    lot = boss.relist()
    refused(bid_units(h, lot, "boss", 50, 0.4), "BIDS_READ", 409)
    readers = rows(h, TaskBidReader, TaskBidReader.employee_id == h.employees["boss"].id)
    assert {str(row.task_id) for row in readers} == {boss.task_id, *cut_from(h, boss.task_id)}


def test_reading_the_bids_after_the_relist_counts_too(h, boss):
    """Otherwise the prices of the first round would help them in the second."""
    boss.award()
    lot = boss.relist()
    read(h, boss.task_id)
    refused(bid_units(h, lot, "boss", 50, 0.4), "BIDS_READ", 409)
    assert bids(h, lot) == []


def test_bids_managers_were_free_to_read_keep_them_out_of_the_new_lots(h):
    add_person(h, "ana")
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    task_id = publish_new(h, auction=bulk(300, 1))["id"]
    data(bid_units(h, task_id, "ana", 100, 0.3))
    cancel(h, task_id)
    rule(h, "auction.managers_may_bid", True)
    data(rest(h, task_id, "relist", left=300, **RANGE))
    (lot,) = lots_of(h, task_id)
    assert [row.managers_may_bid for row in rounds(h, lot)] == [False]
    assert 400 <= bid_units(h, lot, "boss", 50, 0.4).status_code < 500
    assert bids(h, lot) == []


def test_an_ordinary_task_is_untouched_by_all_this(h, photos):
    other = new(h, "Ordinary")
    data(rest(h, photos, "drop", left=400))
    task = task_of(h, other["id"])
    assert (task["lot"], task["parts"], task["can"]["rest"]) == (None, [], False)
    assert task["can"]["assign"] is True
