"""Spec 021 part 1: a worded label on every scale point.

Expected values are written out by hand from contracts.md section 1. Only
synthetic questions and files made here are used.
"""

import csv
import io

import pytest
from pydantic import ValidationError

from app.domain.assessments import bank_rules
from app.domain.hci import projection, scale_points
from app.domain.hci.scoring import score_dimensions
from app.schemas.hci_content import ContentItem
from app.services import assessment_import as importer
from app.services import assessment_report_render as render
from app.services import assessment_results as results
from test_assessment_import import docx, xlsx_with_shared_strings

TEN = [
    "Hate it",
    "Strongly dislike",
    "Dislike",
    "Slightly dislike",
    "Neutral",
    "Slightly enjoy",
    "Somewhat enjoy",
    "Enjoy",
    "Really enjoy",
    "Love it",
]
TEN_AR = [f"تسمية {n}" for n in range(1, 11)]
PARTIAL_MESSAGE = "Question 1: label every point of the scale, or only the two ends."


def scale(identity="S1", **extra):
    return {
        "original_id": identity,
        "prompt": "How much do you enjoy teamwork?",
        "prompt_ar": "إلى أي حد تستمتع بالعمل الجماعي؟",
        "kind": "scale",
        "scale_min": 1,
        "scale_max": 10,
        **extra,
    }


def stored(item: dict) -> dict:
    return ContentItem.model_validate(item).model_dump(mode="json")


def problems(items, languages=("en",)):
    return [
        problem["message"]
        for problem in bank_rules.publish_problems(
            items=items,
            passages=[],
            keys={},
            languages=list(languages),
            track="questionnaire",
            time_limit_minutes=None,
            marker_mode="auto",
            available_assets=set(),
        )
    ]


# ---- schema -----------------------------------------------------------------


def test_ends_only_keeps_its_exact_stored_shape():
    item = stored(scale(scale_labels={"min": "Never", "max": "Always"}))
    assert item["scale_labels"] == {"min": "Never", "max": "Always", "min_ar": "", "max_ar": ""}


def test_points_set_the_ends_and_must_cover_every_point():
    labels = {"min": "old", "max": "old", "points": TEN, "points_ar": TEN_AR}
    item = stored(scale(scale_labels=labels))
    assert item["scale_labels"]["min"] == "Hate it"
    assert item["scale_labels"]["max"] == "Love it"
    assert item["scale_labels"]["min_ar"] == "تسمية 1"
    assert item["scale_labels"]["max_ar"] == "تسمية 10"
    assert item["scale_labels"]["points"] == TEN
    with pytest.raises(ValidationError):
        stored(scale(scale_labels={"points": TEN[:9]}))
    with pytest.raises(ValidationError):
        stored(scale(scale_labels={"points": TEN, "points_ar": TEN_AR[:9]}))
    with pytest.raises(ValidationError):
        stored(scale(scale_labels={"points_ar": TEN_AR}))
    # A draft may hold blank points; publication refuses them (below).
    partial = stored(scale(scale_labels={"points": ["Low", *[""] * 8, "High"]}))
    assert partial["scale_labels"]["points"][4] == ""


# ---- publish ----------------------------------------------------------------


def test_publish_accepts_ends_only_and_all_ten():
    assert problems([scale(scale_labels={"min": "Never", "max": "Always"})]) == []
    assert problems([scale(scale_labels={"points": TEN})]) == []


def test_publish_blocks_partly_labelled_points():
    partial = ["Hate it", "", "Dislike", *TEN[3:]]
    assert problems([scale(scale_labels={"points": partial})]) == [PARTIAL_MESSAGE]
    spaces = [*TEN[:5], "   ", *TEN[6:]]
    assert problems([scale(scale_labels={"points": spaces})]) == [PARTIAL_MESSAGE]


def test_publish_blocks_incomplete_arabic_points_when_arabic_is_offered():
    arabic = scale(
        scale_labels={
            "points": TEN,
            "points_ar": [*TEN_AR[:9], ""],
            "min_ar": "تسمية 1",
            "max_ar": "",
        }
    )
    assert problems([arabic], ("en", "ar")) == ["The Arabic text is incomplete."]
    assert problems([arabic], ("en",)) == []
    complete = scale(scale_labels={"points": TEN, "points_ar": TEN_AR})
    assert problems([stored(complete)], ("en", "ar")) == []
    no_arabic = scale(scale_labels={"points": TEN, "min_ar": "a", "max_ar": "b"})
    assert problems([no_arabic], ("en", "ar")) == ["The Arabic text is incomplete."]


