from uuid import UUID

from sqlalchemy import event, func, select

from test_hci_foundation import data, hci_api, create_hr_team, add_hr_member  # noqa: F401
from app.models import Employee, Team, TeamMember
from app.models.hci_foundation import HciDepartment
from app.models.hci_profile import HciEmployeeProfile


def hr(h, method, employee_id, body=None, actor="owner", suffix=""):
    return h.client.request(
        method,
        f"/api/v1/employees/{employee_id}/professional-profile{suffix}",
        headers=h.headers[actor],
        **({"json": body} if body is not None else {}),
    )


def test_hci_profiles_reuse_hr_identity_team_and_reads_never_create_metadata(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    profile = data(h.request("GET", f"/employees/{employee_id}"))
    assert profile["department_name"] == "Fixture team"
    assert profile["revision"] == 0 and profile["seniority"] is None
    assert set(profile) == {
        "id",
        "name",
        "employee_code",
        "job_title",
        "status",
        "department_id",
        "department_name",
        "department_active",
        "specialization",
        "seniority",
        "stack",
        "revision",
        "updated_at",
    }
    assert data(hr(h, "GET", employee_id))["department_id"] == profile["department_id"]
    assert [row["id"] for row in data(h.request("GET", "/employees?unassigned=true"))] == [
        str(h.employees["hidden"].id)
    ]
    assert [
        row["id"]
        for row in data(h.request("GET", f"/employees?department_id={profile['department_id']}"))
    ] == [str(employee_id)]
    with h.factory() as db:
        assert db.scalar(select(func.count()).select_from(HciEmployeeProfile)) == 0
        assert db.scalar(select(func.count()).select_from(HciDepartment)) == 0
        assert db.get(Employee, employee_id).primary_team_id is None


def test_hci_directory_and_detail_apply_team_company_and_capability_boundaries(hci_api):
    h = hci_api
    assert [row["id"] for row in data(h.request("GET", "/employees", "lead"))] == [
        str(h.employees["visible"].id)
    ]
    assert h.request("GET", f"/employees/{h.employees['hidden'].id}", "lead").status_code == 404
    assert h.request("GET", f"/employees/{h.employees['foreign'].id}").status_code == 404
    assert hr(h, "GET", h.employees["hidden"].id, actor="lead").status_code == 404
    assert hr(h, "GET", h.employees["foreign"].id).status_code == 404
    assert h.request("GET", "/employees", "empty").status_code == 403
    assert h.request("GET", "/employees?page_size=101").status_code == 422
    assert data(h.request("GET", "/employees?search=visible"))[0]["id"] == str(
        h.employees["visible"].id
    )


def test_hr_profile_is_the_only_mutable_source_and_cas_preserves_newer_changes(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    before = data(h.request("GET", f"/employees/{employee_id}"))
    body = {
        "expected_revision": 0,
        "specialization": "backend",
        "seniority": "senior",
        "stack": "Django",
    }
    saved = data(hr(h, "PATCH", employee_id, body))
    assert saved["revision"] == 1
    current = data(h.request("GET", f"/employees/{employee_id}"))
    assert (
        current["specialization"] == "backend"
        and current["seniority"] == "senior"
        and current["stack"] == "Django"
    )
    assert current["department_id"] == before["department_id"]
    assert hr(h, "PATCH", employee_id, {**body, "seniority": "lead"}).status_code == 409
    data(hr(h, "PATCH", employee_id, {"expected_revision": 1, "seniority": "lead"}))
    current = data(h.request("GET", f"/employees/{employee_id}"))
    assert current["stack"] == "Django" and current["seniority"] == "lead"
    with h.factory() as db:
        employee = db.get(Employee, employee_id)
        assert employee.job_title == "Engineer" and employee.employee_code == "visible"
        assert employee.professional_revision == 2
        assert db.scalar(select(func.count()).select_from(HciEmployeeProfile)) == 0


def test_primary_team_requires_real_active_same_company_membership(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    own = create_hr_team(h, "Another real team")
    foreign = create_hr_team(h, "Other company", "foreign")
    for team_id in [own["id"], foreign["id"]]:
        assert (
            hr(
                h, "PATCH", employee_id, {"expected_revision": 0, "primary_team_id": team_id}
            ).status_code
            == 422
        )
    add_hr_member(h, own["id"], employee_id)
    assert data(h.request("GET", f"/employees/{employee_id}"))["department_id"] is None
    data(hr(h, "PATCH", employee_id, {"expected_revision": 0, "primary_team_id": own["id"]}))
    assert data(h.request("GET", f"/employees/{employee_id}"))["department_id"] == own["id"]
    with h.factory() as db:
        db.get(Team, UUID(own["id"])).status = "archived"
        db.commit()
    # Removed/archived primary cannot make an old assessment department authoritative.
    assert data(h.request("GET", f"/employees/{employee_id}"))["department_name"] == "Fixture team"
    assert (
        hr(
            h,
            "PATCH",
            h.employees["hidden"].id,
            {"expected_revision": 0, "primary_team_id": own["id"]},
        ).status_code
        == 422
    )


def test_partial_team_scope_does_not_invent_primary_or_disclose_hidden_team(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    other = create_hr_team(h, "Private membership")
    add_hr_member(h, other["id"], employee_id)
    assert data(h.request("GET", f"/employees/{employee_id}", "lead"))["department_id"] is None
    data(hr(h, "PATCH", employee_id, {"expected_revision": 0, "primary_team_id": other["id"]}))
    owner = data(h.request("GET", f"/employees/{employee_id}"))
    lead = data(h.request("GET", f"/employees/{employee_id}", "lead"))
    assert owner["department_name"] == "Private membership"
    assert lead["department_id"] is None and lead["department_name"] is None
    options = data(hr(h, "GET", employee_id, actor="lead", suffix="/teams"))
    assert [row["name"] for row in options] == ["Fixture team"]
    assert (
        hr(
            h, "PATCH", employee_id, {"expected_revision": 1, "primary_team_id": None}, actor="lead"
        ).status_code
        == 403
    )


def test_hci_grant_does_not_grant_hr_write_or_copy_legacy_profile_facts(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    data(
        h.request(
            "PUT",
            f"/access/{h.admins['empty'].id}",
            json={
                "expected_revision": 0,
                "grants": {
                    "hci.profiles.view": True,
                    "hci.profiles.manage": True,
                    "hci.departments.view": True,
                },
            },
        )
    )
    # A custom HCI manager is not an HR editor, even with company data scope.
    with h.factory() as db:
        actor = db.get(type(h.admins["empty"]), h.admins["empty"].id)
        actor.data_scope = "company"
        db.add(
            HciEmployeeProfile(
                company_id=h.company_id,
                employee_id=employee_id,
                specialization="obsolete",
                seniority="lead",
                updated_by_admin_user_id=h.admins["owner"].id,
            )
        )
        db.commit()
    assert (
        hr(
            h, "PATCH", employee_id, {"expected_revision": 0, "seniority": "senior"}, actor="empty"
        ).status_code
        == 403
    )
    assert (
        h.request(
            "PUT",
            f"/employees/{employee_id}",
            "empty",
            json={
                "expected_revision": 0,
                "department_id": None,
                "specialization": None,
                "seniority": "senior",
            },
        ).status_code
        == 403
    )
    profile = data(h.request("GET", f"/employees/{employee_id}"))
    assert profile["specialization"] is None and profile["seniority"] is None


def test_hr_membership_and_title_changes_are_read_live_without_sync(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    before = data(h.request("GET", f"/employees/{employee_id}"))
    with h.factory() as db:
        db.get(Employee, employee_id).name = "Updated HR name"
        db.get(Employee, employee_id).job_title = "Confirmed HR role"
        db.get(Team, UUID(before["department_id"])).name = "Renamed HR team"
        db.commit()
    after = data(h.request("GET", f"/employees/{employee_id}"))
    assert (
        after["name"] == "Updated HR name"
        and after["job_title"] == "Confirmed HR role"
        and after["department_name"] == "Renamed HR team"
    )
    assert (
        data(h.request("GET", f"/departments/{before['department_id']}"))["name"]
        == "Renamed HR team"
    )
    with h.factory() as db:
        membership = db.scalar(select(TeamMember).where(TeamMember.employee_id == employee_id))
        membership.status = "inactive"
        db.commit()
    assert data(h.request("GET", f"/employees/{employee_id}"))["department_id"] is None


def test_archived_employee_is_not_exposed_through_the_hci_directory(hci_api):
    h = hci_api
    with h.factory() as db:
        db.get(Employee, h.employees["visible"].id).status = "archived"
        db.commit()
    assert h.request("GET", f"/employees/{h.employees['visible'].id}").status_code == 404
    assert [row["id"] for row in data(h.request("GET", "/employees"))] == [
        str(h.employees["hidden"].id)
    ]


def test_hci_profile_directory_has_a_fixed_query_budget(hci_api):
    h = hci_api
    with h.factory() as db:
        db.add_all(
            [
                Employee(
                    company_id=h.company_id,
                    name=f"Person {index}",
                    employee_code=f"extra{index}",
                    email=f"extra{index}@example.invalid",
                )
                for index in range(35)
            ]
        )
        db.commit()
    queries = []

    def record(_connection, _cursor, statement, *_args):
        if statement.lstrip().upper().startswith("SELECT"):
            queries.append(statement)

    event.listen(h.engine, "before_cursor_execute", record)
    try:
        response = h.request("GET", "/employees?page_size=25")
    finally:
        event.remove(h.engine, "before_cursor_execute", record)
    assert response.status_code == 200 and len(response.json()["data"]) == 25
    assert response.json()["meta"]["total"] == 37
    assert len(queries) <= 4
