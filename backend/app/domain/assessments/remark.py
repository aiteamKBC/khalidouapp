"""Spec 020 part 3: re-marking a released attempt from the current answer keys.

Pure rules, no database. Statuses of one question in a re-mark preview:

- ``changed`` / ``same``: re-marked from the latest published key; the mark
  moved or stayed.
- ``changed`` / ``same`` also cover an answer typed to a question that was
  written then and is a choice or number question now, when it cleanly names
  one option (a single existing letter, or exactly one option's text, after
  trim + case fold) or is a clean number: full mark when it is the key,
  lowest mark otherwise.
- A choice question both then and now: the saved letter belongs to the
  frozen question's option order. When the options are unchanged (same ids and
  texts in the same order) letters are compared directly. Otherwise the letter
  is carried to the frozen option's text and found again in the latest options
  by text (trim + case fold); a blank answer stays wrong.
- ``needs_person``: such a typed answer that names no single option or no
  clean number (empty, several letters, prose, a letter with no option); or a
  choice answer whose option cannot be carried to the latest version (the
  option sets differ by text, the text matches no or several options, or the
  option had no text, being shown only in a picture). The mark stays; a person
  decides with "Correct marks".
- ``written_unchanged``: the question is written now; written answers are
  never re-marked.
- ``not_in_latest``: the latest version no longer has this question.
"""

from decimal import Decimal

from app.domain.assessments.levels import is_objective_correct
from app.domain.hci.scoring import numeric_value, valid_numeric

AUTO_KINDS = ("single_choice", "numeric_entry")
STATUSES = ("changed", "same", "needs_person", "written_unchanged", "not_in_latest")


def normalized(answer) -> str:
    """Trim, collapse inner spaces and case fold. Non-text answers become ""."""
    if answer is None or isinstance(answer, bool) or not isinstance(answer, str | int | float):
        return ""
    return " ".join(str(answer).split()).casefold()


def typed_option(item: dict, answer) -> str | None:
    """The option a typed answer cleanly names, else None.

    After trim + case fold: a single letter that is one of the question's
    option ids, or exactly one option's text. Empty answers, several letters,
    prose, a letter with no option, or text shared by several options name
    nothing (never guessed).
    """
    text = normalized(answer)
    if not text:
        return None
    choices = [choice for choice in item.get("choices", []) if isinstance(choice, dict)]
    if len(text) == 1:
        ids = [str(c["id"]) for c in choices if str(c.get("id", "")).casefold() == text]
        if len(ids) == 1:
            return ids[0]
    named = [str(c["id"]) for c in choices if normalized(c.get("text")) == text]
    return named[0] if len(named) == 1 else None


def _choices(item: dict | None) -> list[dict]:
    return [c for c in (item or {}).get("choices", []) if isinstance(c, dict)]


def same_options(then_item: dict | None, latest_item: dict) -> bool:
    """Same option ids and texts in the same order: letters mean the same thing."""

    def shape(item):
        return [(str(c.get("id", "")), normalized(c.get("text"))) for c in _choices(item)]

    return bool(_choices(then_item)) and shape(then_item) == shape(latest_item)


def carried_option(then_item: dict | None, latest_item: dict, answer) -> str | None:
    """The latest option letter for a letter saved against the frozen options.

    The saved letter is looked up in the frozen question, its text is found
    again in the latest question (trim + case fold). None (a person decides)
    when the option sets differ by text, the letter is not a frozen option, the
    frozen option has no text, or the text names no or several options.
    """
    frozen = _choices(then_item)
    latest = _choices(latest_item)
    if sorted(normalized(c.get("text")) for c in frozen) != sorted(
        normalized(c.get("text")) for c in latest
    ):
        return None
    picked = [c for c in frozen if str(c.get("id", "")) == str(answer)]
    if len(picked) != 1:
        return None
    text = normalized(picked[0].get("text"))
    if not text:
        return None
    named = [str(c["id"]) for c in latest if normalized(c.get("text")) == text]
    return named[0] if len(named) == 1 else None


def choice_verdict(then_item: dict | None, latest_item: dict, answer, key) -> bool | None:
    """Right/wrong for a choice question both then and now, else None."""
    if answer is None or answer == "":
        return False
    if same_options(then_item, latest_item):
        return str(answer) == str(key)
    chosen = carried_option(then_item, latest_item, answer)
    return None if chosen is None else chosen == str(key)


def typed_answer_verdict(item: dict, answer, key) -> bool | None:
    """Right (True) or wrong (False) when a typed answer cleanly gives an
    answer to the question as it is now; None when a person must decide.

    ``item`` is the latest version's question. A choice: the option it names
    (``typed_option``) compared with the key. A number: a clean number under
    the existing numeric rule (``valid_numeric``) compared with the key.
    """
    if key in (None, ""):
        return None
    kind = item.get("kind")
    if kind == "single_choice":
        chosen = typed_option(item, answer)
        return None if chosen is None else chosen == str(key)
    if kind == "numeric_entry":
        text = normalized(answer)
        if not text:
            return None
        try:
            given = valid_numeric(text, item.get("numeric_format", "exact"))
        except ValueError:
            return None
        try:
            return given == numeric_value(key)
        except ValueError:
            return None
    return None


def typed_answer_matches(item: dict, answer, key) -> bool:
    """True when a typed answer cleanly gives the key's answer."""
    return typed_answer_verdict(item, answer, key) is True


def remark_item(
    *,
    then_kind: str,
    person_marked: bool,
    before: Decimal,
    low: Decimal,
    high: Decimal,
    answer,
    latest_item: dict | None,
    latest_key,
    then_item: dict | None = None,
) -> tuple[str, Decimal]:
    """(status, after) for one scored question of the attempt.

    ``person_marked``: the attempt scored it from a person's mark in
    ``low..high`` (written then, or a test marked by people); otherwise it was
    scored from the frozen key as 0 or 1. ``then_item``: the frozen question
    the person answered (its option order gives the saved letter's meaning).
    """
    if latest_item is None:
        return "not_in_latest", before
    kind = latest_item.get("kind")
    if kind not in AUTO_KINDS:
        return "written_unchanged", before
    if latest_key in (None, ""):
        return "needs_person", before
    if then_kind == kind == "single_choice":
        verdict = choice_verdict(then_item, latest_item, answer, latest_key)
    elif not person_marked and then_kind == kind:
        verdict = is_objective_correct(latest_item, answer, latest_key)
    else:
        verdict = typed_answer_verdict(latest_item, answer, latest_key)
    if verdict is None:
        return "needs_person", before
    if person_marked:
        after = high if verdict else low
    else:
        after = Decimal(1) if verdict else Decimal(0)
    return ("same" if after == before else "changed"), after
