"""Spec 024: which part of a personal profile a test describes. Pure rules.

personality = Big Five traits, interests = RIASEC themes, aspiration = career
aspiration, orientation = career orientation. The role is read from the test's
own dimension names, then from its title; a test's code is only the last hint
and never decides its family (HR sets that per test).
"""

import re
from collections.abc import Iterable

ROLES = ("personality", "interests", "aspiration", "orientation")

_BIG_FIVE = (
    ("openness", "انفتاح"),
    ("conscientious", "ضمير", "يقظه"),
    ("extraver", "extrover", "انبساط"),
    ("agreeabl", "مقبوليه", "وفاق", "قبول"),
    ("neurotic", "emotional stab", "emotional sensit", "عصابيه", "استقرار انفعالي", "ثبات انفعالي"),
)
_RIASEC = (
    ("realistic", "واقعي"),
    ("investigative", "بحثي", "استقصائي", "تحليلي"),
    ("artistic", "فني"),
    ("social", "اجتماعي"),
    ("enterprising", "مبادر", "ريادي", "قيادي"),
    ("conventional", "تقليدي", "منظم"),
)
_ASPIRATION = ("aspiration", "طموح")
_ORIENTATION = ("orientation", "protean", "boundaryless", "توجه")
_CODE_HINTS = (
    ("BFT", "personality"),
    ("RIA", "interests"),
    ("ASP", "aspiration"),
    ("PCO", "orientation"),
)
_FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي", "ة": "ه", "ـ": None})
_MARKS = re.compile(r"[\u064b-\u065f\u0670]")


def fold(text: str) -> str:
    """Lower case, Arabic without marks and with one form per letter."""
    return _MARKS.sub("", text).translate(_FOLD).casefold()


def _themes(names: list[str], themes) -> int:
    return sum(1 for words in themes if any(word in name for name in names for word in words))


def _named(texts: list[str], words) -> bool:
    return any(word in text for text in texts for word in words)


def role_of(
    family_group: str | None,
    dimension_name: str,
    sibling_names: Iterable[str],
    *,
    title: str = "",
    code: str = "",
) -> str | None:
    """The role of one dimension's test, or None. Check-ins never have one."""
    if family_group == "checkin":
        return None
    names = list(dict.fromkeys(fold(str(name)) for name in (dimension_name, *sibling_names)))
    if _themes(names, _BIG_FIVE) >= 3:
        return "personality"
    if _themes(names, _RIASEC) >= 4:
        return "interests"
    for texts in ([fold(title)], names):
        if _named(texts, _ASPIRATION):
            return "aspiration"
        if _named(texts, _ORIENTATION):
            return "orientation"
    for prefix, role in _CODE_HINTS:
        if code.upper().startswith(prefix):
            return role
    return None
