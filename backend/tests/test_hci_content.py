import hashlib
import io
from uuid import UUID, uuid4

import pytest
from PIL import Image
from sqlalchemy import event, func, select

from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.exceptions import ApiError
from app.core.hci_encryption import decrypt_assessor
from app.models import AdminUser, AuditLog
from app.models.hci_content import HciAssessorMaterial, HciContentAsset, HciContentVersion
from app.services import hci_assets
from app.services.hci_access import context_for


PRIVATE_SENTINEL = "SYNTHETIC-RESTRICTED-RUBRIC-ONLY"


def instrument(h, code="FIXTURE", actor="owner"):
    return data(
        h.request(
            "POST",
            "/content/instruments",
            actor,
            json={
                "code": code,
                "title": "Synthetic content fixture",
                "module": "M1",
                "classification": "identified",
            },
        ),
        201,
    )


def draft_body(label="Fixture revision"):
    return {
        "label": label,
        "source": {
            "document_name": "Synthetic source fixture",
            "source_version": "test-1",
            "sha256": "a" * 64,
            "scientific_references": ["Synthetic reference for tests only"],
        },
        "items": [
            {
                "original_id": "SRC-01",
                "prompt": "Synthetic choice prompt",
                "kind": "single_choice",
                "choices": [
                    {"id": "A", "text": "First choice"},
                    {"id": "B", "text": "Second choice"},
                ],
            }
        ],
    }


def version(h, actor="owner", code="FIXTURE"):
    parent = instrument(h, code, actor)
    return data(
        h.request(
            "POST", f"/content/instruments/{parent['id']}/versions", actor, json=draft_body()
        ),
        201,
    )


def scoring_body():
    return {
        "scoring_methodology": PRIVATE_SENTINEL,
        "rubric": "Fixture rubric",
        "answer_keys": [
            {"item_id": "SRC-01", "answer": "B", "rationale": "Synthetic expected key"}
        ],
    }


def review_ready(h, draft):
    reviewed = data(
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision={draft['revision']}",
            json=scoring_body(),
        )
    )
    return data(
        h.request(
            "POST",
            f"/content/versions/{draft['id']}/actions/submit",
            json={"expected_revision": reviewed["revision"]},
        )
    )


def test_content_authority_and_privacy_are_explicit_and_company_scoped(hci_api):
    h = hci_api
    draft = version(h)
    assert h.request("GET", "/content/instruments", "hr").status_code == 403
    assert h.request("GET", f"/content/versions/{draft['id']}", "foreign").status_code == 404
    assert h.request("GET", f"/content/versions/{draft['id']}/assessor", "hr").status_code == 403
    data(
        h.request(
            "PUT",
            f"/access/{h.admins['hr'].id}",
            json={"expected_revision": 0, "grants": {"hci.content.view": True}},
        )
    )
    assert len(data(h.request("GET", "/content/instruments", "hr"))) == 1
    assert h.request("GET", f"/content/versions/{draft['id']}/editor", "hr").status_code == 403
    assert h.request("GET", f"/content/versions/{draft['id']}/assessor", "hr").status_code == 403
    assert (
        h.request(
            "POST",
            "/content/instruments",
            "owner",
            json={
                "code": "BAD",
                "title": "Wrong privacy",
                "module": "M4",
                "classification": "identified",
            },
        ).status_code
        == 422
    )


def test_assessor_payload_is_encrypted_bound_to_ownership_and_absent_from_normal_reads(hci_api):
    h = hci_api
    draft = version(h)
    data(
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision=1",
            json=scoring_body(),
        )
    )
    statements = []

    def record(_connection, _cursor, statement, *_args):
        statements.append(statement)

    event.listen(h.engine, "before_cursor_execute", record)
    try:
        for endpoint in [
            "/content/instruments",
            f"/content/instruments/{draft['instrument_id']}/versions",
            f"/content/versions/{draft['id']}",
            f"/content/versions/{draft['id']}/questions",
            f"/content/versions/{draft['id']}/editor",
        ]:
            response = h.request("GET", endpoint)
            assert response.status_code == 200 and PRIVATE_SENTINEL not in response.text
            assert "answer_keys" not in response.text
    finally:
        event.remove(h.engine, "before_cursor_execute", record)
    assert not any("hci_assessor_materials" in statement for statement in statements)
    with h.factory() as db:
        raw = db.scalar(select(HciAssessorMaterial.encrypted_payload))
        assert raw.startswith("hci:assessor:v1:") and PRIVATE_SENTINEL not in raw
        assert (
            decrypt_assessor(raw, h.company_id, UUID(draft["id"]))["scoring_methodology"]
            == PRIVATE_SENTINEL
        )
        with pytest.raises(RuntimeError):
            decrypt_assessor(raw, h.other_company_id, UUID(draft["id"]))
        with pytest.raises(RuntimeError):
            decrypt_assessor(raw, h.company_id, uuid4())
    response = h.request("GET", f"/content/versions/{draft['id']}/assessor")
    assert response.json()["data"]["scoring_methodology"] == PRIVATE_SENTINEL
    assert response.headers["cache-control"] == "no-store"
    with h.factory() as db:
        audits = db.scalars(select(AuditLog).where(AuditLog.entity_type == "hci_content")).all()
        assert PRIVATE_SENTINEL not in str([audit.details for audit in audits])


