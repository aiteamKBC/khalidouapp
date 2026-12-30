"""Spec 023, M1: the rule catalogue, validation, the three levels and their history.

Invented people only. Expected values are written by hand from contract-m1.md.
"""

from uuid import uuid4

import pytest
from sqlalchemy import select

from auction_world import link_account
from test_auction_houses import call, h, house, refused  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401
from app.domain.auction_houses.catalogue import (
    ALL_LEVELS,
    BY_KEY,
    GROUPS,
    MEANING_NAMES,
    MEANINGS,
    SETTINGS,
)
from app.domain.auction_houses.settings import (
    TOGETHER,
    InvalidSetting,
    check_together,
    resolve,
    resolve_all,
    validate,
)
from app.models import AuctionHouse, AuctionSettingValue, AuditLog, Employee, Task
from app.services import auction_settings

HOURS, COLUMNS, LIMIT = "auction.length_hours", "board.columns", "work.max_open_tasks"


# ---- the catalogue ---------------------------------------------------------------------


def test_catalogue_is_consistent():
    keys = [item.key for item in SETTINGS]
    groups = [group.id for group in GROUPS]
    assert len(set(keys)) == len(keys) == len(BY_KEY)
    assert len(set(groups)) == len(groups)
    assert {item.group for item in SETTINGS} == set(groups)
    assert set(MEANING_NAMES) == set(MEANINGS)
    assert TOGETHER <= set(keys)
    for item in SETTINGS:
        assert item.label.en and item.label.ar, item.key
        assert item.levels and set(item.levels) <= set(ALL_LEVELS), item.key
        assert item.needs is None or item.needs in BY_KEY, item.key
        for level in item.levels:
            assert validate(item.key, item.default, level) == item.default, item.key
        if item.kind == "number":
            assert item.minimum is not None and item.maximum is not None, item.key
        if item.kind in {"choice", "event"}:
            assert item.options, item.key
    check_together({key: found.value for key, found in resolve_all({}).items()})


def test_the_rules_of_helpers_and_acceptance():
    """The ten added with M3: their first value and the levels that may change them."""
    everywhere, houses = {"company", "house", "task"}, {"company", "house"}
    expected = {
        "helpers.max_people": (None, everywhere),
        "helpers.keep_percent": (10, everywhere),
        "helpers.see_all_shares": (True, houses),
        "acceptance.max_files": (10, everywhere),
        "acceptance.max_file_mb": (20, everywhere),
        "acceptance.show_time": (True, everywhere),
        "acceptance.show_screenshots": (True, everywhere),
        "acceptance.after_ticket": ("resume", everywhere),
        "notifications.share_answered": (["holder", "managers"], houses),
        "board.done_days": (30, houses),
        "board.column_cards": (10, houses),
    }
    assert {key: (BY_KEY[key].default, set(BY_KEY[key].levels)) for key in expected} == expected
    assert len(SETTINGS) == 104


def test_the_rules_of_bulk_and_split_tasks():
    """The four added with M4, and the unit in the form that follows a number."""
    everywhere = {"company", "house", "task"}
    expected = {
        "acceptance.employee_screenshots": (False, everywhere),
        "bulk.award_fewer": ("asked", everywhere),
        "bulk.relist_lot": (None, everywhere),
        "split.whole_bids": (True, everywhere),
        "bulk.unit_name": ({"en": "photos", "ar": "صورة"}, everywhere),
    }
    assert {key: (BY_KEY[key].default, set(BY_KEY[key].levels)) for key in expected} == expected
    options = [option.value for option in BY_KEY["bulk.award_fewer"].options]
    assert options == ["asked", "always", "never"]


def columns(**changes):
    return [
        {"id": meaning, "name": {"en": meaning, "ar": ""}, "meaning": meaning, **changes}
        for meaning in MEANINGS
    ]


METRIC = {"id": "m1", "name": {"en": "Effort", "ar": ""}, "active": True}
PERSON = "employee:00000000-0000-0000-0000-00000000000a"


