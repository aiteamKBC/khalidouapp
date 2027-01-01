"""Read behaviour, security, spending and atomic publication with synthetic work."""
# ruff: noqa: F811, F401

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from pydantic import SecretStr
from sqlalchemy import select

from app.core.config import settings
from app.models import Task, TaskAward, TaskNotification, TaskSubmission
from app.models.house_auction import TaskDraftSlot, TaskWeeklyBrief
from app.services import auction_brief, auction_dictation
from auction_world import (
    accept,
    answer_share,
    award,
    close,
    give,
    hand_in,
    ledger,
    on_ticket,
    open_ticket,
    person_id,
    publish_new,
    send_bid,
    add_person,
)
from test_auction_plans import crew
from test_auction_tasks import dash, h, payload, portal, rows, send_task
from test_hci_foundation import data, hci_api


def history(h, **params):
    return data(dash(h, "GET", "/task-history", params=params))


def test_winning_bid_is_not_the_estimate_or_the_rating(h):
    task = publish_new(
        h, estimated_points=80, execution_mode="solo", auction={"min_points": 1, "max_points": 100}
    )["id"]
    data(send_bid(h, task, points=50))
    close(h, task)
    data(award(h, task, "visible"))
    assert history(h)["summary"]["earned"] == 0
    data(hand_in(h, task))
    data(open_ticket(h, task))
    data(on_ticket(h, task, "close"))
    data(hand_in(h, task))
    for stars in [0, 6, 2.5, True]:
        assert accept(h, task, quality_stars=stars).status_code == 422
    assert not ledger(h, task)
    data(accept(h, task, quality_stars=4))
    assert accept(h, task, quality_stars=5).status_code >= 400
    assert ledger(h, task) == {"visible": 50}
    with h.factory() as db:
        # Deadline met on first submission. A later revision and approval are separate.
        first = db.scalar(
            select(TaskSubmission).where(
                TaskSubmission.task_id == UUID(task), TaskSubmission.revision == 1
            )
        )
        first.submitted_at = datetime(2024, 1, 30, 21, 59, tzinfo=UTC)
        db.get(Task, UUID(task)).deadline = first.submitted_at.date()
        db.commit()
    totals = history(h)["summary"]
    assert totals == dict(
        completed=1,
        earned=50,
        quality=4,
        rated=1,
        dated=1,
        on_time=1,
        changes=1,
        reworked=1,
        withheld=False,
    )
    record = history(h)["items"][0]
    assert (record["estimated_points"], record["agreed_points"], record["quality_stars"]) == (
        80,
        50,
        4,
    )
    assert record["changes"] == 1 and record["on_time"]
    assert history(h, period="2024-01")["summary"]["earned"] == 0
    assert history(h, offset=25)["summary"] == totals
    assert data(portal(h, "GET", "/task-history", key="visible"))["summary"] == totals
    assert data(dash(h, "GET", "/task-history", actor="foreign"))["summary"]["quality"] is None


def test_one_shared_delivery_and_personal_ledgers(h):
    task = give(h, execution_mode="team", estimated_points=90, points=50, crew=crew(h))
    for name in ("ada", "bob"):
        data(answer_share(h, task, name))
    people = data(dash(h, "GET", f"/{h.house}/form"))["members"]
    for name, weight in (("visible", 45), ("ada", 27), ("bob", 18)):
        p = next(row for row in people if row["id"] == person_id(h, name))
        assert p["workload"] == dict(open=1, sized=1, weight=weight)
    data(hand_in(h, task))
    data(accept(h, task, quality_stars=5))
    for name, amount in [("visible", 25), ("ada", 15), ("bob", 10)]:
        assert history(h, employee_id=person_id(h, name))["summary"]["earned"] == amount
        assert data(portal(h, "GET", "/task-history", key=name))["summary"]["earned"] == amount
    assert history(h)["summary"]["earned"] == 50
    second = give(h, points=10, execution_mode="solo")
    data(hand_in(h, second))
    data(accept(h, second))
    totals = history(h)["summary"]
    assert totals["completed"] == 2 and totals["rated"] == 1 and totals["quality"] == 5
    assert totals["dated"] == 0


