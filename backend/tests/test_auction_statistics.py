"""Spec 023 M7: each person against the average, with the measures beside it (contract-m7.md, "The
numbers").

Every expected number was worked out by hand and is explained beside it. "visible" is in the team of the
house. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import timedelta

import pytest
from auction_points_world import (
    APRIL,
    FEB,
    HR,
    LEAD,
    MARCH,
    back,
    earned,
    house_ids,
    name_of,
    page,
    paid,
    row_of,
    statistics,
    timeline,
)
from auction_routine_world import at, dated, statements
from auction_strike_world import cancel_strike, company_rule, second_house, strike, strike_rows
from auction_world import (
    accept,
    add_person,
    award,
    close,
    finish_piece,
    fix,
    give,
    hand_in,
    nobody,
    on_ticket,
    open_ticket,
    person_id,
    publish_new,
    send_bid,
    set_status,
    share,
    tracker,
    withdraw,
)
from test_auction_evidence import tracked
from test_auction_lot_sealed import numbers_in
from test_auction_scope import leave_team
from test_auction_tasks import PERSON_KEYS, h, portal, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401

from app.models import HouseBid, TaskAward

NOW = timedelta(minutes=1)
PAGE_KEYS = {
    "period", "now", "first", "houses", "house_id", "bands", "average_of", "totals", "before", "rows",
}  # fmt: skip
TOTAL_KEYS = {"points", "average", "done", "on_time", "with_deadline"}
ZERO = {
    "bids": 0, "won": 0, "done": 0, "requested": 0, "on_time": 0, "with_deadline": 0, "returns": 0,
    "tickets": 0, "strikes": 0, "tracked_seconds": 0,
}  # fmt: skip
# A house that keeps its leaderboard, and so the average behind it, from employees.
KEPT = ("leaderboard.visible_to", "managers")


@pytest.fixture()
def crew(h):
    """With "visible" they are four."""
    for key in ("ana", "ben", "cara"):
        add_person(h, key)


def against(h, shown, key):
    """(average, ratio, band). The contract gives the average two decimals and the ratio none, so the
    ratio is compared within half a hundredth."""
    row = row_of(h, shown, key)
    ratio = None if row["ratio"] is None else pytest.approx(row["ratio"], abs=0.005)
    return row["average"], ratio, row["band"]


# ---- the measures ----------------------------------------------------------------------


@pytest.fixture()
def busy(h, crew):
    """This month. "visible" won one task for 20, was given one for 55 with "ana" at 30%, lost a third
    to her and withdrew from a fourth."""
    won = publish_new(h, "Won", deadline="2031-01-10")["id"]
    data(send_bid(h, won, "visible", 20))
    close(h, won)
    data(award(h, won, "visible"))
    finish_piece(h, won, "visible")

    lost = publish_new(h, "Lost")["id"]
    data(send_bid(h, lost, "visible", 30))
    data(send_bid(h, lost, "ana", 25))
    close(h, lost)
    data(award(h, lost, "ana"))
    dropped = publish_new(h, "Dropped")["id"]
    data(send_bid(h, dropped, "visible", 30))
    data(withdraw(h, dropped))

    late = give(h, title="Late")
    share(h, late, "ana", 30)
    data(hand_in(h, late))
    data(open_ticket(h, late))
    data(fix(h, late))
    data(on_ticket(h, late, "close"))
    data(hand_in(h, late))
    data(accept(h, late))
    dated(h, late, deadline="2020-01-10")

    for _ in range(2):
        data(strike(h, "visible"))
    data(cancel_strike(h, strike_rows(h)[0].id))
    tracked(h, "visible", late, NOW, 600, deducted=60)
    tracked(h, "visible", won, NOW, 300)
    tracked(h, "ana", late, NOW, 120)


def test_every_measure_of_a_person(h, busy):
    shown = statistics(h, period=None)
    assert set(shown) == PAGE_KEYS and shown["period"] == back()
    row = row_of(h, shown, "visible")
    assert set(row) == {"person", "team", "points", "average", "ratio", "band", "measures"}
    assert set(row["person"]) == PERSON_KEYS
    assert row["measures"] == {
        "bids": 2,  # the one withdrawn is none
        "won": 1,  # of those two; what was given straight to them was not won
        "done": 2,
        "requested": 0,
        "on_time": 1,
        "with_deadline": 2,
        "returns": 1,
        "tickets": 1,
        "strikes": 1,  # of two, one was a mistake
        "tracked_seconds": 840,  # 600 - 60 and 300
    }
    assert row["points"] == 58.5  # 20 and 70% of 55
    ana = row_of(h, shown, "ana")
    # She helped with the late one: her points and her time, but the work is its holder's.
    assert ana["points"] == 16.5
    assert ana["measures"] == {**ZERO, "bids": 1, "won": 1, "tracked_seconds": 120}
    assert row_of(h, shown, "ben")["measures"] == ZERO


def test_the_person_against_the_average(h, busy):
    shown = statistics(h, period=None)
    # 58.5 + 16.5 = 75 over the two who got points.
    assert against(h, shown, "visible") == (37.5, 1.56, "far_above")
    assert against(h, shown, "ana") == (37.5, 0.44, "below")
    assert against(h, shown, "ben") == (37.5, 0, "below")
    assert shown["totals"] == {
        "points": 75, "average": 37.5, "done": 2, "on_time": 1, "with_deadline": 2,
    }  # fmt: skip
    assert shown["before"] is None  # the first month
    assert shown["bands"] == {"far_above": 150, "above": 115, "below": 85}
    assert shown["average_of"] == "house"


def test_a_win_belongs_to_the_month_its_bid_was_sent(h, crew):
    """Sent on 30 April, won on 1 May: April reads "1 of 1" and May "0 of 0"."""
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "visible", 20))
    close(h, task_id)
    data(award(h, task_id, "visible"))
    with h.factory() as db:
        db.query(HouseBid).one().sent_at = at("2025-04-30 12:00")
        db.query(TaskAward).one().created_at = at("2025-05-01 12:00")
        db.commit()

    def counted(measures):
        return measures["won"], measures["bids"]

    for period, expected in ((APRIL, (1, 1)), ("2025-05", (0, 0)), ("all", (1, 1))):
        shown = row_of(h, statistics(h, period=period), "visible")
        assert counted(shown["measures"]) == expected, period
    months = data(timeline(h, "visible", period="2025-05"))["months"]
    assert [counted(month["measures"]) for month in months[-3:]] == [(0, 0), (1, 1), (0, 0)]


def test_time_counts_in_the_month_its_session_began(h, busy):
    task_id = paid(h, "visible", 5, back(3))
    # 70 days ago is another month, whatever today is.
    tracked(h, "visible", task_id, timedelta(days=70), 5000)
    measures = row_of(h, statistics(h, period=None), "visible")["measures"]
    assert measures["tracked_seconds"] == 840
    everything = row_of(h, statistics(h, period="all"), "visible")["measures"]
    assert everything["tracked_seconds"] == 5840


# ---- the average of a house ------------------------------------------------------------


@pytest.mark.parametrize(
    ("over", "average", "ratios"),
    [
        ("with_points", 45, {"visible": 1.3333, "ana": 0.6667, "ben": 0}),  # 90 / 2
        ("everyone", 22.5, {"visible": 2.6667, "ana": 1.3333, "ben": 0}),  # 90 / 4
    ],
)
def test_who_counts_is_a_rule(h, crew, over, average, ratios):
    rule(h, "statistics.average_over", over)
    paid(h, "visible", 60)
    paid(h, "ana", 30)
    shown = statistics(h)
    assert shown["totals"]["average"] == average
    for key, ratio in ratios.items():
        assert against(h, shown, key)[:2] == (average, ratio), key


def test_an_average_has_two_decimals_and_points_all_of_them(h, crew):
    for key, points in (("visible", 10.01), ("ana", 10), ("ben", 5)):
        paid(h, key, points)
    shown = statistics(h)
    assert shown["totals"]["average"] == 8.34  # 25.01 / 3 = 8.3367
    assert (row_of(h, shown, "visible")["points"], shown["totals"]["points"]) == (10.01, 25.01)


def test_nobody_counts_so_there_is_no_average(h, crew):
    shown = statistics(h)
    assert shown["totals"] == {
        "points": 0, "average": None, "done": 0, "on_time": 0, "with_deadline": 0,
    }  # fmt: skip
    assert earned(h, shown) == {"visible": 0, "ana": 0, "ben": 0, "cara": 0}
    assert {(row["average"], row["ratio"], row["band"]) for row in shown["rows"]} == {
        (None, None, None)
    }


# ---- several houses --------------------------------------------------------------------


@pytest.fixture()
def two(h, crew):
    """Here: visible 50, ana 150, average 100. There: visible 5, ben 15, average 10. "cara" is in both."""
    other = second_house(h)
    paid(h, "visible", 50)
    paid(h, "ana", 150)
    paid(h, "visible", 5, house=other)
    paid(h, "ben", 15, house=other)
    return other


def test_each_is_compared_where_they_earned(h, two):
    shown = statistics(h, HR)
    assert earned(h, shown) == {"ana": 150, "visible": 55, "ben": 15, "cara": 0}
    # 50/55 of 100 and 5/55 of 10 = 90.909 + 0.909; 55 / 91.818 = 0.599
    assert against(h, shown, "visible") == (91.82, 0.599, "below")
    assert against(h, shown, "ana") == (100, 1.5, "far_above")
    assert against(h, shown, "ben") == (10, 1.5, "far_above")
    # Without points: the plain mean of 100 and 10.
    assert against(h, shown, "cara") == (55, 0, "below")


def test_the_total_of_several_houses_counts_each_person_once(h, two):
    """200 points here and 20 there. "visible" has points in both: three people, not four."""
    totals = statistics(h, HR)["totals"]
    assert (totals["points"], totals["average"]) == (220, 73.33)  # not (100 + 10) / 2 either
    # "cara" takes part in both without points: 220 over four.
    for house in (h.house, two):
        rule(h, "statistics.average_over", "everyone", owner_id=house)
    assert statistics(h, HR)["totals"]["average"] == 55


def test_with_one_house_chosen_only_its_average(h, two):
    here, there = statistics(h, HR, house=h.house), statistics(h, HR, house=two)
    assert (here["totals"]["points"], here["totals"]["average"]) == (200, 100)
    assert (there["totals"]["points"], there["totals"]["average"]) == (20, 10)
    assert against(h, here, "visible") == (100, 0.5, "below")
    assert against(h, there, "visible") == (10, 0.5, "below")
    assert (here["house_id"], house_ids(here)) == (str(h.house), {str(h.house), str(two)})


def test_each_house_has_its_own_way_of_counting(h, two):
    rule(h, "statistics.average_over", "everyone")  # here 200 / 4 = 50; there still 20 / 2
    # 50/55 of 50 and 5/55 of 10 = 45.4545 + 0.9091; 55 / 46.3636 = 1.186
    assert against(h, statistics(h, HR), "visible") == (46.36, 1.186, "above")


@pytest.mark.parametrize(
    ("over", "average", "ratio", "band"),
    [("with_points", 73.33, 0.75, "below"), ("everyone", 55, 1, "on")],  # 220 / 3 and 220 / 4
)
def test_or_everyone_with_the_whole_company(h, two, over, average, ratio, band):
    company_rule(h, "statistics.average", "company")
    company_rule(h, "statistics.average_over", over)
    shown = statistics(h, HR)
    assert (shown["average_of"], shown["totals"]["average"]) == ("company", average)
    assert {row["average"] for row in shown["rows"]} == {average}
    assert against(h, shown, "visible") == (average, ratio, band)


# ---- the bands -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("mine", "theirs", "band"),
    [  # The two make 200, so the average is 100 and the points are the percent.
        (150, 50, "far_above"),
        (149.99, 50.01, "above"),
        (115, 85, "above"),
        (114.99, 85.01, "on"),  # not rounded up to 115
        (100, 100, "on"),
        (85, 115, "on"),
        (84.99, 115.01, "below"),  # not rounded up to 85
    ],
)
def test_the_edge_of_a_band_is_exact(h, crew, mine, theirs, band):
    paid(h, "visible", mine)
    paid(h, "ana", theirs)
    assert row_of(h, statistics(h), "visible")["band"] == band


def test_the_average_is_not_rounded_for_the_band(h, crew):
    """2, 2 and 1: 2 over 1.6667 is exactly 120%. Over the 1.67 on the screen it would be 119.8%."""
    rule(h, "statistics.above", 120)
    for key, points in (("visible", 2), ("ana", 2), ("ben", 1)):
        paid(h, key, points)
    shown = statistics(h)
    assert (row_of(h, shown, "visible")["average"], row_of(h, shown, "visible")["band"]) == (1.67, "above")


def test_when_the_saved_limits_cross_the_higher_band_wins(h, crew):
    rule(h, "statistics.far_above", 110)
    rule(h, "statistics.above", 130)
    paid(h, "visible", 120)
    paid(h, "ana", 80)
    assert row_of(h, statistics(h), "visible")["band"] == "far_above"


def test_a_house_has_its_own_limits_and_all_together_the_companys(h, two):
    """Here "ana" is at 150% and "visible" at 50%."""
    rule(h, "statistics.far_above", 160)
    rule(h, "statistics.below", 40)
    here = statistics(h, HR, house=h.house)
    assert here["bands"] == {"far_above": 160, "above": 115, "below": 40}
    assert (row_of(h, here, "ana")["band"], row_of(h, here, "visible")["band"]) == ("above", "on")
    everywhere = statistics(h, HR)
    assert everywhere["bands"] == {"far_above": 150, "above": 115, "below": 85}
    assert row_of(h, everywhere, "ana")["band"] == "far_above"


# ---- who is in it ----------------------------------------------------------------------


def test_everyone_who_takes_part_is_listed_most_points_first(h, crew):
    paid(h, "ana", 5)
    paid(h, "ben", 30)
    shown = statistics(h)
    assert [row["points"] for row in shown["rows"]] == [30, 5, 0, 0]
    assert set(earned(h, shown)) == {"visible", "ana", "ben", "cara"}  # and not "hidden"


def test_who_left_is_listed_only_with_points(h, crew):
    paid(h, "ana", 5)
    paid(h, "ben", 7, FEB)
    set_status(h, "ana")
    leave_team(h, "ben")
    assert earned(h, statistics(h)) == {"ana": 5, "visible": 0, "cara": 0}
    assert earned(h, statistics(h, period=FEB)) == {"ben": 7, "visible": 0, "cara": 0}


def test_the_month_before(h, crew):
    paid(h, "ana", 10, FEB)
    paid(h, "ben", 20, FEB)
    paid(h, "ana", 40, APRIL)
    shown = statistics(h)
    assert set(shown["before"]) == TOTAL_KEYS
    assert shown["before"] == {
        "points": 30, "average": 15, "done": 2, "on_time": 0, "with_deadline": 0,
    }  # fmt: skip
    # A month without points is a month before all the same.
    before = statistics(h, period=APRIL)["before"]
    assert (before["points"], before["average"]) == (0, None)
    for period in (FEB, "all"):
        assert statistics(h, period=period)["before"] is None, period


# ---- managers and their houses ---------------------------------------------------------


def test_a_manager_sees_their_own_houses(h, two):
    shown = statistics(h)
    assert (house_ids(shown), shown["totals"]["points"]) == ({str(h.house)}, 200)
    assert page(h, "/statistics", LEAD, MARCH, two).status_code == 404
    assert earned(h, statistics(h, "admin empty")) == {"ben": 15, "visible": 5, "ana": 0, "cara": 0}
    # Or those that show it to everyone.
    rule(h, "statistics.visible_to", "everyone", owner_id=two)
    assert house_ids(statistics(h)) == {str(h.house), str(two)}


def test_strikes_count_everywhere_when_the_company_is_shown(h, crew):
    other = second_house(h)
    data(strike(h, "ana"))
    data(strike(h, "ana", "empty", house=other))

    def strikes(house):
        return row_of(h, statistics(h, HR, None, house), "ana")["measures"]["strikes"]

    assert (strikes(h.house), strikes(other), strikes(None)) == (1, 1, 2)


# ---- employees: their own --------------------------------------------------------------


def own(h, key="visible", **asked):
    """The one row of an employee's own page, and the page."""
    shown = statistics(h, key, **asked)
    (row,) = shown["rows"]
    assert row["person"]["id"] == person_id(h, key)
    return row, shown


