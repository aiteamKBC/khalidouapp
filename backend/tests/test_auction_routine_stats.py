"""Spec 023 M5: the figures of a routine, for each version and together (contract-m5.md,
"Statistics of a version"). Every expected number was worked out by hand and is explained beside it.

Work is really bid on, handed in and accepted; only the times are moved afterwards. Invented people
only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import timedelta
from uuid import UUID

import pytest

from auction_routine_world import (
    NAME,
    again,
    archive,
    at,
    back_in_auction,
    bid_and_win,
    dated,
    day,
    do_work,
    follows,
    given,
    make_routine,
    routine,
    routines,
    share_out,
    start,
    statements,
    version,
    wide,
)
from auction_world import (
    accept,
    add_person,
    award_parts,
    bid_parts_of,
    bulk,
    cancel,
    close,
    cut_from,
    fix,
    give,
    hand_in,
    held_by,
    link_account,
    moment,
    on_ticket,
    open_ticket,
    part,
    person_id,
    publish,
    rest,
    run,
    send_bid,
    share,
    split,
    withdraw,
)
from test_auction_evidence import tracked
from test_auction_tasks import dash, h, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import CompanyPayrollSettings, Task

HOUR = timedelta(hours=1)
FIGURES = (
    "state", "points", "unit_points", "bids", "days", "late_days", "tracked_seconds", "returns",
    "tickets",
)  # fmt: skip
NO_TOTALS = {
    "finished": 0, "points": None, "average_points": None, "average_unit_points": None,
    "average_days": None, "average_bids": None, "on_time": 0, "with_deadline": 0,
    "tracked_seconds": 0, "returns": 0, "tickets": 0,
}  # fmt: skip


def figures(row):
    return {key: row[key] for key in FIGURES}


def people(h, row):
    keys = {person_id(h, key): key for key in h.employees}
    return [keys[one["id"]] for one in row["people"]]


# ---- three versions, as in the owner's own check (spec section 15.8) --------------------------


@pytest.fixture()
def weekly(h):
    """Version 1: "visible" with "ana" helping, returned once. 2: "ben", two days late. 3: running."""
    first, routine_id = start(h, deadline="2031-01-10", auction=wide())
    for key in ("ana", "cara"):
        add_person(h, key)
    data(send_bid(h, first, "cara", 50))
    data(withdraw(h, first, "cara"))
    bid_and_win(h, first, "visible", visible=55, ben=60)
    share(h, first, "ana", 30)
    data(hand_in(h, first))
    data(open_ticket(h, first))
    data(fix(h, first))
    data(on_ticket(h, first, "close"))
    data(hand_in(h, first))
    data(accept(h, first, bonus_percent=10, bonus_reason="Invented"))
    dated(
        h, first, awarded="2031-01-02 08:00", handed_in=["2031-01-09 10:00", "2031-01-12 10:00"],
        posted="2031-01-12 20:00",
    )
    tracked(h, "visible", first, 5 * HOUR, 600, deducted=60)
    tracked(h, "ana", first, 4 * HOUR, 120)

    second = again(h, routine_id, 2, deadline="2031-01-20", auction=wide())
    bid_and_win(h, second, "ben", ben=40, visible=45, cara=50)
    do_work(h, second, "ben")
    dated(
        h, second, awarded="2031-01-15 00:00", handed_in=["2031-01-22 10:00"],
        posted="2031-01-22 12:00",
    )
    tracked(h, "ben", second, 3 * HOUR, 300)

    third = again(h, routine_id, 3, deadline="2031-01-30", auction=wide())
    bid_and_win(h, third, "dan", dan=70)
    tracked(h, "dan", third, 2 * HOUR, 1000)
    return routine_id


def test_each_version_has_its_own_figures(h, weekly):
    first, second, third = routine(h, weekly)["versions"]
    assert figures(first) == {
        "state": "done",
        "points": 60.5,  # 55 and a bonus of 10%
        "unit_points": None,
        "bids": 2,  # cara's was withdrawn
        "days": 10.5,  # 2 January 08:00 to 12 January 20:00
        "late_days": 0,  # first handed in on the 9th; coming back does not make it late
        "tracked_seconds": 660,  # 600 - 60 and 120
        "returns": 1,
        "tickets": 1,
    }
    assert figures(second) == {
        "state": "done", "points": 40, "unit_points": None, "bids": 3,
        "days": 7.5,  # 15 January 00:00 to 22 January 12:00
        "late_days": 2,  # due on the 20th, handed in on the 22nd
        "tracked_seconds": 300, "returns": 0, "tickets": 0,
    }  # fmt: skip
    assert figures(third) == {
        "state": "held", "points": None, "unit_points": None, "bids": 1, "days": None,
        "late_days": None, "tracked_seconds": 1000, "returns": 0, "tickets": 0,
    }  # fmt: skip
    assert [people(h, row) for row in (first, second, third)] == [["visible", "ana"], ["ben"], ["dan"]]
    assert [moment(row["accepted_at"]) if row["accepted_at"] else None for row in (first, second, third)] == [
        at("2031-01-12 20:00"), at("2031-01-22 12:00"), None,
    ]  # fmt: skip
    assert not any(row["points_hidden"] for row in (first, second, third))


def test_the_totals_count_what_is_finished(h, weekly):
    shown = routine(h, weekly)
    assert shown["totals"] == {
        "finished": 2,
        "points": 100.5,  # 60.5 + 40
        "average_points": 50.25,
        "average_unit_points": None,
        "average_days": 9,  # (10.5 + 7.5) / 2
        "average_bids": 2.5,  # (2 + 3) / 2
        "on_time": 1,
        "with_deadline": 2,
        "tracked_seconds": 960,  # 660 + 300; the 1,000 of version 3 wait
        "returns": 1,
        "tickets": 1,
    }
    (listed,) = routines(h)["items"]
    assert (listed["totals"], listed["versions"]) == (shown["totals"], shown["versions"])
    assert (shown["unfinished"]["number"], shown["unfinished"]["state"]) == (3, "held")


def test_each_person_with_what_they_did_and_got(h, weekly):
    shown = {row["person"]["id"]: row for row in routine(h, weekly)["people"]}
    # 30% of 60.5 is 18.15; the rest stays with "visible".
    for key, points in (("visible", 42.35), ("ana", 18.15), ("ben", 40)):
        row = shown.pop(person_id(h, key))
        assert (row["versions"], row["points"]) == (1, points), key
    # Running versions count as well; nothing was paid for dan's yet.
    running = shown.pop(person_id(h, "dan"))
    assert (running["versions"], running["points"] or 0, shown) == (1, 0, {})


# ---- nothing finished ------------------------------------------------------------------


def test_before_anything_is_finished_every_total_is_empty(h):
    _task_id, routine_id = start(h)
    shown = routine(h, routine_id)
    assert shown["totals"] == NO_TOTALS
    (first,) = shown["versions"]
    assert figures(first) == {
        "state": "auction", "points": None, "unit_points": None, "bids": 0, "days": None,
        "late_days": None, "tracked_seconds": 0, "returns": 0, "tickets": 0,
    }  # fmt: skip


def test_handed_in_is_not_finished(h):
    task = given(h, new_routine=NAME, deadline="2031-01-10")
    routine_id = task["routine"]["id"]
    data(hand_in(h, task["id"]))
    dated(h, task["id"], handed_in=["2031-01-13 10:00"])
    row = version(h, routine_id, 1)
    assert (row["state"], row["points"], row["late_days"], row["days"]) == (
        "submitted", None, 3, None,
    )  # fmt: skip
    assert row["bids"] == 0  # given straight to a person: nobody was asked
    assert routine(h, routine_id)["totals"] == NO_TOTALS


# ---- closed ----------------------------------------------------------------------------


def test_a_version_archived_without_accepted_work_is_closed(h):
    task_id, routine_id = start(h)
    bid_and_win(h, task_id, "visible", visible=20)
    tracked(h, "visible", task_id, HOUR, 100)
    archive(h, task_id)
    shown = routine(h, routine_id)
    (row,) = shown["versions"]
    assert (row["state"], row["points"], row["accepted_at"]) == ("closed", None, None)
    assert (shown["totals"], shown["unfinished"]) == (NO_TOTALS, None)


def test_accepted_work_that_is_archived_later_stays_finished(h):
    task = given(h, new_routine=NAME)
    do_work(h, task["id"], "visible")
    archive(h, task["id"])
    shown = routine(h, task["routine"]["id"])
    assert (shown["versions"][0]["state"], shown["totals"]["finished"]) == ("done", 1)
    assert shown["totals"]["points"] == 55


def nobody_wanted_it(h, task_id):
    cancel(h, task_id)
    data(rest(h, task_id, "drop", left=300))


def every_piece_was_archived(h, task_id):
    pieces = share_out(h, task_id, ana=(100, 0.3), ben=(200, 0.3))
    for piece in pieces.values():
        archive(h, piece)


def the_only_piece_was_archived_and_the_rest_dropped(h, task_id):
    piece = share_out(h, task_id, ana=(100, 0.3))["ana"]
    data(rest(h, task_id, "drop", left=200))
    archive(h, piece)


@pytest.mark.parametrize(
    "end",
    [nobody_wanted_it, every_piece_was_archived, the_only_piece_was_archived_and_the_rest_dropped],
)
def test_a_quantity_of_which_nothing_was_accepted_is_closed(h, end):
    task_id, routine_id = start(h, auction=bulk(300, 1))
    end(h, task_id)
    shown = routine(h, routine_id)
    assert (shown["versions"][0]["state"], shown["versions"][0]["points"]) == ("closed", None)
    assert (shown["totals"], shown["unfinished"]) == (NO_TOTALS, None)


# ---- a quantity ------------------------------------------------------------------------


def test_a_quantity_counts_with_all_its_pieces(h):
    """Three levels: 200 units in the first round, the last 100 put back in auction."""
    task_id, routine_id = start(h, deadline="2031-01-10", auction=bulk(300, 1))
    pieces = share_out(h, task_id, ana=(100, 0.3), ben=(100, 0.35))
    (relisted,) = back_in_auction(h, task_id, 100)
    pieces |= share_out(h, relisted, cara=(100, 0.4))
    do_work(h, pieces["ana"], "ana")
    # One piece is paid and the others run: its points show, and the version is not finished.
    row = version(h, routine_id, 1)
    # Ambiguous: which stage stands for work that is partly held and partly done. Never a finished one.
    assert row["state"] not in {"done", "closed"} and row["points"] == 30
    assert routine(h, routine_id)["totals"] == NO_TOTALS

    do_work(h, pieces["ben"], "ben")
    do_work(h, pieces["cara"], "cara", bonus_percent=10, bonus_reason="Invented")
    for key, awarded, handed_in, posted in (
        ("ana", "2031-01-02 00:00", "2031-01-09 10:00", "2031-01-10 00:00"),
        ("ben", "2031-01-03 00:00", "2031-01-11 10:00", "2031-01-12 00:00"),
        ("cara", "2031-01-05 00:00", "2031-01-14 10:00", "2031-01-15 09:36"),
    ):
        dated(h, pieces[key], awarded=awarded, handed_in=[handed_in], posted=posted)
        tracked(h, key, pieces[key], HOUR, 100)
    shown = routine(h, routine_id)
    (row,) = shown["versions"]
    assert figures(row) == {
        "state": "done",
        "points": 109,  # 100 x 0.3, 100 x 0.35, and 100 x 0.4 with 10%: 30 + 35 + 44
        "unit_points": 0.36,  # 109 / 300 = 0.3633
        "bids": 3,  # two in the first round, one on the lot
        "days": 13.4,  # 2 January 00:00 to 15 January 09:36
        "late_days": 4,  # the worst piece: due on the 10th, handed in on the 14th
        "tracked_seconds": 300,
        "returns": 0,
        "tickets": 0,
    }
    assert people(h, row) == ["ana", "ben", "cara"]
    assert (shown["totals"]["points"], shown["totals"]["average_unit_points"]) == (109, 0.36)
    assert (shown["totals"]["on_time"], shown["totals"]["with_deadline"]) == (0, 1)


def test_units_nobody_delivered_do_not_change_the_price_of_one(h):
    task_id, routine_id = start(h, auction=bulk(300, 1))
    pieces = share_out(h, task_id, ana=(100, 0.3), ben=(100, 0.5))
    data(rest(h, task_id, "drop", left=100))
    archive(h, pieces["ben"])
    do_work(h, pieces["ana"], "ana")
    row = version(h, routine_id, 1)
    assert (row["state"], row["points"], row["unit_points"]) == ("done", 30, 0.3)


def test_a_piece_with_its_own_deadline_is_measured_by_it(h):
    parts = [part("Header", deadline="2031-01-05"), part("Footer")]
    task_id, routine_id = start(h, deadline="2031-01-20", auction=split(*parts))
    for key in ("ana", "ben"):
        add_person(h, key)
    data(bid_parts_of(h, task_id, "ana", {"Header": 20}))
    data(bid_parts_of(h, task_id, "ben", {"Footer": 30}))
    close(h, task_id)
    data(award_parts(h, task_id, {"Header": "ana", "Footer": "ben"}))
    for piece in cut_from(h, task_id):
        key = held_by(h, piece)
        do_work(h, piece, key)
        # The same day: a day late for Header, two weeks early for Footer.
        dated(
            h, piece, awarded="2031-01-01 00:00", handed_in=["2031-01-06 10:00"],
            posted="2031-01-07 00:00",
        )
    row = version(h, routine_id, 1)
    assert figures(row) == {
        "state": "done", "points": 50, "unit_points": None, "bids": 2, "days": 6, "late_days": 1,
        "tracked_seconds": 0, "returns": 0, "tickets": 0,
    }  # fmt: skip


def test_a_split_task_won_whole_counts_once(h):
    task_id, routine_id = start(h, auction=split())
    bid_and_win(h, task_id, "visible", visible=60)
    do_work(h, task_id, "visible")
    row = version(h, routine_id, 1)
    assert (row["kind"], row["state"], row["points"], row["bids"]) == ("split", "done", 60, 1)


# ---- bids ------------------------------------------------------------------------------


def test_bids_are_counted_over_every_round(h):
    task_id, routine_id = start(h)
    for key in ("ana", "ben"):
        add_person(h, key)
        data(send_bid(h, task_id, key, 20))
    cancel(h, task_id)
    data(publish(h, task_id))
    data(send_bid(h, task_id, "ana", 25))
    assert version(h, routine_id, 1)["bids"] == 3
    data(withdraw(h, task_id, "ana"))
    assert version(h, routine_id, 1)["bids"] == 2


def test_a_hidden_count_stays_hidden_while_the_round_is_live(h):
    """The house hides it from a manager who may bid, so the routine's page does too."""
    add_person(h, "boss")
    add_person(h, "ana")
    link_account(h, "lead", "boss")
    rule(h, "auction.managers_may_bid", True)
    rule(h, "auction.show_bidder_count", False)
    task_id, routine_id = start(h)
    data(send_bid(h, task_id, "ana", 20))
    assert version(h, routine_id, 1)["bids"] is None
    assert routines(h)["items"][0]["versions"][0]["bids"] is None
    assert version(h, routine_id, 1, "hr")["bids"] == 1


