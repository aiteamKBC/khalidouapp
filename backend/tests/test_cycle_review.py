from datetime import UTC, date, datetime, time, timedelta
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest
from openpyxl import load_workbook
from sqlalchemy import event, select
from test_payroll_stale_batch import PERIOD_FIRST, PERIOD_LAST, _seed

from app.api.v1.cycle_review import CycleExport, download_cycle, get_cycle
from app.api.v1.screenshots import list_screenshots
from app.core.exceptions import ApiError
from app.domain.timekeeping.cycle_review import review_day, summarize
from app.models import (
    AuditLog,
    DailyAttendance,
    Device,
    Employee,
    EmployeeWorkProfile,
    LatenessDeductionPolicy,
    PayrollEntry,
    PayrollRun,
    Screenshot,
    WorkSession,
)
from app.services import activity_timeline, cycle_review
from app.services.attendance import calculate_daily_attendance
from app.services.cycle_review import cycle_page
from app.services.cycle_workbook import export_cycle
from app.services.payroll import refresh_run_entries


def project(minutes, off=False, **changes):
    day = date(2026, 8, 7)
    start = datetime.combine(day, time(9), UTC)
    schedule = dict(
        timezone="UTC",
        scheduled_day=not off,
        flexible=False,
        start_at=None if off else start,
        end_at=None if off else start + timedelta(hours=8),
    )
    fields = dict(
        calculation_sources={"worked_seconds": 7200},
        issues=[],
        status="present",
        actual_first_activity_at=start + timedelta(minutes=minutes),
        actual_last_activity_at=None,
        actual_sign_out_at=start + timedelta(hours=9),
        raw_late_seconds=minutes * 60,
        deductible_late_seconds=max(0, minutes - 15) * 60,
        normal_worked_seconds=3600,
        pre_shift_extra_seconds=600,
        post_shift_extra_seconds=3000,
        early_leave_seconds=0,
        total_payable_seconds=7200,
        approved_manual_seconds=0,
        pending_manual_seconds=0,
        idle_seconds=0,
        paid_break_seconds=0,
        unpaid_break_seconds=0,
        recorded_overtime_seconds=3600,
        approved_overtime_seconds=0,
    )
    return review_day(
        day,
        schedule,
        SimpleNamespace(**(fields | changes)),
        today=day + timedelta(days=1),
        leave=None,
        grace_minutes=15,
        has_session=True,
    )


def test_fixed_friday_and_rest_days_do_not_double_count():
    days = [project(0), project(15), project(35), project(0, off=True)]
    assert [d["status"] for d in days] == ["on_time", "grace", "late", "rest_work"]
    totals = summarize(days)["totals"]
    assert (totals["late_days"], totals["raw"], totals["late"]) == (1, 3000, 1200)
    assert totals["punctuality"] == 66.7
    assert (totals["before"], totals["after"], totals["extra"], totals["rest_days"]) == (
        1800,
        9000,
        10800,
        1,
    )
    assert project(0, True, calculation_sources={"worked_seconds": 0})["status"] == "off"
    assert summarize([days[-1]])["totals"]["punctuality"] is None


def test_real_batch_scoped_read_only_and_workbook():
    factory, company, admin = _seed()
    with factory() as db:
        employee = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        employee.name = "=2+2"
        db.commit()
        statements = []
        event.listen(
            db.get_bind(), "before_cursor_execute", lambda c, cu, sql, *a: statements.append(sql)
        )
        page = cycle_page(db, admin, PERIOD_FIRST, PERIOD_LAST)
        assert len(page["rows"]) == 3
        assert len(statements) < 85
        assert all(s.lstrip().upper().startswith(("SELECT", "WITH")) for s in statements)
        row = next(r for r in page["rows"] if r["id"] == str(employee.id))
        assert len(row["days"]) == 31
        assert row["days"][23]["status"] == "leave"
        assert row["days"][27]["status"] == "off"
        assert row["days"][26]["status"] == "absent"
        assert row["totals"]["paid_leave"] == 2
        assert row["totals"]["expected"] == 22 * 8 * 3600
        assert "salary" not in str(page)
        assert not db.dirty and not db.new
        assert db.scalar(select(DailyAttendance)) is None and db.scalar(select(PayrollRun)) is None
        data = export_cycle(db, admin, PERIOD_FIRST, PERIOD_LAST, [employee.id])
        book = load_workbook(BytesIO(data))
        assert book.sheetnames == ["Summary", "Daily Details", "Exceptions"]
        assert book["Summary"]["A2"].data_type == "s" and book["Daily Details"].max_row == 32
        assert book["Summary"][1][-1].value == "2026-08-31"
        assert book["Summary"][2][-4].value == "Off"
        assert book["Summary"][2][-5].fill.fgColor.rgb.endswith("FFDCE4")
        assert not any("salary_amount" in sql or "bank_account_number" in sql for sql in statements)
        with pytest.raises(ApiError):
            export_cycle(db, admin, PERIOD_FIRST, PERIOD_LAST, [uuid4()])
        assert cycle_page(db, admin, PERIOD_FIRST, PERIOD_LAST, selected=[uuid4()])["rows"] == []
        with pytest.raises(ApiError):
            cycle_page(db, admin, PERIOD_FIRST, PERIOD_LAST + timedelta(days=45))
        admin.company_id = uuid4()
        assert cycle_page(db, admin, PERIOD_FIRST, PERIOD_LAST)["rows"] == []


