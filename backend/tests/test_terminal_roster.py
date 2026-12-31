from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import select
from app.models.terminal_roster import TerminalProfileLabel
from app.services.terminal_roster import include_terminal_number
from app.models import (
    Company,
    Employee,
    TerminalRoster,
    TerminalRosterPerson,
    TerminalPair,
    TerminalEvent,
)
from test_terminal_checks import office as office_fixture

office = office_fixture

BASE = "/api/v1/terminal-roster"


def setup_review(office):
    client, db, admin = office
    for model in [
        Company,
        Employee,
        TerminalRoster,
        TerminalRosterPerson,
        TerminalPair,
        TerminalEvent,
        TerminalProfileLabel,
    ]:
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
    assert same == {
        "name": "Ahmed Ali",
        "number": "002",
        "employee": None,
        "present": True,
        "last_punch": None,
    }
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


def test_replace_grant_and_link_only_on_explicit_action(office):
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
        json={
            "request_id": str(uuid4()),
            "people": [{"number": "091", "name": "خالد مصطفى"}, {"number": "092", "name": "آخر"}],
        },
    )
    assert response.status_code == 200
    row = client.post(BASE + "/review", json={}).json()["data"]["rows"][0]
    assert row["employee"] is None and "suggestions" not in row
    directory = client.post(BASE + "/review", json={"tab": "employees", "search": "Khalid"})
    employee = directory.json()["data"]["rows"][0]
    assert employee["linked"] is None
    url = BASE + "/link"
    command = {"action": "link", "employee_id": employee["id"], "number": "091"}
    foreign = Employee(
        name="Other", employee_code="3", company_id=uuid4(), email="other@example.invalid"
    )
    db.add(foreign)
    db.commit()
    assert client.post(url, json={**command, "employee_id": str(foreign.id)}).status_code == 404
    for _ in range(2):
        assert client.post(url, json=command).status_code == 200
    assert client.post(url, json={**command, "number": "092"}).status_code == 409
    other = str(db.query(Employee).filter_by(employee_code="0").one().id)
    assert client.post(url, json={**command, "employee_id": other}).status_code == 409
    assert (
        client.post(url, json={**command, "action": "unlink", "employee_id": other}).status_code
        == 409
    )
    result = client.post(BASE + "/review", json={"search": "091"}).json()["data"]["rows"][0]
    assert result["employee"]["id"] == employee["id"]
    statement = select(Employee.id).where(
        Employee.company_id == admin.company_id, Employee.employee_code == "1"
    )
    assert db.execute(include_terminal_number(statement, admin)).one().terminal_number == "091"
    assert client.post(url, json={**command, "action": "unlink"}).status_code == 200
    assert db.execute(include_terminal_number(statement, admin)).one().terminal_number is None
    admin.data_scope = "assigned_teams"
    db.commit()
    assert client.post(url, json=command).status_code == 403
    assert len(db.execute(include_terminal_number(statement, admin)).one()) == 1


PAIR = "/api/v1/terminal-pair"


def test_capability_report_is_private_station_scoped_and_idempotent(office):
    from app.models import AuditLog

    client, db, admin = office
    setup_review(office)
    pending = client.post(PAIR + "/start", json={"terminal_tag": "b" * 64}).json()["data"]
    headers = {"X-Khaliduo-Station": pending["token"]}
    report = dict(
        build="1.0.1.12",
        result="complete",
        model_read="verified",
        push_version="reported",
        push_flag="unknown",
        server_type="zero",
        server_port="configured",
        https_flag="off",
    )

    def send(**fields):
        return client.post(PAIR + "/capabilities", headers=headers, json={**report, **fields})

    def status(receipts):
        return client.post(
            PAIR + "/status",
            headers=headers,
            json={"mode": "checked", "include_receipts": receipts},
        ).json()["data"]

    assert send().status_code == 403
    assert (
        client.post(PAIR + "/approve", json={"device_number": pending["device_number"]}).status_code
        == 200
    )
    pair = db.query(TerminalPair).one()
    assert "check_mb20_build12" not in status(False)
    assert status(True)["check_mb20_build12"] is True
    assert client.post(PAIR + "/capabilities", json=report).status_code == 403
    assert send(server_address="example.invalid").status_code == 422
    assert send(push_version="arbitrary").status_code == 422
    assert send(build="1.0.1.11").status_code == 422
    db.refresh(pair)
    previous = pair.last_seen, pair.mode, pair.last_delivery_at
    first = send()
    assert first.json()["data"] == {"recorded": True}
    assert "no-store" in first.headers["cache-control"]
    assert send(push_flag="on").json()["data"] == {"recorded": True}
    db.refresh(pair)
    assert (pair.last_seen, pair.mode, pair.last_delivery_at) == previous
    row = db.query(AuditLog).filter_by(action="terminal_capabilities_build12").one()
    assert row.company_id == admin.company_id and row.entity_id == pair.id
    assert row.admin_user_id is None and row.details == report
    assert status(True)["check_mb20_build12"] is False
    assert db.query(TerminalEvent).count() == 0
    assert (
        client.post(PAIR + "/disconnect", json={"connection_id": str(pair.id)}).status_code == 200
    )
    assert send().status_code == 403


