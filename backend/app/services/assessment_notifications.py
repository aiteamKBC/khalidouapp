"""Spec 013 — assessment notifications (portal list, admin list, email).

Owner: agent B. Contract: specs/013-employee-assessments/contracts.md section 4.

- Portal / admin list: one ``TaskNotification`` row (the feed the employee
  portal reads at ``/employee-portal/notifications`` and admins at
  ``/projects/notifications``). The row is written in the caller's transaction;
  the caller commits.
- Email: an ``EmailDelivery`` reservation in the same transaction, delivered
  only after that transaction commits. Existing email rules apply: reserved and
  test domains are refused, the per-recipient cooldown
  (``EMAIL_COOLDOWN_MINUTES``) skips a second assessment email inside the
  window, the development allow-list is enforced at send time, and the testing
  environment stores the reservation as ``suppressed`` and never sends.

Never put answers, other people's scores, survey content or exam codes in
``title``/``body``. Nothing here logs the title or body.
"""

import threading
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import UUID, uuid4

from sqlalchemy import and_, event, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import AdminUser, EmailDelivery, Employee, TaskNotification

KINDS = frozenset(
    {
        "exam_request_submitted",
        "exam_request_decided",
        "exam_code_ready",
        "exam_result_ready",
        "survey_open",
        "survey_reminder",
        "checkin_open",
        "assignment_open",
        # Owner request 13 Dec: assignment-rule due date reminder and overdue notice.
        "assignment_due",
        "assignment_overdue",
        "plan_ready_for_review",
        "plan_published",
    }
)
EMAIL_CATEGORY = "assessment_notification"
TYPE_PREFIX = "assessment."
_PENDING = "assessment_notification_emails"
_HOOKED = "assessment_notification_hooked"
_RESERVED_DOMAINS = {"example.com", "example.net", "example.org"}
_RESERVED_SUFFIXES = {"invalid", "localhost", "test", "example"}


def notify(
    db: Session,
    *,
    company_id: UUID,
    kind: str,
    title: str,
    body: str,
    link: str = "",
    employee_id: UUID | None = None,
    admin_user_id: UUID | None = None,
    email: bool = True,
    dedupe_key: str | None = None,
) -> bool:
    """Queue one notification in the caller's transaction (caller commits).

    Never put answers, scores of other people, survey content or codes in
    ``title``/``body``. Exactly one of ``employee_id`` / ``admin_user_id``.
    ``dedupe_key`` makes a repeated call a no-op (for example one reminder per
    window per day). Returns True when a new list notification was written.
    ``link`` is an app path (``/employee?tab=assessments``); the list row has no
    link column, so it is used in the email only.
    """
    if kind not in KINDS:
        raise ValueError(f"Unknown assessment notification kind: {kind}")
    if (employee_id is None) == (admin_user_id is None):
        raise ValueError("Notify exactly one employee or one admin user.")
    recipient = _recipient(db, company_id, employee_id, admin_user_id)
    if recipient is None:
        return False
    audience = f"e:{employee_id}" if employee_id else f"a:{admin_user_id}"
    scope = dedupe_key or uuid4().hex
    key = "assessment:" + sha256(f"{kind}\0{audience}\0{scope}".encode()).hexdigest()
    if db.scalar(select(TaskNotification.id).where(TaskNotification.dedupe_key == key)):
        return False
    db.add(
        TaskNotification(
            company_id=company_id,
            employee_id=employee_id,
            admin_user_id=admin_user_id,
            notification_type=f"{TYPE_PREFIX}{kind}",
            title=title[:255],
            message=body[:1000],
            dedupe_key=key,
        )
    )
    if email and recipient:
        _reserve_email(db, company_id, recipient, title, body, link, key)
    return True


def notify_many(
    db: Session,
    *,
    company_id: UUID,
    kind: str,
    title: str,
    body: str,
    employee_ids: list[UUID],
    dedupe_scope: str,
    link: str = "",
    email: bool = True,
) -> int:
    """Notify several employees; ``dedupe_scope`` keeps each one to one notice."""
    sent = 0
    for employee_id in employee_ids:
        sent += notify(
            db,
            company_id=company_id,
            kind=kind,
            title=title,
            body=body,
            link=link,
            employee_id=employee_id,
            email=email,
            dedupe_key=dedupe_scope,
        )
    return sent


def _recipient(db, company_id, employee_id, admin_user_id) -> str | None:
    """Email address of an active recipient in this company ("" = no email)."""
    if employee_id is not None:
        row = db.execute(
            select(Employee.email, Employee.status).where(
                Employee.id == employee_id, Employee.company_id == company_id
            )
        ).first()
    else:
        row = db.execute(
            select(AdminUser.email, AdminUser.status).where(
                AdminUser.id == admin_user_id, AdminUser.company_id == company_id
            )
        ).first()
    if row is None or row[1] != "active":
        return None
    return (row[0] or "").strip().lower()


def _blocked(address: str) -> bool:
    domain = address.rpartition("@")[2]
    return (
        not domain or domain in _RESERVED_DOMAINS or domain.rpartition(".")[2] in _RESERVED_SUFFIXES
    )


