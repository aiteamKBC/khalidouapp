"""AI readings of monthly aggregates and of a team's mix (spec 024). Pure rules.

The AI is given only figures the system computed: averages, counts and changes
per topic, with test and team names. Never an id, a person, one person's score
(a figure resting on fewer than three answers is left out) or a test marked
"never sent to the AI". ``validate`` refuses the whole reply when its shape is
wrong or when it states a number that is not in those figures; the caller asks
again. Text is never shortened.
"""

from app.domain.assessments import survey_reading
from app.domain.assessments.period_figures import SMALL_GROUP_BELOW

LANGUAGES = ("en", "ar")
SUMMARY_MAX = 1200
POINT_MAX = 600
POINTS_MAX = 6
MONTH_LISTS = ("changes", "stands_out", "watch")
MIX_LISTS = ("strengths", "gaps", "watch")
MIX = "team_mix"

_LANGUAGE_NAMES = {"en": "simple, plain English", "ar": "natural Modern Standard Arabic"}
# Arabic-Indic and Eastern Arabic-Indic digits, and the Arabic decimal sign.
_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫", "01234567890123456789.")

_RULES = (
    "Rules: Base every statement on these figures. Never state a number that is not in the "
    "figures and never compute a new one: no percentages, sums, differences or averages of "
    "your own. Never guess who answered, never single out a person and never guess at causes. "
    "Where a figure rests on few answers, say that the evidence is thin. Use no diagnosis and "
    "no mental-health wording. Say nothing about pay, promotion, discipline, contracts or "
    "dismissal. Write in {language}. "
)
_MONTH_PROMPT = (
    "You read one month of staff questionnaire results for the HR team of a small company. "
    "You are given only figures the system computed: for each topic of each test the average, "
    "the number of answers, how many answers were low, middle and high, the average and the "
    "change against the earlier month, and the change among the same people. A high score is "
    "good for most topics and bad for some, for example an intention to leave: judge from the "
    "name of the test and the topic. " + _RULES + "Return one JSON object with exactly these "
    "fields: summary (at most 600 characters: the month in short); changes (what changed since "
    "the earlier month); stands_out (what stands out this month, for example answers split "
    "between low and high); watch (what HR should keep an eye on next month). The last three "
    "are arrays of at most 5 short sentences or pairs of sentences, each at most 300 "
    "characters. Use an empty array when the figures give nothing to say: do not pad."
)
_MIX_PROMPT = (
    "You describe the mix of working traits and interests in one team for the HR team of a "
    "small company, for development only. You are given only figures the system computed about "
    "the team: for each topic the average, how many people have a result and how many are low, "
    "middle and high, beside the company average. Traits are tendencies, not verdicts, and no "
    "trait is better than another. " + _RULES + "Follow the criteria that HR wrote, given "
    "between the markers, as long as they do not go against the rules above.\n"
    "<criteria>\n{criteria}\n</criteria>\n"
    "Return one JSON object with exactly these fields: summary (at most 600 characters: the "
    "mix in short); strengths (strengths of this mix); gaps (what the mix has little of); "
    "watch (what to watch when the team works together). The last three are arrays of at most "
    "5 items, each at most 300 characters. Use an empty array when the figures give nothing "
    "to say: do not pad."
)


class InvalidReply(ValueError):
    """The reply is refused as a whole. ``code`` is safe to store and show."""

    def __init__(self, code: str = "invalid_reply"):
        super().__init__(code)
        self.code = code


def system_prompt(kind: str, language: str, criteria: str = "") -> str:
    name = _LANGUAGE_NAMES[language]
    if kind == MIX:
        # replace, not format, for the criteria: HR's text may hold braces.
        return _MIX_PROMPT.replace("{language}", name).replace("{criteria}", criteria)
    return _MONTH_PROMPT.replace("{language}", name)


def lists_of(kind: str) -> tuple[str, ...]:
    return MIX_LISTS if kind == MIX else MONTH_LISTS


def reply_schema(kind: str) -> dict:
    fields = lists_of(kind)
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["summary", *fields],
        "properties": {
            "summary": {"type": "string"},
            **{field: {"type": "array", "items": {"type": "string"}} for field in fields},
        },
    }


