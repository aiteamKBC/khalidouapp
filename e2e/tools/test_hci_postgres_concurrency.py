"""Real row-lock contracts, invoked only by the guarded disposable PG harness."""

# Imported pytest fixtures are intentionally named again by test parameters.
# ruff: noqa: F811

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event
from datetime import UTC, datetime
import pytest
from pathlib import Path
import os
import subprocess
import sys
from uuid import UUID, uuid4

from sqlalchemy import select

from test_hci_foundation import data, hci_api, create_hr_team, add_hr_member  # noqa: F401
from test_hci_content import draft_body, instrument
from app.models import AuditLog
from test_hci_delivery import approved_synthetic_collection, source, campaign  # noqa: F401
from app.models.hci_delivery import HciAssignment
from sqlalchemy.orm import undefer
from app.models.hci_delivery import HciCampaign
from app.core.config import settings
from test_hci_delivery import assigned
from test_hci_privacy import ADAPTATION


def test_postgres_shared_hr_profile_serializes_stale_writers_without_shadow_rows(
    hci_api,
):
    from app.models import Employee
    from app.models.hci_profile import HciEmployeeProfile
    from sqlalchemy import func

    h = hci_api
    gate = Barrier(2)
    employee_id = h.employees["visible"].id

    def save(level):
        gate.wait(timeout=10)
        return h.client.patch(
            f"/api/v1/employees/{employee_id}/professional-profile",
            headers=h.headers["owner"],
            json={"expected_revision": 0, "seniority": level},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        writes = [pool.submit(save, level) for level in ("senior", "lead")]
        responses = [write.result(timeout=20) for write in writes]
    assert sorted(response.status_code for response in responses) == [200, 409]
    accepted = next(
        response.json()["data"] for response in responses if response.status_code == 200
    )
    profile = data(h.request("GET", f"/employees/{employee_id}"))
    assert profile["seniority"] == accepted["seniority"] and profile["revision"] == 1
    with h.factory() as db:
        assert db.get(Employee, employee_id).professional_revision == 1
        assert (
            db.scalar(
                select(func.count())
                .select_from(HciEmployeeProfile)
                .where(
                    HciEmployeeProfile.company_id == h.company_id,
                )
            )
            == 0
        )


def test_postgres_shared_profile_migration_preserves_explicit_values_and_hr_membership(
    hci_api,
):
    from sqlalchemy import text
    from app.models import Employee
    from app.models.hci_profile import HciEmployeeProfile
    from app.models.hci_foundation import HciDepartment

    h = hci_api
    employee_id = h.employees["visible"].id
    before = data(h.request("GET", f"/employees/{employee_id}"))
    with h.factory() as db:
        legacy = HciDepartment(
            company_id=h.company_id,
            name="Legacy independent department",
            normalized_name="legacy-migration",
        )
        db.add(legacy)
        db.flush()
        db.add(
            HciEmployeeProfile(
                company_id=h.company_id,
                employee_id=employee_id,
                department_id=legacy.id,
                updated_by_admin_user_id=h.admins["owner"].id,
            )
        )
        db.commit()
        legacy_id = legacy.id
    root = Path(__file__).resolve().parents[2]
    env = {
        **os.environ,
        "DATABASE_URL": h.engine.url.render_as_string(hide_password=False),
        "APP_ENV": "testing",
    }

    def migrate(operation, revision):
        subprocess.run(
            [
                sys.executable,
                "-m",
                "alembic",
                "-c",
                str(root / "e2e/.runtime/alembic.ini"),
                operation,
                revision,
            ],
            cwd=root / "e2e/.runtime",
            env=env,
            check=True,
            timeout=30,
        )

    migrate("downgrade", "20261209_000073")
    try:
        # Populate the previous schema as a real pre-upgrade installation would.
        with h.engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE hci_employee_profiles SET specialization='legacy-track', seniority='lead', stack='Preserved stack', revision=7 WHERE employee_id=:employee"
                ),
                {"employee": employee_id},
            )
    finally:
        migrate("upgrade", "head")
    current = data(h.request("GET", f"/employees/{employee_id}"))
    assert (
        current["specialization"] == "legacy-track" and current["seniority"] == "lead"
    )
    assert current["stack"] == "Preserved stack" and current["revision"] == 7
    assert current["department_id"] == before["department_id"]  # actual HR membership
    assert (
        current["job_title"] == before["job_title"]
        and current["employee_code"] == before["employee_code"]
    )
    with h.factory() as db:
        assert db.get(Employee, employee_id).primary_team_id is None
        assert db.get(HciDepartment, legacy_id).source_team_id is None
        assert (
            db.scalar(
                select(HciEmployeeProfile).where(
                    HciEmployeeProfile.employee_id == employee_id
                )
            ).department_id
            == legacy_id
        )


