"""The AI reading of the staff survey: the figures it is given and the checks on its reply.

Pure rules (owner request of 13 Dec 2026, part B). Every number is computed
here, never by the AI:

- per dimension (instrument code and dimension name): the company mean and
  how many responses scored it;
- per team that respondents named: the mean and count per dimension;
- the company mean per dimension in up to six earlier closed windows, with
  the change from the previous one.

Means are rounded to one decimal. Only these figures, team names and
dimension labels are sent (``ai_payload``): never an individual response, a
name, an employee id or a window id. ``validate`` checks the reply: a wrong
shape refuses the whole reading; a point that cites no dimension, an unknown
dimension or team, or states a number that is not in the figures is dropped.
"""

import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

# A reading resting on fewer responses than this is "based on very little data".
LOW_DATA = 5
EARLIER_WINDOWS = 6
SUMMARY_MAX = 600
TITLE_MAX = 80
DETAIL_MAX = 400
POINTS_MAX = 6
ACTIONS_MAX = 5
POINT_LISTS = ("strengths", "concerns", "team_differences", "changes")
PRIORITIES = ("high", "medium", "low")
REPLY_FIELDS = frozenset({"summary", *POINT_LISTS, "actions"})
POINT_FIELDS = frozenset({"title", "detail", "dimensions", "teams"})
ACTION_FIELDS = POINT_FIELDS | {"priority"}

SYSTEM_PROMPT = (
    "You read the results of a monthly staff survey for the HR team of a small company. "
    "You are given only figures the system computed: for each dimension (an instrument "
    "code and a dimension name) the company mean and how many responses it rests on; the "
    "same for each team that respondents chose; and the company mean in up to six earlier "
    "monthly windows, with the change from the previous one. Scores run from 1 to 10. For "
    "most dimensions a higher score is better; for some (for example an intention to "
    "leave) a higher score is worse: judge from the dimension name. "
    "Base every statement on these figures. Never state a number that is not in the "
    "figures and never compute new numbers (no percentages, differences or averages of "
    "your own). Never guess who answered or single out a person. Where a figure rests on "
    "few responses, say the evidence is thin. "
    "Return one JSON object with exactly these fields: "
    "summary (plain English, at most 600 characters: what stands out overall); "
    "strengths, concerns, team_differences and changes (each an array of at most 6 points "
    '{"title", "detail", "dimensions", "teams"}: title at most 80 characters, detail at '
    "most 400 characters, dimensions the dimension keys the point rests on, exactly as "
    "given (at least one), teams the team names it is about, exactly as given, or an "
    "empty array); "
    'actions (an array of at most 5 {"title", "detail", "priority", "dimensions", '
    '"teams"}, practical steps HR could take, priority high, medium or low). '
    "Use empty arrays when the figures give nothing for a field: do not pad."
)

_NUMBER = re.compile(r"\d+(?:\.\d+)?")
# "out of 10", "7.3/10", "1 to 10", "1-10", "10-point": the answer scale, not a figure.
_SCALE = re.compile(r"(?i)\bout of 10\b|/\s*10\b|\b1\s*(?:-|–|—|to)\s*10\b|\b10[- ]point\b")


class InvalidReply(ValueError):
    """The reply does not have the agreed shape: the whole reading is refused."""

    code = "invalid_reply"


