"""Spec 023: a column with many tasks. The board draws the first of them and counts them all; the column's own
page lists every one, 50 at a time, for the managers of the house and for whoever holds the work.

Invented people only. The expected orders are written by hand.
"""

from datetime import date, timedelta
from uuid import UUID, uuid4

import pytest

from auction_world import AGENT, add_person, bulk, give, piece_of, publish_new, run, split
from auction_world import award_units, bid_units, close, on_board
from auction_routine_world import start
from test_assessment_survey import device_headers
from test_auction_tasks import dash, h, join_team, make_house, new, portal, refused, rule  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.domain.auction_houses.column_list import Line, Wanted, arrange, matches
from app.models import Task, TeamMember

TODAY = date(2027, 1, 10)
HELD = "c2"


def titles(answer):
    return [card["title"] for card in answer["cards"]]


def column(h, column_id=HELD, actor="lead", *, house=None, **asked):
    return dash(h, "GET", f"/{house or h.house}/columns/{column_id}", actor, params=asked)


def own_column(h, column_id=HELD, key="visible", *, house=None, **asked):
    return portal(h, "GET", f"/houses/{house or h.house}/columns/{column_id}", key, params=asked)


def many(h, number, person="visible"):
    """``number`` tasks held by one person, written straight to the database: 150 requests take long."""
    first = UUID(give(h, title="Task 000", employee=person, points=10))
    with h.factory() as db:
        task = db.get(Task, first)
        for at in range(1, number):
            db.add(
                Task(
                    company_id=task.company_id, house_id=task.house_id, name=f"Task {at:03}",
                    status="active", stage="held", position=task.position + at, priority=task.priority,
                    assignee_employee_id=task.assignee_employee_id,
                )
            )  # fmt: skip
        db.commit()


# ---- the board -------------------------------------------------------------------------


def test_the_board_draws_the_first_ten_and_counts_them_all(h):
    many(h, 13)
    for answer in (
        data(dash(h, "GET", f"/{h.house}/board")),
        data(portal(h, "GET", f"/work?house_id={h.house}")),
        data(h.client.get(f"{AGENT}/work?house_id={h.house}", headers=device_headers(h))),
    ):
        assert titles(answer) == [f"Task {at:03}" for at in range(10)]
        assert answer["counts"][HELD] == 13
        assert sum(answer["counts"].values()) == 13


def test_each_house_says_how_many_cards_a_column_shows(h):
    rule(h, "board.column_cards", 5)
    many(h, 7)
    board = data(dash(h, "GET", f"/{h.house}/board"))
    assert (len(board["cards"]), board["counts"][HELD]) == (5, 7)


def test_each_column_is_capped_by_itself(h):
    many(h, 12)
    publish_new(h, "For bids")
    board = data(dash(h, "GET", f"/{h.house}/board"))
    assert (len(board["cards"]), board["counts"]["c1"], board["counts"][HELD]) == (11, 1, 12)


def test_all_my_work_is_never_cut(h):
    many(h, 13)
    work = data(portal(h, "GET", "/work"))
    assert (len(work["cards"]), work["counts"]) == (13, {})


def test_a_column_goes_by_deadline_then_by_priority(h):
    for title, deadline, priority in (
        ("No date, low", None, "low"),
        ("No date, urgent", None, "urgent"),
        ("Later, urgent", "2027-02-02", "urgent"),
        ("Soon, none", "2027-02-01", None),
        ("Soon, medium", "2027-02-01", "medium"),
        ("Soon, high", "2027-02-01", "high"),
    ):
        more = {key: value for key, value in (("deadline", deadline), ("priority", priority)) if value}
        new(h, title, **more)
    order = [
        "Soon, high", "Soon, medium", "Soon, none", "Later, urgent", "No date, urgent", "No date, low",
    ]  # fmt: skip
    assert titles(data(dash(h, "GET", f"/{h.house}/board"))) == order
    assert titles(data(portal(h, "GET", f"/work?house_id={h.house}"))) == order
    assert titles(data(column(h))) == titles(data(own_column(h))) == order


# ---- the page --------------------------------------------------------------------------


def test_the_page_comes_fifty_at_a_time(h):
    many(h, 120)
    for read in (column, own_column):
        seen, start_at, sizes = [], 0, []
        while start_at is not None:
            page = data(read(h, start=start_at))
            assert (page["total"], page["found"]) == (120, 120)
            sizes.append(len(page["cards"]))
            seen += titles(page)
            start_at = page["next"]
        assert sizes == [50, 50, 20]
        assert seen == [f"Task {at:03}" for at in range(120)]
        beyond = data(read(h, start=500))
        assert (beyond["cards"], beyond["next"], beyond["found"]) == ([], None, 120)


