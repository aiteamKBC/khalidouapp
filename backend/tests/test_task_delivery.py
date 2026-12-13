"""HTTP contracts against the repository's disposable, synthetic fixture."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.core.config import settings
from app.core.security import create_employee_access_token
from app.models import Employee, Project, Task, TaskBid, TaskDelivery, TaskPointEntry, Team
from test_team_authorization import team_client  # noqa: F401
from test_project_permissions import headers_for


@pytest.fixture(autouse=True)
def feature_enabled(monkeypatch):
    monkeypatch.setattr(settings, "task_points_enabled", True)


def employee_headers(data, key="employee_a"):
    employee = data[key]
    with data["session_factory"]() as db:
        db.get(Employee, employee.id).portal_access_enabled = True
        db.commit()
    return {
        "Authorization": "Bearer "
        + create_employee_access_token(employee_id=employee.id, company_id=employee.company_id)
    }


def create(client, data, *, mode="direct", employee="employee_a", extra=None):
    policy = {
        "mode": mode,
        "points": 50,
        "acceptance_criteria": "The result meets all requested checks.",
    }
    if extra:
        policy.update(extra)
    payload = {"project_id": str(data["project_a"].id), "name": "Points task", "delivery": policy}
    if mode == "direct":
        payload["assignee_employee_id"] = str(data[employee].id)
    response = client.post("/api/v1/tasks", headers=data["general_headers"], json=payload)
    assert response.status_code == 200, response.text
    return response.json()["data"]["id"]


def close_auction(data, task_id):
    with data["session_factory"]() as db:
        policy = db.scalar(select(TaskDelivery).where(TaskDelivery.task_id == UUID(task_id)))
        policy.closes_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()


def test_new_tasks_need_points_and_positive_shared_allocations(team_client):
    client, data = team_client
    assert (
        client.post(
            "/api/v1/tasks",
            headers=data["general_headers"],
            json={"project_id": str(data["project_a"].id), "name": "Missing points"},
        ).status_code
        == 400
    )
    task_id = create(client, data)
    response = client.get(f"/api/v1/tasks/{task_id}/delivery", headers=data["general_headers"])
    assert response.json()["data"]["points"] == 50
    assert response.json()["data"]["allocations"] == [
        {"employee_id": str(data["employee_a"].id), "percent": "100"}
    ]
    assert (
        client.patch(
            f"/api/v1/tasks/{task_id}", headers=data["general_headers"], json={"stage": "completed"}
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/v1/tasks/{task_id}",
            headers=data["general_headers"],
            json={"deadline": "2030-01-01"},
        ).status_code
        == 409
    )


def test_selected_auction_hides_identities_and_enforces_invitation_and_team(team_client):
    client, data = team_client
    a, shared, b = (
        employee_headers(data),
        employee_headers(data, "shared_employee"),
        employee_headers(data, "employee_b"),
    )
    task_id = create(
        client,
        data,
        mode="selected_auction",
        extra={"eligible_employee_ids": [str(data["employee_a"].id)]},
    )
    response = client.post(
        f"/api/v1/employee-portal/tasks/{task_id}/bid",
        headers=a,
        json={"points": 32, "note": "I can deliver this."},
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"]["lowest_bid"] == 32
    for denied in (shared, b):
        assert (
            client.post(
                f"/api/v1/employee-portal/tasks/{task_id}/bid", headers=denied, json={"points": 30}
            ).status_code
            == 404
        )
    listing = client.get("/api/v1/employee-portal/task-auctions", headers=a).json()["data"]
    assert listing["total"] == 1
    assert "employee_id" not in str(listing["items"][0])
    assert (
        client.get("/api/v1/employee-portal/task-auctions", headers=b).json()["data"]["total"] == 0
    )
    assert (
        client.get(f"/api/v1/tasks/{task_id}/delivery", headers=data["other_headers"]).status_code
        == 404
    )


def test_team_bids_close_price_reduction_and_manager_selection(team_client):
    client, data = team_client
    a, shared = employee_headers(data), employee_headers(data, "shared_employee")
    task_id = create(client, data, mode="team_auction")
    for headers, points in ((a, 40), (shared, 32)):
        assert (
            client.post(
                f"/api/v1/employee-portal/tasks/{task_id}/bid",
                headers=headers,
                json={"points": points},
            ).status_code
            == 200
        )
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/bid", headers=a, json={"points": 41}
        ).status_code
        == 409
    )
    bids = client.get(f"/api/v1/tasks/{task_id}/bids", headers=data["general_headers"]).json()[
        "data"
    ]["items"]
    low, high = bids
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/auction-award",
            headers=data["general_headers"],
            json={"bid_id": low["id"]},
        ).status_code
        == 409
    )
    close_auction(data, task_id)
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/bid", headers=a, json={"points": 25}
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/auction-award",
            headers=data["general_headers"],
            json={"bid_id": high["id"]},
        ).status_code
        == 400
    )
    result = client.post(
        f"/api/v1/tasks/{task_id}/auction-award",
        headers=data["general_headers"],
        json={"bid_id": low["id"]},
    )
    assert result.status_code == 200, result.text
    assert result.json()["data"]["agreed_points"] == 32
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/auction-award",
            headers=data["general_headers"],
            json={"bid_id": low["id"]},
        ).status_code
        == 409
    )


def test_testing_creativity_bonus_and_duplicate_approval(team_client):
    client, data = team_client
    a = employee_headers(data)
    task_id = create(
        client,
        data,
        extra={
            "creativity_mode": "required",
            "creativity_criteria": "Demonstrate a useful tested improvement.",
        },
    )
    submit = client.post(
        f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
        headers=a,
        json={"evidence": "Compared two options, selected the simpler one, and tested the result."},
    )
    assert submit.status_code == 200, submit.text
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=data["owner_headers"],
            json={"passed": True, "creativity_passed": True, "note": "Checked requirements"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=data["second_owner_headers"],
            json={"passed": True, "note": "Missing creative requirement"},
        ).status_code
        == 400
    )
    quality = client.post(
        f"/api/v1/tasks/{task_id}/quality-review",
        headers=data["second_owner_headers"],
        json={
            "passed": True,
            "creativity_passed": True,
            "note": "Tested the improvement and discussed alternatives.",
        },
    )
    assert quality.status_code == 200, quality.text
    path = f"/api/v1/tasks/{task_id}/approve-review"
    assert (
        client.post(path, headers=data["general_headers"], json={"bonus_percent": 20}).status_code
        == 400
    )
    response = client.post(
        path,
        headers=data["general_headers"],
        json={"bonus_percent": 20, "note": "Useful verified improvement"},
    )
    assert response.status_code == 200, response.text
    assert (
        client.post(
            path, headers=data["general_headers"], json={"bonus_percent": 20, "note": "Retry"}
        ).status_code
        == 409
    )
    history = client.get("/api/v1/employee-portal/task-history", headers=a).json()["data"]
    assert history["balance"] == 60
    with data["session_factory"]() as db:
        assert db.scalar(select(func.count()).select_from(TaskPointEntry)) == 1


def test_request_points_and_custom_permissions(team_client):
    client, data = team_client
    a = employee_headers(data)
    response = client.post(
        "/api/v1/employee-portal/tasks",
        headers=a,
        json={"project_id": str(data["project_a"].id), "name": "Requested work"},
    )
    assert response.status_code == 200, response.text
    task_id = response.json()["data"]["id"]
    assert response.json()["data"]["stage"] == "new_requests"
    path = f"/api/v1/tasks/{task_id}/approve-request"
    assert client.post(path, headers=data["owner_headers"], json={}).status_code == 403
    assert client.post(path, headers=data["general_headers"], json={}).status_code == 400
    assert (
        client.post(
            path,
            headers=data["general_headers"],
            json={
                "delivery": {
                    "points": 10,
                    "acceptance_criteria": "All expected outputs are correct.",
                }
            },
        ).status_code
        == 200
    )
    denied = headers_for(data, ["projects.view"])
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=denied,
            json={"passed": True, "note": "Denied"},
        ).status_code
        == 403
    )


def test_shared_distribution_and_append_only_corrections(team_client):
    client, data = team_client
    a = employee_headers(data)
    payload = {
        "project_id": str(data["project_a"].id),
        "name": "Shared work",
        "assignee_employee_id": str(data["employee_a"].id),
        "collaborator_employee_ids": [str(data["shared_employee"].id)],
        "delivery": {
            "points": 20,
            "acceptance_criteria": "Both parts are complete.",
            "allocations": [
                {"employee_id": str(data["employee_a"].id), "percent": 60},
                {"employee_id": str(data["shared_employee"].id), "percent": 40},
            ],
        },
    }
    result = client.post("/api/v1/tasks", headers=data["general_headers"], json=payload)
    assert result.status_code == 200, result.text
    task_id = result.json()["data"]["id"]
    helper_headers = employee_headers(data, "shared_employee")
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
            headers=helper_headers,
            json={"evidence": "Helper cannot submit the entire shared task"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
            headers=a,
            json={"evidence": "Both outputs tested"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=data["general_headers"],
            json={"passed": True, "note": "Both parts checked"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/approve-review", headers=data["general_headers"], json={}
        ).status_code
        == 200
    )
    with data["session_factory"]() as db:
        amounts = dict(db.execute(select(TaskPointEntry.employee_id, TaskPointEntry.amount)).all())
        assert amounts == {
            data["employee_a"].id: Decimal(12),
            data["shared_employee"].id: Decimal(8),
        }
    correction = {
        "employee_id": str(data["employee_a"].id),
        "amount": -2,
        "reason": "Corrected a confirmed award error",
        "request_key": "correction-123",
    }
    path = f"/api/v1/tasks/{task_id}/point-adjustments"
    assert client.post(path, headers=data["general_headers"], json=correction).status_code == 200
    assert client.post(path, headers=data["general_headers"], json=correction).status_code == 200
    assert (
        client.get("/api/v1/employee-portal/task-history", headers=a).json()["data"]["balance"]
        == 10
    )


def test_legacy_completion_bid_history_and_project_transfers_are_guarded(team_client):
    client, data = team_client
    assert (
        client.patch(
            f"/api/v1/tasks/{data['task_a'].id}",
            headers=data["general_headers"],
            json={"stage": "completed"},
        ).status_code
        == 400
    )
    task_id = create(client, data, mode="team_auction")
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/bid",
            headers=employee_headers(data),
            json={"points": 32, "note": "Private offer"},
        ).status_code
        == 200
    )
    viewer = headers_for(data, ["projects.view"])
    workspace = client.get(f"/api/v1/tasks/{task_id}/workspace", headers=viewer)
    assert workspace.status_code == 200, workspace.text
    assert "bid_submitted" not in workspace.text and "Private offer" not in workspace.text
    assert (
        client.patch(
            f"/api/v1/projects/{data['project_a'].id}",
            headers=data["general_headers"],
            json={"team_id": str(data["team_b"].id)},
        ).status_code
        == 409
    )


def test_derived_work_needs_fresh_points_approval_and_evidence_cannot_be_blank(team_client):
    client, data = team_client
    task_id = create(client, data)
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
            headers=employee_headers(data),
            json={"evidence": "   "},
        ).status_code
        == 422
    )
    duplicate = client.post(
        f"/api/v1/projects/{data['project_a'].id}/duplicate",
        headers=data["general_headers"],
        json={},
    )
    assert duplicate.status_code == 201, duplicate.text
    copied = client.get(
        f"/api/v1/projects/{duplicate.json()['data']['id']}/tasks", headers=data["general_headers"]
    ).json()["data"]
    assert copied and all(row["stage"] == "new_requests" for row in copied)
    from app.services.projects import create_next_recurring_task

    with data["session_factory"]() as db:
        task = db.get(Task, UUID(task_id))
        task.recurrence_rule = "weekly"
        next_task = create_next_recurring_task(db, task)
        assert next_task.stage == "new_requests"
        assert next_task.delivery is None


def test_shared_employee_history_is_scoped_to_managers_teams(team_client):
    client, data = team_client
    shared = data["shared_employee"]
    with data["session_factory"]() as db:
        first, second = db.get(Task, data["task_a"].id), db.get(Task, data["task_b"].id)
        first.assignee_employee_id = second.assignee_employee_id = shared.id
        db.add_all(
            [
                TaskPointEntry(
                    company_id=shared.company_id,
                    task_id=first.id,
                    employee_id=shared.id,
                    amount=10,
                    entry_key="award",
                    reason="Team A delivery",
                    admin_user_id=data["general_admin"].id,
                ),
                TaskPointEntry(
                    company_id=shared.company_id,
                    task_id=second.id,
                    employee_id=shared.id,
                    amount=100,
                    entry_key="award",
                    reason="Team B delivery",
                    admin_user_id=data["general_admin"].id,
                ),
            ]
        )
        db.commit()
    result = client.get(
        f"/api/v1/employees/{shared.id}/task-history", headers=data["owner_headers"]
    )
    assert result.status_code == 200, result.text
    assert result.json()["data"]["balance"] == 10
    assert "Team B delivery" not in result.text


def test_archive_and_feature_disable_cannot_bypass_award_guards(team_client, monkeypatch):
    client, data = team_client
    a = employee_headers(data)
    task_id = create(client, data)
    assert (
        client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
            headers=a,
            json={"evidence": "Verified delivery"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=data["general_headers"],
            json={"passed": True, "note": "Verified checks"},
        ).status_code
        == 200
    )
    monkeypatch.setattr(settings, "task_points_enabled", False)
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/approve-review", headers=data["general_headers"], json={}
        ).status_code
        == 409
    )
    with data["session_factory"]() as db:
        assert db.scalar(select(func.count()).select_from(TaskPointEntry)) == 0
        assert db.get(Task, UUID(task_id)).stage == "ready_for_review"
    monkeypatch.setattr(settings, "task_points_enabled", True)
    # Give this second work a distinct name without changing the original agreement.
    with data["session_factory"]() as db:
        db.get(Task, UUID(task_id)).name = "First archived agreement"
        db.commit()
    auction_id = create(client, data, mode="team_auction")
    client.post(f"/api/v1/employee-portal/tasks/{auction_id}/bid", headers=a, json={"points": 20})
    close_auction(data, auction_id)
    bid = client.get(f"/api/v1/tasks/{auction_id}/bids", headers=data["general_headers"]).json()[
        "data"
    ]["items"][0]
    assert (
        client.delete(f"/api/v1/tasks/{auction_id}", headers=data["general_headers"]).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/tasks/{auction_id}/auction-award",
            headers=data["general_headers"],
            json={"bid_id": bid["id"]},
        ).status_code
        == 409
    )


def test_opening_a_task_marks_only_its_owners_notices_read(team_client):
    client, data = team_client
    task_id = create(client, data)
    a = employee_headers(data)
    feed = client.get("/api/v1/agent/task-notifications", headers=data["device_headers"]).json()[
        "data"
    ]
    assert any(row["task_id"] == task_id for row in feed["items"])
    denied = client.post(
        f"/api/v1/employee-portal/tasks/{task_id}/opened",
        headers=employee_headers(data, "employee_b"),
    )
    assert denied.status_code == 404
    assert (
        client.post(f"/api/v1/employee-portal/tasks/{task_id}/opened", headers=a).status_code == 200
    )
    after = client.get("/api/v1/agent/task-notifications", headers=data["device_headers"]).json()[
        "data"
    ]
    assert not any(row["task_id"] == task_id for row in after["items"])


@pytest.mark.parametrize("archived_scope", ["task", "project", "team"])
def test_archived_work_is_removed_from_desktop_notifications(team_client, archived_scope):
    client, data = team_client
    task_id = create(client, data)
    endpoint = "/api/v1/agent/task-notifications"
    before = client.get(endpoint, headers=data["device_headers"]).json()["data"]
    assert any(row["task_id"] == task_id for row in before["items"])
    with data["session_factory"]() as db:
        task = db.get(Task, UUID(task_id))
        project = db.get(Project, task.project_id)
        target = {"task": task, "project": project, "team": db.get(Team, project.team_id)}[
            archived_scope
        ]
        target.status = "archived"
        db.commit()
    after = client.get(endpoint, headers=data["device_headers"]).json()["data"]
    assert not any(row["task_id"] == task_id for row in after["items"])
    assert after["unread_count"] < before["unread_count"]


def test_closed_auction_can_be_assigned_directly_within_its_ceiling(team_client):
    client, data = team_client
    task_id = create(client, data, mode="team_auction")
    close_auction(data, task_id)
    payload = {
        "employee_id": str(data["employee_a"].id),
        "points": 10,
        "note": "No suitable offers; urgent assigned work",
    }
    response = client.post(
        f"/api/v1/tasks/{task_id}/auction-direct", headers=data["general_headers"], json=payload
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"]["agreed_points"] == 10
    assert (
        client.post(
            f"/api/v1/tasks/{task_id}/auction-direct", headers=data["general_headers"], json=payload
        ).status_code
        == 409
    )
