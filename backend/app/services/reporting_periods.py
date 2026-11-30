"""Compatibility imports for existing maintenance tools; policy lives in domain."""

from app.domain.timekeeping.reporting_periods import reporting_month_bounds, reporting_month_label

__all__ = ["reporting_month_bounds", "reporting_month_label"]
