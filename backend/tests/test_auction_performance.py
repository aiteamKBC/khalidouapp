"""Spec 023 M5: the rules of ``domain/auction_houses/performance.py`` (contract-m5.md, "Statistics of
a version"), without a database. Every expected number was worked out by hand.
"""

import ast
import inspect
from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from app.domain.auction_houses import performance
from app.domain.auction_houses.performance import (
    Piece,
    Result,
    average,
    days_between,
    late_days,
    posted_points,
    state,
    totals,
    unit_points,
)

STAGES = ("auction", "held", "working", "submitted", "review")


def points(value):
    return None if value is None else Decimal(str(value))


def piece(stage="done", posted: float | None = None, *, active=True, settled=False, **more):
    return Piece(stage=stage, active=active, settled=settled, points=points(posted), **more)


# ---- finished, closed or running -------------------------------------------------------


@pytest.mark.parametrize("stage", STAGES)
def test_running_work_is_where_its_card_is(stage):
    assert state([piece(stage)]) == stage


@pytest.mark.parametrize(
    ("pieces", "expected"),
    [
        ([piece("done", 55)], "done"),
        ([piece("done", 55, active=False)], "done"),  # accepted, then archived
        ([piece("held", active=False)], "closed"),
        ([piece("auction", active=False)], "closed"),
        # Given out in pieces: they carry the work, the task itself does not.
        ([piece("done", settled=True), piece("done", 30), piece("done", 35)], "done"),
        # Some of it was dropped or archived, and the rest accepted.
        ([piece("done", settled=True), piece("done", 30), piece("held", active=False)], "done"),
        # Everything was archived before anyone was paid.
        ([piece("done", settled=True), piece("held", active=False)], "closed"),
        ([piece("done", settled=True), piece("auction", active=False)], "closed"),
        # A task closed with units left over, whose only piece was accepted.
        ([piece("auction", active=False), piece("done", 30)], "done"),
    ],
)
def test_work_that_is_over_is_finished_or_closed(pieces, expected):
    assert state(pieces) == expected


@pytest.mark.parametrize("stage", STAGES)
def test_one_running_piece_keeps_the_version_running(stage):
    for others in (
        [piece("auction", settled=True), piece("done", 30)],
        [piece("auction", settled=True), piece("held", active=False)],
        [piece("auction", active=False), piece("done", 30)],
    ):
        assert state([*others, piece(stage)]) == stage


def test_units_nobody_decided_about_keep_it_running():
    assert state([piece("auction"), piece("done", 30)]) == "auction"


# ---- points ----------------------------------------------------------------------------


def test_points_are_the_sum_of_what_was_posted():
    assert posted_points([]) is None
    assert posted_points([piece("held"), piece("auction")]) is None
    pieces = [piece(settled=True), piece(posted=30.25), piece("held"), piece(posted=35.5)]
    assert posted_points(pieces) == Decimal("65.75")


@pytest.mark.parametrize(
    ("pieces", "expected"),
    [
        # The first is the task itself: 300 on offer are not 300 accepted.
        ([piece(settled=True, units=300), piece(posted=30, units=100)], "0.3"),
        # 109 / 300 = 0.36333...
        ([piece(posted=30, units=100), piece(posted=35, units=100), piece(posted=44, units=100)], "0.36"),
        # 2 / 3 = 0.66666...
        ([piece(posted=2, units=3)], "0.67"),
        # 50 units still being done.
        ([piece(posted=30, units=100), piece("held", units=50)], "0.3"),
        ([piece(posted=30, units=100), piece("held", units=50, active=False)], "0.3"),
    ],
)
def test_the_points_of_one_unit(pieces, expected):
    assert unit_points(pieces) == Decimal(expected)


def test_no_price_for_one_unit_without_units_or_points():
    assert unit_points([piece(posted=55)]) is None
    assert unit_points([piece("held", units=100)]) is None
    assert unit_points([]) is None


# ---- days ------------------------------------------------------------------------------


def at(text):
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


@pytest.mark.parametrize(
    ("first", "last", "expected"),
    [
        ("2031-01-02 08:00", "2031-01-12 20:00", "10.5"),
        ("2031-01-02 00:00", "2031-01-15 09:36", "13.4"),
        ("2031-01-02 08:00", "2031-01-02 08:00", "0"),
        ("2031-01-02 08:00", "2031-01-02 10:00", "0.1"),  # 2 / 24 = 0.0833
        ("2031-01-31 12:00", "2031-02-02 12:00", "2"),
    ],
)
def test_days_from_the_award_to_the_last_posting(first, last, expected):
    assert days_between(at(first), at(last)) == Decimal(expected)


