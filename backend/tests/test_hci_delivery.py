from test_hci_foundation import create_hr_team, add_hr_member

"""Black-box contracts, synthetic source rules and independently worked scores."""

from datetime import UTC, datetime, timedelta
from uuid import UUID
from hashlib import sha256
from fractions import Fraction
import json

import pytest
from sqlalchemy import select
from sqlalchemy.orm import undefer

from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.security import create_jwt_token
from app.domain.hci.blueprint import choose_form
from app.domain.hci.calendar import next_opening
from app.domain.hci.scoring import score_dimensions
from app.models.hci_delivery import HciAssignment, HciScoringDefinition
from app.core.hci_private import unseal


@pytest.fixture(autouse=True)
def approved_synthetic_collection(monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_collection_enabled", True)


def source(
    h,
    code="PCO",
    module="M1",
    classification="identified",
    bilingual=False,
    human=False,
    technical_ids=None,
):
    parent = data(
        h.request(
            "POST",
            "/content/instruments",
            json={
                "code": code,
                "title": "Synthetic source",
                "module": module,
                "classification": classification,
            },
        ),
        201,
    )
    items = [
        {
            "original_id": f"Q{i}",
            "prompt": f"Synthetic statement {i}",
            "kind": "scale",
            "scale_min": 1,
            "scale_max": 10,
        }
        for i in range(1, 5)
    ]
    if bilingual:
        for item in items:
            item["prompt_ar"] = "سؤال تجريبي أصلي " + item["original_id"]
    if human:
        items = [
            {"original_id": f"Q{i}", "prompt": f"Writing task {i}", "kind": "free_text"}
            for i in range(1, 5)
        ]
    if technical_ids is not None:
        items = [
            {
                "original_id": f"TEC{i:02}",
                "prompt": f"Original role task {i}",
                "kind": "single_choice",
                "choices": [{"id": "A", "text": "First"}, {"id": "B", "text": "Second"}],
            }
            for i in technical_ids
        ]
    draft = data(
        h.request(
            "POST",
            f"/content/instruments/{parent['id']}/versions",
            json={
                "label": "fixture-v1",
                "source": {
                    "document_name": "Synthetic original",
                    "source_version": "1",
                    "sha256": "b" * 64,
                    "scientific_references": ["Synthetic reference"],
                    "instructions": "Voluntary development only",
                    **(
                        {"role_form_reference": "Synthetic common + approved role bank"}
                        if technical_ids is not None
                        else {}
                    ),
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
                "scoring_methodology": "Four source items, one reversed, minimum three valid",
                "answer_keys": [{"item_id": item["original_id"], "answer": "A"} for item in items]
                if technical_ids is not None
                else [],
            },
        )
    )
    current = data(
        h.request(
            "PUT",
            f"/versions/{draft['id']}/scoring",
            json={
                "expected_revision": current["revision"],
                "source_reference": "Synthetic source scoring section",
                "keys": {item["original_id"]: "A" for item in items}
                if technical_ids is not None
                else {},
                "dimensions": [
                    {
                        "name": "Orientation",
                        "item_ids": [item["original_id"] for item in items],
                        "reverse_ids": [] if human or technical_ids is not None else ["Q4"],
                        "method": "objective"
                        if technical_ids is not None
                        else "human"
                        if human
                        else "mean",
                        "rubric_reference": "Synthetic original rubric 0-2" if human else "",
                        "mark_min": 0 if human else 1,
                        "mark_max": 2 if human else 10,
                        "mark_step": 1,
                    }
                ],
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
    return data(
        h.request(
            "POST",
            f"/content/versions/{draft['id']}/publish",
            json={
                "expected_revision": current["revision"],
                "source_fidelity_confirmed": True,
                "rights_confirmed": True,
                "approval_reference": "Synthetic fixture approval",
            },
        )
    )


def campaign(h, version=None, **changes):
    version = version or source(h)
    current = datetime.now(UTC)
    body = {
        "version_id": version["id"],
        "title": "Synthetic development campaign",
        "purpose": "Synthetic fixture",
        "consent_text": "Voluntary fixture participation",
        "opens_at": (current - timedelta(minutes=1)).isoformat(),
        "closes_at": (current + timedelta(days=7)).isoformat(),
        "retention_days": 30,
        "request_key": "fixture-campaign-request",
    }
    body.update(changes)
    return data(h.request("POST", "/campaigns", json=body), 201), body


def assigned(h, **changes):
    c, body = campaign(h, **changes)
    c = data(
        h.request(
            "POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": c["revision"]}
        )
    )
    data(
        h.request(
            "POST",
            f"/campaigns/{c['id']}/assign",
            json={
                "expected_revision": c["revision"],
                "employee_ids": [str(h.employees["visible"].id)],
            },
        )
    )
    headers = {
        "Authorization": "Bearer "
        + create_jwt_token(
            subject=h.employees["visible"].id,
            company_id=h.company_id,
            token_type="employee_access",
            expires_delta=timedelta(minutes=30),
        )
    }

    def me(method, path, **kwargs):
        return h.client.request(
            method, "/api/v1/hci/me/assignments" + path, headers=headers, **kwargs
        )

    a = data(me("GET", ""))[0]
    return c, a, me


def test_dimension_scoring_reverse_missing_and_no_composite():
    items = [{"original_id": f"Q{i}", "kind": "scale"} for i in range(1, 5)]
    rules = {
        "dimensions": [
            {
                "name": "dimension",
                "item_ids": ["Q1", "Q2", "Q3", "Q4"],
                "reverse_ids": ["Q4"],
                "method": "mean",
            }
        ]
    }
    # 6 + 7 + 8 + (11 - 3) = 29; 29/4 = 7.25 -> 7.3.
    result = score_dimensions(items, {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3}, rules)
    assert result["dimensions"]["dimension"]["score"] == 7.3
    assert "total" not in result and "rank" not in result
    result = score_dimensions(items, {"Q1": 6, "Q2": 8}, rules)
    assert result["dimensions"]["dimension"]["score"] is None
    assert result["dimensions"]["dimension"]["required_count"] == 3
    assert (
        score_dimensions(items, {"Q1": 6, "Q2": 7, "Q3": 8}, rules)["dimensions"]["dimension"][
            "score"
        ]
        == 7
    )


def test_objective_valid_zero_is_distinct_from_nonparticipation():
    items = [
        {"original_id": "O1", "kind": "single_choice"},
        {"original_id": "O2", "kind": "single_choice"},
    ]
    rules = {
        "dimensions": [{"name": "accuracy", "item_ids": ["O1", "O2"], "method": "objective"}],
        "keys": {"O1": "B", "O2": "A"},
    }
    assert (
        score_dimensions(items, {"O1": "A", "O2": None}, rules)["dimensions"]["accuracy"]["score"]
        == 0
    )
    assert (
        score_dimensions(items, {"O1": "B", "O2": None}, rules)["dimensions"]["accuracy"]["score"]
        == 5
    )


@pytest.mark.parametrize("correct_count", [0, 1, 31, 59, 60])
def test_objective_sixty_item_score_preserves_the_source_ratio(correct_count):
    items = [{"original_id": f"O{i}", "kind": "single_choice"} for i in range(60)]
    rules = {
        "dimensions": [
            {
                "name": "accuracy",
                "item_ids": [item["original_id"] for item in items],
                "method": "objective",
            }
        ],
        "keys": {item["original_id"]: "A" for item in items},
    }
    answers = {
        item["original_id"]: "A" if i < correct_count else "B" for i, item in enumerate(items)
    }
    dimension = score_dimensions(items, answers, rules)["dimensions"]["accuracy"]
    # The master contract is 10 * correct / 60, not a one-decimal stored score.
    assert dimension["score"] == pytest.approx(float(Fraction(correct_count, 6)), abs=1e-14)
    assert dimension["valid_count"] == dimension["answered_count"] == 60
    assert dimension["state"] == "complete"


def test_joint_blueprint_rejects_individually_sufficient_but_infeasible_margins():
    items = []
    for category, quantity, difficulty in [
        ("fundamentals", 15, "easy"),
        ("role", 20, "medium"),
        ("stack", 15, "hard"),
        ("scenarios", 10, "hard"),
    ]:
        items.extend(
            {
                "original_id": f"{category}{i}",
                "prompt": f"Source {category} {i}",
                "category": category,
                "difficulty": difficulty,
            }
            for i in range(quantity)
        )
    with pytest.raises(ValueError, match="jointly"):
        choose_form(items, "junior")
    # Supply the exact independently prescribed Junior margins: 10/35/15.
    for item in items[:5]:
        item["difficulty"] = "medium"
    for item in items[-10:]:
        item["difficulty"] = "medium"
    selected = choose_form(items, "junior")
    assert len(selected) == len(set(selected)) == 60
    with pytest.raises(ValueError, match="duplicate"):
        choose_form(items + [items[0]], "junior")


def test_calendar_uses_london_calendar_days_and_keeps_weekends():
    window = next_opening(datetime(2027, 3, 19, tzinfo=UTC), "monthly_confidential")
    assert window["opens_at"] == "2027-03-20T09:00:00+00:00"
    assert window["closes_at"] == "2027-03-27T09:00:00+00:00"
    quarterly = next_opening(datetime(2027, 3, 30, tzinfo=UTC), "quarterly_pco")
    assert quarterly["opens_at"] == "2027-04-01T08:00:00+00:00"


def test_employee_end_to_end_consent_save_resume_submit_and_private_storage(hci_api):
    h = hci_api
    c, a, me = assigned(h)
    preview = data(me("GET", "/" + a["id"]))
    assert "items" not in preview and "answers" not in preview
    assert (
        me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": False}).status_code
        == 422
    )
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    original_deadline = started["deadline"]
    retry = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    assert retry["deadline"] == original_deadline
    answers = {"Q1": 6, "Q2": 7, "Q3": 8, "Q4": 3}
    saved = data(
        me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": started["revision"], "answers": answers},
        )
    )
    assert (
        me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": started["revision"], "answers": {}},
        ).status_code
        == 409
    )
    assert data(me("GET", "/" + a["id"]))["answers"] == answers
    submitted = data(
        me(
            "POST",
            f"/{a['id']}/submit",
            json={"expected_revision": saved["revision"], "answers": answers},
        )
    )
    assert submitted["status"] == "submitted"
    assert (
        data(
            me(
                "POST",
                f"/{a['id']}/submit",
                json={"expected_revision": saved["revision"], "answers": answers},
            )
        )["revision"]
        == submitted["revision"]
    )
    result = data(me("GET", "/" + a["id"]))
    assert result["result"]["dimensions"]["Orientation"]["score"] == 7.3
    assert "reverse_ids" not in str(result) and "keys" not in str(result) and "rules" not in result
    assert data(h.request("GET", f"/results/{a['id']}"))["result"] == result["result"]
    assert h.request("GET", f"/results/{a['id']}", "hr").status_code == 403
    assert h.request("GET", f"/results/{a['id']}", "foreign").status_code == 404
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment).options(
                undefer(HciAssignment.encrypted_answers), undefer(HciAssignment.encrypted_result)
            )
        )
        # A two-character ID can occur randomly inside base64 ciphertext.
        # Check the actual storage/security contract instead of random substrings.
        import json
        from app.core.hci_private import unseal

        assert json.dumps(answers, separators=(",", ":")) not in row.encrypted_answers
        assert unseal(row.encrypted_answers, row.company_id, row.id, "answers") == answers
        assert unseal(row.encrypted_result, row.company_id, row.id, "result") == result["result"]
        with pytest.raises(RuntimeError):
            unseal(row.encrypted_answers, h.other_company_id, row.id, "answers")
        with pytest.raises(RuntimeError):
            unseal(row.encrypted_answers, row.company_id, row.id, "result")
    assert me("GET", "/" + a["id"]).headers["cache-control"] == "no-store"


