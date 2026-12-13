"""Pure achievement-point arithmetic, independent of time credit."""

from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP

CENT = Decimal("0.01")


def distribute_points(base: Decimal, bonus_percent: int, shares: dict[str, Decimal], owner: str):
    if base <= 0 or not 0 <= bonus_percent <= 20:
        raise ValueError("Positive points and a bonus between 0 and 20 are required.")
    if owner not in shares or not shares or any(value <= 0 for value in shares.values()):
        raise ValueError("Every participant needs a positive share, including the owner.")
    if sum(shares.values()) != Decimal(100):
        raise ValueError("Shares must total 100 percent.")
    total = (base * (100 + bonus_percent) / 100).quantize(CENT, rounding=ROUND_HALF_UP)
    result = {
        key: (total * value / 100).quantize(CENT, rounding=ROUND_DOWN)
        for key, value in shares.items()
    }
    result[owner] += total - sum(result.values())
    return total, result
