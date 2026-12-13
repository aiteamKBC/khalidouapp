"""HCI contracts use synthetic identities and no application lifespan workers."""

from datetime import timedelta
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.security import create_jwt_token
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models import AdminUser, AuditLog, Company, Employee, Team, TeamMember, TeamOwner


@pytest.fixture()
def hci_api(tmp_path, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "hci_content_storage_path", tmp_path / "hci-content")
    url = os.environ.get("KHALIDUO_TIME_TEST_DATABASE_URL")
    if url:
        parsed = make_url(url)
        assert (
            parsed.host == "127.0.0.1"
            and parsed.port == port_layout()["db"]
            and parsed.database.startswith("khaliduo_time_test_")
        )
        engine = create_engine(url)
    else:
        engine = create_engine(
            "sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False, autoflush=False)
    with factory() as db:
        first, second = Company(name=str(uuid4())), Company(name=str(uuid4()))
        db.add_all([first, second])
        db.flush()
        admins = {}
        for key, company, role, scope, owner, mode in [
            ("owner", first, "general_admin", "company", True, "role"),
            ("hr", first, "hr", "company", False, "role"),
            ("lead", first, "team_owner", "assigned_teams", False, "role"),
            ("empty", first, "team_owner", "assigned_teams", False, "custom"),
            ("foreign", second, "general_admin", "company", True, "role"),
        ]:
            admins[key] = AdminUser(
                company_id=company.id,
                name=f"Fixture {key}",
                email=f"{key}@example.invalid",
                password_hash="unused",
                role=role,
                data_scope=scope,
                is_super_admin=owner,
                permission_mode=mode,
            )
            db.add(admins[key])
        employees = {}
        for key, company in [("visible", first), ("hidden", first), ("foreign", second)]:
            employees[key] = Employee(
                company_id=company.id,
                name=f"Fixture {key}",
                email=f"{key}@example.invalid",
                employee_code=key,
                job_title="Engineer",
                status="active",
            )
            db.add(employees[key])
        db.flush()
        team = Team(company_id=first.id, name="Fixture team", status="active")
        db.add(team)
        db.flush()
        db.add(TeamOwner(team_id=team.id, admin_user_id=admins["lead"].id))
        db.add(
            TeamMember(
                team_id=team.id, employee_id=employees["visible"].id, status="active", role="member"
            )
        )
        db.commit()
        headers = {
            key: {
                "Authorization": "Bearer "
                + create_jwt_token(
                    subject=admin.id,
                    company_id=admin.company_id,
                    token_type="access",
                    expires_delta=timedelta(minutes=30),
                    extra_claims={"role": admin.role},
                )
            }
            for key, admin in admins.items()
        }

    def override():
        with factory() as db:
            yield db

    previous = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = override
    client = TestClient(app)
    state = SimpleNamespace(
        client=client,
        engine=engine,
        factory=factory,
        admins=admins,
        employees=employees,
        headers=headers,
        company_id=first.id,
        other_company_id=second.id,
    )

    def request(method, path, actor="owner", **kwargs):
        request_headers = {**headers[actor], **kwargs.pop("headers", {})}
        return client.request(method, "/api/v1/hci" + path, headers=request_headers, **kwargs)

    state.request = request
    try:
        yield state
    finally:
        client.close()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)
        if url:
            with engine.begin() as connection:
                connection.execute(
                    TeamOwner.__table__.delete().where(
                        TeamOwner.admin_user_id.in_([admin.id for admin in admins.values()])
                    )
                )
                connection.execute(
                    TeamMember.__table__.delete().where(
                        TeamMember.employee_id.in_([employee.id for employee in employees.values()])
                    )
                )
                for table in reversed(Base.metadata.sorted_tables):
                    if "company_id" in table.c:
                        connection.execute(
                            table.delete().where(table.c.company_id.in_([first.id, second.id]))
                        )
                connection.execute(
                    Company.__table__.delete().where(Company.id.in_([first.id, second.id]))
                )
        else:
            Base.metadata.drop_all(engine)
        engine.dispose()


def data(response, status=200):
    assert response.status_code == status, response.text
    return response.json()["data"]


def create_hr_team(h, name, actor="owner"):
    response = h.client.post(
        "/api/v1/teams", headers=h.headers[actor], json={"name": name.strip(), "status": "active"}
    )
    team = data(response)
    return data(h.request("GET", f"/departments/{team['id']}", actor))


def add_hr_member(h, team_id, employee_id):
    data(
        h.client.post(
            f"/api/v1/teams/{team_id}/members",
            headers=h.headers["owner"],
            json={"employee_id": str(employee_id)},
        )
    )


def test_hci_context_is_small_and_hr_authority_does_not_grant_assessor_access(hci_api):
    h = hci_api
    assert h.client.get("/api/v1/hci/context").status_code == 401
    owner = data(h.request("GET", "/context"))
    assert owner["collection_enabled"] is False
    assert set(owner) == {
        "capabilities",
        "company_id",
        "data_scope",
        "collection_enabled",
        "scope_key",
    }
    assert len(owner["scope_key"]) == 64
    assert "hci.assessor.view" in owner["capabilities"]
    hr = data(h.request("GET", "/context", "hr"))
    assert set(hr["capabilities"]) == {
        "hci.profiles.view",
        "hci.profiles.manage",
        "hci.departments.view",
        "hci.departments.manage",
    }
    assert data(h.request("GET", "/context", "empty"))["capabilities"] == []


