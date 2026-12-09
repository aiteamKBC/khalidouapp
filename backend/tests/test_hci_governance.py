from test_hci_foundation import create_hr_team, add_hr_member

"""Owner-configured catalog versions and reviewer evidence, never invented validity."""

from copy import deepcopy
from uuid import uuid4

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import source
from app.domain.hci.catalog import default_catalog
from app.domain.hci.blueprint import choose_form


def test_hci_route_methods_and_paths_are_unique():
    from app.api.v1 import (
        hci_content,
        hci_delivery,
        hci_foundation,
        hci_governance,
        hci_media,
        hci_profiles,
    )

    # FastAPI includes routers lazily; inspect all actual HCIS route declarations,
    # including collisions between controllers, rather than the lazy wrapper.
    operations = [
        (method, route.path)
        for module in (
            hci_content,
            hci_delivery,
            hci_foundation,
            hci_governance,
            hci_media,
            hci_profiles,
        )
        for route in module.router.routes
        for method in getattr(route, "methods", ())
        if method not in {"HEAD", "OPTIONS"}
    ]
    assert operations and len(operations) == len(set(operations))


def test_hci_errors_and_success_responses_are_not_cacheable(hci_api):
    h = hci_api
    responses = [
        h.client.get("/api/v1/hci/context"),
        h.request("GET", "/configuration/defaults"),
        h.request("GET", f"/assessment-plans/{uuid4()}"),
        h.request("POST", "/assessment-plans", json={}),
    ]
    assert [response.status_code for response in responses] == [401, 200, 404, 422]
    assert all("no-store" in response.headers.get("cache-control", "") for response in responses)


def test_catalog_is_read_only_until_explicit_version_and_company_scoped(hci_api):
    h = hci_api
    defaults = data(h.request("GET", "/configuration/defaults"))
    assert defaults["status"] == "proposed_defaults"
    assert len(defaults["configuration"]["specializations"]) == 18
    assert len(data(h.request("GET", "/configuration/versions"))) == 0
    assert h.request("GET", "/configuration/defaults", actor="hr").status_code == 403
    config = deepcopy(defaults["configuration"])
    config["specializations"].append(
        {
            "id": "new_track",
            "label": "New reviewed track",
            "active": True,
            "stacks": [{"id": "Tool", "label": "Tool", "active": True}],
        }
    )
    draft = data(
        h.request(
            "POST",
            "/configuration/versions",
            json={"label": "Reviewed proposal", "configuration": config},
        ),
        201,
    )
    assert draft["status"] == "draft"
    assert (
        h.request("GET", f"/configuration/versions/{draft['id']}", actor="foreign").status_code
        == 404
    )
    assert not any(
        row["id"] == "new_track"
        for row in data(h.request("GET", "/configuration/options"))["configuration"][
            "specializations"
        ]
    )
    published = data(
        h.request(
            "POST",
            f"/configuration/versions/{draft['id']}/publish",
            json={
                "expected_revision": 1,
                "approval_reference": "Synthetic owner configuration review",
            },
        )
    )
    assert published["status"] == "published"
    assert any(
        row["id"] == "new_track"
        for row in data(h.request("GET", "/configuration/options"))["configuration"][
            "specializations"
        ]
    )
    assert (
        h.request(
            "PUT",
            f"/configuration/versions/{draft['id']}",
            json={
                "label": "Cannot rewrite",
                "configuration": config,
                "expected_revision": published["revision"],
            },
        ).status_code
        == 409
    )
    assert (
        data(h.request("GET", "/configuration/defaults", actor="foreign"))["status"]
        == "proposed_defaults"
    )


def test_invalid_distributions_never_publish(hci_api):
    config = default_catalog()
    config["blueprints"][0]["levels"]["senior"]["hard"] = 31
    assert (
        hci_api.request(
            "POST", "/configuration/versions", json={"label": "Bad quota", "configuration": config}
        ).status_code
        == 422
    )