def test_wrong_employee_and_admin_tokens_cannot_enter_participant_attempt(hci_api):
    h = hci_api
    c, a, me = assigned(h)
    assert h.request("GET", "/me/assignments/" + a["id"]).status_code == 401
    token = create_jwt_token(
        subject=h.employees["hidden"].id,
        company_id=h.company_id,
        token_type="employee_access",
        expires_delta=timedelta(minutes=30),
    )
    response = h.client.get(
        "/api/v1/hci/me/assignments/" + a["id"], headers={"Authorization": "Bearer " + token}
    )
    assert response.status_code == 404


def test_duplicate_allocations_and_idempotent_campaign_requests(hci_api):
    h = hci_api
    c, body = campaign(h)
    assert data(h.request("POST", "/campaigns", json=body), 201)["id"] == c["id"]
    assert (
        h.request("POST", "/campaigns", json={**body, "title": "Different operation"}).status_code
        == 409
    )
    c = data(h.request("POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1}))
    request = {"expected_revision": c["revision"], "employee_ids": [str(h.employees["visible"].id)]}
    assert data(h.request("POST", f"/campaigns/{c['id']}/assign", json=request))["created"] == 1
    assert (
        data(h.request("POST", f"/campaigns/{c['id']}/assign", json=request))["already_assigned"]
        == 1
    )
    assert (
        h.request(
            "POST",
            f"/campaigns/{c['id']}/assign",
            json={**request, "employee_ids": [str(h.employees["foreign"].id)]},
        ).status_code
        == 404
    )
    assert h.request("GET", "/campaigns", "hr").status_code == 403
    assert len(data(h.request("GET", "/campaigns"))) == 1


def test_invalid_answers_do_not_echo_or_overwrite_saved_state(hci_api):
    h = hci_api
    c, a, me = assigned(h)
    start = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    for answers in [{"Q1": True}, {"Q1": 0}, {"Q1": 11}, {"Q1": "SECRET-SENTINEL"}, {"FOREIGN": 5}]:
        response = me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": start["revision"], "answers": answers},
        )
        assert response.status_code == 422 and "SECRET-SENTINEL" not in response.text
    assert data(me("GET", "/" + a["id"]))["answers"] == {}


def test_withdrawal_removes_answers_and_results_and_cannot_restart(hci_api):
    h = hci_api
    c, a, me = assigned(h)
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    saved = data(
        me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": started["revision"], "answers": {"Q1": 6}},
        )
    )
    withdrawn = data(
        me("POST", f"/{a['id']}/withdraw", json={"expected_revision": saved["revision"]})
    )
    assert withdrawn["status"] == "withdrawn"
    assert "answers" not in data(me("GET", "/" + a["id"]))
    assert (
        me(
            "POST",
            f"/{a['id']}/start",
            json={"expected_revision": withdrawn["revision"], "consent": True},
        ).status_code
        == 409
    )


