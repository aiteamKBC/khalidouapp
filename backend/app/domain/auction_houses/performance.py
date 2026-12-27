"""What one finished piece of work was like, and several together: each rule once, without SQL.

A version of a routine is a task and every piece cut from it. The pages of a routine use these sums
and so will the statistics page, so the two can never disagree.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal

from app.domain.auction_houses.board import AUCTION, DONE, HELD, REVIEW, SUBMITTED, WORKING

CLOSED = "closed"  # nothing runs any more and nobody was paid
CENT, TENTH = Decimal("0.01"), Decimal("0.1")
DAY_SECONDS = 86_400
STAGES = (AUCTION, HELD, WORKING, SUBMITTED, REVIEW)


@dataclass(frozen=True)
class Piece:
    """One task of the work: the task itself, or something cut from it on any level."""

    stage: str
    active: bool  # not archived
    settled: bool  # given out in pieces, which carry its work
    points: Decimal | None = None  # posted, bonus included. None: nothing posted
    units: int | None = None
    deadline: date | None = None
    handed_in: date | None = None  # the first time, on the company's calendar


@dataclass(frozen=True)
class Result:
    state: str
    points: Decimal | None
    unit_points: Decimal | None
    bids: int | None
    days: Decimal | None
    late_days: int | None
    tracked_seconds: int
    returns: int
    tickets: int


@dataclass(frozen=True)
class Totals:
    finished: int
    points: Decimal | None
    average_points: Decimal | None
    average_unit_points: Decimal | None
    average_days: Decimal | None
    average_bids: Decimal | None
    on_time: int
    with_deadline: int
    tracked_seconds: int
    returns: int
    tickets: int


# ---- one piece of work ---------------------------------------------------------------


def state(pieces: Collection[Piece]) -> str:
    """Where the least advanced part of the work is. ``done``: nothing runs and points were posted,
    also when some pieces were dropped. ``closed``: nothing runs and nothing was ever accepted."""
    running = [
        piece.stage
        for piece in pieces
        if piece.active and not piece.settled and piece.stage != DONE
    ]
    if running:
        return min(running, key=STAGES.index)
    return CLOSED if posted_points(pieces) is None else DONE


def is_over(state_: str) -> bool:
    """Nothing is left to wait for, whether it was accepted or closed."""
    return state_ in (DONE, CLOSED)


def posted_points(pieces: Iterable[Piece]) -> Decimal | None:
    """None until something is posted."""
    posted = [piece.points for piece in pieces if piece.points is not None]
    return sum(posted, Decimal(0)) if posted else None


def unit_points(pieces: Collection[Piece]) -> Decimal | None:
    """The points of one accepted unit on average."""
    points = posted_points(pieces)
    units = sum(piece.units or 0 for piece in pieces if piece.points is not None)
    return None if points is None or not units else _rounded(points / units, CENT)


def days_between(first: datetime | None, last: datetime | None) -> Decimal | None:
    """From being given the work to its last acceptance, with one decimal at most."""
    if first is None or last is None:
        return None
    return _rounded(Decimal(max(0.0, (last - first).total_seconds())) / DAY_SECONDS, TENTH)


def late_days(pieces: Iterable[Piece]) -> int | None:
    """The worst piece counts. None: there was no deadline, or nothing was handed in."""
    late = [
        max(0, (piece.handed_in - piece.deadline).days)
        for piece in pieces
        if piece.handed_in is not None and piece.deadline is not None
    ]
    return max(late, default=None)


# ---- several together ----------------------------------------------------------------


def average(values: Iterable[Decimal | int | None]) -> Decimal | None:
    """Of the values that are known, with up to two decimals."""
    known = [Decimal(value) for value in values if value is not None]
    return _rounded(sum(known, Decimal(0)) / len(known), CENT) if known else None


def totals(results: Sequence[Result]) -> Totals:
    """Finished work only: what is still running has no result yet."""
    done = [result for result in results if result.state == DONE]
    points = [result.points for result in done if result.points is not None]
    late = [result.late_days for result in done if result.late_days is not None]
    return Totals(
        finished=len(done),
        points=sum(points, Decimal(0)) if points else None,
        average_points=average(points),
        average_unit_points=average(result.unit_points for result in done),
        average_days=average(result.days for result in done),
        average_bids=average(result.bids for result in done),
        on_time=sum(days == 0 for days in late),
        with_deadline=len(late),
        tracked_seconds=sum(result.tracked_seconds for result in done),
        returns=sum(result.returns for result in done),
        tickets=sum(result.tickets for result in done),
    )


def _rounded(value: Decimal, step: Decimal) -> Decimal:
    return value.quantize(step, rounding=ROUND_HALF_UP)