@pytest.mark.parametrize(
    ("key", "value", "cleaned"),
    [
        ("tickets.enabled", False, False),
        ("task_form.labels", "required", "required"),
        ("points.precision", "half", "half"),
        (HOURS, 720, 720),
        (LIMIT, None, None),
        ("bulk.unit_name", {"en": " page "}, {"en": "page", "ar": ""}),
        ("helpers.max_people", None, None),
        ("helpers.keep_percent", 99, 99),
        ("helpers.see_all_shares", False, False),
        ("acceptance.max_files", 20, 20),
        ("acceptance.max_file_mb", 1, 1),
        ("acceptance.show_time", False, False),
        ("acceptance.show_screenshots", False, False),
        ("acceptance.employee_screenshots", True, True),
        ("bulk.award_fewer", "never", "never"),
        ("bulk.relist_lot", None, None),
        ("bulk.relist_lot", 100000, 100000),
        ("split.whole_bids", False, False),
        ("acceptance.after_ticket", "restart", "restart"),
        ("notifications.share_answered", ["managers", "holder"], ["holder", "managers"]),
        ("board.done_days", None, None),
        # Stored in the catalogue's order, once each.
        ("notifications.comment", ["managers", "holder", "holder"], ["holder", "managers"]),
        ("notifications.comment", [], []),
        ("acceptance.steps", [PERSON.upper().replace("EMPLOYEE", "employee")], [PERSON]),
        ("metrics.list", [METRIC], [METRIC]),
        ("metrics.list", [], []),
        (COLUMNS, columns(), columns()),
    ],
)
def test_each_kind_accepts_and_cleans(key, value, cleaned):
    assert validate(key, value, "house") == cleaned


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("tickets.enabled", 1),
        ("task_form.labels", "hidden"),
        ("points.precision", None),
        (HOURS, 0),
        (HOURS, 721),
        (HOURS, 1.5),
        (HOURS, True),
        (HOURS, None),  # this one has no "empty" meaning
        ("helpers.max_people", 0),
        ("helpers.max_people", 51),
        ("helpers.keep_percent", 0),  # the winner always keeps a part
        ("helpers.keep_percent", 100),
        ("helpers.keep_percent", None),
        ("helpers.see_all_shares", "no"),
        ("acceptance.max_files", 21),
        ("acceptance.max_file_mb", 21),
        ("acceptance.show_time", None),
        ("acceptance.show_screenshots", 0),
        ("acceptance.employee_screenshots", None),
        ("bulk.award_fewer", "sometimes"),
        ("bulk.award_fewer", None),
        ("bulk.relist_lot", 0),
        ("bulk.relist_lot", 100001),
        ("split.whole_bids", 1),
        ("acceptance.after_ticket", "last"),
        ("notifications.share_answered", ["helpers"]),
        ("board.done_days", 366),
        ("bulk.unit_name", {"en": "", "ar": " "}),
        ("bulk.unit_name", {"en": "x" * 61}),
        ("bulk.unit_name", {"fr": "page"}),
        ("notifications.comment", ["bidders"]),
        ("notifications.comment", "holder"),
        ("acceptance.steps", ["employee:someone"]),
        ("acceptance.steps", [PERSON, PERSON]),
        ("acceptance.steps", [PERSON.replace("employee", "team")]),
        ("metrics.list", [METRIC, METRIC]),
        ("metrics.list", [{**METRIC, "active": "yes"}]),
        ("metrics.list", [{**METRIC, "weight": 2}]),
        (COLUMNS, columns()[:-1]),  # nowhere for finished work
        (COLUMNS, columns(meaning="held")),
        (COLUMNS, columns(name={"en": ""})),
        ("no.such_rule", True),
    ],
)
def test_each_kind_refuses(key, value):
    with pytest.raises(InvalidSetting) as caught:
        validate(key, value, "house")
    assert caught.value.key == key