def test_no_days_before_both_ends_are_known():
    now = at("2031-01-02 08:00")
    assert days_between(None, now) is None
    assert days_between(now, None) is None
    assert days_between(None, None) is None


# ---- late ------------------------------------------------------------------------------


def due(deadline, handed_in):
    return piece(
        "submitted",
        deadline=date(2031, 1, deadline) if deadline else None,
        handed_in=date(2031, 1, handed_in) if handed_in else None,
    )


@pytest.mark.parametrize(
    ("pieces", "expected"),
    [
        ([due(10, 9)], 0),
        ([due(10, 10)], 0),
        ([due(10, 13)], 3),
        ([due(10, 9), due(10, 14), due(10, 11)], 4),  # the worst
        ([due(5, 6), due(20, 6)], 1),  # each against its own deadline
        ([due(10, 9), due(10, None)], 0),
        ([due(None, 9), due(10, 12)], 2),
        ([due(None, 9)], None),
        ([due(10, None)], None),
        ([], None),
    ],
)
def test_late_is_the_worst_piece(pieces, expected):
    assert late_days(pieces) == expected


# ---- several versions ------------------------------------------------------------------


def result(state_="done", posted: float | None = 40, **changes):
    base = Result(
        state=state_, points=points(posted), unit_points=None, bids=0, days=points(1), late_days=None,
        tracked_seconds=0, returns=0, tickets=0,
    )  # fmt: skip
    return replace(base, **changes)


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ([1, 2], "1.5"),
        ([1, 1, 2], "1.33"),
        ([1, 2, 2], "1.67"),
        ([None, 3, None], "3"),
        ([0, 0], "0"),
        ([Decimal("60.5"), Decimal(40)], "50.25"),
        ([None], None),
        ([], None),
    ],
)
def test_an_average_is_of_what_is_known(values, expected):
    assert average(values) == points(expected)


def test_totals_of_finished_versions():
    found = totals(
        [
            result(
                posted=60.5, bids=2, days=points(10.5), late_days=0, tracked_seconds=660,
                returns=1, tickets=2,
            ),
            result(posted=40, bids=3, days=points(7.5), late_days=2, tracked_seconds=300),
            result(posted=19.5, bids=2, days=points(3), tracked_seconds=40, unit_points=points(0.4)),
            result(
                "held", None, bids=9, days=None, late_days=5, tracked_seconds=1000, returns=3,
                tickets=3,
            ),
            result("closed", None, bids=9, days=None, late_days=0, tracked_seconds=1000, returns=3),
        ]
    )  # fmt: skip
    assert found.finished == 3
    assert (found.points, found.average_points) == (Decimal(120), Decimal(40))  # 60.5 + 40 + 19.5
    assert found.average_unit_points == Decimal("0.4")
    assert found.average_days == Decimal(7)  # 21 / 3
    assert found.average_bids == Decimal("2.33")  # 7 / 3
    assert (found.on_time, found.with_deadline) == (1, 2)
    assert (found.tracked_seconds, found.returns, found.tickets) == (1000, 1, 2)


def test_a_part_paid_version_still_running_is_in_no_total():
    found = totals([result("held", 30, tracked_seconds=50), result(posted=10)])
    assert (found.finished, found.points, found.tracked_seconds) == (1, Decimal(10), 0)


@pytest.mark.parametrize("results", [[], [result("auction", None)], [result("closed", None)]])
def test_totals_of_nothing_are_empty(results):
    found = totals(results)
    assert (found.finished, found.on_time, found.with_deadline) == (0, 0, 0)
    assert (found.tracked_seconds, found.returns, found.tickets) == (0, 0, 0)
    for empty in (
        found.points, found.average_points, found.average_unit_points, found.average_days,
        found.average_bids,
    ):  # fmt: skip
        assert empty is None


def test_the_rules_know_no_database():
    """M7 uses the same functions on rows of its own."""
    imported = set()
    for node in ast.walk(ast.parse(inspect.getsource(performance))):
        if isinstance(node, ast.ImportFrom):
            imported.add(node.module or "")
        elif isinstance(node, ast.Import):
            imported |= {name.name for name in node.names}
    for name in imported:
        assert not name.startswith(("sqlalchemy", "fastapi", "app.models", "app.services")), name