def test_source_review_publication_and_retirement_preserve_immutable_versions(hci_api):
    h = hci_api
    draft = version(h)
    prepared = review_ready(h, draft)
    assert prepared["status"] == "in_review"
    assert (
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}",
            json={**draft_body(), "expected_revision": prepared["revision"]},
        ).status_code
        == 409
    )
    decision = {
        "expected_revision": prepared["revision"],
        "source_fidelity_confirmed": True,
        "rights_confirmed": True,
        "approval_reference": "Synthetic review evidence",
        "review_note": "Fixture only",
    }
    assert (
        h.request(
            "POST",
            f"/content/versions/{draft['id']}/publish",
            json={**decision, "rights_confirmed": False},
        ).status_code
        == 422
    )
    published = data(h.request("POST", f"/content/versions/{draft['id']}/publish", json=decision))
    assert published["status"] == "published" and len(published["content_sha256"]) == 64
    assert (
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision={published['revision']}",
            json=scoring_body(),
        ).status_code
        == 409
    )
    assert (
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}",
            json={**draft_body(), "expected_revision": published["revision"]},
        ).status_code
        == 409
    )
    clone = data(
        h.request("POST", f"/content/versions/{draft['id']}/clone?label=Next%20draft"), 201
    )
    assert (
        clone["sequence"] == 2 and clone["status"] == "draft" and clone["assessor_ready"] is False
    )
    assert h.request("GET", f"/content/versions/{clone['id']}/assessor").status_code == 404
    assert (
        data(h.request("GET", f"/content/versions/{draft['id']}/questions"))[0]["original_id"]
        == "SRC-01"
    )
    retired = data(
        h.request(
            "POST",
            f"/content/versions/{draft['id']}/actions/retire",
            json={"expected_revision": published["revision"]},
        )
    )
    assert (
        retired["status"] == "retired" and retired["content_sha256"] == published["content_sha256"]
    )


def test_revising_a_draft_preserves_but_invalidates_its_scoring_review(hci_api):
    h = hci_api
    draft = version(h)
    data(
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision=1",
            json=scoring_body(),
        )
    )
    changed = data(
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}",
            json={**draft_body(), "label": "Changed draft", "expected_revision": 2},
        )
    )
    assert changed["assessor_ready"] is False and changed["revision"] == 3
    restricted = data(h.request("GET", f"/content/versions/{draft['id']}/assessor"))
    assert (
        restricted["needs_review"] is True and restricted["scoring_methodology"] == PRIVATE_SENTINEL
    )
    assert (
        h.request(
            "POST", f"/content/versions/{draft['id']}/actions/submit", json={"expected_revision": 3}
        ).status_code
        == 422
    )


def test_invalid_original_ids_scoring_and_oversized_packages_are_rejected_without_echoing_keys(
    hci_api,
):
    h = hci_api
    draft = version(h)
    body = draft_body()
    body["items"].append(body["items"][0].copy())
    response = h.request(
        "PUT", f"/content/versions/{draft['id']}", json={**body, "expected_revision": 1}
    )
    assert response.status_code == 422 and "Synthetic choice prompt" not in response.text
    key = scoring_body()
    key["answer_keys"][0]["answer"] = "NOT-A-SOURCE-CHOICE"
    assert (
        h.request(
            "PUT", f"/content/versions/{draft['id']}/assessor?expected_revision=1", json=key
        ).status_code
        == 422
    )
    bad = h.request(
        "PUT",
        f"/content/versions/{draft['id']}/assessor?expected_revision=1",
        json={**scoring_body(), "unknown": PRIVATE_SENTINEL},
    )
    assert bad.status_code == 422 and PRIVATE_SENTINEL not in bad.text
    large = b"x" * (1024 * 1024 + 1)
    assert (
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision=1",
            content=large,
            headers={**h.headers["owner"], "Content-Type": "application/json"},
        ).status_code
        == 413
    )
    assert (
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision=1",
            "hr",
            content=large,
            headers={**h.headers["hr"], "Content-Type": "application/json"},
        ).status_code
        == 403
    )


def png():
    buffer = io.BytesIO()
    Image.new("RGB", (8, 6), "blue").save(buffer, format="PNG")
    return buffer.getvalue()