def test_nearest_level_wins_and_a_level_that_may_not_set_a_rule_is_ignored():
    layers = {"company": {HOURS: 10}, "house": {HOURS: 20}, "task": {HOURS: 30}}
    assert (resolve(HOURS, layers).value, resolve(HOURS, layers).source) == (30, "task")
    del layers["task"][HOURS]
    assert (resolve(HOURS, layers).value, resolve(HOURS, layers).source) == (20, "house")
    del layers["house"][HOURS]
    assert (resolve(HOURS, layers).value, resolve(HOURS, layers).source) == (10, "company")
    assert (resolve(HOURS, {}).value, resolve(HOURS, {}).source) == (24, "default")
    # An empty number is a value ("no limit"), not a missing one.
    assert resolve(LIMIT, {"company": {LIMIT: 3}, "house": {LIMIT: None}}).source == "house"
    ignored = resolve("strikes.ban_at", {"house": {"strikes.ban_at": 9}})
    assert (ignored.value, ignored.source) == (3, "default")


@pytest.mark.parametrize(
    "change",
    [
        {"statistics.above": 150},
        {"statistics.below": 100, "statistics.above": 99},
        {"bulk.min_quantity": 5, "bulk.max_quantity": 4},
    ],
)
def test_rules_that_contradict_each_other_are_refused(change):
    values = {key: found.value for key, found in resolve_all({}).items()}
    with pytest.raises(InvalidSetting):
        check_together({**values, **change})


# ---- the routes ------------------------------------------------------------------------


def save(h, level, owner_id=None, actor="owner", set=None, clear=()):  # noqa: F811
    body = {"level": level, "set": set or {}, "clear": list(clear)}
    if owner_id:
        body["owner_id"] = owner_id
    return call(h, "PUT", "/settings", actor, json=body)


def at(h, level, owner_id=None, actor="owner", path="/settings"):  # noqa: F811
    query = f"{path}?level={level}" + (f"&owner_id={owner_id}" if owner_id else "")
    return call(h, "GET", query, actor)


def add_task(h, house_id, name="Poster"):  # noqa: F811
    with h.factory() as db:
        parent = next(row for row in db.scalars(select(AuctionHouse)) if str(row.id) == house_id)
        task = Task(company_id=h.company_id, house_id=parent.id, name=name, stage="held")
        db.add(task)
        db.commit()
        return str(task.id)


def test_catalogue_route_has_what_the_screens_need(h):  # noqa: F811
    found = data(call(h, "GET", "/settings/catalogue", "lead"))
    assert set(found) == {"groups", "settings", "meanings", "own_moves"}
    assert found["own_moves"] == ["held", "working"]
    assert [item["key"] for item in found["settings"]] == [item.key for item in SETTINGS]
    by_key = {item["key"]: item for item in found["settings"]}
    assert set(by_key[HOURS]) == {
        "key", "group", "kind", "label", "help", "default", "levels", "needs",
        "options", "unit", "minimum", "maximum", "none",
    }
    assert [option["value"] for option in by_key["task_form.labels"]["options"]] == [
        "off", "shown", "required",
    ]


def test_values_flow_down_and_clearing_returns_to_the_level_above(h):  # noqa: F811
    house_id = house(h)["id"]
    task_id = add_task(h, house_id)
    data(save(h, "company", set={HOURS: 48}))
    data(save(h, "house", house_id, "lead", set={HOURS: 12}))
    saved = data(save(h, "task", task_id, "lead", set={HOURS: 6}))
    assert saved["own"] == {HOURS: 6}
    assert saved["inherited"][HOURS] == {"value": 12, "source": "house"}
    assert saved["task"] == {"id": task_id, "title": "Poster"}
    assert saved["house"]["id"] == house_id and saved["differs"] == {}

    saved = data(save(h, "task", task_id, "lead", clear=[HOURS]))
    assert saved["own"] == {} and saved["inherited"][HOURS]["value"] == 12
    saved = data(save(h, "house", house_id, "lead", clear=[HOURS]))
    assert saved["inherited"][HOURS] == {"value": 48, "source": "company"}
    saved = data(save(h, "company", clear=[HOURS]))
    assert saved["inherited"][HOURS] == {"value": 24, "source": "default"}
    assert saved["owner_id"] is None and saved["house"] is None


