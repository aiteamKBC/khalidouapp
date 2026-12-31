"""Spec 023 M2: the minute job. It closes and reminds once; it never decides who may bid.

``closes_in`` moves a round's closing time in the database; ``minute`` runs the job as
``app/main.py`` does. Expected answers are written by hand from contract-m2.md.
"""

# ruff: noqa: F811 - ``h`` is imported and used as a fixture
from datetime import timedelta

import pytest

from auction_world import (
    PAST,
    SOON,
    add_manager,
    add_person,
    award,
    bids,
    cancel,
    close,
    closes_in,
    comparison,
    in_days,
    minute,
    moment,
    publish_new,
    refused,
    rounds,
    run,
    send_bid,
    told,
    withdraw,
)
from test_auction_tasks import h, rows, rule  # noqa: F401 - ``h`` is a fixture
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import TaskNotification

CLOSED, CLOSING = "house_auction_closed", "house_auction_closing"


def state(h, task_id):
    return rounds(h, task_id)[0].state


# ---- closing ---------------------------------------------------------------------------


def test_a_due_round_closes_once_and_tells_its_managers_once(h):
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, PAST)
    before = rounds(h)[0].closes_at
    minute(h, times=3)
    assert state(h, task_id) == "closed"
    # Nobody extended or shortened it: the time that was announced stays.
    assert moment(rounds(h)[0].closes_at) == moment(before)
    assert told(h, CLOSED) == ["admin lead"]


def test_a_round_that_is_not_due_stays_open(h):
    task_id = publish_new(h)["id"]
    minute(h)
    assert state(h, task_id) == "open" and told(h, CLOSED) == []


def test_admins_hear_of_a_closed_round_when_the_rule_says_so(h):
    rule(h, "notifications.auction_closed", ["managers", "admins"])
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, PAST)
    minute(h)
    assert told(h, CLOSED) == ["admin hr", "admin lead", "admin owner"]


def test_every_due_round_is_closed_however_many_there_are(h):
    ids = [publish_new(h, f"Lot {number}")["id"] for number in range(30)]
    for task_id in ids[1:]:
        closes_in(h, task_id, PAST)
    minute(h, times=5)  # it works in small batches
    assert [state(h, task_id) for task_id in ids] == ["open"] + ["closed"] * 29
    assert told(h, CLOSED) == ["admin lead"] * 29


def test_a_round_closed_by_hand_is_not_announced_again(h):
    task_id = publish_new(h)["id"]
    close(h, task_id)
    before = told(h, CLOSED)
    minute(h, times=2)
    assert told(h, CLOSED) == before and len(before) <= 1


@pytest.mark.parametrize("ending", ["awarded", "cancelled"])
def test_a_decision_made_before_the_job_ran_stands(h, ending):
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    closes_in(h, task_id, PAST)
    if ending == "awarded":
        data(award(h, task_id, "visible"))
    else:
        cancel(h, task_id)
    minute(h, times=2)
    assert state(h, task_id) == ending
    assert told(h, CLOSED) == [] and told(h, CLOSING) == []


def test_a_round_opened_again_is_announced_when_it_closes_again(h):
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, PAST)
    minute(h)
    data(run(h, task_id, "auction/extend", closes_at=in_days(1)))
    minute(h)
    assert state(h, task_id) == "open"
    # Two closing times are never the same second; without this they would be, as no time passes here.
    closes_in(h, task_id, 2 * PAST)
    minute(h, times=2)
    assert state(h, task_id) == "closed"
    assert told(h, CLOSED) == ["admin lead"] * 2


# ---- reminding -------------------------------------------------------------------------


def test_the_reminder_goes_out_once_to_bidders_and_managers(h):
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, SOON)
    minute(h, times=3)
    assert told(h, CLOSING) == ["admin lead", "visible"]
    assert rounds(h)[0].reminded_at is not None and state(h, task_id) == "open"


