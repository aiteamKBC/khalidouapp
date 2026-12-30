import pytest
from sqlalchemy import event

from app.core.config import settings
from app.models import Task
from test_team_authorization import team_client  # noqa: F401


@pytest.fixture(autouse=True)
def houses(monkeypatch):
    monkeypatch.setattr(settings, "auction_houses_enabled", True)


def test_employee_task_preview_finds_assignments_beyond_the_company_first_page(team_client):
    client, data = team_client
    employee = data["employee_a"]
    with data["session_factory"]() as db:
        db.add_all(
            [
                Task(
                    company_id=employee.company_id,
                    house_id=data["house_a"].id,
                    name=f"AAA unrelated {number:03}",
                )
                for number in range(205)
            ]
        )
        assigned = [
            Task(
                company_id=employee.company_id,
                house_id=data["house_a"].id,
                name=f"ZZZ assigned {number}",
                assignee_employee_id=employee.id,
            )
            for number in range(6)
        ]
        db.add_all(assigned)
        db.flush()
        db.commit()
    response = client.get(
        f"/api/v1/employees/{employee.id}/task-preview", headers=data["general_headers"]
    )
    assert response.status_code == 200
    result = response.json()["data"]
    assert result["total"] == 6
    assert [item["name"] for item in result["items"]] == [f"ZZZ assigned {i}" for i in range(5)]
    assert set(result["items"][0]) == {
        "id",
        "name",
        "stage",
        "priority",
        "project_name",
        "team_name",
    }


def test_employee_task_preview_rejects_other_employees_and_tenants(team_client):
    client, data = team_client
    assert (
        client.get(
            f"/api/v1/employees/{data['employee_b'].id}/task-preview", headers=data["owner_headers"]
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/employees/{data['other_employee'].id}/task-preview",
            headers=data["general_headers"],
        ).status_code
        == 404
    )


def test_employee_task_preview_does_not_load_task_relationships(team_client):
    client, data = team_client
    with data["session_factory"]() as db:
        task = db.get(Task, data["task_a"].id)
        task.assignee_employee_id = data["employee_a"].id
        db.commit()
        engine = db.get_bind()
    queries = []

    def capture(_conn, _cursor, statement, _parameters, _context, _many):
        if statement.lstrip().lower().startswith("select"):
            queries.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        result = client.get(
            f"/api/v1/employees/{data['employee_a'].id}/task-preview",
            headers=data["general_headers"],
        )
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert result.status_code == 200
    assert result.json()["data"]["total"] == 1
    assert len(queries) <= 5


def test_employee_task_preview_leaves_out_archived_and_finished_work_and_is_empty_while_houses_are_off(
    team_client, monkeypatch
):
    client, data = team_client
    employee = data["employee_a"]
    with data["session_factory"]() as db:
        for name, status, stage in (
            ("Kept", "active", "working"),
            ("Archived", "archived", "working"),
            ("Finished", "active", "done"),
        ):
            db.add(
                Task(
                    company_id=employee.company_id, house_id=data["house_a"].id, name=name,
                    status=status, stage=stage, assignee_employee_id=employee.id,
                )
            )
        db.commit()
    path = f"/api/v1/employees/{employee.id}/task-preview"
    shown = client.get(path, headers=data["owner_headers"]).json()["data"]
    assert (shown["total"], shown["items"][0]["name"]) == (1, "Kept")
    assert shown["items"][0]["project_name"] == "House A"
    monkeypatch.setattr(settings, "auction_houses_enabled", False)
    off = client.get(path, headers=data["owner_headers"]).json()["data"]
    assert off == {"items": [], "total": 0}
