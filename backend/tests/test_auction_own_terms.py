"""Spec 023: a manager who holds a task or has a share in it changes neither its deadline nor its
metrics nor its own rules (contract-m4.md, "The owner's answers after M3"). Another manager does.
Everything else about the task stays open to them.

"visible" holds the work; "ana" helps. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_routine_world import again, make_routine
from auction_world import (
    add_person,
    give,
    link_account,
    offer,
    person_id,
    publish_new,
    refused,
    run,
    share,
    task_of,
    task_row,
)
from test_auction_tasks import (  # noqa: F401 - ``h`` is a fixture
    dash,
    h,
    rows,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import AuctionSettingChange, AuctionSettingValue

DEADLINE = "2031-01-10"
SCORE = [{"metric_id": "m1", "score": 5}]
TERMS = [{"deadline": "2031-02-01"}, {"deadline": None}, {"metrics": []},
         {"metrics": [{"metric_id": "m1", "score": 9}]}]  # fmt: skip


@pytest.fixture()
def work(h):
    add_person(h, "ana")
    add_person(h, "ben")
    return give(h, deadline=DEADLINE, metrics=SCORE)


def edit(h, task_id, actor="lead", reason="Invented", **body):
    return dash(h, "PATCH", f"/tasks/{task_id}", actor, json={**body, "reason": reason})


def set_rules(h, task_id, actor, *, clear=(), reason="Invented", **values):
    body = {"level": "task", "owner_id": task_id, "set": values, "clear": list(clear),
            "reason": reason}  # fmt: skip
    return dash(h, "PUT", "/settings", actor, json=body)


def judged_by(h, task_id):
    task = task_of(h, task_id, "admin owner")
    return task["deadline"], [(one["id"], one["score"]) for one in task["metrics"]]


def takes_part(h, work, part):
    """Make one of the accounts' people part of the work; who that is."""
    if part == "helps":
        share(h, work, "ana", 30)
    elif part == "was offered a share":
        data(offer(h, work, "ana", 30))
    return "visible" if part == "holds it" else "ana"


@pytest.mark.parametrize("part", ["holds it", "helps", "was offered a share"])
@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nobody_changes_the_deadline_or_the_metrics_of_their_own_work(h, work, part, account):
    link_account(h, account, takes_part(h, work, part))
    for change in TERMS:
        refused(edit(h, work, account, **change), "OWN_WORK", 403)
        # Not hidden behind a field they may change, which is then not saved either.
        refused(edit(h, work, account, title="Renamed", **change), "OWN_WORK", 403)
    assert judged_by(h, work) == (DEADLINE, [("m1", 5)])
    assert task_row(h, work).name != "Renamed"


def test_the_other_fields_stay_open(h, work):
    link_account(h, "lead", "visible")
    body = {
        "title": "Renamed", "description": "Invented words", "labels": ["Alpha"],
        "start_date": "2031-01-02", "estimated_minutes": 45, "priority": "high",
    }  # fmt: skip
    # A form that sends everything sends the present deadline and scores too: no change.
    shown = data(edit(h, work, **body, deadline=DEADLINE, metrics=SCORE))
    assert {key: shown[key] for key in body} == body
    assert judged_by(h, work) == (DEADLINE, [("m1", 5)])


@pytest.mark.parametrize("part", ["holds it", "helps", "was offered a share"])
def test_nobody_changes_the_rules_of_their_own_work(h, work, part):
    """Rules are for admins, and an admin account counts through its person like any other."""
    data(set_rules(h, work, "owner", **{"acceptance.steps": [f"employee:{person_id(h, 'ben')}"]}))
    saved = [(row.key, row.value) for row in rows(h, AuctionSettingValue)]
    changes = len(rows(h, AuctionSettingChange))
    link_account(h, "hr", takes_part(h, work, part))
    for response in (
        set_rules(h, work, "hr", **{"acceptance.steps": []}),
        set_rules(h, work, "hr", clear=["acceptance.steps"]),
        set_rules(h, work, "hr", **{"tickets.enabled": False}),
    ):
        refused(response, "OWN_WORK", 403)
    assert [(row.key, row.value) for row in rows(h, AuctionSettingValue)] == saved
    assert len(rows(h, AuctionSettingChange)) == changes
    # A task they have no part in is as open as before.
    other = give(h, title="Another task") if part != "holds it" else publish_new(h)["id"]
    data(set_rules(h, other, "hr", **{"acceptance.steps": []}))


