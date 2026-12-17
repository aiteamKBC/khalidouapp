"""Spec 013 item additions: tables, passages, scale anchors, N/A; employee projection.

Expected values are worked out by hand from contracts.md section 5.
"""

import pytest
from pydantic import ValidationError

from app.domain.assessments import bank_rules
from app.domain.hci import projection
from app.domain.hci.scoring import score_dimensions, validate_answers, validate_rules
from app.schemas.hci_content import ContentItem, VersionDraft


def scale(identity, **extra):
    return {
        "original_id": identity,
        "prompt": "Rate it",
        "kind": "scale",
        "scale_min": 1,
        "scale_max": 10,
        **extra,
    }


def test_table_bounds_shape_and_arabic_shape():
    table = {"headers": ["Year", "Sales"], "rows": [["2025", "10"], ["2026", "12"]]}
    item = ContentItem.model_validate(
        {
            "original_id": "Q1",
            "prompt": "Read the table",
            "kind": "numeric_entry",
            "table": table,
            "table_ar": {
                "headers": ["السنة", "المبيعات"],
                "rows": [["2025", "10"], ["2026", "12"]],
            },
        }
    )
    assert item.table.headers == ["Year", "Sales"]
    with pytest.raises(ValidationError):  # ragged row
        ContentItem.model_validate(
            {
                "original_id": "Q1",
                "prompt": "x",
                "kind": "free_text",
                "table": {"headers": ["a", "b"], "rows": [["1"]]},
            }
        )
    with pytest.raises(ValidationError):  # 13 columns > 12
        ContentItem.model_validate(
            {
                "original_id": "Q1",
                "prompt": "x",
                "kind": "free_text",
                "table": {"headers": ["h"] * 13, "rows": []},
            }
        )
    with pytest.raises(ValidationError):  # 51 rows > 50
        ContentItem.model_validate(
            {
                "original_id": "Q1",
                "prompt": "x",
                "kind": "free_text",
                "table": {"headers": ["h"], "rows": [["c"]] * 51},
            }
        )
    with pytest.raises(ValidationError):  # cell > 500 characters
        ContentItem.model_validate(
            {
                "original_id": "Q1",
                "prompt": "x",
                "kind": "free_text",
                "table": {"headers": ["h"], "rows": [["c" * 501]]},
            }
        )
    with pytest.raises(ValidationError):  # Arabic table with another shape
        ContentItem.model_validate(
            {
                "original_id": "Q1",
                "prompt": "x",
                "kind": "free_text",
                "table": table,
                "table_ar": {"headers": ["a"], "rows": []},
            }
        )


def test_na_and_anchors_belong_to_scales_only():
    ContentItem.model_validate(
        scale("S1", allow_na=True, scale_labels={"min": "Never", "max": "Always"})
    )
    with pytest.raises(ValidationError):
        ContentItem.model_validate(
            {"original_id": "T1", "prompt": "x", "kind": "free_text", "allow_na": True}
        )
    with pytest.raises(ValidationError):
        ContentItem.model_validate(
            {"original_id": "T1", "prompt": "x", "kind": "free_text", "scale_labels": {"min": "a"}}
        )


def test_passages_must_exist_and_be_unique():
    items = [{"original_id": "R1", "prompt": "Q", "kind": "free_text", "passage_id": "P1"}]
    VersionDraft.model_validate(
        {"label": "d", "source": {"passages": [{"id": "P1", "text": "Passage"}]}, "items": items}
    )
    with pytest.raises(ValidationError):
        VersionDraft.model_validate({"label": "d", "items": items})
    with pytest.raises(ValidationError):
        VersionDraft.model_validate(
            {
                "label": "d",
                "source": {"passages": [{"id": "P1", "text": "a"}, {"id": "P1", "text": "b"}]},
                "items": [],
            }
        )


def test_na_is_accepted_only_where_allowed_and_excluded_from_the_mean():
    items = [scale("S1", allow_na=True), scale("S2", allow_na=True), scale("S3"), scale("S4")]
    validate_answers(items, {"S1": "na", "S2": 6, "S3": 8, "S4": 10})
    with pytest.raises(ValueError):
        validate_answers(items, {"S3": "na"})  # S3 does not allow N/A
    rules = {"dimensions": [{"name": "D", "item_ids": ["S1", "S2", "S3", "S4"], "method": "mean"}]}
    validate_rules(items, rules)
    result = score_dimensions(items, {"S1": "na", "S2": 6, "S3": 8, "S4": 10}, rules)["dimensions"][
        "D"
    ]
    # Mean of 6, 8, 10 = 8.0; N/A is not counted as an answer.
    assert result["score"] == 8.0
    assert result["answered_count"] == 3 and result["required_count"] == 3
    assert result["state"] == "complete"
    two_na = score_dimensions(items, {"S1": "na", "S2": "na", "S3": 8, "S4": 10}, rules)
    assert two_na["dimensions"]["D"]["state"] == "insufficient_answers"  # 2 of 4 < ceil(3)