def test_services_resolve_one_house_a_task_and_many_houses(h):  # noqa: F811
    first, second = house(h)["id"], house(h)["id"]
    task_id = add_task(h, first)
    data(save(h, "company", set={LIMIT: 4}))
    data(save(h, "house", first, set={LIMIT: None, HOURS: 5}))
    data(save(h, "task", task_id, set={HOURS: 2}))
    with h.factory() as db:
        ids = {str(row.id): row.id for row in db.scalars(select(AuctionHouse))}
        task = db.scalar(select(Task))
        many = auction_settings.values_for_houses(db, h.company_id, ids.values())
        assert (many[ids[first]][LIMIT], many[ids[first]][HOURS]) == (None, 5)
        assert (many[ids[second]][LIMIT], many[ids[second]][HOURS]) == (4, 24)
        one = auction_settings.values_for(db, h.company_id, house_id=ids[first])
        assert one == many[ids[first]]
        # The task brings its house's rules with it.
        own = auction_settings.values_for(db, h.company_id, task_id=task.id)
        assert (own[LIMIT], own[HOURS]) == (None, 2)
        assert auction_settings.values_for_houses(db, h.company_id, []) == {}


def test_a_value_equal_to_the_inherited_one_is_kept_as_a_choice(h):  # noqa: F811
    house_id = house(h)["id"]
    assert data(save(h, "house", house_id, set={HOURS: 24}))["own"] == {HOURS: 24}
    # Equal today, so the company view does not list it as different.
    assert data(at(h, "company"))["differs"] == {}
    company = data(save(h, "company", set={HOURS: 48}))
    assert company["differs"] == {HOURS: [house_id]}
    assert data(at(h, "house", house_id))["own"] == {HOURS: 24}


def test_company_only_rules(h):  # noqa: F811
    house_id = house(h)["id"]
    for actor in ("owner", "lead"):
        error = refused(
            save(h, "house", house_id, actor, set={"strikes.ban_at": 5}), 422, "INVALID_SETTING"
        )
        assert error["details"] == {"key": "strikes.ban_at"}
    refused(save(h, "company", actor="lead", set={"strikes.ban_at": 5}), 403, "ADMINS_ONLY")
    refused(at(h, "company", actor="lead"), 403, "ADMINS_ONLY")
    refused(at(h, "company", actor="lead", path="/settings/history"), 403, "ADMINS_ONLY")
    assert data(save(h, "company", actor="hr", set={"strikes.ban_at": 5}))["own"] == {
        "strikes.ban_at": 5
    }


def test_settings_stay_inside_the_callers_houses(h):  # noqa: F811
    house(h)  # the lead manages this one, and no other
    other = house(h, name={"en": "Other house", "ar": ""}, managers=("hr",))["id"]
    task_id = add_task(h, other)
    link_account(h, "foreign", "foreign")  # as signing in does
    for actor in ("lead", "foreign"):
        for level, owner_id, code in (
            ("house", other, "HOUSE_NOT_FOUND"),
            ("task", task_id, "TASK_NOT_FOUND"),
        ):
            refused(at(h, level, owner_id, actor), 404, code)
            refused(at(h, level, owner_id, actor, "/settings/history"), 404, code)
            refused(save(h, level, owner_id, actor, set={HOURS: 5}), 404, code)
    refused(at(h, "house", str(uuid4())), 404, "HOUSE_NOT_FOUND")
    refused(at(h, "house"), 422, "OWNER_REQUIRED")
    with h.factory() as db:
        assert db.scalars(select(AuctionSettingValue)).all() == []


def test_one_wrong_value_saves_nothing(h):  # noqa: F811
    error = refused(
        save(h, "company", set={"tickets.enabled": False, HOURS: 0}), 422, "INVALID_SETTING"
    )
    assert error["details"] == {"key": HOURS}
    assert "1 to 720" in error["message"]
    refused(save(h, "company", clear=["no.such_rule"]), 422, "INVALID_SETTING")
    assert data(at(h, "company"))["own"] == {}


