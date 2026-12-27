"""Shared steps for the routine tests (spec 023 M5, contract-m5.md): publishing versions, finishing
them, and moving them to known times. Holds no tests. Invented people only.
"""

from datetime import UTC, date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import event, select

from auction_world import (
    accept,
    add_person,
    award,
    award_units,
    bid_units,
    bulk,
    close,
    cut_from,
    hand_in,
    piece_of,
    publish_new,
    rest,
    run,
    send_bid,
    terms,
)
from test_auction_tasks import dash, new
from test_hci_foundation import data
from app.models import (
    Task,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskPointEntry,
    TaskSubmission,
)

NAME = {"en": "Weekly photos", "ar": "صور الأسبوع"}
# In the order the screens show them (``VersionChange`` in model/types.ts).
TERMS = (
    "title", "description", "kind", "units", "unit", "parts", "min_points", "max_points", "days",
    "length_hours", "negotiable", "audience", "priority", "metrics",
)  # fmt: skip
# The terms of a version whose points are not limited by the auction.
OPEN = {"max_points": 90000}


def today():
    """The day it is for the company of the fixtures, which has no time zone of its own."""
    return datetime.now(ZoneInfo("Africa/Cairo")).date()


def day(number):
    return (today() + timedelta(days=number)).isoformat()


# ---- requests --------------------------------------------------------------------------


def make_routine(h, task_id, actor="lead", name=NAME):
    return dash(h, "POST", f"/tasks/{task_id}/routine", actor, json={"name": name})


def routine(h, routine_id, actor="lead"):
    return data(dash(h, "GET", f"/routines/{routine_id}", actor))


def routines(h, actor="lead", *, cursor=None, house=None):
    path = f"/{house or h.house}/routines"
    return data(dash(h, "GET", path, actor, params={"cursor": cursor} if cursor else None))


def next_form(h, routine_id, actor="lead"):
    return dash(h, "GET", f"/routines/{routine_id}/next", actor)


def change(h, routine_id, actor="lead", **body):
    return dash(h, "PATCH", f"/routines/{routine_id}", actor, json=body)


def follows(routine_id, number, file_ids=()):
    return {"routine_id": routine_id, "number": number, "file_ids": list(file_ids)}


def version(h, routine_id, number, actor="lead"):
    (found,) = [row for row in routine(h, routine_id, actor)["versions"] if row["number"] == number]
    return found


# ---- versions --------------------------------------------------------------------------


def start(h, title="Photos", name=NAME, **task):
    """Version 1, published for bids: the ids of the task and of the routine."""
    shown = publish_new(h, title, new_routine=name, **task)
    return shown["id"], shown["routine"]["id"]


def again(h, routine_id, number, title="Photos", *, file_ids=(), **task):
    """The next version, published for bids; its task."""
    return publish_new(h, title, next_version=follows(routine_id, number, file_ids), **task)["id"]


def given(h, person="visible", *, points: float = 55, **task):
    """A version given straight to a person; its ``TaskDetail``."""
    return new(h, "Photos", person, points=points, **task)


def bid_and_win(h, task_id, winner, **prices):
    """Everyone in ``prices`` bids; the round closes and ``winner`` gets the work."""
    for key, points in prices.items():
        if key not in h.employees:
            add_person(h, key)
        data(send_bid(h, task_id, key, points))
    close(h, task_id)
    data(award(h, task_id, winner, choice_reason="Invented reason"))


def do_work(h, task_id, key, **bonus):
    """Handed in by its holder and accepted by the managers."""
    data(hand_in(h, task_id, key))
    data(accept(h, task_id, **bonus))


def share_out(h, task_id, **sent):
    """Bids on a quantity, each taken in full: (units, points for one) by person. The pieces' ids."""
    for key, (units, price) in sent.items():
        if key not in h.employees:
            add_person(h, key)
        data(bid_units(h, task_id, key, units, price))
    close(h, task_id)
    data(award_units(h, task_id, *((key, units) for key, (units, _price) in sent.items())))
    return {key: piece_of(h, task_id, key) for key in sent}


def back_in_auction(h, task_id, left, actor="lead", **body):
    """What is left of a quantity, published again; the ids of the new lots."""
    before = set(cut_from(h, task_id))
    data(rest(h, task_id, "relist", actor, left=left, **{**bulk_range(), **body}))
    return [one for one in cut_from(h, task_id) if one not in before]


def bulk_range():
    terms_ = bulk()
    return {"min_points": terms_["min_points"], "max_points": terms_["max_points"]}


def archive(h, task_id, actor="lead"):
    return data(run(h, task_id, "archive", actor, reason="Invented", confirm_closes=True))


def wide(**changes):
    return terms(**{**OPEN, **changes})


# ---- the clock -------------------------------------------------------------------------


def at(text):
    """"2031-01-02 08:00", in UTC."""
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def dated(h, task_id, *, awarded=None, handed_in=(), posted=None, deadline=None):
    """Move what has happened to a task to known times. ``handed_in``: one time for each delivery;
    ``awarded``: one for all the awards, or a list with one for each."""
    one = UUID(task_id)
    with h.factory() as db:
        if deadline:
            db.get(Task, one).deadline = date.fromisoformat(deadline)
        if awarded:
            awards = db.scalars(
                select(TaskAward).where(TaskAward.task_id == one).order_by(TaskAward.created_at)
            ).all()
            each = awarded if isinstance(awarded, list) else [awarded] * len(awards)
            for index, (row, when) in enumerate(zip(awards, each, strict=True)):
                row.created_at = at(when) + timedelta(seconds=index)  # their order stays
            shares = select(TaskAwardShare).where(TaskAwardShare.task_id == one)
            for index, row in enumerate(db.scalars(shares.order_by(TaskAwardShare.created_at)).all()):
                row.created_at = at(each[-1]) + timedelta(minutes=1, seconds=index)
        if handed_in:
            sent = db.scalars(
                select(TaskSubmission)
                .where(TaskSubmission.task_id == one)
                .order_by(TaskSubmission.created_at)
            ).all()
            assert len(sent) == len(handed_in)
            for row, moment in zip(sent, handed_in, strict=True):
                row.submitted_at = row.created_at = at(moment)
        if posted:
            for row in db.scalars(select(TaskAward).where(TaskAward.task_id == one)):
                if row.posted_at is not None:
                    row.posted_at = at(posted)
            for entry in db.scalars(select(TaskPointEntry).where(TaskPointEntry.task_id == one)):
                entry.created_at = at(posted)
        db.commit()


def published_on(h, task_id, text):
    """As if the first round of this task had opened then."""
    with h.factory() as db:
        row = db.scalars(
            select(TaskAuction)
            .where(TaskAuction.task_id == UUID(task_id))
            .order_by(TaskAuction.created_at)
        ).first()
        length = row.closes_at - row.opens_at
        row.opens_at, row.closes_at = at(text), at(text) + length
        db.commit()


# ---- the size of an answer -------------------------------------------------------------


def statements(h, call):
    """How many statements one request sends to the database."""
    seen = []

    def note(*_args):
        seen.append(1)

    event.listen(h.engine, "before_cursor_execute", note)
    try:
        call()
    finally:
        event.remove(h.engine, "before_cursor_execute", note)
    return len(seen)