def test_device_approval_directory_and_revocation(office, monkeypatch):
    from app.services import terminal_pairs

    class Fixed(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 30, 15, 0, 0, tzinfo=tz)

    monkeypatch.setattr(terminal_pairs, "datetime", Fixed)
    client, db, admin = office
    previous = setup_review(office)
    start = client.post(PAIR + "/start", json={"terminal_tag": "a" * 64})
    assert start.status_code == 200 and "no-store" in start.headers["cache-control"]
    pending = start.json()["data"]
    code = {"device_number": pending["device_number"]}
    assert len(code["device_number"]) == 10 and code["device_number"].isdigit()
    headers = {"X-Khaliduo-Station": pending["token"]}
    pair = db.query(TerminalPair).one()
    assert pair.token_digest != pending["token"] and pair.code_digest != code["device_number"]
    status = {"mode": "waiting"}
    assert client.post(PAIR + "/status", headers=headers, json=status).json()["data"] == {
        "approved": False
    }
    people = [{"number": "07", "name": "Example"}]
    snap = {"request_id": str(uuid4()), "people": people}
    assert client.post(PAIR + "/directory", json=snap, headers=headers).status_code == 403
    admin.data_scope = "assigned_teams"
    db.commit()
    assert client.post(PAIR + "/approve", json=code).status_code == 403
    admin.data_scope = "company"
    db.commit()
    assert client.post(PAIR + "/approve", json=code).status_code == 200
    assert client.post(PAIR + "/approve", json=code).status_code == 403
    assert client.post(BASE + "/preview", headers=previous).status_code == 403
    assert client.post(BASE + "/codes").status_code == 409
    assert client.post(PAIR + "/status", headers=headers, json=status).json()["data"][
        "needs_directory"
    ]
    event = {"number": "07", "occurred_at": "2026-12-30T00:00:00", "kind": 0}
    data = {"request_id": str(uuid4()), "mode": "range", "events": [event]}

    def push(body):
        return client.post(PAIR + "/events", json=body, headers=headers)

    assert push(data).status_code == 409
    for _ in range(2):
        assert (
            client.post(PAIR + "/directory", json=snap, headers=headers).json()["data"]["count"]
            == 1
        )
    for invalid in ["2026-12-29T23:59:59", "2026-12-31T12:34:56", "2026-12-30T12:34:56Z"]:
        assert push({**data, "events": [{**event, "occurred_at": invalid}]}).status_code == 422
    assert push({**data, "events": [{**event, "photo": "private"}]}).status_code == 422
    assert db.query(TerminalEvent).count() == 0
    for _ in range(2):
        assert push(data).status_code == 200
    assert db.query(TerminalEvent).count() == 1
    review = client.post(BASE + "/review", json={}).json()["data"]
    assert review["connection"]["last_delivery_at"]
    assert review["connection"]["last_device_at"] == event["occurred_at"]
    import hmac

    report = client.post(
        PAIR + "/status", headers=headers, json={"mode": "checked", "include_receipts": True}
    ).json()["data"]
    assert report["receipts"] == [
        hmac.digest(
            headers["X-Khaliduo-Station"].encode(), b"07|2026-12-30T00:00:00|0", "sha256"
        ).hex()[:32]
    ]
    assert (
        "receipts"
        not in client.post(PAIR + "/status", headers=headers, json={"mode": "checked"}).json()[
            "data"
        ]
    )
    assert push(data).status_code == 200
    assert (
        client.post(BASE + "/review", json={}).json()["data"]["connection"]["last_delivery_at"]
        == review["connection"]["last_delivery_at"]
    )
    assert (
        review["rows"][0]["employee"] is None
        and review["rows"][0]["last_punch"] == event["occurred_at"]
    )
    assert "token" not in str(review) and "terminal_tag" not in str(review)
    assert (
        client.post(PAIR + "/disconnect", json={"connection_id": str(uuid4())}).status_code == 403
    )
    assert (
        client.post(
            PAIR + "/disconnect", json={"connection_id": review["connection"]["id"]}
        ).status_code
        == 200
    )
    assert push(data).status_code == 403 and db.query(TerminalEvent).count() == 1
    assert client.post(PAIR + "/directory", json=snap, headers=headers).status_code == 403
    replacement = client.post(PAIR + "/start", json={"terminal_tag": "b" * 64}).json()["data"]
    assert (
        client.post(
            PAIR + "/approve", json={"device_number": replacement["device_number"]}
        ).status_code
        == 409
    )


