"""Spec 023 M5: a manager who may still bid does not see what earlier winners got (contract-m5.md,
"Earlier winners' points").

"boss" is an employee and, with the account "lead", a manager of a house that lets managers bid.
"admin hr" reads everything and decides. "ana" won, "ben" helps her. The amounts are unlike any other
number in the world of the tests. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from types import SimpleNamespace
from uuid import UUID

import pytest

from auction_routine_world import (
    NAME,
    again,
    back_in_auction,
    follows,
    given,
    routine,
    routines,
    start,
    statements,
    version,
    wide,
)
from auction_strike_world import ban
from auction_world import (
    accept,
    add_manager,
    add_person,
    answer_share,
    auction,
    award_row,
    bid_units,
    bulk,
    cut_from,
    give,
    hand_in,
    held_by,
    in_force,
    ledger,
    link_account,
    lot,
    offer,
    on_board,
    person_id,
    piece_of,
    publish_new,
    queue,
    refused,
    rest,
    review,
    run,
    said,
    send_bid,
    set_shares,
    set_status,
    task_of,
)
from test_auction_lot_sealed import numbers_in
from test_auction_sealed import body_of
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    portal,
    rows,
    rule,
    send_task,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AdminUser, TaskBidReader, TaskNotification
from app.services.auction_viewers import veiled

# 137 units for 0.47 each are 64.39. Ben's 30% is 19.317, cut to 19.31; ana keeps 45.08.
AGREED = [0.47, 64.39, 19.31, 45.08]
# With a bonus of 10%: 70.829, rounded to 70.83. Ben's 30% is 21.249, cut to 21.24; ana keeps 49.59.
POSTED = [70.83, 21.24, 49.59]
LEFT = 300 - 137
# Version 1 of a routine: ana's price, ben's losing one, and 30% of ana's for ben.
VERSION_ONE = [4327, 5119, 1298.1, 3028.9]
PLAN = ("ana-plan.txt", b"ANA-CONTENT", "text/plain")


# ---- the world -------------------------------------------------------------------------


@pytest.fixture()
def managers_bid(h):
    for key in ("ana", "ben", "boss"):
        add_person(h, key)
    link_account(h, "lead", "boss")
    rule(h, "auction.managers_may_bid", True)


def bids_seen_by_hr(h, task_id):
    return data(dash(h, "GET", f"/tasks/{task_id}/bids", "hr"))["bids"]


def bid_id_of(h, task_id, key):
    (found,) = [
        row["id"] for row in bids_seen_by_hr(h, task_id) if row["person"]["id"] == person_id(h, key)
    ]
    return found


def share_with_ben(h, task_id):
    data(offer(h, task_id, "ben", 30, by="ana"))
    data(answer_share(h, task_id, "ben"))


def partly_given(h, **changes):
    """300 units: 137 given to "ana" by "hr", who shares them with "ben"; 163 are nobody's."""
    top = publish_new(h, "Photos", auction=bulk(300, 1, **changes))["id"]
    data(bid_units(h, top, "ana", 137, 0.47, files=[PLAN]))
    data(run(h, top, "auction/close", "hr"))
    pick = {"bid_id": bid_id_of(h, top, "ana"), "units": 137}
    data(run(h, top, "award-units", "hr", picks=[pick]))
    piece = piece_of(h, top, "ana")
    share_with_ben(h, piece)
    return SimpleNamespace(top=top, piece=piece)


@pytest.fixture()
def photos(h, managers_bid):
    return partly_given(h)


def accepted(h, task_id, **bonus):
    data(hand_in(h, task_id, "ana"))
    data(accept(h, task_id, "admin hr", **bonus))


def win_single(h, task_id, **prices):
    """Everyone bids and "hr" gives it to "ana"."""
    for key, points in prices.items():
        data(send_bid(h, task_id, key, points, files=[PLAN]))
    data(run(h, task_id, "auction/close", "hr"))
    chosen = {"bid_id": bid_id_of(h, task_id, "ana"), "choice_reason": "Invented"}
    data(run(h, task_id, "award", "hr", **chosen))


