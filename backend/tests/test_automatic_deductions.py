from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.deps import get_current_admin, get_current_employee
from app.api.v1.deductions import period_deductions, router
from app.core.exceptions import ApiError
from app.core.responses import error_response
from app.database.base import Base
from app.database.session import get_db
from app.models import (
    AdminUser,
    Company,
    DailyAttendance,
    Device,
    Employee,
    EmployeeWorkProfile,
    LatenessDeductionPolicy,
    PayrollRun,
    WorkSession,
)
from app.schemas.deductions import LatenessPolicyCreate
from app.services.deductions import attendance_deductions, company_policies, deduction_summary
from app.services.payroll import recalculate_entry, refresh_run_entries
from app.services.work_profiles import payroll_preview


@pytest.fixture()
def context():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as db:
        company = Company(name="Deduction Company")
        db.add(company)
        db.flush()
        employee = Employee(
            company_id=company.id,
            name="First Employee",
            email="first@example.com",
            employee_code="D1",
            timezone="UTC",
        )
        admin = AdminUser(
            company_id=company.id,
            name="HR",
            email="hr@example.com",
            password_hash="test",
            role="hr",
            data_scope="company",
        )
        db.add_all([employee, admin])
        db.flush()
        profile = EmployeeWorkProfile(
            company_id=company.id,
            employee_id=employee.id,
            shift_start=time(9),
            shift_end=time(17),
            working_days=[0, 1, 2, 3, 4],
            weekly_off_days=[5, 6],
            required_daily_minutes=480,
            late_grace_minutes=15,
            salary_type="monthly",
            salary_amount=9000,
            salary_currency="EGP",
            break_rules=[],
        )
        device = Device(
            company_id=company.id,
            employee_id=employee.id,
            device_name="Test",
            installation_id="deduction-device",
            operating_system="Windows 11",
            agent_version="1.0.0",
            status="active",
        )
        db.add_all([profile, device])
        db.flush()
        policy = LatenessDeductionPolicy(
            company_id=company.id,
            created_by_admin_user_id=admin.id,
            starts_on=date(2026, 7, 1),
            enabled=True,
            brackets=[
                {"after_minutes": 30, "deduct_days": "0.5", "note": "30 minutes late"},
                {"after_minutes": 60, "deduct_days": "1", "note": "60 minutes late"},
            ],
        )
        db.add(policy)
        db.commit()
        yield db, employee, admin, profile, device, policy
    engine.dispose()


def attendance(employee, seconds, day=date(2026, 7, 20)):
    return DailyAttendance(
        company_id=employee.company_id,
        employee_id=employee.id,
        work_date=day,
        raw_late_seconds=seconds,
        deductible_late_seconds=max(0, seconds - 900),
        actual_first_activity_at=datetime.combine(day, time(9), tzinfo=UTC)
        + timedelta(seconds=seconds),
    )


def session(db, employee, device, day, delay=30):
    start = datetime.combine(day, time(9), tzinfo=UTC) + timedelta(minutes=delay)
    end = datetime.combine(day, time(17), tzinfo=UTC)
    row = WorkSession(
        company_id=employee.company_id,
        employee_id=employee.id,
        device_id=device.id,
        timezone="UTC",
        started_at=start,
        ended_at=end,
        status="ended",
        active_seconds=int((end - start).total_seconds()),
        idle_seconds=0,
    )
    db.add(row)
    db.flush()


@pytest.mark.parametrize(
    "seconds,expected",
    [(0, 0), (900, 0), (1799, 0), (1800, 0.5), (3599, 0.5), (3600, 1), (7200, 1)],
)
def test_inclusive_threshold_highest_bracket_only(context, seconds, expected):
    _, employee, _, profile, _, policy = context
    rows = attendance_deductions(employee, profile, [attendance(employee, seconds)], [policy])
    assert sum(r["deduct_days"] for r in rows) == expected
    assert sum(r["amount"] for r in rows) == expected * 300


def test_accumulation_deduplicates_days_and_separates_currencies(context):
    _, employee, _, profile, _, policy = context
    first = attendance(employee, 1800)
    second = attendance(employee, 3600, date(2026, 7, 21))
    rows = attendance_deductions(employee, profile, [first, first, second], [policy])
    report = deduction_summary(rows)
    assert report["count"] == 2
    assert report["total_days"] == 1.5
    assert report["totals_by_currency"] == {"EGP": 450}
    assert deduction_summary(rows + [{**rows[0], "currency": "USD", "amount": 7}])[
        "totals_by_currency"
    ] == {"EGP": 450, "USD": 7}


