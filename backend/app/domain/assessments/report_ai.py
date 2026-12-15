"""Spec 016: the AI manager summary of a person's assessment report. Pure rules.

The AI writes text only. Every score, count and pass mark in the report is
rendered by the backend from saved results; the AI is given those figures
(``build_payload``) and its reply is checked (``validate_reply``):

- the agreed shape ``{overview, strengths[], needs_checking[], next_step}``;
- word limits: the prompt asks for overview <= 70 words, at most 3 strengths
  and 3 points to check of <= 25 words each, next step <= 40 words. A field up
  to 1.5x its limit is accepted whole (only whitespace is normalised); longer
  text or more than 3 points is refused with a fixed reason and the caller
  retries. Text is never shortened and no ellipsis is ever added;
- no digit string (Western, Arabic-Indic or Eastern Arabic-Indic, normalised
  to ASCII first) that is not in the supplied payload;
- no hiring decision, personality or psychological wording in either language.

The payload carries test names, levels, pass marks, scores, sections and each
question's outcome, text, section and feedback. It never carries pictures,
email, phone, employee code, any id or an answer key (keys appear only as the
right / wrong outcome).
"""

import re

LANGUAGES = ("en", "ar")
OVERVIEW_WORDS = 70
POINT_WORDS = 25
POINTS_MAX = 3
NEXT_STEP_WORDS = 40
# A reply may run this far past a word limit and still be kept whole.
WORD_SLACK = 1.5
REPLY_FIELDS = ("overview", "strengths", "needs_checking", "next_step")

REPLY_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": list(REPLY_FIELDS),
    "properties": {
        "overview": {"type": "string"},
        "strengths": {"type": "array", "items": {"type": "string"}, "maxItems": POINTS_MAX},
        "needs_checking": {"type": "array", "items": {"type": "string"}, "maxItems": POINTS_MAX},
        "next_step": {"type": "string"},
    },
}

_LANGUAGE_NAMES = {"en": "plain English", "ar": "clear Modern Standard Arabic"}

_PROMPT = (
    "You write a short reading of one person's test results for their manager at a small "
    "company. You are given only results the system already computed: for each test its "
    "name, level, pass mark, total score, pass or not yet, section scores, the marker's "
    "feedback, and for each question its text, section and outcome (correct, wrong, not "
    "answered, or a mark within a range). "
    "Rules: Base every statement on these results. Do not write any numbers or scores in "
    "your text: the report shows the figures next to your words. Do not combine or average "
    "different tests into one overall score; speak about each test on its own. Do not make "
    "or suggest a hiring, selection or rejection decision. Do not describe personality, "
    "character, intelligence, mental state or anything psychological; describe only what "
    "the answers show about the tested knowledge and skills. Do not guess at causes. "
    "Write in {language}. "
    "Return one JSON object with exactly these fields: "
    "overview (at most 70 words: what the results show overall); "
    "strengths (an array of at most 3 short points, each at most 25 words: topics answered "
    "well); "
    "needs_checking (an array of at most 3 short points, each at most 25 words: topics "
    "answered poorly or worth checking in conversation); "
    "next_step (at most 40 words: one practical next step for the manager, such as a topic "
    "to discuss or practise). Use an empty array when there is nothing to say: do not pad. "
    "Write complete sentences; stay within the word limits."
)

# Words the reply may never contain. English as whole words; Arabic as parts of
# a word, because Arabic attaches prefixes (ال، و، ب، ل) and suffixes.
_FORBIDDEN_EN = re.compile(
    r"(?i)\b(?:hire[sd]?|hiring|hireable|rehire\w*|reject\w*|personalit(?:y|ies)|iq|"
    r"psycholog\w*|psychometric\w*)\b"
)
_FORBIDDEN_AR = (
    "توظيف",
    "توظيفه",
    "تعيين",
    "رفض",
    "مرفوض",
    "شخصية",
    "شخصيته",
    "نفسي",
    "نفسية",
    "حاصل الذكاء",
    "معامل الذكاء",
)

# Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) to ASCII.
_DIGITS = str.maketrans(
    "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹",
    "01234567890123456789",
)
_DIGIT_RUN = re.compile(r"[0-9]+")

_OUTCOMES = {
    "correct": "correct",
    "wrong": "wrong",
    "blank": "not answered",
    "marked": "marked",
    "awaiting_marking": "awaiting marking",
    "unscored": "not scored",
}


def system_prompt(language: str) -> str:
    """The fixed instructions; ``language`` is the report language (en | ar)."""
    if language not in LANGUAGES:
        raise ValueError("unsupported language")
    return _PROMPT.format(language=_LANGUAGE_NAMES[language])


