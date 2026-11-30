from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.config import settings
from app.core.security import create_employee_access_token
from app.main import app
from app.models import Employee, Project, Task, TaskAttachment, TaskComment, TaskDependency
from test_team_authorization import team_client  # noqa: F401


@pytest.mark.parametrize(
    "operation",
    [
        "duplicate_project",
        "admin_comment",
        "admin_dependency",
        "admin_attachment",
        "employee_comment",
        "employee_attachment",
    ],
)
def test_creation_returns_created_only_after_one_persisted_result(
    team_client, tmp_path, monkeypatch, operation
):
    _, data = team_client
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    task_id = data["task_a"].id
    with data["session_factory"]() as db:
        task = db.get(Task, task_id)
        task.assignee_employee_id = data["employee_a"].id
        employee = db.get(Employee, data["employee_a"].id)
        employee.portal_access_enabled = True
        dependency = Task(
            company_id=task.company_id,
            project_id=task.project_id,
            name="Creation prerequisite",
            stage="backlog",
        )
        db.add(dependency)
        db.commit()
        dependency_id = dependency.id
    models = {
        "duplicate_project": Project,
        "admin_comment": TaskComment,
        "employee_comment": TaskComment,
        "admin_dependency": TaskDependency,
        "admin_attachment": TaskAttachment,
        "employee_attachment": TaskAttachment,
    }
    model = models[operation]
    with data["session_factory"]() as db:
        before = db.scalar(select(func.count()).select_from(model))
    headers = data["general_headers"]
    prefix = "/api/v1"
    if operation.startswith("employee_"):
        prefix += "/employee-portal"
        token = create_employee_access_token(
            employee_id=data["employee_a"].id, company_id=data["employee_a"].company_id
        )
        headers = {"Authorization": f"Bearer {token}"}
    suffix = (
        "comments"
        if operation.endswith("comment")
        else "attachments"
        if operation.endswith("attachment")
        else "dependencies"
    )
    path = f"{prefix}/tasks/{task_id}/{suffix}"
    kwargs = {}
    if suffix == "comments":
        kwargs["json"] = {"body": "Creation response proof"}
    elif suffix == "attachments":
        kwargs["files"] = {
            "file": ("response-proof.txt", b"A recoverable attachment", "text/plain")
        }
    else:
        kwargs["json"] = {"depends_on_task_id": str(dependency_id)}
    if operation == "duplicate_project":
        path = f"/api/v1/projects/{data['project_a'].id}/duplicate"
        kwargs = {}
    # Exercise an actual HTTP 500 before the fix rather than propagating Python.
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(path, headers=headers, **kwargs)
    finally:
        client.close()
    with data["session_factory"]() as db:
        assert db.scalar(select(func.count()).select_from(model)) == before + 1
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["success"] is True
    created_id = UUID(result["data"]["id"])
    with data["session_factory"]() as db:
        created = db.get(model, created_id)
        assert created is not None
        if model is TaskAttachment:
            path = (
                settings.screenshot_storage_path.parent / "task-attachments" / created.storage_path
            )
            assert path.read_bytes() == b"A recoverable attachment"
        elif model is TaskComment:
            assert created.body == "Creation response proof"
