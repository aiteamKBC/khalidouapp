# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 018 agent A: the Excel workbook and CSV of a results export.

Most tests build ``ExportData`` by hand (the contract shape); one runs a real
export of a keyed, person-marked paper and checks the files hold no keys.
"""

import csv
import io
from uuid import UUID

from openpyxl import load_workbook

from app.models import Employee
from app.services import assessment_export_files as files
from test_assessment_exam import exam  # noqa: F401
from test_assessment_export_data import FORBIDDEN_TEXT, emp, keyed_export
from test_assessment_report import ai  # noqa: F401
from test_hci_foundation import hci_api  # noqa: F401

ARABIC_NAME = "سارة أحمد"
ARABIC_TEXT = "أداء جيد في أغلب أسئلة الاختيار مع بعض الأخطاء."
DANGEROUS = ['=HYPERLINK("http://x.invalid","y")', "+1", "@x", "-2+3", "\tTab", "\rCR"]


def attempt(code="LOG1", score=7.5, passed=False, **extra):
    return {
        "attempt_id": f"a-{code}",
        "instrument_id": f"i-{code}",
        "code": code,
        "title": f"Test {code}",
        "score": score,
        "pass_mark": 8.0,
        "passed": passed,
        "sections": [{"name": "Logic", "score": 7.5}, {"name": "Verbal", "score": 6.0}],
        "correct": 3,
        "wrong": 2,
        "not_answered": 1,
        "person_marked": 1,
        "submitted_at": "2026-12-14T09:30:00+00:00",
        "time_allowed_minutes": 30,
        "left_page_count": 2,
        "left_page_seconds": 40,
        "marking_mode": "mixed",
        "feedback": "",
        **extra,
    }


def person(name, kind="employee", attempts=None, summary=None, notes=None, **extra):
    return {
        "employee_id": f"e-{name}",
        "type": kind,
        "name": name,
        "role": "Engineer",
        "team": "Team A",
        "attempts": attempts if attempts is not None else [attempt()],
        "summary": summary,
        "notes": notes or [],
        **extra,
    }


def dataset(people, tests=None):
    tests = (
        tests
        if tests is not None
        else [
            {"instrument_id": "i-LOG1", "code": "LOG1", "title": "Test LOG1"},
            {"instrument_id": "i-VRB1", "code": "VRB1", "title": "Test VRB1"},
        ]
    )
    return {
        "people": people,
        "tests": tests,
        "people_count": len(people),
        "attempt_count": sum(len(p["attempts"]) for p in people),
    }


def sheet_values(content: bytes) -> dict[str, list[list]]:
    book = load_workbook(io.BytesIO(content))
    return {
        sheet.title: [list(row) for row in sheet.iter_rows(values_only=True)]
        for sheet in book.worksheets
    }


def csv_rows(content: bytes) -> list[list[str]]:
    assert content.startswith(b"\xef\xbb\xbf")
    return list(csv.reader(io.StringIO(content.decode("utf-8-sig"), newline="")))


# ---- safe_cell ---------------------------------------------------------------------------


def test_safe_cell():
    for text in DANGEROUS:
        assert files.safe_cell(text) == "'" + text
    assert files.safe_cell("Plain") == "Plain"
    assert files.safe_cell(ARABIC_NAME) == ARABIC_NAME
    assert files.safe_cell(7.5) == 7.5 and files.safe_cell(3) == 3
    assert files.safe_cell(None) is None


# ---- workbook ------------------------------------------------------------------------------


def test_workbook_sheets_headers_and_numbers():
    summary = {
        "text": "Overview text.",
        "strengths": ["One", "Two"],
        "needs_checking": ["Three"],
        "next_step": "Next.",
        "language": "en",
        "generated_at": "2026-12-14T10:00:00+00:00",
        "stale": True,
    }
    data = dataset(
        [
            person(
                "Alice",
                attempts=[attempt(), attempt("VRB1", 9.0, True)],
                summary=summary,
                notes=[{"code": "LOG1", "kind": "no_key", "text": "question 6 has no key"}],
            ),
            person("Bob", kind="candidate", attempts=[attempt("VRB1", 6.0, False)]),
        ]
    )
    content = files.xlsx(data)
    book = load_workbook(io.BytesIO(content))
    assert book.sheetnames == ["Summary", "Results", "Notes"]
    for sheet in book.worksheets:
        assert sheet.freeze_panes == "A2"
        assert sheet.auto_filter.ref and sheet.auto_filter.ref.startswith("A1:")
        assert sheet["A1"].font.bold
        assert sheet.column_dimensions["A"].width > 0
    values = sheet_values(content)
    summary_rows = values["Summary"]
    assert summary_rows[0] == [
        *files.SUMMARY_LEAD,
        "LOG1 score",
        "VRB1 score",
        *files.SUMMARY_TAIL,
    ]
    alice = summary_rows[1]
    assert alice[:6] == ["Employee", "Alice", "Engineer", "Team A", 7.5, 9.0]
    assert alice[6:8] == [2, 1]
    assert alice[8:] == [
        "Overview text.",
        "One\nTwo",
        "Three",
        "Next.",
        "English",
        "2026-12-14",
        "Stale",
    ]
    bob = summary_rows[2]
    # Not taken: blank; no summary: "Not generated".
    assert bob[:6] == ["Candidate", "Bob", "Engineer", "Team A", None, 6.0]
    assert bob[8] == "Not generated" and bob[-1] is None

    results = values["Results"]
    assert results[0] == list(files.RESULTS_HEADERS)
    assert len(results) == 4
    first = dict(zip(files.RESULTS_HEADERS, results[1], strict=True))
    assert first["Score"] == 7.5 and isinstance(first["Score"], float)
    assert first["Pass mark"] == 8 and first["Pass / not yet"] == "Not yet"
    assert first["Section scores"] == "Logic 7.5; Verbal 6"
    assert (first["Correct"], first["Wrong"], first["Not answered"]) == (3, 2, 1)
    assert first["Marked by a person"] == 1
    assert first["Submitted at (UTC)"] == "2026-12-14 09:30"
    assert first["Time allowed (minutes)"] == 30 and first["Times left the exam page"] == 2
    assert first["Marking mode"] == "Mixed"
    assert dict(zip(files.RESULTS_HEADERS, results[2], strict=True))["Pass / not yet"] == "Pass"
    assert values["Notes"] == [
        list(files.NOTES_HEADERS),
        ["Alice", "LOG1", "question 6 has no key"],
    ]
    wrapped = book["Results"].cell(row=2, column=files.RESULTS_HEADERS.index("Section scores") + 1)
    assert wrapped.alignment.wrap_text


def test_formula_injection_is_neutralised_in_xlsx_and_csv():
    people = [
        person(
            text,
            attempts=[attempt(feedback=text, title=text)],
            notes=[{"code": "LOG1", "kind": "no_key", "text": text}],
            role=text,
            team=text,
        )
        for text in DANGEROUS
    ]
    data = dataset(people)
    book = load_workbook(io.BytesIO(files.xlsx(data)))
    for sheet in book.worksheets:
        for row in sheet.iter_rows(min_row=2):
            for cell in row:
                assert cell.data_type != "f", (sheet.title, cell.coordinate, cell.value)
                if isinstance(cell.value, str) and cell.value:
                    assert cell.value[0] not in "=+-@\t\r", (sheet.title, cell.value)
    names = [row[1] for row in sheet_values(files.xlsx(data))["Results"][1:]]
    # The sheet XML stores a bare CR as a line break; the prefix is what matters.
    assert [name[0] for name in names] == ["'"] * len(DANGEROUS)
    assert names[0] == "'" + DANGEROUS[0]
    rows = csv_rows(files.csv_bytes(data))
    for row in rows[1:]:
        for value in row:
            assert not value or value[0] not in "=+-@\t\r", value
    assert rows[1][1] == "'" + DANGEROUS[0]


def test_arabic_round_trips():
    summary = {
        "text": ARABIC_TEXT,
        "strengths": ["سؤال الأرقام صحيح."],
        "needs_checking": [],
        "next_step": "مراجعة.",
        "language": "ar",
        "generated_at": "2026-12-14T10:00:00+00:00",
        "stale": False,
    }
    data = dataset(
        [
            person(
                ARABIC_NAME,
                attempts=[attempt(feedback="ملاحظة عامة", title="اختبار المنطق")],
                summary=summary,
            )
        ]
    )
    values = sheet_values(files.xlsx(data))
    assert values["Summary"][1][1] == ARABIC_NAME
    assert values["Summary"][1][8] == ARABIC_TEXT
    assert values["Summary"][1][12] == "Arabic"
    result = dict(zip(files.RESULTS_HEADERS, values["Results"][1], strict=True))
    assert result["Name"] == ARABIC_NAME and result["Test name"] == "اختبار المنطق"
    assert result["Overall marker feedback"] == "ملاحظة عامة"
    content = files.csv_bytes(data)
    assert b"\r\n" in content
    rows = csv_rows(content)
    assert rows[0] == list(files.RESULTS_HEADERS)
    assert rows[1][1] == ARABIC_NAME and rows[1][4] == "اختبار المنطق"
    assert rows[1][5] == "7.5" and rows[1][6] == "8"


def test_empty_export_still_has_headers():
    data = dataset([], tests=[])
    values = sheet_values(files.xlsx(data))
    assert values["Summary"] == [[*files.SUMMARY_LEAD, *files.SUMMARY_TAIL]]
    assert values["Results"] == [list(files.RESULTS_HEADERS)]
    assert csv_rows(files.csv_bytes(data)) == [list(files.RESULTS_HEADERS)]


# ---- a real export carries no keys --------------------------------------------------------


def test_real_export_files_hold_no_keys_and_neutralise_names(exam, ai):
    h = exam
    with h.factory() as db:
        db.get(Employee, UUID(emp(h))).name = '=HYPERLINK("http://x.invalid","y")'
        db.commit()
    data = keyed_export(h)
    assert data["people_count"] == 1 and data["attempt_count"] == 2
    cells = [
        str(value)
        for rows in sheet_values(files.xlsx(data)).values()
        for row in rows
        for value in row
        if value is not None
    ]
    text = "\n".join(cells)
    csv_text = files.csv_bytes(data).decode("utf-8-sig")
    for forbidden in FORBIDDEN_TEXT:
        assert forbidden not in text, forbidden
        assert forbidden not in csv_text, forbidden
    assert "'=HYPERLINK" in text and "'=HYPERLINK" in csv_text