def _topics(cells: dict, dimensions: list[dict], company: dict | None) -> list[dict]:
    rows = []
    for dimension in dimensions:
        cell = cells.get(dimension["key"])
        if cell is None or cell["count"] < SMALL_GROUP_BELOW:
            continue
        row = {
            "test": dimension["test"],
            "topic": dimension["name"],
            "scale": [dimension["scale_min"], dimension["scale_max"]],
            "average": cell["mean"],
            "answers": cell["count"],
            "low": cell["low"],
            "middle": cell["middle"],
            "high": cell["high"],
            "earlier_average": cell["previous_mean"],
            "change": cell["change"],
        }
        if cell["matched_count"] >= SMALL_GROUP_BELOW:
            row["same_people"] = cell["matched_count"]
            row["same_people_change"] = cell["matched_change"]
        if company is not None and dimension["key"] in company:
            row["company_average"] = company[dimension["key"]]["mean"]
        rows.append(row)
    return rows


def month_payload(insights: dict, excluded: set[str], team_key: str | None = None) -> dict | None:
    """What is sent for a company or team month; None when it is too small to read.

    ``insights`` is the insights answer; ``excluded`` holds the ids of tests
    that are never sent to the AI.
    """
    titles = {row["instrument_id"]: row["title"] for row in insights["tests"]}
    dimensions = [
        {**row, "test": titles[row["instrument_id"]]}
        for row in insights["dimensions"]
        if row["instrument_id"] not in excluded
    ]
    names = {row["key"]: row["name"] or "No team" for row in insights["teams"]}
    company = insights["company"]
    cells = company if team_key is None else insights["by_team"].get(team_key, {})
    topics = _topics(cells, dimensions, None if team_key is None else company)
    if not topics:
        return None
    payload = {
        "about": "the company" if team_key is None else "one team",
        "month": insights["period"],
        "earlier_month": insights["compare"],
        "topics": topics,
    }
    if team_key is not None:
        payload["team"] = names[team_key]
        return payload
    teams = [
        {"team": names[key], "topics": rows}
        for key, own in insights["by_team"].items()
        if (rows := _topics(own, dimensions, None))
    ]
    payload["teams"] = teams
    return payload


def mix_payload(team: dict, company: dict, excluded: set[str]) -> dict | None:
    """What is sent about a team's mix; None when the team is too small to describe."""
    if team["too_small"]:
        return None
    overall = {row["key"]: row["mean"] for row in company["mix"]}
    topics = [
        {
            "group": row["group"],
            "topic": row["name"],
            "scale": [row["scale_min"], row["scale_max"]],
            "average": row["mean"],
            "people": row["count"],
            "low": row["low"],
            "middle": row["middle"],
            "high": row["high"],
            "company_average": overall.get(row["key"]),
        }
        for row in team["mix"]
        if row["key"].split(":", 1)[0] not in excluded
    ]
    if not topics:
        return None
    return {"team": team["name"], "people_with_a_profile": team["profiled"], "topics": topics}


def _text(value, limit: int, allowed: set[str]) -> str:
    if not isinstance(value, str):
        raise InvalidReply()
    text = " ".join(value.split())
    if not text or len(text) > limit:
        raise InvalidReply()
    plain = text.translate(_DIGITS)
    if any(sign in plain for sign in "%٪") or survey_reading.unsupported_numbers(plain, allowed):
        raise InvalidReply("invented_number")
    return text


def validate(reply, payload: dict, kind: str) -> dict:
    """The checked reading, ready to store, or ``InvalidReply``."""
    fields = lists_of(kind)
    if not isinstance(reply, dict) or set(reply) != {"summary", *fields}:
        raise InvalidReply()
    allowed = survey_reading.allowed_numbers(payload)
    result: dict = {"summary": _text(reply["summary"], SUMMARY_MAX, allowed)}
    for field in fields:
        points = reply[field]
        if not isinstance(points, list) or len(points) > POINTS_MAX:
            raise InvalidReply()
        texts = [_text(point, POINT_MAX, allowed) for point in points]
        result[field] = texts if kind == MIX else [{"text": text} for text in texts]
    return result
