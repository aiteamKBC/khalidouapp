from datetime import UTC, datetime, timedelta
from hmac import compare_digest
from hashlib import sha256
from uuid import UUID, uuid4, uuid5

import jwt
from sqlalchemy import case, func, select, update
from sqlalchemy.orm import Session, aliased

from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import create_jwt_token, decode_jwt_token, hash_token, verify_password
from app.models import AdminPasswordResetToken, AdminRefreshToken, AdminUser

ADMIN_REFRESH_RETRY_SECONDS = 60


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def acquire_admin_token_lock(db: Session, company_id: UUID, admin_id: UUID) -> None:
    """Serialize credentials without inverting existing person/business locks."""
    if db.get_bind().dialect.name == "postgresql":
        key = int.from_bytes(
            sha256(b"khaliduo-admin-auth-v1\0" + company_id.bytes + admin_id.bytes).digest()[:8],
            "big", signed=True,
        )
        db.execute(select(func.pg_advisory_xact_lock(key)))


def lock_admin_for_token_change(db: Session, admin: AdminUser, *, active_only=False) -> AdminUser:
    acquire_admin_token_lock(db, admin.company_id, admin.id)
    current = db.scalar(
        select(AdminUser)
        .where(AdminUser.id == admin.id, AdminUser.company_id == admin.company_id)
        .execution_options(populate_existing=True)
    )
    if current is None or (active_only and current.status != "active"):
        raise ApiError("UNAUTHORIZED", "Admin user is not active.", 401)
    return current


def find_password_reset_admin(db: Session, email: str) -> AdminUser | None:
    candidates = db.scalars(select(AdminUser).where(
        func.lower(AdminUser.email) == email.lower(), AdminUser.status == "active",
    )).all()
    if len(candidates) != 1:
        return None
    candidate = candidates[0]
    acquire_admin_token_lock(db, candidate.company_id, candidate.id)
    return db.scalar(select(AdminUser).where(
        AdminUser.id == candidate.id, AdminUser.company_id == candidate.company_id,
        func.lower(AdminUser.email) == email.lower(), AdminUser.status == "active",
    ).with_for_update().execution_options(populate_existing=True))


def lock_password_reset_identity(
    db: Session, raw_token: str,
) -> tuple[AdminPasswordResetToken | None, AdminUser | None]:
    candidate = db.scalar(select(AdminPasswordResetToken).where(
        AdminPasswordResetToken.token_hash == hash_token(raw_token),
        AdminPasswordResetToken.used_at.is_(None),
    ))
    if candidate is None:
        return None, None
    acquire_admin_token_lock(db, candidate.company_id, candidate.admin_user_id)
    token = db.scalar(select(AdminPasswordResetToken).where(
        AdminPasswordResetToken.id == candidate.id,
        AdminPasswordResetToken.company_id == candidate.company_id,
        AdminPasswordResetToken.admin_user_id == candidate.admin_user_id,
        AdminPasswordResetToken.used_at.is_(None),
    ).with_for_update().execution_options(populate_existing=True))
    if token is None:
        return None, None
    admin = db.scalar(select(AdminUser).where(
        AdminUser.id == token.admin_user_id, AdminUser.company_id == token.company_id,
    ).execution_options(populate_existing=True))
    return token, admin


def authenticate_admin(db: Session, email: str, password: str) -> AdminUser:
    normalized_email = email.strip().lower()
    candidates = db.scalars(
        select(AdminUser).where(func.lower(AdminUser.email) == normalized_email)
    ).all()
    # Password verification is intentionally CPU-heavy. Release the database
    # transaction before bcrypt runs so login attempts cannot occupy every
    # pooled connection while no database work is happening.
    db.commit()
    matches = [
        candidate
        for candidate in candidates
        if candidate.status == "active" and verify_password(password, candidate.password_hash)
    ]
    # Email addresses are unique inside a company, not across all tenants. Never
    # select an arbitrary tenant when credentials match more than one account.
    if len(matches) != 1:
        raise ApiError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
    verified_hash = matches[0].password_hash
    current = lock_admin_for_token_change(db, matches[0], active_only=True)
    # Password verification happened outside a transaction. Revalidate that
    # snapshot after acquiring the account lock, before issuing credentials.
    if current.password_hash != verified_hash:
        raise ApiError("INVALID_CREDENTIALS", "Invalid email or password.", 401)
    return current


def _tokens_for_record(admin: AdminUser, record: AdminRefreshToken) -> dict[str, object]:
    issued = _utc(record.created_at)
    access_delta = timedelta(minutes=settings.jwt_access_token_expire_minutes)
    common = {"iat": int(issued.timestamp())}
    return {
        "access_token": create_jwt_token(
            subject=admin.id, company_id=admin.company_id, token_type="access",
            expires_delta=access_delta,
            extra_claims={**common, "exp": int((issued + access_delta).timestamp()),
                          "jti": uuid5(record.id, "admin-access").hex, "role": admin.role},
        ),
        "refresh_token": create_jwt_token(
            subject=admin.id, company_id=admin.company_id, token_type="refresh",
            expires_delta=timedelta(days=settings.jwt_refresh_token_expire_days),
            extra_claims={**common, "exp": int(_utc(record.expires_at).timestamp()),
                          "jti": record.id.hex},
        ),
        "token_type": "bearer",
        "expires_in": int(access_delta.total_seconds()),
    }


