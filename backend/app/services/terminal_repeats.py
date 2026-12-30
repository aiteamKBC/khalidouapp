"""Classify repeats at ingestion so paginated reports and device polling read the same rows."""

from datetime import timedelta
from itertools import batched
from uuid import UUID

from sqlalchemy import DateTime, String, column, select, tuple_, update, values
from sqlalchemy.orm import Session

from app.models import TerminalEvent

WINDOW = timedelta(seconds=5)


def refresh_repeats(db: Session, roster_id: UUID, changed) -> None:
    """Caller owns the roster lock. Rebuild only affected number/day slices.

    A late delivery can move the anchor earlier and make a later event visible
    again. Compare with the first saved time in the group, never its last repeat.
    """
    slices = {
        (number, at.replace(hour=0, minute=0, second=0, microsecond=0)) for number, at in changed
    }
    event = TerminalEvent.__table__.c
    for batch in batched(sorted(slices), 250):
        affected = (
            values(column("num", String), column("lo", DateTime), column("hi", DateTime))
            .data([(n, t, t + timedelta(days=1)) for n, t in batch])
            .cte("affected")
        )
        rows = db.execute(
            select(event.number, event.kind, event.employee_id, event.occurred_at, event.is_repeat)
            .select_from(TerminalEvent.__table__)
            .join(
                affected,
                (event.number == affected.c.num)
                & (event.occurred_at >= affected.c.lo)
                & (event.occurred_at < affected.c.hi),
            )
            .where(event.roster_id == roster_id)
            .order_by(event.occurred_at)
        )
        first = {}
        changes = {True: [], False: []}
        for number, kind, owner, at, previous in rows:
            key = (number, kind, owner, at.date())
            repeat = key in first and at - first[key] <= WINDOW
            if not repeat:
                first[key] = at
            if repeat != previous:
                changes[repeat].append((number, at, kind))
        for repeat, keys in changes.items():
            for chunk in batched(keys, 250):
                db.execute(
                    update(TerminalEvent.__table__)
                    .where(
                        event.roster_id == roster_id,
                        tuple_(event.number, event.occurred_at, event.kind).in_(chunk),
                    )
                    .values(is_repeat=repeat)
                )