# ---- on time ---------------------------------------------------------------------------


def late_by(h, handed_in):
    task = given(h, new_routine=NAME, deadline="2031-01-10")
    data(hand_in(h, task["id"]))
    dated(h, task["id"], handed_in=[handed_in])
    return version(h, task["routine"]["id"], 1)["late_days"]


@pytest.mark.parametrize(
    ("handed_in", "late"),
    [
        ("2031-01-03 10:00", 0),
        ("2031-01-10 21:59", 0),  # 23:59 in Cairo
        ("2031-01-10 22:00", 1),  # midnight there, while UTC still says the 10th
        ("2031-01-11 21:59", 1),
        ("2031-01-20 10:00", 10),
    ],
)
def test_late_is_counted_in_days_where_the_company_is(h, handed_in, late):
    assert late_by(h, handed_in) == late


def test_the_company_may_be_somewhere_else(h):
    """New York is five hours behind UTC in January."""
    with h.factory() as db:
        row = db.query(CompanyPayrollSettings).filter_by(company_id=h.company_id).first()
        if row is None:
            row = CompanyPayrollSettings(company_id=h.company_id)
            db.add(row)
        row.timezone = "America/New_York"
        db.commit()
    assert late_by(h, "2031-01-11 04:59") == 0
    assert late_by(h, "2031-01-11 05:00") == 1


