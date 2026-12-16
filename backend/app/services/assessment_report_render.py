"""Spec 016: the printed assessment report and survey insights (one template, HTML and PDF).

The same self-contained HTML document is the HTML download and the source of
the PDF (WeasyPrint). Rules (specs/016-ai-reports/contracts.md, "Print
template rules"):

- A4. Page 1 of a person report is the manager summary and is exactly one
  page: spacing shrinks first, then fewer review notes are listed, then AI
  text is cut shorter than its word limits; it never spills onto page 2.
- Each answer sheet starts on a new page; a question block is one unbreakable
  unit (a block taller than a page may break only between its options).
- Pictures are inlined as data URIs; no fonts or files are fetched from
  anywhere (the PDF fetcher refuses every URL that is not ``data:``).
- The renderer only renders. It never decides access, staleness or what the
  reader may see: the caller passes the report dict ``build_report`` made,
  and the survey dicts ``insights`` and ``reading`` made.

WeasyPrint is imported lazily inside ``render_pdf`` so the API starts without
Pango; HTML works without it.
"""

from __future__ import annotations

import base64
import io
import math
import os
import re
from datetime import date, datetime
from pathlib import Path
from urllib.parse import quote
from uuid import UUID

from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments.survey_reading import round1
from app.models.hci_content import HciContentAsset
from app.services.report_assets import font_face_css, logo_data_uri

TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates" / "reports"
MSYS2_BIN = Path(r"C:\msys64\mingw64\bin")

# Word limits of the AI summary (contract, "Accuracy rules").
OVERVIEW_WORDS = 70
ITEM_WORDS = 25
ITEMS_MAX = 3
NEXT_STEP_WORDS = 40
# How page 1 fits on one page, step by step: spacing shrinks first (CSS level
# d0 to d2), then fewer review notes, then AI text is cut shorter. Per step:
# (css level, notes shown, overview words, list items, item words, next step
# words, tile sections shown). Step 0 keeps the contract's word limits.
# Page 1 fit steps (spec 017): (css level, review notes shown, summary may flow on).
# Normal, tighter spacing, 9.5 pt text, then the summary continues on page 2.
# AI text is never cut.
FIT_STEPS = (
    (0, 6, False),
    (1, 6, False),
    (2, 6, False),
    (2, 6, True),
)
NOTES_ON_COVER = 6
FIT_MAX = len(FIT_STEPS) - 1
# A4 content box: 297 mm minus 20 mm top and 18 mm bottom margins.
CONTENT_HEIGHT_MM = 259
IMAGE_MAX_MM = 90  # 35 % of the 259 mm printable height (spec 017, owner 15 Dec)
QUESTION_WIDTH_MM = 164  # A4 text column inside a question card
OPTION_WIDTH_MM = 120
TALL_BLOCK_MM = 250  # estimated block height that cannot fit on one page (HTML only)

IMAGE_TYPES = {"PNG": "image/png", "JPEG": "image/jpeg", "GIF": "image/gif", "WEBP": "image/webp"}
_UNSAFE = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f]+')

_env = Environment(
    loader=FileSystemLoader(str(TEMPLATE_DIR)),
    autoescape=select_autoescape(enabled_extensions=("html", "j2"), default=True),
    trim_blocks=True,
    lstrip_blocks=True,
)

LABELS = {
    "en": {
        "college": "Kent Business College",
        "report": "Assessment report",
        "confidential": "Confidential",
        "person": "Assessed as",
        "tests": "Tests",
        "pass_mark_line": "Pass mark {n}",
        "overview": "Test overview",
        "notes_continued": "Review notes, continued",
        "col_test": "Test",
        "col_score": "Score",
        "col_sections": "Sections",
        "col_answers": "Answers",
        "col_details": "Taken",
        "note_all_no_key": "all {n} questions have no answer key and were marked by {who}",
        "note_some_no_key": "{q} {nums} {have} no answer key and {were} marked by {who}",
        "note_differs": "on {q} {nums} the saved mark differs from the answer key",
        "note_awaiting": "still waiting for marking",
        "note_unreleased": "not released yet, so it is not in this report",
        "q_one": "question",
        "q_many": "questions",
        "has": "has",
        "have": "have",
        "was": "was",
        "were": "were",
        "and": "and",
        "who_person": "a person",
        "who_ai": "AI",
        "who_mixed": "a person or AI",
        "who_nobody": "nobody yet",
        "none_listed": "None noted.",
        "employee": "Employee",
        "candidate": "Candidate",
        "role": "Role",
        "team": "Team",
        "prepared": "Prepared",
        "results": "Results",
        "pass": "Pass",
        "not_yet": "Not yet",
        "pass_mark": "pass mark",
        "no_score": "Not released",
        "summary": "Summary",
        "ai_label": "AI-assisted",
        "no_summary": "No summary yet. The answer sheets follow.",
        "stale": "Results changed since this summary was written.",
        "strengths": "Strengths",
        "needs_checking": "Needs checking",
        "next_step": "Next step",
        "written_by": "Generated by {by} on {at}",
        "review_notes": "Review notes",
        "no_notes": "Nothing to review.",
        "more_notes": "{n} more review notes did not fit on this page.",
        "question_short": "Q{n}",
        "page": "Page",
        "of": "of",
        "no_tests": "No released test is selected.",
    },
    "ar": {
        "college": "Kent Business College",
        "report": "تقرير التقييم",
        "confidential": "سري",
        "person": "الصفة",
        "tests": "الاختبارات",
        "pass_mark_line": "درجة النجاح {n}",
        "overview": "ملخص الاختبارات",
        "notes_continued": "ملاحظات المراجعة، تتمة",
        "col_test": "الاختبار",
        "col_score": "الدرجة",
        "col_sections": "الأقسام",
        "col_answers": "الإجابات",
        "col_details": "الأداء",
        "note_all_no_key": "كل الأسئلة ({n}) بلا مفتاح إجابة وصحّحها {who}",
        "note_some_no_key": "{q} {nums} بلا مفتاح إجابة وصحّحها {who}",
        "note_differs": "في {q} {nums} تخالف الدرجة المحفوظة مفتاح الإجابة",
        "note_awaiting": "ما زال ينتظر التصحيح",
        "note_unreleased": "لم تُعلن نتيجته بعد، لذلك ليس في هذا التقرير",
        "q_one": "السؤال",
        "q_many": "الأسئلة",
        "has": "",
        "have": "",
        "was": "",
        "were": "",
        "and": "و",
        "who_person": "مصحح",
        "who_ai": "الذكاء الاصطناعي",
        "who_mixed": "مصحح أو الذكاء الاصطناعي",
        "who_nobody": "لم يُصحح بعد",
        "none_listed": "لا شيء.",
        "employee": "موظف",
        "candidate": "مرشّح",
        "role": "الوظيفة",
        "team": "الفريق",
        "prepared": "تاريخ الإعداد",
        "results": "النتائج",
        "pass": "ناجح",
        "not_yet": "لم ينجح بعد",
        "pass_mark": "درجة النجاح",
        "no_score": "لم تُعلن",
        "summary": "الملخص",
        "ai_label": "بمساعدة الذكاء الاصطناعي",
        "no_summary": "لا يوجد ملخص بعد. أوراق الإجابة في الصفحات التالية.",
        "stale": "تغيّرت النتائج منذ كتابة هذا الملخص.",
        "strengths": "نقاط القوة",
        "needs_checking": "يحتاج إلى مراجعة",
        "next_step": "الخطوة التالية",
        "written_by": "أنشأه {by} في {at}",
        "review_notes": "ملاحظات المراجعة",
        "no_notes": "لا شيء للمراجعة.",
        "more_notes": "{n} ملاحظات مراجعة أخرى لم تتسع لها هذه الصفحة.",
        "question_short": "س{n}",
        "page": "صفحة",
        "of": "من",
        "no_tests": "لم يُختر أي اختبار معلنة نتيجته.",
    },
}

