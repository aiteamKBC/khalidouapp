"""Team crests: one colour and one shape per team, no two teams alike."""

from collections.abc import Iterable, Mapping
from typing import TypeVar

COLORS = ("violet", "magenta", "green", "amber", "blue", "crimson", "plum", "graphite")
SHAPES = (
    "chevron", "bend", "pale", "fess", "lozenge",
    "saltire", "cross", "chief", "pile", "roundel",
)
Team = TypeVar("Team")
Arms = tuple[str, str]


def default_arms(index: int) -> Arms:
    """The nth default. The first 80 are all different."""
    return (
        COLORS[(index + index // len(SHAPES)) % len(COLORS)],
        SHAPES[index % len(SHAPES)],
    )


def assign_arms(teams: Iterable[Team], chosen: Mapping[Team, Arms]) -> dict[Team, Arms]:
    """Give every team a crest. ``teams`` is oldest first; ``chosen`` holds the saved ones.

    Past 80 teams there are no free pairs left, so later teams repeat one.
    """
    result = dict(chosen)
    taken = set(chosen.values())
    for index, team in enumerate(teams):
        if team in result:
            continue
        size = len(COLORS) * len(SHAPES)
        options = (default_arms(index + step) for step in range(size))
        result[team] = next((pair for pair in options if pair not in taken), default_arms(index))
        taken.add(result[team])
    return result
