"""Every figure about hours and pay that the system shows, read through the real addresses and services.

``figures`` gives plain values that can be compared before and after the old tasks are removed. Names of
projects are left out, and the name of a removed task is read as "No task": those are the only two
differences that are allowed. Everything else has to be equal, value by value.
"""

import csv
import hashlib
import io
import json
from datetime import timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker

from app.core.security import create_jwt_token
from app.database.session import get_db
from app.domain.timekeeping.reporting_periods import reporting_month_bounds
from app.main import app
from app.models import DailyAttendance, Employee, PayrollRun
from app.services.activity_timeline import build_workday_timeline, build_workday_timelines
from app.services.attendance import calculate_daily_attendance, calculate_daily_attendance_bulk
from app.services.personal_cycle import personal_cycle

NO_TASK = "No task"
# The moment of reading, not a figure.
MOMENTS = {"server_now", "calculated_at", "generated_at", "server_time"}
LINKS = {"project_id", "project_name", "house_name"}


class Reader:
    def __init__(self, engine, world):
        self.world = world
        self.old = {str(task) for task, _ in world.old.tasks}
        self.names = set(world.old.task_names)
        self.engine = create_engine(engine.url, hide_parameters=True)
        self.session = sessionmaker(self.engine, autoflush=False, expire_on_commit=False)
        self.client = TestClient(app)
        self.admin = self._token(world.admin, "access", role="general_admin")

    def _token(self, subject, kind, **claims):
        token = create_jwt_token(
            subject=subject, company_id=self.world.company, token_type=kind,
            expires_delta=timedelta(minutes=60), extra_claims=claims,
        )  # fmt: skip
        return {"Authorization": f"Bearer {token}"}

    def person(self, person):
        return self._token(person.id, "employee_access")

    def ask(self, headers, path, method="GET", body=None, **query):
        def db():
            with self.session() as session:
                yield session

        before = app.dependency_overrides.copy()
        app.dependency_overrides[get_db] = db
        try:
            answer = self.client.request(
                method, f"/api/v1{path}", headers=headers, params=query, json=body
            )
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(before)
        assert answer.status_code == 200, (path, query, answer.status_code, answer.text[:600])
        kind = answer.headers["content-type"]
        if "spreadsheetml" in kind:
            book = load_workbook(io.BytesIO(answer.content), data_only=True)
            return {
                sheet.title: [[None if cell is None else str(cell) for cell in row] for row in sheet.values]
                for sheet in book
            }
        if "csv" in kind:
            return list(csv.reader(io.StringIO(answer.text)))
        if "json" not in kind:
            return answer.text.splitlines()
        return {key: value for key, value in answer.json().items() if key in ("data", "meta")}

    def plain(self, value):
        """Without the links to the old system. Nothing else is taken out."""
        if isinstance(value, dict):
            # A screenshot of an old task came without a name; one of no task says so.
            result = {"task_name": NO_TASK} if "task_id" in value else {}
            for key, item in value.items():
                if key in MOMENTS or key in LINKS:
                    continue
                if key == "task_id":
                    item = None if item in self.old else item
                elif key == "task_name":
                    item = NO_TASK if item in self.names or item is None else item
                result[key] = self.plain(item)
            return result
        if isinstance(value, (list, tuple)):
            return [self.plain(item) for item in value]
        if isinstance(value, str) and value in self.names:
            return NO_TASK
        return value


def freeze_previous_run(reader, month):
    """The pay run of last month is paid; this month's is still a draft."""
    reader.ask(reader.admin, "/payroll/sheet", month=month)
    with reader.session() as db:
        run = db.scalars(select(PayrollRun).where(PayrollRun.company_id == reader.world.company)).one()
        run.status = "paid"
        for entry in run.entries:
            entry.status = "paid"
        db.commit()


def months(world):
    this = reporting_month_bounds(world.days[-1])
    last = reporting_month_bounds(this[0] - timedelta(days=1))
    return [(f"{end:%Y-%m}", start, end) for start, end in (last, this)]


