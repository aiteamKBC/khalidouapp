"""Spec 013 import: spreadsheet template, Word KBC layout, problems lists.

Only synthetic documents generated here are used. No real paper or key.
"""

import csv
import importlib.util
import io
import logging
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import pytest

from app.services import assessment_import as importer
from test_assessment_bank import bank_api  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
KEY_MARKER = "KEYTEXT-SECRET-4410"


def docx(paragraphs=(), tables=()) -> bytes:
    document = ET.Element(W + "document")
    body = ET.SubElement(document, W + "body")
    for value in paragraphs:
        ET.SubElement(ET.SubElement(ET.SubElement(body, W + "p"), W + "r"), W + "t").text = value
    for table in tables:
        target = ET.SubElement(body, W + "tbl")
        for values in table:
            row = ET.SubElement(target, W + "tr")
            for value in values:
                cell = ET.SubElement(row, W + "tc")
                ET.SubElement(
                    ET.SubElement(ET.SubElement(cell, W + "p"), W + "r"), W + "t"
                ).text = value
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", ET.tostring(document, encoding="utf-8"))
    return buffer.getvalue()


def csv_bytes(rows) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(importer.COLUMNS)
    for row in rows:
        writer.writerow([row.get(name, "") for name in importer.COLUMNS])
    return buffer.getvalue().encode("utf-8")


def upload(b, path, actor, files, form):
    return b.call("POST", path, actor, files=files, data=form)


GOOD_ROWS = [
    {
        "section": "Logic",
        "item_id": "L1",
        "kind": "single_choice",
        "prompt": "Pick B",
        "prompt_ar": "اختر ب",
        "choice_a": "a",
        "choice_b": "b",
        "choice_c": "c",
        "choice_d": "d",
        "answer": "b",
        "rationale": "because",
    },
    {"section": "Logic", "item_id": "L2", "kind": "numeric", "prompt": "Half?", "answer": "1/2"},
    {
        "section": "Habits",
        "item_id": "H1",
        "kind": "scale",
        "prompt": "How often?",
        "label_min": "Never",
        "label_max": "Always",
        "allow_na": "yes",
    },
    {
        "item_id": "R1",
        "kind": "free_text",
        "prompt": "Explain the table",
        "passage_id": "P1",
        "passage": "A shared passage.",
        "table": "Year|Sales\n2025|10\n2026|12",
    },
    {"item_id": "R2", "kind": "free_text", "prompt": "Explain again", "passage_id": "P1"},
]
BAD_ROWS = [
    {"item_id": "X1", "kind": "essay", "prompt": "Unknown kind"},  # row 7
    {"item_id": "L1", "kind": "free_text", "prompt": "Duplicate id"},  # row 8
    {  # row 9: invalid key letter, never echoed
        "item_id": "L3",
        "kind": "single_choice",
        "prompt": "Pick",
        "choice_a": "a",
        "choice_b": "b",
        "answer": KEY_MARKER,
    },
    {"item_id": "L4", "kind": "single_choice", "prompt": "One option", "choice_a": "a"},  # row 10
]