def test_the_page_holds_the_cards_of_the_board(h):
    new(h, "Alpha", labels=["blue"], priority="high", deadline="2027-02-01")
    page = data(column(h))
    assert page["cards"] == data(dash(h, "GET", f"/{h.house}/board"))["cards"]
    assert page["column"]["id"] == HELD
    assert page["house"]["id"] == str(h.house)
    own = data(own_column(h))
    assert own["cards"] == data(portal(h, "GET", f"/work?house_id={h.house}"))["cards"]


def test_filters_count_what_they_leave_and_what_there_is(h):
    join_team(h)
    in_days = lambda days: (date.today() + timedelta(days=days)).isoformat()  # noqa: E731
    new(h, "Blue late", labels=["blue"], priority="high", deadline=in_days(-3))
    new(h, "Blue soon", labels=["blue", "red"], deadline=in_days(2))
    stuck = new(h, "Red stuck", "hidden", labels=["red"], priority="low", deadline=in_days(40))
    with h.factory() as db:
        db.get(Task, UUID(stuck["id"])).blocked_reason = "Invented"
        db.commit()
    hidden = str(h.employees["hidden"].id)
    for asked, expected in (
        ({}, ["Blue late", "Blue soon", "Red stuck"]),
        ({"q": "BLUE"}, ["Blue late", "Blue soon"]),
        ({"q": h.employees["hidden"].name}, ["Red stuck"]),
        ({"label": "red"}, ["Blue soon", "Red stuck"]),
        ({"holder": hidden}, ["Red stuck"]),
        ({"holder": "none"}, []),
        ({"priority": "high"}, ["Blue late"]),
        ({"due": "overdue"}, ["Blue late"]),
        ({"due": "week"}, ["Blue soon"]),
        ({"blocked": True}, ["Red stuck"]),
        ({"kind": "single"}, ["Blue late", "Blue soon", "Red stuck"]),
        ({"kind": "bulk"}, []),
        ({"label": "blue", "priority": "high"}, ["Blue late"]),
        ({"q": "100%_nothing"}, []),
    ):
        page = data(column(h, **asked))
        assert titles(page) == expected, asked
        assert (page["total"], page["found"]) == (3, len(expected)), asked
        # The choices do not shrink with what is chosen.
        assert [one["id"] for one in page["holders"]].count(hidden) == 1
        assert page["labels"] == ["blue", "red"]


def test_a_word_the_page_does_not_know_is_refused(h):
    for asked in (
        {"sort": "price"}, {"due": "never"}, {"kind": "x"}, {"holder": "ana"}, {"start": -1},
        {"priority": "x"},
    ):  # fmt: skip
        for read in (column, own_column):
            assert read(h, **asked).status_code == 422, asked


def test_each_kind_is_found(h):
    add_person(h, "ana")
    new(h, "Alone")
    top = publish_new(h, "Many", auction=bulk(100, 10))["id"]
    data(bid_units(h, top, "ana", 100, 0.4))
    close(h, top)
    data(award_units(h, top, ("ana", 100)))
    share = piece_of(h, top, "ana")
    publish_new(h, "Many more", auction=bulk())
    publish_new(h, "In parts", auction=split())
    start(h, "Every week")
    open_ones = {
        kind: set(titles(data(column(h, "c1", kind=kind))))
        for kind in ("single", "bulk", "part", "routine")
    }
    assert open_ones == {
        "single": {"Every week"}, "bulk": {"Many more"}, "part": {"In parts"}, "routine": {"Every week"},
    }  # fmt: skip
    # Somebody's share of a quantity is bulk, not a part.
    held = data(column(h, kind="bulk"))
    assert [card["id"] for card in held["cards"]] == [share]
    assert titles(data(column(h, kind="single"))) == ["Alone"]


# ---- who sees what ---------------------------------------------------------------------


def test_only_the_managers_of_the_house_open_its_column(h):
    new(h)
    assert column(h).status_code == column(h, actor="owner").status_code == 200
    refused(column(h, actor="empty"), 404, "HOUSE_NOT_FOUND")
    refused(column(h, actor="foreign"), 404, "HOUSE_NOT_FOUND")
    refused(column(h, "nope"), 404, "COLUMN_NOT_FOUND")
    refused(column(h, house=uuid4()), 404, "HOUSE_NOT_FOUND")