def test_work_without_a_deadline_is_neither_late_nor_on_time(h):
    task = given(h, new_routine=NAME)
    do_work(h, task["id"], "visible")
    shown = routine(h, task["routine"]["id"])
    assert shown["versions"][0]["late_days"] is None
    totals = shown["totals"]
    assert (totals["finished"], totals["on_time"], totals["with_deadline"]) == (1, 0, 0)


# ---- days ------------------------------------------------------------------------------


def test_days_run_from_the_first_person_who_had_it(h):
    """Moved from "ana" to "visible": the version took all that time."""
    add_person(h, "ana")
    task = given(h, "ana", new_routine=NAME)
    body = {"employee_id": person_id(h, "visible"), "points": 40}
    data(run(h, task["id"], "assign", **body))
    do_work(h, task["id"], "visible")
    dated(
        h, task["id"], awarded=["2031-01-01 12:00", "2031-01-03 12:00"], posted="2031-01-05 12:00"
    )
    row = version(h, task["routine"]["id"], 1)
    assert (row["days"], row["points"]) == (4, 40)
    assert "visible" in people(h, row)


# ---- the list, and the size of a page --------------------------------------------------


def test_the_list_sends_the_last_twelve_and_the_routine_all(h):
    task = given(h, new_routine=NAME)
    routine_id = task["routine"]["id"]
    do_work(h, task["id"], "visible")
    for number in range(2, 15):
        given(h, next_version=follows(routine_id, number))
    whole, (listed,) = routine(h, routine_id), routines(h)["items"]
    assert [row["number"] for row in whole["versions"]] == list(range(1, 15))
    assert [row["number"] for row in listed["versions"]] == list(range(3, 15))
    assert listed["next_number"] == whole["next_number"] == 15
    # Version 1 is not among the twelve and still counts.
    assert whole["totals"]["finished"] == 1
    assert listed["totals"] == whole["totals"]