def test_an_employee_reads_only_about_themselves(h, busy):
    row, shown = own(h, period=None)
    theirs = row_of(h, statistics(h, period=None), "visible")
    assert row == theirs  # their strikes and time included
    assert data(tracker(h, "GET", "/statistics")) == shown
    status = data(portal(h, "GET", "/status"))
    assert (status["statistics"], status["statistics_all"]) == (True, False)


SECRET = [5119, 9446, 4723]  # ana's points, both together, and the average of 4327 and hers


def test_with_two_people_the_average_would_give_the_other_away(h, crew):
    rule(h, *KEPT)
    paid(h, "visible", 4327)
    paid(h, "ana", 5119)
    row, shown = own(h)
    assert (row["points"], row["average"], row["ratio"], row["band"]) == (4327, None, None, None)
    assert numbers_in(shown, SECRET) == set()
    months = data(timeline(h, "visible", "visible"))
    assert numbers_in(months, SECRET) == set() and months["months"][-1]["average"] is None
    # A manager reads it.
    assert against(h, statistics(h), "visible")[0] == 4723


def test_with_three_it_does_not(h, crew):
    rule(h, *KEPT)
    for key, points in (("visible", 10), ("ana", 20), ("ben", 60)):
        paid(h, key, points)
    row, _shown = own(h)
    assert (row["average"], row["band"]) == (30, "below")