def _new_pair(db: Session, admin: AdminUser):
    issued = datetime.now(UTC).replace(microsecond=0)
    record = AdminRefreshToken(
        id=uuid4(), company_id=admin.company_id, admin_user_id=admin.id,
        created_at=issued,
        expires_at=issued + timedelta(days=settings.jwt_refresh_token_expire_days),
    )
    tokens = _tokens_for_record(admin, record)
    record.token_hash = hash_token(str(tokens["refresh_token"]))
    db.add(record)
    return tokens, record


def create_admin_token_pair(
    db: Session,
    admin: AdminUser,
    *,
    commit: bool = True,
) -> dict[str, object]:
    tokens, _ = _new_pair(db, admin)
    if commit:
        db.commit()

    return tokens


def refresh_admin_tokens(
    db: Session, refresh_token: str, request_id: UUID | None = None,
) -> dict[str, object]:
    try:
        payload = decode_jwt_token(refresh_token)
    except jwt.PyJWTError:
        raise ApiError("UNAUTHORIZED", "Invalid or expired refresh token.", 401) from None

    if payload.get("type") != "refresh":
        raise ApiError("UNAUTHORIZED", "Invalid token type.", 401)

    try:
        admin_id, company_id = UUID(str(payload["sub"])), UUID(str(payload["company_id"]))
    except (KeyError, ValueError, TypeError):
        raise ApiError("UNAUTHORIZED", "Invalid refresh token identity.", 401) from None
    acquire_admin_token_lock(db, company_id, admin_id)
    admin = db.scalar(
        select(AdminUser).where(
            AdminUser.id == admin_id, AdminUser.company_id == company_id,
        ).execution_options(populate_existing=True)
    )
    if admin is None or admin.status != "active":
        raise ApiError("UNAUTHORIZED", "Admin user is not active.", 401)
    token_record = db.scalar(
        select(AdminRefreshToken)
        .where(AdminRefreshToken.token_hash == hash_token(refresh_token),
               AdminRefreshToken.admin_user_id == admin_id,
               AdminRefreshToken.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if token_record is None:
        raise ApiError("UNAUTHORIZED", "Refresh token has been revoked.", 401)
    now = datetime.now(UTC)
    if _utc(token_record.expires_at) <= now:
        raise ApiError("UNAUTHORIZED", "Refresh token has expired.", 401)
    if token_record.revoked_at is not None:
        age = (now - _utc(token_record.revoked_at)).total_seconds()
        if (request_id is None or not token_record.rotation_request_hash
                or not compare_digest(token_record.rotation_request_hash, hash_token(str(request_id)))
                or not 0 <= age <= ADMIN_REFRESH_RETRY_SECONDS):
            raise ApiError("UNAUTHORIZED", "Refresh token has been revoked.", 401)
        child = db.scalar(
            select(AdminRefreshToken).where(
                AdminRefreshToken.id == token_record.replacement_token_id,
                AdminRefreshToken.admin_user_id == admin_id,
                AdminRefreshToken.company_id == company_id,
            ).with_for_update().execution_options(populate_existing=True)
        )
        if child is None or child.revoked_at is not None or _utc(child.expires_at) <= now:
            raise ApiError("UNAUTHORIZED", "Refresh token has been revoked.", 401)
        tokens = _tokens_for_record(admin, child)
        if not compare_digest(hash_token(str(tokens["refresh_token"])), child.token_hash):
            raise ApiError("UNAUTHORIZED", "Refresh token has been revoked.", 401)
        # Return the existing child; never move the recovery deadline or mint
        # another refresh credential because a response was lost.
        db.commit()
        return tokens

    tokens, child = _new_pair(db, admin)
    db.flush()
    token_record.revoked_at = now
    token_record.replacement_token_id = child.id
    token_record.rotation_request_hash = hash_token(str(request_id)) if request_id else None
    db.add(token_record)
    db.commit()
    return tokens


def logout_admin(db: Session, refresh_token: str) -> None:
    token_record = db.scalar(
        select(AdminRefreshToken).where(AdminRefreshToken.token_hash == hash_token(refresh_token))
    )
    if token_record is None:
        return
    admin = db.get(AdminUser, token_record.admin_user_id)
    if admin is None:
        return
    lock_admin_for_token_change(db, admin)
    # A refresh may have completed after the initial hash lookup. The account
    # lock serializes the full lineage, including a child the browser never saw.
    family = select(AdminRefreshToken.id, AdminRefreshToken.replacement_token_id).where(
        AdminRefreshToken.id == token_record.id,
        AdminRefreshToken.admin_user_id == admin.id,
        AdminRefreshToken.company_id == admin.company_id,
    ).cte("logout_refresh_family", recursive=True)
    child = aliased(AdminRefreshToken)
    family = family.union(
        select(child.id, child.replacement_token_id)
        .join(family, child.id == family.c.replacement_token_id)
        .where(child.admin_user_id == admin.id, child.company_id == admin.company_id)
    )
    now = datetime.now(UTC)
    db.execute(
        update(AdminRefreshToken)
        .where(AdminRefreshToken.id.in_(select(family.c.id)),
               AdminRefreshToken.admin_user_id == admin.id,
               AdminRefreshToken.company_id == admin.company_id)
        .values(revoked_at=func.coalesce(AdminRefreshToken.revoked_at, now),
                expires_at=case((AdminRefreshToken.expires_at > now, now),
                                else_=AdminRefreshToken.expires_at),
                rotation_request_hash=None)
        .execution_options(synchronize_session=False)
    )
    db.commit()
