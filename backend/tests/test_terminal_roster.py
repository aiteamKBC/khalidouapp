from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.models import Company, Employee, TerminalRoster, TerminalRosterPerson
from test_terminal_checks import office as office_fixture

office = office_fixture

BASE = "/api/v1/terminal-roster"


def setup_review(office):
    client, db, admin = office
    for model in [Company, Employee, TerminalRoster, TerminalRosterPerson]:
        model.__table__.create(db.get_bind())
    db.add(Company(id=admin.company_id, name="Test office"))
    db.commit()
    issued = client.post(BASE + "/codes")
    assert issued.status_code == 201
    assert "no-store" in issued.headers["cache-control"]
    return {"X-Khaliduo-Roster": issued.json()["data"]["code"]}


def test_roster_is_one_company_one_review_no_assignments(office):
    client, db, admin = office
    headers = setup_review(office)
    token = headers["X-Khaliduo-Roster"]
    assert db.query(TerminalRoster).one().grant_digest != token
    assert (
        client.post(BASE + "/preview", headers=headers).json()["data"]["company"] == "Test office"
    )
    for company, code in [(admin.company_id, "EMP"), (uuid4(), "OUTSIDE")]:
        db.add(
            Employee(
                name="Ahmed Ali", employee_code=code, company_id=company, email="a@example.invalid"
            )
        )
    db.commit()
    data = {
        "request_id": str(uuid4()),
        "people": [
            {"number": "002", "name": "Ahmed Ali"},
            {"number": "3", "name": ""},
        ],
    }
    url = BASE + "/import"
    assert client.post(url, json=data).status_code == 403
    for _ in range(2):
        response = client.post(url, headers=headers, json=data)
        assert response.status_code == 200
        assert response.json()["data"] == {"count": 2, "request_id": data["request_id"]}
    assert db.query(TerminalRosterPerson).count() == 2
    assert (
        client.post(url, headers=headers, json={**data, "request_id": str(uuid4())}).status_code
        == 409
    )
    data["people"][0]["name"] = "Changed"
    assert client.post(url, headers=headers, json=data).status_code == 409
    assert client.post(BASE + "/codes").status_code == 409
    review = client.post(BASE + "/review", json={}).json()["data"]
    assert review["employees"] == 1 and review["count"] == 2
    same = next(row for row in review["rows"] if row["number"] == "002")
    assert [item["code"] for item in same["suggestions"]] == ["EMP"]
    assert "OUTSIDE" not in str(review)
    admin.company_id = uuid4()
    db.commit()
    assert client.post(BASE + "/review", json={}).json()["data"]["rows"] == []


def test_invalid_or_untrusted_roster_is_never_staged(office):
    client, db, admin = office
    headers = setup_review(office)
    person = {"number": "0001", "name": "Test"}
    for bad in [
        [],
        [person, person],
        [{**person, "password": "private"}],
        [{**person, "log": "sensitive"}],
        [{**person, "name": "a\nb"}],
    ]:
        response = client.post(
            BASE + "/import", headers=headers, json={"request_id": str(uuid4()), "people": bad}
        )
        assert response.status_code == 422
        assert "private" not in response.text and "sensitive" not in response.text
    assert db.query(TerminalRosterPerson).count() == 0
    admin.data_scope = "assigned_teams"
    db.commit()
    for route in ["review", "codes", "preview"]:
        assert client.post(BASE + "/" + route, headers=headers, json={}).status_code == 403
    admin.data_scope = "company"
    db.query(TerminalRoster).one().expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()
    assert client.post(BASE + "/preview", headers=headers).status_code == 403


def test_replace_grant_and_surface_ambiguous_transliterations(office):
    client, db, admin = office
    old = setup_review(office)
    new = client.post(BASE + "/codes").json()["data"]["code"]
    assert client.post(BASE + "/preview", headers=old).status_code == 403
    for index, name in enumerate(["Khaled Mostafa", "Khalid Mustafa"]):
        db.add(
            Employee(
                name=name,
                employee_code=str(index),
                company_id=admin.company_id,
                email=f"alias{index}@example.invalid",
            )
        )
    db.commit()
    response = client.post(
        BASE + "/import",
        headers={"X-Khaliduo-Roster": new},
        json={"request_id": str(uuid4()), "people": [{"number": "091", "name": "خالد مصطفى"}]},
    )
    assert response.status_code == 200
    row = client.post(BASE + "/review", json={}).json()["data"]["rows"][0]
    assert row["ambiguous"] and len(row["suggestions"]) == 2
    assert {s["reason"] for s in row["suggestions"]} == {"similar"}
    directory = client.post(BASE + "/review", json={"tab": "employees", "search": "Khalid"})
    assert len(directory.json()["data"]["rows"]) == 1