def test_anonymous_and_wellbeing_collection_are_not_implied_by_admin_authority(hci_api):
    h = hci_api
    version = source(h, code="JS", module="M4", classification="anonymous")
    c, _ = campaign(h, version)
    response = h.request("POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1})
    assert (
        response.status_code == 409
        and response.json()["error"]["code"] == "HCI_ANONYMOUS_GOVERNANCE_REQUIRED"
    )
    wellbeing = source(h, code="MWB", module="M2", classification="restricted")
    c, _ = campaign(h, wellbeing, request_key="wellbeing-request")
    assert (
        h.request(
            "POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1}
        ).status_code
        == 409
    )


def test_department_policy_controls_specializations_without_guessing_from_job_title(hci_api):
    h = hci_api
    dept = create_hr_team(h, "Academic Quality", "owner")
    add_hr_member(h, dept["id"], h.employees["visible"].id)
    body = {
        "department_id": dept["id"],
        "specialization": "backend",
        "seniority": "junior",
        "expected_revision": 0,
    }
    assert h.request("PUT", f"/employees/{h.employees['visible'].id}", json=body).status_code == 422
    policy = data(
        h.request(
            "PUT",
            f"/departments/{dept['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["qa"],
                "approval_reference": "Explicit owner choice",
            },
        )
    )
    assert policy["specializations"] == ["qa"]
    assert h.request("PUT", f"/employees/{h.employees['visible'].id}", json=body).status_code == 422
    assert (
        data(
            h.request(
                "PUT",
                f"/employees/{h.employees['visible'].id}",
                json={**body, "specialization": "qa"},
            )
        )["specialization"]
        == "qa"
    )


