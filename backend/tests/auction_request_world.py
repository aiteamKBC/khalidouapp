"""Work employees ask for without an auction (spec 023, contract-requests.md): what the tests about it
say and do. Holds no tests. Invented people only."""

import json
from uuid import UUID

from auction_world import ask as call
from test_auction_tasks import dash, portal, rows
from test_hci_foundation import data
from app.models import HouseTaskRequest

TEXT = "text/plain"


def asked(h, key="visible", title="Invented wish", *, house=None, files=(), **fields):
    """The answer to a request sent from the portal. Points are 40 unless the test says otherwise."""
    body = {"house_id": str(house or h.house), "title": title, "points": 40, **fields}
    body = {name: value for name, value in body.items() if value is not None}
    parts = [("request", (None, json.dumps(body))), *(("files", file) for file in files)]
    return portal(h, "POST", "/requests", key=key, files=parts)


def wish(h, key="visible", title="Invented wish", **fields):
    """A request that waits; the id of its task."""
    return data(asked(h, key, title, **fields), 201)["task_id"]


def request_of(h, task_id, who="admin lead"):
    return data(call(h, who, "GET", f"/requests/{task_id}"))


def request_row(h, task_id):
    (row,) = rows(h, HouseTaskRequest, HouseTaskRequest.task_id == UUID(task_id))
    return row


def terms_body(shown, **changes):
    """The complete terms as they stand, the way the form sends them back."""
    now = shown["terms"]
    kept = {
        name: now[name]
        for name in (
            "title", "points", "deadline", "start_date", "description", "estimated_minutes",
            "priority", "labels", "checklist",
        )
        if now[name] is not None
    }
    scores = [{"metric_id": key, "score": score} for key, score in now["metrics"].items()]
    return {
        **kept, "metrics": scores, "task_settings": {}, "version": shown["version"], **changes,
    }  # fmt: skip


def answered(h, task_id, actor="lead", **changes):
    """A manager agrees. ``changes`` replace terms, so without them nothing is changed."""
    body = terms_body(request_of(h, task_id, "admin hr"), **changes)
    return dash(h, "POST", f"/requests/{task_id}/answer", actor, json=body)


def declined(h, task_id, actor="lead", reason="Invented reason", version=None):
    body = {"version": version or request_row(h, task_id).version, "reason": reason}
    return dash(h, "POST", f"/requests/{task_id}/decline", actor, json=body)


def says_yes(h, task_id, key="visible", version=None):
    body = {"version": version or request_row(h, task_id).version}
    return portal(h, "POST", f"/requests/{task_id}/accept", key=key, json=body)


def says_no(h, task_id, key="visible", version=None, reason=None):
    body = {"version": version or request_row(h, task_id).version, "reason": reason}
    return portal(h, "POST", f"/requests/{task_id}/refuse", key=key, json=body)


def takes_back(h, task_id, key="visible"):
    return portal(h, "POST", f"/requests/{task_id}/withdraw", key=key)


def own_list(h, key="visible"):
    return data(portal(h, "GET", "/requests", key=key))


def managers_list(h, actor="lead", state="waiting"):
    return data(dash(h, "GET", f"/requests?state={state}", actor))


def chooses(h, task_id, key="visible"):
    """ "Working on this now" from the portal."""
    return portal(h, "PUT", "/focus", key=key, json={"task_id": task_id})
