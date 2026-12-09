"""Independent synthetic Word fixture for the source's five English domains."""

import importlib.util
import json
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import pytest

from app.schemas.hci_content import VersionDraft
from app.domain.hci.scoring import score_dimensions, validate_rules


def compiler():
    path = Path(__file__).resolve().parents[2] / "scripts/operations/compile_hci_sources.py"
    spec = importlib.util.spec_from_file_location("source_compiler", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def word(path, paragraphs, table=None):
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    doc = ET.Element(ns + "document")
    body = ET.SubElement(doc, ns + "body")
    for value in paragraphs:
        ET.SubElement(ET.SubElement(ET.SubElement(body, ns + "p"), ns + "r"), ns + "t").text = value
    if table:
        target = ET.SubElement(body, ns + "tbl")
        for values in table:
            row = ET.SubElement(target, ns + "tr")
            for value in values:
                ET.SubElement(
                    ET.SubElement(ET.SubElement(ET.SubElement(row, ns + "tc"), ns + "p"), ns + "r"),
                    ns + "t",
                ).text = value
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w") as archive:
        archive.writestr("word/document.xml", ET.tostring(doc, encoding="utf-8"))


def test_english_compilation_preserves_numbered_ids_tasks_stimuli_and_five_domain_rules(tmp_path):
    mod = compiler()
    root = tmp_path / "snapshot/private-source/originals"
    path = root / "01 Employee Profiling/ENG - Synthetic source.docx"
    lines = [
        "Synthetic English diagnostic",
        "Read participation instructions first.",
        "Language use",
    ]
    passage = "Passage R: Synthetic reading stimulus, kept inside the active assessment."
    writing = "Writing task (10 minutes): Write a synthetic workplace email."
    speaking = "Speaking task (5 minutes): Explain a synthetic process."
    for number in range(1, 16):
        if number == 6:
            lines.extend(["Reading comprehension", passage])
        if number == 11:
            lines.extend(
                [
                    "Listening comprehension (assessor reads script L)",
                    "Read questions before listening; do not view the assessor script.",
                ]
            )
        lines.extend(
            [
                f"ENG{number:02} Synthetic source question {number}",
                "A. Fixture A; B. Fixture B; C. Fixture C; D. Fixture D",
            ]
        )
    lines.extend(
        [
            "Productive language tasks",
            writing,
            speaking,
            "Administrator guide",
            "Restricted administration follows this boundary.",
        ]
    )
    word(path, lines)
    word(
        tmp_path / "snapshot/restricted-assessor/originals/ENG - Synthetic assessor.docx",
        [
            "Listening script - assessor only",
            "PRIVATE-LISTENING-SENTINEL",
            "Report language use, reading, listening, writing and speaking separately.",
            "Language use, reading, listening: each 10 × correct/5. Writing and speaking use the five-criterion rubric (0–2 per criterion, total 0–10).",
        ],
        [["ID", "Key"]] + [[f"ENG{n:02}", "A"] for n in range(1, 16)],
    )
    package = mod.compile_document(path, root)
    draft = VersionDraft.model_validate(package["draft"])
    assert package["private_review"]["original_ids"] == [f"ENG{n:02}" for n in range(1, 16)]
    assert len(draft.items) == 17
    assert [row["application_id"] for row in package["private_review"]["source_task_aliases"]] == [
        "source-task:ENG:writing",
        "source-task:ENG:speaking",
    ]
    assert (
        passage not in draft.source.instructions
        and writing not in draft.source.instructions
        and speaking not in draft.source.instructions
    )
    by_id = {item.original_id: item for item in draft.items}
    for number in range(6, 11):
        assert by_id[f"ENG{number:02}"].stimulus_text == passage
        assert by_id[f"ENG{number:02}"].stimulus_language == "en"
    assert all(by_id[f"ENG{number:02}"].audio_required for number in range(11, 16))
    assert by_id["source-task:ENG:writing"].prompt == writing
    assert by_id["source-task:ENG:speaking"].prompt == speaking
    assert by_id["source-task:ENG:speaking"].response_format == "speaking_audio"
    assert "not an original numbered question ID" in by_id["source-task:ENG:writing"].source_note
    assert "PRIVATE-LISTENING-SENTINEL" not in json.dumps(
        {key: value for key, value in package.items() if key != "restricted_package"}
    )
    restricted = package["restricted_package"]
    assert "PRIVATE-LISTENING-SENTINEL" in restricted["assessor"]["rubric"]
    rules = restricted["scoring"]
    assert [row["name"] for row in rules["dimensions"]] == [
        "Language use",
        "Reading",
        "Listening",
        "Writing",
        "Speaking",
    ]
    assert [row["item_ids"] for row in rules["dimensions"][:3]] == [
        [f"ENG{n:02}" for n in range(start, start + 5)] for start in (1, 6, 11)
    ]
    assert all(
        (row["mark_min"], row["mark_max"], row["mark_step"]) == (0, 10, 1)
        for row in rules["dimensions"][3:]
    )
    items = [item.model_dump(mode="json") for item in draft.items]
    validate_rules(items, rules)
    result = score_dimensions(
        items,
        {
            "ENG01": "A",
            "ENG02": "A",
            "ENG03": "A",
            "ENG04": "B",
            "ENG05": "B",
            "source-task:ENG:writing": "Synthetic response",
        },
        rules,
    )
    assert result["dimensions"]["Language use"]["score"] == 6
    assert result["dimensions"]["Reading"]["score"] == 0
    assert result["dimensions"]["Writing"]["state"] == "awaiting_assessor"
    assert result["dimensions"]["Speaking"]["state"] == "insufficient_answers"
    word(
        tmp_path / "snapshot/restricted-assessor/originals/ENG - Synthetic assessor.docx",
        ["Changed rubric:0-3 per criterion; requires actual reconciliation."],
        [["ID", "Key"]] + [[f"ENG{n:02}", "A"] for n in range(1, 16)],
    )
    with pytest.raises(ValueError, match="source scoring text changed"):
        mod.compile_document(path, root)