def test_people_without_points_never_make_the_group_larger(h, crew):
    """Four take part and all of them count, but 40 over four still tells what the other one got."""
    rule(h, *KEPT)
    rule(h, "statistics.average_over", "everyone")
    paid(h, "visible", 10)
    paid(h, "ana", 30)
    row, _shown = own(h)
    assert (row["average"], row["ratio"], row["band"]) == (None, None, None)
    paid(h, "ben", 20)
    assert own(h)[0]["average"] == 15  # 60 over four


def test_nor_where_the_leaderboard_shows_it_anyway(h, crew):
    paid(h, "visible", 10)
    paid(h, "ana", 30)
    row, _shown = own(h)
    assert (row["average"], row["ratio"], row["band"]) == (20, 0.5, "below")


def test_statistics_of_ones_own_may_be_switched_off(h, two):
    rule(h, "statistics.own", False)
    row, shown = own(h)
    assert (house_ids(shown), row["points"]) == ({str(two)}, 5)
    assert page(h, "/statistics", "visible", MARCH, h.house).status_code == 404
    assert data(portal(h, "GET", "/status"))["statistics"] is True
    rule(h, "statistics.own", False, owner_id=two)
    for side in (portal, tracker):
        assert data(side(h, "GET", "/status"))["statistics"] is False
    assert 400 <= page(h, "/statistics", "visible", MARCH).status_code < 500
    assert 400 <= timeline(h, "visible", "visible").status_code < 500


