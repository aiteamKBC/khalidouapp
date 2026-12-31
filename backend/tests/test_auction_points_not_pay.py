"""Spec 023 M7: points are recognition only (contract-m7.md). Posting them changes no attendance, no
hours and no pay, and reading the pages of points writes nothing at all. Invented people only.
"""

# ruff: noqa: F811 - fixtures are imported by name
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select

from auction_points_world import HR, LEAD, leaders, statistics, timeline
from auction_world import accept, add_person, give, hand_in, share
from test_auction_evidence import tracked
from test_auction_tasks import h, portal  # noqa: F401 - ``h`` is a fixture
from test_auction_tracking import (  # noqa: F401 - fixtures
    REPORT,
    START,
    _day,
    factory,
    houses,
    http,
    world,
)
from test_hci_foundation import data, hci_api  # noqa: F401
from app.database.base import Base
from app.models import Employee, EmployeeWorkProfile, TaskAward, TaskPointEntry, WorkSession
from app.services.attendance import calculate_daily_attendance
from app.services.payroll import get_or_create_run, refresh_run_entries

NOW = timedelta(hours=2)
MONTH = date(2026, 9, 1), date(2026, 9, 30)
# Everything time, leave and pay are worked out from or stored in.
PAY = {
    "attendance_corrections", "company_payroll_settings", "daily_attendance",
    "employee_work_profiles", "financial_policy_periods", "lateness_deduction_policies",
    "leave_balances", "leave_requests", "meeting_records", "overtime_records", "pause_balances",
    "pause_sessions", "payroll_adjustments", "payroll_entries", "payroll_runs",
    "shift_reschedule_requests", "time_adjustment_requests", "work_schedule_overrides",
    "work_sessions",
}  # fmt: skip


def stored(open_session, names=None):
    """Every row of these tables, or of the whole database."""
    tables = Base.metadata.tables
    assert names is None or names <= set(tables)
    with open_session() as db:
        return {
            name: sorted(repr(tuple(row)) for row in db.execute(select(tables[name])))
            for name in names or tables
        }


def posted(world, employee, task, amount):
    """What an acceptance writes."""
    at = START.replace(hour=12)
    world.add(
        TaskAward(
            company_id=world.company.id, house_id=world.house.id, task_id=task.id,
            employee_id=employee.id, agreed_points=Decimal(amount), source="direct", state="active",
            awarded_by_admin_id=world.admin.id, posted_at=at, posted_by_admin_id=world.admin.id,
            bonus_percent=0,
        )
    )
    world.add(
        TaskPointEntry(
            company_id=world.company.id, house_id=world.house.id, task_id=task.id,
            employee_id=employee.id, amount=Decimal(amount), entry_key="award", reason="Invented",
            admin_user_id=world.admin.id, created_at=at,
        )
    )
    world.db.commit()


def payroll(world):
    """What each person is paid for September, by name."""
    run = get_or_create_run(
        world.db, company_id=world.company.id, month=MONTH[0], admin_user_id=world.admin.id,
        period_start=MONTH[0], period_end=MONTH[1],
    )  # fmt: skip
    entries = refresh_run_entries(world.db, run)
    world.db.commit()
    names = {person.id: person.name for person in world.db.scalars(select(Employee))}
    return {
        names[entry.employee_id]: {
            key: value
            for key, value in entry.calculation_snapshot.items()
            if not key.endswith("_at")
        }
        for entry in entries
    }


def without_clock(row):
    """A timesheet row says when it was worked out: another moment at every reading."""
    return {key: value for key, value in row.items() if key != "calculated_at"}


def screens(world, http):
    """The report and the timesheet of each person, as the pages show them."""
    report = {row["name"]: row for row in data(http.get(REPORT, headers=http.admin))}
    day = START.date()
    return {
        name: (
            row,
            [
                without_clock(one)
                for one in data(
                    http.get(
                        f"/api/v1/attendance/employee/{row['employee_id']}?start_date={day}&end_date={day}",
                        headers=http.admin,
                    )
                )["rows"]
            ],
        )
        for name, row in report.items()
    }


def test_points_change_no_attendance_and_no_pay(world, http, houses):
    """Two people with the same recorded hour and salary. One of them gets a thousand points."""
    tasks = {}

    def work(employee):
        world.db.scalars(
            select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == employee.id)
        ).one().salary_amount = Decimal(9000)
        tasks[employee.name] = world.house_task(employee)
        return tasks[employee.name]

    days = [_day(world, name, work) for name in ("with", "without")]
    assert days[0] == days[1]
    before = payroll(world), screens(world, http)
    assert before[0]["with"] == before[0]["without"]  # and so comparable at all

    person = world.db.scalars(select(Employee).where(Employee.name == "with")).one()
    posted(world, person, tasks["with"], 1000)
    pages = "/api/v1/auction-houses/leaderboard?period=2026-09"
    (row,) = data(http.get(pages, headers=http.admin))["rows"]
    assert row["points"] == 1000  # they are there

    after = payroll(world), screens(world, http)
    assert after == before
    assert after[0]["with"] == after[0]["without"]


def test_an_acceptance_writes_nothing_of_time_or_pay(h):
    """The real way points are posted: with a bonus and a helper."""
    add_person(h, "ana")
    task_id = give(h)
    share(h, task_id, "ana", 30)
    for key in ("visible", "ana"):
        tracked(h, key, task_id, NOW, 600)
    with h.factory() as db:
        for key in ("visible", "ana"):
            person = db.get(Employee, h.employees[key].id)
            session = db.scalars(
                select(WorkSession).where(WorkSession.employee_id == person.id)
            ).one()
            calculate_daily_attendance(db, employee=person, work_date=session.started_at.date())
        db.commit()
    data(hand_in(h, task_id))
    before = stored(h.factory, PAY)
    assert before["work_sessions"] and before["daily_attendance"]
    data(accept(h, task_id, bonus_percent=20, bonus_reason="Invented"))
    assert data(portal(h, "GET", "/points"))["balance"] == 46.2  # 70% of 66
    assert stored(h.factory, PAY) == before


def test_reading_the_pages_writes_nothing(h):
    add_person(h, "ana")
    for key in ("visible", "ana"):
        task_id = give(h, employee=key)
        data(hand_in(h, task_id, key))
        data(accept(h, task_id))
    before = stored(h.factory)
    for who in (LEAD, HR, "visible"):
        for period in (None, "all"):
            leaders(h, who, period)
            statistics(h, who, period)
            data(timeline(h, "visible", who, period))
    for path in ("/points", "/points/history", "/status"):
        data(portal(h, "GET", path))
    assert stored(h.factory) == before
