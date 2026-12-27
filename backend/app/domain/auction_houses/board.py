"""Board rules. They read what a column means, never its name or position."""

from collections.abc import Mapping, Sequence

AUCTION, HELD, WORKING, SUBMITTED, REVIEW, DONE = (
    "auction", "held", "working", "submitted", "review", "done",
)
# The person doing the work moves a card only between these. Every other move is a
# decision (award, submit, accept) with its own button and its own record.
OWN_MOVES = frozenset({HELD, WORKING})
# Work someone still has to finish; counts against the open-task limit.
OPEN_WORK = frozenset({HELD, WORKING, SUBMITTED, REVIEW})
# A tracker may link time to a task only while the person is doing it.
SELECTABLE = OWN_MOVES


def column_for(columns: Sequence[Mapping], meaning: str, column_id: str | None) -> Mapping:
    """Where a card sits: its chosen column while that still fits, else the first that fits."""
    fitting = [column for column in columns if column["meaning"] == meaning]
    return next((column for column in fitting if column["id"] == column_id), fitting[0])


def refusal(
    *, meaning: str, target: str, is_holder: bool, blocked: bool, waiting: bool
) -> str | None:
    """Why a card may not move, as an error code, or None when it may."""
    if not is_holder:
        return "ONLY_HOLDER_MOVES"
    if meaning not in OWN_MOVES or target not in OWN_MOVES:
        return "MOVE_IS_A_DECISION"
    if blocked:
        return "TASK_BLOCKED"
    if waiting and target == WORKING:
        return "WAITING_FOR_DEPENDENCIES"
    return None
