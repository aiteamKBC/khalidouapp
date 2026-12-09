from test_hci_foundation import create_hr_team, add_hr_member
from datetime import UTC, datetime, timedelta
from uuid import uuid4
from uuid import UUID
from app.models import Team

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import approved_synthetic_collection  # noqa: F401


def test_expanded_technical_form_checks_approved_stack_and_freezes_exact_blueprint(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    parent = data(
        h.request(
            "POST",
            "/content/instruments",
            json={
                "code": "TECHFIX",
                "title": "Synthetic technical source",
                "module": "M1",
                "classification": "identified",
            },
        ),
        201,
    )
    items = []
    for category, count in [("fundamentals", 15), ("role", 20), ("stack", 15), ("scenarios", 10)]:
        for index in range(count):
            difficulty = (
                "easy"
                if category == "fundamentals" and index < 10
                else "hard"
                if category == "stack"
                else "medium"
            )
            items.append(
                {
                    "original_id": f"{category}-{index}",
                    "prompt": f"Synthetic {category} source question {index}",
                    "kind": "single_choice",
                    "choices": [{"id": "A", "text": "First"}, {"id": "B", "text": "Second"}],
                    "category": category,
                    "difficulty": difficulty,
                    "specialization": "backend",
                    "stack": "Django",
                }
            )
    draft = data(
        h.request(
            "POST",
            f"/content/instruments/{parent['id']}/versions",
            json={
                "label": "Synthetic technical 1",
                "source": {
                    "bank_type": "expanded_technical",
                    "document_name": "Synthetic technical bank",
                    "source_version": "1",
                    "sha256": "f" * 64,
                    "scientific_references": ["Synthetic source reference"],
                },
                "items": items,
            },
        ),
        201,
    )
    current = data(
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision=1",
            json={
                "scoring_methodology": "Synthetic 60-choice source keys",
                "answer_keys": [{"item_id": item["original_id"], "answer": "B"} for item in items],
            },
        )
    )
    current = data(
        h.request(
            "PUT",
            f"/versions/{draft['id']}/scoring",
            json={
                "expected_revision": current["revision"],
                "source_reference": "Synthetic source key",
                "dimensions": [
                    {
                        "name": "Technical knowledge",
                        "method": "objective",
                        "item_ids": [item["original_id"] for item in items],
                    }
                ],
                "keys": {item["original_id"]: "B" for item in items},
            },
        )
    )
    current = data(
        h.request(
            "POST",
            f"/content/versions/{draft['id']}/actions/submit",
            json={"expected_revision": current["revision"]},
        )
    )
    current = data(
        h.request(
            "POST",
            f"/content/versions/{draft['id']}/publish",
            json={
                "expected_revision": current["revision"],
                "source_fidelity_confirmed": True,
                "rights_confirmed": True,
                "approval_reference": "Synthetic technical review",
            },
        )
    )
    department = create_hr_team(h, "Approved AI fixture", "owner")
    data(
        h.request(
            "PUT",
            f"/departments/{department['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["backend"],
                "stacks": {"backend": ["Django"]},
                "approval_reference": "Synthetic policy",
            },
        )
    )
    add_hr_member(h, department["id"], h.employees["visible"].id)
    profile = {
        "department_id": department["id"],
        "specialization": "backend",
        "seniority": "junior",
        "expected_revision": 0,
    }
    data(h.request("PUT", f"/employees/{h.employees['visible'].id}", json=profile))
    body = {
        "version_id": draft["id"],
        "title": "Synthetic technical attempt",
        "purpose": "Approved fixture",
        "consent_text": "Voluntary synthetic attempt",
        "opens_at": (datetime.now(UTC) - timedelta(minutes=1)).isoformat(),
        "closes_at": (datetime.now(UTC) + timedelta(days=7)).isoformat(),
        "duration_minutes": 60,
        "retention_days": 7,
        "request_key": str(uuid4()),
    }
    campaign = data(h.request("POST", "/campaigns", json=body), 201)
    campaign = data(
        h.request("POST", f"/campaigns/{campaign['id']}/activate", json={"expected_revision": 1})
    )
    allocation = {
        "employee_ids": [str(h.employees["visible"].id)],
        "expected_revision": campaign["revision"],
    }
    assert (
        h.request("POST", f"/campaigns/{campaign['id']}/assign", json=allocation).status_code == 422
    )
    data(
        h.request(
            "PUT",
            f"/employees/{h.employees['visible'].id}",
            json={**profile, "expected_revision": 1, "stack": "Django"},
        )
    )
    with h.factory() as db:
        db.get(Team, UUID(department["id"])).status = "archived"
        db.commit()
    blocked = h.request("POST", f"/campaigns/{campaign['id']}/assign", json=allocation)
    assert (
        blocked.status_code == 422
        and blocked.json()["error"]["code"] == "HCI_TECHNICAL_ELIGIBILITY_REQUIRED"
    )
    with h.factory() as db:
        db.get(Team, UUID(department["id"])).status = "active"
        db.commit()
    assert (
        data(h.request("POST", f"/campaigns/{campaign['id']}/assign", json=allocation))["created"]
        == 1
    )
    repeated = data(
        h.request("POST", "/campaigns", json={**body, "request_key": str(uuid4())}), 201
    )
    repeated = data(
        h.request("POST", f"/campaigns/{repeated['id']}/activate", json={"expected_revision": 1})
    )
    response = h.request(
        "POST",
        f"/campaigns/{repeated['id']}/assign",
        json={**allocation, "expected_revision": repeated["revision"]},
    )
    assert (
        response.status_code == 409
        and response.json()["error"]["code"] == "HCI_ALTERNATE_FORM_REQUIRED"
    )


def test_clinical_resources_are_not_created_as_employee_assessments(hci_api):
    for code in ("ADHD", "SAD"):
        response = hci_api.request(
            "POST",
            "/content/instruments",
            json={
                "code": code,
                "title": "Private resource",
                "module": "M1",
                "classification": "identified",
            },
        )
        assert response.status_code == 422
