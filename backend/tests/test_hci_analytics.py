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


@pytest.mark.parametrize(
    "sizes,valid_counts,expected_mean",
    [
        ([7, 14], [7, 14], 7),
        ([7, 14], [7, 7], 5.5),
        ([7, 6], [7, 6], None),
        ([7, 14], [7, 8], None),
        ([6, 6], [6, 6], None),
    ],
)
def test_organization_release_is_weighted_and_only_uses_fully_released_cells(
    hci_api, sizes, valid_counts, expected_mean
):
    from app.core.hci_private import unseal
    from app.models.hci_governance import HciReportRelease

    h = hci_api
    campaign, assignment, _me = assigned(h)
    campaign_id = UUID(campaign["id"])
    departments = [legacy_department(h, f"Report group {i}") for i in range(2)]
    with h.factory() as db:
        db.get(HciCampaign, campaign_id).status = "closed"
        original = db.get(HciAssignment, UUID(assignment["id"]))
        for group, size in enumerate(sizes):
            for index in range(size):
                if group == index == 0:
                    row = original
                else:
                    employee = Employee(
                        company_id=h.company_id,
                        name="Synthetic organizational report",
                        email=f"org-{uuid4()}@example.invalid",
                        employee_code=str(uuid4()),
                        status="active",
                    )
                    db.add(employee)
                    db.flush()
                    row = HciAssignment(
                        id=uuid4(),
                        company_id=h.company_id,
                        campaign_id=campaign_id,
                        employee_id=employee.id,
                        form_sha256="0" * 64,
                        question_sha256="0" * 64,
                        encrypted_form="unused",
                    )
                    db.add(row)
                row.department_snapshot_id = UUID(departments[group])
                row.status = "submitted"
                row.encrypted_result = seal(
                    {
                        "dimensions": {
                            "Orientation": {
                                "state": "complete"
                                if index < valid_counts[group]
                                else "insufficient_answers",
                                "score": (1 if group == 0 else 10)
                                if index < valid_counts[group]
                                else None,
                            }
                        }
                    },
                    h.company_id,
                    row.id,
                    "result",
                )
        db.commit()
    report = data(h.request("POST", f"/campaigns/{campaign_id}/report"), 201)
    assert len(report["groups"]) == 2
    summary = next(row for row in data(h.request("GET", "/reports")) if row["id"] == report["id"])
    assert summary["title"] == campaign["title"]
    assert summary["opens_at"] == report["opens_at"]
    assert summary["closes_at"] == report["closes_at"]
    if expected_mean is None:
        assert report.get("organization") is None
    else:
        summary = report["organization"]
        score = summary["dimensions"]["Orientation"]
        # 7 people at1 plus14 at10 yield7, not the unweighted department mean5.5.
        assert score["mean"] == expected_mean
        assert score["valid_n"] == sum(valid_counts)
        assert summary["cohort_n"] == sum(sizes)
        with h.factory() as db:
            report_id = UUID(report["id"])
            sealed = db.scalar(
                select(HciReportRelease.encrypted_cohorts).where(HciReportRelease.id == report_id)
            )
            retained = unseal(sealed, h.company_id, report_id, "report_cohorts")["groups"]
            assert any(len(group) == sum(sizes) for group in retained)
    assert "employee_id" not in str(report) and "encrypted_cohorts" not in report
    assert data(h.request("POST", f"/campaigns/{campaign_id}/report"), 201) == report
    assert h.request("GET", f"/reports/{report['id']}", actor="foreign").status_code == 404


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
                department_snapshot_id=db.get(
                    HciAssignment, UUID(assignment["id"])
                ).department_snapshot_id,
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
    assert report.get("organization") is None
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
    # A legacy campaign past its retention date stays hidden from reading, but
    # spec 013 removed automatic purge: maintenance no longer erases the release.
    assert h.request("GET", f"/reports/{report['id']}").status_code == 404
    assert "reports_purged" not in data(h.request("POST", "/maintenance"))
    from app.models.hci_governance import HciReportRelease

    with h.factory() as db:
        payload, cohorts = db.execute(
            select(HciReportRelease.encrypted_payload, HciReportRelease.encrypted_cohorts).where(
                HciReportRelease.id == UUID(report["id"])
            )
        ).one()
        assert payload is not None


def test_equal_invited_audience_cannot_hide_a_one_person_valid_dimension_difference(hci_api):
    h = hci_api
    _campaign, assignment, _me = assigned(h)
    with h.factory() as db:
        first = db.get(HciCampaign, UUID(_campaign["id"]))
        first.status = "closed"
        fields = {
            column.name: getattr(first, column.name)
            for column in HciCampaign.__table__.columns
            if column.name not in {"id", "created_at", "updated_at", "request_key"}
        }
        second = HciCampaign(**fields, request_key="same-cohort-different-valid-dimension")
        db.add(second)
        db.flush()
        second_id = second.id
        original = db.get(HciAssignment, UUID(assignment["id"]))
        for index in range(14):
            if index == 0:
                employee = h.employees["visible"]
            else:
                employee = Employee(
                    company_id=h.company_id,
                    name=f"Valid cohort fixture {index}",
                    email=f"valid-{uuid4()}@example.invalid",
                    employee_code=str(uuid4()),
                    status="active",
                )
                db.add(employee)
                db.flush()
            for campaign, valid in ((first, index < 7), (second, 1 <= index <= 7)):
                row = (
                    original
                    if index == 0 and campaign is first
                    else HciAssignment(
                        id=uuid4(),
                        company_id=h.company_id,
                        campaign_id=campaign.id,
                        department_snapshot_id=original.department_snapshot_id,
                        employee_id=employee.id,
                        form_sha256="0" * 64,
                        question_sha256="0" * 64,
                        encrypted_form="unused",
                    )
                )
                row.status = "submitted" if valid else "assigned"
                if valid:
                    row.encrypted_result = seal(
                        {"dimensions": {"Orientation": {"state": "complete", "score": index + 1}}},
                        h.company_id,
                        row.id,
                        "result",
                    )
                db.add(row)
        db.commit()
    first_report = data(h.request("POST", f"/campaigns/{first.id}/report"), 201)
    assert first_report["groups"][0]["dimensions"]["Orientation"]["valid_n"] == 7
    assert first_report["groups"][0]["dimensions"]["Orientation"]["missing_or_unscored_n"] == 7
    refused = h.request("POST", f"/campaigns/{second_id}/report")
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "HCI_REPORT_DIFFERENCING_RISK"


def legacy_department(h, name):
    from app.models.hci_foundation import HciDepartment

    with h.factory() as db:
        row = HciDepartment(
            company_id=h.company_id, name=name, normalized_name=name, is_active=True
        )
        db.add(row)
        db.commit()
        return str(row.id)
