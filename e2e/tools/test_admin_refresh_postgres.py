"""Credential races run only in the guarded, disposable PostgreSQL harness."""

# ruff: noqa: F811
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import delete, func, select

from app.core.security import hash_password, hash_token
from app.models import AdminPasswordResetToken, AdminRefreshToken, AdminUser
from test_hci_foundation import hci_api  # noqa: F401
from test_admin_refresh_retry import issue, refused


@pytest.fixture()
def refresh_pg(hci_api):
    h = hci_api
    if h.engine.dialect.name != "postgresql":
        pytest.skip("Use the guarded PostgreSQL contract harness.")
    yield h
    with h.factory() as db:
        db.execute(delete(AdminRefreshToken).where(
            AdminRefreshToken.company_id.in_([h.company_id, h.other_company_id])
        ))
        db.commit()


def race(first, second):
    barrier = Barrier(2)
    def run(operation):
        barrier.wait(timeout=10)
        return operation()
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(run, operation) for operation in (first, second)]
        return [job.result(timeout=25) for job in jobs]


def refresh(h, token, nonce):
    return h.client.post("/api/v1/auth/refresh", json={
        "refresh_token": token, "request_id": str(nonce),
    })


def test_parallel_refresh_retries_return_the_same_child(refresh_pg):
    h = refresh_pg
    original, nonce = issue(h), uuid4()
    responses = race(lambda: refresh(h, original["refresh_token"], nonce),
                     lambda: refresh(h, original["refresh_token"], nonce))
    assert [r.status_code for r in responses] == [200, 200]
    assert responses[0].json()["data"] == responses[1].json()["data"]
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AdminRefreshToken).where(
            AdminRefreshToken.admin_user_id == h.admins["owner"].id,
            AdminRefreshToken.revoked_at.is_(None),
        )) == 1


def test_first_refresh_racing_stale_logout_leaves_no_recoverable_child(refresh_pg):
    h = refresh_pg
    original, nonce = issue(h), uuid4()
    rotated, logged_out = race(
        lambda: refresh(h, original["refresh_token"], nonce),
        lambda: h.client.post("/api/v1/auth/logout", json={"refresh_token": original["refresh_token"]}),
    )
    assert logged_out.status_code == 200
    assert rotated.status_code in {200, 401}
    refused(h, original["refresh_token"], nonce)
    if rotated.status_code == 200:
        refused(h, rotated.json()["data"]["refresh_token"], uuid4())


@pytest.mark.parametrize("reset", [False, True])
def test_refresh_racing_self_password_revocation_cannot_escape(refresh_pg, reset):
    h = refresh_pg
    with h.factory() as db:
        db.get(AdminUser, h.admins["owner"].id).password_hash = hash_password("Old-Password-123")
        if reset:
            db.add(AdminPasswordResetToken(
                company_id=h.company_id, admin_user_id=h.admins["owner"].id,
                token_hash=hash_token("synthetic-pg-reset-token-123456789"),
                expires_at=datetime.now(UTC) + timedelta(minutes=5),
            ))
        db.commit()
    original, nonce = issue(h), uuid4()
    rotated, changed = race(
        lambda: refresh(h, original["refresh_token"], nonce),
        lambda: h.client.post(
            "/api/v1/auth/reset-password" if reset else "/api/v1/auth/change-password",
            headers=h.headers["owner"],
            json={"token": "synthetic-pg-reset-token-123456789", "new_password": "New-Password-456"}
            if reset else {"current_password": "Old-Password-123", "new_password": "New-Password-456"},
        ),
    )
    assert changed.status_code == 200
    assert rotated.status_code in {200, 401}
    refused(h, original["refresh_token"], nonce)
    if rotated.status_code == 200:
        refused(h, rotated.json()["data"]["refresh_token"], uuid4())


def test_refresh_racing_actual_archive_stays_revoked(refresh_pg):
    h = refresh_pg
    original, nonce = issue(h, "hr"), uuid4()
    rotated, archived = race(
        lambda: refresh(h, original["refresh_token"], nonce),
        lambda: h.client.post(
            f"/api/v1/people/admin/{h.admins['hr'].id}/archive", headers=h.headers["owner"],
            json={"reason": "resigned", "last_working_day": datetime.now(UTC).date().isoformat()},
        ),
    )
    assert archived.status_code == 200
    assert rotated.status_code in {200, 401}
    refused(h, original["refresh_token"], nonce)
    if rotated.status_code == 200:
        refused(h, rotated.json()["data"]["refresh_token"], uuid4())


def test_forgot_and_reset_password_share_a_non_deadlocking_order(refresh_pg, monkeypatch):
    from app.api.v1 import auth as routes
    h = refresh_pg
    # Delivery is outside the credential-lock contract; no test email is sent.
    monkeypatch.setattr(routes, "ensure_email_allowed", lambda *a, **k: None)
    monkeypatch.setattr(routes, "enqueue_admin_password_reset_link_email", lambda *a, **k: None)
    raw = "synthetic-pg-reset-race-token-123456789"
    email = "refresh-lock@example.com"
    with h.factory() as db:
        db.get(AdminUser, h.admins["owner"].id).email = email
        db.add(AdminPasswordResetToken(
            company_id=h.company_id, admin_user_id=h.admins["owner"].id,
            token_hash=hash_token(raw), expires_at=datetime.now(UTC) + timedelta(minutes=5),
        ))
        db.commit()
    forgot, reset = race(
        lambda: h.client.post("/api/v1/auth/forgot-password", json={"email": email}),
        lambda: h.client.post("/api/v1/auth/reset-password", json={
            "token": raw, "new_password": "New-Password-456",
        }),
    )
    assert forgot.status_code == 200
    assert reset.status_code in {200, 400}


def test_refresh_racing_actual_demotion_stays_revoked(refresh_pg):
    h = refresh_pg
    original, nonce = issue(h, "hr"), uuid4()
    rotated, demoted = race(
        lambda: refresh(h, original["refresh_token"], nonce),
        lambda: h.client.patch(
            f"/api/v1/people/admin/{h.admins['hr'].id}/role",
            headers=h.headers["owner"], json={"role": "employee"},
        ),
    )
    assert demoted.status_code == 200
    assert rotated.status_code in {200, 401}
    refused(h, original["refresh_token"], nonce)
    if rotated.status_code == 200:
        refused(h, rotated.json()["data"]["refresh_token"], uuid4())


def test_actual_delete_does_not_restore_archived_refresh_recovery(refresh_pg):
    h = refresh_pg
    original, nonce = issue(h, "hr"), uuid4()
    assert refresh(h, original["refresh_token"], nonce).status_code == 200
    archived = h.client.post(
        f"/api/v1/people/admin/{h.admins['hr'].id}/archive", headers=h.headers["owner"],
        json={"reason": "resigned", "last_working_day": datetime.now(UTC).date().isoformat()},
    )
    assert archived.status_code == 200
    rotated, deleted = race(
        lambda: refresh(h, original["refresh_token"], nonce),
        lambda: h.client.delete(
            f"/api/v1/people/admin/{h.admins['hr'].id}", headers=h.headers["owner"],
        ),
    )
    assert deleted.status_code == 200
    assert rotated.status_code == 401
    refused(h, original["refresh_token"], nonce)