def test_deactivated_stack_cannot_be_newly_selected_but_existing_metadata_is_preserved(hci_api):
    h = hci_api
    department = create_hr_team(h, "Explicit catalog policy", "owner")
    data(
        h.request(
            "PUT",
            f"/departments/{department['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["backend"],
                "stacks": {"backend": ["Django"]},
                "approval_reference": "Synthetic existing stack policy",
            },
        )
    )
    add_hr_member(h, department["id"], h.employees["visible"].id)
    body = {
        "expected_revision": 0,
        "department_id": department["id"],
        "specialization": "backend",
        "seniority": "senior",
        "stack": "Django",
    }
    original = data(h.request("PUT", f"/employees/{h.employees['visible'].id}", json=body))
    config = default_catalog()
    track = next(row for row in config["specializations"] if row["id"] == "backend")
    next(row for row in track["stacks"] if row["id"] == "Django")["active"] = False
    version = data(
        h.request(
            "POST",
            "/configuration/versions",
            json={"label": "Synthetic deactivation review", "configuration": config},
        ),
        201,
    )
    data(
        h.request(
            "POST",
            f"/configuration/versions/{version['id']}/publish",
            json={
                "expected_revision": version["revision"],
                "approval_reference": "Synthetic operator stack deactivation",
            },
        )
    )
    add_hr_member(h, department["id"], h.employees["hidden"].id)
    refused = h.request("PUT", f"/employees/{h.employees['hidden'].id}", json=body)
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "HCI_STACK_NOT_ACTIVE"
    preserved = data(
        h.request(
            "PUT",
            f"/employees/{h.employees['visible'].id}",
            json={**body, "expected_revision": original["revision"], "seniority": "lead"},
        )
    )
    assert preserved["stack"] == "Django"
    assert preserved["seniority"] == "lead"


def test_validation_records_and_review_cas_do_not_certify_source(hci_api):
    h = hci_api
    version = source(h)
    evidence = data(
        h.request(
            "POST",
            f"/versions/{version['id']}/validation",
            json={
                "method": "pilot",
                "evidence_reference": "Synthetic private pilot record",
                "reviewer_name": "Fixture reviewer",
                "sample_size": 12,
                "measurements": {"alpha": 0.81},
                "limitations": "Synthetic evidence for a contract test; no real validation.",
            },
        ),
        201,
    )
    assert evidence["status"] == "recorded"
    assert "does not certify" in evidence["interpretation"]
    assert evidence["measurements"]["alpha"] == 0.81
    assert (
        h.request("GET", f"/versions/{version['id']}/validation", actor="foreign").status_code
        == 404
    )
    assert (
        h.request(
            "POST",
            f"/validation/{evidence['id']}/review",
            actor="hr",
            json={"expected_revision": 1, "status": "accepted", "review_reference": "Test"},
        ).status_code
        == 403
    )
    reviewed = data(
        h.request(
            "POST",
            f"/validation/{evidence['id']}/review",
            json={
                "expected_revision": 1,
                "status": "needs_changes",
                "review_reference": "Fixture review found a limitation",
            },
        )
    )
    assert reviewed["revision"] == 2
    assert (
        h.request(
            "POST",
            f"/validation/{evidence['id']}/review",
            json={"expected_revision": 1, "status": "accepted", "review_reference": "Stale"},
        ).status_code
        == 409
    )
    assert (
        h.request(
            "POST",
            f"/validation/{uuid4()}/review",
            json={"expected_revision": 1, "status": "accepted", "review_reference": "Missing"},
        ).status_code
        == 404
    )


def test_custom_blueprint_has_independent_expected_margins():
    blueprint = deepcopy(default_catalog()["blueprints"][0])
    blueprint["categories"] = {"fundamentals": 10, "role": 30, "stack": 10, "scenarios": 10}
    blueprint["levels"]["senior"] = {"easy": 10, "medium": 20, "hard": 30}
    items = [
        {
            "original_id": f"{cat}-{diff}-{i}",
            "prompt": f"Distinct {cat} {diff} task {i}",
            "category": cat,
            "difficulty": diff,
        }
        for cat in blueprint["categories"]
        for diff in ("easy", "medium", "hard")
        for i in range(40)
    ]
    chosen = set(choose_form(items, "senior", blueprint))
    selected = [item for item in items if item["original_id"] in chosen]
    assert len(selected) == 60
    assert [
        sum(row["category"] == category for row in selected)
        for category in ("fundamentals", "role", "stack", "scenarios")
    ] == [10, 30, 10, 10]
    assert [
        sum(row["difficulty"] == difficulty for row in selected)
        for difficulty in ("easy", "medium", "hard")
    ] == [10, 20, 30]
