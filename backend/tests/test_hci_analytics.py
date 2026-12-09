from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import assigned
from app.core.hci_private import seal
from app.domain.hci.analytics import aggregate, descriptive, differencing_safe
from app.models import Employee
from app.models.hci_delivery import HciAssignment, HciCampaign
from app.services.hci_delivery import now


def test_known_descriptives_and_missing_values_are_not_zero():
    values = [1, 2, 3, 4, 5, 6, 7]
    actual = descriptive(values)
    assert actual == {
        "suppressed": False,
        "valid_n": 7,
        "mean": 4,
        "median": 4,
        "standard_deviation": 2,
    }
    assert descriptive([0] * 6)["suppressed"]
    assert descriptive([0] * 7)["mean"] == 0
    rows = [{"dimensions": {"Hope": {"state": "complete", "score": n}}} for n in values]
    assert aggregate(rows)["dimensions"]["Hope"]["mean"] == 4
    assert aggregate(rows + [{}])["dimensions"]["Hope"]["suppressed"]
    assert aggregate(rows + [{}] * 7)["dimensions"]["Hope"]["missing_or_unscored_n"] == 7
    assert aggregate([{"dimensions": {"Hope": {"state": "awaiting_assessor", "score": None}}}] * 7)[
        "dimensions"
    ]["Hope"]["suppressed"]


def test_complementary_differencing_and_disjoint_cohorts():
    group = set(map(str, range(14)))
    assert differencing_safe([group], [group])
    assert not differencing_safe([group - {"1"}], [group])
    assert not differencing_safe([group], [group - {"1"}])
    assert differencing_safe([{"other"}], [group])
    assert differencing_safe([set(map(str, range(7)))], [group])


@pytest.fixture(autouse=True)
def collection(monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_collection_enabled", True)


def test_release_is_fixed_closed_bounded_private_and_company_scoped(hci_api):
    h = hci_api
    _campaign, assignment, _me = assigned(h)
    with h.factory() as db:
        campaign_id = db.scalar(
            select(HciAssignment.campaign_id).where(HciAssignment.id == UUID(assignment["id"]))
        )
    assert h.request("POST", f"/campaigns/{campaign_id}/report").status_code == 409
    with h.factory() as db:
        campaign = db.get(HciCampaign, campaign_id)
        campaign.status = "closed"
        template = db.get(Employee, h.employees["visible"].id)
        for n in range(7):
            identity = uuid4()
            employee = Employee(
                company_id=template.company_id,
                name=f"Aggregate fixture {n}",
                email=f"report-{identity}@example.invalid",
                employee_code=str(identity),
                status="active",
            )
            db.add(employee)
            db.flush()
            row = HciAssignment(
                id=identity,
                company_id=template.company_id,
                campaign_id=campaign_id,
                employee_id=employee.id,
                form_sha256="0" * 64,
                question_sha256="0" * 64,
                encrypted_form="unused",
                status="submitted",
                encrypted_result=seal(
                    {"dimensions": {"Orientation": {"state": "complete", "score": n + 1}}},
                    template.company_id,
                    identity,
                    "result",
                ),
            )
            db.add(row)
        original = db.get(HciAssignment, UUID(assignment["id"]))
        original.status = "submitted"
        original.encrypted_result = seal(
            {"dimensions": {"Orientation": {"state": "complete", "score": 8}}},
            original.company_id,
            original.id,
            "result",
        )
        db.commit()
    report = data(h.request("POST", f"/campaigns/{campaign_id}/report"), 201)
    assert report["groups"][0]["dimensions"]["Orientation"]["mean"] == 4.5
    assert "company_total" not in report
    assert "encrypted_cohorts" not in report
    assert "employee_id" not in str(report)
    assert h.request("GET", f"/reports/{report['id']}", actor="foreign").status_code == 404
    assert h.request("GET", "/reports", actor="hr").status_code == 403
    with h.factory() as db:
        original = db.get(HciAssignment, UUID(assignment["id"]))
        original.encrypted_result = seal(
            {"dimensions": {"Orientation": {"state": "complete", "score": 1}}},
            original.company_id,
            original.id,
            "result",
        )
        db.commit()
    assert data(h.request("POST", f"/campaigns/{campaign_id}/report"), 201) == report
    with h.factory() as db:
        db.get(HciCampaign, campaign_id).purge_after = now() - timedelta(seconds=1)
        db.commit()
    assert h.request("GET", f"/reports/{report['id']}").status_code == 404
    assert data(h.request("POST", "/maintenance"))["reports_purged"] == 1
    from app.models.hci_governance import HciReportRelease

    with h.factory() as db:
        payload, cohorts = db.execute(
            select(HciReportRelease.encrypted_payload, HciReportRelease.encrypted_cohorts).where(
                HciReportRelease.id == UUID(report["id"])
            )
        ).one()
        assert payload is cohorts is None
