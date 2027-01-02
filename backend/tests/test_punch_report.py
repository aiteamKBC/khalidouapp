from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from sqlalchemy import event, select
from test_payroll_stale_batch import _seed
from app.core.exceptions import ApiError
from app.models import Employee, TerminalEvent, TerminalRoster
from app.services import punch_report as report


def test_office_report_uses_only_owned_evidence_and_schedule(monkeypatch):
    factory, company, admin = _seed()
    monkeypatch.setattr(report, "wall_now", lambda: datetime(2026, 12, 31, 19))
    start, end = date(2026, 12, 29), date(2026, 12, 31)
    with factory() as db:
        admin = db.merge(admin)
        a, b, _ = db.scalars(select(Employee).order_by(Employee.employee_code)).all()
        r, other = [
            TerminalRoster(
                company_id=c, issued_by=admin.id, grant_digest=str(c), expires_at=datetime.now(UTC)
            )
            for c in [company.id, uuid4()]
        ]
        db.add_all([r, other])
        db.flush()
        for i, (owner, source, when) in enumerate(
            [
                (a, r, "30 09:15:01"),
                (a, r, "30 09:15:03"),
                (a, r, "30 18:00:00"),
                (a, r, "30 15:05:00"),
                (a, r, "30 14:00:00"),
                (a, r, "31 09:15:00"),
                (b, r, "30 08:35:00"),
                (a, other, "30 08:00:00"),
                (None, r, "30 08:15:00"),
            ]
        ):
            db.add(
                TerminalEvent(
                    employee_id=owner.id if owner else None,
                    roster_id=source.id,
                    number=str(i),
                    kind=0,
                    is_repeat=i == 1,
                    occurred_at=datetime.fromisoformat("2026-12-" + when),
                )
            )
        db.commit()
        statements = []
        event.listen(
            db.get_bind(), "before_cursor_execute", lambda c, cu, sql, *args: statements.append(sql)
        )
        res = report.company_report(db, admin, start, end, 1, "", None)
        assert len(res["rows"]) == 3
        assert len(statements) < 14 and sum("terminal_events" in q for q in statements) == 1
        assert not any(
            t in " ".join(statements)
            for t in (
                "daily_attendance",
                "work_sessions",
                "activity_events",
                "salary_amount",
                "payroll_entries",
            )
        )
        row = res["rows"][0]
        assert row["totals"] == dict(
            days=2, taps=5, late_days=1, grace=1, on_time=0, missing=0, raw=1801, late=1
        )
        today, yesterday, before = row["days"]
        assert today["times"] == ["09:15:00"] and today["status"] == "Grace"
        assert yesterday["times"] == ["09:15:01", "14:00:00", "15:05:00", "18:00:00"]
        assert before["status"] == "No history"
        from app.services.cycle_review import cycle_page
        from app.services.personal_cycle import personal_cycle

        until = date(2027, 1, 25)
        plain = cycle_page(db, admin, start, until)
        statements.clear()
        combined = cycle_page(db, admin, start, until, arrivals=True)
        assert sum("terminal_events" in q for q in statements) == 1
        target = next(item for item in combined["rows"] if item["id"] == str(a.id))
        assert [d.get("arrival") for d in target["days"][:4]] == [before, yesterday, today, None]
        for item in combined["rows"]:
            for d in item["days"]:
                d.pop("arrival", None)
        assert combined == plain
        statements.clear()
        own = personal_cycle(db, a, end, details=True, arrivals=True)
        assert sum("terminal_events" in q for q in statements) == 1
        day = next(d for d in own["days"] if d["date"] == "2026-12-30")
        assert day["arrival"] == yesterday and day["punch_count"] == 4
        assert day["first_punch"] == "2026-12-30T09:15:01"
        assert "08:35:00" not in str(own) and "number" not in day["arrival"]
        for d in own["days"]:
            d.pop("arrival", None)
        assert own == personal_cycle(db, a, end, details=True)
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app.api.v1.employee_portal import router
        from app.api.deps import get_current_employee
        from app.database.session import get_db

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_current_employee] = lambda: a
        app.dependency_overrides[get_db] = lambda: db
        with TestClient(app) as client:
            response = client.get(
                "/employee-portal/fingerprints/report",
                params={
                    "start": start.isoformat(),
                    "end": end.isoformat(),
                    "employee_id": str(b.id),
                },
            )
            assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
            assert response.json()["data"] == {
                "rows": [{"days": row["days"], "totals": row["totals"]}],
                "more": False,
            }
        assert report.personal_report(db, a, start, end)["rows"] == [
            dict(days=row["days"], totals=row["totals"])
        ]
        assert (
            report.company_report(db, admin, start, end, 1, "E-1", None)["rows"][0]["totals"][
                "taps"
            ]
            == 1
        )
        assert report.company_report(db, admin, start, end, 1, "", uuid4())["rows"] == []
        assert (
            report.company_report(db, admin, end, end, 1, "", a.id)["rows"][0]["totals"]["taps"]
            == 1
        )
        for lo, hi in [(end, start), (date(2026, 1, 1), end), (end, date(2027, 1, 1))]:
            with pytest.raises(ApiError):
                report.personal_report(db, a, lo, hi)
        admin.data_scope = "assigned_teams"
        with pytest.raises(ApiError):
            cycle_page(db, admin, start, end, arrivals=True)
        with pytest.raises(ApiError):
            report.company_report(db, admin, start, end, 1, "", None)


def test_arrivals_are_not_penalties_for_leave_flexible_or_missing_days():
    from app.domain.timekeeping.punch_report import punch_day

    start = datetime(2026, 12, 31, 8, tzinfo=UTC)
    shift = {"start_at": start, "scheduled_day": True, "flexible": False}
    day = start.date()

    def grade(*, stamps=None, leave=None, linked=True, **changes):
        return punch_day(
            day,
            stamps if stamps is not None else [datetime(2026, 12, 31, 13)],
            shift | changes,
            15,
            leave,
            True,
            linked,
        )

    assert grade(stamps=[datetime(2026, 12, 31, 10)])["status"] == "On time"
    assert grade(stamps=[])["status"] == "No punch"
    assert grade(stamps=[], linked=False)["status"] == "No link"
    for observed in (
        grade(leave="annual"),
        grade(leave="unpaid"),
        grade(flexible=True),
        grade(scheduled_day=False),
        grade(stamps=[]),
    ):
        assert observed["raw"] is None and observed["late"] is None
