"""Monthly questionnaire figures (spec 024, phase 2). Pure, stdlib only.

Scores come from the sealed results, where reversed items are already turned
round. A missing score is left out of every figure; it is never a zero.
"""

from datetime import UTC, date, datetime
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

COMPANY = "company"
NO_TEAM = "no_team"
VARIANTS = ("all", "clean")
TOO_FAST = "too_fast"
SAME_ANSWER = "same_answer"
STRAIGHT_LINE_ITEMS = 8
# A figure resting on fewer answers than this is labelled, never hidden.
SMALL_GROUP_BELOW = 3

_TENTH = Decimal("0.1")
_THOUSANDTH = Decimal("0.001")


def month_of(moment: datetime, timezone: str) -> date:
    """The first day of the calendar month ``moment`` falls in, in ``timezone``."""
    local = moment.astimezone(ZoneInfo(timezone))
    return date(local.year, local.month, 1)


def add_months(period: date, months: int) -> date:
    absolute = period.year * 12 + period.month - 1 + months
    return date(absolute // 12, absolute % 12 + 1, 1)


def month_bounds(period: date, timezone: str) -> tuple[datetime, datetime]:
    """First instant of the month and of the next one, in UTC."""
    zone = ZoneInfo(timezone)
    end = add_months(period, 1)
    return (
        datetime(period.year, period.month, 1, tzinfo=zone).astimezone(UTC),
        datetime(end.year, end.month, 1, tzinfo=zone).astimezone(UTC),
    )


def label(period: date) -> str:
    return period.strftime("%Y-%m")


def number(value) -> Decimal:
    return value if isinstance(value, Decimal) else Decimal(str(value))


def round1(value) -> float | None:
    """One decimal, half away from zero, as every screen shows it."""
    if value is None:
        return None
    rounded = number(value).quantize(_TENTH, rounding=ROUND_HALF_UP)
    return float(rounded) if rounded else 0.0


def change(current, previous) -> float | None:
    """The difference of the two shown figures, so the screen always adds up."""
    if current is None or previous is None:
        return None
    return round1(number(round1(current)) - number(round1(previous)))


def on_ten(score, scale_min, scale_max) -> Decimal:
    """The score on a 1 to 10 footing."""
    low, high = number(scale_min), number(scale_max)
    if (low, high) == (1, 10) or high <= low:
        return number(score)
    return 1 + (number(score) - low) * 9 / (high - low)


def band(score, scale_min=1, scale_max=10) -> str:
    """low 1-4, middle 5-7, high 8-10, after rounding half up to a whole number."""
    whole = on_ten(score, scale_min, scale_max).quantize(Decimal(1), rounding=ROUND_HALF_UP)
    return "low" if whole <= 4 else "middle" if whole <= 7 else "high"


def dimension_scores(result: dict) -> dict[str, dict]:
    """The scored dimensions of a sealed result: score and scale only."""
    return {
        name: {
            "score": entry["score"],
            "scale_min": entry.get("scale_min", 1),
            "scale_max": entry.get("scale_max", 10),
        }
        for name, entry in (result.get("dimensions") or {}).items()
        if entry.get("score") is not None
    }


def quality_flags(answers: dict, seconds: float | None, min_seconds) -> list[str]:
    """``too_fast``: under ``min_seconds`` for each answered question.
    ``same_answer``: one value on every answered scale item, 8 items or more."""
    given = [value for value in answers.values() if value is not None and value != ""]
    flags = []
    if seconds is not None and given and number(seconds) < number(min_seconds) * len(given):
        flags.append(TOO_FAST)
    scale = [value for value in given if type(value) is int]
    if len(scale) >= STRAIGHT_LINE_ITEMS and len(set(scale)) == 1:
        flags.append(SAME_ANSWER)
    return flags


def summarise(scores: list[dict]) -> dict[str, dict]:
    """Figures per dimension over people. ``scores``: one ``dimension_scores`` each.

    The mean is kept to three decimals, cut and not rounded, so rounding it
    again to one decimal gives the same answer as rounding the exact mean.
    """
    found: dict[str, list[dict]] = {}
    for person in scores:
        for name, entry in person.items():
            found.setdefault(name, []).append(entry)
    output = {}
    for name, entries in found.items():
        bands = [band(e["score"], e["scale_min"], e["scale_max"]) for e in entries]
        total = sum((number(entry["score"]) for entry in entries), Decimal(0))
        output[name] = {
            "mean": (total / len(entries)).quantize(_THOUSANDTH, rounding=ROUND_DOWN),
            "answer_count": len(entries),
            "low_count": bands.count("low"),
            "middle_count": bands.count("middle"),
            "high_count": bands.count("high"),
            "scale_min": min(number(entry["scale_min"]) for entry in entries),
            "scale_max": max(number(entry["scale_max"]) for entry in entries),
        }
    return output


def matched_change(pairs: list[tuple]) -> float | None:
    """Mean change over people who answered both months: ``(now, before)`` pairs."""
    if not pairs:
        return None
    total = sum((number(now) - number(before) for now, before in pairs), Decimal(0))
    return round1(total / len(pairs))
