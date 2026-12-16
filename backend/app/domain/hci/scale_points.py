"""Worded labels on scale points (spec 021). Pure functions.

``scale_labels`` holds the two ends (``min``/``max`` and their Arabic) and,
optionally, ``points``/``points_ar``: one label per point from the lowest up.
A scale is labelled either at its two ends only or at every point.
"""

POINTS_INCOMPLETE = "Question {n}: label every point of the scale, or only the two ends."
NOT_APPLICABLE = "Not applicable"
NA_ANSWER = "na"


def _filled(text) -> bool:
    return isinstance(text, str) and bool(text.strip())


def points_incomplete(labels: dict | None) -> bool:
    """True when per-point labels are given but some point has none."""
    points = (labels or {}).get("points")
    return points is not None and not all(_filled(text) for text in points)


def arabic_points_missing(labels: dict | None) -> bool:
    """True when every point has an English label but not every one has Arabic."""
    labels = labels or {}
    points = labels.get("points")
    if not points or points_incomplete(labels):
        return False
    arabic = labels.get("points_ar") or []
    return len(arabic) != len(points) or not all(_filled(text) for text in arabic)


def shown_points(labels: dict | None, arabic: bool) -> list[str] | None:
    """The per-point labels in the attempt language (English where Arabic is blank)."""
    labels = labels or {}
    points = labels.get("points")
    if not points:
        return None
    if not arabic:
        return list(points)
    translated = labels.get("points_ar") or []
    return [
        (translated[index] if index < len(translated) else "") or text
        for index, text in enumerate(points)
    ]


def point_label(item: dict, value, arabic: bool) -> str:
    """The worded label of one scale point, or "" when that point has none."""
    labels = item.get("scale_labels") or {}
    low, high = item.get("scale_min"), item.get("scale_max")
    try:
        point = int(value)
    except (TypeError, ValueError):
        return ""
    if str(point) != str(value).strip() or low is None or high is None:
        return ""
    points = shown_points(labels, arabic)
    if points is not None:
        index = point - low
        return points[index].strip() if 0 <= index < len(points) else ""
    if point == low:
        return ((labels.get("min_ar") if arabic else "") or labels.get("min") or "").strip()
    if point == high:
        return ((labels.get("max_ar") if arabic else "") or labels.get("max") or "").strip()
    return ""


def scale_answer_text(item: dict, answer, arabic: bool) -> str:
    """How a scale answer reads on the answer sheet: "7, Somewhat enjoy"."""
    if answer is None:
        return ""
    if str(answer).strip().lower() == NA_ANSWER:
        return NOT_APPLICABLE
    label = point_label(item, answer, arabic)
    return f"{answer}, {label}" if label else str(answer)