# ---- employees: everyone ---------------------------------------------------------------


def test_asking_for_everyone_where_only_managers_may(h, busy):
    """Ambiguous: refused, or answered with their own row. Never with a colleague's."""
    response = page(h, "/statistics", "ben", back(), everyone="true")
    if response.status_code == 200:
        assert list(earned(h, data(response))) == ["ben"]
    else:
        assert response.status_code in {403, 404}
    assert timeline(h, "visible", "ben", back()).status_code == 404


def test_colleagues_do_not_read_strikes_or_time(h, busy):
    company_rule(h, "statistics.visible_to", "everyone")
    assert data(portal(h, "GET", "/status", key="ana"))["statistics_all"] is True
    shown = statistics(h, "ana", None, everyone="true")
    assert set(earned(h, shown)) == {"visible", "ana", "ben", "cara"}
    theirs = row_of(h, shown, "visible")["measures"]
    assert (theirs["strikes"], theirs["tracked_seconds"], theirs["done"]) == (None, None, 2)
    # Nor how many bids a colleague sent; how much they won is no secret.
    assert {row["measures"]["bids"] for row in shown["rows"] if name_of(h, row) != "ana"} == {None}
    assert (theirs["won"], row_of(h, shown, "ana")["measures"]["bids"]) == (
        row_of(h, statistics(h, period=None), "visible")["measures"]["won"], 1,
    )  # fmt: skip
    managers = statistics(h, period=None)["rows"]
    assert all(row["measures"]["bids"] is not None for row in managers)
    mine = row_of(h, shown, "ana")["measures"]
    assert (mine["strikes"], mine["tracked_seconds"]) == (0, 120)
    months = data(timeline(h, "visible", "ana", None))["months"]
    assert {
        (one["measures"]["strikes"], one["measures"]["tracked_seconds"], one["measures"]["bids"])
        for one in months
    } == {(None, None, None)}
    # Without asking, it is still their own page.
    assert list(earned(h, statistics(h, "ana", None))) == ["ana"]


