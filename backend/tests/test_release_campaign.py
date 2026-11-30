import importlib.util
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

directory = Path(__file__).resolve().parents[2] / "scripts/operations"
sys.path.insert(0, str(directory))
spec = importlib.util.spec_from_file_location(
    "release_campaign_under_test", directory / "observe_release_campaign.py"
)
campaign = importlib.util.module_from_spec(spec)
spec.loader.exec_module(campaign)
sys.path.remove(str(directory))


@pytest.fixture()
def config():
    days = []
    for index in range(5):
        start = datetime(2026, 11, 30, tzinfo=UTC) + timedelta(days=index)
        days.append(
            {
                "target_date": start.date().isoformat(),
                "observe_from": start.isoformat(),
                "observe_until": (start + timedelta(hours=18)).isoformat(),
                "recheck_until": (start + timedelta(hours=42)).isoformat(),
            }
        )
    return {"days": days, "final_deadline": days[-1]["recheck_until"]}


def healthy(day):
    return {
        "status": "completed_passed",
        "final": True,
        "target_date": day["target_date"],
        "checked_at": day["observe_until"],
        "eligible_employees": 56,
        "complete_shifts_observed": 56,
        "api_database_ready": True,
        "invariants": {name: 0 for name in campaign.REQUIRED_INVARIANTS},
        "attendance_invariant_failures": [],
        "time_evidence_reviews": [],
    }


@pytest.mark.parametrize(
    "failure",
    [
        "one_day",
        "one_person",
        "zero_eligible",
        "unresolved_evidence",
        "database_down",
        "still_live",
        "missing_checks",
    ],
)
def test_five_day_campaign_cannot_pass_from_partial_or_unhealthy_evidence(config, failure):
    reports = {day["target_date"]: healthy(day) for day in config["days"]}
    last = reports[config["days"][-1]["target_date"]]
    if failure == "one_day":
        reports = {config["days"][0]["target_date"]: healthy(config["days"][0])}
    if failure == "one_person":
        last["complete_shifts_observed"] = 1
    if failure == "zero_eligible":
        last.update(eligible_employees=0, complete_shifts_observed=0)
    if failure == "unresolved_evidence":
        last["time_evidence_reviews"] = [{"count": 1}]
    if failure == "database_down":
        last["api_database_ready"] = False
    if failure == "still_live":
        last["final"] = False
    if failure == "missing_checks":
        last.pop("invariants")
    assert (
        campaign.campaign_status(config, reports, datetime.fromisoformat(config["final_deadline"]))
        == "completed_needs_review"
    )


def test_five_day_campaign_waits_for_settlement_and_requires_all_five_healthy_days(config):
    reports = {day["target_date"]: healthy(day) for day in config["days"]}
    deadline = datetime.fromisoformat(config["final_deadline"])
    assert (
        campaign.campaign_status(config, reports, deadline - timedelta(seconds=1))
        == "observing_campaign"
    )
    assert campaign.campaign_status(config, reports, deadline) == "completed_passed"


def test_campaign_collects_due_days_once_and_retries_failed_late_sync_observations(
    config, tmp_path, monkeypatch
):
    calls = []

    def collect(day, now):
        calls.append(day["target_date"])
        report = healthy(day)
        report.update(
            checked_at=now.isoformat(),
            status="completed_needs_review" if len(calls) == 1 else "completed_passed",
        )
        return report

    monkeypatch.setattr(campaign, "collect", collect)
    now = datetime.fromisoformat(config["days"][0]["observe_until"])
    first = campaign.observe_campaign(config, tmp_path, now)
    assert first["status"] == "attention_required"
    campaign.observe_campaign(config, tmp_path, now + timedelta(minutes=15))
    assert len(calls) == 1
    campaign.observe_campaign(config, tmp_path, now + timedelta(hours=1))
    assert len(calls) == 2
    campaign.observe_campaign(config, tmp_path, now + timedelta(hours=2))
    assert len(calls) == 2
    assert (tmp_path / config["days"][0]["target_date"] / "final.json").exists()


def test_campaign_rejects_duplicate_dates_and_unbounded_windows(config):
    config["days"][1] = config["days"][0].copy()
    with pytest.raises(ValueError, match="five distinct"):
        campaign.validate_campaign(config)
