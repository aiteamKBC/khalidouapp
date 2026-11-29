"""Observe one real release shift without writing attendance or tracking data.

Run from backend/ with its venv and PYTHONPATH. Reports belong in a private
directory. The optional timer is disabled after the fixed observation deadline.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import tempfile
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.request import urlopen
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select, text

from app.database.session import get_sessionmaker
from app.models import ActivityEvent, Employee, EmployeeWorkProfile, WorkSession
from app.services.agent_versions import parse_agent_version
from app.services.attendance import calculate_daily_attendance_bulk
from app.services.schedules import effective_schedules_for_employees


def atomic_json(path: Path, value: dict) -> None:
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, encoding="utf-8", delete=False) as handle:
        json.dump(value, handle, default=str, ensure_ascii=False, indent=2)
        temporary = Path(handle.name)
    temporary.chmod(0o600)
    os.replace(temporary, path)


def observation_status(*, final: bool, before_shift: bool, failures: bool,
                       eligible: int, complete: int) -> str:
    if final:
        return "completed_passed" if not failures and eligible > 0 and complete == eligible else "completed_needs_review"
    if failures:
        return "attention_required"
    return "waiting_for_shift" if before_shift else "observing_shift"


def collect(config: dict, now: datetime) -> dict:
    company = UUID(config["company_id"])
    target_day = date.fromisoformat(config["target_date"])
    release_at = datetime.fromisoformat(config["release_observed_at"])
    until = datetime.fromisoformat(config["observe_until"])
    excluded = [UUID(value) for value in config.get("excluded_devices", [])]
    final = now >= until
    report = {"checked_at": now.isoformat(), "target_date": str(target_day),
              "target_version": config["minimum_version"], "observe_until": until.isoformat(),
              "timezone": "Africa/Cairo", "writes_employee_data": False,
              "excluded_devices_count": len(excluded), "final": final}
    try:
        with urlopen("http://127.0.0.1:8100/api/v1/health/db", timeout=8) as response:
            report["api_database_ready"] = bool(json.load(response).get("success"))
    except Exception as error:
        report["api_database_ready"] = False
        report["health_error_type"] = type(error).__name__
    with get_sessionmaker()() as db:
        db.execute(text("SET TRANSACTION READ ONLY"))
        db.execute(text("SET LOCAL statement_timeout='20000ms'"))
        report["invariants"] = dict(db.execute(text("""select
          (select count(*) from work_sessions where company_id=:company and ended_at<started_at) as end_before_start,
          (select count(*) from work_sessions where company_id=:company and ended_at is not null
            and status in ('active','idle','sleeping','locked')) as closed_live_status,
          (select count(*) from (select device_id from work_sessions where company_id=:company and ended_at is null
            group by device_id having count(*)>1) x) as duplicate_open_devices,
          (select count(*) from work_sessions where company_id=:company and ended_at is not null
            and started_at>=:release and active_seconds>extract(epoch from ended_at-started_at)+5) as impossible_closed_active_counter
        """), {"company": company, "release": release_at}).mappings().one())
        report["recent_versions"] = [dict(row) for row in db.execute(text("""
          select agent_version,count(*) as devices from devices where company_id=:company and revoked_at is null
          and last_seen_at>=:recent group by agent_version order by agent_version
        """), {"company": company, "recent": now-timedelta(minutes=20)}).mappings()]
        employees = list(db.scalars(select(Employee).where(Employee.company_id == company, Employee.status == "active")))
        profiles = {row.employee_id: row for row in db.scalars(select(EmployeeWorkProfile).where(EmployeeWorkProfile.company_id == company))}
        employees = [employee for employee in employees if employee.id in profiles]
        schedules = effective_schedules_for_employees(db, employees, target_day, profiles=profiles)
        candidates = [employee for employee in employees if schedules[employee.id]["start_at"]
                      and schedules[employee.id]["end_at"] and schedules[employee.id]["start_at"] >= release_at]
        windows = [((ActivityEvent.employee_id == employee.id)
                    & (ActivityEvent.event_timestamp >= schedules[employee.id]["start_at"])
                    & (ActivityEvent.event_timestamp <= schedules[employee.id]["end_at"])) for employee in candidates]
        summaries = defaultdict(list)
        if windows:
            version_column = ActivityEvent.payload["agent_version"].as_string()
            rows = db.execute(select(ActivityEvent.employee_id,
                version_column.label("version"),
                func.min(ActivityEvent.event_timestamp).label("first"),
                func.max(ActivityEvent.event_timestamp).label("last"), func.count().label("heartbeats"))
                .join(WorkSession, WorkSession.id == ActivityEvent.session_id)
                .where(ActivityEvent.company_id == company, ActivityEvent.event_type == "heartbeat", or_(*windows),
                       WorkSession.device_id.not_in(excluded))
                .group_by(ActivityEvent.employee_id, version_column)).mappings()
            for row in rows:
                summaries[row["employee_id"]].append(dict(row))
        floor = parse_agent_version(config["minimum_version"])
        report["shift_employees"] = []
        qualified = []
        for employee in candidates:
            schedule = schedules[employee.id]
            evidence = summaries[employee.id]
            supported = [row for row in evidence if (parse_agent_version(row["version"]) or ()) >= floor]
            all_supported = bool(evidence) and len(supported) == len(evidence)
            first = min((row["first"] for row in supported), default=None)
            last = max((row["last"] for row in supported), default=None)
            complete = bool(final and all_supported and first and last
                            and first <= schedule["start_at"] + timedelta(minutes=20)
                            and last >= schedule["end_at"] - timedelta(minutes=20))
            item = {"employee_id": str(employee.id), "name": employee.name,
                    "shift_start": schedule["start_at"], "shift_end": schedule["end_at"],
                    "versions": {row["version"]: row["heartbeats"] for row in evidence},
                    "first_supported_heartbeat": first, "last_supported_heartbeat": last,
                    "complete_shift_observed": complete}
            report["shift_employees"].append(item)
            if complete:
                qualified.append(employee)
        report["eligible_employees"] = len(candidates)
        report["complete_shifts_observed"] = len(qualified)
        report["attendance_invariant_failures"] = []
        report["time_evidence_reviews"] = []
        if candidates:
            results = calculate_daily_attendance_bulk(db, company_id=company, profiles=profiles,
                requests=[(employee, target_day) for employee in candidates],
                existing_by_key={(employee.id, target_day): None for employee in candidates}, persist=False, now=now)
            report["attendance_days_recomputed"] = len(results)
            report["pending_overtime_seconds"] = 0
            report["attendance_summary"] = []
            for (employee_id, _), (row, timeline) in results.items():
                schedule = schedules[employee_id]
                shift_seconds = int((schedule["end_at"] - schedule["start_at"]).total_seconds())
                if (row.total_payable_seconds < 0 or row.approved_overtime_seconds < 0
                    or row.total_payable_seconds > shift_seconds + row.approved_overtime_seconds
                    or row.approved_overtime_seconds > row.recorded_overtime_seconds):
                    report["attendance_invariant_failures"].append(str(employee_id))
                report["pending_overtime_seconds"] += max(0, row.recorded_overtime_seconds-row.approved_overtime_seconds)
                if timeline.get("evidence_issue_count", 0):
                    report["time_evidence_reviews"].append({"employee_id": str(employee_id),
                        "count": timeline["evidence_issue_count"], "issues": timeline["evidence_issues"]})
                report["attendance_summary"].append({"employee_id": str(employee_id),
                    "normal_worked_seconds": row.normal_worked_seconds, "paid_break_seconds": row.paid_break_seconds,
                    "paid_lateness_seconds": (row.calculation_sources or {}).get("paid_late_allowance_seconds", 0),
                    "paid_saved_break_seconds": (row.calculation_sources or {}).get("approved_delayed_break_seconds", 0),
                    "deductible_late_seconds": row.deductible_late_seconds, "idle_seconds": row.idle_seconds,
                    "recorded_overtime_seconds": row.recorded_overtime_seconds,
                    "approved_overtime_seconds": row.approved_overtime_seconds,
                    "total_payable_seconds": row.total_payable_seconds,
                    "worked_seconds": timeline.get("worked_seconds"), "still_running": timeline.get("is_running")})
        start = min((schedules[employee.id]["start_at"] for employee in candidates), default=until)
        db.rollback()
    failures = (not report["api_database_ready"] or any(report["invariants"].values())
                or bool(report["attendance_invariant_failures"]) or bool(report["time_evidence_reviews"]))
    report["status"] = observation_status(final=final, before_shift=now < start, failures=failures,
        eligible=len(candidates), complete=len(qualified))
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--stop-timer", default="")
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    os.umask(0o077)
    args.output.mkdir(mode=0o700, parents=True, exist_ok=True)
    report = collect(config, datetime.now(UTC))
    atomic_json(args.output / "latest.json", report)
    sample = {key: value for key, value in report.items() if key != "shift_employees"}
    with (args.output / "samples.jsonl").open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(sample, default=str) + "\n")
    if report["final"]:
        atomic_json(args.output / "final.json", report)
        if args.stop_timer:
            if args.stop_timer != "khaliduo-release-observer.timer":
                raise ValueError("Only the observer's own timer may be stopped")
            subprocess.run(["systemctl", "disable", "--now", args.stop_timer], check=True, capture_output=True)
    print(json.dumps({key: report[key] for key in ["checked_at", "status", "target_date", "observe_until", "complete_shifts_observed"]}))


if __name__ == "__main__":
    main()