def test_effective_dates_disable_grace_and_tenant_isolation(context):
    _, employee, admin, profile, _, policy = context
    row = attendance(employee, 1800)
    assert not attendance_deductions(
        employee, profile, [attendance(employee, 1800, date(2026, 6, 30))], [policy]
    )
    newer = LatenessDeductionPolicy(
        id=uuid4(),
        company_id=employee.company_id,
        created_by_admin_user_id=admin.id,
        starts_on=date(2026, 7, 21),
        enabled=False,
        brackets=[],
        created_at=datetime.now(UTC),
    )
    assert (
        len(
            attendance_deductions(
                employee,
                profile,
                [row, attendance(employee, 1800, date(2026, 7, 21))],
                [policy, newer],
            )
        )
        == 1
    )
    row.deductible_late_seconds = 0
    assert not attendance_deductions(employee, profile, [row], [policy])
    row.deductible_late_seconds = 900
    row.employee_id = uuid4()
    assert not attendance_deductions(employee, profile, [row], [policy])
    row.employee_id = employee.id
    policy.company_id = uuid4()
    assert not attendance_deductions(employee, profile, [row], [policy])


def test_hourly_and_zero_salary(context):
    _, employee, _, profile, _, policy = context
    profile.salary_type = "hourly"
    profile.salary_amount = Decimal(60)
    rows = attendance_deductions(employee, profile, [attendance(employee, 1800)], [policy])
    assert rows[0]["amount"] == 240
    profile.salary_amount = 0
    rows = attendance_deductions(employee, profile, [attendance(employee, 1800)], [policy])
    assert rows[0]["amount"] == 0
    assert rows[0]["deduct_days"] == 0.5


@pytest.mark.parametrize(
    "brackets",
    [
        [],
        [{"after_minutes": 0, "deduct_days": 0.5}],
        [{"after_minutes": 30, "deduct_days": -1}],
        [{"after_minutes": 30, "deduct_days": 1}, {"after_minutes": 30, "deduct_days": 2}],
        [{"after_minutes": 30, "deduct_days": 1}, {"after_minutes": 60, "deduct_days": 0.5}],
    ],
)
def test_invalid_rules_rejected(brackets):
    with pytest.raises(ValidationError):
        LatenessPolicyCreate(starts_on=date(2026, 7, 1), enabled=True, brackets=brackets)


def test_real_attendance_payroll_preview_and_freezing(context):
    db, employee, admin, profile, device, _ = context
    first, last = date(2026, 7, 20), date(2026, 7, 21)
    session(db, employee, device, first)
    session(db, employee, device, last)
    report = period_deductions(
        db, company_id=employee.company_id, employees=[employee], start_date=first, end_date=last
    )
    assert report["total_days"] == 1
    assert report["totals_by_currency"] == {"EGP": 300}
    assert (
        period_deductions(
            db,
            company_id=employee.company_id,
            employees=[employee],
            start_date=first,
            end_date=last,
        )
        == report
    )
    preview = payroll_preview(
        db, company_id=employee.company_id, employee=employee, start_date=first, end_date=last
    )
    assert preview["deduction_amount"] == 300
    run = PayrollRun(
        company_id=employee.company_id,
        month=date(2026, 7, 1),
        period_start=first,
        period_end=last,
        status="draft",
        created_by_admin_user_id=admin.id,
    )
    db.add(run)
    db.flush()
    entry = refresh_run_entries(db, run)[0]
    assert entry.total_deductions == Decimal(300)
    assert entry.final_salary == Decimal(8700)
    recalculate_entry(entry)
    assert entry.total_deductions == Decimal(300)
    run.status = "approved"
    profile.salary_amount = Decimal(18000)
    db.flush()
    assert refresh_run_entries(db, run)[0].final_salary == Decimal(8700)
    assert period_deductions(
        db, company_id=employee.company_id, employees=[employee], start_date=first, end_date=last
    )["totals_by_currency"] == {"EGP": 300}


