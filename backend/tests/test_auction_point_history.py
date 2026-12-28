"""Spec 023 M7: one's own points: the balance, the months and where each point came from
(contract-m7.md, ``MyPoints`` and ``PointHistory``). Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import timedelta

import pytest

from auction_points_world import FEB, MARCH, back, paid
from auction_strike_world import second_house
from auction_world import (
    accept,
    add_person,
    give,
    hand_in,
    moment,
    run,
    share,
    tracker,
)
from test_auction_scope import leave_team
from test_auction_tasks import h, make_house, portal, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import TaskPointEntry

POINT_KEYS = {"balance", "pending", "houses", "month", "this_month", "last_month", "best"}
ENTRY_KEYS = {"id", "task", "house", "at", "percent", "bonus", "points", "role"}


def points(h, key="visible"):
    return data(portal(h, "GET", "/points", key=key))


def history(h, key="visible", before=None, side=portal):
    params = {"before": before} if before else None
    return data(side(h, "GET", "/points/history", key=key, params=params))


# ---- the page --------------------------------------------------------------------------


def test_without_points(h):
    shown = points(h)
    assert set(shown) == POINT_KEYS
    assert (shown["balance"], shown["pending"], shown["houses"]) == (0, 0, [])
    assert (shown["month"], shown["this_month"], shown["best"]) == (back(), 0, None)
    assert not shown["last_month"]
    assert history(h) == {"items": [], "next": None}


def test_this_month_the_last_and_the_best(h):
    other = second_house(h)
    paid(h, "visible", 10.01, None)
    paid(h, "visible", 5, None, house=other)
    paid(h, "visible", 7.5, back(1))
    paid(h, "visible", 20, FEB)
    paid(h, "visible", 21, FEB, house=other)
    paid(h, "visible", 40, MARCH)
    data(hand_in(h, give(h)))
    shown = points(h)
    # 15.01 + 7.5 + 41 + 40
    assert (shown["balance"], shown["pending"], shown["month"]) == (103.51, 55, back())
    assert (shown["this_month"], shown["last_month"]) == (15.01, 7.5)
    assert shown["best"] == {"month": FEB, "points": 41}  # over both houses
    assert {one["house"]["id"]: (one["points"], one["pending"]) for one in shown["houses"]} == {
        str(h.house): (77.51, 55), str(other): (26, 0),
    }  # fmt: skip
    assert data(tracker(h, "GET", "/points")) == shown


def test_small_amounts_add_up_exactly(h):
    for amount in (0.1, 0.2, 0.01):
        paid(h, "visible", amount, None)
    shown = points(h)
    assert (shown["balance"], shown["this_month"], shown["best"]["points"]) == (0.31, 0.31, 0.31)


def test_the_best_month_begins_where_the_company_is(h):
    """23:30 UTC on 28 February is already March in Cairo."""
    paid(h, "visible", 9, "2025-02-28 23:30")
    assert points(h)["best"] == {"month": MARCH, "points": 9}


# ---- where they came from --------------------------------------------------------------


def test_the_holder_and_a_helper_with_a_bonus(h):
    """55 and 10% are 60.5. 30% of it is 18.15; 42.35 stay with the holder."""
    add_person(h, "ana")
    task_id = give(h, title="Shared work")
    share(h, task_id, "ana", 30)
    data(hand_in(h, task_id))
    assert history(h)["items"] == []  # not before it is accepted
    data(accept(h, task_id, bonus_percent=10, bonus_reason="Invented"))
    # ``bonus`` is how many of these points came from the 10%: 42.35 - 38.5 and 18.15 - 16.5.
    for key, percent, bonus, amount, role in (
        ("visible", 70, 3.85, 42.35, "holder"), ("ana", 30, 1.65, 18.15, "helper"),
    ):  # fmt: skip
        shown = history(h, key)
        (row,) = shown["items"]
        assert set(row) == ENTRY_KEYS and set(row["house"]) == {"id", "name", "everyone", "teams"}
        assert row["task"] == {"id": task_id, "title": "Shared work"}
        assert (row["percent"], row["bonus"], row["points"], row["role"]) == (
            percent, bonus, amount, role,
        )  # fmt: skip
        assert (row["house"]["id"], bool(row["at"])) == (str(h.house), True)
        assert shown["next"] is None
        assert history(h, key, side=tracker) == shown
        assert points(h, key)["balance"] == amount


def test_done_alone_and_without_a_bonus(h):
    paid(h, "visible", 20, title="Alone")
    (row,) = history(h)["items"]
    assert (row["percent"], row["bonus"], row["points"], row["role"]) == (100, 0, 20, "holder")
    assert moment(row["at"]).isoformat() == "2025-03-10T12:00:00+00:00"


def test_twenty_at_a_time_newest_first(h):
    ids = [paid(h, "visible", 1, f"2025-03-10 12:{minute:02}") for minute in range(45)]
    seen, mark, sizes = [], None, []
    while True:
        page = history(h, before=mark)
        seen += [row["task"]["id"] for row in page["items"]]
        sizes.append(len(page["items"]))
        mark = page["next"]
        if mark is None:
            break
        assert len(sizes) < 5
    assert (sizes, seen) == ([20, 20, 5], ids[::-1])


def test_exactly_one_page_has_no_next(h):
    for minute in range(20):
        paid(h, "visible", 1, f"2025-03-10 12:{minute:02}")
    shown = history(h)
    assert (len(shown["items"]), shown["next"]) == (20, None)


def test_points_of_the_same_moment_are_neither_skipped_nor_repeated(h):
    ids = {paid(h, "visible", 1, "2025-03-10 12:00") for _ in range(25)}
    first = history(h)
    second = history(h, before=first["next"])
    found = [row["task"]["id"] for row in (*first["items"], *second["items"])]
    assert (len(found), set(found), second["next"]) == (25, ids, None)


@pytest.mark.parametrize("mark", ["nonsense", "2025-03-10T12:00:00Z_nonsense"])
def test_a_page_that_is_none_is_refused(h, mark):
    response = portal(h, "GET", "/points/history", params={"before": mark})
    assert (response.status_code, response.json()["error"]["code"]) == (422, "INVALID_PAGE")


# ---- only one's own, and only of the houses --------------------------------------------


def test_nobody_elses_and_nothing_of_the_old_feature(h):
    add_person(h, "ana")
    paid(h, "ana", 30, title="Of ana")
    task_id = paid(h, "visible", 20, title="Mine")
    with h.factory() as db:
        entry = db.query(TaskPointEntry).filter_by(employee_id=h.employees["visible"].id).one()
        db.add(
            TaskPointEntry(
                company_id=h.company_id, task_id=entry.task_id, employee_id=entry.employee_id,
                amount=700, entry_key="old", reason="Invented", admin_user_id=entry.admin_user_id,
                created_at=entry.created_at + timedelta(days=1),
            )
        )
        db.commit()
    assert [(row["task"]["id"], row["points"]) for row in history(h)["items"]] == [(task_id, 20)]
    assert (points(h)["balance"], points(h)["best"]["points"]) == (20, 20)


def test_they_stay_when_the_task_is_archived_or_the_person_leaves(h):
    task_id = give(h)
    data(hand_in(h, task_id))
    data(accept(h, task_id))
    data(run(h, task_id, "archive", reason="Invented"))
    leave_team(h)
    assert [row["points"] for row in history(h)["items"]] == [55]
    assert (points(h)["balance"], points(h)["this_month"]) == (55, 55)


def test_a_private_leaderboard_hides_nobodys_own_points(h):
    house = make_house(h, "Quiet house", manager="empty")
    for key, value in (("leaderboard.visible_to", "managers"), ("statistics.own", False)):
        rule(h, key, value, owner_id=house)
    paid(h, "visible", 20, house=house)
    assert (points(h)["balance"], len(history(h)["items"])) == (20, 1)
