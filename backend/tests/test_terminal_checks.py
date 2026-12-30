from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.deps import get_current_admin
from app.core.config import settings
from app.database.session import get_db
from app.main import app
from app.models import AdminUser, AuditLog
from app.models.admin_permission_override import AdminPermissionOverride
from app.services import terminal_checks as checks


def test_hr_download_has_own_name_and_no_employee_update(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "desktop_installer_path", tmp_path / "KhaliduoSetup.exe")
    monkeypatch.setattr(settings, "desktop_update_directory", tmp_path)
    settings.desktop_installer_path.write_bytes(b"employee")
    hr = tmp_path / "KhaliduoHRSetup.exe"
    client = TestClient(app)
    assert client.get("/api/v1/downloads/windows/hr").status_code == 503
    hr.write_bytes(b"hr")
    response = client.get("/api/v1/downloads/windows/hr")
    assert response.content == b"hr"
    assert response.headers["content-disposition"] == 'attachment; filename="KhaliduoHRSetup.exe"'
    assert response.headers["cache-control"] == "no-store"
    assert client.get("/api/v1/downloads/windows").content == b"employee"
    assert client.get("/api/v1/updates/windows/KhaliduoHRSetup.exe").status_code == 404


BASE = "/api/v1/terminal-checks"


@pytest.fixture
def office():
    # Test-only, in-memory tables. Never touch configured databases or run app startup.
    engine = create_engine(
        "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    for table in (AdminUser, AdminPermissionOverride, AuditLog):
        table.__table__.create(engine)
    with Session(engine, expire_on_commit=False) as db:
        user = AdminUser(
            company_id=uuid4(),
            name="Test",
            email="test@example.invalid",
            password_hash="unused",
            status="active",
            role="hr",
            data_scope="company",
        )
        db.add(user)
        db.commit()
        before = app.dependency_overrides.copy()
        app.dependency_overrides[get_db] = lambda: db
        app.dependency_overrides[get_current_admin] = lambda: user
        try:
            yield TestClient(app), db, user
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(before)
    engine.dispose()


@pytest.mark.parametrize("version", ["1.0.0", "1.0.1"])
def test_single_use_confirmation_and_safe_retry(office, version):
    client, db, user = office
    assert client.get(BASE + "/latest").json()["data"]["last"] is None
    issued = client.post(BASE + "/codes")
    assert issued.status_code == 201
    assert "no-store" in issued.headers["cache-control"]
    code = issued.json()["data"]["code"]
    query = {"check_id": str(uuid4()), "hr_version": version}
    headers = {"X-Khaliduo-Check": code}
    url = BASE + "/confirm"
    assert client.post(url, json=query).status_code == 403
    wrong_version = {**query, "hr_version": "unreleased"}
    assert client.post(url, json=wrong_version, headers=headers).status_code == 422
    for extra in ("company_id", "name", "password", "logs", "ip"):
        assert client.post(url, json={**query, extra: "x"}, headers=headers).status_code == 422
    for _ in range(2):
        result = client.post(url, json=query, headers=headers)
        assert result.json()["data"] == {"check_id": query["check_id"], "accepted": True}
    query2 = {**query, "check_id": str(uuid4())}
    assert client.post(url, json=query2, headers=headers).status_code == 403
    rows = db.scalars(select(AuditLog)).all()
    assert len(rows) == 2
    assert all(code not in str(vars(row)) for row in rows)
    assert all(row.ip_address is None for row in rows)
    latest = client.get(BASE + "/latest").json()["data"]["last"]
    assert latest["check_id"] == query["check_id"]
    assert latest["hr_version"] == version
    other = "1.0.0" if version == "1.0.1" else "1.0.1"
    assert client.post(url, json={**query, "hr_version": other}, headers=headers).status_code == 403
    user.company_id = uuid4()
    db.commit()
    assert client.get(BASE + "/latest").json()["data"]["last"] is None
    assert client.post(url, json=query, headers=headers).status_code == 403


@pytest.mark.parametrize("change", ["expired", "role", "scope", "revoked", "inactive"])
def test_recheck_issuer_and_expiry(office, change):
    client, db, user = office
    code = client.post(BASE + "/codes").json()["data"]["code"]
    if change == "expired":
        db.scalar(select(AuditLog)).created_at = datetime.now(UTC) - timedelta(minutes=10)
    elif change == "scope":
        user.data_scope = "assigned_teams"
    elif change == "role":
        user.role = "team_owner"
    elif change == "revoked":
        user.permission_mode = "custom"
    else:
        user.status = "inactive"
    db.commit()
    if change != "expired":
        assert client.post(BASE + "/codes").status_code == 403
        assert client.get(BASE + "/latest").status_code == 403
    response = client.post(
        BASE + "/confirm",
        headers={"X-Khaliduo-Check": code},
        json={"check_id": str(uuid4()), "hr_version": "1.0.0"},
    )
    assert response.status_code == 403
    assert not db.scalar(select(AuditLog).where(AuditLog.action == checks.REPORTED))


def test_code_and_report_require_admin(office):
    client, _, _ = office
    del app.dependency_overrides[get_current_admin]
    assert client.post(BASE + "/codes").status_code == 401
    assert client.get(BASE + "/latest").status_code == 401