def test_authorizations_and_bounded_captures():
    factory, company, admin = _seed()
    with factory() as db:
        admin = db.merge(admin)
        device = db.scalar(select(Device))
        start = datetime(2026, 8, 2, 17, tzinfo=UTC)
        for delta in (-1, 0, 60, 3600):
            db.add(
                Screenshot(
                    company_id=company.id,
                    employee_id=device.employee_id,
                    device_id=device.id,
                    captured_at=start + timedelta(seconds=delta),
                    mime_type="image/png",
                    storage_path="fixture",
                    file_size=1,
                    checksum=str(delta),
                    width=1,
                    height=1,
                )
            )
        db.commit()
        args = dict(
            db=db,
            current_admin=admin,
            employee_id=device.employee_id,
            page=1,
            page_size=8,
            captured_from=start,
            captured_until=start + timedelta(hours=1),
        )
        assert list_screenshots(**args)["meta"]["total"] == 2
        with pytest.raises(ApiError):
            list_screenshots(**(args | {"captured_until": start + timedelta(days=2)}))
        admin.data_scope = "assigned_teams"
        assert cycle_page(db, admin, PERIOD_FIRST, PERIOD_LAST)["rows"] == []
        with pytest.raises(ApiError):
            list_screenshots(**args)
        admin.role = "team_owner"
        with pytest.raises(ApiError):
            get_cycle(admin, db, PERIOD_FIRST, PERIOD_LAST)
        with pytest.raises(ApiError):
            download_cycle(
                admin,
                db,
                CycleExport(start=PERIOD_FIRST, end=PERIOD_LAST, employees=[device.employee_id]),
            )


