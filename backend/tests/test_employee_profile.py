"""Spec 022 Profile and HR queue (contracts.md sections 4 and 6).

Synthetic people only. Expected values are written out by hand from the
contract, not computed by the code under test.
"""

import json
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.security import (
    create_device_token,
    create_employee_access_token,
    create_jwt_token,
    hash_token,
)
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import (
    AdminUser,
    AuditLog,
    Company,
    Device,
    DeviceToken,
    Employee,
    EmployeeWorkProfile,
    TaskNotification,
    Team,
    TeamMember,
    TeamOwner,
)
from app.models.job_description import (
    EmployeeProfileCorrection,
    JobDescription,
    JobDescriptionRequest,
    JobDescriptionVersion,
)
from app.services.employee_profile import service_length

API = "/api/v1"
FORBIDDEN_KEY_PARTS = ("salary", "bank", "deduction", "overtime", "hr_note", "password")


def admin_headers(admin: AdminUser) -> dict:
    token = create_jwt_token(
        subject=admin.id,
        company_id=admin.company_id,
        token_type="access",
        expires_delta=timedelta(minutes=30),
        extra_claims={"role": admin.role},
    )
    return {"Authorization": f"Bearer {token}"}


def employee_headers(employee: Employee) -> dict:
    token = create_employee_access_token(employee_id=employee.id, company_id=employee.company_id)
    return {"Authorization": f"Bearer {token}"}


def walk_keys(value):
    if isinstance(value, dict):
        for key, inner in value.items():
            yield key
            yield from walk_keys(inner)
    elif isinstance(value, list):
        for inner in value:
            yield from walk_keys(inner)


