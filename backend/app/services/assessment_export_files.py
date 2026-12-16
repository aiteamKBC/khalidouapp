"""Spec 018 agent A: the Excel workbook and the CSV of a bulk results export.

Input is ``assessment_export_data.collect`` (``ExportData``), which holds no
answer keys, correct answers, marking guides or per-question answers; nothing
here adds any. Every text cell goes through ``safe_cell`` (no formula
injection from names, titles or feedback). Scores stay numbers in Excel.
Column headers are fixed English labels (the constants below).
"""

import csv
import io
import re

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter

from app.services.assessment_report_render import number

SUMMARY_SHEET = "Summary"
RESULTS_SHEET = "Results"
NOTES_SHEET = "Notes"

SUMMARY_LEAD = ("Type", "Name", "Role / job title", "Team")
TEST_SCORE_HEADER = "{code} score"
SUMMARY_TAIL = (
    "Tests taken",
    "Tests passed",
    "AI summary",
    "Strengths",
    "Needs checking",
    "Next step",
    "Summary language",
    "Summary generated",
    "Stale",
)
RESULTS_HEADERS = (
    "Type",
    "Name",
    "Team",
    "Test code",
    "Test name",
    "Score",
    "Pass mark",
    "Pass / not yet",
    "Section scores",
    "Correct",
    "Wrong",
    "Not answered",
    "Marked by a person",
    "Marked by AI",
    "Submitted at (UTC)",
    "Time allowed (minutes)",
    "Times left the exam page",
    "Submit reason",
    "Marking mode",
    "Overall marker feedback",
)
NOTES_HEADERS = ("Person", "Test", "Note")

TYPE_TEXT = {"employee": "Employee", "candidate": "Candidate"}
MODE_TEXT = {"auto": "Automatic", "mixed": "Mixed", "ai": "AI", "human": "Person"}
LANGUAGE_TEXT = {"en": "English", "ar": "Arabic"}
# Spec 021: blank for attempts submitted before the reason was kept.
REASON_TEXT = {
    "person": "Person",
    "time_up": "Time ran out",
    "forced": "Forced: left the exam page",
}
NOT_GENERATED = "Not generated"
STALE = "Stale"
PASS, NOT_YET = "Pass", "Not yet"

# Widths in characters; wrapped columns hold long text.
SUMMARY_WIDTHS = {"Type": 12, "Name": 28, "Role / job title": 24, "Team": 24}
SUMMARY_TAIL_WIDTHS = (12, 12, 60, 45, 45, 45, 16, 18, 8)
RESULTS_WIDTHS = (12, 28, 24, 14, 32, 9, 10, 14, 36, 9, 9, 13, 18, 18, 14, 14, 14, 26, 14, 60)
NOTES_WIDTHS = (28, 14, 80)
TEST_WIDTH = 14
WRAPPED = {
    "AI summary",
    "Strengths",
    "Needs checking",
    "Next step",
    "Section scores",
    "Overall marker feedback",
    "Note",
}

_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")
_ILLEGAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def safe_cell(value):
    """Spreadsheet-safe text: ``'`` before text starting with = + - @, tab or CR.

    Numbers, booleans and None are returned unchanged (numbers stay numbers).
    """
    if value is None or isinstance(value, bool | int | float):
        return value
    text = str(value)
    return "'" + text if text.startswith(_FORMULA_START) else text


# ---- rows -------------------------------------------------------------------------------


def _verdict(passed) -> str:
    return "" if passed is None else PASS if passed else NOT_YET


def _sections(sections: list[dict]) -> str:
    return "; ".join(
        f"{row.get('name') or ''} {number(row.get('score'))}".strip() for row in sections or []
    )


def _when(iso: str | None) -> str:
    """ISO time -> "YYYY-MM-DD HH:MM" (UTC, as stored)."""
    if not iso:
        return ""
    return str(iso).replace("T", " ")[:16]


def _latest(attempts: list[dict]) -> dict[str, dict]:
    """Latest attempt per test (by submitted time)."""
    latest: dict[str, dict] = {}
    for attempt in attempts:
        current = latest.get(attempt["instrument_id"])
        if current is None or (attempt["submitted_at"] or "") >= (current["submitted_at"] or ""):
            latest[attempt["instrument_id"]] = attempt
    return latest


def summary_headers(data: dict) -> list[str]:
    tests = [TEST_SCORE_HEADER.format(code=test["code"]) for test in data.get("tests", [])]
    return [*SUMMARY_LEAD, *tests, *SUMMARY_TAIL]