@pytest.fixture()
def weekly(h, managers_bid):
    """Version 1 done by "ana", with "ben" helping; version 2 is open for bids."""
    first, routine_id = start(h, auction=wide())
    win_single(h, first, ana=4327, ben=5119)
    share_with_ben(h, first)
    accepted(h, first)
    assert not is_hidden(h, first)  # nothing of it is open
    return SimpleNamespace(
        first=first, id=routine_id, second=again(h, routine_id, 2, auction=wide())
    )


# ---- looking ---------------------------------------------------------------------------


def walk(h, actor, *task_ids, routine_id=None):
    """Every answer of the dashboard that could tell what the work cost, by path."""
    paths = ["", f"/{h.house}/board", f"/{h.house}/columns/c2?sort=points", f"/{h.house}/form", f"/{h.house}/routines", "/reviews"]
    for task_id in task_ids:
        paths += [f"/tasks/{task_id}", f"/tasks/{task_id}/bids", f"/reviews/{task_id}"]
    if routine_id:
        paths += [f"/routines/{routine_id}", f"/routines/{routine_id}/next"]
    found = {}
    for path in paths:
        response = dash(h, "GET", path, actor)
        assert response.status_code in {200, 404}, (path, response.text)
        found[path] = body_of(response)
    notices = h.client.get("/api/v1/notifications", headers=h.headers[actor])
    found["notifications"] = data(notices)
    return found


def seen(h, actor, numbers, *task_ids, routine_id=None):
    answers = walk(h, actor, *task_ids, routine_id=routine_id)
    return {path: found for path, answer in answers.items() if (found := numbers_in(answer, numbers))}


def is_hidden(h, task_id, actor="lead"):
    """The card and the task say the same, and only a hidden price is empty."""
    task = task_of(h, task_id, f"admin {actor}")
    assert (task["points"] is None) == task["points_hidden"]
    assert (task["shares"]["total"] is None) == task["points_hidden"]
    board = data(dash(h, "GET", f"/{h.house}/board", actor))["cards"]
    for card in board:
        if card["id"] == task_id:
            assert (card["points"], card["points_hidden"]) == (task["points"], task["points_hidden"])
    return task["points_hidden"]


# ---- what is left of a quantity --------------------------------------------------------


def held(_h, _photos):
    return AGREED


def handed_in(h, photos):
    data(hand_in(h, photos.piece, "ana"))
    return AGREED


def done(h, photos):
    accepted(h, photos.piece, bonus_percent=10, bonus_reason="Invented")
    return [*AGREED[:2], *POSTED]


@pytest.mark.parametrize("phase", [held, handed_in, done])
def test_no_answer_tells_what_the_winner_gets(h, photos, phase):
    amounts = phase(h, photos)
    assert seen(h, "lead", AGREED + POSTED, photos.top, photos.piece) == {}
    # Another manager reads every one of them, so the walk does look in the right places.
    found = seen(h, "hr", amounts, photos.top, photos.piece)
    assert set().union(*found.values()) == set(amounts)
    assert f"/tasks/{photos.piece}" in found and f"/{h.house}/board" in found


def test_the_card_and_the_task_say_that_the_points_are_hidden(h, photos):
    assert is_hidden(h, photos.piece) and not is_hidden(h, photos.piece, "hr")
    card, task = on_board(h)[photos.piece], task_of(h, photos.piece)
    # Who does the work, and in which parts, is no secret inside the house.
    assert card["holder"]["id"] == person_id(h, "ana")
    shares = task["shares"]
    assert (shares["owner"]["percent"], shares["owner"]["points"]) == (70, None)
    (line,) = shares["helpers"]
    assert (line["person"]["id"], line["now"]["percent"], line["now"]["points"]) == (
        person_id(h, "ben"), 30, None,
    )  # fmt: skip
    # An ordinary task beside it is not touched.
    assert not is_hidden(h, give(h, title="Other"))


def test_the_order_of_a_column_does_not_tell_a_hidden_price(h, photos):
    """Between 5 and 90 points it would say how much it is, whichever way the column is read."""
    small, large = give(h, title="Small", points=5), give(h, title="Large", points=90)

    def order(actor, *, descending):
        asked = f"/{h.house}/columns/c2?sort=points&descending={str(descending).lower()}"
        return [card["id"] for card in data(dash(h, "GET", asked, actor))["cards"]]

    assert order("lead", descending=False) == [small, large, photos.piece]
    assert order("lead", descending=True) == [large, small, photos.piece]
    # Whoever may read the price has it in its place.
    assert order("hr", descending=True).index(photos.piece) != 2 or (
        order("hr", descending=False).index(photos.piece) != 2
    )