SHEET_LABELS = {
    "en": {
        "answer_sheet": "Answer sheet",
        "test": "Test",
        "level": "Level",
        "subject": "Subject",
        "submitted": "Submitted",
        "time_allowed": "Time allowed",
        "no_limit": "No limit",
        "minutes": "{n} min",
        "attempt": "attempt {n}",
        "exam_page": "Exam page",
        "score": "Score",
        "waiting": "Waiting for marking",
        "pass": "Pass",
        "not_yet": "Not yet",
        "pass_mark": "Pass mark",
        "sections": "Sections",
        "feedback": "Feedback",
        "question": "Question {n}",
        "correct": "Correct",
        "wrong": "Wrong",
        "blank": "Not answered",
        "marked": "Marked {mark} ({low} to {high})",
        "awaiting_marking": "Waiting for marking",
        "unscored": "Not scored",
        "differs": "Mark differs from answer key",
        "by_ai": "Marked by AI",
        "flagged": "Flagged during the test",
        "answer_given": "Answer given",
        "correct_answer": "Correct answer",
        "no_option": "No option was chosen.",
        "scale": "scale {low} to {high}",
        "not_applicable": "Not applicable",
        "image_unavailable": "Image unavailable",
        "figure": "Figure for question {n}",
        "option": "Option {id}",
        "withheld": "Questions and answers of this test are not included.",
        "keys_shown": "Correct answers are shown under each question.",
        "no_key": "This test has no answer key; every question was marked by a person.",
        "some_keys": "Correct answers are shown under each question that has an answer key.",
        "person": "Name",
        "marker_feedback": "Marker feedback",
        "waiting_chip": "Waiting for marking",
        "marked_short": "Marked by a person",
        "tally_correct": "{n} correct",
        "tally_wrong": "{n} wrong",
        "tally_blank": "{n} not answered",
        "tally_person": "{n} marked by a person",
        "tally_ai": "{n} marked by AI",
        "tally_total": "out of {n} questions",
        "left_none": "Did not leave the exam page",
        "left_once": "Left the exam page once, {time} in total",
        "left_many": "Left the exam page {n} times, {time} in total",
        # Spec 021 (HR only): how it was submitted and the exits block.
        "submit_reason": "How it was submitted",
        "reason_person": "By the person",
        "reason_time_up": "Time ran out",
        "reason_forced": "Forced: left the exam page",
        "exits": "Leaving the page",
        "exit_limit": "Submitted automatically after {n} exits; {used} counted",
        "exit_count_only": "Exits counted only; {used} counted",
        "exit_exempt": "No forced submit for this attempt; {used} counted",
        "exit_row": "Exit {n}: {time} away, {state}",
        "exit_counted": "counted",
        "exit_not_counted": "not counted",
        "exit_tracker_window": "Tracker window (not counted)",
        "exit_unsent": "The page also reported {n} leaves that were not sent as exits",
    },
    "ar": {
        "answer_sheet": "ورقة الإجابة",
        "test": "الاختبار",
        "level": "المستوى",
        "subject": "المادة",
        "submitted": "تاريخ التسليم",
        "time_allowed": "الوقت المسموح",
        "no_limit": "بلا حد",
        "minutes": "{n} دقيقة",
        "attempt": "المحاولة {n}",
        "exam_page": "صفحة الاختبار",
        "score": "الدرجة",
        "waiting": "بانتظار التصحيح",
        "pass": "ناجح",
        "not_yet": "لم ينجح بعد",
        "pass_mark": "درجة النجاح",
        "sections": "الأقسام",
        "feedback": "ملاحظات",
        "question": "السؤال {n}",
        "correct": "صحيحة",
        "wrong": "خاطئة",
        "blank": "لم تتم الإجابة",
        "marked": "الدرجة {mark} (من {low} إلى {high})",
        "awaiting_marking": "بانتظار التصحيح",
        "unscored": "غير محتسبة",
        "differs": "الدرجة تخالف مفتاح الإجابة",
        "by_ai": "صحّحه الذكاء الاصطناعي",
        "flagged": "عُلّم أثناء الاختبار",
        "answer_given": "الإجابة المقدّمة",
        "correct_answer": "الإجابة الصحيحة",
        "no_option": "لم يُختر أي خيار.",
        "scale": "المقياس من {low} إلى {high}",
        "not_applicable": "لا ينطبق",
        "image_unavailable": "الصورة غير متاحة",
        "figure": "شكل السؤال {n}",
        "option": "الخيار {id}",
        "withheld": "أسئلة هذا الاختبار وإجاباته غير مضمّنة.",
        "keys_shown": "الإجابات الصحيحة مبيّنة تحت كل سؤال.",
        "no_key": "لا يوجد مفتاح إجابة لهذا الاختبار؛ صحّح شخص كل الأسئلة.",
        "some_keys": "الإجابات الصحيحة مبيّنة تحت كل سؤال له مفتاح إجابة.",
        "person": "الاسم",
        "marker_feedback": "ملاحظات المصحّح",
        "waiting_chip": "بانتظار التصحيح",
        "marked_short": "صحّحه شخص",
        "tally_correct": "{n} صحيحة",
        "tally_wrong": "{n} خاطئة",
        "tally_blank": "{n} بلا إجابة",
        "tally_person": "{n} صحّحها شخص",
        "tally_ai": "{n} صحّحها الذكاء الاصطناعي",
        "tally_total": "من أصل {n} سؤالاً",
        "left_none": "لم يغادر صفحة الاختبار",
        "left_once": "غادر صفحة الاختبار مرة واحدة، {time} إجمالاً",
        "left_many": "غادر صفحة الاختبار {n} مرات، {time} إجمالاً",
        "submit_reason": "طريقة التسليم",
        "reason_person": "سلّمه الشخص",
        "reason_time_up": "انتهى الوقت",
        "reason_forced": "تسليم إجباري: غادر صفحة الاختبار",
        "exits": "مغادرة الصفحة",
        "exit_limit": "يُسلَّم تلقائياً بعد {n} مرات مغادرة؛ المحتسب {used}",
        "exit_count_only": "تُحسب المغادرات فقط؛ المحتسب {used}",
        "exit_exempt": "لا تسليم إجباري لهذه المحاولة؛ المحتسب {used}",
        "exit_row": "المغادرة {n}: {time} خارج الصفحة، {state}",
        "exit_counted": "محتسبة",
        "exit_not_counted": "غير محتسبة",
        "exit_tracker_window": "نافذة المتتبع (غير محتسبة)",
        "exit_unsent": "سجّلت الصفحة أيضاً {n} مغادرات لم تُرسل كمغادرات",
    },
}

