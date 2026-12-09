from sqlalchemy import event, func, select

from test_hci_foundation import data, hci_api  # noqa: F401
from app.models import Employee
from app.models.hci_profile import HciEmployeeProfile


def test_hci_profiles_reuse_employee_identity_and_reads_never_create_metadata(hci_api):
    h = hci_api
    response = h.request("GET", "/employees")
    rows = data(response)
    assert response.json()["meta"]["total"] == 2
    assert {row["id"] for row in rows} == {
        str(h.employees[key].id) for key in ("visible", "hidden")
    }
    profile = data(h.request("GET", f"/employees/{h.employees['visible'].id}"))
    assert (
        profile["revision"] == 0
        and profile["department_id"] is None
        and profile["seniority"] is None
    )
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
    with h.factory() as db:
        assert (
            db.scalar(
                select(func.count())
                .select_from(Employee)
                .where(Employee.company_id.in_([h.company_id, h.other_company_id]))
            )
            == 3
        )
        assert db.scalar(select(func.count()).select_from(HciEmployeeProfile)) == 0


def test_hci_directory_and_detail_apply_team_company_and_capability_boundaries(hci_api):
    h = hci_api
    lead_rows = data(h.request("GET", "/employees", "lead"))
    assert [row["id"] for row in lead_rows] == [str(h.employees["visible"].id)]
    assert h.request("GET", f"/employees/{h.employees['hidden'].id}", "lead").status_code == 404
    assert h.request("GET", f"/employees/{h.employees['foreign'].id}").status_code == 404
    assert h.request("GET", "/employees", "empty").status_code == 403
    assert h.request("GET", "/employees?page_size=101").status_code == 422
    assert data(h.request("GET", "/employees?search=visible"))[0]["id"] == str(
        h.employees["visible"].id
    )


def test_hci_profile_updates_are_explicit_revision_checked_and_do_not_change_hr(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    department = data(h.request("POST", "/departments", json={"name": "AI research"}), 201)
    data(
        h.request(
            "PUT",
            f"/departments/{department['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["backend"],
                "approval_reference": "Fixture eligibility approval",
            },
        )
    )
    body = {
        "department_id": department["id"],
        "specialization": "backend",
        "seniority": "senior",
        "expected_revision": 0,
    }
    assert h.request("PUT", f"/employees/{employee_id}", "lead", json=body).status_code == 403
    profile = data(h.request("PUT", f"/employees/{employee_id}", json=body))
    assert (
        profile["id"] == str(employee_id)
        and profile["revision"] == 1
        and profile["seniority"] == "senior"
    )
    assert (
        h.request(
            "PUT", f"/employees/{employee_id}", json={**body, "seniority": "lead"}
        ).status_code
        == 409
    )
    assert data(h.request("GET", "/employees?unassigned=true"))[0]["id"] == str(
        h.employees["hidden"].id
    )
    assert [
        row["id"] for row in data(h.request("GET", f"/employees?department_id={department['id']}"))
    ] == [str(employee_id)]
    with h.factory() as db:
        employee = db.get(Employee, employee_id)
        assert employee.job_title == "Engineer" and employee.employee_code == "visible"
        assert (
            db.scalar(
                select(func.count())
                .select_from(Employee)
                .where(Employee.company_id.in_([h.company_id, h.other_company_id]))
            )
            == 3
        )


def test_profile_department_assignment_cannot_cross_company_or_adopt_archived_department(hci_api):
    h = hci_api
    employee_id = h.employees["visible"].id
    foreign = data(
        h.request("POST", "/departments", "foreign", json={"name": "Other company"}), 201
    )
    body = {
        "department_id": foreign["id"],
        "specialization": None,
        "seniority": None,
        "expected_revision": 0,
    }
    assert h.request("PUT", f"/employees/{employee_id}", json=body).status_code == 422
    own = data(h.request("POST", "/departments", json={"name": "Current department"}), 201)
    data(h.request("PUT", f"/employees/{employee_id}", json={**body, "department_id": own["id"]}))
    data(
        h.request(
            "PATCH",
            f"/departments/{own['id']}",
            json={"name": own["name"], "is_active": False, "expected_revision": 1},
        )
    )
    kept = data(
        h.request(
            "PUT",
            f"/employees/{employee_id}",
            json={**body, "department_id": own["id"], "seniority": "mid", "expected_revision": 1},
        )
    )
    assert kept["department_active"] is False and kept["revision"] == 2
    assert (
        h.request(
            "PUT",
            f"/employees/{h.employees['hidden'].id}",
            json={**body, "department_id": own["id"]},
        ).status_code
        == 422
    )


def test_explicit_profile_editor_still_cannot_write_another_team_or_company(hci_api):
    h = hci_api
    department = data(
        h.request("POST", "/departments", json={"name": "Approved AI department"}), 201
    )
    data(
        h.request(
            "PUT",
            f"/departments/{department['id']}/eligibility",
            json={
                "expected_revision": 0,
                "technical_enabled": True,
                "specializations": ["qa"],
                "approval_reference": "Fixture eligibility approval",
            },
        )
    )
    data(
        h.request(
            "PUT",
            f"/access/{h.admins['lead'].id}",
            json={"expected_revision": 0, "grants": {"hci.profiles.manage": True}},
        )
    )
    body = {
        "department_id": department["id"],
        "specialization": "qa",
        "seniority": "junior",
        "expected_revision": 0,
    }
    data(h.request("PUT", f"/employees/{h.employees['visible'].id}", "lead", json=body))
    assert (
        h.request("PUT", f"/employees/{h.employees['hidden'].id}", "lead", json=body).status_code
        == 404
    )
    assert (
        h.request("PUT", f"/employees/{h.employees['foreign'].id}", "lead", json=body).status_code
        == 404
    )
    assert (
        h.request(
            "PUT",
            f"/employees/{h.employees['visible'].id}",
            json={**body, "expected_revision": 1, "seniority": "inferred expert"},
        ).status_code
        == 422
    )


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
