"""A task file is never lost once accepted, and never kept once refused."""

# ruff: noqa: F811 - fixtures are imported by name
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.main import app
from app.models import TaskAttachment
from app.services import auction_task_parts as parts
from app.services.task_attachments import MAX_TASK_ATTACHMENT_BYTES
from test_auction_tasks import employee_headers, h, hci_api, new  # noqa: F401 - fixtures

SIDES = {"dashboard": "/api/v1/auction-houses", "portal": "/api/v1/employee-portal/auction-houses"}


def headers_of(h, side):
    return h.headers["lead"] if side == "dashboard" else employee_headers(h)


@pytest.mark.parametrize("side", list(SIDES))
@pytest.mark.parametrize("filename", ["a" * 250 + ".txt", "م" * 200 + ".txt"])
def test_long_attachment_names_survive_upload_and_download_on_all_server_platforms(
    h, monkeypatch, tmp_path, side, filename
):
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    path = f"{SIDES[side]}/tasks/{new(h)['id']}/attachments"
    headers = headers_of(h, side)
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(
            path,
            headers=headers,
            files={"file": (filename, b"Cross-platform storage proof", "text/plain")},
        )
        assert response.status_code == 200, response.text
        (saved,) = response.json()["data"]["attachments"]
        attachment_id = UUID(saved["id"])
        with h.factory() as db:
            attachment = db.get(TaskAttachment, attachment_id)
            assert attachment.file_name == filename
            stored = (
                settings.screenshot_storage_path.parent
                / "task-attachments"
                / attachment.storage_path
            )
            assert len(stored.name.encode("utf-8")) <= 255
            assert stored.read_bytes() == b"Cross-platform storage proof"
        downloaded = client.get(
            f"{path}/{attachment_id}/file", headers=headers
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
    h, monkeypatch, tmp_path, content, status
):
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    path = f"{SIDES['dashboard']}/tasks/{new(h)['id']}/attachments"
    response = h.client.post(
        path,
        headers=h.headers["lead"],
        files={"file": ("bounded.txt", content, "text/plain")},
    )
    assert response.status_code == status
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(TaskAttachment)) == 0
    assert not [path for path in tmp_path.rglob("*") if path.is_file()]


@pytest.mark.parametrize("commit_accepted", [False, True])
def test_attachment_storage_cleans_known_failure_but_preserves_an_accepted_commit_with_a_lost_reply(
    h, monkeypatch, tmp_path, commit_accepted
):
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")
    path = f"{SIDES['dashboard']}/tasks/{new(h)['id']}/attachments"
    original_stage = parts.stage_task_attachment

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

    monkeypatch.setattr(parts, "stage_task_attachment", stage)
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(
            path,
            headers=h.headers["lead"],
            files={"file": ("transaction.txt", b"Keep accepted data", "text/plain")},
        )
    finally:
        client.close()
    assert response.status_code == 500
    with h.factory() as db:
        rows = list(db.scalars(select(TaskAttachment)))
        assert len(rows) == int(commit_accepted)
    files = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert len(files) == int(commit_accepted)
    if commit_accepted:
        assert files[0].read_bytes() == b"Keep accepted data"


def test_attachment_disk_sync_failure_leaves_no_accepted_database_record(
    h, monkeypatch, tmp_path
):
    monkeypatch.setattr(settings, "screenshot_storage_path", tmp_path / "screenshots")

    path = f"{SIDES['dashboard']}/tasks/{new(h)['id']}/attachments"

    def disk_failure(_descriptor):
        raise OSError("Simulated disk sync failure")

    monkeypatch.setattr("app.services.task_attachments.os.fsync", disk_failure)
    client = TestClient(app, raise_server_exceptions=False)
    try:
        response = client.post(
            path,
            headers=h.headers["lead"],
            files={"file": ("durable.txt", b"Never acknowledge unsaved bytes", "text/plain")},
        )
    finally:
        client.close()
    assert response.status_code == 500
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(TaskAttachment)) == 0
    assert not [path for path in tmp_path.rglob("*") if path.is_file()]
