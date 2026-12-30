"""Spec 023, principle 1: every rule in the catalogue does something, at every level that may set it, and
the nearer level wins. What each rule must do is in ``auction_setting_checks.CHECKS``.

A rule nobody reads cannot hide: a key without a check fails the first test here, and a check whose rule
is ignored or read at another level fails one of the others. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import ast
from pathlib import Path

import pytest

import app
from auction_setting_checks import CHECKS, SCREEN_ONLY
from auction_routine_world import next_form, start
from auction_setting_probes import metric
from auction_world import add_person, give, link_account, nobody
from test_auction_tasks import dash, h  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.domain.auction_houses.catalogue import BY_KEY, COMPANY, HOUSE, SETTINGS, TASK

FARTHER = {COMPANY: (), HOUSE: (COMPANY,), TASK: (COMPANY, HOUSE)}

EVERY_VALUE = [
    pytest.param(item.key, number, id=f"{item.key}-{number}")
    for item in SETTINGS
    for number in range(len(CHECKS[item.key].cases) if item.key in CHECKS else 0)
]
NEARER = [
    pytest.param(item.key, level, first, id=f"{item.key}-{level}-{first}")
    for item in SETTINGS
    if item.key in CHECKS
    for level in item.levels
    if level != COMPANY
    for first in (0, 1)
]


@pytest.fixture()
def crew(h):
    for key in ("ana", "ben"):
        add_person(h, key)


def ready(h, value):
    """A value that names people is written once they exist."""
    return value(h) if callable(value) else value


def save(h, level, key, value):
    """The way the settings screen does it."""
    if key == "auction.managers_may_bid":
        link_account(h, "lead", "ben")  # refused while a manager of the house has no employee
    owner = {"owner_id": str(h.house)} if level == HOUSE else {}
    body = {"level": level, **owner, "set": {key: value}}
    data(dash(h, "PUT", "/settings", "owner", json=body))


def test_every_rule_has_a_check_and_every_check_a_rule():
    assert set(CHECKS) == set(BY_KEY)
    assert len(CHECKS) == 104


def test_every_check_tells_its_values_apart():
    """Two values with the same result would pass for a rule that nobody reads."""
    for key, check in CHECKS.items():
        (first, one), (second, other) = check.cases[:2]
        assert first != second and one != other, key


@pytest.mark.parametrize(("key", "number"), EVERY_VALUE)
def test_the_company_sets_it(h, crew, key, number):
    value, expected = CHECKS[key].cases[number]
    save(h, COMPANY, key, ready(h, value))
    assert CHECKS[key].probe(h, {}) == expected


@pytest.mark.parametrize(("key", "level", "first"), NEARER)
def test_the_nearer_level_wins(h, crew, key, level, first):
    """Every level above says one thing and this one the other, both ways round."""
    cases = CHECKS[key].cases
    (above, _), (own, expected) = cases[first], cases[1 - first]
    for farther in FARTHER[level]:
        save(h, farther, key, ready(h, above))
    if level == HOUSE:
        save(h, HOUSE, key, ready(h, own))
    for_task = {key: ready(h, own)} if level == TASK else {}
    assert CHECKS[key].probe(h, for_task) == expected


@pytest.mark.parametrize(
    ("key", "level"),
    [(item.key, level) for item in SETTINGS for level in (HOUSE, TASK) if level not in item.levels],
)
def test_a_level_that_may_not_set_it_is_refused(h, key, level):
    """Else it could be saved there and do nothing."""
    owner = str(h.house) if level == HOUSE else nobody()
    if level == TASK:
        owner = give(h)
    body = {"level": level, "owner_id": owner, "set": {key: BY_KEY[key].default}}
    response = dash(h, "PUT", "/settings", "owner", json=body)
    assert response.status_code == 422, response.text


def test_the_next_version_starts_from_the_rules_of_the_task_before_it(h):
    """The task's own rules are copied to the next version, so its scores are read by them too."""
    only_here = {"metrics.list": metric("glitter", "Glitter")}
    scores = [{"metric_id": "glitter", "score": 7}]
    _task_id, routine_id = start(h, task_settings=only_here, metrics=scores)
    form = data(next_form(h, routine_id))
    assert form["task_settings"]["metrics.list"] == only_here["metrics.list"]
    assert form["metrics"] == scores


def test_a_rule_no_server_code_reads_is_known_to_be_for_a_screen():
    """The keys named in the code, except where they are defined and compared with each other."""
    root = Path(app.__file__).parent
    defined = root / "domain" / "auction_houses"
    named = {
        node.value
        for path in root.rglob("*.py")
        if path.parent != defined
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    }
    unread = set(BY_KEY) - named
    assert unread <= SCREEN_ONLY, unread
    # The size of the lots is sent beside the lot, where the form for the rest reads it.
    assert SCREEN_ONLY - unread == {"bulk.relist_lot"}
