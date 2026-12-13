from decimal import Decimal

import pytest

from app.domain.task_points import distribute_points
from app.schemas.task_delivery import DeliveryConfig


def test_shared_twenty_points_are_divided_not_duplicated():
    total, shares = distribute_points(
        Decimal(20), 0, {"owner": Decimal(60), "helper": Decimal(40)}, "owner"
    )
    assert total == Decimal("20.00")
    assert shares == {"owner": Decimal("12.00"), "helper": Decimal("8.00")}


def test_bonus_uses_winning_price_not_ceiling_and_rounding_preserves_total():
    total, shares = distribute_points(
        Decimal(32), 20, {"owner": Decimal(70), "helper": Decimal(30)}, "owner"
    )
    assert total == Decimal("38.40")
    assert shares == {"owner": Decimal("26.88"), "helper": Decimal("11.52")}
    total, shares = distribute_points(
        Decimal(1),
        0,
        {"owner": Decimal("33.34"), "a": Decimal("33.33"), "b": Decimal("33.33")},
        "owner",
    )
    assert shares == {"owner": Decimal("0.34"), "a": Decimal("0.33"), "b": Decimal("0.33")}
    assert sum(shares.values()) == total


@pytest.mark.parametrize(
    "base,bonus,shares",
    [
        (0, 0, {"owner": 100}),
        (1, 21, {"owner": 100}),
        (1, 0, {"owner": 99}),
        (1, 0, {"other": 100}),
        (1, 0, {"owner": 101, "other": -1}),
    ],
)
def test_invalid_reward_agreements_are_rejected(base, bonus, shares):
    with pytest.raises(ValueError):
        distribute_points(Decimal(base), bonus, {k: Decimal(v) for k, v in shares.items()}, "owner")


def test_creativity_requires_published_specific_criteria():
    with pytest.raises(ValueError):
        DeliveryConfig(points=10, acceptance_criteria="Works correctly", creativity_mode="required")
