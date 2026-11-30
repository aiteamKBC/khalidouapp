from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.config import settings
from app.core.security import create_employee_access_token
from app.main import app
from app.models import Task, TaskAttachment
from app.api.v1 import projects as projects_api
from app.services.task_attachments import MAX_TASK_ATTACHMENT_BYTES
from sqlalchemy.exc import SQLAlchemyError
from test_team_authorization import team_client  # noqa: F401


@pytest.mark.parametrize("employee_upload", [False, True])
@pytest.mark.parametrize("filename", ["a" * 250 + ".txt", "م" * 200 + ".txt"])
def test_long_attachment_names_survive_upload_and_download_on_all_server_platforms(
    team_client, monkeypatch, tmp_path, employee_upload, filename
):
    _, data = team_client
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    task_id = data["task_a"].id
    with data["session_factory"]() as db:
        task = db.get(Task, task_id)
        task.assignee_employee_id = data["employee_a"].id
        db.commit()
    headers = data["general_headers"]
    prefix = "/api/v1"
    if employee_upload:
        prefix += "/employee-portal"
        token = create_employee_access_token(
            employee_id=data["employee_a"].id, company_id=data["employee_a"].company_id
        )
        headers = {"Authorization": f"Bearer {token}"}
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(
            f"{prefix}/tasks/{task_id}/attachments",
            headers=headers,
            files={"file": (filename, b"Cross-platform storage proof", "text/plain")},
        )
        assert response.status_code == 201, response.text
        attachment_id = UUID(response.json()["data"]["id"])
        with data["session_factory"]() as db:
            attachment = db.get(TaskAttachment, attachment_id)
            assert attachment.file_name == filename
            path = (
                settings.screenshot_storage_path.parent
                / "task-attachments"
                / attachment.storage_path
            )
            assert len(path.name.encode("utf-8")) <= 255
            assert path.read_bytes() == b"Cross-platform storage proof"
        downloaded = client.get(
            f"{prefix}/tasks/{task_id}/attachments/{attachment_id}/file", headers=headers
        )
        assert (
            downloaded.status_code == 200 and downloaded.content == b"Cross-platform storage proof"
        )
    finally:
        client.close()


@pytest.mark.parametrize(
    "content,status",
    [(b"", 400), (b"x" * (MAX_TASK_ATTACHMENT_BYTES + 1), 413)],
    ids=["empty", "over_limit"],
)
def test_invalid_task_uploads_create_no_record_or_file(
    team_client, monkeypatch, tmp_path, content, status
):
    client, data = team_client
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    response = client.post(
        f"/api/v1/tasks/{data['task_a'].id}/attachments",
        headers=data["general_headers"],
        files={"file": ("bounded.txt", content, "text/plain")},
    )
    assert response.status_code == status
    with data["session_factory"]() as db:
        assert db.scalar(select(func.count()).select_from(TaskAttachment)) == 0
    assert not [path for path in tmp_path.rglob("*") if path.is_file()]


@pytest.mark.parametrize("commit_accepted", [False, True])
def test_attachment_storage_cleans_known_failure_but_preserves_an_accepted_commit_with_a_lost_reply(
    team_client, monkeypatch, tmp_path, commit_accepted
):
    _, data = team_client
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    original_stage = projects_api.stage_task_attachment

    def stage(db, task, **kwargs):
        if not commit_accepted:

            def fail_flush():
                raise SQLAlchemyError("Simulated pre-commit database failure")

            monkeypatch.setattr(db, "flush", fail_flush)
            return original_stage(db, task, **kwargs)
        attachment = original_stage(db, task, **kwargs)
        original_commit = db.commit

        def lose_commit_reply():
            original_commit()
            raise SQLAlchemyError("Simulated reply lost after accepted commit")

        monkeypatch.setattr(db, "commit", lose_commit_reply)
        return attachment

    monkeypatch.setattr(projects_api, "stage_task_attachment", stage)
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(
            f"/api/v1/tasks/{data['task_a'].id}/attachments",
            headers=data["general_headers"],
            files={"file": ("transaction.txt", b"Keep accepted data", "text/plain")},
        )
    finally:
        client.close()
    assert response.status_code == 500
    with data["session_factory"]() as db:
        rows = list(db.scalars(select(TaskAttachment)))
        assert len(rows) == int(commit_accepted)
    files = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert len(files) == int(commit_accepted)
    if commit_accepted:
        assert files[0].read_bytes() == b"Keep accepted data"


def test_attachment_disk_sync_failure_leaves_no_accepted_database_record(
    team_client, monkeypatch, tmp_path
):
    _, data = team_client
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")

    def disk_failure(_descriptor):
        raise OSError("Simulated disk sync failure")

    monkeypatch.setattr("app.services.task_attachments.os.fsync", disk_failure)
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(
            f"/api/v1/tasks/{data['task_a'].id}/attachments",
            headers=data["general_headers"],
            files={"file": ("durable.txt", b"Never acknowledge unsaved bytes", "text/plain")},
        )
    finally:
        client.close()
    assert response.status_code == 500
    with data["session_factory"]() as db:
        assert db.scalar(select(func.count()).select_from(TaskAttachment)) == 0
    assert not [path for path in tmp_path.rglob("*") if path.is_file()]