@pytest.mark.parametrize("operation", ["catalog", "profile"])
def test_postgres_hci_mutex_does_not_block_new_tracking_foreign_keys(
    hci_api, monkeypatch, operation
):
    from app.models import Device, WorkSession
    from app.domain.hci.catalog import default_catalog
    from app.services import hci_governance, employee_profiles

    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    employee_id = h.employees["visible"].id
    with h.factory() as db:
        device = Device(
            company_id=h.company_id,
            employee_id=employee_id,
            device_name="Concurrent tracking fixture",
            installation_id=str(uuid4()),
            operating_system="Synthetic",
            agent_version="test",
        )
        db.add(device)
        db.commit()
        device_id = device.id
    entered, release = Event(), Event()
    service = hci_governance if operation == "catalog" else employee_profiles
    original_commit = service.commit

    def pause_before_commit(db):
        entered.set()
        if not release.wait(timeout=15):
            raise RuntimeError("The isolated concurrency fixture was not released")
        return original_commit(db)

    monkeypatch.setattr(service, "commit", pause_before_commit)

    def configure():
        return (
            h.request(
                "POST",
                "/configuration/versions",
                json={
                    "label": "Concurrent FK fixture",
                    "configuration": default_catalog(),
                },
            )
            if operation == "catalog"
            else h.request(
                "PUT",
                f"/employees/{employee_id}",
                json={
                    "expected_revision": 0,
                    "department_id": None,
                    "specialization": None,
                    "seniority": "senior",
                },
            )
        )

    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(configure)
        try:
            assert entered.wait(timeout=10), (
                "HCI request never reached its write boundary"
            )
            with h.factory() as db:
                # This is a real tracking fact and real FK enforcement, not an
                # assertion of the lock helper's implementation or SQL spelling.
                db.connection().exec_driver_sql("SET LOCAL lock_timeout = '750ms'")
                current = datetime.now(UTC)
                row = WorkSession(
                    company_id=h.company_id,
                    employee_id=employee_id,
                    device_id=device_id,
                    started_at=current,
                    ended_at=current,
                    status="ended",
                )
                db.add(row)
                db.flush()
                db.commit()
            assert not pending.done(), (
                "The HCI mutex must still be held during the tracking insert"
            )
        finally:
            release.set()
        assert pending.result(timeout=10).status_code == (
            201 if operation == "catalog" else 200
        )


def test_postgres_catalog_sequences_are_serialized_without_seed_writes(hci_api):
    from app.domain.hci.catalog import default_catalog

    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    gate = Barrier(2)

    def create(index):
        gate.wait(timeout=10)
        return h.request(
            "POST",
            "/configuration/versions",
            json={
                "label": f"Concurrent fixture {index}",
                "configuration": default_catalog(),
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(create, index) for index in range(2)]
        rows = [data(future.result(timeout=20), 201) for future in pending]
    assert sorted(row["sequence"] for row in rows) == [1, 2]
    assert all(row["status"] == "draft" for row in rows)


def test_postgres_duplicate_package_creation_returns_one_idempotent_result(hci_api):
    from app.models.hci_governance import HciAssessmentPlan

    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    unused, body = campaign(h, source(h))
    payload = {
        "title": "Concurrent idempotency fixture",
        "kind": "quarterly_pco",
        "sessions": [{"title": "Orientation", "assessments": [body]}],
        "request_key": "concurrent-package-create",
    }
    gate = Barrier(2)

    def create():
        gate.wait(timeout=10)
        return data(h.request("POST", "/assessment-plans", json=payload), 201)

    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(create) for unused in range(2)]
        results = [item.result(timeout=20) for item in pending]
    assert results[0] == results[1]
    with h.factory() as db:
        plans = list(
            db.scalars(
                select(HciAssessmentPlan).where(
                    HciAssessmentPlan.company_id == h.company_id
                )
            )
        )
        assert len(plans) == 1
        assert (
            len(
                list(
                    db.scalars(
                        select(HciCampaign).where(
                            HciCampaign.assessment_plan_id == plans[0].id
                        )
                    )
                )
            )
            == 1
        )