def test_an_employee_sees_only_their_own_work_in_it(h):
    join_team(h)
    new(h, "Mine")
    new(h, "Theirs", "hidden", labels=["secret-label"])
    page = data(own_column(h))
    assert (titles(page), page["total"], page["found"]) == (["Mine"], 1, 1)
    # Nor does a filter say that there is more.
    hidden = h.employees["hidden"]
    for asked in ({"q": "Theirs"}, {"holder": str(hidden.id)}, {"label": "secret-label"}):
        answer = own_column(h, **asked)
        assert data(answer)["found"] == 0
        assert hidden.name not in answer.text and "secret-label" not in answer.text


def test_an_employee_never_opens_the_column_of_the_auctions(h):
    publish_new(h, "For bids")
    refused(own_column(h, "c1"), 404, "COLUMN_NOT_FOUND")


def test_a_house_of_others_is_not_found(h):
    new(h)
    second = make_house(h, "Second house", manager="empty")
    with h.factory() as db:
        db.query(TeamMember).filter_by(employee_id=h.employees["hidden"].id).delete()
        db.commit()
    refused(own_column(h, key="hidden"), 404, "HOUSE_NOT_FOUND")
    refused(own_column(h, key="foreign", house=second), 404, "HOUSE_NOT_FOUND")


def test_the_column_is_gone_while_the_feature_is_off(h, monkeypatch):
    new(h)
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    refused(column(h), 404, "NOT_FOUND")
    refused(own_column(h), 404, "NOT_FOUND")


def test_moving_a_card_works_from_a_capped_column(h):
    many(h, 12)
    last = data(own_column(h))["cards"][-1]
    assert last["id"] not in on_board(h)
    with h.factory() as db:
        # The invented eleven have no award; the first has. Move the one that is really somebody's.
        first = db.query(Task).filter_by(name="Task 000").one().id
    data(portal(h, "POST", f"/tasks/{first}/move", json={"column_id": "c3"}))
    counts = data(dash(h, "GET", f"/{h.house}/board"))["counts"]
    assert (counts[HELD], counts["c3"]) == (11, 1)


# ---- the rules by themselves -----------------------------------------------------------


def line(title="Task", **other):
    values = {
        "id": uuid4(), "title": title, "meaning": "held", "status": "held", "holder_id": None,
        "holder": None, "labels": (), "priority": None, "deadline": None, "blocked": False,
        "kinds": ("single",), "points": None,
    }  # fmt: skip
    return Line(**{**values, **other})


@pytest.mark.parametrize(
    ("days", "meaning", "overdue", "week"),
    [
        (-1, "held", True, False),
        (0, "held", False, True),
        (6, "held", False, True),
        (7, "held", False, False),
        # What was handed in is not late any more.
        (-1, "submitted", False, False),
        (-1, "done", False, False),
    ],
)
def test_overdue_and_this_week(days, meaning, overdue, week):
    one = line(meaning=meaning, deadline=TODAY + timedelta(days=days))
    assert matches(one, Wanted(due="overdue"), TODAY) is overdue
    assert matches(one, Wanted(due="week"), TODAY) is week


def test_what_has_nothing_to_sort_by_is_last_both_ways():
    lines = [line("none"), line("ten", points=10), line("two", points=2.5)]
    up = arrange(lines, Wanted(sort="points"), TODAY)
    down = arrange(lines, Wanted(sort="points", descending=True), TODAY)
    assert [one.title for one in up] == ["two", "ten", "none"]
    assert [one.title for one in down] == ["ten", "two", "none"]


def test_descending_priority_starts_with_the_urgent():
    lines = [line(name, priority=name) for name in ("medium", "urgent", "low", "high")]
    down = arrange(lines, Wanted(sort="priority", descending=True), TODAY)
    assert [one.title for one in down] == ["urgent", "high", "medium", "low"]


def test_equal_rows_keep_the_order_of_the_board():
    lines = [line(str(at), holder="Ana") for at in range(5)]
    for descending in (False, True):
        kept = arrange(lines, Wanted(sort="holder", descending=descending), TODAY)
        assert [one.title for one in kept] == ["0", "1", "2", "3", "4"]


def test_archived_work_is_neither_drawn_nor_counted(h):
    first = give(h)
    give(h)
    data(run(h, first, "archive", reason="Invented", confirm_closes=True))
    board = data(dash(h, "GET", f"/{h.house}/board"))
    assert (len(board["cards"]), board["counts"][HELD], data(column(h))["total"]) == (1, 1, 1)
