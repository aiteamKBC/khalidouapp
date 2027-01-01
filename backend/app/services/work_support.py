"""A support installation authenticates for exactly one configured auction house."""

from datetime import UTC, datetime, timedelta
from secrets import compare_digest

from sqlalchemy import select

from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import AuctionHouse
from app.models.work_flow import WorkRequest
from app.services.work_inbox import receive


def target(db, house_id, bearer):
    configured = settings.work_support_targets.get(str(house_id))
    secret = configured.get_secret_value() if configured else ""
    unique = (
        sum(
            compare_digest(item.get_secret_value().encode(), secret.encode())
            for item in settings.work_support_targets.values()
        )
        == 1
    )
    if (
        not unique
        or len(secret.strip()) < 32
        or not compare_digest(bearer.encode(), ("Bearer " + secret).encode())
    ):
        raise ApiError("NOT_FOUND", "Not found.", 404)
    house = db.scalar(
        select(AuctionHouse).where(
            AuctionHouse.id == house_id,
            AuctionHouse.status == "active",
            AuctionHouse.restricted_review.is_(True),
        )
    )
    if not house:
        raise ApiError("NOT_FOUND", "Not found.", 404)
    return house


def intake(db, house, body):
    return receive(
        db,
        house,
        "support",
        body.reference,
        "Support · " + body.reference,
        "Technical Support · " + body.reference + "\n" + body.summary,
    )


def _scope(house):
    return [
        WorkRequest.house_id == house.id,
        WorkRequest.company_id == house.company_id,
        WorkRequest.source == "support",
        WorkRequest.task_id.is_not(None),
    ]


def claim(db, house):
    now = datetime.now(UTC)
    rows = db.scalars(
        select(WorkRequest)
        .where(
            *_scope(house),
            WorkRequest.state.in_(["close_pending", "awaiting_support"]),
            WorkRequest.retry_at <= now,
        )
        .order_by(WorkRequest.retry_at, WorkRequest.id)
        .limit(10)
        .with_for_update(skip_locked=True)
    ).all()
    for item in rows:
        item.attempts += 1
        item.retry_at = now + timedelta(minutes=min(120, 2 ** min(item.attempts, 7)))
    return [{"reference": r.source_key, "id": str(r.id), "attempt": r.attempts} for r in rows]


def confirm(db, house, body):
    row = db.scalar(
        select(WorkRequest)
        .where(*_scope(house), WorkRequest.id == body.id, WorkRequest.source_key == body.reference)
        .with_for_update()
    )
    if not row or row.state not in {"close_pending", "awaiting_support", "completed"}:
        raise ApiError("NOT_FOUND", "Not found.", 404)
    if row.state != "completed" and body.attempt == row.attempts:
        if body.closed:
            row.state, row.retry_at = "completed", None
        else:
            row.state = "awaiting_support"
            row.retry_at = datetime.now(UTC) + timedelta(hours=2)
    return {"state": row.state}