def test_the_delivery_shows_that_it_was_accepted_and_no_amount(h, photos):
    done(h, photos)
    task = task_of(h, photos.piece)
    assert (task["meaning"], task["delivery"]["state"]) == ("done", "accepted")
    posted = task["delivery"]["posted"]
    assert posted["total"] is None
    assert [line["points"] for line in posted["payouts"]] == [None, None]


def test_the_history_keeps_its_entries_without_the_points(h, photos):
    body = {"employee_id": person_id(h, "ana"), "points": 7717, "reason": "Invented"}
    data(run(h, photos.piece, "assign", "hr", **body))
    done(h, photos)
    numbers = [*AGREED, 7717, 8488.7]  # 7717 with 10%
    mine = task_of(h, photos.piece)["activity"]
    assert numbers_in(mine, numbers) == set()
    theirs = task_of(h, photos.piece, "admin hr")["activity"]
    assert numbers_in(theirs, numbers) >= {7717, 8488.7}
    for action in ("points_changed", "accepted"):
        assert action in {row["action"] for row in mine}, action


def test_the_queue_names_the_work_and_hides_its_price(h, photos):
    data(hand_in(h, photos.piece, "ana"))
    shown = queue(h)
    (item,) = shown["items"]
    # Ambiguous: how a hidden figure of the queue looks. Empty, like everywhere else.
    assert (item["task_id"], item["points"], shown["points_pending"]) == (photos.piece, None, None)
    page = review(h, photos.piece)
    assert (page["points"], page["shares"]["total"]) == (None, None)
    assert queue(h, "admin hr")["points_pending"] == 64.39


def test_the_bids_and_their_files_stay_sealed(h, photos):
    shown = data(dash(h, "GET", f"/tasks/{photos.top}/bids"))
    assert (shown["viewer"], shown["bids"], shown["can"]["award"]) == ("may_bid", [], False)
    (piece,) = shown["lot"]["pieces"]
    assert (piece["person"]["id"], piece["units"], piece["points"]) == (
        person_id(h, "ana"), 137, None,
    )  # fmt: skip
    (bid,) = bids_seen_by_hr(h, photos.top)
    path = f"/tasks/{photos.top}/bids/{bid['id']}/files/{bid['files'][0]['id']}"
    refused(dash(h, "GET", path), "ATTACHMENT_NOT_FOUND", 404)
    assert dash(h, "GET", path, "hr").content == PLAN[1]


def test_no_notice_tells_the_points(h, managers_bid):
    """Account "empty" is a second manager, who may read everything."""
    add_manager(h, "empty")
    add_person(h, "cara")
    rule(h, "notifications.accepted", ["holder", "helpers", "managers"])
    rule(h, "notifications.assigned", ["holder", "managers"])
    rule(h, "notifications.result", ["entrants", "managers"])
    photos = partly_given(h)
    to_cara = {"employee_id": person_id(h, "cara"), "units": 23, "unit_points": 1.37}
    data(rest(h, photos.top, "assign", "hr", left=LEFT, **to_cara))  # 31.51 points
    done(h, photos)

    numbers = [*AGREED, *POSTED, 1.37, 31.51]
    mine = [
        [row.title, row.message, row.title_ar, row.message_ar]
        for row in rows(h, TaskNotification, TaskNotification.admin_user_id == h.admins["lead"].id)
    ]
    assert numbers_in(mine, numbers) == set()
    for kind, amount in (("house_work_accepted", 70.83), ("house_assigned", 31.51)):
        assert len(said(h, kind, "admin lead")) == 1, kind  # told, without the figure
        assert numbers_in(said(h, kind, "admin empty"), [amount]) == {amount}, kind


# ---- when it ends ----------------------------------------------------------------------


