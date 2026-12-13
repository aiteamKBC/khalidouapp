"""Lost-response refresh recovery keeps rotation, identity and logout boundaries."""

# ruff: noqa: F811
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import delete, event, func, select

from app.core.exceptions import ApiError
from app.core.security import create_jwt_token, hash_password, hash_token
from app.models import AdminPasswordResetToken, AdminRefreshToken, AdminUser
from app.services import admin_auth
from test_hci_foundation import hci_api  # noqa: F401


@pytest.fixture()
def refresh_api(hci_api):
    yield hci_api
    with hci_api.factory() as db:
        db.execute(delete(AdminRefreshToken).where(
            AdminRefreshToken.company_id.in_([hci_api.company_id, hci_api.other_company_id])
        ))
        db.commit()


def issue(h, actor="owner"):
    with h.factory() as db:
        return admin_auth.create_admin_token_pair(db, db.get(AdminUser, h.admins[actor].id))


def rotate(h, token, nonce=None):
    with h.factory() as db:
        return admin_auth.refresh_admin_tokens(db, token, nonce)


def refused(h, token, nonce=None):
    with pytest.raises(ApiError) as failure:
        rotate(h, token, nonce)
    assert failure.value.status_code == 401


def test_lost_refresh_response_returns_one_existing_child_without_extending_it(refresh_api):
    h = refresh_api
    original, nonce = issue(h), uuid4()
    first = rotate(h, original["refresh_token"], nonce)
    with h.factory() as db:
        parent = db.scalar(select(AdminRefreshToken).where(
            AdminRefreshToken.token_hash == hash_token(original["refresh_token"])
        ))
        child = db.get(AdminRefreshToken, parent.replacement_token_id)
        before = (parent.revoked_at, child.created_at, child.expires_at)
    assert rotate(h, original["refresh_token"], nonce) == first
    with h.factory() as db:
        parent = db.get(AdminRefreshToken, parent.id)
        child = db.get(AdminRefreshToken, child.id)
        assert (parent.revoked_at, child.created_at, child.expires_at) == before
        assert db.scalar(select(func.count()).select_from(AdminRefreshToken).where(
            AdminRefreshToken.admin_user_id == h.admins["owner"].id
        )) == 2


@pytest.mark.parametrize("retry_nonce", [None, "different"])
def test_recovery_requires_the_original_request_key(refresh_api, retry_nonce):
    h = refresh_api
    original, nonce = issue(h), uuid4()
    rotate(h, original["refresh_token"], nonce)
    refused(h, original["refresh_token"], uuid4() if retry_nonce else None)


@pytest.mark.parametrize("age", [61, -5])
def test_refresh_recovery_has_a_fixed_bounded_window(refresh_api, age):
    h = refresh_api
    original, nonce = issue(h), uuid4()
    rotate(h, original["refresh_token"], nonce)
    with h.factory() as db:
        parent = db.scalar(select(AdminRefreshToken).where(
            AdminRefreshToken.token_hash == hash_token(original["refresh_token"])
        ))
        parent.revoked_at = datetime.now(UTC) - timedelta(seconds=age)
        db.commit()
    refused(h, original["refresh_token"], nonce)


@pytest.mark.parametrize("mutation", [
    "parent-expired", "child-expired", "child-revoked", "nonce-hash", "token-hash", "admin-inactive",
])
def test_recovery_never_revives_an_invalid_session(refresh_api, mutation):
    h = refresh_api
    original, nonce = issue(h), uuid4()
    rotate(h, original["refresh_token"], nonce)
    with h.factory() as db:
        parent = db.scalar(select(AdminRefreshToken).where(
            AdminRefreshToken.token_hash == hash_token(original["refresh_token"])
        ))
        child = db.get(AdminRefreshToken, parent.replacement_token_id)
        if mutation == "parent-expired":
            parent.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        elif mutation == "child-expired":
            child.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        elif mutation == "child-revoked":
            child.revoked_at = datetime.now(UTC)
        elif mutation == "nonce-hash":
            parent.rotation_request_hash = hash_token(str(uuid4()))
        elif mutation == "token-hash":
            child.token_hash = "0" * 64
        else:
            db.get(AdminUser, h.admins["owner"].id).status = "archived"
        db.commit()
    refused(h, original["refresh_token"], nonce)


@pytest.mark.parametrize("other_actor", ["hr", "foreign"])
def test_child_ownership_and_recursive_logout_stay_inside_the_company(refresh_api, other_actor):
    h = refresh_api
    original, foreign, nonce = issue(h), issue(h, other_actor), uuid4()
    rotate(h, original["refresh_token"], nonce)
    with h.factory() as db:
        parent = db.scalar(select(AdminRefreshToken).where(
            AdminRefreshToken.token_hash == hash_token(original["refresh_token"])
        ))
        foreign_row = db.scalar(select(AdminRefreshToken).where(
            AdminRefreshToken.token_hash == hash_token(foreign["refresh_token"])
        ))
        parent.replacement_token_id = foreign_row.id
        db.commit()
    refused(h, original["refresh_token"], nonce)
    with h.factory() as db:
        admin_auth.logout_admin(db, original["refresh_token"])
        assert db.get(AdminRefreshToken, foreign_row.id).revoked_at is None
    # The foreign identity remains usable; its token was never adopted/revoked.
    assert rotate(h, foreign["refresh_token"])["access_token"]