# ---- one person, twelve months ---------------------------------------------------------


def test_twelve_months_up_to_the_one_shown(h, crew):
    for key, points, month in (
        ("ana", 99, MARCH.replace("2025", "2024")),  # one too early
        ("ana", 10, "2024-04"), ("ben", 30, "2024-04"), ("ana", 12, FEB), ("ana", 40, MARCH),
        ("ben", 20, MARCH), ("ana", 88, APRIL),
    ):  # fmt: skip
        paid(h, key, points, month)
    shown = data(timeline(h, "ana"))
    assert set(shown) == {"person", "months"} and shown["person"]["id"] == person_id(h, "ana")
    months = shown["months"]
    assert [one["month"] for one in months] == [
        *(f"2024-{number:02}" for number in range(4, 13)), "2025-01", FEB, MARCH,
    ]  # fmt: skip
    assert all(set(one) == {"month", "points", "average", "measures"} for one in months)
    assert [one["points"] for one in months] == [10, *[0] * 9, 12, 40]
    assert [one["average"] for one in months] == [20, *[None] * 9, 12, 30]
    assert months[1]["measures"] == ZERO
    assert [one["measures"]["done"] for one in months] == [1, *[0] * 9, 1, 1]


def test_without_a_period_it_ends_with_this_month(h, crew):
    paid(h, "ana", 7, None)
    for period in (None, "all"):
        months = data(timeline(h, "ana", period=period))["months"]
        assert (len(months), months[-1]["month"], months[-1]["points"]) == (12, back(), 7), period