def test_spreadsheet_import_makes_a_draft_and_lists_problems(bank_api, caplog):  # noqa: F811
    b = bank_api
    caplog.set_level(logging.DEBUG)
    response = upload(
        b,
        "/imports/spreadsheet",
        "lead",
        {"file": ("synthetic.csv", csv_bytes(GOOD_ROWS + BAD_ROWS), "text/csv")},
        {"code": "IMP-01", "title": "Imported synthetic", "track": "exam", "kind": "exam"},
    )
    result = data(response, 201)
    assert result["item_count"] == 6  # 5 good rows + L3 (its key is the problem)
    assert result["key_count"] == 2
    problems = result["problems"]
    by_row = {(p.get("row"), p.get("item_id")): p["message"] for p in problems if p.get("row")}
    assert by_row[(7, "X1")] == "Unknown question kind; the row was skipped."
    assert by_row[(8, "L1")] == "Duplicate question ID; the row was skipped."
    assert by_row[(9, "L3")] == "The key must be one of the question's option letters (A to H)."
    assert "L4" in {p.get("item_id") for p in problems if p.get("row") == 10}
    assert KEY_MARKER not in response.text
    assert KEY_MARKER not in caplog.text and "because" not in caplog.text
    test = data(b.call("GET", f"/bank/{result['instrument_id']}", "lead"))
    assert test["author"]["id"] == str(b.h.admins["lead"].id)
    assert test["state"] == "draft"
    items = {item["original_id"]: item for item in test["current_version"]["items"]}
    assert items["H1"]["allow_na"] is True and items["H1"]["scale_labels"]["max"] == "Always"
    assert items["R1"]["table"] == {
        "headers": ["Year", "Sales"],
        "rows": [["2025", "10"], ["2026", "12"]],
    }
    assert items["R2"]["passage_id"] == "P1"
    assert test["current_version"]["passages"] == [
        {"id": "P1", "text": "A shared passage.", "text_ar": ""}
    ]
    keys = data(
        b.call(
            "GET",
            f"/bank/{result['instrument_id']}/versions/{result['version_id']}/keys",
            "lead",
        )
    )
    assert {k["item_id"]: k["answer"] for k in keys["answer_keys"]} == {"L1": "B", "L2": "1/2"}
    # Readiness problems come back too: L3 still has no key.
    assert {"item_id": "L3", "message": "This question has no answer key."} in problems


def xlsx_with_shared_strings(rows) -> bytes:
    strings, sheet_rows = [], []
    for r, row in enumerate(rows, start=1):
        cells = []
        for c, value in enumerate(row):
            ref = chr(65 + c) + str(r)
            if isinstance(value, (int, float)):
                cells.append(f'<c r="{ref}"><v>{value}</v></c>')
            elif value:
                strings.append(value)
                cells.append(f'<c r="{ref}" t="s"><v>{len(strings) - 1}</v></c>')
        sheet_rows.append(f'<row r="{r}">{"".join(cells)}</row>')
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    shared = "".join(f"<si><r><t>{s[:3]}</t></r><r><t>{s[3:]}</t></r></si>" for s in strings)
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("xl/sharedStrings.xml", f'<sst xmlns="{ns}">{shared}</sst>')
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            f'<worksheet xmlns="{ns}"><sheetData>{"".join(sheet_rows)}</sheetData></worksheet>',
        )
    return buffer.getvalue()


def test_xlsx_reading_handles_shared_strings_and_numbers():
    content = xlsx_with_shared_strings(
        [
            ["item_id", "kind", "prompt", "answer"],
            ["N1", "numeric", "Two halves", 1.0],
            ["N2", "numeric", "Quarter", 0.25],
        ]
    )
    parsed = importer.read_spreadsheet("book.xlsx", content)
    assert [item["original_id"] for item in parsed.items] == ["N1", "N2"]
    assert parsed.items[0]["prompt"] == "Two halves"  # rich-text runs joined
    assert {k: v["answer"] for k, v in parsed.keys.items()} == {"N1": "1", "N2": "0.25"}


def test_templates_download_with_the_import_columns(bank_api):  # noqa: F811
    b = bank_api
    response = b.call("GET", "/imports/template.xlsx", "lead")
    assert response.status_code == 200
    rows = importer._xlsx_rows(response.content)
    assert rows == [importer.COLUMNS]  # first sheet holds only the header
    csv_response = b.call("GET", "/imports/template.csv", "hr")
    assert csv_response.content.decode("utf-8-sig").strip() == ",".join(importer.COLUMNS)
    assert b.call("GET", "/imports/template.csv", "empty").status_code == 403