OUTCOME_GLYPH = {
    "correct": "✓",
    "wrong": "✗",
    "blank": "–",
    "marked": "✎",
    "awaiting_marking": "…",
    "unscored": "·",
}

MONTHS = {
    "en": "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(),
    "ar": [
        "يناير",
        "فبراير",
        "مارس",
        "أبريل",
        "مايو",
        "يونيو",
        "يوليو",
        "أغسطس",
        "سبتمبر",
        "أكتوبر",
        "نوفمبر",
        "ديسمبر",
    ],
}
LONG_MONTHS = (
    "January February March April May June July August September October November December"
).split()

SURVEY_FOOTER = {
    "disclaimer": (
        "Figures are computed from survey answers; the reading is AI-assisted and is not a "
        "judgement of any person."
    ),
    "confidentiality": "Confidential. For HR use only; individual answers are never shown.",
}
SURVEY_SECTIONS = (
    ("strengths", "Strengths"),
    ("concerns", "Concerns"),
    ("team_differences", "Differences between teams"),
    ("changes", "Changes since earlier months"),
    ("actions", "Suggested actions"),
)


# ---- small formatting helpers -------------------------------------------------------


def _lang(value) -> str:
    return "ar" if value == "ar" else "en"


def number(value) -> str:
    """7.0 -> "7", 7.25 -> "7.25", None -> "—"."""
    if value is None or value == "":
        return "—"
    try:
        result = float(value)
    except (TypeError, ValueError):
        return str(value)
    if not math.isfinite(result):
        return "—"
    if result == int(result):
        return str(int(result))
    return f"{result:.2f}".rstrip("0").rstrip(".")


def _when(value) -> datetime | date | None:
    if isinstance(value, datetime | date):
        return value
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def day_text(value, language: str = "en") -> str:
    moment = _when(value)
    if moment is None:
        return ""
    month = MONTHS[_lang(language)][moment.month - 1]
    return f"{moment.day} {month} {moment.year}"


def period_text(period: str) -> str:
    """ "2026-12" -> "December 2026" (unchanged when not a month)."""
    match = re.fullmatch(r"(\d{4})-(\d{2})", period or "")
    if not match or not 1 <= int(match[2]) <= 12:
        return period or ""
    return f"{LONG_MONTHS[int(match[2]) - 1]} {match[1]}"


def away_text(total_seconds, language: str) -> str:
    seconds = max(0, round(float(total_seconds or 0)))
    arabic = _lang(language) == "ar"
    s, m, h = ("ث", "د", "س") if arabic else ("s", "min", "h")
    if seconds < 60:
        return f"{seconds} {s}"
    hours, minutes, rest = seconds // 3600, (seconds % 3600) // 60, seconds % 60
    if hours:
        return f"{hours} {h}" if minutes == 0 else f"{hours} {h} {minutes} {m}"
    return f"{minutes} {m}" if rest == 0 else f"{minutes} {m} {rest} {s}"


def _word_count(text) -> int:
    return len(str(text or "").split())


def safe_file_name(text: str, fallback: str) -> str:
    cleaned = re.sub(r"\s+", " ", _UNSAFE.sub(" ", text or "")).strip().strip(".")
    return cleaned[:150].strip() or fallback


def person_file_name(name: str, day: date, extension: str) -> str:
    """ "<Name> - Assessment report - <YYYY-MM-DD>.<ext>" with unsafe characters removed."""
    who = safe_file_name(name, "Person")
    return f"{who} - Assessment report - {day.isoformat()}.{extension}"


def survey_file_name(period: str, day: date, extension: str) -> str:
    when = safe_file_name(period, "survey")
    return f"Survey insights - {when} - {day.isoformat()}.{extension}"


def content_disposition(file_name: str) -> str:
    """``attachment`` with an ASCII fallback and the RFC 5987 UTF-8 name."""
    ascii_name = file_name.encode("ascii", "ignore").decode().replace('"', "").strip()
    if not ascii_name or ascii_name.startswith("."):
        ascii_name = "report" + (Path(file_name).suffix or "")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(file_name, safe='')}"


# ---- pictures -----------------------------------------------------------------------


