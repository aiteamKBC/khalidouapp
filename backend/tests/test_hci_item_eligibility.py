from uuid import uuid4
import pytest
from app.domain.hci.content import technical_item_eligible, preparation_problems
from test_hci_foundation import hci_api  # noqa: F401
from test_hci_content import instrument, draft_body


@pytest.mark.parametrize(
    "patch,level,department,expected",
    [
        ({}, "junior", None, True),
        ({"is_active": False}, "senior", None, False),
        ({"seniority_levels": ["senior", "lead"]}, "junior", None, False),
        ({"seniority_levels": ["senior", "lead"]}, "senior", None, True),
        ({"department_ids": ["approved-department"]}, "senior", None, False),
        ({"department_ids": ["approved-department"]}, "senior", "other-department", False),
        ({"department_ids": ["approved-department"]}, "senior", "approved-department", True),
    ],
)
def test_explicit_question_eligibility_never_infers_role_or_department(
    patch, level, department, expected
):
    item = {"specialization": "backend", "stack": "Django", **patch}
    assert technical_item_eligible(item, "backend", "Django", level, department) is expected
    assert not technical_item_eligible(item, "frontend", "Django", level, department)


def test_scientific_original_cannot_silently_retire_a_scale_item():
    source = {
        "document_name": "Original",
        "source_version": "1",
        "sha256": "a" * 64,
        "scientific_references": ["Original source"],
    }
    problems = preparation_problems(source, [{"is_active": False}], set())
    assert any("cannot silently omit" in problem for problem in problems)


def test_cross_company_question_department_reference_is_rejected(hci_api):
    h = hci_api
    parent = instrument(h)
    body = draft_body()
    body["items"][0]["department_ids"] = [str(uuid4())]
    response = h.request("POST", f"/content/instruments/{parent['id']}/versions", json=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "HCI_QUESTION_DEPARTMENT_NOT_FOUND"
