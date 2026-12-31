"""One column of a house's board as a list: what to keep and in which order. Plain values only."""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from app.domain.auction_houses.board import AUCTION, HELD, WORKING

PAGE = 50
NOBODY = "none"
# Urgent first. Work without a priority comes after low.
PRIORITY_RANK = {"urgent": 0, "high": 1, "medium": 2, "low": 3}
KINDS = ("single", "bulk", "part", "routine")
SORTS = ("task", "holder", "points", "deadline", "priority", "labels", "kind", "status")
# As the status column reads from top to bottom.
STATUS_RANK = {
    one: rank
    for rank, one in enumerate(
        ("blocked", "came_back", "open", "closed", "not_open", "held", "working", "submitted", "review", "done")
    )
}
# After the work was handed in its deadline is only a date, on the cards too.
DUE = frozenset({AUCTION, HELD, WORKING})


@dataclass(frozen=True)
class Line:
    """``points`` is what this reader is shown: nothing where the price is hidden from them."""

    id: UUID
    title: str
    meaning: str
    status: str
    holder_id: UUID | None
    holder: str | None
    labels: tuple[str, ...]
    priority: str | None
    deadline: date | None
    blocked: bool
    kinds: tuple[str, ...]
    points: float | None = None


@dataclass(frozen=True)
class Wanted:
    text: str = ""
    holder: str | None = None  # an employee's id, or NOBODY
    label: str | None = None
    priority: str | None = None
    due: str | None = None  # "overdue" or "week"
    blocked: bool = False
    kind: str | None = None
    sort: str | None = None  # none is the order of the board
    descending: bool = False


def matches(line: Line, wanted: Wanted, today: date) -> bool:
    text = " ".join(wanted.text.casefold().split())
    if text and not any(text in one.casefold() for one in (line.title, line.holder or "", *line.labels)):
        return False
    if wanted.holder is not None and wanted.holder != (
        str(line.holder_id) if line.holder_id else NOBODY
    ):
        return False
    if wanted.due == "overdue" and not (
        line.deadline and line.deadline < today and line.meaning in DUE
    ):
        return False
    # Seven days from today, today included.
    if wanted.due == "week" and not (
        line.deadline and today <= line.deadline < today + timedelta(days=7)
    ):
        return False
    return (
        (wanted.label is None or wanted.label in line.labels)
        and (wanted.priority is None or line.priority == wanted.priority)
        and (not wanted.blocked or line.blocked)
        and (wanted.kind is None or wanted.kind in line.kinds)
    )


_VALUES: dict[str, Callable[[Line], Any]] = {
    "task": lambda line: line.title.casefold(),
    "holder": lambda line: line.holder.casefold() if line.holder else None,
    "points": lambda line: line.points,
    "deadline": lambda line: line.deadline,
    # Low to urgent, so that descending puts the most pressing first.
    "priority": lambda line: -PRIORITY_RANK[line.priority] if line.priority in PRIORITY_RANK else None,
    "labels": lambda line: ", ".join(line.labels).casefold() or None,
    "kind": lambda line: KINDS.index(line.kinds[0]),
    "status": lambda line: STATUS_RANK[line.status],
}


def arrange(lines: Iterable[Line], wanted: Wanted, today: date) -> list[Line]:
    """``lines`` come in the order of the board, which also settles ties. A line with nothing to sort
    by is last in both directions."""
    kept = [line for line in lines if matches(line, wanted, today)]
    if wanted.sort is None:
        return kept
    value = _VALUES[wanted.sort]
    known = [line for line in kept if value(line) is not None]
    return sorted(known, key=value, reverse=wanted.descending) + [
        line for line in kept if value(line) is None
    ]