def test_it_ends_when_they_bid(h, photos):
    first, other = back_in_auction(h, photos.top, LEFT, "hr", lot_size=100)
    assert is_hidden(h, photos.piece)
    data(bid_units(h, first, "boss", 10, 0.4))
    assert is_hidden(h, photos.piece)  # there is another lot they may bid on
    data(bid_units(h, other, "boss", 10, 0.4))
    assert not is_hidden(h, photos.piece)
    assert task_of(h, photos.piece)["points"] == 64.39


def test_it_ends_when_they_read_the_bids(h, photos):
    shown = data(run(h, photos.top, "bids/read"))
    assert (shown["viewer"], [bid["points"] for bid in shown["bids"]]) == ("reader", [64.39])
    assert shown["lot"]["pieces"][0]["points"] == 64.39
    assert not is_hidden(h, photos.piece)


def test_reading_one_lot_opens_only_that_lot(h, photos):
    first, other = back_in_auction(h, photos.top, LEFT, "hr", lot_size=100)
    data(bid_units(h, first, "ana", 10, 0.41))
    shown = data(run(h, first, "bids/read"))
    assert (shown["viewer"], [bid["unit_points"] for bid in shown["bids"]]) == ("reader", [0.41])
    assert is_hidden(h, photos.piece)
    assert data(dash(h, "GET", f"/tasks/{first}/bids"))["viewer"] == "reader"
    data(run(h, other, "bids/read"))
    assert not is_hidden(h, photos.piece)


def rest_dropped(h, photos):
    data(rest(h, photos.top, "drop", "hr", left=LEFT))


def rest_given_to_a_person(h, photos):
    to_ben = {"employee_id": person_id(h, "ben"), "units": LEFT, "unit_points": 0.3}
    data(rest(h, photos.top, "assign", "hr", left=LEFT, **to_ben))


def lot_archived(h, photos):
    (relisted,) = back_in_auction(h, photos.top, LEFT, "hr")
    assert is_hidden(h, photos.piece)
    data(run(h, relisted, "archive", "hr", reason="Invented"))


def lot_awarded(h, photos):
    (relisted,) = back_in_auction(h, photos.top, LEFT, "hr")
    data(bid_units(h, relisted, "ana", LEFT, 0.3))
    data(run(h, relisted, "auction/close", "hr"))
    assert is_hidden(h, photos.piece)  # closed and not decided is still live
    pick = {"bid_id": bid_id_of(h, relisted, "ana"), "units": LEFT}
    data(run(h, relisted, "award-units", "hr", picks=[pick]))


def task_archived(h, photos):
    data(run(h, photos.top, "archive", "hr", reason="Invented", confirm_closes=True))


@pytest.mark.parametrize(
    "end", [rest_dropped, rest_given_to_a_person, lot_archived, lot_awarded, task_archived]
)
def test_it_ends_when_nothing_is_open_any_more(h, photos, end):
    assert is_hidden(h, photos.piece)
    end(h, photos)
    assert not is_hidden(h, photos.piece)
    assert task_of(h, photos.piece)["points"] == 64.39


# ---- for whom --------------------------------------------------------------------------


def account_of_nobody(h):
    rule(h, "auction.managers_may_bid", True)


def house_where_managers_do_not_bid(h):
    link_account(h, "lead", "boss")


def person_outside_the_house(h):
    rule(h, "auction.managers_may_bid", True)
    link_account(h, "lead", "hidden")


def person_who_left(h):
    rule(h, "auction.managers_may_bid", True)
    link_account(h, "lead", "boss")
    set_status(h, "boss")


@pytest.mark.parametrize(
    "who",
    [account_of_nobody, house_where_managers_do_not_bid, person_outside_the_house, person_who_left],
)
def test_an_ordinary_reader_loses_nothing(h, who):
    for key in ("ana", "ben", "boss"):
        add_person(h, key)
    who(h)
    photos = partly_given(h)
    assert not is_hidden(h, photos.piece)
    found = seen(h, "lead", AGREED, photos.top, photos.piece)
    assert set().union(*found.values()) == set(AGREED)


def test_whoever_was_not_invited_loses_nothing(h, managers_bid):
    chosen = {"audience": "people", "employee_ids": [person_id(h, "ana")]}
    photos = partly_given(h, **chosen)
    assert not is_hidden(h, photos.piece)