def test_development_actions_are_scoped_revision_checked_and_do_not_change_hr(hci_api):
    h = hci_api
    payload = {
        "employee_id": str(h.employees["visible"].id),
        "title": "Agreed learning action",
        "due_at": (datetime.now(UTC) + timedelta(days=30)).isoformat(),
    }
    action = data(h.request("POST", "/actions", json=payload), 201)
    assert (
        data(h.request("GET", f"/employees/{h.employees['visible'].id}/actions"))[0]["id"]
        == action["id"]
    )
    reviewed = data(
        h.request(
            "PATCH",
            f"/actions/{action['id']}",
            json={
                "expected_revision": 1,
                "state": "completed",
                "review_note": "Reviewed with employee",
            },
        )
    )
    assert reviewed["state"] == "completed"
    assert (
        h.request(
            "PATCH",
            f"/actions/{action['id']}",
            "foreign",
            json={"expected_revision": 2, "state": "open", "review_note": ""},
        ).status_code
        == 404
    )


# Where scoring material lives: answer keys and their rationale are stored apart
# from the items (answer_keys: item_id, answer, rationale) and travel only in the
# sealed packet's "rules" ({"keys": {item_id: answer}, "dimensions": [{name,
# item_ids, reverse_ids, method}]}). None of these names may sit on an item or
# a choice in the public part of a form.
SCORING_FIELDS = frozenset(
    {
        "answer",
        "answer_key",
        "answer_keys",
        "key",
        "keys",
        "correct",
        "is_correct",
        "correct_answer",
        "correct_choice",
        "rationale",
        "reverse_ids",
        "reverse_scored",
        "weight",
        "weights",
        "score",
        "points",
        "method",
        "dimensions",
        "rules",
    }
)


