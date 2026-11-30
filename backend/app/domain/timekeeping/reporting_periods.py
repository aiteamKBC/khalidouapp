"""The reporting calendar is policy, independent of any transport or database."""

from datetime import date


def reporting_month_bounds(day: date) -> tuple[date, date]:
    """The reporting month containing day, inclusive: the 26th through the 25th."""
    year, month = day.year, day.month
    if day.day >= 26:
        start = date(year, month, 26)
        end = date(year + (month == 12), month % 12 + 1, 25)
    else:
        start = date(year - (month == 1), (month - 2) % 12 + 1, 26)
        end = date(year, month, 25)
    return start, end


def reporting_month_label(day: date) -> date:
    """Payroll labels use the month in which the reporting period ends."""
    return reporting_month_bounds(day)[1].replace(day=1)
