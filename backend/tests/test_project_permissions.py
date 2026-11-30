from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select

from app.core.security import create_jwt_token
from app.models import AdminPermissionOverride, AdminUser, Project, Task
from test_team_authorization import team_client  # noqa: F401


def headers_for(data, permissions):
    with data["session_factory"]() as db:
        admin = AdminUser(
            company_id=data["general_admin"].company_id,
            name="Permission test",
            email="permission-test@example.com",
            password_hash="unused",
            role="general_admin",
            status="active",
            permission_mode="custom",
            data_scope="company",
        )
        db.add(admin)
        db.flush()
        db.add_all(
            [
                AdminPermissionOverride(
                    company_id=admin.company_id,
                    admin_user_id=admin.id,
                    permission_key=permission,
                    allowed=True,
                )
                for permission in permissions
            ]
        )
        db.commit()
        token = create_jwt_token(
            subject=admin.id,
            company_id=admin.company_id,
            token_type="access",
            expires_delta=timedelta(minutes=10),
            extra_claims={"role": admin.role},
        )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize(
    "surface", ["projects", "project", "tasks", "metrics", "project_tasks", "workspace", "summary"]
)
@pytest.mark.parametrize("read_only", [False, True])
def test_project_read_surfaces_require_the_project_view_capability(team_client, surface, read_only):
    client, data = team_client
    headers = headers_for(data, ["projects.view"] if read_only else [])
    paths = {
        "projects": "/projects",
        "project": f"/projects/{data['project_a'].id}",
        "tasks": "/tasks",
        "metrics": "/task-metrics",
        "project_tasks": f"/projects/{data['project_a'].id}/tasks",
        "workspace": f"/tasks/{data['task_a'].id}/workspace",
        "summary": f"/project-summaries?project_id={data['project_a'].id}",
    }
    response = client.get("/api/v1" + paths[surface], headers=headers)
    assert response.status_code == (200 if read_only else 403)


WRITE_SURFACES = [
    ("POST", "/projects", {"team_id": "team_a", "name": "Unauthorized project"}),
    ("PATCH", "/projects/{project_a}", {"name": "Unauthorized rename"}),
    ("DELETE", "/projects/{project_a}", None),
    ("POST", "/projects/{project_a}/duplicate", {"name": "Unauthorized duplicate"}),
    ("POST", "/tasks", {"project_id": "project_a", "name": "Unauthorized task"}),
    ("PATCH", "/tasks/{task_a}", {"name": "Unauthorized rename"}),
    ("DELETE", "/tasks/{task_a}", None),
    ("POST", "/tasks/{task_a}/approve-request", {"stage": "assigned"}),
    ("POST", "/tasks/{task_a}/reject-request", {"note": "Unauthorized decision"}),
    ("POST", "/tasks/{task_a}/approve-review", {"note": "Unauthorized decision"}),
    (
        "POST",
        "/tasks/{task_a}/return-review",
        {"target_stage": "in_progress", "note": "Unauthorized decision"},
    ),
    ("POST", "/tasks/{task_a}/comments", {"body": "Unauthorized comment"}),
    ("POST", "/tasks/{task_a}/dependencies", {"depends_on_task_id": "task_b"}),
    ("DELETE", "/tasks/{task_a}/dependencies/{unknown}", None),
    ("POST", "/tasks/{task_a}/checklist", {"title": "Unauthorized checklist"}),
    ("PATCH", "/tasks/{task_a}/checklist/{unknown}", {"title": "Unauthorized checklist"}),
    ("DELETE", "/tasks/{task_a}/checklist/{unknown}", None),
    ("POST", "/tasks/{task_a}/attachments", None),
]


@pytest.mark.parametrize("method,path,body", WRITE_SURFACES)
def test_project_view_only_cannot_write_through_any_project_task_surface(
    team_client, method, path, body
):
    client, data = team_client
    headers = headers_for(data, ["projects.view"])
    entities = {key: str(value.id) for key, value in data.items() if hasattr(value, "id")}
    entities["unknown"] = str(UUID(int=1))
    payload = {key: entities.get(value, value) for key, value in body.items()} if body else None
    kwargs = {"json": payload} if payload else {}
    if path.endswith("/attachments"):
        kwargs = {"files": {"file": ("denied.txt", b"denied", "text/plain")}}
    with data["session_factory"]() as db:
        before = (
            db.scalar(select(func.count()).select_from(Project)),
            db.scalar(select(func.count()).select_from(Task)),
        )
    response = client.request(
        method, "/api/v1" + path.format(**entities), headers=headers, **kwargs
    )
    assert response.status_code == 403
    with data["session_factory"]() as db:
        assert (
            db.scalar(select(func.count()).select_from(Project)),
            db.scalar(select(func.count()).select_from(Task)),
        ) == before


@pytest.mark.parametrize("permissions,expected", [([], 403), (["settings.view"], 200)])
def test_tracking_settings_cannot_bypass_the_settings_view_permission(
    team_client, permissions, expected
):
    client, data = team_client
    response = client.get("/api/v1/settings/tracking", headers=headers_for(data, permissions))
    assert response.status_code == expected


def test_tracking_settings_management_respects_its_explicit_capability(team_client):
    client, data = team_client
    headers = headers_for(data, ["settings.view"])
    assert (
        client.patch(
            "/api/v1/settings/tracking", headers=headers, json={"idle_threshold_seconds": 300}
        ).status_code
        == 403
    )
    with data["session_factory"]() as db:
        admin = db.scalar(select(AdminUser).where(AdminUser.email == "permission-test@example.com"))
        db.add(
            AdminPermissionOverride(
                company_id=admin.company_id,
                admin_user_id=admin.id,
                permission_key="settings.manage",
                allowed=True,
            )
        )
        db.commit()
    assert (
        client.patch(
            "/api/v1/settings/tracking", headers=headers, json={"idle_threshold_seconds": 300}
        ).status_code
        == 200
    )