def assert_public_part_has_no_scoring_material(packet: dict, form_sha256: str) -> None:
    """The fingerprint covers every packet key except "rules", and nothing else."""
    public = {key: value for key, value in packet.items() if key != "rules"}
    expected = sha256(json.dumps(public, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    assert form_sha256 == expected
    assert "rules" in packet and "rules" not in public
    assert packet["rules"].get("dimensions"), "the sealed rules hold the scoring"
    assert public["items"], "a form always has items"
    for item in public["items"]:
        assert not SCORING_FIELDS & set(item), (item["original_id"], SCORING_FIELDS & set(item))
        for choice in item.get("choices", []):
            assert not SCORING_FIELDS & set(choice), (item["original_id"], choice)


def test_public_form_fingerprint_contains_only_participant_material(hci_api):
    h = hci_api
    c, a, me = assigned(h)
    with h.factory() as db:
        row = db.scalar(select(HciAssignment).options(undefer(HciAssignment.encrypted_form)))
        packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
    assert_public_part_has_no_scoring_material(packet, row.form_sha256)


def test_collection_pause_stops_start_and_saving_but_preserves_withdrawal(hci_api, monkeypatch):
    from app.core.config import settings

    h = hci_api
    c, a, me = assigned(h)
    monkeypatch.setattr(settings, "hci_collection_enabled", False)
    assert data(me("GET", "/" + a["id"]))["collection_enabled"] is False
    assert (
        me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}).status_code
        == 409
    )
    assert (
        data(me("POST", f"/{a['id']}/withdraw", json={"expected_revision": 1}))["status"]
        == "withdrawn"
    )


def test_expired_attempt_is_not_submitted_or_scored_as_zero(hci_api, monkeypatch):
    from app.services import hci_attempts

    h = hci_api
    c, a, me = assigned(h, duration_minutes=1)
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    future = datetime.now(UTC) + timedelta(minutes=2)
    monkeypatch.setattr(hci_attempts, "now", lambda: future)
    assert (
        me(
            "POST",
            f"/{a['id']}/submit",
            json={"expected_revision": started["revision"], "answers": {}},
        ).status_code
        == 409
    )
    detail = data(me("GET", "/" + a["id"]))
    assert detail["status"] == "expired" and "result" not in detail
    assert h.request("GET", f"/results/{a['id']}").status_code == 409


def test_lost_save_acknowledgement_retries_identical_answers_without_new_revision(hci_api):
    h = hci_api
    c, a, me = assigned(h)
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    request = {"expected_revision": started["revision"], "answers": {"Q1": 8}}
    first = data(me("PUT", f"/{a['id']}/answers", json=request))
    repeated = data(me("PUT", f"/{a['id']}/answers", json=request))
    assert first["revision"] == repeated["revision"]