def test_personal_cycle_is_private_scoped_and_matches_the_admin_days():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.api.v1.employee_portal import router
    from app.api.deps import get_current_employee
    from app.database.session import get_db
    from app.models import TerminalEvent, TerminalRoster
    from app.services.personal_cycle import personal_cycle

    factory, company, admin = _seed()
    with factory() as db:
        a, b, _ = db.scalars(select(Employee).order_by(Employee.employee_code)).all()
        roster = TerminalRoster(
            company_id=company.id,
            issued_by=admin.id,
            grant_digest="fixture",
            expires_at=datetime.now(UTC),
        )
        other = TerminalRoster(
            company_id=uuid4(),
            issued_by=admin.id,
            grant_digest="other",
            expires_at=datetime.now(UTC),
        )
        db.add_all([roster, other])
        db.flush()
        for i, (owner, source, repeat) in enumerate(
            [
                (b, roster, False),
                (a, other, False),
                (a, roster, False),
                (a, roster, True),
                (a, roster, False),
            ]
        ):
            db.add(
                TerminalEvent(
                    roster_id=source.id,
                    number=str(i),
                    employee_id=owner.id,
                    occurred_at=datetime(2026, 12, 30, 9, i),
                    kind=0,
                    is_repeat=repeat,
                )
            )
        db.commit()
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = lambda: db
        app.dependency_overrides[get_current_employee] = lambda: a
        statements = []
        event.listen(
            db.get_bind(), "before_cursor_execute", lambda c, cu, sql, *args: statements.append(sql)
        )
        with TestClient(app) as client:
            response = client.get(
                "/employee-portal/monitoring",
                params={"day": "2026-12-30", "employee_id": str(b.id), "details": "true"},
            )
            assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
            info = response.json()["data"]
            assert set(info) == {"start", "end", "days", "totals", "review", "deduction_amounts"}
            assert (info["start"], info["end"]) == ("2026-12-26", "2027-01-25")
            assert len(info["days"]) == 31
            assert info["days"][4]["first_punch"] == "2026-12-30T09:02:00"
            assert info["days"][4]["punch_count"] == 2
            assert not any(
                word in str(info)
                for word in (
                    "payroll_run",
                    "salary",
                    "comparison",
                    "teams",
                    "job",
                    "calculation_snapshot",
                    str(a.id),
                    str(b.id),
                )
            )
            assert sum("terminal_events" in q for q in statements) == 1 and len(statements) < 40
            assert not any("salary_amount" in q for q in statements)
            assert info["review"] == sorted({item for d in info["days"] for item in d["review"]})
            assert not db.new and not db.dirty
            assert client.get("/employee-portal/monitoring?day=bad").status_code == 422
            app.dependency_overrides[get_current_employee] = lambda: b
            own = client.get("/employee-portal/monitoring?day=2026-12-30").json()["data"]
            assert own["days"][4]["punch_count"] == 1
            assert set(own) == {"start", "end", "days", "totals"}
            assert "deductions" not in own["totals"] and all("review" not in d for d in own["days"])
            assert own["days"][4]["first_punch"] == "2026-12-30T09:00:00"
        earlier = personal_cycle(db, a, date(2026, 8, 25), details=True)
        row = cycle_page(db, admin, date(2026, 7, 26), date(2026, 8, 25), selected=[a.id])["rows"][
            0
        ]
        assert earlier["totals"] == row["totals"]
        assert earlier["totals"]["paid_leave"] == 2
        for day, source in zip(earlier["days"], row["days"], strict=True):
            assert day["first_punch"] is None
            assert day["leave"] == ("paid" if source.get("leave") else None)
            for key in ("date", "status", "first", "checkout", "raw", "late", "worked"):
                assert day.get(key) == source.get(key)


def test_review_reuses_only_unchanged_completed_days(monkeypatch):
    from app.models import ActivityEvent

    factory, company, admin = _seed()
    with factory() as db:
        person = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        target = date(2026, 8, 3)

        class Frozen(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 8, 3, 20, tzinfo=UTC)

        monkeypatch.setattr(cycle_review, "datetime", Frozen)
        original = cycle_review.calculate_daily_attendance_bulk
        row = original(db, company_id=company.id, requests=[(person, target)], now=Frozen.now())[
            (person.id, target)
        ][0]
        row.calculated_at = datetime.now(UTC) + timedelta(minutes=1)
        db.commit()
        calls = []

        def observe(*args, **kw):
            calls.extend(kw["requests"])
            return original(*args, **kw)

        monkeypatch.setattr(cycle_review, "calculate_daily_attendance_bulk", observe)

        def run():
            calls.clear()
            cycle_page(db, admin, target, target, selected=[person.id])
            return len(calls)

        assert run() == 0
        row.calculation_sources = {**row.calculation_sources, "is_running": True}
        db.commit()
        assert run() == 1
        row.calculation_sources = {**row.calculation_sources, "is_running": False}
        db.commit()
        assert run() == 0
        session = db.scalar(
            select(WorkSession)
            .where(
                WorkSession.employee_id == person.id,
                WorkSession.started_at >= datetime(2026, 8, 3, tzinfo=UTC),
            )
            .order_by(WorkSession.started_at)
        )
        db.add(
            ActivityEvent(
                company_id=person.company_id,
                employee_id=person.id,
                session_id=session.id,
                device_id=session.device_id,
                event_timestamp=session.started_at + timedelta(minutes=1),
                event_type="heartbeat",
                idempotency_key="late",
                created_at=row.calculated_at + timedelta(seconds=2),
            )
        )
        db.commit()
        assert run() == 1
        assert not db.dirty


def test_new_hire_archive_and_unknowns_are_not_absences():
    factory, _, admin = _seed()
    with factory() as db:
        person = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        person.start_date = date(2026, 8, 23)
        person.status = "archived"
        person.last_working_day = date(2026, 8, 26)
        db.commit()
        row = cycle_page(db, admin, PERIOD_FIRST, PERIOD_LAST, selected=[person.id])["rows"][0]
        assert row["totals"]["scheduled"] == 4
        assert row["totals"]["absent"] == 2
        assert row["totals"]["paid_leave"] == 2
        assert sum(d["status"] == "outside" for d in row["days"]) == 27
        assert (
            cycle_page(db, admin, date(2026, 8, 27), PERIOD_LAST, selected=[person.id])["rows"]
            == []
        )
    day = project(0, status="absent", calculation_sources={"worked_seconds": 0})
    assert day["status"] == "unknown"
    result = summarize([day], {"absent": 1, "late": 0, "approved": 0, "payable": 7200})
    assert result["totals"]["absent"] == 0
    assert "Payroll mismatch: absence" in result["review"]


