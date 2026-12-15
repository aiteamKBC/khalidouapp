"""Spec 018: the comparison PDF and the ZIP of person reports (specs/018-results-export/contracts.md).

The comparison PDF is built from ``ExportData`` (``assessment_export_data.collect``)
in the spec 017 print design (same base template, tokens, fonts and logo):

1. A cover band with the title and the facts (people, tests, prepared, scope).
2. A people x tests table: one row per person, one column per test. Each cell
   holds the score and the word "Pass" or "Not yet" with its tint and icon,
   or "—" when the person did not take the test. The header row repeats on
   every page and a row never splits.

   Columns: up to ``PORTRAIT_TESTS`` (6) tests the table is portrait and starts
   under the cover facts. With more tests the table pages are A4 landscape
   (named page ``wide``) and the tests are split into groups of at most
   ``LANDSCAPE_TESTS`` (10) columns; each group is its own table with every
   person, so no column is ever squeezed below a readable width.
3. One page per person: name, type, role, team, the 017 score bars, and the
   stored AI summary (or "Not generated"; a "Stale" chip when stale).

It never contains answer sheets, answer keys, correct answers, marker feedback
or review notes: only what ``ExportData`` holds at the person and test level,
and of that only the scores, the pass marks and the AI summary.

``zip_bytes`` is different by owner decision (16 Dec 2026): it holds the
existing individual report PDF per person, which includes correct answers.

Page anchors (0-height ``.mk`` spans, as in spec 017): ``start-row-<n>`` /
``end-row-<n>`` around each table row (``<n>`` is the 1-based person number;
later column groups use ``g<k>-<n>``), and ``person-<n>`` at the start of each
person page.
"""

from __future__ import annotations

import io
import math
import re
import zipfile
from collections.abc import Callable, Iterable
from datetime import date
from pathlib import PurePosixPath
from uuid import UUID

from sqlalchemy.orm import Session

from app.services import assessment_report_render as render
from app.services.report_assets import font_face_css, logo_data_uri

PORTRAIT_TESTS = 6
LANDSCAPE_TESTS = 10

LABELS = {
    "en": {
        "title": "Assessment comparison",
        "confidential": "Confidential",
        "people": "People",
        "tests": "Tests",
        "attempts": "Attempts",
        "prepared": "Prepared",
        "scope": "Scope",
        "results": "Results by person",
        "tests_list": "Tests in this export",
        "person_col": "Person",
        "sep": ", ",
        "group": "Tests {first} to {last} of {total}",
        "pass_mark": "Pass mark {n}",
        "passed_of": "{n} of {total} passed",
        "pass": "Pass",
        "not_yet": "Not yet",
        "not_taken": "Not taken",
        "no_score": "No score",
        "taken_times": "{n} attempts, latest shown",
        "employee": "Employee",
        "candidate": "Candidate",
        "type": "Assessed as",
        "role": "Role",
        "team": "Team",
        "scores": "Scores",
        "no_tests": "No released test in this export.",
        "summary": "Summary",
        "ai_label": "AI-assisted",
        "not_generated": "Not generated",
        "not_generated_line": "No AI summary has been generated for this person yet.",
        "stale": "Stale",
        "stale_line": "Results changed since this summary was written.",
        "strengths": "Strengths",
        "needs_checking": "Needs checking",
        "next_step": "Next step",
        "none_listed": "None noted.",
        "generated_on": "Generated on {at}",
        "legend": "Scores are out of 10. The dashed line on each bar is that test's pass mark.",
        "disclaimer": "AI-assisted reading; not a hiring decision or a psychological assessment.",
        "footer": (
            "Confidential. For HR use only. Scores and summaries only: "
            "contains no answer keys or answers."
        ),
        "page": "Page",
        "of": "of",
    },
    "ar": {
        "title": "مقارنة نتائج التقييم",
        "confidential": "سري",
        "people": "الأشخاص",
        "tests": "الاختبارات",
        "attempts": "المحاولات",
        "prepared": "تاريخ الإعداد",
        "scope": "النطاق",
        "results": "النتائج حسب الشخص",
        "tests_list": "الاختبارات في هذا التصدير",
        "person_col": "الشخص",
        "sep": "، ",
        "group": "الاختبارات {first} إلى {last} من {total}",
        "pass_mark": "درجة النجاح {n}",
        "passed_of": "نجح {n} من {total}",
        "pass": "ناجح",
        "not_yet": "لم ينجح بعد",
        "not_taken": "لم يُختبر",
        "no_score": "بلا درجة",
        "taken_times": "{n} محاولات، تظهر الأحدث",
        "employee": "موظف",
        "candidate": "مرشّح",
        "type": "الصفة",
        "role": "الوظيفة",
        "team": "الفريق",
        "scores": "الدرجات",
        "no_tests": "لا يوجد اختبار معلنة نتيجته في هذا التصدير.",
        "summary": "الملخص",
        "ai_label": "بمساعدة الذكاء الاصطناعي",
        "not_generated": "لم يُنشأ",
        "not_generated_line": "لم يُنشأ ملخص بالذكاء الاصطناعي لهذا الشخص بعد.",
        "stale": "قديم",
        "stale_line": "تغيّرت النتائج منذ كتابة هذا الملخص.",
        "strengths": "نقاط القوة",
        "needs_checking": "يحتاج إلى مراجعة",
        "next_step": "الخطوة التالية",
        "none_listed": "لا شيء.",
        "generated_on": "أُنشئ في {at}",
        "legend": "الدرجات من 10. الخط المتقطع على كل شريط هو درجة النجاح في ذلك الاختبار.",
        "disclaimer": "قراءة بمساعدة الذكاء الاصطناعي؛ ليست قرار توظيف ولا تقييماً نفسياً.",
        "footer": "سري. لاستخدام الموارد البشرية فقط. درجات وملخصات فقط: لا يتضمن مفاتيح إجابة ولا إجابات.",
        "page": "صفحة",
        "of": "من",
    },
}