def test_hci_cache_boundary_changes_when_authority_or_owned_teams_change(hci_api):
    h = hci_api
    before = data(h.request("GET", "/context", "hr"))["scope_key"]
    assert data(h.request("GET", "/context", "owner"))["scope_key"] != before
    data(
        h.request(
            "PUT",
            f"/access/{h.admins['hr'].id}",
            json={"expected_revision": 0, "grants": {"hci.content.view": True}},
        )
    )
    after = data(h.request("GET", "/context", "hr"))["scope_key"]
    assert before != after
    assert data(h.request("GET", "/context", "hr"))["scope_key"] == after
    lead_before = data(h.request("GET", "/context", "lead"))["scope_key"]
    with h.factory() as db:
        db.query(TeamOwner).filter(TeamOwner.admin_user_id == h.admins["lead"].id).delete()
        db.commit()
    assert data(h.request("GET", "/context", "lead"))["scope_key"] != lead_before
    assert h.request("GET", "/departments", "empty").status_code == 403


def test_departments_are_scoped_read_only_projections_of_hr_teams(hci_api):
    h = hci_api
    department = create_hr_team(h, "Research")
    foreign = create_hr_team(h, "Foreign research", "foreign")
    assert department["name"] == "Research"
    update = {"name": "Not a separate department", "is_active": False, "expected_revision": 1}
    assert (
        h.request("POST", "/departments", json={"name": "No duplicate hierarchy"}).status_code
        == 409
    )
    assert h.request("PATCH", f"/departments/{foreign['id']}", json=update).status_code == 404
    assert (
        h.request("PATCH", f"/departments/{department['id']}", "lead", json=update).status_code
        == 403
    )
    assert h.request("PATCH", f"/departments/{department['id']}", json=update).status_code == 409
    data(
        h.client.patch(
            f"/api/v1/teams/{department['id']}",
            headers=h.headers["owner"],
            json={"name": "Research renamed", "status": "archived"},
        )
    )
    assert data(h.request("GET", f"/departments/{department['id']}"))["name"] == "Research renamed"
    assert department["id"] not in {
        row["id"] for row in data(h.request("GET", "/departments?active=true"))
    }
    assert foreign["id"] not in {row["id"] for row in data(h.request("GET", "/departments"))}
    assert h.request("GET", "/departments?page_size=101").status_code == 422


def test_hci_grants_require_owner_and_reject_unknown_inconsistent_or_stale_policies(hci_api):
    h = hci_api
    target = str(h.admins["empty"].id)
    body = {"expected_revision": 0, "grants": {"hci.content.view": True}}
    assert h.request("GET", "/access", "hr").status_code == 403
    assert h.request("PUT", f"/access/{target}", "hr", json=body).status_code == 403
    assert h.request("PUT", f"/access/{h.admins['foreign'].id}", json=body).status_code == 404
    assert h.request("PUT", f"/access/{h.admins['owner'].id}", json=body).status_code == 409
    assert (
        h.request(
            "PUT", f"/access/{target}", json={**body, "grants": {"hci.access.manage": True}}
        ).status_code
        == 422
    )
    assert (
        h.request(
            "PUT", f"/access/{target}", json={**body, "grants": {"hci.assessor.view": True}}
        ).status_code
        == 422
    )
    assert (
        h.request(
            "PUT", f"/access/{target}", json={**body, "grants": {"hci.content.view": "yes"}}
        ).status_code
        == 422
    )
    saved = data(h.request("PUT", f"/access/{target}", json=body))
    assert saved["revision"] == 1 and saved["capabilities"] == ["hci.content.view"]
    assert h.request("PUT", f"/access/{target}", json=body).status_code == 409
    assert data(h.request("GET", "/context", "empty"))["capabilities"] == ["hci.content.view"]
    data(h.request("PUT", f"/access/{target}", json={"expected_revision": 1, "grants": {}}))
    assert data(h.request("GET", "/context", "empty"))["capabilities"] == []
    with h.factory() as db:
        audits = db.scalars(select(AuditLog).where(AuditLog.action == "hci.access.updated")).all()
        assert len(audits) == 2
        assert set(audits[0].details) == {"revision", "changed_fields"}


def test_assigned_team_admin_cannot_write_company_department_even_with_explicit_grant(hci_api):
    h = hci_api
    data(
        h.request(
            "PUT",
            f"/access/{h.admins['lead'].id}",
            json={"expected_revision": 0, "grants": {"hci.departments.manage": True}},
        )
    )
    assert (
        h.request("POST", "/departments", "lead", json={"name": "Not allowed"}).status_code == 403
    )


def test_access_directory_queries_are_bounded_not_one_per_admin(hci_api):
    h = hci_api
    with h.factory() as db:
        db.add_all(
            [
                AdminUser(
                    company_id=h.company_id,
                    name=f"Extra {i}",
                    email=f"extra{i}@example.invalid",
                    password_hash="unused",
                    role="hr",
                    data_scope="company",
                )
                for i in range(30)
            ]
        )
        db.commit()
    queries = []

    def record(_connection, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            queries.append(statement)

    event.listen(h.engine, "before_cursor_execute", record)
    try:
        response = h.request("GET", "/access?page_size=25")
    finally:
        event.remove(h.engine, "before_cursor_execute", record)
    assert response.status_code == 200
    assert len(response.json()["data"]) == 25 and response.json()["meta"]["total"] == 34
    assert len(queries) <= 6