def test_projection_sends_points_in_the_attempt_language():
    item = stored(scale(scale_labels={"points": TEN, "points_ar": TEN_AR}))
    english = projection.employee_item(item, "en")["scale_labels"]
    assert english == {"min": "Hate it", "max": "Love it", "points": TEN}
    arabic = projection.employee_item(item, "ar")["scale_labels"]
    assert arabic == {"min": "تسمية 1", "max": "تسمية 10", "points": TEN_AR}
    assert projection.available_languages("X", [item]) == ["en", "ar"]
    english_only = stored(scale(scale_labels={"points": TEN, "min_ar": "a", "max_ar": "b"}))
    assert projection.available_languages("X", [english_only]) == ["en"]


# ---- import -----------------------------------------------------------------

HEADER = [
    "item_id",
    "kind",
    "prompt",
    "prompt_ar",
    "label_min",
    "label_max",
    *(f"label_{n}" for n in range(1, 11)),
    *(f"label_{n}_ar" for n in range(1, 11)),
]


def csv_bytes(rows) -> bytes:
    buffer = io.StringIO()
    csv.writer(buffer).writerows(rows)
    return buffer.getvalue().encode("utf-8")


def test_template_and_guide_list_the_point_columns():
    assert all(f"label_{n}" in importer.COLUMNS for n in range(1, 11))
    assert all(f"label_{n}_ar" in importer.COLUMNS for n in range(1, 11))
    assert len(importer.COLUMNS) <= importer.MAX_COLUMNS
    assert any(column == "label_1..label_10" for column, _ in importer.GUIDE)


@pytest.mark.parametrize("kind", ["csv", "xlsx"])
def test_import_reads_point_labels(kind):
    rows = [
        HEADER,
        ["S1", "scale", "Teamwork", "عمل", "Ignored", "", *TEN, *TEN_AR],
        # label_min still fills a blank label_1; Arabic only at the ends.
        ["S2", "scale", "Meetings", "", "Lowest", "", "", *TEN[1:], *[""] * 10],
    ]
    if kind == "csv":
        parsed = importer.read_spreadsheet("bank.csv", csv_bytes(rows))
    else:
        parsed = importer.read_spreadsheet("bank.xlsx", xlsx_with_shared_strings(rows))
    assert parsed.problems == []
    first, second = (item["scale_labels"] for item in parsed.items)
    assert first["points"] == TEN and first["points_ar"] == TEN_AR
    assert (first["min"], first["max"]) == ("Hate it", "Love it")
    assert (first["min_ar"], first["max_ar"]) == ("تسمية 1", "تسمية 10")
    assert second["points"] == ["Lowest", *TEN[1:]]
    assert "points_ar" not in second


def test_import_reports_labels_it_cannot_use_instead_of_dropping_them():
    header = [*HEADER, "scale_min", "scale_max"]
    rows = [
        header,
        # A 1-5 scale with label_6..label_10 filled: a problem, not a silent cut.
        ["S1", "scale", "Short", "", "", "", *TEN, *[""] * 10, "1", "5"],
        # Arabic point labels without English ones.
        ["S2", "scale", "Arabic only", "عمل", "", "", *[""] * 10, *TEN_AR, "", ""],
        # A 1-5 scale labelled on its own five points is fine.
        ["S3", "scale", "Five", "", "", "", *TEN[:5], *[""] * 5, *[""] * 10, "1", "5"],
    ]
    parsed = importer.read_spreadsheet("bank.csv", csv_bytes(rows))
    problems = {problem["item_id"]: problem["message"] for problem in parsed.problems}
    assert set(problems) == {"S1", "S2"}
    assert "label_6" in problems["S1"] and "only 5 points" in problems["S1"]
    assert "need the English ones" in problems["S2"]
    assert [item["original_id"] for item in parsed.items] == ["S3"]
    assert parsed.items[0]["scale_labels"]["points"] == TEN[:5]