@pytest.fixture()
def h(monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret_key", "profile-test-jwt-key-not-production")
    monkeypatch.setattr(settings, "device_token_secret", "profile-test-device-key-not-production")
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    def override_get_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    db = factory()
    company = Company(name="Profile Co", status="active")
    other_company = Company(name="Other Co", status="active")
    db.add_all([company, other_company])
    db.flush()

    def person(name, code, **extra):
        return Employee(
            company_id=extra.pop("company_id", company.id),
            name=name,
            email=f"{code.lower()}@example.test",
            employee_code=code,
            timezone="UTC",
            status="active",
            **extra,
        )

    mona = person(
        "Mona Test",
        "MON-1",
        job_title="Designer",
        start_date=date(2023, 1, 10),
        annual_leave_days=21,
        professional_specialization="design",
        professional_seniority="mid",
        professional_stack="Figma",
    )
    teammate = person("Tarek Test", "TAR-2")
    outsider = person("Omar Test", "OMA-3")
    foreign = person("Fadi Test", "FAD-4", company_id=other_company.id)
    db.add_all([mona, teammate, outsider, foreign])
    db.flush()

    design = Team(company_id=company.id, name="Design", status="active")
    sales = Team(company_id=company.id, name="Sales", status="active")
    db.add_all([design, sales])
    db.flush()
    db.add_all(
        [
            TeamMember(team_id=design.id, employee_id=mona.id, status="active", role="member"),
            TeamMember(team_id=design.id, employee_id=teammate.id, status="active", role="member"),
            TeamMember(team_id=sales.id, employee_id=outsider.id, status="active", role="member"),
        ]
    )
    hr = AdminUser(
        company_id=company.id, name="Hana HR", email="hr@example.test", password_hash="x",
        role="hr", status="active", data_scope="company",
    )
    general = AdminUser(
        company_id=company.id, name="Gamal Admin", email="ga@example.test", password_hash="x",
        role="general_admin", status="active", data_scope="company",
    )
    lead = AdminUser(
        company_id=company.id, name="Laila Lead", email="lead@example.test", password_hash="x",
        role="team_owner", status="active", data_scope="team",
    )
    foreign_hr = AdminUser(
        company_id=other_company.id, name="Other HR", email="ohr@example.test",
        password_hash="x", role="hr", status="active", data_scope="company",
    )
    db.add_all([hr, general, lead, foreign_hr])
    db.flush()
    db.add(TeamOwner(team_id=design.id, admin_user_id=lead.id))
    db.add(
        EmployeeWorkProfile(
            company_id=company.id,
            employee_id=mona.id,
            schedule_type="fixed",
            shift_start=time(9, 0),
            shift_end=time(17, 0),
            working_days=[0, 1, 2, 3, 6],
            required_daily_minutes=480,
            salary_amount=Decimal("12345.00"),
            salary_currency="EGP",
            bank_account_number="EG-BANK-999",
            overtime_enabled=True,
            overtime_rate_multiplier=Decimal("1.50"),
            deduction_policy={"late": 1},
        )
    )
    old_device = Device(
        company_id=company.id, employee_id=mona.id, device_name="Old laptop",
        installation_id=str(uuid4()), operating_system="Windows", agent_version="2.0.10",
        status="active", last_seen_at=datetime(2026, 1, 1, tzinfo=UTC),
    )
    new_device = Device(
        company_id=company.id, employee_id=mona.id, device_name="Mona desktop",
        installation_id=str(uuid4()), operating_system="Windows", agent_version="2.0.23",
        status="active", last_seen_at=datetime(2026, 12, 1, tzinfo=UTC),
        # Two active computers: HR chose this one as the exam device.
        exam_device_marked_at=datetime(2026, 12, 3, tzinfo=UTC),
    )
    revoked = Device(
        company_id=company.id, employee_id=mona.id, device_name="Revoked one",
        installation_id=str(uuid4()), operating_system="Windows", agent_version="2.0.24",
        status="revoked", revoked_at=datetime(2026, 12, 2, tzinfo=UTC),
        last_seen_at=datetime(2026, 12, 2, tzinfo=UTC),
    )
    db.add_all([old_device, new_device, revoked])
    db.flush()
    device_token = create_device_token(
        device_id=old_device.id, employee_id=mona.id, company_id=company.id
    )
    db.add(
        DeviceToken(
            company_id=company.id, device_id=old_device.id,
            token_hash=hash_token(device_token), issued_at=datetime.now(UTC),
        )
    )
    db.commit()

    class Harness:
        pass

    harness = Harness()
    harness.client = TestClient(app)
    harness.factory = factory
    harness.company_id = company.id
    harness.mona, harness.teammate, harness.outsider, harness.foreign = (
        mona, teammate, outsider, foreign,
    )
    harness.hr, harness.general, harness.lead, harness.foreign_hr = hr, general, lead, foreign_hr
    harness.device_headers = {"Authorization": f"Bearer {device_token}"}
    db.close()
    try:
        yield harness
    finally:
        app.dependency_overrides.pop(get_db, None)
        harness.client.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


def get(h, path, headers):
    return h.client.get(API + path, headers=headers)


def data(response):
    assert response.status_code in (200, 201), response.text
    return response.json()["data"]


def test_service_length_counts_whole_months():
    assert service_length(date(2023, 1, 10), date(2026, 12, 16)) == {"years": 3, "months": 11}
    assert service_length(date(2023, 1, 20), date(2026, 12, 16)) == {"years": 3, "months": 10}
    assert service_length(date(2027, 1, 1), date(2026, 12, 16)) is None
    assert service_length(None, date(2026, 12, 16)) is None


def test_self_sees_own_profile_and_no_pay_data(h):
    profile = data(get(h, "/employee-portal/profile", employee_headers(h.mona)))
    assert profile["identity"] == {
        "employee_id": str(h.mona.id),
        "name": "Mona Test",
        "photo_url": None,
        "job_title": "Designer",
        "employee_code": "MON-1",
        "email": "mon-1@example.test",
    }
    work = profile["work"]
    assert work["teams"] == [{"id": work["teams"][0]["id"], "name": "Design"}]
    assert work["team_leaders"] == [{"name": "Laila Lead"}]
    assert work["join_date"] == "2023-01-10"
    assert work["status"] == "active"
    assert work["time_zone"] == "UTC"
    assert work["schedule"] == {
        "type": "fixed",
        "shift_start": "09:00",
        "shift_end": "17:00",
        "working_days": [0, 1, 2, 3, 6],
        "weekly_minutes": 2400,
    }
    # Joined 2023-01-10: full 21 days from 2024 on, nothing taken.
    assert work["leave"]["allowance_days"] == 21.0
    assert work["leave"]["balance_days"] == 21.0
    assert profile["professional"] == {
        "specialisation": "design", "seniority": "mid", "stack": "Figma",
    }
    # The exam device HR marked (two active computers, one revoked).
    assert profile["device"] == {"name": "Mona desktop", "agent_version": "2.0.23"}
    assert profile["editable"] == {"about_me": True, "photo": True}
    assert profile["corrections"] == []
    assert "job_description" in profile and "documents" in profile

    keys = {key.lower() for key in walk_keys(profile)}
    assert not [key for key in keys if any(part in key for part in FORBIDDEN_KEY_PARTS)]
    text = json.dumps(profile)
    for secret in ("12345", "EG-BANK-999", "EGP", "1.5"):
        assert secret not in text
    # Nobody else's data in the payload.
    for name in ("Tarek Test", "Omar Test", "Fadi Test"):
        assert name not in text


def test_about_me_rules_and_read_only_fields(h):
    headers = employee_headers(h.mona)
    path = API + "/employee-portal/profile"
    saved = data(h.client.patch(path, headers=headers, json={"about_me": "  I like clean grids.  "}))
    assert saved["about_me"]["text"] == "I like clean grids."
    assert saved["about_me"]["updated_at"]
    assert data(h.client.patch(path, headers=headers, json={"about_me": "x" * 1000}))[
        "about_me"
    ]["text"] == "x" * 1000
    too_long = h.client.patch(path, headers=headers, json={"about_me": "x" * 1001})
    assert too_long.status_code == 422
    cleared = data(h.client.patch(path, headers=headers, json={"about_me": "   "}))
    assert cleared["about_me"]["text"] is None

    for field, value in (
        ("name", "Someone Else"),
        ("job_title", "CEO"),
        ("employee_code", "X-1"),
        ("email", "x@example.test"),
        ("status", "archived"),
        ("salary_amount", "1"),
    ):
        refused = h.client.patch(path, headers=headers, json={field: value})
        assert refused.status_code == 422, field
    with h.factory() as db:
        mona = db.get(Employee, h.mona.id)
        assert (mona.name, mona.job_title, mona.employee_code, mona.status) == (
            "Mona Test", "Designer", "MON-1", "active",
        )

    bad_photo = h.client.patch(path, headers=headers, json={"photo_url": "http://x/y.png"})
    assert bad_photo.status_code == 400
    photo = "data:image/png;base64,iVBORw0KGgo="
    assert data(h.client.patch(path, headers=headers, json={"photo_url": photo}))["identity"][
        "photo_url"
    ] == photo
    # The tracker can only change About me.
    tracker = h.client.patch(
        API + "/agent/me/profile", headers=h.device_headers, json={"photo_url": photo}
    )
    assert tracker.status_code == 422


def test_correction_notifies_hr_then_queue_and_done(h):
    headers = employee_headers(h.mona)
    first = data(
        h.client.post(
            API + "/employee-portal/profile/corrections",
            headers=headers,
            json={"field": "join_date", "requested_value": "2023-01-03", "comment": "Contract date"},
        )
    )
    assert first["status"] == "open" and first["field"] == "join_date"
    assert h.client.post(
        API + "/employee-portal/profile/corrections",
        headers=headers,
        json={"field": "salary", "requested_value": "more"},
    ).status_code == 422
    assert h.client.post(
        API + "/employee-portal/profile/corrections",
        headers=headers,
        json={"field": "name", "requested_value": "   "},
    ).status_code == 422

    with h.factory() as db:
        notified = {
            row.admin_user_id
            for row in db.scalars(
                select(TaskNotification).where(
                    TaskNotification.notification_type == "profile_correction_requested"
                )
            )
        }
        # Every HR / general admin of the company; never the leader or another company.
        assert notified == {h.hr.id, h.general.id}
        assert all(
            "2023-01-03" not in row.message for row in db.scalars(select(TaskNotification))
        )
        # A job description request made earlier than the correction, and a done correction.
        jd = JobDescription(
            company_id=h.company_id, employee_id=h.teammate.id,
            created_at=datetime.now(UTC), updated_at=datetime.now(UTC),
        )
        db.add(jd)
        db.flush()
        version = JobDescriptionVersion(
            company_id=h.company_id, job_description_id=jd.id, number=1, state="sent",
            job_title="Designer", department="Design", content={}, content_hash="0" * 64,
            created_at=datetime.now(UTC), updated_at=datetime.now(UTC),
        )
        db.add(version)
        db.flush()
        db.add(
            JobDescriptionRequest(
                company_id=h.company_id, job_description_id=jd.id, version_id=version.id,
                employee_id=h.teammate.id, kind="changes", comment="Please fix the tools list.",
                section="Tools", status="open", created_at=datetime.now(UTC) - timedelta(days=2),
            )
        )
        db.add(
            EmployeeProfileCorrection(
                company_id=h.company_id, employee_id=h.outsider.id, field="email",
                requested_value="new@example.test", status="done",
                created_at=datetime.now(UTC) - timedelta(days=5),
                handled_at=datetime.now(UTC) - timedelta(days=4),
            )
        )
        db.commit()

    queue = data(get(h, "/people/queue", admin_headers(h.hr)))
    assert [(item["kind"], item["status"], item["employee"]["name"]) for item in queue] == [
        ("jd_changes", "open", "Tarek Test"),
        ("profile_correction", "open", "Mona Test"),
        ("profile_correction", "done", "Omar Test"),
    ]
    assert queue[0]["link"] == f"/people/job-descriptions/{jd.id}"
    assert queue[1]["link"] == f"/people/profile/{h.mona.id}"
    assert queue[1]["requested_value"] == "2023-01-03"
    assert get(h, "/people/queue", admin_headers(h.lead)).status_code == 403
    assert get(h, "/people/queue", admin_headers(h.foreign_hr)).json()["data"] == []

    path = f"{API}/employees/profile-corrections/{first['id']}"
    assert h.client.patch(
        path, headers=admin_headers(h.lead), json={"status": "done"}
    ).status_code == 403
    assert h.client.patch(
        path, headers=admin_headers(h.foreign_hr), json={"status": "done"}
    ).status_code == 404
    done = data(
        h.client.patch(
            path, headers=admin_headers(h.hr), json={"status": "done", "hr_note": "Fixed"}
        )
    )
    assert done["status"] == "done" and done["hr_note"] == "Fixed"
    with h.factory() as db:
        audit = db.scalars(
            select(AuditLog).where(AuditLog.action == "profile_correction_handled")
        ).all()
        assert len(audit) == 1
        assert "2023-01-03" not in json.dumps(audit[0].details)
        assert "Fixed" not in json.dumps(audit[0].details)

    # The employee sees the status, never HR's note.
    mine = data(get(h, "/employee-portal/profile", headers))
    assert [(c["field"], c["status"]) for c in mine["corrections"]] == [("join_date", "done")]
    assert "Fixed" not in json.dumps(mine)


def test_admin_profile_scopes(h):
    path = f"/employees/{h.mona.id}/profile"
    full = data(get(h, path, admin_headers(h.hr)))
    assert {"job_description", "documents", "corrections"} <= set(full)
    assert full["editable"] == {"about_me": False, "photo": False}
    assert data(get(h, path, admin_headers(h.general)))["viewer"] == "hr"

    leader = data(get(h, path, admin_headers(h.lead)))
    assert leader["viewer"] == "leader"
    assert not {"job_description", "documents", "corrections"} & set(leader)
    assert leader["identity"]["name"] == "Mona Test"

    outsider = get(h, f"/employees/{h.outsider.id}/profile", admin_headers(h.lead))
    assert outsider.status_code == 403
    assert get(h, path, admin_headers(h.foreign_hr)).status_code == 404
    assert get(h, f"/employees/{h.foreign.id}/profile", admin_headers(h.hr)).status_code == 404
    # Viewing is not audited.
    with h.factory() as db:
        assert db.scalars(select(AuditLog)).all() == []


def test_employees_cannot_fetch_another_profile(h):
    teammate = employee_headers(h.teammate)
    # The employee token is not an admin token, and the portal profile is always his own.
    assert get(h, f"/employees/{h.mona.id}/profile", teammate).status_code == 401
    own = data(get(h, "/employee-portal/profile", teammate))
    assert own["identity"]["employee_id"] == str(h.teammate.id)
    assert "Mona Test" not in json.dumps(own)
    assert get(h, "/employee-portal/profile", {}).status_code == 401


def test_tracker_routes_use_the_device_employee(h):
    profile = data(get(h, "/agent/me/profile", h.device_headers))
    assert profile["identity"]["employee_id"] == str(h.mona.id)
    saved = data(
        h.client.patch(
            API + "/agent/me/profile", headers=h.device_headers, json={"about_me": "From tracker"}
        )
    )
    assert saved["about_me"]["text"] == "From tracker"
    created = h.client.post(
        API + "/agent/me/profile/corrections",
        headers=h.device_headers,
        json={"field": "device", "requested_value": "My laptop is new"},
    )
    assert created.status_code == 201
    with h.factory() as db:
        row = db.scalar(select(EmployeeProfileCorrection))
        assert row.employee_id == h.mona.id
        db.get(Employee, h.mona.id).status = "inactive"
        db.commit()
    assert get(h, "/agent/me/profile", h.device_headers).status_code == 401


def test_tracker_routes_refuse_an_archived_employee(h):
    """Review fix: archived (archived_at set, status still active) is refused
    by the tracker Profile and Assessments routes, like own-device and JD."""
    assert get(h, "/agent/me/profile", h.device_headers).status_code == 200
    with h.factory() as db:
        db.get(Employee, h.mona.id).archived_at = datetime.now(UTC)
        db.commit()
    assert get(h, "/agent/me/profile", h.device_headers).status_code == 401
    from app.core.exceptions import ApiError
    from app.models import Device
    from app.services import assessment_tracker, employee_profile

    with h.factory() as db:
        device = db.scalar(select(Device).where(Device.employee_id == h.mona.id))
        for check in (employee_profile.device_employee, assessment_tracker.employee_of):
            with pytest.raises(ApiError) as caught:
                check(db, device)
            assert caught.value.status_code == 401