def test_a_banned_manager_is_no_exception(h, photos):
    """The ban may be lifted while the work is still open."""
    ban(h, "boss")
    assert is_hidden(h, photos.piece)
    data(hand_in(h, photos.piece, "ana"))
    refused(accept(h, photos.piece), "POINTS_SEALED", 409)
    data(run(h, photos.top, "bids/read"))
    assert not is_hidden(h, photos.piece)


def test_an_admin_who_may_bid_is_no_exception(h, photos):
    assert not is_hidden(h, photos.piece, "owner")
    link_account(h, "owner", "visible")
    assert is_hidden(h, photos.piece, "owner")


def ask_veiled(h, account, task_ids):
    """The one function that answers for every screen, and how many statements it sent."""
    found = []
    with h.factory() as db:
        admin = db.get(AdminUser, h.admins[account].id)
        ids = [UUID(task_id) for task_id in task_ids]
        sent = statements(h, lambda: found.append(veiled(db, admin, ids)))
    return {str(task_id) for task_id in found[0]}, sent


def test_the_family_is_everything_cut_from_the_same_task(h, photos):
    other = give(h, title="Other")
    (relisted,) = back_in_auction(h, photos.top, LEFT, "hr")
    data(bid_units(h, relisted, "ben", 100, 0.3))
    data(run(h, relisted, "auction/close", "hr"))
    picks = [{"bid_id": bid_id_of(h, relisted, "ben"), "units": 100}]
    data(run(h, relisted, "award-units", "hr", picks=picks))
    (deeper,) = cut_from(h, relisted)
    family = {photos.top, photos.piece, relisted, deeper}  # 63 units of the lot are nobody's
    assert ask_veiled(h, "lead", [*family, other])[0] == family
    assert ask_veiled(h, "lead", [photos.piece])[0] == {photos.piece}
    assert ask_veiled(h, "lead", [])[0] == set()
    # An account of nobody costs nothing.
    assert ask_veiled(h, "hr", [*family, other]) == (set(), 0)


def test_the_family_holds_every_version_with_its_pieces(h, managers_bid):
    first, routine_id = start(h, auction=bulk(300, 1))
    data(bid_units(h, first, "ana", 300, 0.47))
    data(run(h, first, "auction/close", "hr"))
    picks = [{"bid_id": bid_id_of(h, first, "ana"), "units": 300}]
    data(run(h, first, "award-units", "hr", picks=picks))
    (piece,) = cut_from(h, first)
    assert ask_veiled(h, "lead", [first, piece])[0] == set()
    second = again(h, routine_id, 2)
    _task_id, _other = start(h, "Another routine")
    assert ask_veiled(h, "lead", [first, piece, second])[0] == {first, piece, second}
    assert is_hidden(h, piece)


# ---- earlier versions of a routine -----------------------------------------------------


def test_an_open_version_hides_what_the_earlier_ones_cost(h, weekly):
    ids = (weekly.first, weekly.second)
    assert seen(h, "lead", VERSION_ONE, *ids, routine_id=weekly.id) == {}
    found = seen(h, "hr", VERSION_ONE, *ids, routine_id=weekly.id)
    assert set().union(*found.values()) == set(VERSION_ONE)
    for path in (f"/routines/{weekly.id}", f"/routines/{weekly.id}/next", f"/{h.house}/routines"):
        assert path in found, path


def test_the_routine_says_what_is_hidden_and_shows_the_rest(h, weekly):
    (listed,) = routines(h)["items"]
    for shown in (routine(h, weekly.id), listed):
        first = shown["versions"][0]
        assert (first["points_hidden"], first["points"], first["unit_points"]) == (True, None, None)
        assert (first["state"], first["days"], first["tickets"]) == ("done", 0, 0)
        assert {one["id"] for one in first["people"]} == {person_id(h, "ana"), person_id(h, "ben")}
        totals = shown["totals"]
        assert (totals["points"], totals["average_points"], totals["average_unit_points"]) == (
            None, None, None,
        )  # fmt: skip
        assert (totals["finished"], totals["returns"]) == (1, 0)
    people = routine(h, weekly.id)["people"]
    assert {row["person"]["id"]: row["points"] for row in people} == {
        person_id(h, "ana"): None, person_id(h, "ben"): None,
    }  # fmt: skip
    form = data(dash(h, "GET", f"/routines/{weekly.id}/next"))
    assert (form["points_hidden"], form["last_points"]) == (True, [])
    # The range was public, so the form still has it.
    assert (form["min_points"], form["max_points"]) == (10, 90000)
    theirs = data(dash(h, "GET", f"/routines/{weekly.id}/next", "hr"))
    assert (theirs["points_hidden"], [row["points"] for row in theirs["last_points"]]) == (
        False, [4327],
    )  # fmt: skip