def _reserve_email(db, company_id, to, title, body, link, key) -> None:
    if _blocked(to):
        return
    cutoff = datetime.now(UTC) - timedelta(minutes=max(1, settings.email_cooldown_minutes))
    recent = db.scalar(
        select(EmailDelivery.id)
        .where(
            EmailDelivery.recipient == to,
            EmailDelivery.category == EMAIL_CATEGORY,
            EmailDelivery.status.in_(["queued", "sent", "suppressed"]),
            EmailDelivery.created_at >= cutoff,
        )
        .limit(1)
    )
    if recent is not None:
        return
    url = f"{settings.app_public_url.rstrip('/')}{link}" if link.startswith("/") else ""
    text = f"{body}\n\nOpen Khaliduo: {url}" if url else body
    testing = settings.app_env.lower() in {"test", "testing"}
    delivery = EmailDelivery(
        company_id=company_id,
        recipient=to,
        category=EMAIL_CATEGORY,
        fingerprint=sha256(f"{EMAIL_CATEGORY}\0{to}\0{key}".encode()).hexdigest(),
        subject=title[:500],
        status="suppressed" if testing else "queued",
    )
    try:
        with db.begin_nested():
            db.add(delivery)
            db.flush()
    except IntegrityError:
        return
    if not testing:
        _after_commit(db, (delivery.id, to, title[:500], text))


def _after_commit(db: Session, message: tuple) -> None:
    """Send only once the caller's transaction is durable; drop on rollback."""
    db.info.setdefault(_PENDING, []).append(message)
    if db.info.get(_HOOKED):
        return
    db.info[_HOOKED] = True

    def deliver(session):
        from app.services.email import _deliver_reserved_email

        for delivery_id, to, subject, text in session.info.pop(_PENDING, []):
            threading.Thread(
                target=_deliver_reserved_email,
                args=(delivery_id, to, subject, text, None),
                daemon=True,
            ).start()

    def discard(session):
        session.info.pop(_PENDING, None)

    event.listen(db, "after_commit", deliver)
    event.listen(db, "after_rollback", discard)


# ---- Desktop feed (device-authenticated) -------------------------------------------

DESKTOP_LIMIT = 20
DESKTOP_FIRST_WINDOW = timedelta(hours=24)
DESKTOP_MAX_WINDOW = timedelta(days=7)
DESKTOP_TYPES = tuple(sorted(f"{TYPE_PREFIX}{kind}" for kind in KINDS))


def _utc_iso(value: datetime) -> str:
    if value.tzinfo is None:  # SQLite returns naive UTC
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat()


def _desktop_cursor(created_at: datetime, row_id: UUID) -> str:
    return f"{_utc_iso(created_at)}|{row_id}"


def parse_desktop_cursor(cursor: str | None) -> tuple[datetime, UUID] | None:
    """``None`` for no cursor; raises ``ValueError`` for a malformed one."""
    if not cursor:
        return None
    stamp, _, raw_id = cursor.partition("|")
    when = datetime.fromisoformat(stamp)
    if when.tzinfo is None:
        when = when.replace(tzinfo=UTC)
    return when.astimezone(UTC), UUID(raw_id)


def desktop_feed(
    db: Session,
    company_id: UUID,
    employee_id: UUID | None,
    cursor: tuple[datetime, UUID] | None,
    current: datetime | None = None,
) -> dict:
    """This employee's assessment notices after ``cursor``, oldest first, at most 20.

    Without a cursor only the last 24 hours are returned; with one, never more
    than 7 days back. Only the employee's own rows in his own company and only
    assessment types. ``cursor`` in the result is what the desktop sends next.
    """
    current = current or datetime.now(UTC)
    floor = current - (DESKTOP_FIRST_WINDOW if cursor is None else DESKTOP_MAX_WINDOW)
    if employee_id is None:
        return {"items": [], "cursor": None, "has_more": False, "server_time": current.isoformat()}
    query = select(
        TaskNotification.id,
        TaskNotification.notification_type,
        TaskNotification.title,
        TaskNotification.message,
        TaskNotification.created_at,
    ).where(
        TaskNotification.company_id == company_id,
        TaskNotification.employee_id == employee_id,
        TaskNotification.notification_type.in_(DESKTOP_TYPES),
        TaskNotification.created_at >= floor,
    )
    if cursor is not None:
        when, last_id = cursor
        query = query.where(
            or_(
                TaskNotification.created_at > when,
                and_(TaskNotification.created_at == when, TaskNotification.id > last_id),
            )
        )
    rows = db.execute(
        query.order_by(TaskNotification.created_at, TaskNotification.id).limit(DESKTOP_LIMIT + 1)
    ).all()
    has_more = len(rows) > DESKTOP_LIMIT
    rows = rows[:DESKTOP_LIMIT]
    items = [
        {
            "id": str(row.id),
            "notification_type": row.notification_type,
            "title": row.title,
            "message": row.message,
            "created_at": _utc_iso(row.created_at),
        }
        for row in rows
    ]
    next_cursor = (
        _desktop_cursor(rows[-1].created_at, rows[-1].id)
        if rows
        else (_desktop_cursor(*cursor) if cursor is not None else None)
    )
    return {
        "items": items,
        "cursor": next_cursor,
        "has_more": has_more,
        "server_time": current.isoformat(),
    }