def test_pairing_fails_closed_for_expiry_or_ambiguous_company(office):
    client, db, admin = office
    setup_review(office)
    start = client.post(PAIR + "/start", json={"terminal_tag": "c" * 64}).json()["data"]
    db.query(TerminalPair).one().expires_at = datetime.now(UTC) - timedelta(seconds=5)
    db.commit()
    assert (
        client.post(PAIR + "/approve", json={"device_number": start["device_number"]}).status_code
        == 403
    )
    db.add(Company(name="Another office"))
    db.commit()
    assert client.post(PAIR + "/start", json={"terminal_tag": "c" * 64}).status_code == 409


def test_name_edit_and_number_reuse_are_reviewed_before_linking(office):
    client, db, admin = office
    setup_review(office)
    pending = client.post(PAIR + "/start", json={"terminal_tag": "a" * 64}).json()["data"]
    headers = {"X-Khaliduo-Station": pending["token"]}
    assert (
        client.post(PAIR + "/approve", json={"device_number": pending["device_number"]}).status_code
        == 200
    )

    def send(people):
        response = client.post(
            PAIR + "/directory",
            headers=headers,
            json={
                "request_id": str(uuid4()),
                "people": [{"name": n, "number": k} for k, n in people.items()],
            },
        )
        assert response.status_code == 200

    def changes():
        return client.post(BASE + "/review", json={"tab": "changes"}).json()["data"]

    send({"01": "First", "02": "Second"})
    assert changes()["alerts"] == 0
    employee = Employee(
        name="Example",
        employee_code="EMP",
        company_id=admin.company_id,
        email="emp@example.invalid",
    )
    db.add(employee)
    db.commit()
    eid = str(employee.id)
    link = {"action": "link", "employee_id": eid, "number": "01", "expected_name": "First"}
    assert client.post(BASE + "/link", json=link).status_code == 200
    label = {"expected_name": "Second", "number": "02", "label": "IT"}
    assert client.post(BASE + "/label", json=label).status_code == 200
    assert client.post(BASE + "/label", json={**label, "employee_id": eid}).status_code == 422
    assert (
        client.post(
            BASE + "/label",
            json={"expected_name": "Example", "employee_id": eid, "label": "Remote"},
        ).status_code
        == 200
    )
    assert (
        client.post(BASE + "/review", json={"tab": "employees"}).json()["data"]["rows"][0]["label"]
        == "Remote"
    )
    assert (
        client.post(BASE + "/review", json={"search": "02"}).json()["data"]["rows"][0]["label"]
        == "IT"
    )
    send({"01": "Edited", "02": "Second"})
    row = changes()["rows"][0]
    assert (
        row["change"]["before"] == "First"
        and row["name"] == "Edited"
        and row["employee"]["id"] == eid
    )
    token = row["change"]["token"]
    send({"02": "Second", "01": "Edited"})
    assert changes()["rows"][0]["change"]["token"] == token
    review = {"employee_id": eid, "number": "01", "token": token}
    send({"01": "Edited again", "03": "Third"})
    assert client.post(BASE + "/acknowledge", json=review).status_code == 409
    altered = {r["number"]: r for r in changes()["rows"]}
    assert {r["change"]["kind"] for r in altered.values()} == {"added", "missing", "renamed"}
    assert "label" not in altered["02"] and altered["01"]["change"]["before"] == "First"
    assert client.post(BASE + "/link", json=link).status_code == 409
    review["token"] = altered["01"]["change"]["token"]
    assert (
        client.post(BASE + "/acknowledge", json={**review, "employee_id": None}).status_code == 409
    )
    assert client.post(BASE + "/acknowledge", json=review).status_code == 200
    assert changes()["alerts"] == 2
    send({"02": "Second", "03": "Third"})
    data = {r["number"]: r for r in changes()["rows"]}
    assert data["02"]["change"]["kind"] == "returned"
    assert (
        client.post(
            BASE + "/acknowledge", json={**review, "token": data["01"]["change"]["token"]}
        ).status_code
        == 409
    )
    assert (
        client.post(
            BASE + "/link", json={"action": "unlink", "employee_id": eid, "number": "01"}
        ).status_code
        == 200
    )
    assert (
        client.post(
            BASE + "/link", json={**link, "number": "02", "expected_name": "Second"}
        ).status_code
        == 409
    )
    admin.data_scope = "assigned_teams"
    db.commit()
    assert client.post(BASE + "/label", json=label).status_code == 403
    assert client.post(BASE + "/acknowledge", json=review).status_code == 403


