"""Spec 023 M7: the leaderboard of a month and of all time (contract-m7.md).

Every expected place and figure was worked out by hand. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from decimal import Decimal
from uuid import UUID

import pytest

from auction_points_world import (
    APRIL,
    FEB,
    HR,
    LEAD,
    MARCH,
    PAGES,
    back,
    company_zone,
    earned,
    house_ids,
    leaders,
    page,
    paid,
    ranking,
    row_of,
    timeline,
)
from auction_routine_world import statements
from auction_strike_world import company_rule, second_house
from auction_world import (
    add_person,
    add_team,
    everything,
    nobody,
    person_id,
    set_status,
    tracker,
)
from test_auction_scope import leave_team
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    PERSON_KEYS,
    h,
    make_house,
    portal,
    rule,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionHouseTeam, TaskPointEntry

HIDE = ("leaderboard.visible_to", "managers")
SHOW = ("leaderboard.visible_to", "everyone")
BOARD_KEYS = {"period", "now", "first", "houses", "house_id", "left_out", "rows", "me"}
ROW_KEYS = {"place", "person", "team", "points", "moved", "gain", "trend"}


@pytest.fixture()
def crew(h):
    for key in ("ana", "ben", "cara", "dan"):
        add_person(h, key)


def moves(h, shown):
    """(places gained, points gained) by name. The contract leaves open whether the gain of someone new
    is null or all their points, so None stands for both."""
    found = {}
    for key in earned(h, shown):
        row = row_of(h, shown, key)
        new = row["moved"] is None
        assert not new or row["gain"] in (None, row["points"]), key
        found[key] = (row["moved"], None if new else row["gain"])
    return found


# ---- the ranking -----------------------------------------------------------------------


def test_the_page_is_exactly_this(h, crew):
    paid(h, "visible", 20)
    shown = leaders(h)
    assert set(shown) == BOARD_KEYS
    assert (shown["period"], shown["now"], shown["first"]) == (MARCH, back(), MARCH)
    assert (shown["house_id"], shown["left_out"], shown["me"]) == (None, 0, None)
    assert house_ids(shown) == {str(h.house)}
    (row,) = shown["rows"]  # the four without points are not in it
    assert set(row) == ROW_KEYS and set(row["person"]) == PERSON_KEYS
    assert (row["place"], row["points"], row["team"]["en"]) == (1, 20, "Fixture team")

    mine = leaders(h, "visible")
    assert mine["me"] == person_id(h, "visible")
    assert mine["rows"] == shown["rows"]
    path = "/leaderboard"
    assert data(tracker(h, "GET", path, params={"period": MARCH})) == mine


def test_equal_points_share_a_place_and_stand_by_name(h, crew):
    for key, points in (("dan", 10), ("cara", 30), ("ana", 50), ("ben", 30)):
        paid(h, key, points)
    assert ranking(h, leaders(h)) == [(1, "ana", 50), (2, "ben", 30), (2, "cara", 30), (4, "dan", 10)]


def test_points_are_added_exactly_and_never_rounded(h, crew):
    for points in (0.1, 0.2):
        paid(h, "ana", points)
    paid(h, "ben", 0.29)
    paid(h, "cara", 30.01)
    paid(h, "dan", 30)
    assert ranking(h, leaders(h)) == [
        (1, "cara", 30.01), (2, "dan", 30), (3, "ana", 0.3), (4, "ben", 0.29),
    ]  # fmt: skip


def test_a_month_without_points_is_empty(h, crew):
    shown = leaders(h)
    assert (shown["rows"], shown["first"]) == ([], back())
    paid(h, "ana", 5, FEB)
    shown = leaders(h)
    assert (shown["rows"], shown["first"], shown["period"]) == ([], FEB, MARCH)


# ---- periods ---------------------------------------------------------------------------


def test_without_a_period_it_is_this_month(h, crew):
    paid(h, "ana", 7, None)
    paid(h, "ana", 5, back(1))
    shown = leaders(h, period=None)
    assert (shown["period"], earned(h, shown)) == (back(), {"ana": 7})
    assert shown == leaders(h, period=back())


def test_all_time_is_everything(h, crew):
    for key, points, month in (("ana", 10, FEB), ("ana", 5, APRIL), ("ben", 14, MARCH), ("cara", 1, None)):
        paid(h, key, points, month)
    shown = leaders(h, period="all")
    assert (shown["period"], shown["first"]) == ("all", FEB)
    assert ranking(h, shown) == [(1, "ana", 15), (2, "ben", 14), (3, "cara", 1)]


@pytest.mark.parametrize(
    "period", ["2025-13", "2025-00", "2025-3", "2025", "march", "2025-03-01", "ALL", "9999-12", "next"]
)
def test_a_period_that_is_none_is_refused_everywhere(h, period):
    asked = back(-1) if period == "next" else period
    for who in (LEAD, "visible"):
        answers = [page(h, path, who, asked) for path in PAGES]
        for response in (*answers, timeline(h, "visible", who, asked)):
            assert response.status_code == 422, (who, response.text)
            assert response.json()["error"]["code"] == "BAD_PERIOD"


@pytest.mark.parametrize(
    ("zone", "moment", "month"),
    [
        # March begins in Cairo at 22:00 UTC of 28 February and ends at 22:00 UTC of the 31st.
        ("Africa/Cairo", "2025-02-28 21:59", FEB),
        ("Africa/Cairo", "2025-02-28 22:00", MARCH),
        ("Africa/Cairo", "2025-03-31 21:59", MARCH),
        ("Africa/Cairo", "2025-03-31 22:00", APRIL),
        # In summer it is three hours ahead.
        ("Africa/Cairo", "2025-06-30 20:59", "2025-06"),
        ("Africa/Cairo", "2025-06-30 21:00", "2025-07"),
        # New York is five hours behind on 1 March and four on 1 April.
        ("America/New_York", "2025-03-01 04:59", FEB),
        ("America/New_York", "2025-03-01 05:00", MARCH),
        ("America/New_York", "2025-04-01 03:59", MARCH),
        ("America/New_York", "2025-04-01 04:00", APRIL),
    ],
)
def test_a_month_begins_where_the_company_is(h, crew, zone, moment, month):
    company_zone(h, zone)
    paid(h, "ana", 5, moment)
    for other in (FEB, MARCH, APRIL, "2025-06", "2025-07"):
        shown = leaders(h, period=other)
        assert earned(h, shown) == ({"ana": 5} if other == month else {}), other
        assert shown["first"] == month


# ---- against the month before ----------------------------------------------------------


def test_places_and_points_gained_since_the_month_before(h, crew):
    """February: ben 30, cara 20, ana 10. March: ana 40, ben 30, dan 5."""
    for key, points in (("ana", 10), ("ben", 30), ("cara", 20)):
        paid(h, key, points, FEB)
    for key, points in (("ana", 40), ("ben", 30), ("dan", 5)):
        paid(h, key, points)
    assert moves(h, leaders(h)) == {"ana": (2, 30), "ben": (-1, 0), "dan": (None, None)}
    # Nothing to compare the first month or all time with.
    for period in (FEB, "all"):
        rows = leaders(h, period=period)["rows"]
        assert {(row["moved"], row["gain"]) for row in rows} == {(None, None)}, period


def test_after_a_month_without_points_everyone_is_new(h, crew):
    paid(h, "ana", 10, "2025-01")
    paid(h, "ana", 40)
    assert moves(h, leaders(h)) == {"ana": (None, None)}


def test_the_place_before_is_the_one_in_the_same_houses(h, crew):
    """February in this house: cara 20, ana 10. In all: ben 30, cara 20, ana 10."""
    other = second_house(h)
    paid(h, "ana", 10, FEB)
    paid(h, "cara", 20, FEB)
    paid(h, "ben", 30, FEB, house=other)
    paid(h, "ana", 40)
    paid(h, "cara", 25)
    assert moves(h, leaders(h, HR, house=h.house)) == {"ana": (1, 30), "cara": (-1, 5)}
    assert moves(h, leaders(h, HR)) == {"ana": (2, 30), "cara": (0, 5)}


def test_the_trend_is_six_months_up_to_the_one_shown(h, crew):
    for month, points in (("2024-09", 99), ("2024-11", 7), (FEB, 10), (MARCH, 40), (APRIL, 88)):
        paid(h, "ana", points, month)
    # October to March.
    assert row_of(h, leaders(h), "ana")["trend"] == [0, 7, 0, 0, 10, 40]


def test_the_trend_of_all_time_ends_with_this_month(h, crew):
    paid(h, "ana", 40, None)
    paid(h, "ana", 7, back(2))
    paid(h, "ana", 99, back(6))
    row = row_of(h, leaders(h, period="all"), "ana")
    assert (row["points"], row["trend"]) == (146, [0, 0, 0, 7, 0, 40])


# ---- houses ----------------------------------------------------------------------------


@pytest.fixture()
def two(h, crew):
    """The second house has the same team and is run by "empty". ana: 10 here and 100 there."""
    other = second_house(h)
    paid(h, "ana", 10)
    paid(h, "ben", 50)
    paid(h, "ana", 100, house=other)
    return other


def test_one_house_or_all_of_them_together(h, two):
    shown = leaders(h, HR)
    assert house_ids(shown) == {str(h.house), str(two)}
    assert ranking(h, shown) == [(1, "ana", 110), (2, "ben", 50)]
    here = leaders(h, HR, house=h.house)
    assert (here["house_id"], ranking(h, here)) == (str(h.house), [(1, "ben", 50), (2, "ana", 10)])
    assert house_ids(here) == house_ids(shown)
    assert earned(h, leaders(h, HR, house=two)) == {"ana": 100}


def test_shown_to_everyone_every_reader_sees_both(h, two):
    for who in (LEAD, "admin empty", HR, "admin owner", "visible"):
        shown = leaders(h, who)
        assert (house_ids(shown), shown["left_out"]) == ({str(h.house), str(two)}, 0), who
        assert earned(h, shown) == {"ana": 110, "ben": 50}, who


def test_a_house_may_keep_it_to_its_managers(h, two):
    rule(h, *HIDE, owner_id=two)
    for who in (LEAD, "visible", "ana"):
        shown = leaders(h, who)
        assert (house_ids(shown), shown["left_out"]) == ({str(h.house)}, 1), who
        assert earned(h, shown) == {"ana": 10, "ben": 50}, who  # and no sum that gives it away
        assert page(h, "/leaderboard", who, MARCH, two).status_code == 404, who
    for who in ("admin empty", HR, "admin owner"):
        shown = leaders(h, who)
        assert (shown["left_out"], earned(h, shown)) == (0, {"ana": 110, "ben": 50}), who


def test_the_company_wide_board_follows_the_company(h, two):
    company_rule(h, *HIDE)
    rule(h, *SHOW)  # this house shows its own all the same
    assert earned(h, leaders(h, "visible", house=h.house)) == {"ana": 10, "ben": 50}
    # Ambiguous: how an employee is told that only houses can be chosen. Never the whole company.
    response = page(h, "/leaderboard", "visible", MARCH)
    if response.status_code == 200:
        assert data(response)["house_id"] == str(h.house)
        assert earned(h, data(response)) == {"ana": 10, "ben": 50}
    assert page(h, "/leaderboard", "visible", MARCH, two).status_code == 404
    assert earned(h, leaders(h, HR)) == {"ana": 110, "ben": 50}


def test_kept_from_employees_everywhere_the_page_is_gone(h, two):
    assert data(portal(h, "GET", "/status"))["leaderboard"] is True
    company_rule(h, *HIDE)
    for side in (portal, tracker):
        assert data(side(h, "GET", "/status"))["leaderboard"] is False
    assert 400 <= page(h, "/leaderboard", "visible", MARCH).status_code < 500
    assert page(h, "/leaderboard", "visible", MARCH, h.house).status_code == 404
    assert earned(h, leaders(h, LEAD)) == {"ana": 10, "ben": 50}


def other_teams_house(h, manager="empty"):
    """A house of another team, with "eve" in it."""
    team = add_team(h, "Other team")
    house = make_house(h, "Other house", manager=manager)
    with h.factory() as db:
        db.query(AuctionHouseTeam).filter_by(house_id=house).one().team_id = team
        db.commit()
    add_person(h, "eve", team=team)
    return house


def test_an_employee_chooses_among_the_houses_they_take_part_in(h, crew):
    theirs = other_teams_house(h)
    paid(h, "ana", 10)
    paid(h, "eve", 20, house=theirs)
    shown = leaders(h, "visible")
    assert (house_ids(shown), earned(h, shown)) == ({str(h.house)}, {"ana": 10})
    assert page(h, "/leaderboard", "visible", MARCH, theirs).status_code == 404
    # Points earned there open it.
    paid(h, "visible", 5, house=theirs)
    assert house_ids(leaders(h, "visible")) == {str(h.house), str(theirs)}
    assert earned(h, leaders(h, "visible", house=theirs)) == {"eve": 20, "visible": 5}


def test_who_left_keeps_their_place(h, crew):
    for key, points in (("ana", 30), ("ben", 20), ("visible", 10)):
        paid(h, key, points)
    set_status(h, "ana")
    leave_team(h, "ben")
    expected = [(1, "ana", 30), (2, "ben", 20), (3, "visible", 10)]
    assert ranking(h, leaders(h)) == ranking(h, leaders(h, "visible")) == expected
    # And still finds the house their points came from.
    assert house_ids(leaders(h, "ben")) == {str(h.house)}


def test_another_company_is_another_world(h, crew):
    abroad = make_house(h, "Abroad", everyone=True, manager="foreign", company=h.other_company_id)
    paid(h, "foreign", 90, house=abroad, company=h.other_company_id, admin="foreign")
    paid(h, "ana", 10)
    assert earned(h, leaders(h, HR)) == {"ana": 10}
    assert earned(h, leaders(h, "admin foreign")) == {"foreign": 90}
    assert page(h, "/leaderboard", HR, MARCH, abroad).status_code == 404
    for path in PAGES:
        assert page(h, path, "admin foreign", MARCH, h.house).status_code == 404
        assert page(h, path, HR, MARCH, nobody()).status_code == 404


# ---- what never counts or shows --------------------------------------------------------


def test_points_of_the_old_feature_are_never_in_it(h, crew):
    task_id = paid(h, "ana", 10)
    with h.factory() as db:
        db.add(
            TaskPointEntry(
                company_id=h.company_id, task_id=UUID(task_id), employee_id=h.employees["ana"].id,
                amount=Decimal(700), entry_key="old", reason="Invented",
                admin_user_id=h.admins["lead"].id, created_at=db.query(TaskPointEntry).one().created_at,
            )
        )
        db.commit()
    for period in (MARCH, "all"):
        assert earned(h, leaders(h, period=period)) == {"ana": 10}
        assert page(h, "/statistics", LEAD, period).json()["data"]["totals"]["points"] == 10
    assert data(portal(h, "GET", "/points", key="ana"))["balance"] == 10


def test_it_names_no_task(h, crew):
    paid(h, "ana", 10, title="Quillfeather")
    for who in (LEAD, "visible", "ana"):
        assert "Quillfeather" not in everything(leaders(h, who)), who


def test_the_number_of_queries_is_fixed(h, crew):
    def counted():
        return [
            statements(h, lambda who=who, period=period: leaders(h, who, period))
            for who in (LEAD, HR, "visible")
            for period in (MARCH, "all")
        ]

    # Both a month before and two houses from the start, so that only the numbers grow.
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
    assert counted() == before
