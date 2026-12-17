"""Short, clean participant instructions in English and Arabic. Pure rules.

The KBC Word papers open with front matter meant for administrators (module
headers, "PILOT", administration schedules, blank ID/department/date lines,
confidentiality wording, "Response anchors", dimension lists). None of it may
reach an employee, and some of it contradicts the app's privacy notice (the
papers say the employee identifier is held separately; in the app answers are
linked to the profile). So the importer does not copy front matter: it writes
three short parts per language from facts it read from the paper:

1. what this is (the paper's own title),
2. how to answer (the paper's question stem plus the scale or A-D rule),
3. how long it takes (from the number of questions; rating papers only, an
   exam's time limit is shown on the exam page).

Western digits and the letters A-D are kept in the Arabic text so they read
the same as on the answer controls.
"""

import math
import re

ARABIC = re.compile(r"[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]")

# Seconds per question used for the "about N minutes" line of rating papers.
RATING_SECONDS_PER_ITEM = 10


def is_arabic(text: str) -> bool:
    letters = [char for char in text if char.isalpha()]
    arabic = [char for char in letters if ARABIC.match(char)]
    return bool(arabic) and len(arabic) * 2 >= len(letters)


def question_stem(text: str, mark: str) -> str:
    """The text up to and including the first question mark, or ``""``."""
    position = text.find(mark)
    return text[: position + 1].strip() if position >= 0 else ""


def minutes_for(item_count: int) -> int:
    """About how long a rating paper takes, at least 2 minutes."""
    return max(2, math.ceil(item_count * RATING_SECONDS_PER_ITEM / 60))


def _minutes_ar(minutes: int) -> str:
    if minutes == 2:
        return "دقيقتين"
    if 3 <= minutes <= 10:
        return f"{minutes} دقائق"
    return f"{minutes} دقيقة"


def _questions_ar(count: int) -> str:
    if count == 1:
        return "سؤالاً واحداً"
    if count == 2:
        return "سؤالين"
    if 3 <= count <= 10:
        return f"{count} أسئلة"
    return f"{count} سؤالاً"


def rating_instructions(
    *,
    title: str,
    title_ar: str,
    stem: str,
    stem_ar: str,
    scale_min: int,
    scale_max: int,
    anchors: dict | None,
    allow_na: bool,
    item_count: int,
) -> tuple[str, str]:
    """English and Arabic instructions for a rating questionnaire."""
    anchors = anchors or {}
    minutes = minutes_for(item_count)

    def bound(value: int, word: str) -> str:
        return f"{value} ({word})" if word else str(value)

    english = []
    if title:
        english.append(f"These questions are about {title}.")
    english.append(stem or "Answer each statement for yourself.")
    english.append(
        f"For each statement, choose a number from {bound(scale_min, anchors.get('min', ''))} "
        f"to {bound(scale_max, anchors.get('max', ''))}. There are no right or wrong answers."
    )
    if allow_na:
        english.append("If a statement doesn't apply to you, choose Not applicable.")
    english.append(f"It takes about {minutes} minutes. Your answers save as you go.")

    arabic = []
    if title_ar:
        arabic.append(f"تتناول هذه الأسئلة: {title_ar}.")
    arabic.append(stem_ar or "أجب عن كل عبارة بما ينطبق عليك.")
    arabic.append(
        f"لكل عبارة، اختر رقماً من {bound(scale_min, anchors.get('min_ar', ''))} "
        f"إلى {bound(scale_max, anchors.get('max_ar', ''))}. لا توجد إجابات صحيحة أو خاطئة."
    )
    if allow_na:
        arabic.append("إذا كانت العبارة لا تنطبق عليك، فاختر «لا ينطبق».")
    arabic.append(f"يستغرق ذلك نحو {_minutes_ar(minutes)}. تُحفظ إجاباتك تلقائياً أثناء الإجابة.")
    return "\n".join(english), "\n".join(arabic)


def choice_instructions(
    *, title: str, title_ar: str, item_count: int, last_letter: str = "D"
) -> tuple[str, str]:
    """English and Arabic instructions for a test with options A to ``last_letter``."""
    english = []
    if title:
        english.append(f"This is the {title} test.")
    english.append(
        f"It has {item_count} question{'' if item_count == 1 else 's'}. Choose one answer, "
        f"A to {last_letter}, for each question. Each question has one best answer."
    )
    english.append("Unanswered questions score nothing, so answer every question you can.")
    arabic = []
    if title_ar:
        arabic.append(f"هذا اختبار {title_ar}.")
    arabic.append(
        f"يتضمن {_questions_ar(item_count)}. اختر إجابة واحدة من A إلى {last_letter} لكل سؤال. "
        "لكل سؤال إجابة واحدة هي الأفضل."
    )
    arabic.append("السؤال الذي لا تجيب عنه لا يُحتسب، لذا أجب عن كل سؤال تستطيعه.")
    return "\n".join(english), "\n".join(arabic)