_ARABIC = re.compile(r"[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]")
_LATIN = re.compile(r"[A-Za-z]")


def text_dir(text) -> str:
    """Direction of a stored text (WeasyPrint does not resolve ``dir="auto"``)."""
    value = str(text or "")
    arabic = _ARABIC.search(value)
    latin = _LATIN.search(value)
    if arabic and (not latin or arabic.start() < latin.start()):
        return "rtl"
    return "ltr"


def _lang(value) -> str:
    return "ar" if value == "ar" else "en"


def _chunks(items: list, size: int) -> list[list]:
    return [items[i : i + size] for i in range(0, len(items), size)] or [[]]


def _latest_by_test(attempts: list[dict]) -> dict[str, tuple[dict, int]]:
    """Per instrument: the latest submitted attempt and how many there are."""
    latest: dict[str, tuple[dict, int]] = {}
    for attempt in attempts:
        key = str(attempt.get("instrument_id") or attempt.get("code") or "")
        seen = latest.get(key)
        count = (seen[1] if seen else 0) + 1
        if seen is None or str(attempt.get("submitted_at") or "") >= str(
            seen[0].get("submitted_at") or ""
        ):
            latest[key] = (attempt, count)
        else:
            latest[key] = (seen[0], count)
    return latest


def _cell(found: tuple[dict, int] | None, labels: dict) -> dict:
    if found is None:
        return {"state": "none", "text": "—", "label": labels["not_taken"]}
    attempt, count = found
    score = attempt.get("score")
    passed = attempt.get("passed")
    if score is None:
        state, word = "none", labels["no_score"]
    elif passed is True:
        state, word = "pass", labels["pass"]
    elif passed is False:
        state, word = "fail", labels["not_yet"]
    else:
        state, word = "plain", ""
    return {
        "state": state,
        "text": render.number(score),
        "word": word,
        "more": labels["taken_times"].format(n=count) if count > 1 else "",
    }


def _test_columns(tests: list[dict], latest: list[dict], labels: dict) -> list[dict]:
    """Table columns, with the pass mark (when one for everyone) and how many passed."""
    columns = []
    for test in tests:
        key = str(test.get("instrument_id") or test.get("code") or "")
        marks, taken, passed = set(), 0, 0
        for person_latest in latest:
            found = person_latest.get(key)
            if not found:
                continue
            attempt = found[0]
            if attempt.get("pass_mark") is not None:
                marks.add(render.number(attempt.get("pass_mark")))
            if attempt.get("passed") is not None:
                taken += 1
                passed += 1 if attempt.get("passed") else 0
        columns.append(
            {
                "key": key,
                "code": test.get("code") or "",
                "title": test.get("title") or "",
                "pass_mark": labels["pass_mark"].format(n=next(iter(marks)))
                if len(marks) == 1
                else "",
                "passed_of": labels["passed_of"].format(n=passed, total=taken) if taken else "",
            }
        )
    return columns