def asset_ids(sheets: list[dict]) -> set[str]:
    """Every stimulus picture a set of answer sheets refers to (questions and options)."""
    found: set[str] = set()
    for sheet in sheets or []:
        for item in sheet.get("items") or []:
            if item.get("stimulus_asset_id"):
                found.add(str(item["stimulus_asset_id"]))
            for choice in item.get("choices") or []:
                if choice.get("stimulus_asset_id"):
                    found.add(str(choice["stimulus_asset_id"]))
    return found


def image_entry(content: bytes) -> dict | None:
    """``{"uri", "width", "height"}`` for a PNG/JPEG/GIF/WebP picture, else None."""
    from PIL import Image, UnidentifiedImageError

    try:
        with Image.open(io.BytesIO(content)) as picture:
            kind = IMAGE_TYPES.get(picture.format or "")
            width, height = picture.size
    except (UnidentifiedImageError, OSError, ValueError):
        return None
    if kind is None or width <= 0 or height <= 0:
        return None
    encoded = base64.b64encode(content).decode("ascii")
    return {"uri": f"data:{kind};base64,{encoded}", "width": width, "height": height}


def load_images(db: Session, company_id: UUID, sheets: list[dict]) -> dict[str, dict]:
    """Read the sheets' pictures from asset storage, scoped to one company.

    Missing, foreign, non-image or changed files are left out; the template
    then prints "Image unavailable" in their place.
    """
    from app.services.hci_assets import asset_path

    wanted = []
    for value in asset_ids(sheets):
        try:
            wanted.append(UUID(value))
        except ValueError:
            continue
    if not wanted:
        return {}
    rows = db.scalars(
        select(HciContentAsset).where(
            HciContentAsset.company_id == company_id, HciContentAsset.id.in_(wanted)
        )
    ).all()
    images: dict[str, dict] = {}
    for asset in rows:
        if not str(asset.content_type or "").startswith("image/"):
            continue
        try:
            path = asset_path(asset)
            if not path.is_file() or path.stat().st_size != asset.byte_size:
                continue
            entry = image_entry(path.read_bytes())
        except (ApiError, OSError):
            continue
        if entry is not None:
            images[str(asset.id)] = entry
    return images


def _image_box(entry: dict | None, width_mm: float) -> tuple[float, float]:
    """Printed (width, height) of a picture in mm.

    Natural size at 96 dpi, made smaller (never larger) to fit the column and
    the 45 % height cap, aspect ratio kept.
    """
    if not entry:
        return 0.0, 8.0
    natural_w = entry["width"] * 25.4 / 96
    natural_h = entry["height"] * 25.4 / 96
    scale = min(1.0, width_mm / natural_w if natural_w else 1.0)
    if natural_h * scale > IMAGE_MAX_MM:
        scale = IMAGE_MAX_MM / natural_h
    return round(natural_w * scale, 1), round(natural_h * scale, 1)


def _image_mm(entry: dict | None, width_mm: float) -> float:
    """Printed height of a picture in mm plus its spacing (for the tall-block estimate)."""
    return _image_box(entry, width_mm)[1] + 6


# ---- person report ------------------------------------------------------------------


def _lines(text, chars_per_line: int = 95) -> int:
    text = str(text or "")
    if not text.strip():
        return 0
    return sum(max(1, math.ceil(len(part) / chars_per_line)) for part in text.split("\n"))


def _counts(items: list[dict], labels: dict) -> list[dict]:
    """Counts chips: correct, wrong, not answered, then marked by a person / by AI.

    The four groups add up to the number of questions (spec 016 part 0).
    """
    correct = wrong = blank = person = ai = 0
    for item in items:
        outcome = item.get("outcome")
        if outcome == "correct":
            correct += 1
        elif outcome == "wrong":
            wrong += 1
        elif outcome == "blank":
            blank += 1
        elif item.get("mark_source") == "ai":
            ai += 1
        else:
            person += 1
    counts = [
        {"status": "correct", "icon": "correct", "text": labels["tally_correct"].format(n=correct)},
        {"status": "wrong", "icon": "wrong", "text": labels["tally_wrong"].format(n=wrong)},
        {"status": "blank", "icon": "blank", "text": labels["tally_blank"].format(n=blank)},
    ]
    if person:
        counts.append(
            {"status": "person", "icon": "person", "text": labels["tally_person"].format(n=person)}
        )
    if ai:
        counts.append({"status": "ai", "icon": "ai", "text": labels["tally_ai"].format(n=ai)})
    return counts


def _tally(items: list[dict], labels: dict) -> str:
    """The counts as one sentence (kept for the HTML-on-screen tests and screen readers)."""
    separator = "، " if labels is SHEET_LABELS["ar"] else ", "
    parts = [c["text"] for c in _counts(items, labels)]
    return separator.join(parts) + separator + labels["tally_total"].format(n=len(items))


CODE_HINTS = (
    "def ",
    "class ",
    "import ",
    "return ",
    "function ",
    "const ",
    "=>",
    "{",
    "};",
    "SELECT ",
    "assert ",
    "print(",
    "console.",
)


def looks_like_code(text: str) -> bool:
    """A written answer is shown in a monospace font only when it reads as code."""
    text = str(text or "")
    lines = [line for line in text.splitlines() if line.strip()]
    if len(lines) < 2:
        return False
    hits = sum(1 for hint in CODE_HINTS if hint in text)
    indented = sum(1 for line in lines if line.startswith(("    ", "\t")))
    return hits >= 2 or (hits >= 1 and indented >= 1)


STATUS = {
    # outcome -> (stripe/status, chip class, icon)
    "correct": ("correct", "correct", "correct"),
    "wrong": ("wrong", "wrong", "wrong"),
    "blank": ("blank", "blank", "blank"),
    "marked": ("person", "person", "person"),
    "awaiting_marking": ("blank", "amber", "person"),
    "unscored": ("blank", "blank", "blank"),
}


def _left_page(left, labels: dict, language: str) -> str | None:
    if not isinstance(left, dict):
        return None
    count = max(0, int(left.get("count") or 0))
    if count == 0:
        return labels["left_none"]
    time = away_text(left.get("seconds"), language)
    if count == 1:
        return labels["left_once"].format(time=time)
    return labels["left_many"].format(n=count, time=time)


def _submit_reason(reason, labels: dict) -> str | None:
    """Spec 021: blank for attempts from before the reason was kept."""
    return labels.get(f"reason_{reason}") if reason else None