def summary_rows(data: dict) -> list[list]:
    rows = []
    for person in data.get("people", []):
        latest = _latest(person.get("attempts", []))
        scores = [
            (latest[test["instrument_id"]]["score"] if test["instrument_id"] in latest else None)
            for test in data.get("tests", [])
        ]
        summary = person.get("summary")
        if summary:
            tail = [
                summary.get("text", ""),
                "\n".join(summary.get("strengths", [])),
                "\n".join(summary.get("needs_checking", [])),
                summary.get("next_step", ""),
                LANGUAGE_TEXT.get(summary.get("language"), summary.get("language") or ""),
                (summary.get("generated_at") or "")[:10],
                STALE if summary.get("stale") else "",
            ]
        else:
            tail = [NOT_GENERATED, "", "", "", "", "", ""]
        rows.append(
            [
                TYPE_TEXT.get(person["type"], person["type"]),
                person["name"],
                person.get("role", ""),
                person.get("team", ""),
                *scores,
                len(latest),
                sum(1 for attempt in latest.values() if attempt.get("passed")),
                *tail,
            ]
        )
    return rows


def results_rows(data: dict) -> list[list]:
    rows = []
    for person in data.get("people", []):
        for attempt in person.get("attempts", []):
            rows.append(
                [
                    TYPE_TEXT.get(person["type"], person["type"]),
                    person["name"],
                    person.get("team", ""),
                    attempt["code"],
                    attempt["title"],
                    attempt.get("score"),
                    attempt.get("pass_mark"),
                    _verdict(attempt.get("passed")),
                    _sections(attempt.get("sections", [])),
                    attempt.get("correct", 0),
                    attempt.get("wrong", 0),
                    attempt.get("not_answered", 0),
                    attempt.get("person_marked", 0),
                    attempt.get("ai_marked", 0),
                    _when(attempt.get("submitted_at")),
                    attempt.get("time_allowed_minutes"),
                    attempt.get("left_page_count"),
                    REASON_TEXT.get(attempt.get("submit_reason") or "", ""),
                    MODE_TEXT.get(attempt.get("marking_mode"), attempt.get("marking_mode") or ""),
                    attempt.get("feedback", ""),
                ]
            )
    return rows


def notes_rows(data: dict) -> list[list]:
    return [
        [person["name"], note.get("code", ""), note.get("text", "")]
        for person in data.get("people", [])
        for note in person.get("notes", [])
    ]


# ---- Excel ------------------------------------------------------------------------------


def _xlsx_value(value):
    value = safe_cell(value)
    return _ILLEGAL.sub("", value) if isinstance(value, str) else value


def _sheet(book: Workbook, title: str, headers: list[str], rows: list[list], widths) -> None:
    sheet = book.create_sheet(title)
    sheet.append([_xlsx_value(value) for value in headers])
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    wrap = Alignment(wrap_text=True, vertical="top")
    wrapped = [index for index, header in enumerate(headers) if header in WRAPPED]
    for row in rows:
        sheet.append([_xlsx_value(value) for value in row])
        if wrapped:
            for index in wrapped:
                sheet.cell(row=sheet.max_row, column=index + 1).alignment = wrap
    for index, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(1, sheet.max_row)}"


def xlsx(data: dict) -> bytes:
    """The workbook: Summary, Results and Notes sheets."""
    book = Workbook()
    book.remove(book.active)
    headers = summary_headers(data)
    widths = [
        SUMMARY_WIDTHS.get(header, TEST_WIDTH) for header in headers[: -len(SUMMARY_TAIL)]
    ] + list(SUMMARY_TAIL_WIDTHS)
    _sheet(book, SUMMARY_SHEET, headers, summary_rows(data), widths)
    _sheet(book, RESULTS_SHEET, list(RESULTS_HEADERS), results_rows(data), RESULTS_WIDTHS)
    _sheet(book, NOTES_SHEET, list(NOTES_HEADERS), notes_rows(data), NOTES_WIDTHS)
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


# ---- CSV --------------------------------------------------------------------------------


def _csv_value(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int | float):
        return number(value)
    return safe_cell(value)


def csv_bytes(data: dict) -> bytes:
    """The Results sheet as CSV: UTF-8 with BOM, CRLF line ends."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow([_csv_value(value) for value in RESULTS_HEADERS])
    for row in results_rows(data):
        writer.writerow([_csv_value(value) for value in row])
    return buffer.getvalue().encode("utf-8-sig")


__all__ = [
    "NOTES_HEADERS",
    "RESULTS_HEADERS",
    "SUMMARY_LEAD",
    "SUMMARY_TAIL",
    "TEST_SCORE_HEADER",
    "csv_bytes",
    "safe_cell",
    "xlsx",
]
