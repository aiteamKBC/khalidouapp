from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

import app.services.screenshot_retention as retention
from app.database.base import Base
from app.models import Company, Screenshot, TrackingSettings


class _FakeStorage:
    """Records deletions without touching the filesystem."""

    deleted: list[str] = []

    def __init__(self) -> None:
        pass

    def delete(self, path: str) -> bool:
        _FakeStorage.deleted.append(path)
        return True


@pytest.fixture()
def db_session(monkeypatch):
    monkeypatch.setattr(retention, "LocalScreenshotStorage", _FakeStorage)
    _FakeStorage.deleted = []
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    testing_session = sessionmaker(
        bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
    )
    db: Session = testing_session()
    try:
        yield db
    finally:
        db.close()


def _screenshot(company_id, captured_at):
    return Screenshot(
        company_id=company_id,
        employee_id=uuid4(),
        device_id=uuid4(),
        captured_at=captured_at,
        storage_path=f"a/b/{uuid4()}.jpg",
        thumbnail_path=f"a/b/{uuid4()}-thumb.jpg",
        mime_type="image/jpeg",
        width=100,
        height=100,
        file_size=1000,
        checksum=uuid4().hex,
        work_category="unknown",
    )


def test_cleanup_batches_and_expires_all_old_screenshots(db_session):
    company = Company(name="Retention Co", status="active")
    db_session.add(company)
    db_session.flush()
    db_session.add(
        TrackingSettings(company_id=company.id, screenshot_retention_days=30)
    )

    now = datetime(2026, 9, 10, tzinfo=UTC)
    old = now - timedelta(days=31)
    fresh = now - timedelta(hours=1)
    for _ in range(5):
        db_session.add(_screenshot(company.id, old))
    recent = _screenshot(company.id, fresh)
    db_session.add(recent)
    db_session.commit()

    # batch_size smaller than the backlog forces multiple committed batches.
    deleted = retention.cleanup_expired_screenshots(db_session, now=now, batch_size=2)

    assert deleted == 5
    expired = db_session.scalars(
        select(Screenshot).where(Screenshot.status == "expired")
    ).all()
    assert len(expired) == 5
    assert all(s.deleted_at is not None for s in expired)
    # Each expired row's file + thumbnail were handed to storage.delete.
    assert len(_FakeStorage.deleted) == 10
    # The recent screenshot is untouched.
    db_session.refresh(recent)
    assert recent.deleted_at is None
    assert recent.status != "expired"


def test_cleanup_is_idempotent_on_already_expired_rows(db_session):
    company = Company(name="Retention Co2", status="active")
    db_session.add(company)
    db_session.flush()
    db_session.add(
        TrackingSettings(company_id=company.id, screenshot_retention_days=30)
    )
    now = datetime(2026, 9, 10, tzinfo=UTC)
    db_session.add(_screenshot(company.id, now - timedelta(days=31)))
    db_session.commit()

    first = retention.cleanup_expired_screenshots(db_session, now=now)
    second = retention.cleanup_expired_screenshots(db_session, now=now)
    assert first == 1
    # Already soft-deleted rows are excluded, so a second pass does no work
    # (and cannot loop forever).
    assert second == 0


def test_retention_keeps_exact_thirty_day_boundary_and_includes_companies_without_settings(db_session):
    company = Company(name="No-settings retention fixture", status="active")
    db_session.add(company); db_session.flush()
    now = datetime(2026, 12, 11, 13, tzinfo=UTC)
    expired = _screenshot(company.id, now - timedelta(days=30, microseconds=1))
    boundary = _screenshot(company.id, now - timedelta(days=30))
    fresh = _screenshot(company.id, now - timedelta(days=29))
    db_session.add_all([expired, boundary, fresh]); db_session.commit()
    assert retention.cleanup_expired_screenshots(db_session, now=now) == 1
    for row in [boundary, fresh]:
        db_session.refresh(row); assert row.deleted_at is None


def test_orphan_cleanup_only_removes_old_owned_image_layout(tmp_path):
    import os
    from app.storage.local import LocalScreenshotStorage
    now = datetime(2026, 12, 11, 13, tzinfo=UTC)
    root = tmp_path / "screenshots"
    directory = root / str(uuid4()) / str(uuid4()) / "2026" / "10" / "14"
    directory.mkdir(parents=True)
    old = directory / f"{uuid4()}.jpg"; old.write_bytes(b"synthetic-old-image")
    os.utime(old, (now.timestamp() - 60 * 86400,) * 2)
    fresh = directory / f"{uuid4()}.jpg"; fresh.write_bytes(b"fresh-object")
    os.utime(fresh, (now.timestamp(),) * 2)
    other = directory / "private-record.json"; other.write_bytes(b"keep")
    report = retention.cleanup_orphan_screenshot_files(LocalScreenshotStorage(root), now=now)
    assert report["removed_files"] == 1 and not old.exists()
    assert fresh.exists() and other.exists()