def _exit_lines(log, labels: dict, language: str) -> list[str]:
    """Spec 021 HR block: the rule, then one line per reported exit."""
    if not isinstance(log, dict):
        return []
    exits = log.get("exits") or []
    if not exits and not log.get("limit") and not log.get("exempt"):
        return []
    used = sum(1 for row in exits if row.get("counted"))
    if log.get("exempt"):
        head = labels["exit_exempt"].format(used=used)
    elif log.get("limit"):
        head = labels["exit_limit"].format(n=log["limit"], used=used)
    else:
        head = labels["exit_count_only"].format(used=used)
    lines = [head]
    for n, row in enumerate(exits, start=1):
        if row.get("tracker_window"):
            state = labels["exit_tracker_window"]
        else:
            state = labels["exit_counted"] if row.get("counted") else labels["exit_not_counted"]
        lines.append(
            labels["exit_row"].format(
                n=n, time=away_text(row.get("seconds_away"), language), state=state
            )
        )
    unsent = log.get("unsent_leaves") or 0
    if isinstance(unsent, int) and unsent > 0:
        lines.append(labels["exit_unsent"].format(n=unsent))
    return lines


def _item_view(
    sheet: dict,
    item: dict,
    passage: str | None,
    images: dict,
    labels: dict,
    keys: bool,
    tall: set[str] | None = None,
) -> dict:
    attempt = str(sheet.get("attempt_id") or "")
    n = item.get("number")
    outcome = item.get("outcome") or "unscored"
    has_mark = item.get("mark") is not None
    mark_text = (
        labels["marked"].format(
            mark=number(item.get("mark")),
            low=number(item.get("mark_min")),
            high=number(item.get("mark_max")),
        )
        if has_mark
        else ""
    )
    outcome_text = mark_text if outcome == "marked" and has_mark else labels.get(outcome, outcome)
    choices = []
    for choice in item.get("choices") or []:
        asset = str(choice.get("stimulus_asset_id") or "") or None
        choices.append(
            {
                "id": choice.get("id"),
                "text": choice.get("text") or "",
                "asset": asset,
                "image": images.get(asset) if asset else None,
                "picked": item.get("answer") is not None and item.get("answer") == choice.get("id"),
                "key": keys
                and "correct_answer" in item
                and item["correct_answer"] == choice.get("id"),
            }
        )
    asset = str(item.get("stimulus_asset_id") or "") or None
    table = item.get("table") if isinstance(item.get("table"), dict) else None
    given = item.get("answer_text") or ("" if item.get("answer") is None else str(item["answer"]))
    if item.get("kind") == "scale" and str(item.get("answer") or "").lower() == "na":
        # Spec 021: a not-applicable answer reads as such, without the scale range.
        given = labels["not_applicable"]
    elif (
        item.get("kind") == "scale"
        and item.get("scale_min") is not None
        and item.get("scale_max") is not None
        and given
    ):
        given = f"{given} ({labels['scale'].format(low=item['scale_min'], high=item['scale_max'])})"
    view = {
        "n": n,
        "block": f"q-{attempt[:8]}-{n}",
        "kind": item.get("kind"),
        "outcome": outcome,
        "glyph": OUTCOME_GLYPH.get(outcome, "·"),
        "heading": labels["question"].format(n=n),
        "section": item.get("section") or "",
        "outcome_text": outcome_text,
        "mark_text": mark_text if outcome != "marked" else "",
        "differs": bool(item.get("mark_differs")),
        "by_ai": item.get("mark_source") == "ai",
        "flagged": bool(item.get("flagged")),
        "passage": passage,
        "prompt": item.get("prompt") or "",
        "stimulus_text": item.get("stimulus_text") or "",
        "asset": asset,
        "image": images.get(asset) if asset else None,
        "table": {
            "headers": [str(cell) for cell in table.get("headers") or []],
            "rows": [[str(cell) for cell in row] for row in table.get("rows") or []],
        }
        if table
        else None,
        "choices": choices,
        "given": given,
        "key_text": item.get("correct_answer_text") or ""
        if keys and item.get("kind") != "single_choice" and "correct_answer" in item
        else "",
        "feedback": item.get("feedback") or "",
    }
    status, chip, glyph = STATUS.get(outcome, STATUS["unscored"])
    view["status"] = status
    view["chip"] = chip
    view["icon"] = glyph
    if outcome == "marked" and view["by_ai"]:
        view["status_text"] = labels["by_ai"]
        view["chip"], view["icon"] = "ai", "ai"
    elif outcome == "marked":
        view["status_text"] = labels["marked_short"]
    elif outcome == "awaiting_marking":
        view["status_text"] = labels["waiting_chip"]
    else:
        view["status_text"] = labels.get(outcome, outcome)
    view["mark_out"] = (
        f"{number(item.get('mark'))} / {number(item.get('mark_max'))}"
        if has_mark and item.get("mark_max") is not None
        else ""
    )
    view["mark_chip"] = view["mark_out"] if not view["feedback"] else ""
    view["code"] = looks_like_code(view["given"])
    if view["image"]:
        view["image_width_mm"] = _image_box(view["image"], QUESTION_WIDTH_MM)[0]
    for choice in choices:
        choice["cls"] = (
            "is-key"
            if choice["key"]
            else "is-wrong"
            if choice["picked"] and keys and "correct_answer" in item
            else "is-picked"
            if choice["picked"]
            else ""
        )
        if choice["image"]:
            choice["image_width_mm"] = _image_box(choice["image"], OPTION_WIDTH_MM)[0]
    # Estimated printed height: a block taller than a page may break between options.
    height = 12 + 5 * (
        _lines(view["prompt"]) + _lines(view["stimulus_text"]) + _lines(view["feedback"])
    )
    height += 4.6 * _lines(passage, 105) if passage else 0
    height += _image_mm(view["image"], 160) if asset else 0
    if view["table"]:
        height += 7 * (1 + len(view["table"]["rows"]))
    for choice in choices:
        height += 7 + 4.5 * (_lines(choice["text"], 80) - 1 if choice["text"] else 0)
        height += _image_mm(choice["image"], 140) if choice["asset"] else 0
    if not choices:
        height += 9 + 5 * _lines(view["given"])
    view["tall"] = height > TALL_BLOCK_MM if tall is None else view["block"] in tall
    view["estimate_mm"] = round(height)
    return view


