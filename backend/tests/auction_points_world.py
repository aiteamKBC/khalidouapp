"""Shared steps for the tests of points, leaderboard and statistics (spec 023 M7, contract-m7.md). Holds
no tests. Invented people only.

``paid`` writes points as an acceptance does, but on a day of the test's choosing. The months of 2025
are used where a date matters: Cairo is two hours ahead of UTC in March and three in July.
"""

from datetime import UTC, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from auction_routine_world import at
from auction_world import ask, person_id
from test_hci_foundation import data
from app.models import CompanyPayrollSettings, Task, TaskAward, TaskPointEntry

CAIRO = "Africa/Cairo"
FEB, MARCH, APRIL = "2025-02", "2025-03", "2025-04"
LEAD, HR = "admin lead", "admin hr"
PAGES = ("/leaderboard", "/statistics")


# ---- months ----------------------------------------------------------------------------


def back(months=0, zone=CAIRO):
    """The month so many months ago, where the company is: "2025-03"."""
    now = datetime.now(ZoneInfo(zone))
    whole = now.year * 12 + now.month - 1 - months
    return f"{whole // 12:04}-{whole % 12 + 1:02}"


def middle(month):
    return f"{month}-10 12:00"


def company_zone(h, name):
    with h.factory() as db:
        row = db.query(CompanyPayrollSettings).filter_by(company_id=h.company_id).first()
        if row is None:
            row = CompanyPayrollSettings(company_id=h.company_id)
            db.add(row)
        row.timezone = name
        db.commit()


# ---- points ----------------------------------------------------------------------------


def paid(h, key, points, when=MARCH, *, house=None, title="Invented work", company=None, admin="lead"):
    """Points posted to one person. ``when``: a month, a time in UTC, or None for this moment."""
    if when is None:
        moment = datetime.now(UTC)
    else:
        moment = at(when if " " in when else middle(when))
    house_id, company_id = house or h.house, company or h.company_id
    person, amount = h.employees[key].id, Decimal(str(points))
    account = h.admins[admin].id
    with h.factory() as db:
        task = Task(
            company_id=company_id, house_id=house_id, name=title, status="active", stage="done",
            assignee_employee_id=person,
        )
        db.add(task)
        db.flush()
        db.add(
            TaskAward(
                company_id=company_id, house_id=house_id, task_id=task.id, employee_id=person,
                agreed_points=amount, source="direct", state="active", awarded_by_admin_id=account,
                created_at=moment, posted_at=moment, posted_by_admin_id=account, bonus_percent=0,
            )
        )
        db.add(
            TaskPointEntry(
                company_id=company_id, house_id=house_id, task_id=task.id, employee_id=person,
                amount=amount, entry_key="award", reason="Invented", admin_user_id=account,
                created_at=moment,
            )
        )
        db.commit()
        return str(task.id)


# ---- pages -----------------------------------------------------------------------------


def page(h, path, who=LEAD, period=None, house=None, **params):
    """The answer itself. ``who``: "admin lead" on the dashboard, "visible" in the portal."""
    asked = {"period": period, "house_id": str(house) if house else None, **params}
    asked = {name: value for name, value in asked.items() if value is not None}
    return ask(h, who, "GET", path, params=asked)


def leaders(h, who=LEAD, period=MARCH, house=None):
    return data(page(h, "/leaderboard", who, period, house))


def statistics(h, who=LEAD, period=MARCH, house=None, **params):
    return data(page(h, "/statistics", who, period, house, **params))


def timeline(h, key, who=LEAD, period=MARCH, house=None):
    return page(h, f"/statistics/{person_id(h, key)}", who, period, house)


def name_of(h, row):
    return next(key for key in h.employees if person_id(h, key) == row["person"]["id"])


def ranking(h, shown):
    """(place, name, points), in the order shown."""
    return [(row["place"], name_of(h, row), row["points"]) for row in shown["rows"]]


def earned(h, shown):
    return {name_of(h, row): row["points"] for row in shown["rows"]}


def row_of(h, shown, key):
    (found,) = [row for row in shown["rows"] if name_of(h, row) == key]
    return found


def house_ids(shown):
    return {house["id"] for house in shown["houses"]}