def test_stale_logout_revokes_all_descendants_even_after_the_recovery_window(refresh_api):
    h = refresh_api
    original, nonce = issue(h), uuid4()
    child = rotate(h, original["refresh_token"], nonce)
    latest = rotate(h, child["refresh_token"], uuid4())
    with h.factory() as db:
        parent = db.scalar(select(AdminRefreshToken).where(
            AdminRefreshToken.token_hash == hash_token(original["refresh_token"])
        ))
        parent.revoked_at = datetime.now(UTC) - timedelta(seconds=61)
        db.commit()
        admin_auth.logout_admin(db, original["refresh_token"])
    refused(h, latest["refresh_token"], uuid4())
    refused(h, original["refresh_token"], nonce)
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(AdminRefreshToken).where(
            AdminRefreshToken.admin_user_id == h.admins["owner"].id,
            AdminRefreshToken.revoked_at.is_(None),
        )) == 0


@pytest.mark.parametrize("reset", [False, True])
def test_self_password_change_and_reset_disable_refresh_recovery(refresh_api, reset):
    h = refresh_api
    with h.factory() as db:
        db.get(AdminUser, h.admins["owner"].id).password_hash = hash_password("Old-Password-123")
        if reset:
            db.add(AdminPasswordResetToken(
                company_id=h.company_id, admin_user_id=h.admins["owner"].id,
                token_hash=hash_token("synthetic-reset-token-123456789"),
                expires_at=datetime.now(UTC) + timedelta(minutes=5),
            ))
        db.commit()
    original, nonce = issue(h), uuid4()
    child = rotate(h, original["refresh_token"], nonce)
    response = h.client.post(
        "/api/v1/auth/reset-password" if reset else "/api/v1/auth/change-password",
        headers=h.headers["owner"],
        json={"token": "synthetic-reset-token-123456789", "new_password": "New-Password-456"}
        if reset else {"current_password": "Old-Password-123", "new_password": "New-Password-456"},
    )
    assert response.status_code == 200
    refused(h, original["refresh_token"], nonce)
    refused(h, child["refresh_token"], uuid4())


def test_rotation_rollback_keeps_the_original_credential_usable(refresh_api):
    h = refresh_api
    original, nonce = issue(h), uuid4()
    with h.factory() as db:
        def fail_commit(_session):
            raise RuntimeError("synthetic failed commit")
        event.listen(db, "before_commit", fail_commit)
        with pytest.raises(RuntimeError, match="synthetic failed commit"):
            admin_auth.refresh_admin_tokens(db, original["refresh_token"], nonce)
        db.rollback()
        event.remove(db, "before_commit", fail_commit)
        assert db.scalar(select(func.count()).select_from(AdminRefreshToken).where(
            AdminRefreshToken.admin_user_id == h.admins["owner"].id
        )) == 1
    assert rotate(h, original["refresh_token"], nonce)["access_token"]


def test_pre_migration_style_refresh_tokens_keep_legacy_one_use_behavior(refresh_api):
    h = refresh_api
    admin = h.admins["owner"]
    token = create_jwt_token(subject=admin.id, company_id=admin.company_id,
                             token_type="refresh", expires_delta=timedelta(days=1))
    with h.factory() as db:
        db.add(AdminRefreshToken(company_id=admin.company_id, admin_user_id=admin.id,
                                token_hash=hash_token(token), expires_at=datetime.now(UTC) + timedelta(days=1)))
        db.commit()
    assert rotate(h, token)["refresh_token"]
    refused(h, token)


def test_logout_keeps_an_independent_signin_for_the_same_admin_usable(refresh_api):
    h = refresh_api
    original, independent = issue(h), issue(h)
    child = rotate(h, original["refresh_token"], uuid4())
    with h.factory() as db:
        admin_auth.logout_admin(db, original["refresh_token"])
    refused(h, child["refresh_token"], uuid4())
    assert rotate(h, independent["refresh_token"], uuid4())["access_token"]


def test_invalid_request_id_is_rejected_without_consuming_refresh_token(refresh_api):
    h = refresh_api
    original = issue(h)
    rejected = h.client.post("/api/v1/auth/refresh", json={
        "refresh_token": original["refresh_token"], "request_id": "not-a-uuid",
    })
    assert rejected.status_code == 422
    assert rotate(h, original["refresh_token"], uuid4())["access_token"]
