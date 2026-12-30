import pytest

from test_team_authorization import team_client  # noqa: F401
from test_tracking_settings_permissions import headers_for


@pytest.mark.parametrize("selection", ["all", "employee", "empty_dates"])
def test_report_snapshot_reuses_the_same_authorized_rows_and_retains_legacy_summary(
    team_client, selection
):
    client, data = team_client
    filters = {
        "all": "",
        "employee": f"&employee_id={data['employee_a'].id}",
        "empty_dates": "&date_from=2020-01-01&date_to=2020-01-02",
    }[selection]
    headers = data["general_headers"]
    combined = client.get(
        f"/api/v1/reports/summary?include_employees=true{filters}", headers=headers
    )
    legacy = client.get(
        f"/api/v1/reports/summary?include_employees=false{filters}", headers=headers
    )
    employees = client.get(f"/api/v1/reports/employees?{filters.lstrip('&')}", headers=headers)
    assert combined.status_code == legacy.status_code == employees.status_code == 200
    snapshot = combined.json()["data"]
    assert snapshot["employees"] == employees.json()["data"]
    assert snapshot["total_tracked_seconds"] == sum(
        row["total_seconds"] for row in snapshot["employees"]
    )
    assert {key: value for key, value in snapshot.items() if key != "employees"} == legacy.json()[
        "data"
    ]
    assert "employees" not in legacy.json()["data"]


def test_report_snapshot_cannot_expand_a_team_owners_authorized_scope(team_client):
    client, data = team_client
    response = client.get(
        f"/api/v1/reports/summary?include_employees=true&team_id={data['team_b'].id}",
        headers=data["owner_headers"],
    )
    assert response.status_code == 403


def test_report_employee_options_work_without_people_directory_access(team_client):
    client, data = team_client
    headers = headers_for(data, ["reports.view"])
    assert client.get("/api/v1/employees", headers=headers).status_code == 403
    response = client.get("/api/v1/reports/employee-options", headers=headers)
    assert response.status_code == 200
    assert response.json()["data"]
    assert all(set(row) == {"id", "name"} for row in response.json()["data"])
    assert (
        client.get("/api/v1/reports/summary?include_employees=true", headers=headers).status_code
        == 200
    )


def test_report_employee_options_are_paginated_and_cannot_expand_team_scope(team_client):
    client, data = team_client
    headers = data["general_headers"]
    first = client.get("/api/v1/reports/employee-options?page_size=1", headers=headers)
    second = client.get("/api/v1/reports/employee-options?page_size=1&page=2", headers=headers)
    assert first.status_code == second.status_code == 200
    assert first.json()["meta"]["total"] > 1
    assert len(first.json()["data"]) == len(second.json()["data"]) == 1
    assert first.json()["data"][0]["id"] != second.json()["data"][0]["id"]
    forbidden = client.get(
        f"/api/v1/reports/employee-options?team_id={data['team_b'].id}",
        headers=data["owner_headers"],
    )
    assert forbidden.status_code == 403
    denied = client.get("/api/v1/reports/employee-options", headers=headers_for(data, []))
    assert denied.status_code == 403
