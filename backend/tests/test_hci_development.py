from datetime import UTC, datetime, timedelta

from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import assigned, approved_synthetic_collection  # noqa: F401
from app.domain.hci.calendar import notification_schedule


def test_reminder_schedule_has_independent_expected_calendar_times_and_no_backlog():
    opens = datetime(2027, 3, 25, 9, tzinfo=UTC)
    deadline = datetime(2027, 4, 1, 8, tzinfo=UTC)
    kind, following = notification_schedule(opens, deadline, opens, "Europe/London", [3, 1])
    assert kind == "available" and following == datetime(2027, 3, 29, 8, tzinfo=UTC)
    kind, following = notification_schedule(
        opens, deadline, datetime(2027, 3, 29, 9, tzinfo=UTC), "Europe/London", [3, 1]
    )
    assert kind == "due_3_days" and following == datetime(2027, 3, 31, 8, tzinfo=UTC)
    kind, following = notification_schedule(
        opens, deadline, datetime(2027, 3, 31, 9, tzinfo=UTC), "Europe/London", [3, 1]
    )
    assert kind == "due_soon" and following is None


def test_only_explicitly_shared_plan_is_visible_to_its_employee(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    campaign, assignment, me = assigned(h)
    common = {
        "employee_id": str(h.employees["visible"].id),
        "title": "Agreed source-based learning",
        "learning_need": "Practise a specific skill",
        "agreed_action": "Complete an agreed practice task",
        "responsible_owner": "Fixture coach",
        "due_at": (datetime.now(UTC) + timedelta(days=14)).isoformat(),
        "follow_up_assignment_id": assignment["id"],
    }
    private = data(h.request("POST", "/actions", json=common), 201)
    shared = data(h.request("POST", "/actions", json={**common, "shared_with_employee": True}), 201)
    reviewed = data(
        h.request(
            "PATCH",
            f"/actions/{shared['id']}",
            json={
                "expected_revision": 1,
                "state": "in_progress",
                "review_note": "PRIVATE-REVIEW-SENTINEL",
                "progress_percent": 40,
                "outcome_evidence": "PRIVATE-EVIDENCE-SENTINEL",
            },
        )
    )
    assert reviewed["progress_percent"] == 40 and reviewed["reviewed_at"]
    # The existing employee token, not an HCI admin token.
    headers = {"Authorization": me("GET", "").request.headers["Authorization"]}
    own = h.client.get("/api/v1/hci/me/development-actions", headers=headers)
    rows = data(own)
    assert [row["id"] for row in rows] == [shared["id"]]
    assert rows[0]["progress_percent"] == 40
    assert "PRIVATE-REVIEW-SENTINEL" not in own.text and "PRIVATE-EVIDENCE-SENTINEL" not in own.text
    assert "owner_admin_user_id" not in own.text
    assert private["shared_with_employee"] is False


def test_adjusted_timing_is_frozen_and_public_metadata_does_not_expose_reviewer_details(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    from test_hci_delivery import campaign as create_campaign
    from app.models.hci_delivery import HciAssignment
    from app.core.hci_private import seal, unseal
    from sqlalchemy import select
    from sqlalchemy.orm import undefer

    c, body = create_campaign(h, duration_minutes=60)
    c = data(h.request("POST", f"/campaigns/{c['id']}/activate", json={"expected_revision": 1}))
    data(
        h.request(
            "POST",
            f"/campaigns/{c['id']}/assign",
            json={
                "expected_revision": c["revision"],
                "employee_ids": [str(h.employees["visible"].id)],
                "timing_adjustments": [
                    {
                        "employee_id": str(h.employees["visible"].id),
                        "extra_minutes": 30,
                        "review_reference": "Private authorised timing record",
                    }
                ],
            },
        )
    )
    with h.factory() as db:
        row = db.scalar(select(HciAssignment).options(undefer(HciAssignment.encrypted_form)))
        assert row.duration_minutes == 90
        packet = unseal(row.encrypted_form, row.company_id, row.id, "form")
        packet["items"][0]["reviewer_reference"] = "PRIVATE-METADATA-SENTINEL"
        row.encrypted_form = seal(packet, row.company_id, row.id, "form")
        identity = row.id
        db.commit()
    from app.core.security import create_jwt_token

    headers = {
        "Authorization": "Bearer "
        + create_jwt_token(
            subject=h.employees["visible"].id,
            company_id=h.company_id,
            token_type="employee_access",
            expires_delta=timedelta(minutes=30),
        )
    }
    started = data(
        h.client.post(
            f"/api/v1/hci/me/assignments/{identity}/start",
            headers=headers,
            json={"expected_revision": 1, "consent": True},
        )
    )
    assert started["duration_minutes"] == 90
    public = h.client.get(f"/api/v1/hci/me/assignments/{identity}", headers=headers)
    assert public.status_code == 200
    assert "PRIVATE-METADATA-SENTINEL" not in public.text
    assert "Private authorised timing record" not in public.text
    with h.factory() as db:
        row = db.get(HciAssignment, identity)
        assert (row.deadline - row.started_at).total_seconds() == 90 * 60