def full_version(h, routine_id, number):
    """Bulk, relisted, helped, returned, tracked: everything a figure is made of."""
    task_id = again(h, routine_id, number, deadline=day(7), auction=bulk(300, 1))
    pieces = share_out(h, task_id, ana=(100, 0.3), ben=(100, 0.3))
    (relisted,) = back_in_auction(h, task_id, 100)
    pieces |= share_out(h, relisted, cara=(100, 0.4))
    for key, piece in pieces.items():
        tracked(h, key, piece, HOUR, 100)
        do_work(h, piece, key)


def test_the_number_of_queries_does_not_follow_the_number_of_versions(h):
    _task_id, routine_id = start(h, deadline=day(7), auction=bulk(300, 1))
    full_version(h, routine_id, 2)
    full_version(h, routine_id, 3)
    calls = [
        lambda: routine(h, routine_id),
        lambda: routines(h),
    ]
    before = [statements(h, call) for call in calls]
    for number in range(4, 8):
        full_version(h, routine_id, number)
    assert [statements(h, call) for call in calls] == before

    # Nor the number of routines on the list.
    for index in range(4):
        _task_id, other = start(h, f"Other {index}", auction=bulk(300, 1))
        full_version(h, other, 2)
    assert statements(h, calls[1]) == before[1]