def _keys_line(items: list[dict], keys: bool, labels: dict) -> str:
    """What the sheet says about answer keys: only true statements (spec 017 A3)."""
    keyed = [item for item in items if "correct_answer" in item]
    if not keys or not keyed:
        return labels["no_key"]
    if len(keyed) < len(items):
        return labels["some_keys"]
    return labels["keys_shown"]


def _sheet_view(sheet: dict, images: dict, tall: set[str] | None = None) -> dict:
    language = _lang(sheet.get("language"))
    labels = SHEET_LABELS[language]
    exam = sheet.get("exam") or {}
    items = sheet.get("items") or []
    keys = bool(sheet.get("keys_included"))
    passages = {str(p.get("id")): p.get("text") or "" for p in sheet.get("passages") or []}
    seen: set[str] = set()
    rows = []
    for item in items:
        passage = None
        pid = item.get("passage_id")
        if pid and str(pid) not in seen:
            seen.add(str(pid))
            passage = passages.get(str(pid)) or None
        rows.append(_item_view(sheet, item, passage, images, labels, keys, tall))
    minutes = exam.get("time_limit_minutes")
    allowed = labels["minutes"].format(n=minutes) if minutes else labels["no_limit"]
    if (sheet.get("attempt_number") or 1) > 1:
        allowed += "، " if language == "ar" else ", "
        allowed += labels["attempt"].format(n=sheet["attempt_number"])
    released = sheet.get("score_total") is not None
    return {
        "attempt_id": str(sheet.get("attempt_id") or ""),
        "language": language,
        "dir": "rtl" if language == "ar" else "ltr",
        "labels": labels,
        "title": exam.get("title") or "",
        "code": exam.get("code") or "",
        "subject": exam.get("subject") or "",
        "level": exam.get("level"),
        "submitted": day_text(sheet.get("submitted_at"), language),
        "allowed": allowed,
        "left_page": _left_page(sheet.get("left_page"), labels, language),
        # HR only (the exit_log block is null for anyone else).
        "submit_reason": _submit_reason(sheet.get("submit_reason"), labels)
        if isinstance(sheet.get("exit_log"), dict)
        else None,
        "exit_lines": _exit_lines(sheet.get("exit_log"), labels, language),
        "released": released,
        "score": number(sheet.get("score_total")),
        "passed": sheet.get("passed"),
        "pass_mark": number(sheet.get("pass_mark")),
        "by_ai": bool(sheet.get("marked_by_ai")),
        "sections": [
            {"name": s.get("name") or "", "score": number(s.get("score"))}
            for s in sheet.get("sections") or []
        ],
        "feedback": sheet.get("feedback") or "",
        "withheld": bool(sheet.get("content_withheld")),
        "keys": keys,
        "tally": _tally(items, labels),
        "counts": _counts(items, labels),
        "counts_of": labels["tally_total"].format(n=len(items)),
        "keys_line": _keys_line(items, keys, labels),
        "questions": rows,
    }


def _summary_view(summary: dict | None, language: str, labels: dict, density: int) -> dict | None:
    """The stored AI summary exactly as written: no word is cut (spec 017 A1)."""
    if not summary:
        return None
    text = summary.get("text") or {}
    return {
        "stale": bool(summary.get("stale")),
        "flow": FIT_STEPS[density][2],
        "overview": " ".join(str(text.get("overview") or "").split()),
        "strengths": [" ".join(str(s).split()) for s in text.get("strengths") or []],
        "needs_checking": [" ".join(str(s).split()) for s in text.get("needs_checking") or []],
        "next_step": " ".join(str(text.get("next_step") or "").split()),
        "byline": labels["written_by"].format(
            by=summary.get("generated_by") or "HR",
            at=day_text(summary.get("generated_at"), language),
        ),
    }


def auto_density(report: dict) -> int:
    """First fit step to try (0 normal, 1 tighter spacing, 2 9.5 pt), estimated from the content.

    The PDF checks the real layout and goes further down ``FIT_STEPS`` if needed.
    """
    summary = report.get("summary") or {}
    text = summary.get("text") or {}
    load = _word_count(text.get("overview")) + _word_count(text.get("next_step"))
    load += sum(_word_count(s) for s in text.get("strengths") or [])
    load += sum(_word_count(s) for s in text.get("needs_checking") or [])
    load += 14 * len(report.get("tiles") or [])
    notes = report.get("review_notes") or []
    load += sum(4 + _word_count(n.get("text")) for n in notes[: FIT_STEPS[0][1]])
    if load > 330:
        return 2
    if load > 250:
        return 1
    return 0


def _chart(tiles: list[dict], labels: dict) -> dict:
    """Score bars on a 0 to 10 scale, highest first; tests without a score last."""
    rows = []
    for tile in tiles:
        score = tile.get("score_total")
        pass_mark = tile.get("pass_mark")
        released = score is not None
        try:
            pct = max(0.0, min(100.0, float(score) * 10)) if released else 0.0
            pass_pct = max(0.0, min(100.0, float(pass_mark) * 10)) if pass_mark is not None else 0.0
        except (TypeError, ValueError):
            pct = pass_pct = 0.0
        passed = tile.get("passed")
        rows.append(
            {
                "code": tile.get("code") or "",
                "title": tile.get("title") or "",
                "released": released,
                "sort": float(score) if released else -1.0,
                "score": number(score),
                "pct": round(pct, 2),
                "pass_pct": round(pass_pct, 2),
                "pass_mark": number(pass_mark),
                "pass_label": labels["pass_mark_line"].format(n=number(pass_mark)),
                "passed": passed,
                "verdict": labels["pass"] if passed else labels["not_yet"],
            }
        )
    rows.sort(key=lambda row: row["sort"], reverse=True)
    marks = {row["pass_mark"] for row in rows if row["released"]}
    common = None
    if len(marks) == 1:
        row = next(r for r in rows if r["released"])
        common = {
            "pct": row["pass_pct"],
            "label": row["pass_label"],
            "side": "at-end" if row["pass_pct"] > 70 else "at-start",
        }
    return {"rows": rows, "common_pass": common, "ticks": [0, 2, 4, 6, 8, 10]}


