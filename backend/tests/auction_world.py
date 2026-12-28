"""Shared steps for the auction tests (spec 023 M2 to M4): people, publishing, bidding, the clock,
bulk and split tasks, sharing, handing in and accepting.

The world is the one of ``test_auction_tasks``: "Fixture house" has one team, run by "lead";
"visible" is in the team and "hidden" is not. Invented people only.

In M3 "visible" holds the work. A reviewer is named as ``told`` names people: "admin lead" is a
dashboard account and "tester" an employee.
"""

import json
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from test_assessment_survey import device_headers
from test_auction_tasks import AGENT, dash, new, portal, rows, rule, send_task
from test_hci_foundation import data
from app.models import (
    AdminUser,
    AuctionHouseManager,
    AuctionHouseTeam,
    AuctionPart,
    AuctionSettingValue,
    Employee,
    HouseBid,
    Task,
    TaskAcceptanceStep,
    TaskAuction,
    TaskAward,
    TaskAwardShare,
    TaskLot,
    TaskNotification,
    TaskPointEntry,
    TaskSubmission,
    TaskTicket,
    Team,
    TeamMember,
)
from app.services import auction_round_clock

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


def set_admin_status(h, key, status="disabled"):
    with h.factory() as db:
        db.get(AdminUser, h.admins[key].id).status = status
        db.commit()


def link_account(h, account, key):
    """The dashboard account and the employee are the same person. An employee has one account at
    most, which the database enforces, so an account linked to them before lets go."""
    with h.factory() as db:
        for other in db.scalars(
            select(AdminUser).where(AdminUser.employee_id == h.employees[key].id)
        ):
            other.employee_id = None
        db.flush()
        db.get(AdminUser, h.admins[account].id).employee_id = h.employees[key].id
        db.commit()


def employee_of(h, account):
    """The id of the employee behind a dashboard account: managers are chosen as employees. An
    account of nobody gets an employee with its own email, in no team, so choosing them links the
    two."""
    with h.factory() as db:
        linked = db.get(AdminUser, h.admins[account].id).employee_id
    if linked:
        return str(linked)
    if account not in h.employees:
        add_person(h, account, team=None)
    return str(h.employees[account].id)


def person_id(h, who):
    """The id behind "admin lead" or "visible"."""
    account = who.removeprefix("admin ")
    return str((h.employees[who] if account == who else h.admins[account]).id)


def acceptors(h, *people, **level):
    """Who accepts before the managers, in order."""
    named = [
        f"{'admin' if who.startswith('admin ') else 'employee'}:{person_id(h, who)}"
        for who in people
    ]
    rule(h, "acceptance.steps", named, **level)


def change_rule(h, key, value):
    """Like ``rule``, for a rule the test has set before."""
    with h.factory() as db:
        db.scalar(
            select(AuctionSettingValue).where(
                AuctionSettingValue.key == key, AuctionSettingValue.owner_id == h.house
            )
        ).value = value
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


def bid_parts(points: float | None = 20, *, files=(), **bid):
    return [
        ("bid", (None, json.dumps({"points": points, **bid}))),
        *(("files", file) for file in files),
    ]


def send_bid(h, task_id, key="visible", points: float | None = 20, *, files=(), **bid):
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


# ---- bulk and split tasks --------------------------------------------------------------


UNIT = {"en": "photos", "ar": "صورة"}


def bulk(units=1000, least=50, most=None, *, unit=UNIT, **changes):
    """The terms of a bulk task: so many photos, for 0.30 to 0.50 points each."""
    many = {"units": units, "unit": unit, "least": least, "most": most}
    return {"min_points": 0.3, "max_points": 0.5, "bulk": many, **changes}


def part(title, **changes):
    return {"title": title, "min_points": 10, "max_points": 100, **changes}


def split(*parts, **changes):
    """The terms of a split task: Header, Footer and Pages, 10 to 100 points each."""
    return {"parts": list(parts) or [part(name) for name in ("Header", "Footer", "Pages")], **changes}


def bid_units(h, task_id, key, units, unit_points, *, take_fewer=False, **bid):
    """``take_fewer=None`` where the house does not ask."""
    if take_fewer is not None:
        bid["take_fewer"] = take_fewer
    return send_bid(h, task_id, key, None, units=units, unit_points=unit_points, **bid)


def part_ids(h, task_id):
    """The parts of the latest round, by title and in order."""
    latest = max(rounds(h, task_id), key=lambda row: row.opens_at)
    found = rows(h, AuctionPart, AuctionPart.auction_id == latest.id)
    return {row.title: str(row.id) for row in sorted(found, key=lambda row: row.position)}


def bid_parts_of(h, task_id, key, prices, *, dates=None, **bid):
    """Prices by the title of the part."""
    ids = part_ids(h, task_id)
    lines = [
        {"part_id": ids[name], "points": points, "proposed_deadline": (dates or {}).get(name)}
        for name, points in prices.items()
    ]
    return send_bid(h, task_id, key, None, parts=lines, **bid)