def _summary_view(summary: dict | None, labels: dict, language: str) -> dict | None:
    if not summary:
        return None
    text = summary.get("text")
    if isinstance(text, dict):  # the person report's shape, tolerated
        overview = text.get("overview")
        strengths = text.get("strengths")
        checks = text.get("needs_checking")
        next_step = text.get("next_step")
    else:
        overview = text
        strengths = summary.get("strengths")
        checks = summary.get("needs_checking")
        next_step = summary.get("next_step")
    return {
        "stale": bool(summary.get("stale")),
        "language": _lang(summary.get("language") or language),
        "overview": " ".join(str(overview or "").split()),
        "strengths": [" ".join(str(s).split()) for s in strengths or []],
        "needs_checking": [" ".join(str(s).split()) for s in checks or []],
        "next_step": " ".join(str(next_step or "").split()),
        "byline": labels["generated_on"].format(
            at=render.day_text(summary.get("generated_at"), language)
        )
        if summary.get("generated_at")
        else "",
    }


def _person_view(
    index: int, person: dict, latest: dict, columns: list[dict], labels: dict, language: str
) -> dict:
    tiles = [
        {
            "code": attempt.get("code") or "",
            "title": attempt.get("title") or "",
            "score_total": attempt.get("score"),
            "pass_mark": attempt.get("pass_mark"),
            "passed": attempt.get("passed"),
        }
        for attempt, _count in latest.values()
    ]
    chart_labels = {
        "pass_mark_line": labels["pass_mark"],
        "pass": labels["pass"],
        "not_yet": labels["not_yet"],
    }
    return {
        "n": index,
        "name": person.get("name") or "",
        "kind": labels["candidate"] if person.get("type") == "candidate" else labels["employee"],
        "role": person.get("role") or "",
        "team": person.get("team") or "",
        "cells": {c["key"]: _cell(latest.get(c["key"]), labels) for c in columns},
        "chart": render._chart(tiles, chart_labels),
        "summary": _summary_view(person.get("summary"), labels, language),
    }


def comparison_context(
    data: dict, language: str = "en", row_pages: dict[str, int] | None = None
) -> dict:
    """Template values for ``comparison_report.html.j2``.

    ``row_pages`` maps a landscape group's prefix to the number of pages its
    rows took in a first layout; that group's rows are then cut into that many
    even slices, each on its own page, so no page is left nearly empty.
    """
    language = _lang(language)
    labels = LABELS[language]
    source = data.get("people") or []
    latest = [_latest_by_test(person.get("attempts") or []) for person in source]
    columns = _test_columns(data.get("tests") or [], latest, labels)
    people = [
        _person_view(i, person, latest[i - 1], columns, labels, language)
        for i, person in enumerate(source, start=1)
    ]
    wide = len(columns) > PORTRAIT_TESTS
    # Balanced groups: 12 tests are two tables of 6, not 10 and 2.
    count = max(1, math.ceil(len(columns) / LANDSCAPE_TESTS))
    groups = _chunks(columns, max(1, math.ceil(len(columns) / count)))
    total = len(columns)
    table_groups = []
    first = 1
    for k, group in enumerate(groups):
        prefix = "" if k == 0 else f"g{k + 1}-"
        table_groups.append(
            {
                "prefix": prefix,
                "slices": _even_slices(len(people), (row_pages or {}).get(prefix, 1))
                if wide
                else [(0, len(people))],
                "columns": group,
                "caption": labels["group"].format(
                    first=first, last=first + len(group) - 1, total=total
                )
                if len(groups) > 1
                else "",
            }
        )
        first += len(group)
    scope = " ".join(str(data.get("scope_description") or "").split())
    return {
        "language": language,
        "dir": "rtl" if language == "ar" else "ltr",
        "labels": labels,
        "title": labels["title"],
        "wide": wide,
        "columns": columns,
        "groups": table_groups,
        "people": people,
        "facts": {
            "people": data.get("people_count", len(people)),
            "tests": total,
            "attempts": data.get("attempt_count", 0),
            "prepared": render.day_text(date.today(), language),
            "scope": scope,
        },
        "tdir": text_dir,
        "logo_uri": logo_data_uri(),
        "font_css": font_face_css(),
        "footer_line": labels["footer"],
        "page_label": labels["page"],
        "of_label": labels["of"],
    }


