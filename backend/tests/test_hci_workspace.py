from datetime import date
import base64
from io import BytesIO
from uuid import UUID
from PIL import Image
import pytest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from sqlalchemy import func, select
from sqlalchemy.orm import undefer

from test_hci_foundation import data, hci_api, create_hr_team, add_hr_member  # noqa: F401
from app.models import Employee, AdminUser, TeamMember, Team
from app.models.hci_content import HciContentVersion, HciAssessorMaterial
from app.models.hci_delivery import HciAssignment, HciScoringDefinition
from app.models.hci_demonstration import HciDemonstration
from app.core.hci_encryption import decrypt_assessor
from app.core.hci_private import unseal
from test_hci_delivery import source, campaign, assigned


@pytest.fixture()
def owner_link(hci_api):
    h = hci_api
    identity = h.employees["visible"].id
    with h.factory() as db:
        db.get(AdminUser, h.admins["owner"].id).employee_id = identity
        db.commit()
    try:
        yield str(identity)
    finally:
        with h.factory() as db:
            db.get(AdminUser, h.admins["owner"].id).employee_id = None
            db.commit()


def test_workspace_uses_canonical_hr_and_scopes_pages(hci_api):
    h = hci_api
    with h.factory() as db:
        person = db.get(Employee, h.employees["visible"].id)
        person.start_date = date(2025, 2, 3)
        db.commit()
    page = data(h.request("GET", "/workspace/employees?page_size=1", actor="lead"))
    assert len(page) == 1
    assert page[0]["id"] == str(h.employees["visible"].id)
    assert page[0]["department_name"] == "Fixture team"
    assert page[0]["start_date"] == "2025-02-03"
    assert page[0]["progress"] is None  # A profile reader has no implicit result permission.
    owner = data(h.request("GET", "/workspace/employees?search=visible"))
    assert owner[0]["progress"] == {"assigned": 0, "completed": 0, "overdue": 0}
    assert "avatar_url" not in page[0]  # No large images in roster pages.
    assert data(h.request("GET", "/workspace/employees?search=foreign")) == []
    assert h.request("GET", "/workspace/employees?page_size=101").status_code == 422
    assert h.request("GET", "/workspace/employees", actor="empty").status_code == 403


def test_empty_workspace_is_truthful_and_catalog_bounded(hci_api):
    h = hci_api
    result = data(h.request("GET", "/workspace/overview"))
    assert result["summary"]["employees_total"] == 2
    assert result["summary"]["assigned"] == 0
    assert result["summary"]["completed"] == 0
    assert result["attention"] == result["recent"] == []
    assert result["demo_included"] is False
    assert data(h.request("GET", "/workspace/catalog")) == []
    assert h.request("GET", "/workspace/catalog?page_size=101").status_code == 422
    assert h.request("GET", "/workspace/overview", actor="empty").status_code == 403


def test_former_employee_dates_remain_canonical_without_exposing_private_hr_fields(hci_api):
    h = hci_api
    identity = h.employees["visible"].id
    with h.factory() as db:
        employee = db.get(Employee, identity)
        employee.status = "archived"
        employee.start_date = date(2025, 2, 3)
        employee.last_working_day = date(2026, 11, 30)
        db.commit()
    result = data(h.request("GET", f"/workspace/employees/{identity}"))
    assert (
        result["status"] == "archived"
        and result["start_date"] == "2025-02-03"
        and result["end_date"] == "2026-11-30"
    )
    assert "email" not in result and "salary" not in result
    assert data(h.request("GET", "/workspace/overview"))["summary"]["employees_total"] == 2


def test_operational_department_groups_do_not_disclose_an_inaccessible_primary_team(
    hci_api, monkeypatch
):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    h = hci_api
    assigned(h)
    other = create_hr_team(h, "Private primary membership")
    add_hr_member(h, other["id"], h.employees["visible"].id)
    with h.factory() as db:
        db.get(Employee, h.employees["visible"].id).primary_team_id = UUID(other["id"])
        db.commit()
    data(
        h.request(
            "PUT",
            f"/access/{h.admins['lead'].id}",
            json={"expected_revision": 0, "grants": {"hci.results.view": True}},
        )
    )
    owner = data(h.request("GET", "/workspace/overview"))
    assert owner["departments"][0]["name"] == "Private primary membership"
    lead = data(h.request("GET", "/workspace/overview", actor="lead"))
    assert lead["summary"]["assigned"] == 1
    assert lead["departments"] == [
        {"id": None, "name": "No confirmed department", "assigned": 1, "completed": 0}
    ]