def test_another_manager_changes_all_of_it(h, work):
    link_account(h, "hr", "visible")
    data(edit(h, work, deadline="2031-02-01", metrics=[{"metric_id": "m1", "score": 9}]))
    assert judged_by(h, work) == ("2031-02-01", [("m1", 9)])
    data(set_rules(h, work, "owner", **{"acceptance.steps": []}))


@pytest.mark.parametrize("reason", [None, "", "   "])
def test_another_manager_says_why(h, work, reason):
    for response in (
        edit(h, work, deadline="2031-02-01", reason=reason),
        edit(h, work, metrics=[{"metric_id": "m1", "score": 9}], reason=reason),
        set_rules(h, work, "owner", **{"acceptance.steps": []}, reason=reason),
    ):
        assert refused(response, "FIELD_REQUIRED", 422) == {"field": "reason"}
    assert judged_by(h, work) == (DEADLINE, [("m1", 5)])
    assert rows(h, AuctionSettingValue) == []
    # The other fields never ask, and neither does work that nobody has.
    data(edit(h, work, title="Renamed", reason=reason))
    free = publish_new(h)["id"]
    data(edit(h, free, deadline="2031-02-01", reason=reason))
    data(set_rules(h, free, "owner", **{"acceptance.steps": []}, reason=reason))


def test_the_reason_stays_in_the_history(h, work):
    data(edit(h, work, deadline="2031-02-01", reason=" Invented walnut "))
    data(set_rules(h, work, "owner", **{"tickets.enabled": False}, reason="Invented oak"))
    said = [
        (one["details"]["fields"], one["details"]["reason"])
        for one in task_of(h, work)["activity"]
        if one["action"] == "updated"
    ]
    assert sorted(said) == [(["deadline"], "Invented walnut"), (["rules"], "Invented oak")]


def test_the_screens_know_it_before(h, work):
    def can(account):
        found = task_of(h, work, f"admin {account}")["can"]
        return found["edit"], found["edit_terms"]

    assert can("lead") == can("hr") == (True, True)
    link_account(h, "lead", "visible")
    assert (can("lead"), can("hr")) == ((True, False), (True, True))
    assert task_of(h, work, "visible")["can"]["edit_terms"] is False
    share(h, work, "ana", 30)
    link_account(h, "hr", "ana")
    assert can("hr") == (True, False)


def test_it_ends_with_their_part_in_the_work(h, work):
    link_account(h, "lead", "visible")
    refused(edit(h, work, deadline=None), "OWN_WORK", 403)
    data(run(h, work, "assign", "hr", employee_id=person_id(h, "ben"), points=55))
    assert task_of(h, work)["can"]["edit_terms"] is True
    data(edit(h, work, deadline=None))
    assert task_row(h, work).deadline is None


def test_publishing_and_the_next_version_are_as_before(h, work):
    """Nobody has the new work yet, also when the one who publishes did the version before."""
    link_account(h, "lead", "visible")
    terms = {"deadline": "2031-03-01", "metrics": [{"metric_id": "m1", "score": 8}],
             "task_settings": {"acceptance.steps": [f"employee:{person_id(h, 'ben')}"]}}  # fmt: skip
    assert judged_by(h, publish_new(h, **terms)["id"]) == ("2031-03-01", [("m1", 8)])
    data(make_routine(h, work, "hr"))
    routine_id = task_of(h, work)["routine"]["id"]
    second = again(h, routine_id, 2, **terms)
    assert judged_by(h, second) == ("2031-03-01", [("m1", 8)])
    assert task_of(h, second)["can"]["edit_terms"] is True
