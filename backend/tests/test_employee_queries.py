from sqlalchemy import event

from app.models import Project, Task, TaskChecklistItem, TaskCollaborator
from test_team_authorization import team_client  # noqa: F401


def test_employee_task_preview_finds_assignments_beyond_the_company_first_page(team_client):
    client, data = team_client
    employee = data["employee_a"]
    with data["session_factory"]() as db:
        db.add_all(
            [
                Task(
                    company_id=employee.company_id,
                    project_id=data["project_a"].id,
                    name=f"AAA unrelated {number:03}",
                )
                for number in range(205)
            ]
        )
        assigned = [
            Task(
                company_id=employee.company_id,
                project_id=data["project_a"].id,
                name=f"ZZZ assigned {number}",
                assignee_employee_id=employee.id,
            )
            for number in range(6)
        ]
        db.add_all(assigned)
        db.flush()
        # Two participation paths for one task must not duplicate it.
        db.add(TaskCollaborator(task_id=assigned[0].id, employee_id=employee.id))
        db.add(
            TaskChecklistItem(
                task_id=assigned[0].id, title="Also assigned", assignee_employee_id=employee.id
            )
        )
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


def test_employee_task_preview_includes_collaborators_and_checklists_with_scoped_access(
    team_client,
):
    client, data = team_client
    employee = data["shared_employee"]
    with data["session_factory"]() as db:
        db.add(TaskCollaborator(task_id=data["task_a"].id, employee_id=employee.id))
        db.add(
            TaskChecklistItem(
                task_id=data["task_b"].id, title="Owned checklist", assignee_employee_id=employee.id
            )
        )
        db.commit()
    path = f"/api/v1/employees/{employee.id}/task-preview"
    own = client.get(path, headers=data["owner_headers"]).json()["data"]
    assert own["total"] == 1 and own["items"][0]["name"] == "Task A"
    both = client.get(path, headers=data["general_headers"]).json()["data"]
    assert both["total"] == 2
    filtered = client.get(
        path, params={"team_id": str(data["team_b"].id)}, headers=data["general_headers"]
    ).json()["data"]
    assert filtered["total"] == 1 and filtered["items"][0]["name"] == "Task B"
    forbidden = client.get(
        path, params={"team_id": str(data["team_b"].id)}, headers=data["owner_headers"]
    ).json()["data"]
    assert forbidden == {"items": [], "total": 0}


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


def test_employee_task_preview_excludes_inactive_and_system_default_tasks(team_client):
    client, data = team_client
    employee = data["employee_a"]
    with data["session_factory"]() as db:
        project = Project(
            company_id=employee.company_id, team_id=data["team_a"].id, name="General Work - team"
        )
        db.add(project)
        db.flush()
        system = Task(company_id=employee.company_id, project_id=project.id, name="General Work")
        inactive = Task(
            company_id=employee.company_id,
            project_id=project.id,
            name="Inactive",
            status="inactive",
            assignee_employee_id=employee.id,
        )
        actual = Task(
            company_id=employee.company_id,
            project_id=project.id,
            name="General Work assigned",
            assignee_employee_id=employee.id,
        )
        db.add_all([system, inactive, actual])
        db.flush()
        db.add(TaskCollaborator(task_id=system.id, employee_id=employee.id))
        db.commit()
    result = client.get(
        f"/api/v1/employees/{employee.id}/task-preview", headers=data["general_headers"]
    ).json()["data"]
    assert result["total"] == 1
    assert result["items"][0]["name"] == "General Work assigned"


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
    assert not any("task_workflow_requests" in sql for sql in queries)
