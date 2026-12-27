"""Spec 023: the owner's answer after M3 (contract-m4.md). A manager who holds a task or has a share
in it changes neither its points nor who has it; another manager does, and says why.

"visible" holds the work for 55 points; "ana" helps. Invented people only.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
import pytest

from auction_world import (
    add_person,
    award_row,
    everything,
    give,
    held_by,
    link_account,
    offer,
    person_id,
    refused,
    run,
    share,
    task_of,
    tracker,
)
from test_auction_tasks import h, portal, rows  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import TaskAward

WHY = "Invented why walnut"


@pytest.fixture()
def work(h):
    add_person(h, "ana")
    add_person(h, "ben")
    return give(h)


def assign(h, task_id, key, points, actor="lead", **more):
    body = {"employee_id": person_id(h, key), "points": points, **more}
    return run(h, task_id, "assign", actor, **body)


@pytest.mark.parametrize("part", ["holds it", "helps", "was offered a share"])
@pytest.mark.parametrize("account", ["lead", "hr"])
def test_nobody_changes_the_points_of_their_own_work(h, work, part, account):
    """An admin account counts through its person like any other."""
    if part == "helps":
        share(h, work, "ana", 30)
    elif part == "was offered a share":
        data(offer(h, work, "ana", 30))
    link_account(h, account, "visible" if part == "holds it" else "ana")
    for key, points in (("visible", 90), ("ben", 55), ("ana", 55)):
        refused(assign(h, work, key, points, account, reason=WHY), "OWN_WORK", 403)
    assert task_of(h, work, f"admin {account}")["can"]["assign"] is False
    (row,) = rows(h, TaskAward)
    assert (row.state, row.agreed_points, held_by(h, work)) == ("active", 55, "visible")

    other = "hr" if account == "lead" else "lead"
    assert task_of(h, work, f"admin {other}")["can"]["assign"] is True
    assert data(assign(h, work, "visible", 90, other, reason=WHY))["points"] == 90


def test_another_manager_says_why(h, work):
    for more in ({}, {"reason": None}, {"reason": ""}):
        response = assign(h, work, "visible", 90, **more)
        assert refused(response, "FIELD_REQUIRED", 422)["field"] == "reason"
    assert award_row(h, work).agreed_points == 55
    data(assign(h, work, "visible", 55))  # nothing changes, so nothing to explain
    data(assign(h, work, "visible", 90, reason=WHY))
    (entry,) = [
        row for row in task_of(h, work)["activity"] if row["action"] == "points_changed"
    ]
    assert (entry["details"]["reason"], entry["details"]["points"]) == (WHY, 90)


def test_the_reason_is_for_managers_only(h, work):
    share(h, work, "ana", 30)
    data(assign(h, work, "visible", 90, reason=WHY))
    for key in ("visible", "ana"):
        for answer in (
            data(portal(h, "GET", f"/tasks/{work}", key=key)),
            data(tracker(h, "GET", f"/tasks/{work}", key)),
        ):
            assert WHY not in everything(answer), key


def test_giving_it_to_someone_else_needs_no_reason(h, work):
    data(assign(h, work, "ben", 40))
    assert (held_by(h, work), award_row(h, work).agreed_points) == ("ben", 40)