def _json(value):
    return json.loads(json.dumps(value, default=str))


def _attendance_row(row):
    skip = {"id", "created_at", "updated_at", "calculated_at"}
    return {c.key: getattr(row, c.key) for c in row.__table__.columns if c.key not in skip}


def figures(reader):
    """``{what it is: its value}``."""
    world, found = reader.world, {}
    first, final = world.days[0], world.days[-1]
    today = final + timedelta(days=1)
    span = {"start_date": first.isoformat(), "end_date": final.isoformat()}
    ask, admin = reader.ask, reader.admin

    # The services themselves, on every day of every person. ``now`` is fixed, so an open session does
    # not grow between the two readings.
    now = world.now
    days = [*world.days, today]
    with reader.session() as db:
        people = [db.get(Employee, person.id) for person in world.people]
        singles, recalculated = {}, {}
        for person in people:
            for day in days:
                key = f"{person.name} {day}"
                singles[key] = build_workday_timeline(
                    db, company_id=world.company, employee_id=person.id, timezone_name="Africa/Cairo",
                    target_date=day, now=now,
                )  # fmt: skip
                row, seen = calculate_daily_attendance(
                    db, employee=person, work_date=day, now=now, persist=False
                )
                recalculated[key] = [_attendance_row(row), seen]
        db.rollback()
    found["Activity timeline: totals of each day"] = {
        key: {name: item for name, item in day.items() if name != "intervals"}
        for key, day in singles.items()
    }
    found["Activity timeline: intervals shown"] = {key: day["intervals"] for key, day in singles.items()}
    found["Attendance: recalculated, day by day"] = recalculated
    with reader.session() as db:
        people = [db.get(Employee, person.id) for person in world.people]
        bulk = calculate_daily_attendance_bulk(
            db, company_id=world.company, now=now, persist=False,
            requests=[(person, day) for person in people for day in days],
        )  # fmt: skip
        found["Attendance: recalculated, all together"] = {
            f"{person} {day}": [_attendance_row(row), seen] for (person, day), (row, seen) in bulk.items()
        }
        lines = build_workday_timelines(
            db, company_id=world.company, now=now,
            requests=[(person.id, "Africa/Cairo", day) for person in people for day in days],
        )  # fmt: skip
        found["Activity timeline: all together"] = {str(key): value for key, value in lines.items()}
        found["Personal cycle"] = [
            personal_cycle(db, person, start) for person in people for _, start, _ in months(world)
        ]
        db.rollback()

    every = {person.id: str(person.id) for person in world.people}
    found["Timesheets"] = [
        *(ask(admin, "/timesheets/daily", day=day.isoformat()) for day in days[::3]),
        *(ask(admin, "/timesheets/weekly", week_start=day.isoformat()) for day in world.days[::7]),
        *(ask(admin, "/timesheets/monthly", month_start=start.isoformat()) for _, start, _ in months(world)),
        *(ask(admin, f"/timesheets/employee/{one}", **span) for one in every.values()),
        *(ask(admin, f"/teams/{team}/timesheets") for team in {person.team for person in world.people}),
    ]
    dates = {"date_from": first.isoformat(), "date_to": final.isoformat()}
    found["Reports"] = [
        ask(admin, "/reports/summary", **dates, include_employees=True),
        ask(admin, "/reports/employees", **dates),
        *(ask(admin, "/reports/summary", **dates, employee_id=one) for one in every.values()),
        *(ask(admin, f"/teams/{team}/reports") for team in {person.team for person in world.people}),
    ]
    found["Reports: exported file"] = ask(admin, "/reports/export.csv", **dates)
    found["Attendance pages"] = [
        *(ask(admin, "/attendance/daily", day=day.isoformat()) for day in days[::3]),
        *(ask(admin, f"/attendance/employee/{one}", **span) for one in every.values()),
    ]
    found["Attendance day views"] = [
        ask(admin, f"/attendance/employee/{one}/{day}") for one in every.values() for day in days[::3]
    ]
    found["Attendance timelines"] = [
        ask(admin, f"/attendance/timelines/employee/{person.id}", start_date=str(days[n]), end_date=str(days[n + 6]))
        for person in world.people
        for n in range(0, len(days) - 6, 7)
    ]  # fmt: skip
    found["Activity page"] = [
        ask(admin, "/activity/timeline", employee_id=one, day=str(day))
        for one in every.values()
        for day in days[::4]
    ]
    found["Dashboard work trend"] = [
        ask(admin, "/dashboard/work-trend", start_date=str(start), end_date=str(start + timedelta(days=30)))
        for start in (first, final - timedelta(days=30))
    ]
    found["Employee summary (own page)"] = [
        ask(reader.person(person), "/employee-portal/summary") for person in world.people
    ]
    found["Employee day view (own page)"] = [
        ask(reader.person(person), "/employee-portal/day", day=str(day))
        for person in world.people
        for day in days[::5]
    ]
    found["Employee monitoring (own page)"] = [
        ask(reader.person(person), "/employee-portal/monitoring", day=str(start))
        for person in world.people
        for _, start, _ in months(world)
    ]
    found["Tracker summary"] = [
        [ask(device, "/agent/summary"), ask(device, "/agent/time-summary/today")]
        for device in ({"Authorization": f"Bearer {person.token}"} for person in world.people)
    ]
    found["Sessions list"] = [
        ask(admin, "/sessions", page=page, page_size=200, **span) for page in range(1, 6)
    ]
    found["Screenshots list"] = [
        ask(admin, "/screenshots", day=str(day), page_size=100) for day in world.days[::5]
    ]
    found["Meetings"] = ask(admin, "/meetings", page_size=100)
    found["Time adjustments"] = ask(admin, "/time-adjustment-requests", page_size=100)
    found["Leave"] = [ask(admin, "/leave-requests", page_size=100), ask(admin, "/leave-requests/balances")]
    found["Cycle review"] = [
        ask(admin, "/cycle-review", start=str(start), end=str(end)) for _, start, end in months(world)
    ]
    found["Cycle review: exported file"] = ask(
        admin, "/cycle-review/export", "POST",
        {"start": str(first), "end": str(final), "employees": list(every.values())},
    )  # fmt: skip
    found["Deductions"] = [
        ask(admin, "/deductions", **span),
        *(ask(reader.person(one), "/employee-portal/deductions", **span) for one in world.people),
    ]
    (paid, *_), (draft, *_) = months(world)
    found["Payroll preview of each person"] = [
        *(ask(admin, f"/employees/{one}/payroll-preview", **span) for one in every.values()),
        *(ask(reader.person(one), "/employee-portal/payroll-preview", **span) for one in world.people),
    ]
    for label, month in (("paid", paid), ("draft", draft)):
        sheet = found[f"Pay run ({label})"] = ask(admin, "/payroll/sheet", month=month)
        found[f"Pay run ({label}): details"] = [
            ask(admin, f"/payroll/entries/{entry['id']}") for entry in sheet["data"]["entries"]
        ]
        found[f"Pay run ({label}): exported files"] = [
            ask(admin, "/payroll/export", month=month, format=kind) for kind in ("csv", "excel", "visa")
        ]
        found[f"Pay run ({label}): exceptions"] = ask(admin, "/payroll/exceptions", month=month)
    found["Pay run for other dates"] = ask(admin, "/payroll/sheet", month=draft, **{
        "start_date": str(first), "end_date": str(first + timedelta(days=30))})  # fmt: skip
    # Last, so that what the pages above have stored is in it.
    with reader.session() as db:
        found["Attendance: stored rows"] = [
            _attendance_row(row)
            for row in db.scalars(
                select(DailyAttendance)
                .where(DailyAttendance.company_id == world.company)
                .order_by(DailyAttendance.employee_id, DailyAttendance.work_date)
            )
        ]
        found["Overtime records"] = [
            tuple(row)
            for row in db.execute(
                text(
                    "SELECT work_date, recorded_extra_seconds, approved_seconds, status FROM overtime_records"
                    " WHERE company_id = :company ORDER BY id"
                ),
                {"company": world.company},
            )
        ]
    return {label: reader.plain(_json(value)) for label, value in found.items()}


