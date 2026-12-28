"""An employee's first visit of the day, when several requests want to store that day at once.

The simultaneous tests need PostgreSQL, where a second insert of the same day waits for the first
transaction. ``e2e/tools/postgres_contracts.py`` runs this file against a disposable database. The
other tests give the calculation what a losing request has, an outdated "there is no row yet", and run
on any database.
"""

import os
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import (
    create_device_token,
    create_employee_access_token,
    create_jwt_token,
    hash_token,
)
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import (
    AdminUser,
    AttendanceCorrection,
    Company,
    DailyAttendance,
    Device,
    DeviceToken,
    Employee,
    EmployeeWorkProfile,
    WorkSession,
)
from app.services.attendance import calculate_daily_attendance, calculate_daily_attendance_bulk

DATABASE = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
needs_postgres = pytest.mark.skipif(
    not DATABASE, reason="Simultaneous inserts need the disposable PostgreSQL database"
)
DAY = date(2026, 12, 7)  # A Monday.
LATER = datetime(2026, 12, 9, 12, tzinfo=UTC)
NOT_COMPARED = {"id", "company_id", "employee_id", "created_at", "updated_at"}
WAIT = 15


@pytest.fixture()
def factory():
    if DATABASE:
        url = make_url(DATABASE)
        assert url.host == "127.0.0.1" and url.database.startswith("khaliduo_time_test_")
        engine = create_engine(url)
    else:
        engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(engine)
    try:
        yield sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    finally:
        engine.dispose()


def company(factory):
    with factory() as db:
        row = Company(name=f"First visit {uuid4().hex}", status="active")
        db.add(row)
        db.commit()
        return row.id


def person(factory, company_id, *, profile=True):
    """Someone who worked from 09:20 to 13:20 on DAY, with a shift from 09:00 to 17:00."""
    with factory() as db:
        employee = Employee(
            company_id=company_id, name="Invented", email=f"{uuid4()}@example.com",
            employee_code=uuid4().hex, timezone="UTC", status="active",
        )
        db.add(employee)
        db.flush()
        device = Device(
            company_id=company_id, employee_id=employee.id, device_name="Test only",
            installation_id=str(uuid4()), operating_system="Windows 11", timezone="UTC",
            country_code="EG", timezone_source="ip_geolocation",
            timezone_checked_at=datetime.now(UTC), agent_version="9.9.9", status="active",
        )
        db.add(device)
        db.flush()
        if profile:
            db.add(EmployeeWorkProfile(
                company_id=company_id, employee_id=employee.id, shift_start=time(9),
                shift_end=time(17), working_days=[0, 1, 2, 3, 4, 5, 6], weekly_off_days=[],
                required_daily_minutes=480, late_grace_minutes=15, break_rules=[],
            ))
        start = datetime.combine(DAY, time(9, 20), tzinfo=UTC)
        db.add(WorkSession(
            company_id=company_id, employee_id=employee.id, device_id=device.id, started_at=start,
            ended_at=start + timedelta(hours=4), status="ended", active_seconds=4 * 3600,
            idle_seconds=0,
        ))
        token = create_device_token(
            device_id=device.id, company_id=company_id, employee_id=employee.id
        )
        db.add(DeviceToken(company_id=company_id, device_id=device.id, token_hash=hash_token(token)))
        db.commit()
        return employee.id, token


def stored(factory, employee_id):
    with factory() as db:
        return list(db.scalars(
            select(DailyAttendance).where(DailyAttendance.employee_id == employee_id)
        ))


def numbers(row):
    def plain(value):
        if isinstance(value, datetime):
            return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
        return value

    found = {
        column.key: plain(getattr(row, column.key))
        for column in DailyAttendance.__table__.columns
        if column.key not in NOT_COMPARED | {"calculated_at"}
    }
    # The only values that name records, so they differ from one person to the next.
    found["calculation_sources"] = {
        key: value for key, value in found["calculation_sources"].items()
        if not key.endswith("_ids") and not key.endswith("_id")
    }
    return found


def assert_the_day(row):
    """Worked out by hand from the shift and the session, not with the code under test."""
    assert row.normal_worked_seconds == 4 * 3600
    assert row.total_payable_seconds == 4 * 3600
    assert row.raw_late_seconds == 20 * 60
    assert row.deductible_late_seconds == 5 * 60  # The first 15 minutes are allowed.
    assert row.idle_seconds == row.recorded_overtime_seconds == row.paid_break_seconds == 0
    assert row.status == "late"


