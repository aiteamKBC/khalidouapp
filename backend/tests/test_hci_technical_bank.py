from test_hci_foundation import create_hr_team, add_hr_member

"""Synthetic blueprint fixtures, never project question-bank content."""

from datetime import UTC, datetime, timedelta
from collections import Counter
from uuid import UUID
import pytest
from app.models.hci_delivery import HciAssignment

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import campaign, approved_synthetic_collection  # noqa: F401
from test_hci_content import instrument, draft_body
from app.core.security import create_jwt_token


def bank_items():
    # Independent senior oracle: categories15/20/15/10, difficulty4/24/32.
    cells = [
        ("fundamentals", "easy", 4),
        ("fundamentals", "medium", 11),
        ("role", "medium", 13),
        ("role", "hard", 7),
        ("stack", "hard", 15),
        ("scenarios", "hard", 10),
    ]
    return [
        {
            "original_id": f"SYN-{category}-{difficulty}-{index}-{variant}",
            "prompt": f"Synthetic distinct software contract {category} {difficulty} {index} variant {variant}",
            "kind": "single_choice",
            "choices": [
                {"id": "A", "text": "Synthetic correct option"},
                {"id": "B", "text": "Synthetic other option"},
            ],
            "specialization": "backend",
            "stack": "Django",
            "category": category,
            "difficulty": difficulty,
            "topic": "Fixture topic",
            "competency": "Fixture competency",
            "reviewer_reference": "PRIVATE-REVIEWER-SENTINEL",
        }
        for category, difficulty, count in cells
        for index in range(count)
        for variant in range(2)
    ]


def reviewed_bank(h, items):
    parent = instrument(h, "SYNBANK")
    body = draft_body()
    body["source"]["bank_type"] = "expanded_technical"
    body["items"] = items
    version = data(
        h.request("POST", f"/content/instruments/{parent['id']}/versions", json=body), 201
    )
    version = data(
        h.request(
            "PUT",
            f"/content/versions/{version['id']}/assessor?expected_revision={version['revision']}",
            json={
                "scoring_methodology": "Synthetic objective software contract, not scientific evidence",
                "answer_keys": [{"item_id": item["original_id"], "answer": "A"} for item in items],
            },
        )
    )
    version = data(
        h.request(
            "PUT",
            f"/versions/{version['version_id']}/scoring",
            json={
                "expected_revision": version["revision"],
                "source_reference": "Synthetic scoring fixture",
                "keys": {item["original_id"]: "A" for item in items},
                "dimensions": [
                    {
                        "name": "Synthetic bank",
                        "method": "objective",
                        "item_ids": [item["original_id"] for item in items],
                    }
                ],
            },
        )
    )
    return data(
        h.request(
            "POST",
            f"/content/versions/{version['version_id']}/actions/submit",
            json={"expected_revision": version["revision"]},
        )
    )


def approval(version):
    return {
        "expected_revision": version["revision"],
        "source_fidelity_confirmed": True,
        "rights_confirmed": True,
        "approval_reference": "Synthetic software contract approval only",
    }


def test_incomplete_technical_bank_cannot_be_approved_or_published(hci_api):
    h = hci_api
    version = reviewed_bank(h, bank_items()[:20])
    for action in ("approve", "publish"):
        response = h.request(
            "POST", f"/content/versions/{version['id']}/{action}", json=approval(version)
        )
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "HCI_TECHNICAL_BANK_INCOMPLETE"
    assert data(h.request("GET", f"/content/versions/{version['id']}"))["status"] == "in_review"