def test_existing_scale_scoring_is_unchanged():
    items = [scale("S1"), scale("S2")]
    rules = {
        "dimensions": [
            {"name": "D", "item_ids": ["S1", "S2"], "reverse_ids": ["S2"], "method": "mean"}
        ]
    }
    # 4 and reversed 9 -> 2: mean 3.0 (hand computed)
    assert score_dimensions(items, {"S1": 4, "S2": 9}, rules)["dimensions"]["D"]["score"] == 3.0


def test_projection_strips_assessor_fields_and_uses_language():
    item = {
        **scale(
            "S1",
            allow_na=True,
            scale_labels={"min": "Low", "max": "High", "min_ar": "منخفض", "max_ar": "مرتفع"},
        ),
        "prompt_ar": "قيّم",
        "section": "Teamwork",
        "source_note": "assessor only",
        "reviewer_reference": "private",
        "department_ids": ["x"],
        "table": {"headers": ["A"], "rows": [["1"]]},
        "table_ar": {"headers": ["أ"], "rows": [["١"]]},
    }
    english = projection.employee_item(item, "en")
    assert english["scale_labels"] == {"min": "Low", "max": "High"}
    assert english["table"] == {"headers": ["A"], "rows": [["1"]]}
    assert english["section"] == "Teamwork" and english["allow_na"] is True
    for hidden in ("source_note", "reviewer_reference", "department_ids", "prompt_ar", "table_ar"):
        assert hidden not in english
    arabic = projection.employee_item(item, "ar")
    assert arabic["prompt"] == "قيّم" and arabic["table"]["headers"] == ["أ"]
    assert arabic["scale_labels"] == {"min": "منخفض", "max": "مرتفع"}
    # Older forms keep their exact shape: no new keys when unused.
    plain = projection.employee_item(
        {
            "original_id": "Q",
            "prompt": "p",
            "kind": "single_choice",
            "choices": [{"id": "A", "text": "a", "text_ar": "ا"}],
        },
        "en",
    )
    assert set(plain) == {"original_id", "prompt", "kind", "choices"}
    assert plain["choices"] == [{"id": "A", "text": "a"}]


def test_arabic_needs_tables_anchors_and_passages_too():
    base = {"original_id": "Q", "prompt": "p", "prompt_ar": "س", "kind": "free_text"}
    assert projection.available_languages("X", [base]) == ["en", "ar"]
    with_table = {**base, "table": {"headers": ["a"], "rows": []}}
    assert projection.available_languages("X", [with_table]) == ["en"]
    with_passage = {**base, "passage_id": "P"}
    assert projection.available_languages("X", [with_passage], [{"id": "P", "text": "t"}]) == ["en"]
    assert projection.available_languages(
        "X", [with_passage], [{"id": "P", "text": "t", "text_ar": "ن"}]
    ) == ["en", "ar"]
    assert projection.available_languages("ENG", [base]) == ["en"]
    labelled = {**scale("S"), "prompt_ar": "س", "scale_labels": {"min": "low"}}
    assert projection.available_languages("X", [labelled]) == ["en"]


def test_publish_problems_and_default_rules():
    items = [
        {
            "original_id": "Q1",
            "prompt": "p",
            "kind": "single_choice",
            "section": "Logic",
            "choices": [{"id": "A", "text": "a"}, {"id": "B", "text": "b"}],
        },
        {"original_id": "Q2", "prompt": "p", "kind": "numeric_entry", "section": "Logic"},
        {"original_id": "Q3", "prompt": "p", "kind": "free_text", "section": "Writing"},
    ]
    problems = bank_rules.publish_problems(
        items=items,
        passages=[],
        keys={"Q1": "C"},
        languages=["en"],
        track="exam",
        time_limit_minutes=None,
        marker_mode="auto",
        available_assets=set(),
    )
    messages = {(p.get("item_id"), p["message"]) for p in problems}
    assert (None, "An exam needs a time limit.") in messages
    assert ("Q1", "The key must be one of the question's option letters (A to H).") in messages
    assert ("Q2", "This question has no answer key.") in messages
    assert (
        "Q3",
        "A written question needs marking: choose AI, mixed or human marking.",
    ) in messages
    ok = bank_rules.publish_problems(
        items=items,
        passages=[],
        keys={"Q1": "B", "Q2": "1/2"},
        languages=["en"],
        track="exam",
        time_limit_minutes=30,
        marker_mode="human",
        available_assets=set(),
    )
    assert ok == []
    rules = bank_rules.default_rules(items, {"Q1": "B", "Q2": "1/2"})
    validate_rules(items, rules)
    assert [(d["name"], d["method"], d["item_ids"]) for d in rules["dimensions"]] == [
        ("Logic", "objective", ["Q1", "Q2"]),
        ("Writing", "human", ["Q3"]),
    ]
    # Problems never quote keys or question text.
    assert all("1/2" not in p["message"] and "C" != p["message"] for p in problems)
