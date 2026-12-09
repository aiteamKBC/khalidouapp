from copy import deepcopy
from datetime import UTC, datetime, timedelta

import pytest

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import campaign, source
from app.domain.hci.planning import validate_template
from app.domain.hci.calendar import next_opening


def test_full_monthly_template_preserves_seven_source_codes():
    codes = ["JS", "PEOU", "PU", "TI", "OJ", "SS", "HRE"]
    validate_template("monthly_organisation", codes)
    with pytest.raises(ValueError):
        validate_template("monthly_organisation", ["JS", "EOB"])
    with pytest.raises(ValueError):
        validate_template("monthly_organisation", codes + ["JS"])


def test_configured_calendar_days_and_calendar_day_window():
    actual = next_opening(
        datetime(2026, 3, 1, tzinfo=UTC),
        "monthly_confidential",
        "Europe/London",
        development_day=25,
        completion_days=9,
    )
    assert actual["opens_at"] == "2026-03-25T09:00:00+00:00"
    # DST changes inside the nine calendar days, so this is not216 UTC hours.
    assert actual["closes_at"] == "2026-04-03T08:00:00+00:00"


def test_plan_idempotent_company_scope_and_atomic_launch(hci_api, monkeypatch):
    h = hci_api
    version = source(h)
    _unused, body = campaign(h, version)
    payload = {
        "title": "Fixture quarterly package",
        "kind": "quarterly_pco",
        "sessions": [{"title": "Orientation review", "assessments": [body]}],
        "request_key": "synthetic-plan-request",
    }
    plan = data(h.request("POST", "/assessment-plans", json=payload), 201)
    assert plan["session_count"] == 1
    assert plan["assessments"][0]["session_title"] == "Orientation review"
    assert plan["assessments"][0]["assessment_plan_id"] == plan["id"]
    assert data(h.request("POST", "/assessment-plans", json=payload), 201) == plan
    assert h.request("GET", f"/assessment-plans/{plan['id']}", actor="foreign").status_code == 404
    changed = deepcopy(payload)
    changed["title"] = "Different plan"
    assert h.request("POST", "/assessment-plans", json=changed).status_code == 409
    # An unavailable audience must leave the entire package draft.
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    assert (
        h.request(
            "POST",
            f"/assessment-plans/{plan['id']}/launch",
            json={"expected_revision": 1, "employee_ids": [str(h.employees["foreign"].id)]},
        ).status_code
        == 404
    )
    after = data(h.request("GET", f"/assessment-plans/{plan['id']}"))
    assert after["status"] == after["assessments"][0]["status"] == "draft"
    launched = data(
        h.request(
            "POST",
            f"/assessment-plans/{plan['id']}/launch",
            json={"expected_revision": 1, "employee_ids": [str(h.employees["visible"].id)]},
        )
    )
    assert launched["status"] == "active"
    assert launched["assessments"][0]["status"] == "active"
    launched = data(
        h.request(
            "PUT",
            f"/assessment-plans/{plan['id']}/recurrence",
            json={"expected_revision": launched["revision"], "enabled": True},
        )
    )
    assert launched["assessments"][0]["repeat_months"] == 3
    assert len(data(h.request("GET", f"/employees/{h.employees['visible'].id}/assignments"))) == 1
    assert (
        h.request(
            "POST",
            f"/campaigns/{plan['assessments'][0]['id']}/assign",
            json={
                "expected_revision": launched["assessments"][0]["revision"],
                "employee_ids": [str(h.employees["hidden"].id)],
            },
        ).status_code
        == 409
    )
    reused = data(
        h.request(
            "POST",
            f"/assessment-plans/{plan['id']}/copy",
            json={
                "title": "Reused quarterly template",
                "opens_at": (datetime.now(UTC) + timedelta(days=92)).isoformat(),
                "closes_at": (datetime.now(UTC) + timedelta(days=99)).isoformat(),
                "request_key": "reused-quarterly-plan",
            },
        ),
        201,
    )
    assert reused["status"] == "draft"
    assert reused["assessments"][0]["version_id"] == plan["assessments"][0]["version_id"]
    assert len(data(h.request("GET", f"/employees/{h.employees['visible'].id}/assignments"))) == 1
    closed = data(
        h.request(
            "POST",
            f"/assessment-plans/{plan['id']}/close",
            json={"expected_revision": launched["revision"]},
        )
    )
    assert closed["status"] == closed["assessments"][0]["status"] == "closed"


def test_calendar_rejects_unbounded_or_unzoned_requests(hci_api):
    h = hci_api
    assert (
        h.request(
            "GET", "/calendar?starts_at=2026-01-01T00:00:00&ends_at=2027-01-01T00:00:00"
        ).status_code
        == 422
    )
    assert (
        h.request(
            "GET", "/calendar?starts_at=2026-01-01T00:00:00Z&ends_at=2027-01-01T00:00:00Z"
        ).status_code
        == 422
    )