def draft(h, title="Task", employee="visible"):
    return payload(
        h, title, employee, estimated_points=35, execution_mode="solo", creation_token=str(uuid4())
    )


def test_no_partial_batch_no_duplicates(h):
    path = f"/{h.house}/task-batch"
    one = draft(h)
    two = {**draft(h, "Bad"), "assignment": {"employee_id": str(uuid4()), "points": 22}}
    before = len(rows(h, TaskNotification))
    for tasks in (
        [],
        [one, one],
        [one, two],
        [{**one, "house_settings": {"x": 4}}],
        [draft(h) for _ in range(6)],
    ):
        assert 400 <= dash(h, "POST", path, json={"tasks": tasks}).status_code < 500
    assert not rows(h, Task)
    assert len(rows(h, TaskNotification)) == before
    tasks = [one]
    for i in range(4):
        name = f"guest{i}"
        add_person(h, name)
        tasks.append(draft(h, name, name))
    assert dash(h, "POST", path, json={"tasks": tasks}, actor="foreign").status_code in (403, 404)
    assert len(data(dash(h, "POST", path, json={"tasks": tasks}), 201)["ids"]) == 5
    assert dash(h, "POST", path, json={"tasks": tasks}).status_code == 409
    assert len(rows(h, Task)) == 5
    assert history(h)["summary"]["earned"] == 0
    assert data(dash(h, "GET", "/task-brief"))["houses"][0]["open"] == 5


def test_single_text_one_reservation(h, monkeypatch):
    calls = []

    def mock(prompt, text, today, schema, limit):
        calls.append(text)
        return schema.model_validate(
            {
                "drafts": [
                    dict(
                        title=str(i),
                        description="Fix",
                        reason="Small",
                        points=20,
                        method="unspecified",
                        execution="unspecified",
                        checklist=[],
                    )
                    for i in range(5)
                ]
            }
        ), 500

    monkeypatch.setattr(auction_dictation, "_request", mock)
    monkeypatch.setattr(settings, "task_draft_key", SecretStr("fixture"))
    path = f"/{h.house}/task-draft"
    body = {"request_id": str(uuid4()), "batch": True, "text": "five tasks"}
    assert len(data(dash(h, "POST", path, json=body))["drafts"]) == 5
    assert dash(h, "POST", path, json=body).status_code == 409
    assert calls == ["five tasks"] and len(rows(h, TaskDraftSlot)) == 1
    assert not rows(h, Task)


def test_weekly_snapshot_and_budget(h, monkeypatch):
    calls = []

    def request(prompt, values, day, schema):
        calls.append(values)
        return schema.model_validate({"actions": [{"action": "plan"}]}), 100

    monkeypatch.setattr(auction_dictation, "_request", request)
    monkeypatch.setattr(settings, "task_draft_key", SecretStr("fixture"))
    task = give(h, points=9)
    data(hand_in(h, task))
    data(accept(h, task))
    now = datetime.now(UTC)
    start, end = auction_brief.bounds(now)
    assert start.astimezone(auction_brief.CAIRO).weekday() == 4
    with h.factory() as db:
        db.scalar(select(TaskSubmission)).submitted_at = start
        db.scalar(select(TaskAward)).posted_at = end - timedelta(seconds=1)
        db.commit()
        auction_brief.prepare(db, now)
        auction_brief.prepare(db, now)
    assert calls == ["[[1, 1, 0]]"]
    assert len(rows(h, TaskDraftSlot)) == 1
    visible = data(dash(h, "GET", "/task-brief"))["houses"]
    row = next(r for r in visible if r["id"] == str(h.house))
    assert row["week"] == dict(approved=1, submitted=1, changes=0, advice="plan")
    assert str(h.house) not in str(data(dash(h, "GET", "/task-brief", actor="foreign")))
    assert portal(h, "GET", "/task-brief", key="visible").status_code in (403, 404, 422)
