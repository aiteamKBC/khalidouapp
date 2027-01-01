"""What one finished piece of work was like, and several together: each rule once, without SQL.

A version of a routine is a task and every piece cut from it. The pages of a routine use these sums
and so does the statistics page, so the two can never disagree. Below them are the months and the
comparison of people with each other (contract-m7.md).
"""

import re
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from uuid import UUID

from app.domain.auction_houses.board import AUCTION, DONE, HELD, REVIEW, SUBMITTED, WORKING

CLOSED = "closed"  # nothing runs any more and nobody was paid
CENT, TENTH = Decimal("0.01"), Decimal("0.1")
RATIO = Decimal("0.0001")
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
    late_minute: bool = False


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
        max(int(piece.late_minute), (piece.handed_in - piece.deadline).days)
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


# ---- months --------------------------------------------------------------------------

# A month is one whole number, so the month before is always one less.
ALL = "all"
SMALLEST_GROUP = 3  # with two people the average gives away the other one


def month_of(day: date) -> int:
    return day.year * 12 + day.month - 1


def month_text(month: int) -> str:
    return f"{month // 12:04d}-{month % 12 + 1:02d}"


def read_month(text: str) -> int | None:
    """``yyyy-mm``, or None for anything else."""
    if not re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", text):
        return None
    return month_of(date(int(text[:4]), int(text[5:]), 1))


def first_day(month: int) -> date:
    return date(month // 12, month % 12 + 1, 1)


# ---- people beside each other --------------------------------------------------------


def places(points: Mapping[UUID, Decimal]) -> dict[UUID, int]:
    """Equal points share a place, and the next one counts everybody before it: 1, 2, 2, 4."""
    found: dict[UUID, int] = {}
    place, last = 0, None
    ordered = sorted(points.items(), key=lambda item: item[1], reverse=True)
    for position, (who, amount) in enumerate(ordered, start=1):
        if amount != last:
            place, last = position, amount
        found[who] = place
    return found


@dataclass(frozen=True)
class Crowd:
    """The points of one house, or of several together, in one period. ``counting`` is who the
    average is taken over."""

    points: Mapping[UUID, Decimal]
    counting: frozenset[UUID]

    @property
    def total(self) -> Decimal:
        return sum(self.points.values(), Decimal(0))

    @property
    def average(self) -> Fraction | None:
        """Exact, so that a band never depends on rounding. None: nobody counts."""
        return Fraction(self.total) / len(self.counting) if self.counting else None


def crowd(points: Mapping[UUID, Decimal], members: Collection[UUID], *, everyone: bool) -> Crowd:
    """``everyone``: members without points count too. Whoever has points always does, also after
    they left, or their points would lift the average of the others."""
    earned = {who: amount for who, amount in points.items() if amount}
    return Crowd(earned, frozenset(earned).union(members if everyone else ()))


def together(crowds: Iterable[Crowd], members: Collection[UUID], *, everyone: bool) -> Crowd:
    """Several houses as one, each person once."""
    points: dict[UUID, Decimal] = {}
    for one in crowds:
        for who, amount in one.points.items():
            points[who] = points.get(who, Decimal(0)) + amount
    return crowd(points, members, everyone=everyone)


def side_by_side(crowds: Iterable[Crowd]) -> Crowd:
    """Several houses that each say who counts: whoever counts in one of them, once."""
    crowds = list(crowds)
    whole = together(crowds, (), everyone=False)
    return Crowd(whole.points, whole.counting.union(*(one.counting for one in crowds)))


def own_average(
    who: UUID, crowds: Mapping[UUID, Crowd], takes_part_in: Collection[UUID]
) -> tuple[Fraction | None, set[UUID]]:
    """The averages of this person's houses, weighted by where they earned, and which houses are
    in it. Without points: the plain mean over the houses they take part in."""
    weights = {where: one.points[who] for where, one in crowds.items() if who in one.points}
    if not weights:
        weights = {
            where: Decimal(1)
            for where in takes_part_in
            if where in crowds and crowds[where].average is not None
        }
    if not weights:
        return None, set()
    total = sum(
        (Fraction(weight) * (crowds[where].average or 0) for where, weight in weights.items()),
        Fraction(0),
    )
    return total / Fraction(sum(weights.values(), Decimal(0))), set(weights)


def closed_houses(crowds: Mapping[UUID, Crowd], open_to_reader: Collection[UUID]) -> set[UUID]:
    """Houses whose average would tell an employee about one colleague: fewer than three people have
    points, and the reader may not see the points of that house anyway. People without points never
    make a group larger, also where the average counts them."""
    return {
        where
        for where, one in crowds.items()
        if where not in open_to_reader and len(one.points) < SMALLEST_GROUP
    }


def together_is_safe(crowds: Mapping[UUID, Crowd], closed: Collection[UUID]) -> bool:
    """Whether the average of all of them together may be shown. The averages of the open houses are
    known, so whatever is left when they are taken away has to be a group of three as well."""
    if not closed:
        return True
    everyone = {who for one in crowds.values() for who in one.points}
    left = {who for where in closed for who in crowds[where].points}
    return len(everyone) >= SMALLEST_GROUP and (not left or len(left) >= SMALLEST_GROUP)


@dataclass(frozen=True)
class Bands:
    """In percent of the average."""

    far_above: int
    above: int
    below: int


def ratio(points: Decimal, average_: Fraction | None) -> Fraction | None:
    """None without an average, and when nobody has points: nothing over nothing says nothing."""
    return Fraction(points) / average_ if average_ else None


def band(ratio_: Fraction | None, bands: Bands) -> str | None:
    """Read from the top, so when saved limits cross the higher band wins."""
    if ratio_ is None:
        return None
    percent = ratio_ * 100
    if percent >= bands.far_above:
        return "far_above"
    if percent >= bands.above:
        return "above"
    return "below" if percent < bands.below else "on"


def shown(value: Fraction | None, step: Decimal = CENT) -> Decimal | None:
    """An exact fraction as the screens get it."""
    if value is None:
        return None
    return _rounded(Decimal(value.numerator) / Decimal(value.denominator), step)