def test_employee_reads_only_personal_times_and_today_feed(office, monkeypatch):
    from types import SimpleNamespace
    from app.api.deps import get_current_employee, get_current_device
    from app.main import app
    from app.services import terminal_attendance
    from app.core.config import settings

    client, db, admin = office
    setup_review(office)
    roster = db.query(TerminalRoster).one()
    now = datetime(2026, 12, 30, 17)
    monkeypatch.setattr(terminal_attendance, "wall_now", lambda: now)
    monkeypatch.setattr(settings, "task_points_enabled", False)
    a, b = [
        Employee(
            name="Test",
            company_id=admin.company_id,
            employee_code=code,
            email=f"{code}@example.invalid",
        )
        for code in ("EA", "EB")
    ]
    db.add_all([a, b])
    db.flush()
    for i, (person, stamp) in enumerate(
        [
            (a, now - timedelta(days=1)),
            (a, now),
            (b, now + timedelta(seconds=1)),
            (None, now + timedelta(seconds=2)),
        ]
    ):
        db.add(
            TerminalEvent(
                roster_id=roster.id,
                number=str(i),
                employee_id=person.id if person else None,
                occurred_at=stamp,
                origin="terminal",
                kind=0,
            )
        )
    db.commit()
    uri = "/api/v1/employee-portal/fingerprints?period="
    feed = "/api/v1/agent/task-notifications"
    assert client.get(uri + "2026-12").status_code == 401
    assert client.get(feed + "?include_punch=true").status_code == 401
    assert client.get(feed + "?include_punches=true").status_code == 401
    app.dependency_overrides[get_current_employee] = lambda: a
    device = SimpleNamespace(company_id=a.company_id, employee_id=a.id)
    app.dependency_overrides[get_current_device] = lambda: SimpleNamespace(device=device)
    response = client.get(uri + "2026-12&employee_id=" + str(b.id))
    assert "no-store" in response.headers["cache-control"]
    assert response.json()["data"] == {
        "times": ["2026-12-30T17:00:00", "2026-12-29T17:00:00"],
        "more": False,
    }
    assert client.get(uri + "2026-12-29").json()["data"]["times"] == ["2026-12-29T17:00:00"]
    assert client.get(uri + "2026-12-25").status_code == 422
    assert client.get(uri + "2026-12-32").status_code == 422
    assert client.get(uri + "2026-12&page=0").status_code == 422
    assert "last_punch" not in client.get(feed).json()["data"]
    assert "punches_today" not in client.get(feed).json()["data"]

    def dropdown():
        reply = client.get(feed + "?include_punches=true&employee_id=" + str(b.id))
        assert "no-store" in reply.headers["cache-control"]
        assert "last_punch" not in reply.json()["data"]
        return reply.json()["data"]["punches_today"]

    for hour in (15, 9, 14, 11, 13):
        db.add(
            TerminalEvent(
                roster_id=roster.id,
                number="1",
                employee_id=a.id,
                occurred_at=now.replace(hour=hour),
                origin="terminal",
                kind=0,
            )
        )
    db.commit()
    assert dropdown() == {
        "day": "2026-12-30",
        "times": ["09:00:00", "11:00:00", "13:00:00", "14:00:00", "15:00:00", "17:00:00"],
        "more": False,
    }

    def latest():
        return client.get(feed + "?include_punch=true").json()["data"]["last_punch"]

    assert latest() == "2026-12-30T17:00:00"
    db.add_all(
        TerminalEvent(
            roster_id=roster.id,
            number="1",
            employee_id=a.id,
            occurred_at=now.replace(hour=10) + timedelta(seconds=i),
            origin="terminal",
            kind=0,
        )
        for i in range(500)
    )
    db.commit()
    page = dropdown()
    assert page["more"] and len(page["times"]) == 500
    assert page["times"][0] == "09:00:00"
    device.employee_id = b.id
    app.dependency_overrides[get_current_employee] = lambda: b
    assert latest() == "2026-12-30T17:00:01"
    assert dropdown()["times"] == ["17:00:01"]
    assert client.get(uri + "2026-12-29").json()["data"]["times"] == []
    now += timedelta(days=1)
    assert latest() is None
    assert dropdown() == {"day": "2026-12-31", "times": [], "more": False}
    device.company_id = uuid4()
    b.company_id = device.company_id
    now -= timedelta(days=1)
    assert latest() is None
    assert dropdown()["times"] == []
    assert client.get(uri + "2026-12").json()["data"]["times"] == []