def test_shared_photo_round_trip_scope_validation_and_concurrency(hci_api):
    h = hci_api
    identity = str(h.employees["visible"].id)
    current = data(h.request("GET", f"/workspace/employees/{identity}"))
    output = BytesIO()
    Image.new("RGB", (32, 32), "purple").save(output, "PNG")
    photo = "data:image/png;base64," + base64.b64encode(output.getvalue()).decode()
    body = {"photo_url": photo, "expected_revision": current["photo_revision"]}
    assert (
        h.request(
            "PUT", f"/workspace/employees/{identity}/photo", actor="lead", json=body
        ).status_code
        == 403
    )
    assert (
        h.request(
            "PUT", f"/workspace/employees/{identity}/photo", actor="foreign", json=body
        ).status_code
        == 404
    )
    assert (
        h.request(
            "PUT",
            f"/workspace/employees/{identity}/photo",
            json={**body, "photo_url": "data:image/png;base64,ZmFrZQ=="},
        ).status_code
        == 422
    )
    saved = data(h.request("PUT", f"/workspace/employees/{identity}/photo", json=body))
    assert saved["photo_url"].startswith("data:image/jpeg;base64,")
    with h.factory() as db:
        assert db.get(Employee, UUID(identity)).avatar_url == saved["photo_url"]
    assert h.request("PUT", f"/workspace/employees/{identity}/photo", json=body).status_code == 409
    removed = data(
        h.request(
            "PUT",
            f"/workspace/employees/{identity}/photo",
            json={"photo_url": None, "expected_revision": saved["photo_revision"]},
        )
    )
    assert removed["photo_url"] is None


def objective_draft(h):
    published = source(h, code="COG", technical_ids=range(1, 11))
    # The fixture source helper publishes. The edit contract is exercised against
    # its same synthetic source made draft, without weakening the publish guard.
    with h.factory() as db:
        db.get(HciContentVersion, UUID(published["id"])).status = "draft"
        db.commit()
    return published


def test_restricted_keys_are_bounded_and_update_scoring_atomically(hci_api):
    h = hci_api
    version = objective_draft(h)
    catalog = data(h.request("GET", "/workspace/catalog"))
    assert len(catalog) == 1 and catalog[0]["item_count"] == 10 and catalog[0]["kind"] == "exam"
    assert catalog[0]["source_document"] == "Synthetic original"
    path = f"/workspace/versions/{version['id']}/answer-keys"
    keys = data(h.request("GET", path))
    assert len(keys["items"]) == 10
    assert keys["items"][0]["answer"] == "A"
    assert h.request("GET", path, actor="hr").status_code == 403
    assert h.request("GET", path, actor="foreign").status_code == 404
    public = data(h.request("GET", f"/content/versions/{version['id']}/questions"))
    assert all("answer" not in item and "rationale" not in item for item in public)
    body = {
        "expected_revision": keys["revision"],
        "item_id": "TEC01",
        "answer": "B",
        "rationale": "Synthetic reviewed correction",
    }
    assert h.request("PUT", path, json={**body, "answer": "Z"}).status_code == 422
    result = data(h.request("PUT", path, json=body))
    assert result["revision"] == keys["revision"] + 1
    assert h.request("PUT", path, json=body).status_code == 409
    with h.factory() as db:
        material = db.scalar(
            select(HciAssessorMaterial)
            .options(undefer(HciAssessorMaterial.encrypted_payload))
            .where(HciAssessorMaterial.version_id == UUID(version["id"]))
        )
        rules = db.scalar(
            select(HciScoringDefinition)
            .options(undefer(HciScoringDefinition.encrypted_rules))
            .where(HciScoringDefinition.version_id == UUID(version["id"]))
        )
        assert (
            unseal(rules.encrypted_rules, h.company_id, UUID(version["id"]), "scoring")["keys"][
                "TEC01"
            ]
            == "B"
        )
        package = decrypt_assessor(material.encrypted_payload, h.company_id, UUID(version["id"]))
        assert (
            next(row["answer"] for row in package["answer_keys"] if row["item_id"] == "TEC01")
            == "B"
        )