def award_units(h, task_id, *picks, actor="lead", **reasons):
    """Each pick is (person, units), in the order they are accepted."""
    chosen = [{"bid_id": bid_of(h, task_id, key)["id"], "units": units} for key, units in picks]
    return run(h, task_id, "award-units", actor, picks=chosen, **reasons)


def award_parts(h, task_id, winners, actor="lead", **reasons):
    """``winners``: the person for each part, by title."""
    ids = part_ids(h, task_id)
    chosen = [
        {"part_id": ids[name], "bid_id": bid_of(h, task_id, key)["id"]}
        for name, key in winners.items()
    ]
    return run(h, task_id, "award-parts", actor, picks=chosen, **reasons)


def rest(h, task_id, action, actor="lead", **body):
    """``relist``, ``assign`` or ``drop`` what nobody took."""
    return run(h, task_id, f"rest/{action}", actor, **body)


def lot_of(h, task_id):
    """What the comparison says about a bulk or split task."""
    return comparison(h, task_id)["lot"]


def cut_from(h, task_id):
    """The ids of the tasks cut from this one, from the database."""
    return [str(row.task_id) for row in rows(h, TaskLot, TaskLot.from_task_id == UUID(task_id))]


def piece_of(h, task_id, who):
    """The id of the one piece this person got."""
    (found,) = [one for one in cut_from(h, task_id) if held_by(h, one) == who]
    return found


def held_by(h, task_id):
    keys = {person.id: key for key, person in h.employees.items()}
    return keys.get(task_row(h, task_id).assignee_employee_id)


def lot_row(h, task_id):
    """The ``task_lots`` row, or None for an ordinary task."""
    return next(iter(rows(h, TaskLot, TaskLot.task_id == UUID(task_id))), None)


