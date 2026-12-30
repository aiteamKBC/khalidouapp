"""AI readings of monthly aggregates and of a team's mix (spec 024). Pure rules.

The AI is given only figures the system computed: averages, counts and changes
per topic, with test and team names. Never an id, a person, one person's score
(a figure resting on fewer than three answers is left out) or a test marked
"never sent to the AI". ``validate`` refuses the whole reply when its shape is
wrong, when it states a number that is not in those figures or when it says a
figure moved the other way than it did (``directions``); the caller asks again. Text is never shortened.
"""

import re

from app.domain.assessments import directions, survey_reading
from app.domain.assessments.period_figures import SMALL_GROUP_BELOW

LANGUAGES = ("en", "ar")
SUMMARY_MAX = 1200
POINT_MAX = 600
POINTS_MAX = 6
CHANGES_MAX = 8
MONTH_LISTS = ("changes", "stands_out", "watch")
MIX_LISTS = ("strengths", "gaps", "watch")
MIX = "team_mix"

_LANGUAGE_NAMES = {
    "en": "simple, plain English",
    "ar": "natural Modern Standard Arabic (low = منخفضة, middle = متوسطة, high = مرتفعة)",
}
# Arabic-Indic and Eastern Arabic-Indic digits, and the Arabic decimal sign.
_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫", "01234567890123456789.")