def test_owner_demonstration_is_own_only_idempotent_and_excluded(hci_api, owner_link):
    h = hci_api
    version = objective_draft(h)
    identity = owner_link
    path = f"/workspace/employees/{identity}/demonstration"
    assert data(h.request("GET", path)) == {"available": False}
    demo = data(h.request("POST", path))
    assert demo["synthetic"] is True and demo["role_scenario"] == "Team Lead"
    exam = demo["assessments"][0]
    assert exam["version_id"] == version["id"] and exam["objective_accuracy"] == 90
    assert exam["objective_correct"] == 9 and exam["objective_total"] == 10
    assert data(h.request("POST", path))["created_at"] == demo["created_at"]
    assert (
        h.request(
            "POST", f"/workspace/employees/{h.employees['hidden'].id}/demonstration"
        ).status_code
        == 403
    )
    assert h.request("GET", path, actor="hr").status_code == 403
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciAssignment)) == 0
        assert db.scalar(select(func.count()).select_from(HciDemonstration)) == 1
    assert data(h.request("GET", "/workspace/overview"))["summary"]["completed"] == 0
    with h.factory() as db:
        db.get(AdminUser, h.admins["owner"].id).employee_id = h.employees["hidden"].id
        db.commit()
    changed = f"/workspace/employees/{h.employees['hidden'].id}/demonstration"
    assert data(h.request("GET", changed)) == {"available": False}
    assert h.request("POST", changed).status_code == 409


def test_whole_department_revalidates_and_preserves_existing_assignments(hci_api, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    h = hci_api
    c, _ = campaign(h)
    c = data(
        h.request(
            "POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": c["revision"]}
        )
    )
    department = data(h.request("GET", "/departments"))[0]["id"]
    path = f"/workspace/campaigns/{c['id']}"
    preview = data(h.request("GET", f"{path}/department-audience?department_id={department}"))
    assert preview["total"] == 1
    body = {
        "expected_revision": c["revision"],
        "department_id": department,
        "roster_fingerprint": preview["roster_fingerprint"],
        "excluded_ids": [],
    }
    with h.factory() as db:
        db.add(
            TeamMember(
                team_id=UUID(department),
                employee_id=h.employees["hidden"].id,
                status="active",
                role="member",
            )
        )
        db.commit()
    assert h.request("POST", f"{path}/department-allocation", json=body).status_code == 409
    fresh = data(h.request("GET", f"{path}/department-audience?department_id={department}"))
    body.update(
        roster_fingerprint=fresh["roster_fingerprint"], excluded_ids=[str(h.employees["hidden"].id)]
    )
    assert data(h.request("POST", f"{path}/department-allocation", json=body))["created"] == 1
    assert (
        data(h.request("POST", f"{path}/department-allocation", json=body))["already_assigned"] == 1
    )
    with h.factory() as db:
        assert list(db.scalars(select(HciAssignment.employee_id))) == [h.employees["visible"].id]
    overview = data(h.request("GET", "/workspace/overview"))
    assert overview["summary"]["assigned"] == 1 and overview["summary"]["not_started"] == 1
    assert overview["departments"][0]["assigned"] == 1


def test_department_failure_after_first_chunk_rolls_back_the_whole_allocation(hci_api, monkeypatch):
    from app.core.config import settings
    from app.services import hci_workspace_audience as audience

    monkeypatch.setattr(settings, "hci_collection_enabled", True)
    h = hci_api
    c, _ = campaign(h)
    c = data(
        h.request(
            "POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": c["revision"]}
        )
    )
    with h.factory() as db:
        team = Team(company_id=h.company_id, name="Large synthetic department", status="active")
        db.add(team)
        db.flush()
        for index in range(101):
            employee = Employee(
                company_id=h.company_id,
                name=f"Batch fixture {index}",
                email=f"batch-{index}@example.invalid",
                employee_code=f"BATCH-{index}",
                status="active",
            )
            db.add(employee)
            db.flush()
            h.employees[f"batch_{index}"] = employee
            db.add(
                TeamMember(team_id=team.id, employee_id=employee.id, status="active", role="member")
            )
        db.commit()
        department = str(team.id)
    base = f"/workspace/campaigns/{c['id']}"
    preview = data(h.request("GET", f"{base}/department-audience?department_id={department}"))
    assert preview["total"] == 101 and len(preview["people"]) == 25 and preview["total_pages"] == 5
    original = audience.allocate
    calls = []

    def fail_second(*args, **kwargs):
        calls.append(len(args[3].employee_ids))
        if len(calls) == 2:
            raise RuntimeError("Synthetic second chunk failure")
        return original(*args, **kwargs)

    monkeypatch.setattr(audience, "allocate", fail_second)
    with pytest.raises(RuntimeError, match="Synthetic second chunk failure"):
        h.request(
            "POST",
            f"{base}/department-allocation",
            json={
                "department_id": department,
                "expected_revision": c["revision"],
                "roster_fingerprint": preview["roster_fingerprint"],
                "excluded_ids": [],
            },
        )
    assert calls == [100, 1]
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciAssignment)) == 0