def test_those_who_bid_or_withdrew_are_not_reminded(h):
    for key in ("bidder", "withdrew"):
        add_person(h, key)
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id, "bidder"))
    data(send_bid(h, task_id, "withdrew"))
    data(withdraw(h, task_id, "withdrew"))
    closes_in(h, task_id, SOON)
    minute(h)
    assert told(h, CLOSING) == ["admin lead", "visible"]


def test_only_the_audience_is_reminded(h):
    chosen = add_person(h, "chosen")
    terms = {"min_points": 1, "max_points": 9, "audience": "people", "employee_ids": [chosen]}
    task_id = publish_new(h, auction=terms)["id"]
    closes_in(h, task_id, SOON)
    minute(h)
    assert told(h, CLOSING) == ["admin lead", "chosen"]


def test_nobody_is_reminded_early(h):
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, timedelta(hours=2))  # one hour before closing is the default
    minute(h)
    assert told(h, CLOSING) == []
    rule(h, "auction.close_reminder_hours", 3)
    minute(h)
    assert told(h, CLOSING) == ["admin lead", "visible"]


def test_no_reminder_is_a_rule(h):
    rule(h, "auction.close_reminder_hours", None)
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, SOON)
    minute(h, times=2)
    assert told(h, CLOSING) == []
    # It still closes, and still says so.
    closes_in(h, task_id, PAST)
    minute(h)
    assert state(h, task_id) == "closed" and told(h, CLOSED) == ["admin lead"]


def test_a_round_shorter_than_the_reminder_time_is_not_reminded(h):
    rule(h, "auction.close_reminder_hours", 6)
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, timedelta(hours=1), open_for=timedelta(hours=2))
    minute(h)
    assert told(h, CLOSING) == []


def test_a_round_that_is_already_over_is_closed_and_not_reminded(h):
    """The job was down for the whole last hour."""
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, PAST)
    minute(h, times=2)
    assert told(h, CLOSING) == []


def test_more_time_brings_one_new_reminder(h):
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, SOON)
    minute(h)
    data(run(h, task_id, "auction/extend", closes_at=in_days(1)))
    minute(h)
    assert told(h, CLOSING) == ["admin lead", "visible"]
    closes_in(h, task_id, SOON / 2)  # not the same second as before
    minute(h, times=2)
    assert told(h, CLOSING) == ["admin lead"] * 2 + ["visible"] * 2


def test_the_reminder_roles_are_a_rule(h):
    add_manager(h, "hr")
    rule(h, "notifications.auction_closing", ["managers"])
    task_id = publish_new(h)["id"]
    closes_in(h, task_id, SOON)
    minute(h)
    assert told(h, CLOSING) == ["admin hr", "admin lead"]


# ---- what the job may never do ---------------------------------------------------------


def test_while_the_feature_is_off_the_job_does_nothing(h, monkeypatch):
    due, soon = publish_new(h, "Due")["id"], publish_new(h, "Soon")["id"]
    closes_in(h, due, PAST)
    closes_in(h, soon, SOON)
    before = len(rows(h, TaskNotification))
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    minute(h, times=2)
    assert (state(h, due), state(h, soon)) == ("open", "open")
    assert len(rows(h, TaskNotification)) == before


def test_a_late_job_never_lets_a_bid_in(h):
    add_person(h, "late")
    task_id = publish_new(h)["id"]
    data(send_bid(h, task_id))
    closes_in(h, task_id, -timedelta(seconds=1))
    assert state(h, task_id) == "open"  # the job has not run yet
    refused(send_bid(h, task_id, "late", 11), "AUCTION_CLOSED", 409)
    refused(withdraw(h, task_id), "AUCTION_CLOSED")
    minute(h)
    refused(send_bid(h, task_id, "late", 11), "AUCTION_CLOSED", 409)
    assert [(int(row.points), row.state) for row in bids(h, task_id)] == [(20, "sent")]
    assert len(comparison(h, task_id)["bids"]) == 1