def _number(value):
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int | float):
        return float(value)
    return float(str(value))


def _question(item: dict) -> dict:
    row = {
        "number": item.get("number"),
        "section": item.get("section") or "",
        "question": item.get("prompt") or "",
        "outcome": _OUTCOMES.get(item.get("outcome", ""), "not scored"),
    }
    if item.get("mark") is not None:
        row["mark"] = _number(item["mark"])
        row["mark_range"] = [_number(item.get("mark_min")), _number(item.get("mark_max"))]
    if item.get("feedback"):
        row["feedback"] = item["feedback"]
    return row


def build_payload(sheets: list[dict], language: str) -> dict:
    """What is sent to the AI, from answer sheets the backend already built.

    Only released sheets are passed in. Nothing here is an id, a key, a
    picture or a personal detail; the person is not named.
    """
    if language not in LANGUAGES:
        raise ValueError("unsupported language")
    tests = []
    for sheet in sheets:
        exam = sheet.get("exam", {})
        tests.append(
            {
                "test": exam.get("title") or "",
                "subject": exam.get("subject") or "",
                "level": exam.get("level"),
                "taken_in": sheet.get("language") or "en",
                "pass_mark": _number(sheet.get("pass_mark")),
                "score_total": _number(sheet.get("score_total")),
                "passed": sheet.get("passed"),
                "sections": [
                    {"name": row.get("name") or "", "score": _number(row.get("score"))}
                    for row in sheet.get("sections", [])
                ],
                "marker_feedback": sheet.get("feedback") or "",
                "questions": [_question(item) for item in sheet.get("items", [])],
            }
        )
    return {"report_language": language, "scale": "scores run from 0 to 10", "tests": tests}


def normalise_digits(text: str) -> str:
    return text.translate(_DIGITS)


def _runs(text: str) -> set[str]:
    return {run.lstrip("0") or "0" for run in _DIGIT_RUN.findall(normalise_digits(text))}


def _strings(value):
    if isinstance(value, dict):
        for inner in value.values():
            yield from _strings(inner)
    elif isinstance(value, list | tuple):
        for inner in value:
            yield from _strings(inner)
    elif value is not None and not isinstance(value, bool):
        yield str(value)


def allowed_numbers(payload: dict) -> set[str]:
    """Every digit string that appears anywhere in the payload (keys and values)."""
    found: set[str] = set()
    for text in _strings(payload):
        found |= _runs(text)
    return found


def _words(text: str) -> int:
    return len(text.split())


def _within(limit: int) -> int:
    """The most words a field with this limit may have and still be kept whole."""
    return int(limit * WORD_SLACK)


def _check_text(text: str, allowed: set[str], limit: int, field: str) -> str:
    if not isinstance(text, str):
        raise ValueError(f"{field} is not text")
    cleaned = " ".join(text.split())
    if _words(cleaned) > _within(limit):
        raise ValueError(f"{field} is longer than {limit} words")
    invented = _runs(cleaned) - allowed
    if invented:
        raise ValueError(f"{field} states a number that is not in the results")
    if _FORBIDDEN_EN.search(cleaned) or any(word in cleaned for word in _FORBIDDEN_AR):
        raise ValueError(f"{field} uses a word the summary may not use")
    return cleaned


def validate_reply(reply, payload: dict) -> dict:
    """The checked reply, or ValueError. Text is never shortened or repaired:
    a field past 1.5x its word limit, more than 3 points, an invented number or
    a refused word is refused and the caller retries. The ValueError text is a
    fixed sentence naming the field and limit, never any of the reply."""
    if not isinstance(reply, dict) or set(reply) != set(REPLY_FIELDS):
        raise ValueError("reply does not have the agreed fields")
    allowed = allowed_numbers(payload)
    overview = _check_text(reply["overview"], allowed, OVERVIEW_WORDS, "overview")
    if not overview:
        raise ValueError("overview is empty")
    next_step = _check_text(reply["next_step"], allowed, NEXT_STEP_WORDS, "next_step")
    if not next_step:
        raise ValueError("next_step is empty")
    lists = {}
    for field in ("strengths", "needs_checking"):
        points = reply[field]
        if not isinstance(points, list):
            raise ValueError(f"{field} is not a list")
        if len(points) > POINTS_MAX:
            raise ValueError(f"{field} has more than {POINTS_MAX} points")
        checked = [_check_text(point, allowed, POINT_WORDS, field) for point in points]
        lists[field] = [point for point in checked if point]
    return {
        "overview": overview,
        "strengths": lists["strengths"],
        "needs_checking": lists["needs_checking"],
        "next_step": next_step,
    }