_RULES = (
    "Rules: Base every statement on these figures. Never state a number that is not in the "
    "figures and never compute a new one: no percentages, sums, differences or averages of "
    "your own. Never guess who answered, never single out a person and never guess at causes. "
    "Copy the names of teams and topics as they are written, in every language, and write "
    "every other word in the language asked for, also low, middle and high. Use no "
    "diagnosis and no mental-health wording. Say nothing about pay, promotion, discipline, contracts or "
    "dismissal. Write in {language}. "
)
_MONTH_PROMPT = (
    "You read one month of staff questionnaire results for the HR team of a small company. "
    "You are given only figures the system computed: for each topic of each test the average, "
    "the number of answers, how many answers were low, middle and high, the average and the "
    "change against the earlier month, and the change among the same people. A high score is "
    "good for most topics and bad for some, for example an intention to leave: judge from the "
    "name of the test and the topic. A topic may itself be about pay: you may name it and its "
    "figures, and say nothing more about pay. Where a figure rests on few answers, say that the "
    "evidence is thin. " + _RULES + "Return one JSON object with exactly these "
    "fields: summary (at most 600 characters: the month in short); changes (what changed since "
    "the earlier month); stands_out (what stands out this month, for example answers split "
    "between low and high); watch (what HR should keep an eye on next month). stands_out and "
    "watch are arrays of at most 5 short sentences or pairs of sentences, each at most 300 "
    "characters. changes is an array of at most 8 items, the biggest first, each about ONE topic of the company or "
    "of one team: about (the team name copied exactly, or the company), topic and "
    "direction (copied exactly from the figures) and text (one sentence of at most 300 "
    "characters that names the topic, and the team if it is about one, and says the same direction). Use an empty array when the figures give nothing to say: do not pad."
)
_MIX_PROMPT = (
    "You describe the mix of working traits and interests in one team for the HR team of a "
    "small company, for development only. You are given only figures the system computed about "
    "the team: for each topic the average, how many people have a result and how many are low, "
    "middle and high, beside the company average. Traits are tendencies, not verdicts, and no "
    "trait is better than another. " + _RULES + "Use no digits at all: the figures are shown "
    "beside your text, so write most, some, few or none. mostly says where most of the people "
    "are; when it is mixed, say that the team is mixed. Do not comment on how strong the "
    "evidence is. Follow the criteria that HR wrote, given "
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


CHANGE_KEYS = ("about", "topic", "direction", "text")
_TEXT = {"type": "string"}
_CHANGE = {
    "type": "object",
    "additionalProperties": False,
    "required": list(CHANGE_KEYS),
    "properties": {
        **{key: _TEXT for key in CHANGE_KEYS},
        "direction": {
            "type": "string",
            "enum": [directions.ROSE, directions.FELL, directions.SAME],
        },
    },
}


def reply_schema(kind: str) -> dict:
    fields = lists_of(kind)
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["summary", *fields],
        "properties": {
            "summary": {"type": "string"},
            **{
                field: {
                    "type": "array",
                    "items": _CHANGE if field == "changes" else _TEXT,
                    "maxItems": CHANGES_MAX if field == "changes" else POINTS_MAX,
                }
                for field in fields
            },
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
        if cell["change"] is not None:
            row["direction"] = directions.direction_of(0, cell["change"])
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


def _mostly(row: dict) -> str:
    """Where more than half of the people are, so that an average cannot hide it."""
    for level in ("low", "middle", "high"):
        if row[level] * 2 > row["count"]:
            return level
    return "mixed"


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
            "mostly": _mostly(row),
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


def _moves(payload: dict) -> dict[tuple[str, str], set[str]]:
    """(who, topic) -> directions. Two tests may have a topic of the same name."""
    sides = [(payload.get("team", payload["about"]), payload["topics"])]
    sides += [(row["team"], row["topics"]) for row in payload.get("teams", [])]
    found: dict[tuple[str, str], set[str]] = {}
    for who, topics in sides:
        for topic in topics:
            if "direction" in topic:
                found.setdefault((who, topic["topic"]), set()).add(topic["direction"])
    return found


_ENGLISH_LEVELS = re.compile(r"\b(?:low|middle|high|mostly|mixed|average)\b", re.IGNORECASE)
_ONE_PERSON = re.compile(
    r"\b(?:one|a single|only one) (?:person|member|employee|individual|colleague)\b|"
    r"(?:فرد|شخص|عضو|موظف)(?:ا|اً|ًا)? واحد",
    re.IGNORECASE,
)


def _check_language(texts: list[str], payload: dict, language: str) -> None:
    """Arabic text may hold the names of teams, tests and topics, not English levels."""
    if language != "ar":
        return
    names = {payload.get("team") or ""}
    for topics in (payload["topics"], *(row["topics"] for row in payload.get("teams", []))):
        names |= {topic.get(key) or "" for topic in topics for key in ("topic", "test")}
    names |= {row["team"] for row in payload.get("teams", [])}
    for text in texts:
        for name in sorted(names - {""}, key=len, reverse=True):
            text = text.replace(name, " ")
        if _ENGLISH_LEVELS.search(text):
            raise InvalidReply("mixed_language")


def _change(item, moves: dict, allowed: set[str], main: str) -> dict:
    if not isinstance(item, dict) or set(item) != set(CHANGE_KEYS):
        raise InvalidReply()
    if item["direction"] not in moves.get((item["about"], item["topic"]), ()):
        raise InvalidReply("wrong_direction")
    team = None if item["about"] == main else item["about"]
    text = _text(item["text"], POINT_MAX, allowed)
    if any(name.casefold() not in text.casefold() for name in (item["topic"], team) if name):
        raise InvalidReply("unnamed_topic")
    if directions.sentence_disagrees(text, item["direction"]):
        raise InvalidReply("wrong_direction")
    return {"text": text}


def _check_text(result: dict, moves: dict, main: str) -> None:
    """Each sentence against the teams it names, or ``main`` when it names none.
    A team named earlier in the same text may still be meant."""
    teams = {who for who, _topic in moves}
    texts = [result["summary"], *(row["text"] for name in MONTH_LISTS for row in result[name])]
    for text in texts:
        meant: set[str] = set()
        for sentence in re.split(r"(?<=[.;!?])\s", text):
            named = {who for who in teams - {main} if who.casefold() in sentence.casefold()}
            meant = named or (meant | {main} if meant else set())
            ways: dict[str, set[str]] = {}
            for (who, topic), directions_of in moves.items():
                if who in (meant or {main}):
                    ways.setdefault(topic, set()).update(directions_of)
            if directions.text_disagrees(sentence, ways):
                raise InvalidReply("wrong_direction")


def validate(reply, payload: dict, kind: str, language: str = "en") -> dict:
    """The checked reading, ready to store, or ``InvalidReply``."""
    fields = lists_of(kind)
    if not isinstance(reply, dict) or set(reply) != {"summary", *fields}:
        raise InvalidReply()
    # A mix is described in words; only a digit inside its team's name may appear.
    source = {"team": payload["team"]} if kind == MIX else payload
    allowed = survey_reading.allowed_numbers(source)
    moves = {} if kind == MIX else _moves(payload)
    main = payload.get("team") or payload["about"]
    result: dict = {"summary": _text(reply["summary"], SUMMARY_MAX, allowed)}
    for field in fields:
        points = reply[field]
        if not isinstance(points, list) or len(points) > (
            CHANGES_MAX if field == "changes" else POINTS_MAX
        ):
            raise InvalidReply()
        if field == "changes":
            result[field] = [_change(point, moves, allowed, main) for point in points]
            continue
        texts = [_text(point, POINT_MAX, allowed) for point in points]
        result[field] = texts if kind == MIX else [{"text": text} for text in texts]
    texts = [
        row if isinstance(row, str) else row["text"] for name in fields for row in result[name]
    ]
    _check_language([result["summary"], *texts], payload, language)
    if any(_ONE_PERSON.search(text) for text in [result["summary"], *texts]):
        raise InvalidReply("single_person")
    if kind != MIX:
        _check_text(result, moves, main)
    return result


REFUSALS = {
    "single_person": "it singled out one person",
    "mixed_language": "it used English words such as low, middle, high or mostly in an Arabic text",
    "invalid_reply": "it did not have exactly the agreed fields and lengths",
    "invented_number": "it stated a number that is not allowed",
    "unnamed_topic": "the text of a change did not name its topic, or its team, as "
    "written in the figures",
    "wrong_direction": "it said a figure moved the other way than the figures show",
}