def test_hostile_or_oversized_files_are_refused(bank_api):  # noqa: F811
    b = bank_api
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            '<!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet><sheetData/></worksheet>',
        )
    hostile = upload(
        b,
        "/imports/spreadsheet",
        "hr",
        {"file": ("evil.xlsx", buffer.getvalue(), "application/octet-stream")},
        {"code": "EVIL-01", "title": "x"},
    )
    assert hostile.status_code == 422
    big = upload(
        b,
        "/imports/spreadsheet",
        "hr",
        {"file": ("big.csv", b"x" * (importer.MAX_FILE_BYTES + 1), "text/csv")},
        {"code": "BIG-01", "title": "x"},
    )
    assert big.status_code == 413
    many = csv_bytes(
        [{"kind": "free_text", "prompt": f"Q{i}"} for i in range(importer.MAX_ROWS + 1)]
    )
    too_many = upload(
        b,
        "/imports/spreadsheet",
        "hr",
        {"file": ("many.csv", many, "text/csv")},
        {"code": "MANY-01", "title": "x"},
    )
    assert too_many.status_code == 422
    assert too_many.json()["error"]["code"] == "ASSESSMENT_IMPORT_TOO_MANY_ROWS"


def objective_paper(code="LOG"):
    lines = ["Synthetic logic paper", "Read each question and choose one option."]
    for number in range(1, 4):
        lines += [
            f"{code}{number:02} Synthetic question {number}",
            f"سؤال تجريبي {number}",
            "A. one; B. two; C. three; D. four",
            "A. واحد؛ B. اثنان؛ C. ثلاثة؛ D. أربعة",
        ]
    lines += [f"{code}04 Broken question", "A. only; C. skipped"]
    lines += ["Administrator guide", "Restricted text after this line."]
    return lines


def key_table(code="LOG"):
    return [["ID", "Key", "Why"]] + [
        [f"{code}{n:02}", "BCA"[n - 1], KEY_MARKER] for n in range(1, 4)
    ]


def test_word_import_reads_the_kbc_layout_with_a_separate_key_document(bank_api):  # noqa: F811
    b = bank_api
    response = upload(
        b,
        "/imports/word",
        "lead",
        {
            "file": (
                "LOG - Synthetic logic.docx",
                docx(objective_paper()),
                "application/octet-stream",
            ),
            "keys_file": (
                "LOG keys.docx",
                docx(["Assessor"], [key_table()]),
                "application/octet-stream",
            ),
        },
        {"track": "exam", "kind": "reasoning"},
    )
    result = data(response, 201)
    assert result["code"] == "LOG" and result["item_count"] == 3 and result["key_count"] == 3
    assert {
        "item_id": "LOG04",
        "message": "This question needs 2 to 8 options lettered A to H in order.",
    } in result["problems"]
    assert KEY_MARKER not in str(result["problems"])
    test = data(b.call("GET", f"/bank/{result['instrument_id']}", "lead"))
    assert test["title"] == "Synthetic logic" and test["languages"] == ["en", "ar"]
    first = test["current_version"]["items"][0]
    assert first["prompt"] == "Synthetic question 1" and first["prompt_ar"] == "سؤال تجريبي 1"
    assert [c["text_ar"] for c in first["choices"]] == ["واحد", "اثنان", "ثلاثة", "أربعة"]
    # Clean generated instructions replace the paper's opening text (spec 013 design pass).
    assert test["current_version"]["instructions"].startswith("This is the Synthetic logic test.")
    assert "Synthetic logic paper" not in test["current_version"]["instructions"]
    assert "A إلى D" in test["current_version"]["instructions_ar"]


