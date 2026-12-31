"""Spec 023 M4: bids on a quantity, on parts and on the whole are as sealed as any other.

The walk of ``test_auction_sealed`` over every employee route, for a bulk and a split task, before,
during and after the award and once the rest is back in auction. Besides everything of someone
else's bid, no answer may hold how many units are left or that a part got no bid.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import re
from types import SimpleNamespace

import pytest

from auction_world import (
    add_person,
    auction,
    award_parts,
    award_units,
    bid_of,
    bid_parts_of,
    bid_units,
    bulk,
    close,
    comparison,
    cut_from,
    everything,
    held_by,
    link_account,
    nobody,
    part,
    part_ids,
    person_id,
    publish_new,
    refused,
    rest,
    rows,
    rule,
    send_bid,
    split,
    told,
)
from test_auction_sealed import CHOICE, SIDES, assert_sealed, body_of, leaks, leaves, walk
from test_auction_tasks import dash, h  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import TaskNotification

# Values unlike anything else in the world of the test.
PEOPLE = {
    "ana": ("Zephyrina Quillfeather", "2033-04-17"),
    "ben": ("Barnaby Oxtail", "2034-09-23"),
    "cara": ("Clementine Larkspur", "2035-11-08"),
}
# Units and the points for one; then parts, or the whole.
QUANTITIES = {"ana": (4337, 0.37), "ben": (2963, 0.41), "cara": (1789, 0.47)}
PRICES = {"ana": {"Header": 4327, "Footer": 5119}, "ben": {"Header": 4813}, "cara": 17203}
UNITS, LEFT = 10007, 10007 - 4337 - 2963  # 2707
# What only a manager's answer has.
MANAGERS_ONLY = {"decided", "pieces", "dropped_units", "room", "lowest", "bids", "invited_count"}


def secret_of(h, key):
    """What this person writes in the bid besides its price."""
    name, date = PEOPLE[key]
    return {
        "name": name,
        "date": date,
        "proposal": f"{key.upper()}-PROPOSAL walnut lantern",
        "link": f"https://{key}-link.invalid/portfolio",
        "reason": f"{key.upper()}-REASON copper harbour",
        "file": f"{key}-plan.txt",
        "content": f"{key.upper()}-FILE-CONTENT".encode(),
        "person_id": person_id(h, key),
    }


def written(secret):
    return {
        "proposal": secret["proposal"], "link": secret["link"], "deadline_reason": secret["reason"],
        "files": [(secret["file"], secret["content"], "text/plain")],
    }  # fmt: skip


@pytest.fixture(params=["bulk", "split"])
def world(h, request):
    """Three bidders; "watcher" may bid and has not; "hidden" is outside the audience."""
    kind = request.param
    for key, (name, _date) in PEOPLE.items():
        add_person(h, key, name=name)
    add_person(h, "watcher")
    wide = {"min_points": 10, "max_points": 90000}
    parts = [part(title, **wide) for title in ("Header", "Footer", "Pages")]
    task = publish_new(
        h, "Sealed lot", deadline="2031-01-10", checklist=["Step"],
        auction=bulk(UNITS, 50) if kind == "bulk" else split(*parts),
        files=[("brief.txt", b"invented brief", "text/plain")],
    )  # fmt: skip
    task_id, secrets, numbers = task["id"], {}, {}
    for key in PEOPLE:
        secret = secret_of(h, key)
        words, date = written(secret), secret["date"]
        if kind == "bulk":
            units, price = QUANTITIES[key]
            sent = bid_units(h, task_id, key, units, price, proposed_deadline=date, **words)
            numbers[key] = [units, price]
        elif isinstance(PRICES[key], dict):
            dates = dict.fromkeys(PRICES[key], date)
            sent = bid_parts_of(h, task_id, key, PRICES[key], dates=dates, **words)
            numbers[key] = list(PRICES[key].values())
        else:
            sent = send_bid(h, task_id, key, PRICES[key], proposed_deadline=date, **words)
            numbers[key] = []
        own = data(sent)["bid"]
        secrets[key] = {
            **secret, "points": own["points"], "bid_id": bid_of(h, task_id, key)["id"],
            "file_id": own["files"][0]["id"],
        }  # fmt: skip
    return SimpleNamespace(
        h=h, kind=kind, task_id=task_id, secrets=secrets, numbers=numbers,
        item_id=task["checklist_items"][0]["id"], brief_id=task["attachments"][0]["id"],
        devices={},
    )  # fmt: skip


def close_round(world):
    close(world.h, world.task_id)


def give_out(world):
    """Bulk: ana and ben win and 2,707 are left. Split: ben gets Header although ana asked for
    less, ana gets Footer, and Pages had no bid."""
    close_round(world)
    if world.kind == "bulk":
        data(award_units(world.h, world.task_id, ("ana", 4337), ("ben", 2963)))
    else:
        winners = {"Header": "ben", "Footer": "ana"}
        data(award_parts(world.h, world.task_id, winners, choice_reason=CHOICE))


def put_back(world):
    """The rest is in auction again. The lots are of 1,000, so 2,707 is still a secret."""
    give_out(world)
    if world.kind == "bulk":
        body = {"left": LEFT, "lot_size": 1000, "min_points": 0.3, "max_points": 0.5}
    else:
        pages = part_ids(world.h, world.task_id)["Pages"]
        body = {"part_id": pages, "min_points": 10, "max_points": 90000}
    data(rest(world.h, world.task_id, "relist", **body))


PHASES = {
    "open": lambda _world: None,
    "closed": close_round,
    "awarded": give_out,
    "back in auction": put_back,
}


# ---- what counts as a leak -------------------------------------------------------------


def numbers_in(answer, numbers):
    """Which of these numbers appear in a decoded answer, alone or inside a text."""
    spelled = {
        # Escaped, or 45.08 would be found in the time 10:45:08.
        number: re.compile(
            rf"(?<![0-9A-Za-z.-])({re.escape(str(number))}|{re.escape(f'{number:,}')})(?![0-9A-Za-z])"
        )
        for number in numbers
    }
    found = set()
    for leaf in leaves(answer):
        for number, pattern in spelled.items():
            if isinstance(leaf, str):
                if pattern.search(leaf):
                    found.add(number)
            elif not isinstance(leaf, bool) and leaf == number:
                found.add(number)
    return found


def fields(value):
    """Every (name, value) at any depth."""
    if isinstance(value, dict):
        for name, inner in value.items():
            yield name, inner
            yield from fields(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from fields(inner)


def check(world, response, viewer, where):
    assert_sealed(world, response, viewer, where)
    answer = body_of(response)
    for owner, numbers in world.numbers.items():
        if owner != viewer:
            assert numbers_in(answer, numbers) == set(), (viewer, where, owner)
    if world.kind == "bulk":
        assert numbers_in(answer, [LEFT]) == set(), (viewer, where)
    for name, value in fields(answer):
        if name == "bids" and "/statistics" in where[1]:
            # How many bids this person sent themselves, never the bids.
            assert value is None or type(value) is int, (viewer, where)
            continue
        assert name not in MANAGERS_ONLY, (viewer, where, name)
        assert name != "left" or value is None, (viewer, where)


def about(world, task_id):
    """The same world, looking at another task of it."""
    return SimpleNamespace(**{**vars(world), "task_id": task_id})


# ---- employees -------------------------------------------------------------------------


@pytest.mark.parametrize("phase", PHASES)
@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("viewer", ["ana", "ben", "cara", "watcher", "hidden"])
def test_nobody_reads_anything_of_another_bid(world, phase, side, viewer):
    PHASES[phase](world)
    pieces = cut_from(world.h, world.task_id)
    holders = {piece: held_by(world.h, piece) for piece in pieces}
    ended = walk(world, side, viewer, check)

    # The walk must really open what this person may open, or it proves nothing.
    bidder = viewer in world.secrets
    may_open = bidder or (phase == "open" and viewer == "watcher")
    assert ended["GET", f"/auctions/{world.task_id}"] == (200 if may_open else 404)
    assert ended["GET", f"/tasks/{world.task_id}"] == 404  # nobody holds it whole
    for owner, secret in world.secrets.items():
        file = ended["GET", f"/auctions/{world.task_id}/bid/files/{secret['file_id']}"]
        assert file == (200 if owner == viewer else 404), owner

    assert bool(pieces) == (phase in ("awarded", "back in auction"))
    for piece in pieces:
        ended = walk(about(world, piece), side, viewer, check)
        assert ended["GET", f"/tasks/{piece}"] == (200 if holders[piece] == viewer else 404)
        if holders[piece] is None:  # a new auction, open to everyone in the house
            page = ended["GET", f"/auctions/{piece}"]
            assert page == (404 if viewer == "hidden" else 200)


def test_the_check_finds_what_it_looks_for(world):
    """If this fails, the test above passes for the wrong reason."""
    give_out(world)
    shown = comparison(world.h, world.task_id)
    for owner, numbers in world.numbers.items():
        assert numbers_in(shown, numbers) == set(numbers), owner
        assert {"name", "points", "proposal", "date", "person_id"} <= leaks(
            shown, world.secrets[owner]
        )
    assert numbers_in({"note": "2,707 left"}, [LEFT]) == {LEFT}
    names = dict(fields(shown))
    assert {"pieces", "room", "left"} <= set(names)
    # A bidder does read their own.
    own = auction(world.h, world.task_id, "ana")
    assert numbers_in(own, world.numbers["ana"]) == set(world.numbers["ana"])


def test_the_page_of_the_task_never_tells_what_was_given_out(world):
    """Units and parts read the same before and after: neither what is left nor what had no bid."""
    fixed = ("kind", "units", "unit", "parts", "part_count", "min_points", "max_points", "deadline")

    def page(key):
        shown = auction(world.h, world.task_id, key)
        return {name: shown[name] for name in fixed}

    before = page("cara")
    assert before == page("ana") == page("watcher")
    put_back(world)
    assert before == page("ana") == page("cara")


def test_a_loser_and_a_winner_learn_only_their_own_result(world):
    give_out(world)
    results = {key: auction(world.h, world.task_id, key)["bid"] for key in PEOPLE}
    assert {key: bid["state"] for key, bid in results.items()} == {
        "ana": "won", "ben": "won", "cara": "lost",
    }  # fmt: skip
    if world.kind == "bulk":
        assert (results["ana"]["won_units"], results["ana"]["won_points"]) == (4337, 1604.69)
        assert (results["ben"]["won_units"], results["ben"]["won_points"]) == (2963, 1214.83)
    else:
        assert (results["ana"]["won_points"], results["ben"]["won_points"]) == (5119, 4813)
        # That ana lost Header is hers to know; who has it is not.
        assert [line["won"] for line in results["ana"]["parts"]] == [False, True]
    assert (results["cara"]["won_units"], results["cara"]["won_points"]) == (None, None)


def test_no_notice_tells_another_persons_result(world):
    put_back(world)
    assert told(world.h, "house_bid_won") == ["ana", "ben"]
    people = {world.h.employees[key].id: key for key in PEOPLE}
    sent = [row for row in rows(world.h, TaskNotification) if row.employee_id is not None]
    assert sent
    for row in sent:
        words = [row.title, row.message, row.title_ar, row.message_ar]
        reader = people.get(row.employee_id)
        for owner in PEOPLE:
            if owner != reader:
                assert numbers_in(words, world.numbers[owner]) == set(), row.message
                assert leaks(words, world.secrets[owner]) == set(), row.message
        assert numbers_in(words, [LEFT]) == set()


# ---- managers who bid or may bid -------------------------------------------------------


@pytest.fixture(params=["bulk", "split"])
def managed(h, request):
    """"boss" runs the house with the account "lead" and may bid. "ana" has bid; "hr" reads and
    awards. The answers are asked for by ``lead``."""
    add_person(h, "ana", name=PEOPLE["ana"][0])
    add_person(h, "boss")
    link_account(h, "lead", "boss")
    rule(h, "auction.managers_may_bid", True)
    wide = [part(title, max_points=90000) for title in ("Header", "Footer")]
    terms = bulk(UNITS, 50) if request.param == "bulk" else split(*wide)
    task_id = publish_new(h, auction=terms)["id"]

    def bid(key):
        if request.param == "bulk":
            return bid_units(h, task_id, key, *(QUANTITIES["ana"] if key == "ana" else (60, 0.31)))
        return bid_parts_of(h, task_id, key, {"Header": 4327 if key == "ana" else 5000})

    def give():
        data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "hr"))
        found = data(dash(h, "GET", f"/tasks/{task_id}/bids", "hr"))["bids"]
        (bid_id,) = [row["id"] for row in found if row["person"]["id"] == person_id(h, "ana")]
        if request.param == "bulk":
            action, pick = "award-units", {"bid_id": bid_id, "units": 4337}
        else:
            header = part_ids(h, task_id)["Header"]
            action, pick = "award-parts", {"bid_id": bid_id, "part_id": header}
        body = {"picks": [pick], "choice_reason": CHOICE}
        data(dash(h, "POST", f"/tasks/{task_id}/{action}", "hr", json=body))

    data(bid("ana"))
    prices = [0.37, 1604.69] if request.param == "bulk" else [4327]
    return SimpleNamespace(
        h=h, kind=request.param, task_id=task_id, bid=bid, award=give, prices=prices
    )


@pytest.mark.parametrize("bids_too", [False, True])
def test_the_comparison_stays_sealed_for_a_manager_who_may_bid(managed, bids_too):
    h, task_id = managed.h, managed.task_id
    if bids_too:
        data(managed.bid("boss"))
    viewer = "bidder" if bids_too else "may_bid"

    def look():
        shown = comparison(h, task_id)
        assert shown["viewer"] == viewer
        assert {bid["person"]["id"] for bid in shown["bids"]} == (
            {person_id(h, "boss")} if bids_too else set()
        )
        assert numbers_in(shown, managed.prices) == set()
        assert CHOICE not in everything(shown)
        return shown

    assert look()["lot"]["pieces"] == []
    managed.award()
    (piece,) = look()["lot"]["pieces"]
    # Who works on what is no secret inside the house; for how many points is.
    assert (piece["person"]["id"], piece["points"], piece["state"]) == (
        person_id(h, "ana"), None, "held",
    )  # fmt: skip
    (seen,) = data(dash(h, "GET", f"/tasks/{task_id}/bids", "hr"))["lot"]["pieces"]
    assert seen["points"] == (1604.69 if managed.kind == "bulk" else 4327)


def test_a_manager_who_may_bid_chooses_no_winner(managed):
    h, task_id = managed.h, managed.task_id
    data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "hr"))
    if managed.kind == "bulk":
        action, pick = "award-units", {"bid_id": nobody(), "units": 1}
    else:
        header = part_ids(h, task_id)["Header"]
        action, pick = "award-parts", {"bid_id": nobody(), "part_id": header}
    path = f"/tasks/{task_id}/{action}"
    refused(dash(h, "POST", path, json={"picks": [pick]}), "BIDS_SEALED", 409)


def test_a_bidder_chooses_no_winner(managed):
    h, task_id = managed.h, managed.task_id
    data(managed.bid("boss"))
    data(dash(h, "POST", f"/tasks/{task_id}/auction/close", "hr"))
    pick = {"bid_id": nobody()} | ({"units": 1} if managed.kind == "bulk" else {"part_id": nobody()})
    action = "award-units" if managed.kind == "bulk" else "award-parts"
    path = f"/tasks/{task_id}/{action}"
    refused(dash(h, "POST", path, json={"picks": [pick]}), "OWN_BID", 409)
