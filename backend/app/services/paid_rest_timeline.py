"""Compatibility imports for maintenance tools; calculations live in domain."""

from app.domain.timekeeping.paid_rest import mark_paid_rest, paid_rest_seconds

__all__ = ["mark_paid_rest", "paid_rest_seconds"]