def test_sparse_timeline_matches_individual_days_without_loading_intervening_sessions(monkeypatch):
    factory, company, _ = _seed()
    with factory() as db:
        pid = db.scalar(select(Employee.id).where(Employee.employee_code == "E-0"))
        dates = [date(2026, 8, n) for n in (2, 17)]
        args = dict(company_id=company.id, now=datetime(2026, 9, 1, tzinfo=UTC))
        expected = {
            (pid, day): activity_timeline.build_workday_timeline(
                db, employee_id=pid, timezone_name="UTC", target_date=day, **args
            )
            for day in dates
        }
        observed = []
        original = activity_timeline.session_observation_bounds

        def observe(*args, **kwargs):
            observed.extend(s.started_at.date() for s in kwargs["sessions"])
            return original(*args, **kwargs)

        monkeypatch.setattr(activity_timeline, "session_observation_bounds", observe)
        result = activity_timeline.build_workday_timelines(
            db, requests=[(pid, "UTC", day) for day in dates], **args
        )
        assert sorted(observed) == dates
        assert result == expected


def test_replay_rebuilds_only_affected_day_without_writing(monkeypatch):
    factory, company, admin = _seed()
    with factory() as db:
        person = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        days = [date(2026, 8, n) for n in (3, 4)]
        rebuild = cycle_review.calculate_daily_attendance_bulk
        rows = rebuild(db, company_id=company.id, requests=[(person, day) for day in days])
        stamp = datetime.now(UTC)
        for row, _ in rows.values():
            row.calculated_at = stamp
        db.commit()
        rebuilt = []

        def capture(*args, **kwargs):
            assert kwargs["persist"] is False
            rebuilt.extend(kwargs["requests"])
            return rebuild(*args, **kwargs)

        monkeypatch.setattr(cycle_review, "calculate_daily_attendance_bulk", capture)
        cycle_page(db, admin, *days, selected=[person.id])
        assert not rebuilt
        sid = db.scalar(
            select(WorkSession.id).where(
                WorkSession.employee_id == person.id,
                WorkSession.started_at >= datetime.combine(days[0], time.min, UTC),
                WorkSession.started_at < datetime.combine(days[1], time.min, UTC),
            )
        )
        db.add(
            AuditLog(
                company_id=company.id,
                action="heartbeat_history_replayed",
                entity_type="work_session",
                entity_id=sid,
                created_at=stamp + timedelta(seconds=1),
            )
        )
        db.commit()
        cycle_page(db, admin, *days, selected=[person.id])
        assert rebuilt == [(person, days[0])]
        assert not db.new and not db.dirty


@pytest.mark.parametrize("legacy", [True, False])
def test_break_change_without_shift_change_matches_single_day_and_keeps_old_row(legacy):
    factory, company, admin = _seed()
    with factory() as db:
        person = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        day = date(2026, 8, 3)
        profile = db.scalar(
            select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == person.id)
        )
        previous, _ = calculate_daily_attendance(db, employee=person, work_date=day)
        db.commit()
        profile.break_rules = [
            {
                "name": "Lunch",
                "start_time": "13:00",
                "end_time": "13:55",
                "minutes": 55,
                "paid": True,
            }
        ]
        profile.updated_at = datetime.now(UTC) + timedelta(seconds=1)
        if legacy:
            previous.calculated_at = profile.updated_at + timedelta(seconds=1)
            previous.calculation_sources = {
                k: v
                for k, v in previous.calculation_sources.items()
                if k != "worked_paid_break_seconds"
            }
        db.commit()
        expected, _ = calculate_daily_attendance(db, employee=person, work_date=day, persist=False)
        assert expected.scheduled_start_at == previous.scheduled_start_at
        assert expected.scheduled_end_at == previous.scheduled_end_at
        assert expected.paid_break_seconds != previous.paid_break_seconds
        result = cycle_page(db, admin, day, day, selected=[person.id])["rows"][0]["days"][0]
        assert result["payable"] == expected.total_payable_seconds
        assert result["paid_break"] == expected.paid_break_seconds
        assert result["idle"] == expected.idle_seconds
        assert not db.dirty and not db.new