def number_list(numbers: list[int], language: str) -> str:
    """[3, 5] -> "3 and 5"; [1, 2, 3, 4, 7, 9] -> "1–4, 7 and 9" (Arabic: "1–4، 7 و9")."""
    runs: list[str] = []
    values = sorted(set(numbers))
    i = 0
    while i < len(values):
        j = i
        while j + 1 < len(values) and values[j + 1] == values[j] + 1:
            j += 1
        if j - i >= 2:
            runs.append(f"{values[i]}–{values[j]}")
            i = j + 1
        else:
            runs.append(str(values[i]))
            i += 1
    if len(runs) <= 1:
        return runs[0] if runs else ""
    if language == "ar":
        return "، ".join(runs[:-1]) + " و" + runs[-1]
    return ", ".join(runs[:-1]) + " and " + runs[-1]


def group_notes(notes: list[dict], sheets: list[dict], language: str) -> list[dict]:
    """One line per test and reason (spec 017): never one line per question."""
    labels = LABELS[_lang(language)]
    totals = {str(s.get("attempt_id")): len(s.get("items") or []) for s in sheets or []}
    sources = {
        (str(s.get("attempt_id")), item.get("number")): (
            "nobody"
            if item.get("mark") is None
            else "ai"
            if item.get("mark_source") == "ai"
            else "person"
        )
        for s in sheets or []
        for item in s.get("items") or []
    }
    order: list[tuple] = []
    groups: dict[tuple, dict] = {}
    for note in notes or []:
        key = (str(note.get("attempt_id") or note.get("code")), note.get("kind") or "")
        if key not in groups:
            groups[key] = {"code": note.get("code") or "", "kind": key[1], "numbers": []}
            order.append(key)
        if note.get("item_number") is not None:
            groups[key]["numbers"].append(int(note["item_number"]))
    lines = []
    for key in order:
        group = groups[key]
        numbers = sorted(set(group["numbers"]))
        many = len(numbers) != 1
        q = labels["q_many"] if many else labels["q_one"]
        nums = number_list(numbers, language)
        kind = group["kind"]
        if kind == "no_key":
            who_set = {sources.get((key[0], n), "person") for n in numbers}
            who = (
                labels["who_mixed"]
                if who_set >= {"person", "ai"}
                else labels[f"who_{who_set.pop()}"]
                if len(who_set) == 1
                else labels["who_person"]
            )
            if numbers and len(numbers) == totals.get(key[0]) and len(numbers) > 1:
                text = labels["note_all_no_key"].format(n=len(numbers), who=who)
            else:
                text = labels["note_some_no_key"].format(
                    q=q,
                    nums=nums,
                    have=labels["have"] if many else labels["has"],
                    were=labels["were"] if many else labels["was"],
                    who=who,
                )
        elif kind == "mark_differs":
            text = labels["note_differs"].format(q=q, nums=nums)
        elif kind in ("awaiting", "unreleased"):
            text = labels[f"note_{kind}"]
        else:
            text = ""
        lines.append({"ref": group["code"], "kind": kind, "text": " ".join(text.split())})
    return lines


def _overview_rows(sheets: list[dict]) -> list[dict]:
    """One row per answer sheet for the overview page (all values from the sheets)."""
    rows = []
    for sheet in sheets:
        rows.append(
            {
                "id8": sheet["attempt_id"][:8],
                "code": sheet["code"],
                "title": sheet["title"],
                "language": sheet["language"],
                "released": sheet["released"],
                "score": sheet["score"],
                "passed": sheet["passed"],
                "pass_mark": sheet["pass_mark"],
                "sections": [
                    {
                        "name": section["name"],
                        "score": section["score"],
                        "pct": _pct(section["score"]),
                    }
                    for section in sheet["sections"]
                ],
                "counts": sheet["counts"],
                "withheld": sheet["withheld"],
                "submitted": sheet["submitted"],
                "allowed": sheet["allowed"],
                "left_page": sheet["left_page"],
            }
        )
    return rows


def _pct(text) -> float:
    try:
        return round(max(0.0, min(100.0, float(text) * 10)), 2)
    except (TypeError, ValueError):
        return 0.0


def person_context(
    report: dict,
    images: dict | None = None,
    density: int | None = None,
    tall: set[str] | None = None,
) -> dict:
    """Template values. ``tall``: block ids allowed to break (None: estimate heights)."""
    language = _lang(report.get("language"))
    labels = LABELS[language]
    density = auto_density(report) if density is None else max(0, min(FIT_MAX, density))
    css_level, shown, _flow = FIT_STEPS[density]
    show_sections = True
    person = report.get("person") or {}
    notes = report.get("review_notes") or []
    grouped = group_notes(notes, report.get("sheets") or [], language)
    footer = report.get("footer") or {}
    sheet_views = [_sheet_view(sheet, images or {}, tall) for sheet in report.get("sheets") or []]
    tiles = []
    for tile in report.get("tiles") or []:
        passed = tile.get("passed")
        tiles.append(
            {
                "code": tile.get("code") or "",
                "title": tile.get("title") or "",
                "released": tile.get("score_total") is not None,
                "score": number(tile.get("score_total")),
                "pass_mark": number(tile.get("pass_mark")),
                "passed": passed,
                "verdict": labels["pass"]
                if passed
                else labels["not_yet"]
                if passed is False
                else labels["no_score"],
                "sections": [
                    {"name": s.get("name") or "", "score": number(s.get("score"))}
                    for s in (tile.get("sections") or [] if show_sections else [])
                ],
            }
        )
    return {
        "kind": "person",
        "language": language,
        "dir": "rtl" if language == "ar" else "ltr",
        "labels": labels,
        "density": css_level,
        "title": f"{person.get('name') or ''} - {labels['report']}",
        "person": {
            "name": person.get("name") or "",
            "kind": labels["candidate"]
            if person.get("kind") == "candidate"
            else labels["employee"],
            "role": person.get("role") or "",
            "team": person.get("team") or "",
        },
        "prepared": day_text(date.today(), language),
        "tiles": tiles,
        "summary": _summary_view(report.get("summary"), language, labels, density),
        "chart": _chart(report.get("tiles") or [], labels),
        "logo_uri": logo_data_uri(),
        "font_css": font_face_css(),
        "footer_line": footer.get("confidentiality") or "",
        "notes": grouped[:shown],
        "notes_more": grouped[shown:],
        "person_name": person.get("name") or "",
        "sheets": sheet_views,
        "overview": _overview_rows(sheet_views),
        "footer": {
            "disclaimer": footer.get("disclaimer") or "",
            "confidentiality": footer.get("confidentiality") or "",
        },
        "page_label": labels["page"],
        "of_label": labels["of"],
    }


