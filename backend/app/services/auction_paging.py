"""One way to page a list by time, newest first, that never skips or repeats a row."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, or_

from app.core.exceptions import ApiError
from app.services.auction_round_common import in_utc


def page_mark(at: datetime, row_id: UUID) -> str:
    """Where a page ended. ``Z``, not ``+00:00``: a plus sign in an address is read as a space."""
    return f"{in_utc(at).replace(tzinfo=None).isoformat()}Z_{row_id}"


def before_mark(mark: str, at: Any, row_id: Any) -> ColumnElement[bool]:
    """SQL condition: the rows after the page that ended at ``mark``."""
    moment, _, last_id = mark.partition("_")
    try:
        when, last = datetime.fromisoformat(moment), UUID(last_id)
    except ValueError:
        when = last = None
    if when is None or last is None or when.tzinfo is None:
        raise ApiError("INVALID_PAGE", "This list has changed. Open it again.", 422)
    return or_(at < when, and_(at == when, row_id < last))