def test_ledger_is_scoped_deduplicated_and_never_reassigns_old_punches(office, monkeypatch):
    from io import BytesIO
    from openpyxl import load_workbook
    from app.services import terminal_attendance

    monkeypatch.setattr(terminal_attendance, "wall_now", lambda: datetime(2026, 12, 30, 18))
    client, db, admin = office
    setup_review(office)
    pending = client.post(PAIR + "/start", json={"terminal_tag": "a" * 64}).json()["data"]
    headers = {"X-Khaliduo-Station": pending["token"]}
    assert (
        client.post(PAIR + "/approve", json={"device_number": pending["device_number"]}).status_code
        == 200
    )
    names = {"request_id": str(uuid4()), "people": [{"number": "007", "name": "Test"}]}
    assert client.post(PAIR + "/directory", headers=headers, json=names).status_code == 200
    for i in (1, 2):
        db.add(
            Employee(
                company_id=admin.company_id,
                name=f"=Test{i}",
                employee_code=f"E{i}",
                email=f"e{i}@example.invalid",
            )
        )
    db.commit()
    a, b = [str(row.id) for row in db.scalars(select(Employee).order_by(Employee.employee_code))]
    event = {"number": "007", "occurred_at": "2026-12-30T09:00:00", "kind": 0}

    def upload(items):
        return client.post(PAIR + "/import-file", json={"events": items})

    def rows(**kw):
        return client.post(PAIR + "/ledger", json={"period": "2026-12", **kw}).json()["data"]

    for bad in [
        {**event, "number": "9"},
        {**event, "occurred_at": "2026-12-25T23:59:59"},
        {**event, "occurred_at": "2026-12-29T23:59:59"},
        {**event, "occurred_at": "2026-12-31T00:00:00"},
        {**event, "photo": "x"},
    ]:
        assert upload([event, bad]).status_code == 422
    assert rows()["total"] == 0
    assert upload([event, event]).json()["data"] == {"added": 1, "duplicates": 1}
    assert rows()["rows"][0]["employee"] is None
    assert client.post(PAIR + "/ledger", json={"period": "2026-11"}).status_code == 422
    assert rows(period="2026-12-27")["total"] == 0

    def link(employee, action):
        assert (
            client.post(
                BASE + "/link", json={"employee_id": employee, "number": "007", "action": action}
            ).status_code
            == 200
        )

    assert upload([{**event, "occurred_at": "2026-12-30T09:00:05"}]).json()["data"]["added"] == 1
    link(a, "link")
    assert rows(employee_id=a)["total"] == 1
    person = db.scalar(select(Employee).where(Employee.employee_code == "E1"))
    assert terminal_attendance.tracker_punches(db, admin.company_id, person.id)["times"] == [
        "09:00:00"
    ]
    assert terminal_attendance.my_punches(db, person, "2026-12", 1)["times"] == [
        "2026-12-30T09:00:00"
    ]
    assert (
        terminal_attendance.latest_today(db, admin.company_id, person.id) == "2026-12-30T09:00:00"
    )
    assert rows(employee_id=b)["total"] == 0
    more = [{**event, "occurred_at": f"2026-12-30T10:{i:02d}:00"} for i in range(51)]
    assert upload(more).json()["data"]["added"] == 51
    assert rows()["more"] and rows(page=2)["rows"][0]["punches"] == 52
    assert rows(search="missing")["total"] == 0
    assert rows(search="007")["rows"][0]["position"] == 1
    file = client.post(PAIR + "/ledger.xlsx", json={"period": "2026-12-30"})
    assert "no-store" in file.headers["cache-control"]
    tab = load_workbook(BytesIO(file.content)).active
    assert tab.max_row == 53
    assert tab["C2"].value == "007" and tab["D2"].data_type == "s" and tab["D2"].value == "=Test1"
    link(a, "unlink")
    link(b, "link")
    assert upload([{**event, "occurred_at": "2026-12-30T11:00:00"}]).status_code == 200
    assert rows(employee_id=a)["total"] == 52 and rows(employee_id=b)["total"] == 0
    assert rows(page=2)["rows"][-1]["id"] is None
    admin.company_id = uuid4()
    db.commit()
    assert rows()["total"] == 0
    admin.data_scope = "assigned_teams"
    db.commit()
    assert client.post(PAIR + "/ledger", json={"period": "2026-12"}).status_code == 403
    assert upload([event]).status_code == 403