def test_postgres_parallel_hci_photo_updates_accept_one_hash(hci_api):
    h = hci_api
    if h.engine.dialect.name != "postgresql":
        pytest.skip("Requires real PostgreSQL row locks; exercised by postgres-contract stage.")
    identity = str(h.employees["visible"].id)
    before = data(h.request("GET", f"/workspace/employees/{identity}"))
    barrier = Barrier(2)

    def update(color):
        raw = BytesIO()
        Image.new("RGB", (32, 32), color).save(raw, "PNG")
        barrier.wait(timeout=10)
        return h.request(
            "PUT",
            f"/workspace/employees/{identity}/photo",
            json={
                "photo_url": "data:image/png;base64," + base64.b64encode(raw.getvalue()).decode(),
                "expected_revision": before["photo_revision"],
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(update, ["purple", "cyan"]))
    assert sorted(response.status_code for response in responses) == [200, 409]
    accepted = next(data(response) for response in responses if response.status_code == 200)
    assert (
        data(h.request("GET", f"/workspace/employees/{identity}"))["photo_url"]
        == accepted["photo_url"]
    )


def test_postgres_parallel_hci_key_changes_keep_both_encrypted_definitions_consistent(hci_api):
    h = hci_api
    if h.engine.dialect.name != "postgresql":
        pytest.skip("Requires real PostgreSQL row locks; exercised by postgres-contract stage.")
    version = objective_draft(h)
    path = f"/workspace/versions/{version['id']}/answer-keys"
    before = data(h.request("GET", path))
    barrier = Barrier(2)

    def update(answer):
        barrier.wait(timeout=10)
        return h.request(
            "PUT",
            path,
            json={
                "expected_revision": before["revision"],
                "item_id": "TEC01",
                "answer": answer,
                "rationale": "Concurrent synthetic review",
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(update, ["A", "B"]))
    assert sorted(response.status_code for response in responses) == [200, 409]
    with h.factory() as db:
        material = db.scalar(
            select(HciAssessorMaterial)
            .options(undefer(HciAssessorMaterial.encrypted_payload))
            .where(HciAssessorMaterial.version_id == UUID(version["id"]))
        )
        rules = db.scalar(
            select(HciScoringDefinition)
            .options(undefer(HciScoringDefinition.encrypted_rules))
            .where(HciScoringDefinition.version_id == UUID(version["id"]))
        )
        structured = unseal(rules.encrypted_rules, h.company_id, UUID(version["id"]), "scoring")[
            "keys"
        ]["TEC01"]
        package = decrypt_assessor(material.encrypted_payload, h.company_id, UUID(version["id"]))
        assert (
            next(row["answer"] for row in package["answer_keys"] if row["item_id"] == "TEC01")
            == structured
        )


def test_postgres_photo_and_owner_demo_do_not_deadlock_employee_audit_foreign_keys(
    hci_api, owner_link, monkeypatch
):
    h = hci_api
    if h.engine.dialect.name != "postgresql":
        pytest.skip(
            "Requires PostgreSQL FK/row-lock compatibility; exercised by postgres-contract stage."
        )
    from app.services import hci_workspace_profiles as photos, hci_workspace_demo as demo

    objective_draft(h)
    before = data(h.request("GET", f"/workspace/employees/{owner_link}"))
    original_audit = photos.record_audit_log
    original_authorize = demo.authorize
    barrier = Barrier(2)

    def paused_audit(*args, **kwargs):
        # The image writer now holds its employee lock.
        barrier.wait(timeout=10)
        return original_audit(*args, **kwargs)

    def paused_authorize(*args, **kwargs):
        result = original_authorize(*args, **kwargs)
        if kwargs.get("lock"):
            # The scenario writer now holds its admin lock. Each upcoming
            # INSERT checks a foreign key to the other's locked row.
            barrier.wait(timeout=10)
        return result

    monkeypatch.setattr(photos, "record_audit_log", paused_audit)
    monkeypatch.setattr(demo, "authorize", paused_authorize)
    raw = BytesIO()
    Image.new("RGB", (32, 32), "purple").save(raw, "PNG")
    body = {
        "photo_url": "data:image/png;base64," + base64.b64encode(raw.getvalue()).decode(),
        "expected_revision": before["photo_revision"],
    }
    with ThreadPoolExecutor(max_workers=2) as pool:
        photo_future = pool.submit(
            h.request, "PUT", f"/workspace/employees/{owner_link}/photo", json=body
        )
        demo_future = pool.submit(
            h.request, "POST", f"/workspace/employees/{owner_link}/demonstration"
        )
        photo = data(photo_future.result(timeout=30))
        scenario = data(demo_future.result(timeout=30))
    assert photo["photo_url"].startswith("data:image/jpeg;base64,")
    assert scenario["synthetic"] is True
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciAssignment)) == 0