# ---------- a table for people ----------


def _numbers(value, key=""):
    if isinstance(value, dict):
        for name, item in value.items():
            yield from _numbers(item, name)
    elif isinstance(value, list):
        for item in value:
            yield from _numbers(item, key)
    else:
        yield key, value


def told(value):
    """One line for a figure: how much is in it, its time and money added up, and a fingerprint that
    changes when anything in it does."""
    count = seconds = 0
    money = 0.0
    for key, item in _numbers(value):
        count += 1
        if isinstance(item, (int, float)) and not isinstance(item, bool):
            if key.endswith("_seconds"):
                seconds += item
            elif key in ("final_salary", "base_salary", "total_deductions"):
                money += item
    parts = [f"{count:,} values"]
    if seconds:
        parts.append(f"times add up to {seconds / 3600:,.2f} h")
    if money:
        parts.append(f"amounts add up to {money:,.2f}")
    mark = hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:10]
    return ", ".join(parts) + f" [{mark}]"


def headlines(found, world):
    """The totals of each person, as plain hours and money."""
    result = {}
    hours = {}
    for row in found["Attendance: stored rows"]:
        one = hours.setdefault(row["employee_id"], [0, 0, 0, 0])
        for place, key in enumerate(
            ("normal_worked_seconds", "total_payable_seconds", "idle_seconds", "deductible_late_seconds")
        ):
            one[place] += row[key]
    pay = {}
    for label in ("paid", "draft"):
        for entry in found[f"Pay run ({label})"]["data"]["entries"]:
            pay.setdefault(entry["employee_id"], []).append(f"{float(entry['final_salary']):,.2f}")
    for number, person in enumerate(world.people, 1):
        worked, payable, idle, late = (f"{one / 3600:,.3f}" for one in hours[str(person.id)])
        result[f"Person {number}: normal / payable / idle / late hours"] = " / ".join(
            (worked, payable, idle, late)
        )
        result[f"Person {number}: final pay, paid run / draft run"] = " / ".join(pay[str(person.id)])
    return result