def test_repeat_windows_are_anchored_reversible_and_batched(office):
    from sqlalchemy import event
    from app.services.terminal_attendance import store_punches

    _, db, _admin = office
    setup_review(office)
    roster = db.query(TerminalRoster).one()
    now = datetime(2026, 12, 31, 12)

    def punch(clock, number="007", kind=0):
        return dict(
            number=number, occurred_at=datetime.fromisoformat("2026-12-" + clock), kind=kind
        )

    def send(items):
        return store_punches(db, roster, items, "terminal", now)

    def visible():
        return list(
            db.scalars(
                select(TerminalEvent.occurred_at)
                .where(TerminalEvent.is_repeat.is_(False))
                .order_by(TerminalEvent.occurred_at)
            )
        )

    assert send([punch("30T10:20:24"), punch("30T10:20:20")]) == 2
    assert visible() == [datetime(2026, 12, 30, 10, 20, 20)]
    entries = [punch("30T10:20:16"), punch("30T10:20:18"), punch("30T10:20:21")]
    assert send(entries) == 3 and send(entries) == 0
    assert visible() == [datetime(2026, 12, 30, 10, 20, s) for s in (16, 24)]
    assert (
        send(
            [
                punch("30T10:20:17", kind=1),
                punch("30T10:20:17", "7"),
                punch("30T23:59:59"),
                punch("31T00:00:00"),
            ]
        )
        == 4
    )
    assert len(visible()) == 6 and db.query(TerminalEvent).count() == 9
    calls = []

    def record(*args):
        calls.append(1)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        assert send([punch("30T11:00:0" + str(i % 2), str(i // 2)) for i in range(200)]) == 200
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert len(calls) <= 5 and len(visible()) == 106
