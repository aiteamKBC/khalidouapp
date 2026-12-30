"""Which way a figure moved: worked out here, declared by the AI, compared exactly.

Checking that a number exists in the data does not catch "fell from 6.5 to 7.3".
So the system computes every move, the AI must declare topic and direction for
each change it describes, and the declaration and its sentence are both checked.
Pure rules, shared by the personal analysis and the monthly readings.
"""

import re

from app.domain.assessments.personal_wording import fold_text

ROSE, FELL, SAME, FIRST = "rose", "fell", "same", "first"
DIRECTIONS = (ROSE, FELL, SAME, FIRST)

_RISE = re.compile(
    r"\b(?:rose|rise[ns]?|rising|increas\w+|improv\w+|grew|grow(?:n|s|ing)|gain\w*|climb\w*|"
    r"higher|up|stronger|greater|more)\b|ارتفع|ارتفاع|مرتفع|تحسن|زاد|زياده|ازداد|اعلي|صعد"
)
_FALL = re.compile(
    r"\b(?:fell|fall(?:s|en|ing)?|drop\w*|declin\w+|decreas\w+|reduc\w+|weaken\w*|slipp\w+|"
    r"lower\w*|down|less|weaker|smaller)\b|انخف|تراجع|هبط|هبوط|اقل|ادني|نقص|تقلص"
)
# Verbs of change only: "higher" or "less" alone may compare with something else.
_ROSE = r"(?:rose|risen|increased|improved|grew|grown|gained|climbed|(?:moved|went|gone) up)"
_FELL = r"(?:fell|fallen|dropped|declined|decreased|weakened|slipped|(?:moved|went|gone) down)"
_PAIR = re.compile(r"(?:\bfrom|\bمن) (\d+(?:\.\d+)?) (?:to|الي) (\d+(?:\.\d+)?)")
_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫", "01234567890123456789.")


def direction_of(before, after) -> str:
    if before is None:
        return FIRST
    return ROSE if after > before else FELL if after < before else SAME


def _pair_direction(text: str) -> set[str]:
    return {
        direction_of(float(before), float(after))
        for before, after in _PAIR.findall(text.translate(_DIGITS))
    }


def sentence_disagrees(text: str, direction: str) -> bool:
    """The sentence of one declared change says the opposite of its direction."""
    if direction == FIRST:
        return False
    folded = fold_text(text)
    if _pair_direction(folded) - {direction}:
        return True
    rises, falls = bool(_RISE.search(folded)), bool(_FALL.search(folded))
    if direction == ROSE:
        return falls and not rises
    if direction == FELL:
        return rises and not falls
    return False


def text_disagrees(text: str, moves: dict[str, set[str]]) -> bool:
    """English text states a change of a named topic that did not happen.

    ``moves`` holds, per topic, every direction it took (company and teams).
    Read clause by clause, and only where a verb of change is used; the declared
    changes are the exact check, this one covers the free text around them.
    """
    for clause in re.split(r"[.;!?]\s|\b(?:while|but|whereas|although|though)\b", fold_text(text)):
        pairs = _pair_direction(clause)
        rose, fell = bool(re.search(_ROSE, clause)), bool(re.search(_FELL, clause))
        if rose == fell:
            continue
        claimed = ROSE if rose else FELL
        if pairs - {claimed}:
            return True
        for topic, directions in moves.items():
            if re.search(rf"\b{re.escape(fold_text(topic))}\b", clause) and not directions & {
                claimed,
                FIRST,
            }:
                return True
    return False
