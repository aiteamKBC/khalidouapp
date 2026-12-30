"""Pure rules for a questionnaire's family and its "never sent to the AI" setting (spec 024).

The family is a setting HR changes per test. Only the AI lock looks at the code:
turnover intention and well-being, and every copy of them, are never sent.
"""

from app.domain.assessments.open_schedule import CHECKIN_KINDS, WELLBEING_CODES, is_wellbeing

FAMILIES = ("company", "person")
GROUPS = ("profile", "checkin")
# Kinds that are never a questionnaire of a family.
NO_FAMILY_KINDS = frozenset({"exam", "reasoning", "conduct", "staff_survey"})
AI_LOCKED_CODES = WELLBEING_CODES | {"TI"}


def ai_locked(code: str, kind: str | None) -> bool:
    if kind in NO_FAMILY_KINDS:
        return False
    return is_wellbeing(code, kind) or (code or "").upper() in AI_LOCKED_CODES


def new_test_family(kind: str) -> tuple[str | None, str | None]:
    """A new questionnaire waits for HR; a check-in is about the person."""
    return ("person", "checkin") if kind in CHECKIN_KINDS else (None, None)


def problem(kind: str, family: str | None, group: str | None) -> str | None:
    if kind in NO_FAMILY_KINDS and (family or group):
        return "Only questionnaires and check-ins have a family."
    if family == "person" and group is None:
        return "Choose whether this test is part of the profile or a check-in."
    if family != "person" and group is not None:
        return "Only a test about the person is a profile test or a check-in."
    return None