def test_http_access_and_employee_identity(context, monkeypatch):
    db, employee, admin, _, device, _ = context
    import app.api.v1.deductions as endpoints

    monkeypatch.setattr(endpoints, "company_today", lambda *_: date(2026, 7, 20))
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_admin] = lambda: admin
    app.dependency_overrides[get_current_employee] = lambda: employee

    @app.exception_handler(ApiError)
    async def error_handler(_request, exc):
        return error_response(exc.code, exc.message, exc.status_code)

    second = Employee(
        company_id=employee.company_id,
        name="Second Employee",
        email="second@example.com",
        employee_code="D2",
        timezone="UTC",
    )
    db.add(second)
    db.flush()
    db.add(
        EmployeeWorkProfile(
            company_id=employee.company_id,
            employee_id=second.id,
            shift_start=time(9),
            shift_end=time(17),
            working_days=[0, 1, 2, 3, 4],
            weekly_off_days=[5, 6],
            required_daily_minutes=480,
            late_grace_minutes=15,
            salary_type="monthly",
            salary_amount=6000,
            salary_currency="EGP",
            break_rules=[],
        )
    )
    session(db, employee, device, date(2026, 7, 20))
    session(db, second, device, date(2026, 7, 20), 60)
    db.commit()
    with TestClient(app) as client:
        url = "/api/v1/employee-portal/deductions?start_date=2026-07-20&end_date=2026-07-20"
        response = client.get(url + f"&employee_id={second.id}")
        assert response.status_code == 200
        assert {r["employee_id"] for r in response.json()["data"]["rows"]} == {str(employee.id)}
        response = client.get("/api/v1/deductions?start_date=2026-07-20&end_date=2026-07-20")
        assert response.status_code == 200
        assert response.json()["data"]["count"] == 2
        payload = {
            "starts_on": "2026-07-19",
            "enabled": True,
            "brackets": [{"after_minutes": 30, "deduct_days": 0.5}],
        }
        assert client.post("/api/v1/deductions/policies", json=payload).status_code == 400
        payload["starts_on"] = "2026-07-21"
        assert client.post("/api/v1/deductions/policies", json=payload).status_code == 200
        assert len(company_policies(db, employee.company_id)) == 2
        admin.role = "team_owner"
        db.flush()
        assert client.get("/api/v1/deductions/policies").status_code == 403
        assert client.post("/api/v1/deductions/policies", json=payload).status_code == 403


def test_attendance_edit_updates_charge_instead_of_adding_one(context):
    db, employee, _, _, device, _ = context
    day = date(2026, 7, 20)
    session(db, employee, device, day, 60)
    before = period_deductions(
        db, company_id=employee.company_id, employees=[employee], start_date=day, end_date=day
    )
    assert before["total_days"] == 1
    work = db.scalar(select(WorkSession).where(WorkSession.employee_id == employee.id))
    work.started_at = datetime.combine(day, time(9, 30), tzinfo=UTC)
    work.active_seconds += 1800
    db.flush()
    after = period_deductions(
        db, company_id=employee.company_id, employees=[employee], start_date=day, end_date=day
    )
    assert after["count"] == 1
    assert after["total_days"] == 0.5
    assert after["rows"][0]["id"] == before["rows"][0]["id"]


def test_invalid_report_range(context):
    db, employee, *_ = context
    with pytest.raises(ApiError):
        period_deductions(
            db,
            company_id=employee.company_id,
            employees=[employee],
            start_date=date(2026, 1, 1),
            end_date=date(2026, 7, 1),
        )


def test_same_day_revision_wins_and_future_rule_waits(context):
    _, employee, admin, profile, _, policy = context
    replacement = LatenessDeductionPolicy(
        id=uuid4(),
        company_id=employee.company_id,
        created_by_admin_user_id=admin.id,
        starts_on=policy.starts_on,
        enabled=True,
        brackets=[{"after_minutes": 30, "deduct_days": 1, "note": "Updated rule"}],
        created_at=policy.created_at + timedelta(seconds=1),
    )
    future = LatenessDeductionPolicy(
        id=uuid4(),
        company_id=employee.company_id,
        created_by_admin_user_id=admin.id,
        starts_on=date(2026, 7, 21),
        enabled=True,
        brackets=[{"after_minutes": 30, "deduct_days": 2, "note": "Future rule"}],
        created_at=policy.created_at + timedelta(seconds=2),
    )
    rows = attendance_deductions(
        employee,
        profile,
        [attendance(employee, 1800), attendance(employee, 1800, date(2026, 7, 21))],
        [policy, future, replacement],
    )
    assert {r["date"]: r["deduct_days"] for r in rows} == {"2026-07-20": 1, "2026-07-21": 2}


def test_migration_upgrade_and_downgrade():
    import importlib.util
    from pathlib import Path

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import inspect

    path = (
        Path(__file__).parents[1]
        / "alembic/versions/20261128_000066_lateness_deduction_policies.py"
    )
    spec = importlib.util.spec_from_file_location("deductions_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = create_engine("sqlite+pysqlite:///:memory:")
    with engine.begin() as connection:
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
        assert "lateness_deduction_policies" in inspect(connection).get_table_names()
        assert {
            c["name"] for c in inspect(connection).get_columns("lateness_deduction_policies")
        } == {c.name for c in LatenessDeductionPolicy.__table__.columns}
        migration.downgrade()
        assert "lateness_deduction_policies" not in inspect(connection).get_table_names()
    engine.dispose()