@pytest.mark.parametrize("correct_count", [60, 31])
def test_expanded_form_preserves_quotas_adjustment_keys_and_alternate_retest(
    hci_api, approved_synthetic_collection, correct_count
):
    h = hci_api
    items = bank_items()
    version = reviewed_bank(h, items)
    version = data(
        h.request("POST", f"/content/versions/{version['id']}/approve", json=approval(version))
    )
    version = data(
        h.request("POST", f"/content/versions/{version['id']}/publish", json=approval(version))
    )
    dept = create_hr_team(h, "Explicit synthetic AI policy", "owner")
    employee = str(h.employees["visible"].id)
    add_hr_member(h, dept["id"], h.employees["visible"].id)
    profile = {
        "expected_revision": 0,
        "department_id": dept["id"],
        "specialization": "backend",
        "seniority": "senior",
        "stack": "Django",
    }
    assert h.request("PUT", f"/employees/{employee}", json=profile).status_code == 422
    current, unused = campaign(h, version, duration_minutes=60)
    current = data(
        h.request(
            "POST",
            f"/campaigns/{current['id']}/activate",
            json={"expected_revision": current["revision"]},
        )
    )
    request = {
        "expected_revision": current["revision"],
        "employee_ids": [employee],
        "timing_adjustments": [
            {
                "employee_id": employee,
                "extra_minutes": 15,
                "review_reference": "Synthetic reviewed timing adjustment",
            }
        ],
    }
    # A title or specialization alone never grants technical eligibility.
    assert h.request("POST", f"/campaigns/{current['id']}/assign", json=request).status_code == 422
    data(
        h.request(
            "PUT",
            f"/departments/{dept['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["backend"],
                "stacks": {"backend": ["Django"]},
                "approval_reference": "Synthetic explicit eligibility",
            },
        )
    )
    data(h.request("PUT", f"/employees/{employee}", json=profile))
    data(h.request("POST", f"/campaigns/{current['id']}/assign", json=request))
    token = create_jwt_token(
        subject=h.employees["visible"].id,
        company_id=h.company_id,
        token_type="employee_access",
        expires_delta=timedelta(minutes=30),
    )

    def me(method, path, **kwargs):
        return h.client.request(
            method,
            "/api/v1/hci/me/assignments" + path,
            headers={"Authorization": "Bearer " + token},
            **kwargs,
        )

    first = data(me("GET", ""))[0]
    assert first["duration_minutes"] == 75
    started = data(
        me(
            "POST",
            f"/{first['id']}/start",
            json={"expected_revision": first["revision"], "consent": True, "language": "en"},
        )
    )
    detail = data(me("GET", f"/{first['id']}"))
    chosen = {item["original_id"] for item in detail["items"]}
    assert len(chosen) == 60
    selected = [item for item in items if item["original_id"] in chosen]
    assert Counter(item["category"] for item in selected) == {
        "fundamentals": 15,
        "role": 20,
        "stack": 15,
        "scenarios": 10,
    }
    assert Counter(item["difficulty"] for item in selected) == {"easy": 4, "medium": 24, "hard": 32}
    with h.factory() as db:
        stored_start = db.get(HciAssignment, UUID(first["id"])).started_at
        stored_start = (
            stored_start.astimezone(UTC)
            if stored_start.tzinfo
            else stored_start.replace(tzinfo=UTC)
        )
        assert datetime.fromisoformat(started["deadline"]) - stored_start == timedelta(minutes=75)
    assert "PRIVATE-REVIEWER-SENTINEL" not in str(detail)
    assert all(
        "difficulty" not in item and "reviewer_reference" not in item for item in detail["items"]
    )
    data(
        me(
            "POST",
            f"/{first['id']}/submit",
            json={
                "expected_revision": started["revision"],
                "answers": {
                    identity: "A" if index < correct_count else "B"
                    for index, identity in enumerate(sorted(chosen))
                },
            },
        )
    )
    result = data(me("GET", f"/{first['id']}"))["result"]
    assert result["dimensions"]["Technical knowledge"]["score"] == pytest.approx(
        correct_count / 6, abs=1e-14
    )
    assert result["dimensions"]["Topic: Fixture topic"]["score"] == pytest.approx(
        correct_count / 6, abs=1e-14
    )
    repeat, unused = campaign(
        h,
        version,
        duration_minutes=60,
        request_key="synthetic-alternate-retest",
        purpose="Agreed alternate software-contract development follow-up",
    )
    repeat = data(
        h.request(
            "POST",
            f"/campaigns/{repeat['id']}/activate",
            json={"expected_revision": repeat["revision"]},
        )
    )
    data(
        h.request(
            "POST",
            f"/campaigns/{repeat['id']}/assign",
            json={"expected_revision": repeat["revision"], "employee_ids": [employee]},
        )
    )
    second = next(row for row in data(me("GET", "")) if row["campaign_id"] == repeat["id"])
    data(
        me(
            "POST",
            f"/{second['id']}/start",
            json={"expected_revision": second["revision"], "consent": True, "language": "en"},
        )
    )
    assert {item["original_id"] for item in data(me("GET", f"/{second['id']}"))["items"]} != chosen
