"""Real row-lock contracts, invoked only by the guarded disposable PG harness."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import select

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_content import draft_body, instrument
from app.models import AuditLog
from test_hci_delivery import approved_synthetic_collection, source, campaign  # noqa: F401
from app.models.hci_delivery import HciAssignment


def test_postgres_parallel_objective_allocations_use_one_unseen_form(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    version = source(h, code="TEC", module="M1", technical_ids=list(range(1, 11)))
    campaigns = []
    for index in range(2):
        row, _ = campaign(h, version, request_key=f"parallel-form-{index}")
        campaigns.append(
            data(
                h.request(
                    "POST",
                    f"/campaigns/{row['id']}/activate",
                    json={"expected_revision": 1},
                )
            )
        )
    gate = Barrier(2)

    def allocate(row):
        gate.wait(timeout=10)
        return h.request(
            "POST",
            f"/campaigns/{row['id']}/assign",
            json={
                "expected_revision": row["revision"],
                "employee_ids": [str(h.employees["visible"].id)],
            },
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(allocate, row) for row in campaigns]
        outcomes = [future.result(timeout=20) for future in pending]
    assert sorted(outcomes) == [200, 409]
    with h.factory() as db:
        rows = db.scalars(
            select(HciAssignment).where(
                HciAssignment.employee_id == h.employees["visible"].id
            )
        ).all()
        assert len(rows) == 1


def test_postgres_parallel_profile_saves_accept_exactly_one_expected_revision(hci_api):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    gate = Barrier(2)
    employee_id = h.employees["visible"].id
    department = data(
        h.request(
            "POST", "/departments", json={"name": "Approved concurrency fixture"}
        ),
        201,
    )
    data(
        h.request(
            "PUT",
            f"/departments/{department['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["backend"],
                "approval_reference": "Fixture approval",
            },
        )
    )

    def save(level):
        gate.wait(timeout=10)
        response = h.request(
            "PUT",
            f"/employees/{employee_id}",
            json={
                "expected_revision": 0,
                "department_id": department["id"],
                "specialization": "backend",
                "seniority": level,
            },
        )
        return level, response.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.submit(save, "junior"), pool.submit(save, "senior")
        outcomes = [first.result(timeout=20), second.result(timeout=20)]
    assert sorted(status for _, status in outcomes) == [200, 409]
    final = data(h.request("GET", f"/employees/{employee_id}"))
    assert final["revision"] == 1
    assert final["seniority"] == next(
        level for level, status in outcomes if status == 200
    )
    with h.factory() as db:
        writes = db.scalars(
            select(AuditLog).where(
                AuditLog.company_id == h.company_id,
                AuditLog.action == "hci.profile.updated",
            )
        ).all()
        assert len(writes) == 1


def test_postgres_parallel_version_creation_serializes_the_instrument_sequence(hci_api):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    parent = instrument(h)
    gate = Barrier(2)

    def create(label):
        gate.wait(timeout=10)
        return data(
            h.request(
                "POST",
                f"/content/instruments/{parent['id']}/versions",
                json=draft_body(label),
            ),
            201,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = (
            pool.submit(create, "First source"),
            pool.submit(create, "Second source"),
        )
        versions = [first.result(timeout=20), second.result(timeout=20)]
    assert {version["sequence"] for version in versions} == {1, 2}
    assert len({version["id"] for version in versions}) == 2
    assert (
        len(data(h.request("GET", f"/content/instruments/{parent['id']}/versions")))
        == 2
    )


def test_postgres_department_archive_and_new_assignment_have_serializable_outcomes(
    hci_api,
):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    department = data(
        h.request("POST", "/departments", json={"name": "Concurrent department"}), 201
    )
    gate = Barrier(2)
    employee_id = h.employees["visible"].id

    def archive():
        gate.wait(timeout=10)
        return h.request(
            "PATCH",
            f"/departments/{department['id']}",
            json={
                "expected_revision": 1,
                "name": department["name"],
                "is_active": False,
            },
        ).status_code

    def assign():
        gate.wait(timeout=10)
        return h.request(
            "PUT",
            f"/employees/{employee_id}",
            json={
                "expected_revision": 0,
                "department_id": department["id"],
                "specialization": None,
                "seniority": None,
            },
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        archived, assigned = pool.submit(archive), pool.submit(assign)
        assert archived.result(timeout=20) == 200
        status = assigned.result(timeout=20)
    assert status in {200, 422}
    final = data(h.request("GET", f"/employees/{employee_id}"))
    assert final["department_id"] == (department["id"] if status == 200 else None)
    assert (
        data(h.request("GET", f"/departments/{department['id']}"))["is_active"] is False
    )