def test_old_import_file_without_point_columns_is_unchanged():
    rows = [
        ["item_id", "kind", "prompt", "label_min", "label_max", "label_min_ar", "label_max_ar"],
        ["S1", "scale", "Teamwork", "Never", "Always", "أبداً", "دائماً"],
    ]
    parsed = importer.read_spreadsheet("old.csv", csv_bytes(rows))
    assert parsed.problems == []
    assert parsed.items[0]["scale_labels"] == {
        "min": "Never",
        "max": "Always",
        "min_ar": "أبداً",
        "max_ar": "دائماً",
    }


def test_word_anchor_table_fills_points_only_when_every_point_is_worded():
    questions = [["ID", "Statement", "Arabic", "1-10"], ["TMW01", "I enjoy teamwork", "أستمتع"]]
    full = [["Score", "English anchor", "Arabic"]] + [
        [str(n), TEN[n - 1], TEN_AR[n - 1]] for n in range(1, 11)
    ]
    parsed = importer.parse_word("TMW.docx", docx(tables=[full, questions]))
    labels = parsed.items[0]["scale_labels"]
    assert labels["points"] == TEN and labels["points_ar"] == TEN_AR
    ends = [
        ["Score", "English anchor", "Arabic"],
        ["1", "Never", "أبداً"],
        ["10", "Always", "دائماً"],
    ]
    parsed = importer.parse_word("TMW.docx", docx(tables=[ends, questions]))
    labels = parsed.items[0]["scale_labels"]
    assert "points" not in labels
    assert (labels["min"], labels["max"]) == ("Never", "Always")


# ---- answer sheet, report, scoring -------------------------------------------


def sheet_row(item, answer, arabic=False):
    return results._sheet_item(
        item,
        1,
        answer,
        arabic=arabic,
        keys={},
        human={},
        marks={},
        item_feedback={},
        flagged=False,
        with_keys=False,
    )


def test_answer_sheet_reads_the_point_label_in_the_attempt_language():
    item = stored(scale(allow_na=True, scale_labels={"points": TEN, "points_ar": TEN_AR}))
    assert sheet_row(item, 7)["answer_text"] == "7, Somewhat enjoy"
    assert sheet_row(item, 7, arabic=True)["answer_text"] == "7, تسمية 7"
    assert sheet_row(item, "na")["answer_text"] == "Not applicable"
    assert sheet_row(item, None)["answer_text"] == ""
    ends = stored(scale(scale_labels={"min": "Never", "max": "Always"}))
    assert sheet_row(ends, 1)["answer_text"] == "1, Never"
    assert sheet_row(ends, 5)["answer_text"] == "5"
    assert sheet_row(stored(scale()), 5)["answer_text"] == "5"
    assert results._response_text(item, 7, "ar") == "7, تسمية 7"
    assert results._response_text(item, "na", None) == "Not applicable"


def test_report_reads_the_same_way():
    item = stored(scale(allow_na=True, scale_labels={"points": TEN}))
    sheet = {"attempt_id": "a" * 32}
    for answer, language, expected in (
        (7, "en", "7, Somewhat enjoy (scale 1 to 10)"),
        ("na", "en", "Not applicable"),
        ("na", "ar", "لا ينطبق"),
    ):
        row = sheet_row(item, answer)
        view = render._item_view(sheet, row, None, {}, render.SHEET_LABELS[language], False)
        assert view["given"] == expected
    assert set(render.SHEET_LABELS["en"]) == set(render.SHEET_LABELS["ar"])


def test_scoring_is_unchanged_by_labels():
    rules = {"dimensions": [{"name": "D", "item_ids": ["S1", "S2"], "method": "mean"}]}
    plain = [stored(scale("S1", allow_na=True)), stored(scale("S2"))]
    labelled = [
        stored(scale("S1", allow_na=True, scale_labels={"points": TEN})),
        stored(scale("S2", scale_labels={"min": "Never", "max": "Always"})),
    ]
    answers = {"S1": 7, "S2": 4}
    # Mean of 7 and 4 = 5.5 (hand computed).
    assert score_dimensions(labelled, answers, rules) == score_dimensions(plain, answers, rules)
    assert score_dimensions(labelled, answers, rules)["dimensions"]["D"]["score"] == 5.5


def test_point_label_ignores_values_off_the_scale():
    item = stored(scale(scale_labels={"points": TEN}))
    assert scale_points.point_label(item, 11, False) == ""
    assert scale_points.point_label(item, "7.5", False) == ""
    assert scale_points.scale_answer_text(item, 10, False) == "10, Love it"