def test_maintenance_is_bounded_idempotent_and_never_purges_closed_campaign_responses(
    hci_api, monkeypatch
):
    # Spec 013: no automatic purge. Answers stay until HR or an admin deletes them.
    from app.services import hci_jobs

    h = hci_api
    c, a, me = assigned(h)
    first = data(h.request("POST", "/maintenance?limit=1"))
    second = data(h.request("POST", "/maintenance?limit=1"))
    assert first["notifications_created"] == 1 and second["notifications_created"] == 0
    assert data(me("GET", ""))[0]["notification"] == "available"
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    data(
        me(
            "PUT",
            f"/{a['id']}/answers",
            json={"expected_revision": started["revision"], "answers": {"Q1": 5}},
        )
    )
    data(
        h.request("POST", f"/campaigns/{c['id']}/close", json={"expected_revision": c["revision"]})
    )
    monkeypatch.setattr(hci_jobs, "now", lambda: datetime.now(UTC) + timedelta(days=40))
    result = data(h.request("POST", "/maintenance?limit=1"))
    assert "responses_purged" not in result and "reports_purged" not in result
    with h.factory() as db:
        row = db.scalar(
            select(HciAssignment).options(
                undefer(HciAssignment.encrypted_answers), undefer(HciAssignment.encrypted_result)
            )
        )
        assert row.encrypted_answers is not None and row.status == "expired"


def test_confidential_collection_requires_separate_environment_and_governance(hci_api):
    h = hci_api
    version = source(h, code="PSY", module="M2", classification="restricted")
    c, _ = campaign(h, version, governance_reference="Synthetic confidential protocol")
    response = h.request("POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1})
    assert (
        response.status_code == 409
        and response.json()["error"]["code"] == "HCI_CONFIDENTIAL_COLLECTION_PAUSED"
    )


@pytest.mark.parametrize("complete", [True, False])
def test_human_marking_requires_retained_response_and_exact_source_rubric(hci_api, complete):
    h = hci_api
    version = source(h, human=True)
    c, a, me = assigned(h, version=version)
    started = data(me("POST", f"/{a['id']}/start", json={"expected_revision": 1, "consent": True}))
    answers = (
        {"Q1": "First original response", "Q2": "Second response", "Q3": "Third response"}
        if complete
        else {"Q1": "Only one response"}
    )
    submitted = data(
        me(
            "POST",
            f"/{a['id']}/submit",
            json={"expected_revision": started["revision"], "answers": answers},
        )
    )
    path = f"/results/{a['id']}/human-responses"
    assert h.request("GET", path, "hr").status_code == 403
    assert h.request("GET", path, "foreign").status_code == 404
    review = data(h.request("GET", path))
    assert review["dimensions"][0]["responses"][0]["answer"] == answers["Q1"]
    assert "keys" not in review and h.request("GET", path).headers["cache-control"] == "no-store"
    body = {
        "expected_revision": submitted["revision"],
        "dimension": "Orientation",
        "score": 0,
        "rubric_reference": "Synthetic original rubric 0-2",
    }
    mark_path = f"/results/{a['id']}/mark"
    assert h.request("PUT", mark_path, json={**body, "score": 0.5}).status_code == 422
    response = h.request("PUT", mark_path, json=body)
    if complete:
        result = data(response)["result"]["dimensions"]["Orientation"]
        assert (
            result["score"] == 0
            and result["scale_max"] == 2
            and result["state"] == "assessor_reviewed"
        )
    else:
        assert (
            response.status_code == 409
            and response.json()["error"]["code"] == "HCI_RESPONSES_REQUIRED"
        )


@pytest.mark.parametrize(
    "role_ids,valid", [(list(range(1, 11)), True), (list(range(1, 10)) + [11], False)]
)
def test_original_tec_uses_common_five_and_one_intact_role_bank(hci_api, role_ids, valid):
    h = hci_api
    version = source(h, code="TEC", module="M1", technical_ids=role_ids)
    c, _ = campaign(h, version)
    response = h.request("POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1})
    if valid:
        active = data(response)
        allocated = data(
            h.request(
                "POST",
                f"/campaigns/{c['id']}/assign",
                json={
                    "expected_revision": active["revision"],
                    "employee_ids": [str(h.employees["visible"].id)],
                },
            )
        )
        assert allocated["created"] == 1
        with h.factory() as db:
            row = db.scalar(select(HciAssignment).options(undefer(HciAssignment.encrypted_form)))
            form = unseal(row.encrypted_form, row.company_id, row.id, "form")
            assert {item["original_id"] for item in form["items"]} == {
                f"TEC{i:02}" for i in range(1, 11)
            }
    else:
        assert (
            response.status_code == 409
            and response.json()["error"]["code"] == "HCI_ORIGINAL_TEC_FORM_REQUIRED"
        )
