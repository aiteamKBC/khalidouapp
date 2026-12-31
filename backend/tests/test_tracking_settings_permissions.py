from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.security import create_jwt_token
from app.models import AdminPermissionOverride, AdminUser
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