def test_cycle_deductions_are_scoped_frozen_and_exported_as_numbers():
    factory, company, admin = _seed()
    first, last = date(2026, 8, 9), date(2026, 8, 10)
    with factory() as db:
        person = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        policy = LatenessDeductionPolicy(
            company_id=company.id,
            created_by_admin_user_id=admin.id,
            starts_on=first,
            enabled=True,
            brackets=[
                {"after_minutes": 30, "deduct_days": "0.5", "note": "=Late arrival"},
                {"after_minutes": 45, "deduct_days": "1", "note": "Long delay"},
            ],
        )
        db.add(policy)
        db.commit()
        db.expunge_all()

        def read():
            result = cycle_page(db, admin, first, last, selected=[person.id])["rows"][0]
            assert "salary" not in str(result) and "calculation_snapshot" not in str(result)
            assert not db.dirty and not db.new
            return result

        row = read()
        assert row["totals"]["deductions"] == 1.5
        from app.services.personal_cycle import personal_cycle

        personal = personal_cycle(db, person, first, details=True)
        assert [
            d["deduction"]["amount"]
            for d in personal["days"]
            if first.isoformat() <= d["date"] <= last.isoformat()
        ] == [150, 300]
        assert "reason" not in str(personal) and "salary" not in str(personal)
        assert row["deduction_amounts"] == {"EGP": 450}
        assert [d["deduction"]["amount"] for d in row["days"]] == [150, 300]
        assert row["days"][0]["deduction"]["frozen"] is False
        assert db.scalar(select(PayrollRun)) is None
        book = load_workbook(BytesIO(export_cycle(db, admin, first, last, [person.id])))
        summary, daily = book["Summary"], book["Daily Details"]

        def field(sheet, title):
            return sheet.cell(2, next(c.column for c in sheet[1] if c.value == title))

        assert field(summary, "Deductions (days)").value == 1.5
        assert field(summary, "Deduction amount").value == 450
        assert field(daily, "Deduction amount").value == 150
        assert field(daily, "Deduction reason").data_type == "s"

        run = PayrollRun(
            company_id=company.id,
            month=PERIOD_FIRST,
            period_start=first,
            period_end=last,
            status="draft",
            created_by_admin_user_id=admin.id,
        )
        db.add(run)
        db.flush()
        entries = refresh_run_entries(db, run)
        saved = next(e for e in entries if e.employee_id == person.id)
        assert saved.total_deductions == 450
        run.status = "approved"
        db.commit()
        profile = db.scalar(
            select(EmployeeWorkProfile).where(EmployeeWorkProfile.employee_id == person.id)
        )
        profile.salary_amount = 18000
        db.commit()
        assert read()["deduction_amounts"] == {"EGP": 450}
        assert all(d["deduction"]["frozen"] for d in read()["days"])
        assert (
            db.scalar(select(PayrollEntry.total_deductions).where(PayrollEntry.id == saved.id))
            == 450
        )


def test_cycle_grace_and_frozen_zero_do_not_become_new_penalties():
    factory, company, admin = _seed()
    with factory() as db:
        person = db.scalar(select(Employee).where(Employee.employee_code == "E-0"))
        first, last = date(2026, 8, 4), date(2026, 8, 5)

        def read():
            return cycle_page(db, admin, first, last, selected=[person.id])["rows"][0]

        assert read()["totals"]["deductions"] == 0
        db.add(
            LatenessDeductionPolicy(
                company_id=company.id,
                created_by_admin_user_id=admin.id,
                starts_on=first,
                enabled=True,
                brackets=[{"after_minutes": 10, "deduct_days": "0.5", "note": "Late"}],
            )
        )
        db.commit()
        assert "deduction" not in read()["days"][0]
        assert read()["totals"]["deductions"] == 0.5
        run = PayrollRun(
            company_id=company.id,
            month=PERIOD_FIRST,
            period_start=last,
            period_end=last,
            status="paid",
            created_by_admin_user_id=admin.id,
        )
        db.add(run)
        db.flush()
        db.add(
            PayrollEntry(
                company_id=company.id,
                payroll_run_id=run.id,
                employee_id=person.id,
                calculation_snapshot={"automatic_lateness_deductions": []},
            )
        )
        db.commit()
        assert read()["deduction_amounts"] == {}
        assert read()["totals"]["deductions"] == 0