def test_the_months_agree_with_the_page(h, busy):
    last = data(timeline(h, "visible", period=None))["months"][-1]
    row = row_of(h, statistics(h, period=None), "visible")
    assert (last["points"], last["average"], last["measures"]) == (
        row["points"], row["average"], row["measures"],
    )  # fmt: skip


def test_only_people_the_reader_may_ask_about(h, two):
    for who, key in ((LEAD, "hidden"), (LEAD, "foreign"), (HR, "foreign"), ("visible", "ana")):
        assert timeline(h, key, who).status_code == 404, (who, key)
    for who in (LEAD, "visible"):
        assert page(h, f"/statistics/{nobody()}", who, MARCH).status_code == 404
    assert timeline(h, "ana", LEAD, MARCH, two).status_code == 404  # not their house
    # In another house they earned something that "lead" is not shown.
    assert data(timeline(h, "visible"))["months"][-1]["points"] == 50
    assert data(timeline(h, "visible", HR))["months"][-1]["points"] == 55
    assert data(timeline(h, "visible", "visible"))["months"][-1]["points"] == 55


def test_the_number_of_queries_is_fixed(h, crew):
    company_rule(h, "statistics.visible_to", "everyone")

    def counted():
        return [
            statements(h, call)
            for who in (LEAD, HR, "visible")
            for call in (
                lambda who=who: statistics(h, who),
                lambda who=who: data(timeline(h, "ana", who)),
            )
        ]

    second = second_house(h)
    for house in (h.house, second):
        for month in (FEB, MARCH):
            paid(h, "ana", 5, month, house=house)
    before = counted()
    third = second_house(h)
    for number in range(8):
        add_person(h, f"more{number}")
        for month in ("2024-12", "2025-01", FEB, MARCH):
            paid(h, f"more{number}", number + 1, month, house=(h.house, second, third)[number % 3])
        paid(h, "ana", 1, f"2024-{number + 4:02}")
    assert counted() == before
