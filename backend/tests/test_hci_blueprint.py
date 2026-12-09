from collections import Counter

import pytest

from app.domain.hci.blueprint import choose_form


def bank(groups):
    return [
        {
            "original_id": f"{category}-{difficulty}-{i}",
            "prompt": f"Source {category} {difficulty} {i}",
            "category": category,
            "difficulty": difficulty,
        }
        for category, difficulty, count in groups
        for i in range(count)
    ]


def test_joint_feasibility_cannot_be_proved_by_separate_sufficient_margins():
    items = bank(
        [
            ("fundamentals", "easy", 15),
            ("role", "medium", 35),
            ("stack", "hard", 24),
            ("scenarios", "medium", 10),
        ]
    )
    # Every category and every difficulty individually has enough items. However,
    # all 15 fundamentals are easy, while the approved Junior form allows only 10.
    assert Counter(i["category"] for i in items) == {
        "fundamentals": 15,
        "role": 35,
        "stack": 24,
        "scenarios": 10,
    }
    assert Counter(i["difficulty"] for i in items) == {"easy": 15, "medium": 45, "hard": 24}
    with pytest.raises(ValueError, match="jointly"):
        choose_form(items, "junior")


def test_joint_selection_can_reassign_earlier_flow_and_satisfies_independent_source_totals():
    items = bank(
        [
            ("fundamentals", "easy", 15),
            ("fundamentals", "medium", 15),
            ("role", "easy", 10),
            ("role", "hard", 20),
            ("stack", "medium", 15),
            ("stack", "hard", 15),
            ("scenarios", "medium", 10),
        ]
    )
    chosen = choose_form(items, "junior")
    selected = [item for item in items if item["original_id"] in set(chosen)]
    assert len(chosen) == len(set(chosen)) == 60
    assert Counter(i["category"] for i in selected) == {
        "fundamentals": 15,
        "role": 20,
        "stack": 15,
        "scenarios": 10,
    }
    assert Counter(i["difficulty"] for i in selected) == {"easy": 10, "medium": 35, "hard": 15}
