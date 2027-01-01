"""Workday acceptance scenarios with invented tasks and the existing test fixture."""
# ruff: noqa: F811, F401
from datetime import datetime, timedelta, date

from app.domain.auction_houses.workday import CAIRO, following, on_time
from app.models import RoutineTask, Task
from app.services import auction_scheduled_work
from auction_world import give, hand_in, accept, told, task_of
from test_auction_tasks import hci_api, dash, h, portal, new, rows, data


def test_day_end():
    assert following(date(2027, 1, 31), "monthly", 31) == date(2027, 2, 28)
    assert following(date(2027, 2, 28), "monthly", 31) == date(2027, 3, 31)
    due = datetime(2027, 1, 10, 14, 15, 59, tzinfo=CAIRO)
    assert on_time(due, due.date(), "14:15", None)
    assert not on_time(due + timedelta(seconds=1), due.date(), "14:15", None)


def test_extension_decision_is_atomic(h):
    path = f"/tasks/{give(h, deadline='2027-03-01', deadline_time='11:15')}"
    ask = {"reason": "Waiting", "date_requested": "2027-03-01", "time_requested": "12:00"}
    req = data(portal(h, "POST", path + "/extension", json=ask))
    assert req["deadline_time"] == "11:15"
    assert portal(h, "POST", path + "/extension", json=ask).status_code == 409
    answer = {"request_id": req["extension"]["id"], "approve": True}
    assert dash(h, "POST", path + "/extension", actor="foreign", json=answer).status_code in (403, 404)
    approved = data(dash(h, "POST", path + "/extension", json=answer))
    assert approved["deadline_time"] == "12:00"
    assert dash(h, "POST", path + "/extension", json=answer).status_code == 409
    assert dash(h, "PATCH", path, json=dict(seen_at=req["seen_at"], title="old")).status_code == 409


def test_threads_cannot_grant_access(h):
    path = "/tasks/" + give(h) + "/comments"
    first = data(portal(h, "POST", path, json={"body": "initial"}))
    comment = first["comments"][0]
    assert comment["mine"]
    url = path + "/" + comment["id"]
    change = dict(body="corrected", revision=0)
    assert dash(h, "PATCH", url, json=change).status_code == 404
    assert portal(h, "PATCH", url, json=change).is_success
    assert portal(h, "PATCH", url, json=change).status_code == 409
    assert data(dash(h, "GET", url + "/history"))[0]["body"] == "initial"
    assert portal(h, "GET", url + "/history", key="hidden").status_code in (403, 404)
    outsider = "e:" + str(h.employees["hidden"].id)
    assert portal(h, "POST", path, json=dict(body="no", mention=outsider)).status_code == 422
    mine = "e:" + str(h.employees["visible"].id)
    reply = data(dash(h, "POST", path, json=dict(body="OK", mention=mine, reply_to=comment["id"])))
    assert len(reply["comments"]) == 2
    assert reply["comments"][-1]["reply_to"] == comment["id"]


def test_delivery_and_reminders(h):
    now = datetime.now(CAIRO).replace(hour=14, minute=0)
    uid = give(h, deadline=now.date().isoformat(), deadline_time="15:00", deliverable="link")
    with h.factory() as db:
        for at in (now, now, now + timedelta(hours=2), now + timedelta(hours=2)):
            auction_scheduled_work.run(db, at)
    assert len(told(h, "house_due_soon")) == 1
    workday = f"/{h.house}/workday"
    assert dash(h, "GET", workday, actor="foreign").status_code in (403, 404)
    assert data(dash(h, "GET", workday + "?view=capacity"))["people"]
    assert hand_in(h, uid).status_code == 422
    assert hand_in(h, uid, note="https://example.org/result").is_success
    assert not data(dash(h, "GET", workday + "?view=late"))["tasks"]
    assert data(dash(h, "GET", workday + "?view=review"))["tasks"][0]["id"] == uid


def test_repeats_are_opt_in_and_do_not_overlap(h):
    now = datetime.now(CAIRO).replace(hour=11)
    uid = give(h, new_routine={"en": "Routine"}, repeat={
        "frequency": "daily", "until": (now.date() + timedelta(days=10)).isoformat()})
    with h.factory() as db:
        auction_scheduled_work.run(db, now + timedelta(days=1))
    assert len(rows(h, Task)) == 1
    data(hand_in(h, uid))
    data(accept(h, uid))
    with h.factory() as db:
        for _ in range(2):
            auction_scheduled_work.run(db, now + timedelta(days=2))
    assert len(rows(h, Task)) == 2
    assert rows(h, RoutineTask)[0].schedule["status"] == "published"


def test_summary_and_question_are_scoped(h, monkeypatch):
    from uuid import uuid4

    from pydantic import SecretStr
    from app.core.config import settings
    from app.services import auction_dictation

    calls = []
    def answer(prompt, text, today, schema, limit):
        calls.append(text)
        return schema(view="week"), 400

    monkeypatch.setattr(settings, "task_draft_key", SecretStr("fixture"))
    monkeypatch.setattr(auction_dictation, "_request", answer)
    uid = give(h, title="private name", estimated_points=50)
    text = {"request_id": str(uuid4()), "text": "Show weekly results"}
    url = f"/{h.house}/work-question"
    assert dash(h, "POST", url, actor="foreign", json=text).status_code in (403,404)
    assert not calls
    assert data(dash(h, "POST", url, json=text))["view"] == "week"
    assert dash(h, "POST", url, json=text).status_code == 409
    assert calls == ["Show weekly results"]
    data(hand_in(h, uid))
    result = data(dash(h, "GET", f"/{h.house}/workday?view=week"))
    assert result["week"] == {"sent": 1, "completed": 0, "returned": 0}


def test_required_file_and_checklist(h):
    uid = give(h, deliverable="file")
    assert hand_in(h, uid).status_code == 422
    uid = give(h, deliverable="checklist", checklist=["finish"])
    assert hand_in(h, uid).status_code == 409


def test_help_and_unblock(h):
    task = new(h)
    target = "e:" + str(h.employees["visible"].id)
    path = "/tasks/" + task["id"]
    body = {"reason": "Needs access", "waiting_on": target}
    blocked = data(dash(h, "POST", path + "/block", json=body))
    assert blocked["waiting_on"] == target
    waiting = data(dash(h, "GET", f"/{h.house}/workday?view=blocked"))
    assert waiting["tasks"][0]["id"] == task["id"]
    assert not data(dash(h, "POST", path + "/unblock", json={"note":"OK"}))["waiting_on"]