def test_source_figures_are_private_immutable_deduplicated_and_checked_before_publication(hci_api):
    h = hci_api
    parent = instrument(h)
    endpoint = f"/content/instruments/{parent['id']}/assets?filename=figure.png"
    bad = h.request("POST", endpoint, content=b"<svg onload='alert(1)' />")
    assert bad.status_code == 422
    figure = data(h.request("POST", endpoint, content=png()), 201)
    assert data(h.request("POST", endpoint, content=png()))["id"] == figure["id"]
    assert figure["sha256"] == hashlib.sha256(png()).hexdigest()
    downloaded = h.request("GET", f"/content/assets/{figure['id']}")
    assert downloaded.content == png() and downloaded.headers["content-type"] == "image/png"
    assert downloaded.headers["cache-control"] == "private, no-store"
    assert h.request("GET", f"/content/assets/{figure['id']}", "foreign").status_code == 404
    assert h.request("GET", f"/content/assets/{figure['id']}", "hr").status_code == 403
    body = draft_body()
    body["items"][0].update({"media_required": True, "stimulus_asset_id": str(uuid4())})
    draft = data(h.request("POST", f"/content/instruments/{parent['id']}/versions", json=body), 201)
    data(
        h.request(
            "PUT",
            f"/content/versions/{draft['id']}/assessor?expected_revision=1",
            json=scoring_body(),
        )
    )
    assert (
        h.request(
            "POST", f"/content/versions/{draft['id']}/actions/submit", json={"expected_revision": 2}
        ).status_code
        == 422
    )


def test_an_uncertain_figure_commit_retains_source_and_retry_finds_the_accepted_asset(
    hci_api, monkeypatch
):
    h = hci_api
    parent = instrument(h)
    with h.factory() as db:
        context = context_for(db, db.get(AdminUser, h.admins["owner"].id))
        real_commit = db.commit

        def lost_ack():
            real_commit()
            raise ConnectionError("Synthetic lost commit acknowledgement")

        monkeypatch.setattr(db, "commit", lost_ack)
        with pytest.raises(ApiError) as failure:
            hci_assets.create_asset(db, context, UUID(parent["id"]), "figure.png", png())
        assert failure.value.status_code == 503
    response = h.request(
        "POST", f"/content/instruments/{parent['id']}/assets?filename=figure.png", content=png()
    )
    asset = data(response)
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciContentAsset)) == 1
        stored = db.get(HciContentAsset, UUID(asset["id"]))
        assert hci_assets.asset_path(stored).read_bytes() == png()


def test_version_metadata_does_not_preload_question_bodies_or_restricted_rows(hci_api):
    h = hci_api
    draft = version(h)
    statements = []

    def record(_connection, _cursor, statement, *_args):
        statements.append(statement)

    event.listen(h.engine, "before_cursor_execute", record)
    try:
        detail = data(h.request("GET", f"/content/versions/{draft['id']}"))
        before_list = len(statements)
        versions = data(h.request("GET", f"/content/instruments/{draft['instrument_id']}/versions"))
    finally:
        event.remove(h.engine, "before_cursor_execute", record)
    assert detail["item_count"] == 1 and "items" not in detail
    assert "source" not in versions[0] and "assessor_ready" not in versions[0]
    assert not any("source_metadata" in sql for sql in statements[before_list:])
    assert not any(
        "hci_content_versions.items" in statement or "hci_assessor_materials" in statement
        for statement in statements
    )
    assert h.request("GET", "/assignments").status_code == 404


def test_library_returns_only_latest_version_with_exact_filters_and_bounded_reads(hci_api):
    h = hci_api
    first = instrument(h)
    empty = instrument(h, code="EMPTY")
    old = data(
        h.request("POST", f"/content/instruments/{first['id']}/versions", json=draft_body("Old")),
        201,
    )
    current = data(
        h.request(
            "POST", f"/content/instruments/{first['id']}/versions", json=draft_body("Current")
        ),
        201,
    )
    statements = []

    def record(_connection, _cursor, statement, *_args):
        statements.append(statement)

    event.listen(h.engine, "before_cursor_execute", record)
    try:
        response = h.request("GET", "/content/instruments?page_size=1")
        payload = response.json()
    finally:
        event.remove(h.engine, "before_cursor_execute", record)
    assert response.status_code == 200
    assert payload["meta"]["total"] == 2 and len(payload["data"]) == 1
    populated = data(h.request("GET", "/content/instruments?state=draft"))
    assert len(populated) == 1 and populated[0]["latest_version"] == {
        "id": current["id"],
        "label": "Current",
        "sequence": 2,
        "status": "draft",
        "item_count": 1,
    }
    assert old["id"] != current["id"]
    assert [
        row["id"] for row in data(h.request("GET", "/content/instruments?state=no_versions"))
    ] == [empty["id"]]
    assert data(h.request("GET", "/content/instruments?state=published")) == []
    assert not any(
        "hci_content_versions.items" in sql or "hci_assessor_materials" in sql for sql in statements
    )
    assert len([sql for sql in statements if "SELECT" in sql.upper()]) <= 4