class Meeting:
    """Holds each of two threads just before its first insert into ``table`` until both are there,
    so both have already found that the row does not exist."""

    def __init__(self, engine, table):
        self.engine, self.start = engine, f"INSERT INTO {table} ".upper()
        self.barrier, self.arrived = threading.Barrier(2, timeout=WAIT), threading.local()

    def _hold(self, _connection, _cursor, statement, *_):
        if statement.upper().startswith(self.start) and not hasattr(self.arrived, "yes"):
            self.arrived.yes = True
            self.barrier.wait()

    def __enter__(self):
        event.listen(self.engine, "before_cursor_execute", self._hold)
        return self

    def __exit__(self, *_):
        event.remove(self.engine, "before_cursor_execute", self._hold)


def together(*calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [one.result(timeout=WAIT * 2) for one in [pool.submit(call) for call in calls]]


def test_a_stored_day_is_what_was_calculated(factory):
    employee_id, _ = person(factory, company(factory))
    with factory() as db:
        employee = db.get(Employee, employee_id)
        shown, _ = calculate_daily_attendance(
            db, employee=employee, work_date=DAY, now=LATER, persist=False
        )
        returned, _ = calculate_daily_attendance(db, employee=employee, work_date=DAY, now=LATER)
        db.commit()
    [row] = stored(factory, employee_id)
    assert row.id == returned.id
    assert numbers(row) == numbers(returned) == numbers(shown)
    assert_the_day(row)


def test_a_request_that_looked_too_early_uses_the_row_that_is_there(factory):
    employee_id, _ = person(factory, company(factory))
    with factory() as db:
        first, _ = calculate_daily_attendance(
            db, employee=db.get(Employee, employee_id), work_date=DAY, now=LATER
        )
        db.commit()
    with factory() as db:
        second, _ = calculate_daily_attendance(
            db, employee=db.get(Employee, employee_id), work_date=DAY, now=LATER,
            existing_attendance=None,
        )
        assert second.id == first.id
        db.commit()
    [row] = stored(factory, employee_id)
    assert_the_day(row)


def test_a_batch_that_looked_too_early_uses_the_rows_that_are_there(factory):
    company_id = company(factory)
    taken, free = (person(factory, company_id)[0] for _ in range(2))
    with factory() as db:
        first, _ = calculate_daily_attendance(
            db, employee=db.get(Employee, taken), work_date=DAY, now=LATER
        )
        db.commit()
    with factory() as db:
        found = calculate_daily_attendance_bulk(
            db, company_id=company_id, now=LATER, existing_by_key={},
            requests=[(db.get(Employee, one), DAY) for one in (taken, free)],
        )
        assert set(found) == {(taken, DAY), (free, DAY)}
        assert found[taken, DAY][0].id == first.id
        db.commit()
    for one in (taken, free):
        [row] = stored(factory, one)
        assert_the_day(row)


@needs_postgres
@pytest.mark.parametrize("others", [
    ("portal", "portal"), ("portal", "tracker"), ("tracker", "tracker"),
    ("portal", "dashboard"), ("tracker", "dashboard"),
], ids="+".join)
@pytest.mark.parametrize("table", ["daily_attendance", "employee_work_profiles"])
def test_two_first_requests_of_the_day_at_the_same_moment_both_succeed(factory, others, table):
    company_id = company(factory)
    employee_id, device_token = person(
        factory, company_id, profile=table != "employee_work_profiles"
    )
    with factory() as db:
        admin = AdminUser(
            company_id=company_id, name="Test HR", email=f"{uuid4()}@example.com",
            password_hash="unused", role="general_admin", status="active", data_scope="company",
        )
        db.add(admin)
        db.commit()
    tokens = {
        "portal": create_employee_access_token(employee_id=employee_id, company_id=company_id),
        "tracker": device_token,
        "dashboard": create_jwt_token(
            subject=admin.id, company_id=company_id, token_type="access",
            expires_delta=timedelta(minutes=15), extra_claims={"role": admin.role},
        ),
    }
    paths = {
        "portal": "employee-portal/summary",
        "tracker": "agent/summary",
        "dashboard": f"attendance/employee/{employee_id}/{datetime.now(UTC).date()}",
    }

    def request_db():
        with factory() as db:
            yield db

    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = request_db
    client = TestClient(app, raise_server_exceptions=False)

    def ask(who):
        return client.get(
            f"/api/v1/{paths[who]}", headers={"Authorization": f"Bearer {tokens[who]}"}
        ).status_code

    try:
        with Meeting(factory.kw["bind"], table) as meeting:
            answers = together(*(lambda who=who: ask(who) for who in others))
        assert not meeting.barrier.broken, "the two requests did not meet"
    finally:
        client.close()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
    assert answers == [200, 200]
    assert len(stored(factory, employee_id)) == 1


@needs_postgres
def test_the_day_is_the_same_as_when_nobody_else_asked(factory):
    company_id = company(factory)
    alone, raced = (person(factory, company_id)[0] for _ in range(2))

    def visit(employee_id):
        with factory() as db:
            row, _ = calculate_daily_attendance(
                db, employee=db.get(Employee, employee_id), work_date=DAY, now=LATER
            )
            db.commit()
            return row.id, numbers(row)

    _, expected = visit(alone)
    with Meeting(factory.kw["bind"], "daily_attendance"):
        first, second = together(lambda: visit(raced), lambda: visit(raced))
    [row] = stored(factory, raced)
    assert first == second == (row.id, expected)
    assert numbers(row) == expected
    assert_the_day(row)


@needs_postgres
def test_a_correction_that_loses_the_race_still_counts(factory):
    """Keeping the other request's row as it is would lose the correction, and with it the pay."""
    company_id = company(factory)
    employee_id, _ = person(factory, company_id)
    with factory() as db:
        admin = AdminUser(
            company_id=company_id, name="Test HR", email=f"{uuid4()}@example.com",
            password_hash="unused", role="general_admin", status="active", data_scope="company",
        )
        db.add(admin)
        db.commit()
    visited, looked = threading.Event(), threading.Event()

    def visit():
        with factory() as db:
            calculate_daily_attendance(
                db, employee=db.get(Employee, employee_id), work_date=DAY, now=LATER
            )
            visited.set()  # Stored but not committed: the correction finds no row and has to wait.
            assert looked.wait(WAIT)
            db.commit()

    def correct():
        assert visited.wait(WAIT)
        with factory() as db:
            db.add(AttendanceCorrection(
                company_id=company_id, employee_id=employee_id, work_date=DAY,
                payable_seconds_delta=1800, reason="Power cut", updated_by_admin_user_id=admin.id,
            ))
            db.flush()
            hold = factory.kw["bind"]

            def on_insert(_connection, _cursor, statement, *_):
                if statement.upper().startswith("INSERT INTO DAILY_ATTENDANCE "):
                    looked.set()

            event.listen(hold, "before_cursor_execute", on_insert)
            try:
                calculate_daily_attendance(
                    db, employee=db.get(Employee, employee_id), work_date=DAY, now=LATER
                )
            finally:
                event.remove(hold, "before_cursor_execute", on_insert)
            db.commit()

    together(visit, correct)
    [row] = stored(factory, employee_id)
    assert row.total_payable_seconds == 4 * 3600 + 1800
    assert row.calculation_sources["attendance_correction_id"]


@needs_postgres
def test_the_day_is_stored_when_the_first_request_is_rolled_back(factory):
    employee_id, _ = person(factory, company(factory))
    waiting = threading.Event()
    with factory() as first:
        calculate_daily_attendance(
            first, employee=first.get(Employee, employee_id), work_date=DAY, now=LATER
        )

        def second():
            with factory() as db:
                waiting.set()
                calculate_daily_attendance(
                    db, employee=db.get(Employee, employee_id), work_date=DAY, now=LATER
                )
                db.commit()

        with ThreadPoolExecutor(1) as pool:
            running = pool.submit(second)
            assert waiting.wait(WAIT)
            first.rollback()
            running.result(timeout=WAIT)
    [row] = stored(factory, employee_id)
    assert_the_day(row)


@needs_postgres
def test_two_batches_in_opposite_order_both_finish(factory):
    company_id = company(factory)
    people = [person(factory, company_id)[0] for _ in range(4)]

    def batch(order):
        with factory() as db:
            found = calculate_daily_attendance_bulk(
                db, company_id=company_id, now=LATER,
                requests=[(db.get(Employee, one), DAY) for one in order],
            )
            db.commit()
            return {employee_id for employee_id, _ in found}

    with Meeting(factory.kw["bind"], "daily_attendance"):
        answers = together(lambda: batch(people), lambda: batch(people[::-1]))
    assert answers == [set(people), set(people)]
    for one in people:
        [row] = stored(factory, one)
        assert_the_day(row)