def write_table(path: str | None, before, after, world):
    lines = ["| Figure | Before | After | Same? |", "|---|---|---|---|"]
    rows = [(one, headlines(before, world), headlines(after, world)) for one in headlines(before, world)]
    rows += [(label, {label: told(before[label])}, {label: told(after[label])}) for label in before]
    for label, old, new in rows:
        same = "yes" if old[label] == new[label] and before.get(label) == after.get(label) else "NO"
        lines.append(f"| {label} | {old[label]} | {new[label]} | {same} |")
    table = "\n".join(lines) + "\n"
    if path:
        Path(path).write_text(table, encoding="utf-8")
    return table


def differences(before, after, at=""):
    """Where two values differ, so that a failure says what changed instead of only that it did."""
    if type(before) is not type(after):
        return [f"{at}: {before!r} -> {after!r}"]
    if isinstance(before, dict):
        return [
            line
            for key in sorted({*before, *after}, key=str)
            for line in differences(before.get(key, "(missing)"), after.get(key, "(missing)"), f"{at}/{key}")
        ]
    if isinstance(before, list):
        if len(before) != len(after):
            return [f"{at}: {len(before)} items -> {len(after)}"]
        return [
            line for n, pair in enumerate(zip(before, after)) for line in differences(*pair, f"{at}[{n}]")
        ]
    return [] if before == after else [f"{at}: {before!r} -> {after!r}"]