def test_the_bids_of_an_earlier_version_cannot_be_opened(h, weekly):
    """Reading them would tell the price and cost nothing: they could still bid on version 2."""
    shown = data(dash(h, "GET", f"/tasks/{weekly.first}/bids"))
    assert (shown["viewer"], shown["bids"]) == ("may_bid", [])
    refused(run(h, weekly.first, "bids/read"), "BIDS_SEALED", 409)
    assert rows(h, TaskBidReader) == []
    assert is_hidden(h, weekly.first)
    bid = bids_seen_by_hr(h, weekly.first)[0]
    path = f"/tasks/{weekly.first}/bids/{bid['id']}/files/{bid['files'][0]['id']}"
    refused(dash(h, "GET", path), "ATTACHMENT_NOT_FOUND", 404)
    data(send_bid(h, weekly.second, "boss", 20))  # and their right to bid is untouched


def test_bids_from_before_managers_could_bid_are_sealed_too(h):
    """Version 1 was closed to managers, so "lead" would be an ordinary reader of it."""
    for key in ("ana", "ben", "boss"):
        add_person(h, key)
    link_account(h, "lead", "boss")
    first, routine_id = start(h, auction=wide())
    win_single(h, first, ana=4327, ben=5119)
    rule(h, "auction.managers_may_bid", True)
    again(h, routine_id, 2, auction=wide())
    shown = data(dash(h, "GET", f"/tasks/{first}/bids"))
    assert (shown["viewer"], shown["bids"]) == ("may_bid", [])
    assert seen(h, "lead", VERSION_ONE[:2], first, routine_id=routine_id) == {}
    refused(run(h, first, "bids/read"), "BIDS_SEALED", 409)


def test_a_version_given_straight_to_a_person_is_hidden_as_well(h, managers_bid):
    task = given(h, "ana", points=4327, actor="hr", new_routine=NAME)
    assert not is_hidden(h, task["id"])
    again(h, task["routine"]["id"], 2)
    assert is_hidden(h, task["id"])
    assert seen(h, "lead", [4327], task["id"], routine_id=task["routine"]["id"]) == {}


def they_bid(h, weekly):
    data(send_bid(h, weekly.second, "boss", 20))


def they_read(h, weekly):
    data(run(h, weekly.second, "bids/read"))


def version_cancelled(h, weekly):
    data(run(h, weekly.second, "auction/cancel", "hr", reason="Invented"))


def version_archived(h, weekly):
    data(run(h, weekly.second, "archive", "hr", reason="Invented"))


def version_awarded(h, weekly):
    win_single(h, weekly.second, ana=30)


@pytest.mark.parametrize(
    "end", [they_bid, they_read, version_cancelled, version_archived, version_awarded]
)
def test_the_earlier_versions_open_again(h, weekly, end):
    assert is_hidden(h, weekly.first)
    end(h, weekly)
    assert not is_hidden(h, weekly.first)
    first = version(h, weekly.id, 1)
    assert (first["points_hidden"], first["points"]) == (False, 4327)
    assert routine(h, weekly.id)["totals"]["points"] == 4327


def test_after_bidding_the_old_bids_may_be_read(h, weekly):
    they_bid(h, weekly)
    shown = data(run(h, weekly.first, "bids/read"))
    assert (shown["viewer"], sorted(bid["points"] for bid in shown["bids"])) == (
        "reader", [4327, 5119],
    )  # fmt: skip