def test_paired_rules_are_checked_with_what_they_inherit(h):  # noqa: F811
    house_id = house(h)["id"]
    task_id = add_task(h, house_id)
    data(save(h, "company", set={"bulk.max_quantity": 10}))
    refused(save(h, "house", house_id, set={"bulk.min_quantity": 11}), 422, "INVALID_SETTING")
    data(save(h, "task", task_id, set={"bulk.min_quantity": 8}))
    # A lower limit above would leave the task's own smallest quantity over it.
    for level, owner_id in (("company", None), ("house", house_id)):
        error = refused(
            save(h, level, owner_id, set={"bulk.max_quantity": 7}), 422, "INVALID_SETTING"
        )
        assert "Poster" in error["message"]
    data(save(h, "house", house_id, set={"bulk.max_quantity": 8}))
    # The house now has its own limit, so the company's no longer reaches the task.
    data(save(h, "company", set={"bulk.max_quantity": 7}))


def test_acceptors_must_be_active_people_of_the_company(h):  # noqa: F811
    house_id = house(h)["id"]
    key = "acceptance.steps"
    chosen = [f"employee:{h.employees['visible'].id}", f"admin:{h.admins['hr'].id}"]
    assert data(save(h, "house", house_id, "lead", set={key: chosen}))["own"] == {key: chosen}
    for person in (
        f"employee:{h.employees['foreign'].id}",
        f"admin:{h.employees['visible'].id}",
        f"employee:{uuid4()}",
    ):
        error = refused(save(h, "house", house_id, set={key: [person]}), 422, "INVALID_SETTING")
        assert error["details"] == {"key": key}
    with h.factory() as db:
        db.get(Employee, h.employees["visible"].id).status = "archived"
        db.get(Employee, h.employees["hidden"].id).status = "archived"
        db.commit()
    # Someone who left stays in a list that already names them, and cannot be added anew.
    data(save(h, "house", house_id, set={key: chosen[::-1]}))
    hidden = f"employee:{h.employees['hidden'].id}"
    refused(save(h, "house", house_id, set={key: [hidden]}), 422, "INVALID_SETTING")


def test_history_names_who_changed_what_and_where(h):  # noqa: F811
    house_id, other = house(h)["id"], house(h, name={"ar": "دار"}, managers=("hr",))["id"]
    task_id = add_task(h, house_id)
    data(save(h, "company", set={HOURS: 48}))
    data(save(h, "house", house_id, "lead", set={LIMIT: 3}))
    data(save(h, "house", house_id, "lead", set={LIMIT: None}))
    data(save(h, "house", house_id, "lead", set={LIMIT: None}))  # nothing changed
    data(save(h, "house", house_id, "lead", clear=[LIMIT]))
    data(save(h, "task", task_id, "lead", set={HOURS: 6}))
    data(save(h, "house", other, "hr", set={HOURS: 9}))

    def rows(*args, **kwargs):
        found = data(at(h, *args, path="/settings/history", **kwargs))
        return [(row["key"], row["before"], row["after"]) for row in found]

    own = [
        (HOURS, {}, {"value": 6}),
        (LIMIT, {"value": None}, {}),
        (LIMIT, {"value": 3}, {"value": None}),
        (LIMIT, {}, {"value": 3}),
    ]
    assert rows("house", house_id, actor="lead") == own
    assert rows("task", task_id, actor="lead") == own[:1]
    assert rows("company") == [(HOURS, {}, {"value": 9}), *own, (HOURS, {}, {"value": 48})]

    found = data(at(h, "company", path="/settings/history"))
    assert [(row["level"], row["owner_name"], row["changed_by"]) for row in found] == [
        ("house", {"en": "", "ar": "دار"}, "Fixture hr"),
        ("task", {"en": "Poster", "ar": ""}, "Fixture lead"),
        *[("house", {"en": "Design house", "ar": "دار التصميم"}, "Fixture lead")] * 3,
        ("company", None, "Fixture owner"),
    ]
    limited = data(call(h, "GET", "/settings/history?level=company&limit=2"))
    assert [row["id"] for row in limited] == [row["id"] for row in found[:2]]
    for limit in (0, 101):
        path = f"/settings/history?level=company&limit={limit}"
        assert call(h, "GET", path).status_code == 422
    with h.factory() as db:
        logs = db.scalars(select(AuditLog).where(AuditLog.entity_type == "auction_settings")).all()
        assert len(logs) == 6
        # The log names the rules; the values are in the history.
        assert all(set(log.details) == {"level", "set", "cleared"} for log in logs)
