"""Observe an explicit five-workday release campaign without changing staff data."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from observe_release_shift import atomic_json, collect

REQUIRED_DAYS = 5
REQUIRED_INVARIANTS = {
    "end_before_start",
    "closed_live_status",
    "duplicate_open_devices",
    "impossible_closed_active_counter",
}


def validate_campaign(config: dict) -> None:
    days = config["days"]
    dates = [day["target_date"] for day in days]
    if len(days) != REQUIRED_DAYS or dates != sorted(set(dates)):
        raise ValueError("A campaign needs five distinct chronological working dates")
    deadline = datetime.fromisoformat(config["final_deadline"])
    if deadline.tzinfo is None:
        raise ValueError("Campaign times must include a timezone")
    for day in days:
        if date.fromisoformat(day["target_date"]).isoformat() != day["target_date"]:
            raise ValueError("Working dates must use canonical ISO dates")
        start, end, settle = [
            datetime.fromisoformat(day[key])
            for key in ("observe_from", "observe_until", "recheck_until")
        ]
        if (
            any(value.tzinfo is None for value in (start, end, settle))
            or not start < end <= settle <= deadline
        ):
            raise ValueError(
                "Observation and late-sync settlement windows must be bounded"
            )


def campaign_status(config: dict, reports: dict[str, dict], now: datetime) -> str:
    """Five complete, healthy days are required; one person/day is insufficient."""
    final = now >= datetime.fromisoformat(config["final_deadline"])
    completed = []
    attention = False
    for day in config["days"]:
        report = reports.get(day["target_date"], {})
        eligible = report.get("eligible_employees", 0)
        complete = report.get("complete_shifts_observed", 0)
        healthy = (
            report.get("status") == "completed_passed"
            and report.get("final") is True
            and eligible > 0
            and complete == eligible
            and report.get("api_database_ready") is True
            and REQUIRED_INVARIANTS <= set(report.get("invariants", {}))
            and not any(report.get("invariants", {}).values())
            and "attendance_invariant_failures" in report
            and "time_evidence_reviews" in report
            and not report.get("attendance_invariant_failures")
            and not report.get("time_evidence_reviews")
        )
        completed.append(healthy)
        attention |= report.get("status") in {
            "attention_required",
            "observation_error",
            "completed_needs_review",
        }
    if final:
        return "completed_passed" if all(completed) else "completed_needs_review"
    if attention:
        return "attention_required"
    return "observing_campaign" if reports else "waiting_for_first_shift"


def observe_campaign(config: dict, output: Path, now: datetime) -> dict:
    validate_campaign(config)
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    reports = {}
    for day in config["days"]:
        if now < datetime.fromisoformat(day["observe_from"]):
            continue
        directory = output / day["target_date"]
        directory.mkdir(mode=0o700, exist_ok=True)
        previous_file = directory / "latest.json"
        previous = (
            json.loads(previous_file.read_text(encoding="utf-8"))
            if previous_file.exists()
            else None
        )
        # Failed final observations may improve after delayed offline uploads.
        # Keep their original report and recheck hourly through the fixed window.
        cached_final = (
            previous
            and previous.get("final")
            and (
                previous.get("status") == "completed_passed"
                or now >= datetime.fromisoformat(day["recheck_until"])
                or now - datetime.fromisoformat(previous["checked_at"])
                < timedelta(hours=1)
            )
        )
        if cached_final:
            reports[day["target_date"]] = previous
            continue
        try:
            report = collect({**config, **day}, now)
        except Exception as error:
            # Never print a database exception that may contain connection data.
            report = {
                "status": "observation_error",
                "checked_at": now.isoformat(),
                "target_date": day["target_date"],
                "error_type": type(error).__name__,
                "final": False,
                "writes_employee_data": False,
            }
        atomic_json(previous_file, report)
        if report.get("final"):
            atomic_json(directory / "final.json", report)
        with (directory / "samples.jsonl").open("a", encoding="utf-8") as handle:
            handle.write(
                json.dumps(
                    {
                        key: value
                        for key, value in report.items()
                        if key != "shift_employees"
                    },
                    default=str,
                )
                + "\n"
            )
        reports[day["target_date"]] = report
    result = {
        "checked_at": now.isoformat(),
        "status": campaign_status(config, reports, now),
        "required_workdays": REQUIRED_DAYS,
        "final_deadline": config["final_deadline"],
        "writes_employee_data": False,
        "days": [
            {
                "target_date": day["target_date"],
                "status": reports.get(day["target_date"], {}).get(
                    "status", "not_started"
                ),
                "eligible_employees": reports.get(day["target_date"], {}).get(
                    "eligible_employees"
                ),
                "complete_shifts_observed": reports.get(day["target_date"], {}).get(
                    "complete_shifts_observed"
                ),
            }
            for day in config["days"]
        ],
    }
    atomic_json(output / "latest.json", result)
    if now >= datetime.fromisoformat(config["final_deadline"]):
        atomic_json(output / "final.json", result)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--stop-timer", default="")
    args = parser.parse_args()
    os.umask(0o077)
    config = json.loads(args.config.read_text(encoding="utf-8"))
    now = datetime.now(UTC)
    report = observe_campaign(config, args.output, now)
    if now >= datetime.fromisoformat(config["final_deadline"]) and args.stop_timer:
        if args.stop_timer != "khaliduo-release-observer.timer":
            raise ValueError("Only the release observer's own timer may be stopped")
        subprocess.run(
            ["systemctl", "disable", "--now", args.stop_timer],
            check=True,
            capture_output=True,
        )
    print(json.dumps(report))


if __name__ == "__main__":
    main()
