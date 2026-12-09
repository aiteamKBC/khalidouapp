from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import approved_synthetic_collection, assigned  # noqa: F401
from app.domain.hci.recurrence import following_cycle
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import hci_recurring


def test_recurring_calendar_keeps_local_time_anchor_month_end_and_clock_change_safety():
    first = following_cycle(datetime(2027, 1, 31, 9, tzinfo=UTC), 1, "Europe/London")
    assert first == datetime(2027, 2, 28, 9, tzinfo=UTC)
    assert following_cycle(first, 1, "Europe/London", 31) == datetime(2027, 3, 31, 8, tzinfo=UTC)
    assert following_cycle(datetime(2024, 2, 29, 9, tzinfo=UTC), 12, "Europe/London") == datetime(
        2025, 2, 28, 9, tzinfo=UTC
    )
    with pytest.raises(ValueError):
        following_cycle(datetime(2026, 12, 28, 1, 30, tzinfo=UTC), 3, "Europe/London")


def test_explicit_recurrence_creates_exactly_one_new_cohort_cycle_and_can_be_stopped(
    hci_api, approved_synthetic_collection, monkeypatch
):
    h = hci_api
    campaign, original, me = assigned(h)
    recurring = data(
        h.request(
            "PUT",
            f"/campaigns/{campaign['id']}/recurrence",
            json={"expected_revision": campaign["revision"], "months": 3},
        )
    )
    due = datetime.fromisoformat(recurring["next_cycle_at"]) + timedelta(minutes=1)
    monkeypatch.setattr(hci_recurring, "now", lambda: due)
    first = data(h.request("POST", "/maintenance"))
    second = data(h.request("POST", "/maintenance"))
    assert first["recurrence"]["created"] == 1 and second["recurrence"]["created"] == 0
    with h.factory() as db:
        children = list(
            db.scalars(
                select(HciCampaign).where(HciCampaign.parent_campaign_id == UUID(campaign["id"]))
            )
        )
        assert len(children) == 1
        assert (
            db.scalar(
                select(func.count())
                .select_from(HciAssignment)
                .where(HciAssignment.campaign_id == children[0].id)
            )
            == 1
        )
        parent = db.get(HciCampaign, UUID(campaign["id"]))
        revision = parent.revision
    stopped = data(
        h.request(
            "PUT",
            f"/campaigns/{campaign['id']}/recurrence",
            json={"expected_revision": revision, "months": None},
        )
    )
    assert stopped["repeat_months"] is None and stopped["next_cycle_at"] is None


def test_retired_source_pauses_only_its_repeat_and_leaves_no_partial_child(
    hci_api, approved_synthetic_collection, monkeypatch
):
    h = hci_api
    campaign, original, me = assigned(h)
    recurring = data(
        h.request(
            "PUT",
            f"/campaigns/{campaign['id']}/recurrence",
            json={"expected_revision": campaign["revision"], "months": 3},
        )
    )
    version = data(h.request("GET", f"/content/versions/{campaign['version_id']}"))
    data(
        h.request(
            "POST",
            f"/content/versions/{campaign['version_id']}/actions/retire",
            json={"expected_revision": version["revision"]},
        )
    )
    monkeypatch.setattr(
        hci_recurring,
        "now",
        lambda: datetime.fromisoformat(recurring["next_cycle_at"]) + timedelta(minutes=1),
    )
    result = data(h.request("POST", "/maintenance"))
    assert result["recurrence"]["attention_required"] == 1
    with h.factory() as db:
        parent = db.get(HciCampaign, UUID(campaign["id"]))
        assert parent.repeat_months is None and parent.recurrence_error
        assert (
            db.scalar(
                select(func.count())
                .select_from(HciCampaign)
                .where(HciCampaign.parent_campaign_id == parent.id)
            )
            == 0
        )
