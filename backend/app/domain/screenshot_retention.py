"""Application-wide image lifetime; independent of attendance and account changes."""

from datetime import UTC, datetime, timedelta

SCREENSHOT_RETENTION_DAYS = 30


def screenshot_cutoff(now: datetime) -> datetime:
    return (
        now.replace(tzinfo=UTC) - timedelta(days=30)
        if now.tzinfo is None
        else now.astimezone(UTC) - timedelta(days=30)
    )


def screenshot_is_expired(captured_at: datetime, now: datetime) -> bool:
    captured = (
        captured_at.replace(tzinfo=UTC)
        if captured_at.tzinfo is None
        else captured_at.astimezone(UTC)
    )
    return captured < screenshot_cutoff(now)