def entry(h, task_id, action):
    """The details of the one entry of this kind in the managers' history, without any id."""
    (found,) = [row for row in task_of(h, task_id)["activity"] if row["action"] == action]
    return re.sub(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", "", everything(found["details"]))


def on_board(h):
    """The cards of the house's board, by id."""
    return {card["id"]: card for card in data(dash(h, "GET", f"/{h.house}/board"))["cards"]}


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
            auction_round_clock.run_due(db)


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


# ---- sharing the work ------------------------------------------------------------------


def give(h, *, points: float = 55, **task):
    """Work given to "visible"; its id."""
    return new(h, points=points, **task)["id"]


def task_of(h, task_id, who="admin lead"):
    """The task panel as this person reads it."""
    return data(ask(h, who, "GET", f"/tasks/{task_id}"))


def ask(h, who, method, path, **request):
    """A request by "admin lead" to the dashboard, or by "visible" to the portal."""
    account = who.removeprefix("admin ")
    if account != who:
        return dash(h, method, path, account, **request)
    return portal(h, method, path, key=who, **request)


def offer(h, task_id, key, percent, *, job=None, by="visible"):
    body = {"offers": [{"employee_id": person_id(h, key), "percent": percent, "job": job}]}
    return portal(h, "POST", f"/shares/{task_id}/offers", key=by, json=body)


def take_back(h, task_id, key, by="visible"):
    return portal(h, "DELETE", f"/shares/{task_id}/offers/{person_id(h, key)}", key=by)


def offer_on(h, task_id, key):
    """The one item about this task in the helper's own list."""
    items = data(portal(h, "GET", "/offers", key=key))["items"]
    return next(item for item in items if item["task"]["id"] == task_id)


def answer_share(h, task_id, key, action="accept", **changes):
    """Answer what the helper sees now. ``changes`` replace parts of the answer."""
    share = offer_on(h, task_id, key)["share"]
    body = {"share_id": share["id"]}
    if action == "accept":
        body["points"] = share["points"]
    return portal(h, "POST", f"/offers/{task_id}/{action}", key=key, json={**body, **changes})


def share(h, task_id, key, percent):
    """Offered and accepted."""
    data(offer(h, task_id, key, percent))
    data(answer_share(h, task_id, key))


def set_shares(h, task_id, percents, actor="lead", reason="Invented reason"):
    shares = [
        {"employee_id": person_id(h, key), "percent": percent, "job": None}
        for key, percent in percents.items()
    ]
    return dash(
        h, "PUT", f"/tasks/{task_id}/shares", actor, json={"shares": shares, "reason": reason}
    )


def in_force(h, task_id):
    """The shares that count now, from the database: percent by person."""
    keys = {person.id: key for key, person in h.employees.items()}
    with h.factory() as db:
        found = db.scalars(
            select(TaskAwardShare)
            .join(TaskAward, TaskAward.id == TaskAwardShare.award_id)
            .where(
                TaskAwardShare.task_id == UUID(task_id),
                TaskAwardShare.state == "accepted",
                TaskAward.state == "active",
            )
        ).all()
    return {keys[row.employee_id]: row.percent for row in found}


def said(h, kind, who):
    """The English messages of this kind one person has."""
    wanted = UUID(person_id(h, who))
    return [
        row.message
        for row in rows(h, TaskNotification, TaskNotification.notification_type == kind)
        if wanted in (row.employee_id, row.admin_user_id)
    ]


# ---- handing in and accepting ----------------------------------------------------------


def hand_in(h, task_id, key="visible", *, note="Invented note", creativity=None, files=()):
    body = {"note": note, "creativity": creativity}
    parts = [
        ("delivery", (None, json.dumps({name: text for name, text in body.items() if text is not None}))),
        *(("files", file) for file in files),
    ]
    return portal(h, "POST", f"/tasks/{task_id}/hand-in", key=key, files=parts)


def handed_in(h, **task):
    """Work of 55 points, handed in once; its id."""
    task_id = give(h, **task)
    data(hand_in(h, task_id))
    return task_id


def review(h, task_id, who="admin lead"):
    return data(ask(h, who, "GET", f"/reviews/{task_id}"))


def queue(h, who="admin lead"):
    return data(ask(h, who, "GET", "/reviews"))


def submissions(h, task_id):
    """Oldest first, whatever award they belong to."""
    found = rows(h, TaskSubmission, TaskSubmission.task_id == UUID(task_id))
    return sorted(found, key=lambda row: (row.created_at, row.revision))


def latest_id(h, task_id):
    """The delivery handed in last, as the reviewer's screen names it."""
    found = submissions(h, task_id)
    return str(found[-1].id) if found else nobody()


def present_step(h, task_id):
    """The id of the first step still waiting; of the last step when none is."""
    with h.factory() as db:
        chain = db.scalars(
            select(TaskAcceptanceStep)
            .join(TaskAward, TaskAward.id == TaskAcceptanceStep.award_id)
            .where(TaskAcceptanceStep.task_id == UUID(task_id), TaskAward.state == "active")
            .order_by(TaskAcceptanceStep.position)
        ).all()
    waiting = [row for row in chain if row.state == "waiting"]
    return str((waiting or chain[-1:])[0].id) if chain else nobody()


def accept(h, task_id, who="admin lead", *, submission_id=None, step_id=None, **body):
    """Accept the last delivery on the present step, unless told which ones."""
    seen = {
        "submission_id": submission_id or latest_id(h, task_id),
        "step_id": step_id or present_step(h, task_id),
    }
    return ask(h, who, "POST", f"/reviews/{task_id}/accept", json={**seen, **body})


def skip(h, task_id, actor="lead", *, step_id=None, reason="Invented reason"):
    body = {"step_id": step_id or present_step(h, task_id), "reason": reason}
    return dash(h, "POST", f"/tasks/{task_id}/skip-step", actor, json=body)


def open_ticket(
    h, task_id, who="admin lead", *, submission_id=None, title="Invented ticket",
    body="Invented problem",
):  # fmt: skip
    seen = submission_id or latest_id(h, task_id)
    sent = {"submission_id": seen, "title": title, "body": body}
    return ask(h, who, "POST", f"/reviews/{task_id}/tickets", json=sent)


def ticket_row(h, task_id, number=1):
    return rows(h, TaskTicket, TaskTicket.task_id == UUID(task_id), TaskTicket.number == number)[-1]


def on_ticket(h, task_id, action=None, who="admin lead", *, number=1, body=None):
    """What a reviewer does with a ticket: ``close``, ``reopen``, or only words."""
    path = f"/reviews/{task_id}/tickets/{ticket_row(h, task_id, number).id}/reply"
    return ask(h, who, "POST", path, json={"action": action, "body": body})


def fix(h, task_id, key="visible", *, number=1, action="fixed", body=None):
    """What the person doing the work does with a ticket."""
    path = f"/tasks/{task_id}/tickets/{ticket_row(h, task_id, number).id}/reply"
    return portal(h, "POST", path, key=key, json={"action": action, "body": body})


def finish_piece(h, task_id, key):
    """Handed in by its holder and accepted by the managers."""
    data(hand_in(h, task_id, key))
    data(accept(h, task_id))


def ledger(h, task_id):
    """Points posted for this task by person. Fails when anyone was paid twice."""
    keys = {person.id: key for key, person in h.employees.items()}
    found = rows(h, TaskPointEntry, TaskPointEntry.task_id == UUID(task_id))
    assert len({row.employee_id for row in found}) == len(found)
    return {keys[row.employee_id]: float(row.amount) for row in found}


def award_row(h, task_id):
    """The present award."""
    (row,) = rows(h, TaskAward, TaskAward.task_id == UUID(task_id), TaskAward.state == "active")
    return row


def everything(value):
    """Every key and value of a decoded answer as one text, to search for what must not be there."""
    return json.dumps(value, ensure_ascii=False)
