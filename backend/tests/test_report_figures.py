"""Spec 024 phase 8: the rules of the detailed report. Every number worked out by hand."""

import pytest

from app.domain.assessments import report_figures as rules
from app.services.assessment_report_detail_labels import DETAIL_LABELS


def entry(score, low=1, high=10):
    return {"score": score, "scale_min": low, "scale_max": high}


def test_the_direction_is_a_setting_not_a_code():
    assert rules.report_settings(None, None) == {
        "direction": "higher",
        "line": 5.5,
        "topics": {},
        "chosen": False,
    }
    assert rules.report_settings(None, "profile")["direction"] == "neutral"
    chosen = rules.report_settings(
        {"direction": "lower", "line": 6, "topics": {"Calm": "higher", "Odd": "sideways"}}, None
    )
    assert chosen == {
        "direction": "lower",
        "line": 6.0,
        "topics": {"Calm": "higher"},
        "chosen": True,
    }
    assert rules.direction_for(chosen, "Calm") == "higher"
    assert rules.direction_for(chosen, "Leaving") == "lower"


@pytest.mark.parametrize(
    "score, scale, direction, expected",
    [
        (5.5, (1, 10), "higher", "concern"),
        (5.6, (1, 10), "higher", None),
        (3.5, (1, 10), "higher", "strong"),
        (5.5, (1, 10), "lower", "concern"),  # 11 - 5.5 = 5.5
        (5.4, (1, 10), "lower", None),
        (7.5, (1, 10), "lower", "strong"),  # 11 - 7.5 = 3.5
        (3, (1, 5), "higher", "concern"),  # the middle of 1 to 5 is 5.5 of 10
        (2, (1, 5), "higher", "strong"),  # 1 + 1 x 9 / 4 = 3.25
        (1, (1, 10), "neutral", None),
    ],
)
def test_signal_on_any_scale(score, scale, direction, expected):
    assert rules.signal(score, *scale, direction, 5.5) == expected


def test_priority_counts_tests():
    assert rules.priority({}) is None
    assert rules.priority({"a": "concern"}) == "light"
    assert rules.priority({"a": "strong"}) == "second"
    assert rules.priority({"a": "concern", "b": "concern"}) == "second"
    assert rules.priority({"a": "strong", "b": "strong"}) == "first"
    assert rules.priority({"a": "strong", "b": "concern", "c": "concern"}) == "first"


def test_describe():
    assert rules.describe([entry(5), entry(6), entry(9), entry(8)]) == {
        "count": 4,
        "median": 7.0,
        "lowest": 5.0,
        "highest": 9.0,
        "low": 1,
        "high": 2,
    }
    assert rules.describe([])["median"] is None


def test_related_needs_two_tests_and_enough_people():
    up = {person: float(person) for person in range(10)}
    down = {person: 10.0 - person for person in range(10)}
    found = rules.related({("a", "X"): up, ("a", "Y"): up, ("b", "Z"): down})
    assert [(row["one"], row["other"], round(row["value"], 6), row["people"]) for row in found] == [
        (("a", "X"), ("b", "Z"), -1.0, 10),
        (("a", "Y"), ("b", "Z"), -1.0, 10),
    ]
    del down[0]
    assert rules.related({("a", "X"): up, ("b", "Z"): down}) == []
    # Nobody differs: there is nothing to compare.
    assert rules.correlation([(1, 5), (2, 5), (3, 5)]) is None


def test_a_hidden_team_cannot_be_worked_out():
    assert rules.hidden_groups({"a": 5, "b": 3}) == set()
    assert rules.hidden_groups({"a": 5, "b": 3, "c": 1}) == {"b", "c"}
    # Two and two: together four people, so neither can be told apart.
    assert rules.hidden_groups({"a": 5, "b": 2, "c": 2}) == {"b", "c"}


def test_both_languages_have_the_same_words():
    assert set(DETAIL_LABELS["en"]) == set(DETAIL_LABELS["ar"])
