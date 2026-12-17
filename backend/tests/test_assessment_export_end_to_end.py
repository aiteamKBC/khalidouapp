# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 018, lead integration: the real export path end to end, no fakes.

Synthetic people take a synthetic paper over HTTP (the spec 013 fixtures);
``start_export`` then runs the real ``collect`` and the real builders, writes
the file, and ``download_export`` serves it. Checks the counts add up, that no
answer key leaves the system in Excel or CSV, and Arabic survives.
"""

import csv
import io
from uuid import UUID

import pytest
from fastapi import BackgroundTasks
from openpyxl import load_workbook

from app.core.config import settings
from app.models import AdminUser, Employee
from app.services import assessment_exports
from app.services.assessment_access import access_for
from test_assessment_exam import KEYS, METHODOLOGY, NUMERIC_KEY, exam, paper  # noqa: F401
from test_assessment_report import ai, mark_all, summarise, taken  # noqa: F401
from test_assessment_station import WEAK
from test_hci_foundation import data, hci_api  # noqa: F401


@pytest.fixture
def storage(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "assessment_export_storage_path", tmp_path)
    return tmp_path


def _export(h, file_format: str) -> bytes:
    with h.factory() as db:
        access = access_for(db, db.get(AdminUser, h.admins["hr"].id))
        job = assessment_exports.start_export(
            db,
            access,
            {"source": "results", "people": None, "filters": {}, "format": file_format},
            BackgroundTasks(),
        )
        assert job["status"] == "ready" and job["download_ready"], job
        served = assessment_exports.download_export(db, access, UUID(job["id"]))
        return open(served["path"], "rb").read()


def _all_text(workbook) -> str:
    return "\n".join(
        str(cell.value)
        for sheet in workbook.worksheets
        for row in sheet.iter_rows()
        for cell in row
        if cell.value is not None
    )


def test_real_xlsx_and_csv_hold_counts_and_no_keys(exam, storage):
    h = exam
    taken(h, answers=WEAK)
    with h.factory() as db:
        db.get(Employee, h.employees["visible"].id).name = "سارة =SUM(A1)"
        db.commit()

    book = load_workbook(io.BytesIO(_export(h, "xlsx")))
    assert [sheet.title for sheet in book.worksheets] == ["Summary", "Results", "Notes"]
    results = book["Results"]
    header = [cell.value for cell in results[1]]
    row = dict(zip(header, [cell.value for cell in results[2]], strict=True))
    parts = ("Correct", "Wrong", "Not answered", "Marked by a person", "Marked by AI")
    assert all(isinstance(row[name], int) for name in parts)
    assert sum(row[name] for name in parts) > 0
    assert row["Name"] == "'سارة =SUM(A1)" or row["Name"] == "سارة =SUM(A1)"
    summary = book["Summary"]
    assert "Not generated" in "\n".join(str(c.value) for r in summary.iter_rows() for c in r)
    assert results.freeze_panes == "A2" and results.auto_filter.ref

    text = _all_text(book)
    assert METHODOLOGY not in text and "correct_answer" not in text

    raw = _export(h, "csv")
    assert raw.startswith(b"\xef\xbb\xbf")
    lines = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
    assert lines[0][: len(header)] == header[: len(lines[0])]
    assert "سارة =SUM(A1)" in lines[1][1]
    assert METHODOLOGY not in raw.decode("utf-8-sig")


def test_the_five_counts_add_up_to_the_questions():
    from app.services.assessment_export_data import counts

    items = [
        {"outcome": "correct"},
        {"outcome": "wrong"},
        {"outcome": "blank"},
        {"outcome": "marked", "mark_source": "person"},
        {"outcome": "marked", "mark_source": "ai"},
        {"outcome": "marked"},
    ]
    result = counts(items)
    assert result == {
        "correct": 1,
        "wrong": 1,
        "not_answered": 1,
        "person_marked": 2,
        "ai_marked": 1,
    }
    assert sum(result.values()) == len(items)
