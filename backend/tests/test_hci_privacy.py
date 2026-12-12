"""Identity-linked adaptation, explicit continuing-capture consent and care metadata."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import undefer

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import assigned, campaign, source
from app.core.config import settings
from app.core.hci_private import unseal
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services import hci_recurring


@pytest.fixture(autouse=True)
def confidential_fixture(monkeypatch):
    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)


ADAPTATION = {
    "privacy_mode": "confidential_identified",
    "privacy_adaptation_reference": "Synthetic owner-approved administration change",
    "administration_instructions": "Use the original response scale for the stated period. Answers are identity-linked and workplace screenshots may continue.",
    "governance_reference": "Synthetic access, consent and retention protocol",
}


def test_anonymous_source_adaptation_is_explicit_and_capture_consent_is_recorded(hci_api):
    h = hci_api
    version = source(h, code="JS", module="M4", classification="anonymous")
    c, a, me = assigned(h, version=version, **ADAPTATION)
    assert c["classification"] == "restricted" and c["source_classification"] == "anonymous"
    before = data(me("GET", "/" + a["id"]))
    assert (
        "linked to your employee profile" in before["privacy_notice"]
        and "screenshots continue while you answer" in before["privacy_notice"]
    )
    assert "items" not in before
    start = {"expected_revision": 1, "consent": True}
    rejected = me("POST", f"/{a['id']}/start", json=start)
    assert (
        rejected.status_code == 422
        and rejected.json()["error"]["code"] == "HCI_CAPTURE_NOTICE_REQUIRED"
    )
    started = data(me("POST", f"/{a['id']}/start", json={**start, "capture_notice_accepted": True}))
    assert started["capture_notice_accepted"] is True
    detail = data(me("GET", "/" + a["id"]))
    assert detail["instructions"] == ADAPTATION["administration_instructions"]
    assert (
        data(h.request("GET", f"/content/versions/{version['id']}"))["source"]["instructions"]
        == "Voluntary development only"
    )
    submitted = data(
        me(
            "POST",
            f"/{a['id']}/submit",
            json={
                "expected_revision": started["revision"],
                "answers": {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3},
            },
        )
    )
    assert submitted["status"] == "submitted"
    receipt = data(h.request("GET", f"/results/{a['id']}"))["privacy"]
    assert (
        receipt["capture_acknowledged_at"]
        and receipt["source_classification"] == "anonymous"
        and receipt["classification"] == "restricted"
    )
    assert (
        data(h.request("GET", f"/results/{a['id']}"))["result"]["dimensions"]["Orientation"][
            "score"
        ]
        == 7.3
    )
    assert h.request("GET", f"/results/{a['id']}", "hr").status_code == 403
    assert h.request("GET", f"/results/{a['id']}", "foreign").status_code == 404
    with h.factory() as db:
        row = db.get(HciAssignment, UUID(a["id"]))
        assert row.capture_notice_acknowledged_at is not None


@pytest.mark.parametrize("missing", ["privacy_adaptation_reference", "administration_instructions"])
@pytest.mark.parametrize("empty", ["", "  \n\t  "])
def test_original_anonymous_source_cannot_be_silently_relabelled(hci_api, missing, empty):
    h = hci_api
    version = source(h, code="EOB", module="M5", classification="anonymous")
    c, body = campaign(h, version)
    assert (
        h.request(
            "POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1}
        ).status_code
        == 409
    )
    invalid = {**body, **ADAPTATION, "request_key": "adapted-fixture", missing: empty}
    response = h.request("POST", "/campaigns", json=invalid)
    assert (
        response.status_code == 422
        and response.json()["error"]["code"] == "HCI_PRIVACY_ADAPTATION_REQUIRED"
    )


def test_legacy_privacy_is_not_retroactively_acknowledged_and_withdrawal_stays_available(hci_api):
    h = hci_api
    version = source(h, code="PSY", module="M2", classification="restricted")
    c, a, me = assigned(h, version=version, **ADAPTATION)
    with h.factory() as db:
        db.get(HciCampaign, UUID(c["id"])).privacy_notice = ""
        db.commit()
    assert data(me("GET", "/" + a["id"]))["collection_enabled"] is False
    response = me(
        "POST",
        f"/{a['id']}/start",
        json={"expected_revision": 1, "consent": True, "capture_notice_accepted": True},
    )
    assert (
        response.status_code == 409
        and response.json()["error"]["code"] == "HCI_PRIVACY_REVIEW_REQUIRED"
    )
    assert (
        data(me("POST", f"/{a['id']}/withdraw", json={"expected_revision": 1}))["status"]
        == "withdrawn"
    )


def test_wellbeing_support_is_present_before_voluntary_participation(hci_api):
    h = hci_api
    version = source(h, code="MWB", module="M2", classification="restricted")
    c, _ = campaign(h, version, **ADAPTATION)
    assert (
        h.request(
            "POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1}
        ).status_code
        == 409
    )
    c, a, me = assigned(
        h,
        version=version,
        **ADAPTATION,
        request_key="reviewed-care-fixture",
        care_protocol_reference="Synthetic reviewed care pathway",
        care_support_contact="Synthetic support contact: helpdesk@example.invalid",
    )
    detail = data(me("GET", "/" + a["id"]))
    assert detail["care_support_contact"] == "Synthetic support contact: helpdesk@example.invalid"
    assert detail["status"] == "assigned" and "items" not in detail


def test_paused_confidential_configuration_blocks_new_allocation_without_blocking_withdrawal(
    hci_api, monkeypatch
):
    h = hci_api
    version = source(h, code="PSY", module="M2", classification="restricted")
    c, a, me = assigned(h, version=version, **ADAPTATION)
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", False)
    assert (
        h.request(
            "POST",
            f"/campaigns/{c['id']}/assign",
            json={
                "expected_revision": c["revision"],
                "employee_ids": [str(h.employees["hidden"].id)],
            },
        ).status_code
        == 409
    )
    assert (
        data(me("POST", f"/{a['id']}/withdraw", json={"expected_revision": 1}))["status"]
        == "withdrawn"
    )


def test_adapted_monthly_cycle_keeps_day_ten_and_requires_fresh_consent(hci_api, monkeypatch):
    h = hci_api
    year = datetime.now(UTC).year + 1
    version = source(h, code="JS", module="M4", classification="anonymous")
    c, a, me = assigned(
        h,
        version=version,
        **ADAPTATION,
        opens_at=datetime(year, 1, 10, 9, tzinfo=UTC).isoformat(),
        closes_at=datetime(year, 1, 17, 9, tzinfo=UTC).isoformat(),
    )
    from app.domain.hci.catalog import default_catalog

    configuration = default_catalog()
    configuration["scheduling"]["monthly_organisation_day"] = 15
    catalog = data(
        h.request(
            "POST",
            "/configuration/versions",
            json={"label": "Synthetic new-cycle scheduling", "configuration": configuration},
        ),
        201,
    )
    data(
        h.request(
            "POST",
            f"/configuration/versions/{catalog['id']}/publish",
            json={
                "expected_revision": catalog["revision"],
                "approval_reference": "Synthetic settings change; existing cycles stay frozen",
            },
        )
    )
    recurring = data(
        h.request(
            "PUT",
            f"/campaigns/{c['id']}/recurrence",
            json={"expected_revision": c["revision"], "months": 1},
        )
    )
    assert recurring["next_cycle_at"].startswith(f"{year}-02-10T09:00")
    with h.factory() as db:
        db.get(HciAssignment, UUID(a["id"])).capture_notice_acknowledged_at = datetime(
            year, 1, 10, 9, tzinfo=UTC
        )
        db.commit()
    due = datetime.fromisoformat(recurring["next_cycle_at"]) + timedelta(minutes=1)
    monkeypatch.setattr(hci_recurring, "now", lambda: due)
    result = data(h.request("POST", "/maintenance"))
    assert result["recurrence"]["created"] == 1
    with h.factory() as db:
        child = db.scalar(
            select(HciCampaign).where(HciCampaign.parent_campaign_id == UUID(c["id"]))
        )
        assert child.classification == "restricted" and child.source_classification == "anonymous"
        assert (
            child.privacy_notice == c["privacy_notice"]
            and child.administration_instructions == ADAPTATION["administration_instructions"]
        )
        row = db.scalar(
            select(HciAssignment)
            .where(HciAssignment.campaign_id == child.id)
            .options(undefer(HciAssignment.encrypted_form))
        )
        assert row.capture_notice_acknowledged_at is None
        assert (
            unseal(row.encrypted_form, row.company_id, row.id, "form")["instructions"]
            == ADAPTATION["administration_instructions"]
        )


def test_recurrence_rejects_overlapping_monthly_windows_without_saving_a_repeat(hci_api):
    h = hci_api
    year = datetime.now(UTC).year + 1
    version = source(h, code="JS", module="M4", classification="anonymous")
    c, a, me = assigned(
        h,
        version=version,
        **ADAPTATION,
        opens_at=datetime(year, 1, 10, 9, tzinfo=UTC).isoformat(),
        closes_at=datetime(year, 2, 17, 9, tzinfo=UTC).isoformat(),
    )
    response = h.request(
        "PUT",
        f"/campaigns/{c['id']}/recurrence",
        json={"expected_revision": c["revision"], "months": 1},
    )
    assert response.status_code == 422 and response.json()["error"]["code"] == "HCI_CYCLE_OVERLAP"
    with h.factory() as db:
        parent = db.get(HciCampaign, UUID(c["id"]))
        assert parent.repeat_months is None and parent.next_cycle_at is None
