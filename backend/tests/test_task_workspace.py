"""Role and data isolation through the same login and API used by the work dashboard."""

# ruff: noqa: F401, F811
from uuid import uuid4
from test_hci_foundation import hci_api, data
from test_auction_tasks import h, dash, portal
from test_work_flow import configure, owner_access
from auction_world import handed_in, latest_id, accept
from app.core.security import hash_password
from app.models import Employee

ROOT = "/api/v1/task-admin"
PASSWORD = "fixture-only-passphrase"


def provisions(h, *, tests=True, propose=True, notices=True):
    configure(h)
    with h.factory() as db:
        user = db.get(Employee, h.employees["tester1"].id)
        user.email = "workspace@example.org"
        user.portal_password_hash = hash_password(PASSWORD)
        db.commit()
    payload = dict(name="Field reviewer", test=tests, propose=propose, notices=notices)
    assert owner_access(h, "POST", "/work/roles", "lead", json=payload).status_code == 403
    role = data(owner_access(h, "POST", "/work/roles", "owner", json=payload))
    assert owner_access(h, "POST", "/work/roles", "owner", json=payload).status_code == 409
    assert data(owner_access(h, "GET", "/work/roles", "owner"))[0]["assignments"] == 0
    policy = edit(h)
    row = next(g for g in policy["grants"] if g["employee_id"] == str(h.employees["tester1"].id))
    row.update(role=role["name"], workspace_role_id=role["id"], propose=propose, test=tests)
    row["approve"] = True
    assert save(h, policy).status_code == 422
    row["approve"] = False
    assert save(h, policy).status_code == 200
    assert data(owner_access(h, "GET", "/work/roles", "owner"))[0]["assignments"] == 1
    assert owner_access(h, "DELETE", "/work/roles/" + role["id"], "owner").status_code == 409
    return role


def edit(h):
    value = data(owner_access(h, "GET", "/work/access/" + str(h.house), "owner"))
    value.pop("manager_ids")
    for g in value["grants"]:
        g.pop("name")
    return value


def save(h, value):
    return owner_access(h, "PUT", "/work/access/" + str(h.house), "owner", json=value)


def login(h, *, enabled=True, password=PASSWORD):
    return h.client.post(
        "/api/v1/auth/login",
        json=dict(email="workspace@example.org", password=password, allow_task_workspace=enabled),
    )


def headers(h):
    signed = data(login(h))
    assert set(signed) == {"workspace_token"}
    return {"Authorization": "Bearer " + signed["workspace_token"]}


def test_reviewer_signs_in_and_has_no_access_to_personnel_or_awards(h):
    role = provisions(h)
    assert login(h, enabled=False).status_code == 401
    assert login(h, password="invalid").status_code == 401
    auth = headers(h)
    assert h.client.get(ROOT + "/summary", headers=h.headers["owner"]).status_code == 401
    for route in (
        "/auth/me",
        "/settings/capture/people",
        "/settings/work/roles",
        "/auction-houses/work/submissions",
        "/employee-portal/auction-houses/work/houses",
    ):
        assert h.client.get("/api/v1" + route, headers=auth).status_code == 401, route
    assert data(h.client.get(ROOT + "/summary", headers=auth))["pending"] == 0
    key = handed_in(h)
    assign = dict(submission_id=latest_id(h, key), employees=[str(h.employees["tester1"].id)])
    data(dash(h, "POST", "/work/testers", json=assign))
    summary = data(h.client.get(ROOT + "/summary", headers=auth))
    assert summary["pending"] == 1 and summary["updates"][0]["state"] == "waiting"
    item = data(h.client.get(ROOT + "/tests", headers=auth))["items"][0]
    path = ROOT + "/tests/" + item["id"]
    assert accept(h, key).status_code == 409
    body = dict(result="pass", note="Checked current files.")
    assert data(h.client.post(path, headers=auth, json=body))["state"] == "passed"
    assert h.client.post(path, headers=auth, json=body).status_code == 409
    assert data(h.client.get(ROOT + "/summary", headers=auth))["pending"] == 0
    assert data(accept(h, key))["posted"]["total"] == 55
    policy = edit(h)
    policy["grants"] = [g for g in policy["grants"] if not g["workspace_role_id"]]
    data(save(h, policy))
    assert h.client.get(ROOT + "/summary", headers=auth).status_code == 401
    assert login(h).status_code == 401
    data(owner_access(h, "DELETE", "/work/roles/" + role["id"], "owner"))


def test_requester_can_only_see_their_own_requests_and_active_houses(h):
    provisions(h, tests=False, notices=False)
    auth = headers(h)
    body = dict(
        title="Fix a display issue",
        description="Title overlaps.",
        key=str(uuid4()),
        house_id=str(uuid4()),
    )
    assert h.client.post(ROOT + "/requests", headers=auth, json=body).status_code == 403
    body["house_id"] = str(h.house)
    assert len(data(h.client.get(ROOT + "/houses", headers=auth))) == 1
    a = data(h.client.post(ROOT + "/requests", headers=auth, json=body))
    assert data(h.client.post(ROOT + "/requests", headers=auth, json=body)) == a
    data(portal(h, "POST", "/work/requests", json={**body, "key": str(uuid4())}))
    rows = data(h.client.get(ROOT + "/requests", headers=auth))["items"]
    assert [row["id"] for row in rows] == [a["id"]]
    summary = data(h.client.get(ROOT + "/summary", headers=auth))
    assert summary["requests"] == {"new": 1} and summary["updates"] == []
    assert h.client.get(ROOT + "/tests", headers=auth).status_code == 403
    assert h.client.get(ROOT + f"/tests/{uuid4()}/files/{uuid4()}", headers=auth).status_code == 403
    with h.factory() as db:
        db.get(Employee, h.employees["tester1"].id).portal_password_hash = hash_password(
            "another-test-only-passphrase"
        )
        db.commit()
    assert h.client.get(ROOT + "/requests", headers=auth).status_code == 401


def test_test_role_is_not_a_request_role_even_when_the_employee_is_a_member(h):
    provisions(h, propose=False)
    auth = headers(h)
    assert h.client.get(ROOT + "/houses", headers=auth).status_code == 403
    assert h.client.get(ROOT + "/requests", headers=auth).status_code == 403
    body = dict(title="Test", description="Example", key=str(uuid4()), house_id=str(h.house))
    assert h.client.post(ROOT + "/requests", headers=auth, json=body).status_code == 403
    assert data(h.client.get(ROOT + "/tests", headers=auth))["items"] == []


def test_changed_or_obsolete_roles_cannot_reuse_an_open_session(h):
    provisions(h)
    first = headers(h)
    policy = edit(h)
    row = next(g for g in policy["grants"] if g["workspace_role_id"])
    row.pop("workspace_role_id")
    assert save(h, policy).status_code == 409
    role = data(
        owner_access(
            h,
            "POST",
            "/work/roles",
            "owner",
            json=dict(name="Proposals only", propose=True, test=False, notices=False),
        )
    )
    row.update(role=role["name"], workspace_role_id=role["id"], test=False)
    policy["test_required"] = False
    data(save(h, policy))
    assert h.client.get(ROOT + "/summary", headers=first).status_code == 401
    fresh = headers(h)
    assert h.client.get(ROOT + "/tests", headers=fresh).status_code == 403
    assert h.client.get(ROOT + "/requests", headers=fresh).status_code == 200
    with h.factory() as db:
        db.get(Employee, h.employees["tester1"].id).status = "inactive"
        db.commit()
    assert h.client.get(ROOT + "/summary", headers=fresh).status_code == 401
    assert login(h).status_code == 401