def compiler():
    path = Path(__file__).resolve().parents[2] / "scripts/operations/compile_hci_sources.py"
    spec = importlib.util.spec_from_file_location("source_compiler_parity", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_word_parser_matches_the_existing_source_compiler(tmp_path):
    lines = [
        line
        for line in objective_paper()
        if not line.startswith("LOG04") and line != "A. only; C. skipped"
    ]
    root = tmp_path / "snapshot/private-source/originals"
    paper = root / "01 Employee Profiling/LOG - Synthetic logic.docx"
    paper.parent.mkdir(parents=True)
    paper.write_bytes(docx(lines))
    keys = tmp_path / "snapshot/restricted-assessor/originals/LOG - Synthetic logic assessor.docx"
    keys.parent.mkdir(parents=True)
    keys.write_bytes(docx(["Assessor"], [key_table()]))
    compiled = compiler().compile_document(paper, root)
    ours = importer.parse_word(paper.name, paper.read_bytes(), keys.read_bytes())
    fields = ("original_id", "prompt", "prompt_ar", "kind", "choices")
    from app.schemas.hci_content import ContentItem

    normalized = [
        ContentItem.model_validate(i).model_dump(mode="json") for i in compiled["draft"]["items"]
    ]
    assert len(normalized) == 3
    assert [{k: i[k] for k in fields} for i in ours.items] == [
        {k: i[k] for k in fields} for i in normalized
    ]
    expected_keys = {
        k["item_id"]: k["answer"] for k in compiled["restricted_package"]["assessor"]["answer_keys"]
    }
    assert {k: v["answer"] for k, v in ours.keys.items()} == expected_keys


def test_word_rating_paper_keeps_sections_and_reverse_scoring(bank_api):  # noqa: F811
    b = bank_api
    questions = [["ID", "English", "Arabic"]] + [
        [f"JS{n:02}", f"Statement {n}", f"عبارة {n}"] for n in range(1, 5)
    ]
    dimensions = [
        ["Dimension", "البعد", "Items", "Minimum"],
        ["Pay", "الأجر", "JS01–JS02", "2/2"],
        ["Work", "العمل", "JS03-JS04", "2/2"],
    ]
    paper = docx(
        ["Synthetic satisfaction", "Reverse scoring: JS02 and JS04. Dimension score is the mean."],
        [questions, dimensions],
    )
    result = data(
        upload(
            b,
            "/imports/word",
            "hr",
            {"file": ("JS - Synthetic satisfaction.docx", paper, "application/octet-stream")},
            {"code": "JS-SYN", "track": "open", "kind": "staff_survey"},
        ),
        201,
    )
    test = data(b.call("GET", f"/bank/{result['instrument_id']}", "hr"))
    sections = {i["original_id"]: i["section"] for i in test["current_version"]["items"]}
    assert sections == {"JS01": "Pay", "JS02": "Pay", "JS03": "Work", "JS04": "Work"}
    published = data(
        b.call(
            "POST",
            f"/bank/{result['instrument_id']}/publish",
            "hr",
            json={"expected_revision": test["current_version"]["revision"]},
        )
    )
    from uuid import UUID

    from sqlalchemy.orm import undefer

    from app.domain.hci.scoring import score_dimensions
    from app.models.hci_content import HciContentVersion
    from app.services.hci_configuration import source_rules

    with b.h.factory() as db:
        version = db.get(
            HciContentVersion,
            UUID(published["current_version"]["id"]),
            options=[undefer(HciContentVersion.items)],
        )
        rules = source_rules(db, b.h.company_id, version.id, version)
        scored = score_dimensions(
            version.items, {"JS01": 8, "JS02": 3, "JS03": 6, "JS04": 10}, rules
        )
    # Pay: 8 and reversed 3 -> 8 => 8.0. Work: 6 and reversed 10 -> 1 => 3.5 (by hand).
    assert scored["dimensions"]["Pay"]["score"] == 8.0
    assert scored["dimensions"]["Work"]["score"] == 3.5


def test_word_without_kbc_questions_is_refused(bank_api):  # noqa: F811
    response = upload(
        bank_api,
        "/imports/word",
        "hr",
        {"file": ("notes.docx", docx(["Just a memo"]), "application/octet-stream")},
        {"code": "MEMO"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "ASSESSMENT_IMPORT_LAYOUT"


@pytest.mark.parametrize("value", ["", "not a zip"])
def test_unreadable_word_files(value):
    from app.core.exceptions import ApiError

    with pytest.raises(ApiError):
        importer.parse_word("x.docx", value.encode())