def test_ones_own_points_are_never_hidden(h, managers_bid):
    """Their own balance and their own earlier version, on the employee side."""
    task = given(h, "boss", points=4327, actor="hr", new_routine=NAME)
    data(hand_in(h, task["id"], "boss"))
    data(accept(h, task["id"], "admin hr"))
    body = lot(next_version=follows(task["routine"]["id"], 2))
    second = data(send_task(h, body, actor="hr"), 201)["id"]
    assert data(portal(h, "GET", "/points", key="boss"))["balance"] == 4327
    (mine,) = auction(h, second, "boss")["my_versions"]
    assert (mine["number"], mine["points"]) == (1, 4327)


# ---- decisions that need the price -----------------------------------------------------


def test_whoever_does_not_see_the_price_decides_nothing_about_it(h, photos):
    data(hand_in(h, photos.piece, "ana"))

    def attempts(actor):
        ana, ben = person_id(h, "ana"), person_id(h, "ben")
        yield run(h, photos.piece, "assign", actor, employee_id=ana, points=80, reason="Invented")
        yield set_shares(h, photos.piece, {"ben": 40}, actor)
        yield accept(h, photos.piece, f"admin {actor}")
        if actor == "lead":
            yield run(h, photos.piece, "assign", actor, employee_id=ben, points=80)

    for response in attempts("lead"):
        refused(response, "POINTS_SEALED", 409)
        assert numbers_in(response.json(), AGREED) == set()
    assert (held_by(h, photos.piece), in_force(h, photos.piece)) == ("ana", {"ben": 30})
    assert float(award_row(h, photos.piece).agreed_points) == 64.39
    assert ledger(h, photos.piece) == {}

    for response in attempts("hr"):
        data(response)
    assert ledger(h, photos.piece) == {"ana": 48, "ben": 32}


def test_nor_about_what_is_left_of_the_quantity(h, photos):
    """The pieces already given out say what a unit is worth."""
    to_ben = {"employee_id": person_id(h, "ben"), "units": LEFT, "unit_points": 0.3}
    again_open = {"min_points": 0.3, "max_points": 0.5}
    for action, body in (("assign", to_ben), ("relist", again_open), ("drop", {})):
        response = rest(h, photos.top, action, left=LEFT, **body)
        refused(response, "POINTS_SEALED", 409)
        assert numbers_in(response.json(), AGREED) == set(), action
    assert cut_from(h, photos.top) == [photos.piece]
    data(rest(h, photos.top, "assign", "hr", left=LEFT, **to_ben))


@pytest.mark.parametrize("approve", [True, False])
def test_nor_about_a_share_that_waits_for_them(h, photos, approve):
    add_person(h, "cara")
    rule(h, "helpers.manager_approves", True)
    data(offer(h, photos.piece, "cara", 10, by="ana"))
    data(answer_share(h, photos.piece, "cara"))
    (waiting,) = [
        line["offer"]["id"]
        for line in task_of(h, photos.piece, "admin hr")["shares"]["helpers"]
        if line["person"]["id"] == person_id(h, "cara")
    ]
    path = f"/tasks/{photos.piece}/shares/{waiting}/decide"
    body = {"approve": approve, "reason": None if approve else "Invented"}
    refused(dash(h, "POST", path, json=body), "POINTS_SEALED", 409)
    assert in_force(h, photos.piece) == {"ben": 30}
    data(dash(h, "POST", path, "hr", json=body))
    assert in_force(h, photos.piece) == {"ben": 30, **({"cara": 10} if approve else {})}


def test_once_it_ends_they_decide_as_before(h, photos):
    data(hand_in(h, photos.piece, "ana"))
    refused(accept(h, photos.piece), "POINTS_SEALED", 409)
    rest_dropped(h, photos)
    data(accept(h, photos.piece))
    assert ledger(h, photos.piece) == {"ana": 45.08, "ben": 19.31}


def test_work_of_an_earlier_version_is_decided_by_someone_else(h, managers_bid):
    task = given(h, "ana", points=4327, actor="hr", new_routine=NAME)
    data(hand_in(h, task["id"], "ana"))
    again(h, task["routine"]["id"], 2)
    refused(accept(h, task["id"]), "POINTS_SEALED", 409)
    data(accept(h, task["id"], "admin hr"))
    assert ledger(h, task["id"]) == {"ana": 4327}
