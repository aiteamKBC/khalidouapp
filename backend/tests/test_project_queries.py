from datetime import timedelta

from app.core.security import create_jwt_token
from app.models import AdminPermissionOverride, AdminUser, Task, TaskCollaborator, WorkSession
from test_team_authorization import team_client  # noqa: F401


def test_project_summary_counts_all_tasks_and_preserves_subminute_work(team_client):
    client, data = team_client
    project = data["project_a"]
    with data["session_factory"]() as db:
        tasks = [
            Task(
                company_id=project.company_id,
                project_id=project.id,
                name=f"Summary task {index:03}",
                stage="completed" if index < 200 else "in_progress",
                assignee_employee_id=data["employee_a"].id,
            )
            for index in range(205)
        ]
        db.add_all(tasks)
        db.flush()
        db.add(TaskCollaborator(task_id=tasks[0].id, employee_id=data["shared_employee"].id))
        existing = db.get(WorkSession, data["session_a"].id)
        existing.active_seconds = 30
        existing.idle_seconds = 0
        existing.deducted_seconds = 0
        existing.ended_at = existing.started_at + timedelta(seconds=30)
        existing.status = "ended"
        db.add(
            WorkSession(
                company_id=project.company_id,
                employee_id=data["employee_a"].id,
                device_id=existing.device_id,
                team_id=project.team_id,
                project_id=project.id,
                task_id=tasks[0].id,
                started_at=existing.ended_at,
                ended_at=existing.ended_at + timedelta(seconds=30),
                status="ended",
                active_seconds=30,
                idle_seconds=0,
                deducted_seconds=0,
            )
        )
        db.commit()
    response = client.get(
        "/api/v1/project-summaries",
        params={"project_id": str(project.id)},
        headers=data["owner_headers"],
    )
    assert response.status_code == 200
    summary = response.json()["data"][0]
    assert summary["task_count"] == 206
    assert summary["progress"] == 98
    assert summary["progress_task_count"] == 206
    assert summary["completed_task_count"] == 200
    assert summary["tracked_seconds"] == 60
    assert summary["member_count"] == 2
    assert {member["id"] for member in summary["members"]} == {
        str(data["employee_a"].id),
        str(data["shared_employee"].id),
    }


def test_project_summaries_never_include_other_teams_or_companies(team_client):
    client, data = team_client
    ids = [("project_id", str(data["project_a"].id)), ("project_id", str(data["project_b"].id))]
    response = client.get("/api/v1/project-summaries", params=ids, headers=data["owner_headers"])
    assert response.status_code == 200
    assert [row["project_id"] for row in response.json()["data"]] == [str(data["project_a"].id)]
    response = client.get("/api/v1/project-summaries", params=ids, headers=data["other_headers"])
    assert response.status_code == 200 and response.json()["data"] == []


def test_project_summary_request_requires_a_bounded_explicit_selection(team_client):
    client, data = team_client
    assert (
        client.get("/api/v1/project-summaries", headers=data["general_headers"]).status_code == 422
    )
    assert (
        client.get(
            "/api/v1/project-summaries",
            params=[("project_id", str(data["project_a"].id))] * 101,
            headers=data["general_headers"],
        ).status_code
        == 422
    )


def test_project_summary_does_not_expose_names_without_people_access(team_client):
    client, data = team_client
    with data["session_factory"]() as db:
        admin = AdminUser(
            company_id=data["general_admin"].company_id,
            name="Projects only",
            email="projectsonly@example.com",
            password_hash="unused",
            role="team_owner",
            status="active",
            permission_mode="custom",
            data_scope="company",
        )
        db.add(admin)
        db.flush()
        db.add(
            AdminPermissionOverride(
                company_id=admin.company_id,
                admin_user_id=admin.id,
                permission_key="projects.view",
                allowed=True,
            )
        )
        task = db.get(Task, data["task_a"].id)
        task.assignee_employee_id = data["employee_a"].id
        db.commit()
        token = create_jwt_token(
            subject=admin.id,
            company_id=admin.company_id,
            token_type="access",
            expires_delta=timedelta(minutes=10),
            extra_claims={"role": admin.role},
        )
    response = client.get(
        "/api/v1/project-summaries",
        params={"project_id": str(data["project_a"].id)},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    summary = response.json()["data"][0]
    assert summary["member_count"] == 1
    assert summary["members"] == [{"id": str(data["employee_a"].id), "name": None}]


def test_task_pages_use_stable_ids_and_include_every_assignment(team_client):
    client, data = team_client
    project = data["project_a"]
    with data["session_factory"]() as db:
        db.add_all(
            [
                Task(
                    company_id=project.company_id,
                    project_id=project.id,
                    name=f"Paged task {index:03}",
                )
                for index in range(205)
            ]
        )
        db.commit()
    params = {"project_id": str(project.id), "sort": "id", "page_size": 200}
    first = client.get(
        "/api/v1/tasks", params={**params, "page": 1}, headers=data["owner_headers"]
    ).json()
    second = client.get(
        "/api/v1/tasks", params={**params, "page": 2}, headers=data["owner_headers"]
    ).json()
    ids = [task["id"] for page in [first, second] for task in page["data"]]
    assert first["meta"]["total"] == 206
    assert len(ids) == len(set(ids)) == 206
    assert ids == sorted(ids)
    with data["session_factory"]() as db:
        task = db.get(Task, data["task_a"].id)
        task.stage = "completed"
        task.position = 9000
        db.commit()
    stable = client.get(
        "/api/v1/tasks", params={**params, "page": 2}, headers=data["owner_headers"]
    ).json()
    assert [task["id"] for task in stable["data"]] == [task["id"] for task in second["data"]]
