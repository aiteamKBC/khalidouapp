"""Spec 024: a person's own trends, statistics and profile. Pure rules.

Input: his submitted questionnaires, newest first, as dictionaries

    {"instrument_id", "title", "title_ar", "family", "group", "code",
     "period": "YYYY-MM", "submitted_at", "ai_excluded",
     "topics": [{"name", "name_ar", "score" | None, "scale_min", "scale_max"}]}

Only the latest attempt of a month counts in a trend or a statistic. Nothing
here knows another person, a team or a company figure.
"""

from decimal import ROUND_HALF_UP, Decimal

from app.domain.assessments import profile_roles


def tenth(value) -> float | None:
    """One decimal, half up; a missing value stays missing."""
    if value is None or isinstance(value, bool):
        return None
    return float(Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def difference(new, old) -> float | None:
    if new is None or old is None:
        return None
    return tenth(Decimal(str(new)) - Decimal(str(old)))


def out_of_ten(score, low, high) -> Decimal:
    """A score moved to the 1 to 10 scale, only to compare different tests."""
    score, low, high = (Decimal(str(value)) for value in (score, low, high))
    return Decimal(1) + (score - low) * Decimal(9) / (high - low) if high > low else Decimal(1)


def previous_month(period: str) -> str:
    year, month = int(period[:4]), int(period[5:7])
    return f"{year - 1}-12" if month == 1 else f"{year}-{month - 1:02d}"


def latest_per_month(attempts: list[dict]) -> dict[str, dict[str, dict]]:
    """{instrument_id: {period: attempt}} from attempts sorted newest first."""
    output: dict[str, dict[str, dict]] = {}
    for attempt in attempts:
        output.setdefault(attempt["instrument_id"], {}).setdefault(attempt["period"], attempt)
    return output


def _head(attempt: dict) -> dict:
    return {key: attempt[key] for key in ("instrument_id", "title", "title_ar", "family", "group")}


def trends(attempts: list[dict], stopped: dict[str, str]) -> list[dict]:
    """A line per topic for every test answered in two or more months."""
    output = []
    for instrument_id, months in latest_per_month(attempts).items():
        if len(months) < 2:
            continue
        newest_first = sorted(months, reverse=True)
        newest = months[newest_first[0]]
        lines: dict[str, dict] = {}
        for period in newest_first:
            for topic in months[period]["topics"]:
                line = lines.setdefault(
                    topic["name"],
                    {
                        **{k: topic[k] for k in ("name", "name_ar", "scale_min", "scale_max")},
                        "points": [],
                    },
                )
                if topic["score"] is not None:
                    line["points"].insert(0, {"period": period, "score": topic["score"]})
        for line in lines.values():
            points = line["points"]
            line["change"] = (
                difference(points[-1]["score"], points[-2]["score"]) if len(points) > 1 else None
            )
        output.append(
            {
                **_head(newest),
                "topics": list(lines.values()),
                "stopped_after": stopped.get(instrument_id),
            }
        )
    return output


def months_in_a_row(periods: set[str], current: str) -> int:
    """Months answered without a gap, up to this month (or last month while this
    month is still empty)."""
    month = current if current in periods else previous_month(current)
    count = 0
    while month in periods:
        count += 1
        month = previous_month(month)
    return count


def statistics(attempts: list[dict], current: str, due: int) -> dict:
    """``attempts`` excludes nothing; topics of ``ai_excluded`` tests are left out
    of highest, lowest, rise and fall."""
    months = latest_per_month(attempts)
    levels, moves = [], []
    for by_month in months.values():
        attempt = by_month.get(current)
        if attempt is None or attempt["ai_excluded"]:
            continue
        before = {
            topic["name"]: topic
            for topic in by_month.get(previous_month(current), {"topics": []})["topics"]
        }
        for topic in attempt["topics"]:
            if topic["score"] is None:
                continue
            level = out_of_ten(topic["score"], topic["scale_min"], topic["scale_max"])
            entry = {"title": attempt["title"], "title_ar": attempt["title_ar"], **topic}
            levels.append((level, entry))
            old = before.get(topic["name"])
            if old is None or old["score"] is None:
                continue
            move = level - out_of_ten(old["score"], old["scale_min"], old["scale_max"])
            moves.append(
                (
                    move,
                    {
                        **entry,
                        "previous": old["score"],
                        "change": difference(topic["score"], old["score"]),
                    },
                )
            )
    highest = max(levels, key=lambda row: row[0], default=None)
    lowest = min(levels, key=lambda row: row[0], default=None)
    rise = max(moves, key=lambda row: row[0], default=None)
    fall = min(moves, key=lambda row: row[0], default=None)
    return {
        "completed_this_month": sum(1 for by_month in months.values() if current in by_month),
        "due_this_month": due,
        "months_in_a_row": months_in_a_row({row["period"] for row in attempts}, current),
        "highest": highest[1] if highest else None,
        # One level everywhere has no lowest topic.
        "lowest": lowest[1] if lowest and lowest[0] < highest[0] else None,
        "rise": rise[1] if rise and rise[0] > 0 else None,
        "fall": fall[1] if fall and fall[0] < 0 else None,
    }


def profile(attempts: list[dict]) -> dict:
    """The latest answer of each part of the profile, on its own scale."""
    parts: dict[str, dict | None] = dict.fromkeys(profile_roles.ROLES)
    for attempt in attempts:
        names = [topic["name"] for topic in attempt["topics"]]
        if attempt["family"] != "person" or attempt["ai_excluded"] or not names:
            continue
        role = profile_roles.role_of(
            attempt["group"], names[0], names, title=attempt["title"], code=attempt["code"]
        )
        if role is not None and parts[role] is None:
            parts[role] = {
                key: attempt[key] for key in ("title", "title_ar", "submitted_at", "topics")
            }
    return parts
