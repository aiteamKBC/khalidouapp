"""Real task row-lock contracts, only in the existing disposable PG harness."""

# ruff: noqa: F811
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from threading import Barrier
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.core.config import settings
from app.core.security import create_employee_access_token
from app.models import (
    Employee,
    Project,
    Task,
    TaskBid,
    TaskDelivery,
    TaskPointEntry,
    TeamMember,
)
from test_hci_foundation import hci_api  # noqa: F401


@pytest.fixture()
def delivery_pg(hci_api, monkeypatch):
    h = hci_api
    if h.engine.dialect.name != "postgresql":
        pytest.skip("Run through the guarded PostgreSQL contract harness.")
    monkeypatch.setattr(settings, "task_points_enabled", True)
    with h.factory() as db:
        team_id = db.scalar(
            select(TeamMember.team_id).where(
                TeamMember.employee_id == h.employees["visible"].id
            )
        )
        employee = db.get(Employee, h.employees["visible"].id)
        employee.portal_access_enabled = True
        project = Project(
            company_id=h.company_id,
            team_id=team_id,
            name="Task concurrency",
            status="active",
        )
        db.add(project)
        db.commit()
        h.project_id = project.id
    token = create_employee_access_token(
        employee_id=h.employees["visible"].id, company_id=h.company_id
    )
    h.employee_headers = {"Authorization": f"Bearer {token}"}
    return h


def create_auction(h):
    response = h.client.post(
        "/api/v1/tasks",
        headers=h.headers["owner"],
        json={
            "project_id": str(h.project_id),
            "name": "Concurrent auction",
            "delivery": {
                "mode": "team_auction",
                "points": 50,
                "acceptance_criteria": "All required outputs tested.",
            },
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]["id"]


def race(first, second):
    gate = Barrier(2)

    def run(operation):
        gate.wait(timeout=10)
        return operation()

    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(run, operation) for operation in (first, second)]
        return [job.result(timeout=25) for job in jobs]


def close(h, task_id):
    with h.factory() as db:
        policy = db.scalar(
            select(TaskDelivery).where(TaskDelivery.task_id == UUID(task_id))
        )
        policy.closes_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()


def test_concurrent_bid_updates_preserve_one_lowest_offer(delivery_pg):
    h = delivery_pg
    task_id = create_auction(h)
    path = f"/api/v1/employee-portal/tasks/{task_id}/bid"
    responses = race(
        lambda: h.client.post(path, headers=h.employee_headers, json={"points": 32}),
        lambda: h.client.post(path, headers=h.employee_headers, json={"points": 30}),
    )
    assert all(response.status_code in {200, 409} for response in responses), [
        response.text for response in responses
    ]
    with h.factory() as db:
        policy = db.scalar(
            select(TaskDelivery).where(TaskDelivery.task_id == UUID(task_id))
        )
        offers = db.scalars(
            select(TaskBid).where(TaskBid.delivery_id == policy.id)
        ).all()
        assert len(offers) == 1 and offers[0].points == 30


def test_concurrent_selection_and_final_approval_post_once(delivery_pg):
    h = delivery_pg
    task_id = create_auction(h)
    assert (
        h.client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/bid",
            headers=h.employee_headers,
            json={"points": 32},
        ).status_code
        == 200
    )
    close(h, task_id)
    bid = h.client.get(
        f"/api/v1/tasks/{task_id}/bids", headers=h.headers["owner"]
    ).json()["data"]["items"][0]
    select_path = f"/api/v1/tasks/{task_id}/auction-award"
    selections = race(
        lambda: h.client.post(
            select_path, headers=h.headers["owner"], json={"bid_id": bid["id"]}
        ),
        lambda: h.client.post(
            select_path, headers=h.headers["hr"], json={"bid_id": bid["id"]}
        ),
    )
    assert sorted(response.status_code for response in selections) == [200, 409], [
        response.text for response in selections
    ]
    assert (
        h.client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
            headers=h.employee_headers,
            json={"evidence": "All outputs independently checked"},
        ).status_code
        == 200
    )
    assert (
        h.client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=h.headers["owner"],
            json={"passed": True, "note": "Verified requirements"},
        ).status_code
        == 200
    )
    approve_path = f"/api/v1/tasks/{task_id}/approve-review"
    approvals = race(
        lambda: h.client.post(
            approve_path,
            headers=h.headers["owner"],
            json={"bonus_percent": 20, "note": "Excellent tested delivery"},
        ),
        lambda: h.client.post(
            approve_path,
            headers=h.headers["hr"],
            json={"bonus_percent": 20, "note": "Excellent tested delivery"},
        ),
    )
    assert sorted(response.status_code for response in approvals) == [200, 409], [
        response.text for response in approvals
    ]
    with h.factory() as db:
        entries = db.scalars(
            select(TaskPointEntry).where(TaskPointEntry.task_id == UUID(task_id))
        ).all()
        assert len(entries) == 1 and entries[0].amount == Decimal("38.40")
        assert db.get(Task, UUID(task_id)).stage == "completed"


def test_concurrent_approval_and_return_share_task_first_lock_order(delivery_pg):
    h = delivery_pg
    response = h.client.post(
        "/api/v1/tasks",
        headers=h.headers["owner"],
        json={
            "project_id": str(h.project_id),
            "name": "Concurrent review",
            "assignee_employee_id": str(h.employees["visible"].id),
            "delivery": {"points": 10, "acceptance_criteria": "Outputs checked"},
        },
    )
    assert response.status_code == 200, response.text
    task_id = response.json()["data"]["id"]
    assert (
        h.client.post(
            f"/api/v1/employee-portal/tasks/{task_id}/submit-delivery",
            headers=h.employee_headers,
            json={"evidence": "Outputs tested"},
        ).status_code
        == 200
    )
    assert (
        h.client.post(
            f"/api/v1/tasks/{task_id}/quality-review",
            headers=h.headers["owner"],
            json={"passed": True, "note": "Verified requirements"},
        ).status_code
        == 200
    )
    results = race(
        lambda: h.client.post(
            f"/api/v1/tasks/{task_id}/approve-review",
            headers=h.headers["owner"],
            json={},
        ),
        lambda: h.client.post(
            f"/api/v1/tasks/{task_id}/return-review",
            headers=h.headers["hr"],
            json={"note": "One more correction", "target_stage": "in_progress"},
        ),
    )
    assert sorted(response.status_code for response in results) == [200, 409], [
        response.text for response in results
    ]
    with h.factory() as db:
        task = db.get(Task, UUID(task_id))
        count = db.scalar(
            select(func.count())
            .select_from(TaskPointEntry)
            .where(TaskPointEntry.task_id == task.id)
        )
        assert (task.stage, count) in {("completed", 1), ("in_progress", 0)}
