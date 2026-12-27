"""Shared steps for the auction tests (spec 023 M2): people, publishing, bidding and the clock.

The world is the one of ``test_auction_tasks``: "Fixture house" has one team, run by "lead";
"visible" is in the team and "hidden" is not. Invented people only.
"""

import json
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from test_assessment_survey import device_headers
from test_auction_tasks import AGENT, dash, portal, rows, send_task
from test_hci_foundation import data
from app.models import (
    AuctionHouseManager,
    AuctionHouseTeam,
    Employee,
    HouseBid,
    Task,
    TaskAuction,
    TaskNotification,
    Team,
    TeamMember,
)
from app.services import auction_rounds

SOON = timedelta(minutes=30)
PAST = -timedelta(minutes=1)


# ---- people ----------------------------------------------------------------------------


def fixture_team(h):
    with h.factory() as db:
        return db.scalar(
            select(TeamMember.team_id).where(TeamMember.employee_id == h.employees["visible"].id)
        )


def add_person(h, key, *, name=None, team: UUID | bool | None = True):
    """An active employee; ``team`` is True for the fixture team, a team id, or None for no team."""
    team_id = fixture_team(h) if team is True else team
    with h.factory() as db:
        person = Employee(
            company_id=h.company_id,
            name=name or f"Fixture {key}",
            email=f"{key}@example.invalid",
            employee_code=key,
            job_title="Engineer",
            status="active",
        )
        db.add(person)
        db.flush()
        if team_id:
            db.add(TeamMember(team_id=team_id, employee_id=person.id, status="active"))
        db.commit()
    h.employees[key] = person
    return str(person.id)


def add_team(h, name, *, house=None):
    with h.factory() as db:
        team = Team(company_id=h.company_id, name=name, status="active")
        db.add(team)
        db.flush()
        if house:
            db.add(AuctionHouseTeam(house_id=house, team_id=team.id))
        db.commit()
        return team.id


def add_manager(h, key="hr"):
    with h.factory() as db:
        db.add(AuctionHouseManager(house_id=h.house, admin_user_id=h.admins[key].id))
        db.commit()


def set_status(h, key, status="archived"):
    with h.factory() as db:
        db.get(Employee, h.employees[key].id).status = status
        db.commit()


# ---- requests --------------------------------------------------------------------------


def refused(response, code, status=None):
    """The error's details. ``status`` only where the contract gives one."""
    assert 400 <= response.status_code < 500, response.text
    error = response.json()["error"]
    assert error["code"] == code, response.text
    if status is not None:
        assert response.status_code == status, response.text
    return error.get("details") or {}


def terms(**changes):
    return {"min_points": 10, "max_points": 50, **changes}


def lot(title="Invented lot", *, auction=None, **task):
    return {"title": title, "auction": terms() if auction is None else auction, **task}


def publish_new(h, title="Invented lot", *, files=(), house=None, auction=None, **task):
    """A new task published at once; its ``TaskDetail``."""
    body = lot(title, auction=auction, **task)
    return data(send_task(h, body, files=files, house=house), 201)


def publish(h, task_id, actor="lead", **changes):
    return dash(h, "POST", f"/tasks/{task_id}/publish", actor, json=terms(**changes))


def bid_parts(points: float = 20, *, files=(), **bid):
    return [
        ("bid", (None, json.dumps({"points": points, **bid}))),
        *(("files", file) for file in files),
    ]


def send_bid(h, task_id, key="visible", points: float = 20, *, files=(), **bid):
    parts = bid_parts(points, files=files, **bid)
    return portal(h, "POST", f"/auctions/{task_id}/bid", key=key, files=parts)


def withdraw(h, task_id, key="visible"):
    return portal(h, "POST", f"/auctions/{task_id}/withdraw", key=key)


def auction(h, task_id, key="visible"):
    return data(portal(h, "GET", f"/auctions/{task_id}", key=key))


def auctions(h, key="visible"):
    return data(portal(h, "GET", "/auctions", key=key))


def titles(lots):
    return [item["title"] for item in lots]


def comparison(h, task_id):
    return data(dash(h, "GET", f"/tasks/{task_id}/bids"))


def bid_of(h, task_id, key):
    """The manager's row for one bidder."""
    person = str(h.employees[key].id)
    return next(row for row in comparison(h, task_id)["bids"] if row["person"]["id"] == person)


def run(h, task_id, action, actor="lead", **body):
    """A manager's action on the round: ``auction/close``, ``auction/cancel``, ``award``..."""
    return dash(h, "POST", f"/tasks/{task_id}/{action}", actor, json=body or None)


def close(h, task_id):
    return data(run(h, task_id, "auction/close"))


def cancel(h, task_id, reason="Invented reason"):
    return data(run(h, task_id, "auction/cancel", reason=reason))


def award(h, task_id, key, **reasons):
    return run(h, task_id, "award", bid_id=bid_of(h, task_id, key)["id"], **reasons)


def tracker(h, method, path, key="visible", **kwargs):
    return h.client.request(method, AGENT + path, headers=device_headers(h, key), **kwargs)


# ---- the clock -------------------------------------------------------------------------


def closes_in(h, task_id, left, *, open_for=timedelta(hours=24)):
    """Move the latest round so that it closes ``left`` from now, without telling the server."""
    now = datetime.now(UTC)
    with h.factory() as db:
        row = db.scalar(
            select(TaskAuction)
            .where(TaskAuction.task_id == UUID(task_id))
            .order_by(TaskAuction.created_at.desc())
        )
        row.closes_at = now + left
        row.opens_at = now + left - open_for
        db.commit()


def minute(h, times=1):
    """What ``app/main.py`` does every minute."""
    for _ in range(times):
        with h.factory() as db:
            auction_rounds.run_due(db)


def rounds(h, task_id=None):
    where = [TaskAuction.task_id == UUID(task_id)] if task_id else []
    return rows(h, TaskAuction, *where)


def moment(value):
    """A time from an answer or from SQLite, which forgets the zone."""
    found = datetime.fromisoformat(value) if isinstance(value, str) else value
    return found if found.tzinfo else found.replace(tzinfo=UTC)


def in_days(days):
    return (datetime.now(UTC) + timedelta(days=days)).isoformat()


# ---- what was written ------------------------------------------------------------------


ARABIC = re.compile(r"[\u0600-\u06ff]")


def told(h, kind):
    """Who has a notice of this kind, once per notice, sorted by name."""
    people = {person.id: key for key, person in h.employees.items()}
    people |= {admin.id: f"admin {key}" for key, admin in h.admins.items()}
    found = rows(h, TaskNotification, TaskNotification.notification_type == kind)
    for row in found:
        assert row.title and row.message and row.task_id
        assert ARABIC.search(row.title_ar or "") and ARABIC.search(row.message_ar or ""), kind
    return sorted(people[row.employee_id or row.admin_user_id] for row in found)


def bids(h, task_id):
    return rows(h, HouseBid, HouseBid.task_id == UUID(task_id))


def task_row(h, task_id):
    return rows(h, Task, Task.id == UUID(task_id))[0]


def stored_files(tmp_path):
    return [path for path in tmp_path.rglob("*") if path.is_file()]


def nobody():
    return str(uuid4())
