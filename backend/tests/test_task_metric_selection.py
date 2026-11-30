from datetime import timedelta

import pytest

from app.models import Project, Task, WorkSession
from app.services import project_queries
from test_team_authorization import team_client  # noqa: F401


@pytest.mark.parametrize("surface", ["summary", "metrics"])
def test_invisible_default_work_does_not_rebuild_unrelated_employee_days(
    team_client, monkeypatch, surface
):
    client, data = team_client
    with data["session_factory"]() as db:
        task = db.get(Task, data["task_a"].id)
        task.name, task.assignee_employee_id, task.created_by_employee_id = (
            "General Work",
            None,
            None,
        )
        project = db.get(Project, data["project_a"].id)
        project.name = "General Work - Team A"
        db.add(
            Task(
                company_id=project.company_id,
                project_id=project.id,
                name="Visible task without work",
                stage="backlog",
            )
        )
        db.commit()

    def forbidden(*args, **kwargs):
        raise AssertionError("Hidden default work must not rebuild unrelated historical days")

    monkeypatch.setattr(project_queries, "employee_task_time_totals", forbidden)
    path = (
        f"/api/v1/project-summaries?project_id={data['project_a'].id}"
        if surface == "summary"
        else f"/api/v1/task-metrics?team_id={data['team_a'].id}&include_system_defaults=false"
    )
    response = client.get(path, headers=data["general_headers"])
    assert response.status_code == 200
    if surface == "summary":
        assert response.json()["data"][0]["tracked_seconds"] == 0
    else:
        assert response.json()["data"] == []


def test_task_metrics_can_read_one_task_without_rebuilding_another_tasks_history(
    team_client, monkeypatch
):
    client, data = team_client
    with data["session_factory"]() as db:
        task = Task(
            company_id=data["project_a"].company_id,
            project_id=data["project_a"].id,
            name="Selected task",
            stage="assigned",
        )
        db.add(task)
        db.flush()
        source = data["session_a"]
        db.add(
            WorkSession(
                company_id=task.company_id,
                employee_id=data["employee_a"].id,
                device_id=source.device_id,
                team_id=data["team_a"].id,
                project_id=task.project_id,
                task_id=task.id,
                started_at=source.started_at,
                ended_at=source.started_at + timedelta(minutes=3),
                status="ended",
                active_seconds=180,
                idle_seconds=0,
                deducted_seconds=0,
            )
        )
        db.commit()
        selected_id = task.id

    def forbidden(*args, **kwargs):
        raise AssertionError("The selected task has no idle history to rebuild")

    monkeypatch.setattr(project_queries, "employee_task_time_totals", forbidden)
    response = client.get(
        f"/api/v1/task-metrics?task_id={selected_id}", headers=data["owner_headers"]
    )
    assert response.status_code == 200
    assert response.json()["data"] == [
        {"task_id": str(selected_id), "active_seconds": 180, "idle_seconds": 0}
    ]


@pytest.mark.parametrize("other_task", ["task_b", "not-a-uuid"])
def test_task_metric_selection_cannot_expand_team_access(team_client, other_task):
    client, data = team_client
    selected = str(data[other_task].id) if other_task in data else other_task
    response = client.get(f"/api/v1/task-metrics?task_id={selected}", headers=data["owner_headers"])
    assert response.status_code == (422 if other_task == "not-a-uuid" else 200)
    if response.status_code == 200:
        assert response.json()["data"] == []


def test_project_metric_selection_does_not_rebuild_another_projects_history(
    team_client, monkeypatch
):
    client, data = team_client
    with data["session_factory"]() as db:
        project = Project(
            company_id=data["project_a"].company_id,
            team_id=data["team_a"].id,
            name="Another visible project",
            status="active",
        )
        db.add(project)
        db.commit()
        project_id = project.id

    def forbidden(*args, **kwargs):
        raise AssertionError("The selected project has no task evidence to rebuild")

    monkeypatch.setattr(project_queries, "employee_task_time_totals", forbidden)
    response = client.get(
        f"/api/v1/task-metrics?project_id={project_id}", headers=data["owner_headers"]
    )
    assert response.status_code == 200
    assert response.json()["data"] == []
    outside = client.get(
        f"/api/v1/task-metrics?project_id={data['project_b'].id}", headers=data["owner_headers"]
    )
    assert outside.status_code == 200 and outside.json()["data"] == []


def test_project_detail_header_has_its_authorized_team_name_without_a_roster_read(team_client):
    client, data = team_client
    response = client.get(f"/api/v1/projects/{data['project_a'].id}", headers=data["owner_headers"])
    assert response.status_code == 200
    assert response.json()["data"]["team_name"] == data["team_a"].name
    assert "members" not in response.json()["data"]