def round1(value: float) -> float:
    """One decimal, half away from zero (7.25 -> 7.3), as the screen shows it."""
    return float(Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def low_data(response_count: int) -> bool:
    return response_count < LOW_DATA


def dimension_stats(scored: list[dict]) -> dict[str, dict]:
    """Per dimension key: ``{"mean", "responses"}`` over the responses that scored it.

    ``scored`` holds one ``{dimension_key: score|None}`` per response. A
    dimension nobody scored has mean ``None`` and 0 responses, never zero.
    """
    values: dict[str, list[float]] = {}
    for response in scored:
        for key, value in response.items():
            bucket = values.setdefault(key, [])
            if value is not None:
                bucket.append(float(value))
    return {
        key: {
            "mean": round1(sum(found) / len(found)) if found else None,
            "responses": len(found),
        }
        for key, found in sorted(values.items())
    }


def _rows(stats: dict[str, dict]) -> list[dict]:
    return [
        {"key": key, "mean": entry["mean"], "responses": entry["responses"]}
        for key, entry in stats.items()
        if entry["mean"] is not None
    ]


def _unique_names(teams: list[tuple[str, str, list[dict]]]) -> list[tuple[str, str, list[dict]]]:
    """Team names are how the AI cites a team, so two teams never share one."""
    seen: dict[str, int] = {}
    named = []
    for team_id, name, scored in sorted(teams, key=lambda team: (team[1], team[0])):
        seen[name] = seen.get(name, 0) + 1
        named.append((team_id, name if seen[name] == 1 else f"{name} ({seen[name]})", scored))
    return named


def build_figures(
    *,
    period: str,
    company: list[dict],
    teams: list[tuple[str, str, list[dict]]],
    earlier: list[tuple[str, list[dict]]],
) -> dict:
    """Everything the reading rests on.

    ``company``: one scores mapping per response. ``teams``: ``(team_id, name,
    scores of its responses)`` for teams respondents named. ``earlier``:
    ``(period, scores)`` of earlier closed windows, newest first (at most six
    are used; windows with no response are skipped).
    """
    stats = dimension_stats(company)
    keys = [key for key, entry in stats.items() if entry["mean"] is not None]
    earlier_rows = []
    for earlier_period, scored in earlier:
        rows = [{"key": row["key"], "mean": row["mean"]} for row in _rows(dimension_stats(scored))]
        if rows:
            earlier_rows.append(
                {"period": earlier_period, "response_count": len(scored), "dimensions": rows}
            )
        if len(earlier_rows) == EARLIER_WINDOWS:
            break
    changes = []
    if earlier_rows:
        previous = {row["key"]: row["mean"] for row in earlier_rows[0]["dimensions"]}
        for key in keys:
            if key in previous:
                changes.append(
                    {
                        "key": key,
                        "previous_period": earlier_rows[0]["period"],
                        "previous_mean": previous[key],
                        "mean": stats[key]["mean"],
                        "change": round1(stats[key]["mean"] - previous[key]),
                    }
                )
    return {
        "period": period,
        "response_count": len(company),
        "dimensions": [
            {
                "key": key,
                "instrument_code": key.split(":", 1)[0],
                "dimension": key.split(":", 1)[-1],
            }
            for key in keys
        ],
        "company": _rows(stats),
        "teams": [
            {
                "team_id": team_id,
                "name": name,
                "response_count": len(scored),
                "dimensions": _rows(dimension_stats(scored)),
            }
            for team_id, name, scored in _unique_names(teams)
            if scored
        ],
        "earlier_windows": earlier_rows,
        "change_from_previous": changes,
    }


def ai_payload(figures: dict) -> dict:
    """What is sent to OpenAI: the figures without any id."""
    return {
        "period": figures["period"],
        "response_count": figures["response_count"],
        "dimensions": [
            {"key": row["key"], "label": f"{row['instrument_code']} {row['dimension']}"}
            for row in figures["dimensions"]
        ],
        "company": figures["company"],
        "teams": [
            {key: value for key, value in team.items() if key != "team_id"}
            for team in figures["teams"]
        ],
        "earlier_windows": figures["earlier_windows"],
        "change_from_previous": figures["change_from_previous"],
    }


def normalise_number(text: str) -> str | None:
    """``"7.30"`` -> ``"7.3"``, ``"07"`` -> ``"7"``, ``"8.0"`` -> ``"8"``."""
    try:
        value = abs(Decimal(text))
    except InvalidOperation:
        return None
    if value == value.to_integral_value():
        return str(int(value))
    return format(value.normalize(), "f")


def _numbers_in(value, found: set[str]) -> None:
    if isinstance(value, bool) or value is None:
        return
    if isinstance(value, int | float):
        normal = normalise_number(str(value))
        if normal is not None:
            found.add(normal)
    elif isinstance(value, str):
        for match in _NUMBER.findall(value):
            normal = normalise_number(match)
            if normal is not None:
                found.add(normal)
    elif isinstance(value, dict):
        for key, item in value.items():
            if key != "team_id":
                _numbers_in(item, found)
    elif isinstance(value, list):
        for item in value:
            _numbers_in(item, found)


def allowed_numbers(figures: dict) -> set[str]:
    """Every number the figures contain (means, counts, changes, periods, names)."""
    found: set[str] = set()
    _numbers_in(figures, found)
    return found


def unsupported_numbers(text: str, allowed: set[str]) -> list[str]:
    """Numbers in ``text`` that are not in the figures (scale words excepted)."""
    cleaned = _SCALE.sub(" ", text)
    return [
        match
        for match in _NUMBER.findall(cleaned)
        if normalise_number(match) is not None and normalise_number(match) not in allowed
    ]


def _text(value, limit: int, *, required: bool) -> str:
    if not isinstance(value, str):
        raise InvalidReply("A text field is not a string.")
    value = value.strip()
    if len(value) > limit or (required and not value):
        raise InvalidReply("A text field is empty or too long.")
    return value


def _names(value) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise InvalidReply("A citation list is not a list of strings.")
    return list(dict.fromkeys(item.strip() for item in value))


def _shape(items, limit: int, fields: frozenset[str]) -> list[dict]:
    """Check one list's shape; any problem refuses the whole reading."""
    if not isinstance(items, list) or len(items) > limit:
        raise InvalidReply("A list is missing or too long.")
    points = []
    for item in items:
        if not isinstance(item, dict) or set(item) != fields:
            raise InvalidReply("A point has unknown or missing fields.")
        point = {
            "title": _text(item["title"], TITLE_MAX, required=True),
            "detail": _text(item["detail"], DETAIL_MAX, required=False),
            "dimensions": _names(item["dimensions"]),
            "teams": _names(item["teams"]),
        }
        if "priority" in fields:
            if item["priority"] not in PRIORITIES:
                raise InvalidReply("An action has an unknown priority.")
            point["priority"] = item["priority"]
        points.append(point)
    return points


def validate(reply, figures: dict) -> dict:
    """The checked reading, ready to store.

    Raises ``InvalidReply`` when the reply has unknown fields or wrong types.
    Drops (and counts in ``dropped``) each point that cites no dimension,
    cites a dimension or team not in the figures, or states a number that is
    not in the figures. A summary with such a number is blanked and counted.
    Each kept point carries ``evidence``: the responses each cited dimension
    and team rests on.
    """
    if not isinstance(reply, dict) or set(reply) != REPLY_FIELDS:
        raise InvalidReply("The reply has unknown or missing fields.")
    summary = _text(reply["summary"], SUMMARY_MAX, required=False)
    shaped = {field: _shape(reply[field], POINTS_MAX, POINT_FIELDS) for field in POINT_LISTS}
    shaped["actions"] = _shape(reply["actions"], ACTIONS_MAX, ACTION_FIELDS)
    allowed = allowed_numbers(figures)
    company = {row["key"]: row["responses"] for row in figures["company"]}
    teams = {team["name"]: team for team in figures["teams"]}
    dropped = 0
    if unsupported_numbers(summary, allowed):
        summary, dropped = "", 1
    result: dict = {"summary": summary}
    for field, points in shaped.items():
        kept = []
        for point in points:
            if (
                not point["dimensions"]
                or any(key not in company for key in point["dimensions"])
                or any(name not in teams for name in point["teams"])
                or unsupported_numbers(f"{point['title']} {point['detail']}", allowed)
            ):
                dropped += 1
                continue
            point["evidence"] = {
                "dimensions": [
                    {"key": key, "responses": company[key]} for key in point["dimensions"]
                ],
                "teams": [
                    {
                        "name": name,
                        "team_id": teams[name]["team_id"],
                        "responses": teams[name]["response_count"],
                    }
                    for name in point["teams"]
                ],
            }
            kept.append(point)
        result[field] = kept
    result["dropped"] = dropped
    return result