def test_postgres_package_launch_is_atomic_under_parallel_requests(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    version = source(h)
    unused, body = campaign(h, version)
    plan = data(
        h.request(
            "POST",
            "/assessment-plans",
            json={
                "title": "Concurrent package fixture",
                "kind": "quarterly_pco",
                "sessions": [{"title": "Orientation", "assessments": [body]}],
                "request_key": "concurrent-plan-launch",
            },
        ),
        201,
    )
    gate = Barrier(2)

    def launch():
        gate.wait(timeout=10)
        return h.request(
            "POST",
            f"/assessment-plans/{plan['id']}/launch",
            json={
                "expected_revision": 1,
                "employee_ids": [str(h.employees["visible"].id)],
            },
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(launch) for _ in range(2)]
        outcomes = [future.result(timeout=20) for future in pending]
    assert sorted(outcomes) == [200, 409]
    assert (
        data(h.request("GET", f"/assessment-plans/{plan['id']}"))["status"] == "active"
    )
    rows = data(h.request("GET", f"/employees/{h.employees['visible'].id}/assignments"))
    assert len(rows) == 1


def test_postgres_reminder_claims_are_deduplicated_under_parallel_workers(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    assigned(h)
    gate = Barrier(2)

    def maintain():
        gate.wait(timeout=10)
        return data(h.request("POST", "/maintenance?limit=1"))["notifications_created"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(maintain) for _ in range(2)]
        outcomes = [future.result(timeout=20) for future in pending]
    assert sum(outcomes) == 1


def test_postgres_privacy_migration_preserves_ciphertext_without_inventing_consent(
    hci_api, approved_synthetic_collection, monkeypatch
):
    h = hci_api
    assert h.engine.dialect.name == "postgresql"
    monkeypatch.setattr(settings, "hci_confidential_collection_enabled", True)
    version = source(h, code="JS", module="M4", classification="anonymous")
    c, a, me = assigned(h, version=version, **ADAPTATION)
    started = data(
        me(
            "POST",
            f"/{a['id']}/start",
            json={
                "expected_revision": 1,
                "consent": True,
                "capture_notice_accepted": True,
            },
        )
    )
    data(
        me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": started["revision"], "answers": {"Q1": 6}},
        )
    )

    def ciphertext():
        with h.factory() as db:
            row = db.scalar(
                select(HciAssignment)
                .where(HciAssignment.id == UUID(a["id"]))
                .options(
                    undefer(HciAssignment.encrypted_form),
                    undefer(HciAssignment.encrypted_answers),
                )
            )
            return row.encrypted_form, row.encrypted_answers

    original = ciphertext()
    root = Path(__file__).resolve().parents[2]
    env = {
        **os.environ,
        "DATABASE_URL": h.engine.url.render_as_string(hide_password=False),
        "APP_ENV": "testing",
    }
    for operation, revision in (("downgrade", "20261208_000071"), ("upgrade", "head")):
        subprocess.run(
            [
                sys.executable,
                "-m",
                "alembic",
                "-c",
                str(root / "e2e/.runtime/alembic.ini"),
                operation,
                revision,
            ],
            cwd=root / "e2e/.runtime",
            env=env,
            check=True,
            timeout=30,
        )
    assert ciphertext() == original
    legacy = data(me("GET", "/" + a["id"]))
    assert (
        "answers" not in legacy
        and "items" not in legacy
        and legacy["collection_enabled"] is False
    )
    with h.factory() as db:
        stored = db.get(HciCampaign, UUID(c["id"]))
        attempt = db.get(HciAssignment, UUID(a["id"]))
        assert (
            stored.source_classification == "anonymous"
            and stored.classification == "restricted"
        )
        assert (
            stored.privacy_notice == ""
            and attempt.capture_notice_acknowledged_at is None
        )
        revision = attempt.revision
    blocked = me(
        "PUT",
        f"/{a['id']}/answers",
        json={"expected_revision": revision, "answers": {"Q1": 8}},
    )
    assert (
        blocked.status_code == 409
        and blocked.json()["error"]["code"] == "HCI_PRIVACY_REVIEW_REQUIRED"
    )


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
    department = create_hr_team(h, "Approved concurrency fixture")
    add_hr_member(h, department["id"], employee_id)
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
                AuditLog.action == "employee.professional_profile.updated",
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
    department = create_hr_team(h, "Concurrent department")
    add_hr_member(h, department["id"], h.employees["visible"].id)
    gate = Barrier(2)
    employee_id = h.employees["visible"].id

    def archive():
        gate.wait(timeout=10)
        return h.client.patch(
            f"/api/v1/teams/{department['id']}",
            headers=h.headers["owner"],
            json={"status": "archived"},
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
    # Once HR archives that team, it never remains an active HCI department.
    # The other real active membership resolves automatically in either ordering.
    assert final["department_name"] == "Fixture team"
    assert final["revision"] == (1 if status == 200 else 0)
    from app.models import Employee

    with h.factory() as db:
        assert db.get(Employee, employee_id).primary_team_id == (
            UUID(department["id"]) if status == 200 else None
        )
    assert (
        data(h.request("GET", f"/departments/{department['id']}"))["is_active"] is False
    )
