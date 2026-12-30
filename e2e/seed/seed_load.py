"""Isolated identities for k6: one employee/device/session per virtual user."""

import json
import os
import sys
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout

from sqlalchemy import insert, text
from sqlalchemy.engine import make_url

from app.core.config import settings
from app.core.security import create_device_token, hash_token
from app.database.session import get_sessionmaker
from app.models import (
    ActivityEvent, AdminUser, AuctionHouse, Company, Device, DeviceToken, Employee, Task,
    Team, TeamMember, TrackingSettings, WorkSession,
)
from app.services.work_profiles import get_or_create_work_profile


def bounded_integer(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError:
        raise SystemExit(f"{name} must be an integer") from None
    if not minimum <= value <= maximum:
        raise SystemExit(f"{name} must be between {minimum} and {maximum}")
    return value


def seed_history(db, *, company, employee, device, task, team, now, days, hours):
    """Synthetic relevant history, bounded by days/hours and 500-row insert batches."""
    zone = ZoneInfo("Africa/Cairo")
    midnight = datetime.combine(now.astimezone(zone).date(), time.min, tzinfo=zone).astimezone(UTC)
    hot_start = max(midnight, now - timedelta(hours=hours))
    total_rows = 0
    hot_session = None
    for age in range(days, -1, -1):
        start = hot_start if age == 0 else datetime.combine(
            now.astimezone(zone).date() - timedelta(days=age), time(8), tzinfo=zone,
        ).astimezone(UTC)
        end = now if age == 0 else start + timedelta(hours=hours)
        duration = max(0, int((end - start).total_seconds()))
        # One five-minute idle episode per hour. This exercises the
        # historical task-idle projection, instead of an all-active empty fixture.
        idle_seconds = sum(
            max(0, min(duration, hour + 2100) - (hour + 1800))
            for hour in range(0, duration, 3600)
        )
        session = WorkSession(
            company_id=company.id, employee_id=employee.id, device_id=device.id,
            team_id=team.id, task_id=task.id,
            timezone=zone.key, started_at=start, ended_at=None if age == 0 else end,
            status="active" if age == 0 else "ended", active_seconds=duration - idle_seconds,
            idle_seconds=idle_seconds,
        )
        db.add(session)
        db.flush()
        rows = []

        def append(kind, at, payload):
            nonlocal total_rows
            rows.append({
                "id": uuid4(), "company_id": company.id, "employee_id": employee.id,
                "device_id": device.id, "session_id": session.id,
                "event_type": kind, "event_timestamp": at,
                "payload": payload, "idempotency_key": str(uuid4()), "created_at": at,
            })
            total_rows += 1
            if len(rows) >= 500:
                db.execute(insert(ActivityEvent), rows)
                rows.clear()

        append("session_started", start, {"agent_version": "9.9.9"})
        for second in range(0, duration + 1, 10):
            idle = sum(
                max(0, min(second, hour + 2100) - (hour + 1800))
                for hour in range(0, second, 3600)
            )
            in_idle = 1800 <= second % 3600 < 2100
            if second % 3600 == 1800:
                append("idle_started", start + timedelta(seconds=second), {"active_seconds": second - idle, "idle_seconds": idle})
            elif second % 3600 == 2100:
                append("idle_ended", start + timedelta(seconds=second), {"active_seconds": second - idle, "idle_seconds": idle})
            append("heartbeat", start + timedelta(seconds=second), {
                "agent_version": "9.9.9", "active_seconds": second - idle, "idle_seconds": idle,
                "status": "idle" if in_idle else "active",
                "input_integrity": {"sensor": "windows_low_level_input", "sensor_available": True,
                    "observed_seconds": 10, "real_mouse_events": 8, "real_keyboard_events": 4,
                    "injected_mouse_events": 0, "injected_keyboard_events": 0},
                "state_snapshot": {"schema_version": 1, "session_id": str(session.id),
                    "manual_pause_active": False, "screen_locked": False, "system_sleeping": False},
                "sync_health": {"database_ready": True, "pending_events": 0,
                    "pending_screenshots": 0, "pending_sessions": 0, "retained_records": 0},
            })
        if age:
            append("session_ended", end, {"agent_version": "9.9.9"})
        elif 1800 <= duration % 3600 < 2100:
            append("idle_ended", now, {"active_seconds": duration - idle_seconds, "idle_seconds": idle_seconds})
        if rows:
            db.execute(insert(ActivityEvent), rows)
        if age == 0:
            hot_session = session
    day_end = datetime.combine(now.astimezone(zone).date() + timedelta(days=1), time.min, tzinfo=zone).astimezone(UTC)
    return hot_session, total_rows, int((now - hot_start).total_seconds()), day_end


def main():
    url = make_url(settings.database_url)
    ports = port_layout()
    if url.host != "127.0.0.1" or url.database != "khaliduo_e2e" or url.port != ports["db"]:
        raise SystemExit("Load seeding requires the isolated loopback E2E database")
    production = os.environ.get("KHALIDUO_LOAD_SCENARIO", "baseline") == "production"
    count = bounded_integer("KHALIDUO_LOAD_USERS", 67 if production else 20, 1, 100)
    days = bounded_integer("KHALIDUO_LOAD_HISTORY_DAYS", 1, 0, 14) if production else 0
    hours = bounded_integer("KHALIDUO_LOAD_HISTORY_HOURS", 8, 1, 8) if production else 0
    now = datetime.now(UTC)
    seeded_rows = 0
    users = []
    with get_sessionmaker()() as db:
        company = Company(name=f"Khaliduo load test {uuid4().hex}", status="active")
        db.add(company)
        db.flush()
        db.add(TrackingSettings(company_id=company.id, screenshot_enabled=False))
        if production:
            team = Team(company_id=company.id, name="Synthetic load team", status="active")
            db.add(team)
            db.flush()
            admin = AdminUser(company_id=company.id, name="Synthetic owner", email=f"{uuid4()}@example.com",
                              password_hash="unused", role="general_admin", status="active")
            db.add(admin)
            db.flush()
            house = AuctionHouse(company_id=company.id, name_en="Synthetic load house", everyone=True,
                                 status="active", created_by_admin_id=admin.id)
            db.add(house)
            db.flush()
        for index in range(count):
            employee = Employee(company_id=company.id, name=f"Load {index}", email=f"{uuid4()}@example.com",
                                employee_code=f"LOAD-{index}", timezone="Africa/Cairo", status="active")
            db.add(employee)
            db.flush()
            device = Device(company_id=company.id, employee_id=employee.id, device_name=f"Load device {index}",
                            installation_id=str(uuid4()), operating_system="Windows test", agent_version="9.9.9",
                            timezone="Africa/Cairo", status="active")
            db.add(device)
            db.flush()
            token = create_device_token(device_id=device.id, company_id=company.id, employee_id=employee.id)
            db.add(DeviceToken(company_id=company.id, device_id=device.id, token_hash=hash_token(token)))
            user = {"device_id": str(device.id), "token": token}
            if production:
                profile = get_or_create_work_profile(db, employee)
                # Every day is deliberately scheduled in this synthetic company;
                # production policy is never imported or modified.
                profile.working_days = list(range(7))
                profile.weekly_off_days = []
                task = Task(company_id=company.id, house_id=house.id,
                            assignee_employee_id=employee.id, name=f"Synthetic task {index}",
                            stage="working", status="active")
                db.add_all([task, TeamMember(team_id=team.id, employee_id=employee.id, status="active")])
                db.flush()
                session, rows, hot_seconds, day_end = seed_history(
                    db, company=company, employee=employee, device=device, task=task,
                    team=team, now=now, days=days, hours=hours,
                )
                seeded_rows += rows
                user.update(session_id=str(session.id), started_at=session.started_at.isoformat(),
                            active_seconds=session.active_seconds, idle_seconds=session.idle_seconds)
            users.append(user)
        db.commit()
        if production:
            # The guard above limits this to the disposable loopback database.
            # A just-loaded table can otherwise retain empty/small-table planner
            # statistics until autoanalyze happens during the measured workload.
            db.execute(text(
                "ANALYZE activity_events, work_sessions, employees, devices, "
                "device_tokens, employee_work_profiles, teams, team_members, auction_houses, tasks"
            ))
            db.commit()
        fixture = {
            "company_id": str(company.id), "api": f"http://127.0.0.1:{ports['api']}/api/v1", "users": users,
            "seeded_at": now.isoformat(), "scenario": "production" if production else "baseline",
            "profile": {"devices": count, "history_days": days, "history_hours": hours,
                        "history_rows": seeded_rows, "stats_prepared": production},
        }
        if production:
            fixture["profile"]["server_capacity"] = {
                "workers": int(os.environ.get("WEB_CONCURRENCY", "1")),
                "database_pool_size_per_worker": settings.database_pool_size,
                "database_max_overflow_per_worker": settings.database_max_overflow,
                "thread_pool_per_worker": settings.api_thread_pool_size,
                "ingestion_per_worker": settings.agent_ingestion_concurrency,
            }
            fixture.update(hot_day_ends_at=day_end.isoformat())
            fixture["profile"]["hot_day_seconds"] = hot_seconds
        Path(os.environ["KHALIDUO_LOAD_FIXTURE"]).write_text(json.dumps(fixture), encoding="utf-8")
    print(f"Created {count} disposable load-test identities; synthetic activity rows: {seeded_rows}")


if __name__ == "__main__":
    main()