def render_person_html(
    report: dict,
    images: dict | None = None,
    density: int | None = None,
    tall: set[str] | None = None,
) -> str:
    """The person assessment report as one self-contained HTML document."""
    return _env.get_template("person_report.html.j2").render(
        **person_context(report, images, density, tall)
    )


# ---- survey insights ------------------------------------------------------------------


def _bar(value) -> dict:
    if value is None:
        return {"text": "No score", "width": 0, "empty": True}
    mean = max(0.0, min(10.0, float(value)))
    # One decimal, half away from zero, as the insights page and the AI reading show it.
    return {"text": f"{round1(mean):.1f}", "width": round(mean * 10, 1), "empty": False}


def survey_context(insights: dict, reading: dict | None) -> dict:
    company = insights.get("company") or {}
    means = company.get("dimensions") or {}
    teams = insights.get("teams") or []
    dimensions = []
    for label in insights.get("dimension_labels") or []:
        key = label.get("key")
        dimensions.append(
            {
                "name": label.get("dimension") or key,
                "code": label.get("instrument_code") or "",
                "company": _bar(means.get(key)),
                "teams": [
                    {
                        "name": team.get("name") or "",
                        "responses": team.get("response_count") or 0,
                        "bar": _bar((team.get("dimensions") or {}).get(key)),
                    }
                    for team in teams
                ],
            }
        )
    result = (reading or {}).get("result") if (reading or {}).get("state") == "ready" else None
    sections = []
    if result:
        for field, title in SURVEY_SECTIONS:
            points = [
                {
                    "title": point.get("title") or "",
                    "detail": point.get("detail") or "",
                    "priority": point.get("priority") or "",
                    "dimensions": ", ".join(point.get("dimensions") or []),
                    "teams": ", ".join(point.get("teams") or []),
                }
                for point in result.get(field) or []
            ]
            if points:
                sections.append({"title": title, "points": points})
    period = insights.get("period") or ""
    return {
        "kind": "survey",
        "language": "en",
        "dir": "ltr",
        "labels": LABELS["en"],
        "title": f"Survey insights - {period_text(period)}",
        "period": period_text(period),
        "status": insights.get("status") or "",
        "as_of": day_text(insights.get("as_of")),
        "opens": day_text(insights.get("opens_at")),
        "closes": day_text(insights.get("closes_at")),
        "prepared": day_text(date.today()),
        "eligible": insights.get("eligible_count"),
        "participated": insights.get("participation_count"),
        "responses": insights.get("response_count"),
        "team_filter": teams[0]["name"] if len(teams) == 1 and teams[0].get("name") else "",
        "dimensions": dimensions,
        "reading": {
            "summary": result.get("summary") or "",
            "sections": sections,
            "generated": day_text((reading or {}).get("generated_at")),
            "responses": (reading or {}).get("response_count"),
            "low_data": bool((reading or {}).get("low_data")),
        }
        if result
        else None,
        "footer": SURVEY_FOOTER,
        "footer_line": SURVEY_FOOTER["confidentiality"],
        "logo_uri": logo_data_uri(),
        "font_css": font_face_css(),
        "page_label": "Page",
        "of_label": "of",
    }


def render_survey_html(insights: dict, reading: dict | None) -> str:
    """Survey insights exactly as ``insights`` and ``reading`` return them, as HTML."""
    return _env.get_template("survey_report.html.j2").render(**survey_context(insights, reading))


# ---- PDF ---------------------------------------------------------------------------------


def _weasyprint():
    if os.name == "nt" and not os.environ.get("WEASYPRINT_DLL_DIRECTORIES") and MSYS2_BIN.is_dir():
        os.environ["WEASYPRINT_DLL_DIRECTORIES"] = str(MSYS2_BIN)
    try:
        import weasyprint
    except (ImportError, OSError) as error:
        raise ApiError(
            "REPORT_PDF_UNAVAILABLE",
            "PDF files cannot be made on this server right now. Download the HTML file instead.",
            503,
        ) from error
    return weasyprint


def _document(html: str):
    weasyprint = _weasyprint()
    from weasyprint.urls import URLFetcher

    # Only data: URIs (the inlined pictures) may load; nothing leaves the server.
    fetcher = URLFetcher(allowed_protocols={"data"}, allow_redirects=False, timeout=1)
    return weasyprint.HTML(string=html, base_url=None, url_fetcher=fetcher).render()


def render_pdf(html: str) -> bytes:
    """One HTML document (from ``render_*_html``) as PDF bytes."""
    return _document(html).write_pdf()


def _page_of(document) -> dict[str, int]:
    pages: dict[str, int] = {}
    for index, page in enumerate(document.pages):
        for anchor in page.anchors:
            pages.setdefault(anchor, index)
    return pages


def split_blocks(document) -> set[str]:
    """Question blocks (``q-<id8>-<n>``) whose start and end fall on different pages."""
    pages = _page_of(document)
    split = set()
    for anchor, page in pages.items():
        if anchor.startswith("start-q-"):
            block = anchor[len("start-") :]
            if pages.get(f"end-{block}", page) != page:
                split.add(block)
    return split


def render_person_pdf(report: dict, images: dict | None = None) -> bytes:
    """The person report as PDF.

    1. Page 1 goes down ``FIT_STEPS`` (tighter spacing, then 9.5 pt text)
       until the summary ends on page 1; if it still does not, the summary
       continues on page 2. AI text is never cut.
    2. Every question block first keeps together. A block that still lands on
       two pages is taller than a page: only those are laid out again with
       breaks allowed between their parts and options (never inside a picture,
       a table or one option), so they no longer leave a blank page part.
    """
    start = auto_density(report)
    document = None
    density = start
    for density in range(start, FIT_MAX + 1):
        document = _document(render_person_html(report, images, density, tall=set()))
        if document.pages and "summary-end" in document.pages[0].anchors:
            break
    tall = split_blocks(document)
    if tall:
        document = _document(render_person_html(report, images, density, tall=tall))
    return document.write_pdf()