def test_a_task_that_becomes_a_routine_later_brings_its_history(h):
    task_id = give(h, points=33)
    do_work(h, task_id, "visible")
    dated(h, task_id, awarded="2031-01-01 00:00", posted="2031-01-03 00:00")
    row = data(make_routine(h, task_id))["versions"][0]
    assert (row["state"], row["points"], row["days"]) == ("done", 33, 2)


def test_other_work_of_the_same_people_is_not_counted(h, weekly):
    before = routine(h, weekly)
    other = give(h, title="Other")
    tracked(h, "visible", other, 6 * HOUR, 5000)
    do_work(h, other, "visible")
    start(h, "Another routine")
    assert routine(h, weekly) == before


def test_a_version_with_a_changed_deadline_is_measured_by_the_present_one(h):
    """"That task's deadline" is the one on the card, which a manager may move."""
    task = given(h, new_routine=NAME, deadline="2031-01-10")
    data(dash(h, "PATCH", f"/tasks/{task['id']}", json={"deadline": "2031-01-15", "reason": "Moved"}))
    data(hand_in(h, task["id"]))
    dated(h, task["id"], handed_in=["2031-01-16 10:00"])
    assert version(h, task["routine"]["id"], 1)["late_days"] == 1
    with h.factory() as db:
        assert str(db.get(Task, UUID(task["id"])).deadline) == "2031-01-15"
