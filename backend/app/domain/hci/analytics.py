"""Descriptive aggregates, with no norms, rankings, diagnosis or inferred zeros."""

from math import isfinite
from statistics import mean, median, pstdev

MIN_COHORT = 7
VALID_STATES = {"complete", "assessor_reviewed"}


def valid_entry(entry: dict) -> bool:
    return (
        entry.get("state") in VALID_STATES
        and type(entry.get("score")) in (int, float)
        and isfinite(entry["score"])
    )


def descriptive(values: list[float]) -> dict:
    if len(values) < MIN_COHORT:
        return {"suppressed": True, "reason": "Fewer than seven valid results."}
    return {
        "suppressed": False,
        "valid_n": len(values),
        "mean": round(mean(values), 4),
        "median": round(median(values), 4),
        "standard_deviation": round(pstdev(values), 4),
    }


def aggregate(rows: list[dict]) -> dict:
    dimensions = sorted({name for row in rows for name in row.get("dimensions", {})})
    results = {}
    for name in dimensions:
        entries = [row.get("dimensions", {}).get(name, {}) for row in rows]
        values = [entry["score"] for entry in entries if valid_entry(entry)]
        stats = descriptive(values)
        if not stats["suppressed"]:
            stats["missing_or_unscored_n"] = len(rows) - len(values)
            # A small missing cell is also sensitive; complement suppression
            # avoids revealing it from the cohort size and valid count.
            if 0 < stats["missing_or_unscored_n"] < MIN_COHORT:
                stats = {"suppressed": True, "reason": "Complementary small-cell protection."}
        results[name] = stats
    return {"dimensions": results}


def aggregate_groups(groups: dict[str, list[dict]]) -> tuple[dict, dict | None]:
    statistics = {group: aggregate(rows) for group, rows in groups.items()}
    # A total must not reconstruct a protected department/dimension by subtraction.
    # Legacy/one-cohort reports keep their existing shape rather than duplicating it.
    if len(groups) < 2 or any(len(rows) < MIN_COHORT for rows in groups.values()):
        return statistics, None
    dimensions = {name for stats in statistics.values() for name in stats["dimensions"]}
    if not dimensions or any(
        set(stats["dimensions"]) != dimensions
        or any(value["suppressed"] for value in stats["dimensions"].values())
        for stats in statistics.values()
    ):
        return statistics, None
    # Pool respondent-level eligible results; never average department averages.
    rows = [row for members in groups.values() for row in members]
    total = aggregate(rows)
    if any(value["suppressed"] for value in total["dimensions"].values()):
        return statistics, None
    return statistics, {"cohort_n": len(rows), **total}


def differencing_safe(current: list[set[str]], previous: list[set[str]]) -> bool:
    """No overlapping released slices may isolate one to six people."""
    for left in current:
        for right in previous:
            if left & right:
                differences = (len(left - right), len(right - left))
                if any(0 < size < MIN_COHORT for size in differences):
                    return False
    return True
