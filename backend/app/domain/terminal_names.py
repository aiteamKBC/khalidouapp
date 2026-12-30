"""Conservative local suggestions. These labels never establish employee identity."""

import re
from collections import defaultdict

_AR = str.maketrans("أإآىةؤئ", "ااايهوي")
_SOUNDS = str.maketrans(
    {
        "ا": "a",
        "ب": "b",
        "ت": "t",
        "ث": "s",
        "ج": "g",
        "ح": "h",
        "خ": "kh",
        "د": "d",
        "ذ": "z",
        "ر": "r",
        "ز": "z",
        "س": "s",
        "ش": "sh",
        "ص": "s",
        "ض": "d",
        "ط": "t",
        "ظ": "z",
        "ع": "a",
        "غ": "gh",
        "ف": "f",
        "ق": "k",
        "ك": "k",
        "ل": "l",
        "م": "m",
        "ن": "n",
        "ه": "h",
        "و": "w",
        "ي": "y",
    }
)


def normalize(name: str) -> str:
    value = name.casefold().translate(_AR)
    return " ".join(
        re.sub(r"[^a-z0-9\u0621-\u064a]+", " ", re.sub(r"[\u0640\u064b-\u065f]", "", value)).split()
    )


def sound(name: str) -> str:
    parts = name.split()
    if len(parts) < 2:
        return ""

    def key(word: str) -> str:
        word = word.translate(_SOUNDS).replace("q", "k").replace("j", "g")
        word = re.sub(r"^(el|al)(?=.{3})", "", word)
        word = re.sub(r"[aeiouyw]", "", word)
        return re.sub(r"(.)\1+", r"\1", word).rstrip("h") or "-"

    first, last = key(parts[0]), key(parts[-1])
    return first + ":" + last if min(len(first), len(last)) >= 2 and len(first + last) >= 5 else ""


def proposals(people, employees) -> list[dict]:
    index = defaultdict(list)
    for row in employees:
        person = {"id": str(row.id), "name": row.name, "code": row.employee_code}
        name = normalize(row.name)
        for reason, key in (
            ("name", name),
            ("code", row.employee_code.casefold()),
            ("similar", sound(name)),
        ):
            if key:
                index[reason, key].append(person)
    result = []
    for row in people:
        name = normalize(row.name)
        matches = {}
        for reason, key in (
            ("name", name),
            ("code", row.number.casefold()),
            ("similar", sound(name)),
        ):
            for candidate in index.get((reason, key), [])[:4]:
                matches.setdefault(candidate["id"], {**candidate, "reason": reason})
        result.append(
            {
                "number": row.number,
                "name": row.name,
                "suggestions": list(matches.values())[:3],
                "ambiguous": len(matches) > 1,
            }
        )
    return result
