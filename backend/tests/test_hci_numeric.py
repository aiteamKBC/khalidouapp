import pytest

from app.domain.hci.scoring import numeric_value, score_dimensions, valid_numeric
from app.core.hci_content_identity import question_set_fingerprint


def test_numeric_responses_use_exact_fractions_and_required_source_format():
    assert numeric_value("2/6") == numeric_value("1/3")
    assert numeric_value("-0.50") == (-1, 2)
    assert valid_numeric("12.50%", "two_decimal") == (25, 2)
    for value in ["1/0", "NaN", "Infinity", "1e100000", True, "__import__('os')"]:
        with pytest.raises(ValueError):
            numeric_value(value)
    with pytest.raises(ValueError):
        valid_numeric("12.5", "two_decimal")
    items = [{"original_id": "N01", "kind": "numeric_entry", "numeric_format": "exact"}]
    rules = {
        "dimensions": [{"name": "Numerical accuracy", "item_ids": ["N01"], "method": "objective"}],
        "keys": {"N01": "1/3"},
    }
    assert (
        score_dimensions(items, {"N01": "2/6"}, rules)["dimensions"]["Numerical accuracy"]["score"]
        == 10
    )


def test_reordering_questions_choices_or_identifiers_does_not_create_an_alternate_form():
    first = {
        "original_id": "A1",
        "kind": "single_choice",
        "prompt": "Original source prompt",
        "choices": [{"id": "A", "text": "One"}, {"id": "B", "text": "Two"}],
    }
    second = {
        "original_id": "A2",
        "kind": "single_choice",
        "prompt": "Different source prompt",
        "choices": [{"id": "A", "text": "Three"}, {"id": "B", "text": "Four"}],
    }
    renamed = {
        **first,
        "original_id": "RENAMED",
        "source_note": "Changed administrative annotation",
        "choices": [{"id": "C", "text": "Two"}, {"id": "D", "text": "One"}],
    }
    assert question_set_fingerprint([first, second]) == question_set_fingerprint([second, renamed])
    assert question_set_fingerprint([first]) != question_set_fingerprint(
        [{**first, "prompt": "original source prompt"}]
    )
