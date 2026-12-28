"""Shared steps for the tests of failure, strikes and bans (spec 023 M6, contract-m6.md). Holds no
tests. Invented people only.
"""

from uuid import UUID

from sqlalchemy import select

from auction_world import ARABIC, add_person, person_id, run
from test_auction_tasks import AuctionSettingValue, dash, make_house, portal, rows
from test_hci_foundation import data
from app.models import BiddingBan, HouseStrike, TaskNotification

WHY = "Invented walnut reason"


# ---- rules -----------------------------------------------------------------------------


def company_rule(h, key, value):
    """A rule for the whole company, set or changed."""
    with h.factory() as db:
        row = db.scalar(
            select(AuctionSettingValue).where(
                AuctionSettingValue.key == key, AuctionSettingValue.owner_id == h.company_id
            )
        )
        if row is None:
            row = AuctionSettingValue(
                company_id=h.company_id, level="company", owner_id=h.company_id, key=key,
                updated_by_admin_id=h.admins["owner"].id,
            )
            db.add(row)
        row.value = value
        db.commit()


# ---- work taken back -------------------------------------------------------------------


def fail(h, task_id, actor="lead", *, reason=WHY):
    return dash(h, "POST", f"/tasks/{task_id}/fail", actor, json={"reason": reason})


def give_to(h, task_id, key, points=40, actor="lead", **more):
    return run(h, task_id, "assign", actor, employee_id=person_id(h, key), points=points, **more)


# ---- strikes ---------------------------------------------------------------------------


def second_house(h, manager="empty", **house):
    """Another house of the same team, run by someone else."""
    return make_house(h, "Second house", manager=manager, **house)


def strike_rows(h, key=None, state=None):
    where = [HouseStrike.employee_id == h.employees[key].id] if key else []
    where += [HouseStrike.state == state] if state else []
    return sorted(rows(h, HouseStrike, *where), key=lambda row: row.created_at)


def bans(h, key=None):
    where = [BiddingBan.employee_id == h.employees[key].id] if key else []
    return rows(h, BiddingBan, *where)


def strike(h, key, actor="lead", *, seen=None, house=None, task=None, reason=WHY):
    """``seen``: what the form showed; by default the true number."""
    body = {
        "employee_id": person_id(h, key),
        "house_id": str(house or h.house),
        "task_id": task,
        "reason": reason,
        "seen": len(strike_rows(h, key, "active")) if seen is None else seen,
    }
    return dash(h, "POST", "/strikes", actor, json=body)


def cancel_strike(h, strike_id, actor="owner", reason="Invented mistake"):
    return dash(h, "POST", f"/strikes/{strike_id}/cancel", actor, json={"reason": reason})


def lift(h, key, actor="owner", **body):
    return dash(h, "POST", f"/bans/{person_id(h, key)}/lift", actor, json=body)


def ban(h, key):
    """Three strikes by "hr", the number of the default rule."""
    if key not in h.employees:
        add_person(h, key)
    for _ in range(3):
        data(strike(h, key, "hr"))
    (row,) = [row for row in bans(h, key) if row.lifted_at is None]
    return row


def board(h, actor="lead"):
    return data(dash(h, "GET", "/strikes", actor))


def on_strikes(h, key, actor="lead"):
    """What the page says about one person: the list they are in and their row, or None."""
    shown = board(h, actor)
    for name in ("banned", "marked"):
        for row in shown[name]:
            if row["person"]["id"] == person_id(h, key):
                return name, row
    return None


def can_be_given(h, actor="lead", house=None):
    """The people of the form: (count, banned) by name."""
    keys = {str(person.id): key for key, person in h.employees.items()}
    listed = data(dash(h, "GET", f"/{house or h.house}/strikes/people", actor))
    assert all(set(row) == {"person", "count", "banned"} for row in listed)
    return {keys[row["person"]["id"]]: (row["count"], row["banned"]) for row in listed}


def standing(h, key="visible"):
    return data(portal(h, "GET", "/status", key=key))["standing"]


# ---- notices ---------------------------------------------------------------------------


def heard(h, kind):
    """Everything said in notices of this kind, by person: a list for each, English and Arabic
    together. A strike need not name a task, so the notice need not either."""
    people = {person.id: key for key, person in h.employees.items()}
    people |= {admin.id: f"admin {key}" for key, admin in h.admins.items()}
    found = {}
    for row in rows(h, TaskNotification, TaskNotification.notification_type == kind):
        assert row.title and row.message, kind
        assert ARABIC.search(row.title_ar or "") and ARABIC.search(row.message_ar or ""), kind
        text = " ".join([row.title, row.message, row.title_ar, row.message_ar])
        found.setdefault(people[row.employee_id or row.admin_user_id], []).append(text)
    return found


def of_award(h, model, award_id: UUID):
    return rows(h, model, model.award_id == award_id)