def _even_slices(count: int, pages: int) -> list[tuple[int, int]]:
    """``count`` rows cut into ``pages`` runs whose sizes differ by at most one."""
    pages = max(1, min(pages, count or 1))
    size, extra = divmod(count, pages)
    slices, start = [], 0
    for index in range(pages):
        end = start + size + (1 if index < extra else 0)
        slices.append((start, end))
        start = end
    return slices


def comparison_html(
    data: dict, language: str = "en", row_pages: dict[str, int] | None = None
) -> str:
    """The comparison report as one self-contained HTML document (nothing is fetched)."""
    template = render._env.get_template("comparison_report.html.j2")
    return template.render(**comparison_context(data, language, row_pages))


def _group_pages(document, context: dict) -> dict[str, int]:
    """Pages each landscape group's rows span in a rendered document."""
    pages = render._page_of(document)
    spans = {}
    for group in context["groups"]:
        prefix = group["prefix"]
        found = [
            pages[f"start-row-{prefix}{person['n']}"]
            for person in context["people"]
            if f"start-row-{prefix}{person['n']}" in pages
        ]
        if found:
            spans[prefix] = max(found) - min(found) + 1
    return spans


def comparison_pdf(data: dict, language: str = "en") -> bytes:
    """The comparison report as PDF (WeasyPrint; 503 ``REPORT_PDF_UNAVAILABLE`` without it).

    Landscape tables are laid out twice: the first pass counts the pages each
    column group's rows need, the second spreads the rows evenly over exactly
    that many pages (13 rows on 2 pages become 7 and 6, not 12 and 1). If the
    balanced layout would need more pages, the first one is kept.
    """
    first = render._document(comparison_html(data, language))
    context = comparison_context(data, language)
    if not context["wide"]:
        return first.write_pdf()
    spans = _group_pages(first, context)
    if not any(pages > 1 for pages in spans.values()):
        return first.write_pdf()
    balanced = render._document(comparison_html(data, language, spans))
    if len(balanced.pages) > len(first.pages):
        return first.write_pdf()
    return balanced.write_pdf()


# ---- ZIP of person reports ---------------------------------------------------------------


def unique_name(name: str, used: set[str]) -> str:
    """``a.pdf``, then ``a (2).pdf``, ``a (3).pdf`` (case-insensitive, as on Windows)."""
    path = PurePosixPath(name)
    candidate, n = name, 1
    while candidate.lower() in used:
        n += 1
        candidate = f"{path.stem} ({n}){path.suffix}"
    used.add(candidate.lower())
    return candidate


def zip_bytes(
    db: Session,
    access,
    employee_ids: Iterable[UUID],
    language: str = "en",
    on_progress: Callable[[int], None] | None = None,
) -> bytes:
    """One existing person report PDF per person (with correct answers, owner decision).

    Same path as the person report download: ``build_report`` (every released
    attempt), ``load_images`` for the company, ``render_person_pdf``. People
    with no released attempt are skipped. ``on_progress(done)`` is called after
    each person. HR only (``build_report`` checks it).
    """
    from app.services import assessment_report

    language = _lang(language)
    today = date.today()
    used: set[str] = set()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for done, employee_id in enumerate(employee_ids, start=1):
            report = assessment_report.build_report(db, access, employee_id, None, language)
            sheets = report.get("sheets") or []
            if sheets:
                images = render.load_images(db, access.admin.company_id, sheets)
                content = render.render_person_pdf(report, images)
                person = report.get("person") or {}
                name = render.person_file_name(person.get("name") or "", today, "pdf")
                archive.writestr(unique_name(name, used), content)
            if on_progress is not None:
                on_progress(done)
    return out.getvalue()
