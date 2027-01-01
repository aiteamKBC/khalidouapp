"""End-to-end station API scenarios with the isolated office fixture."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import event

from app.models import TerminalEvent, TerminalPair, TerminalRosterPerson
from app.services import terminal_leases
from test_terminal_roster import PAIR, BASE, setup_review, office as office_fixture

office = office_fixture
TAG = "f" * 64
MODE = {"mode": "checked"}


def start(client, tag=TAG, modern=True):
    response = client.post(PAIR + "/start", json={"terminal_tag": tag, "supports_lease": modern})
    assert response.status_code == 200
    return response.json()["data"]


def approve(client, setup, parent=None):
    data = {"device_number": setup["device_number"]}
    if parent:
        data["backup_for"] = parent
    return client.post(PAIR + "/approve", json=data)


def post(client, setup, name, data, key=None):
    headers = {"X-Khaliduo-Station": setup["token"]}
    if key:
        headers["X-Khaliduo-Reader"] = key
    return client.post(PAIR + "/" + name, json=data, headers=headers)


def claim(client, setup, previous=None, release=False):
    response = post(client, setup, "lease", {**MODE, "previous": previous, "release": release})
    assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
    return response.json()["data"]


def connection(client):
    return client.post(BASE + "/review", json={}).json()["data"]["connection"]


def directory(client, setup, key, name="One"):
    return post(
        client,
        setup,
        "directory",
        {"request_id": str(uuid4()), "people": [{"number": "007", "name": name}]},
        key,
    )


def deliver(client, setup, key):
    return post(
        client,
        setup,
        "events",
        {
            "request_id": str(uuid4()),
            **MODE,
            "events": [{"number": "007", "occurred_at": "2026-12-30T19:00:01", "kind": 0}],
        },
        key,
    )


def pair_office(office):
    setup_review(office)
    client, _, _ = office
    primary = start(client, modern=False)
    assert approve(client, primary).status_code == 200
    key = claim(client, primary)["lease_id"]
    assert directory(client, primary, key).status_code == 200
    backup = start(client)
    assert approve(client, backup, connection(client)["id"]).status_code == 200
    return primary, backup, key


def test_crash_takeover_replay_and_fenced_failback(office, monkeypatch):
    class Clock(datetime):
        at = datetime.now(UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.at

    monkeypatch.setattr(terminal_leases, "datetime", Clock)
    client, db, _ = office
    primary, backup, original = pair_office(office)
    assert deliver(client, primary, original).status_code == 200
    assert not claim(client, backup)["granted"]
    assert not claim(client, primary)["granted"]  # Duplicate process, same token.
    assert deliver(client, backup, original).status_code == 409
    assert deliver(client, primary, None).status_code == 409
    Clock.at += timedelta(seconds=104)
    assert not claim(client, backup)["granted"]
    Clock.at += timedelta(seconds=1)
    assert not claim(client, primary, original)["granted"]
    lease = claim(client, backup)
    key = lease["lease_id"]
    assert lease["backup"] and len(lease["backup_proof"]) == 64
    assert primary["token"] not in str(lease)
    assert len(lease["receipts"]) == 1
    assert key != original
    summary = connection(client)
    assert summary["backups"][0]["id"] == summary["reader"]
    assert summary["reader"].startswith(lease["station_ref"])
    assert lease["backup_proof"] not in str(summary)
    assert key not in str(summary) and backup["token"] not in str(summary)
    assert directory(client, primary, original, "Stale").status_code == 409
    assert db.query(TerminalRosterPerson).one().name == "One"
    assert directory(client, backup, key).status_code == 200
    assert deliver(client, backup, key).status_code == 200
    assert db.query(TerminalEvent).count() == 1
    assert deliver(client, primary, original).status_code == 409
    assert not claim(client, primary, original, True)["granted"]
    renewed = claim(client, backup, key)
    assert renewed["lease_id"] == key and "receipts" not in renewed
    assert not claim(client, primary)["granted"]
    assert not claim(client, backup, key)["granted"]
    assert not claim(client, primary)["granted"]  # Wait for reader to close.
    claim(client, backup, key, True)
    assert not claim(client, backup)["granted"]
    fresh = claim(client, primary)["lease_id"]
    assert fresh != original
    assert deliver(client, primary, original).status_code == 409
    assert deliver(client, primary, fresh).status_code == 200
    assert db.query(TerminalEvent).count() == 1


def test_upgrade_gates_backup_approval_and_revocation(office):
    client, db, admin = office
    setup_review(office)
    old = start(client, modern=False)
    assert approve(client, old).status_code == 200
    summary = connection(client)
    parent = summary["id"]
    assert not summary["failover_ready"]
    backup = start(client)
    assert approve(client, backup, parent).status_code == 409
    assert post(client, backup, "lease", MODE).status_code == 403
    key = claim(client, old)["lease_id"]
    assert approve(client, start(client, modern=False), parent).status_code == 409
    assert approve(client, start(client, "d" * 64), parent).status_code == 409
    assert approve(client, backup, str(uuid4())).status_code == 409
    admin.data_scope = "assigned_teams"
    db.commit()
    assert approve(client, backup, parent).status_code == 403
    admin.data_scope = "company"
    db.commit()
    assert approve(client, backup, parent).status_code == 200
    assert approve(client, backup, parent).status_code == 403
    assert post(client, backup, "status", {"mode": "waiting"}).json()["data"]["approved"]
    claim(client, old, key, True)
    granted = claim(client, backup)
    assert granted["granted"]
    backup_id = connection(client)["reader"]
    assert client.post(PAIR + "/disconnect", json={"connection_id": backup_id}).status_code == 200
    assert deliver(client, backup, granted["lease_id"]).status_code == 403
    assert not claim(client, old)["granted"]  # Old reader could still be offline.
    assert connection(client)["backups"] == []
    assert db.query(TerminalPair).filter_by(active=True).count() == 1
    assert client.post(PAIR + "/disconnect", json={"connection_id": parent}).status_code == 200
    assert post(client, old, "lease", MODE).status_code == 403


def test_standby_request_budget_and_staggered_takeover(office):
    client, db, _ = office
    primary, backup, key = pair_office(office)
    parent = connection(client)["id"]
    second = start(client)
    assert approve(client, second, parent).status_code == 200
    assert approve(client, start(client), parent).status_code == 200
    assert approve(client, start(client), parent).status_code == 409
    queries = []
    engine = db.get_bind()

    def count(conn, cursor, statement, params, context, many):
        queries.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        assert not claim(client, backup)["granted"]
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert len(queries) <= 3 and all(
        q.startswith("SELECT") and "terminal_events" not in q for q in queries
    )
    claim(client, primary, key, True)
    assert claim(client, second)["granted"]
    assert not claim(client, backup)["granted"]
    assert client.post(PAIR + "/disconnect", json={"connection_id": parent}).status_code == 200
    assert db.query(TerminalPair).count() == 0
    assert post(client, second, "lease", MODE).status_code == 403


def test_approved_backup_survives_code_cleanup_and_abandoned_return(office, monkeypatch):
    client, db, _ = office
    primary, backup, key = pair_office(office)
    row = db.query(TerminalPair).filter(TerminalPair.backup_for.is_not(None)).one()
    row.expires_at = datetime.now(UTC) - timedelta(days=1)
    db.commit()
    start(client)
    assert len(connection(client)["backups"]) == 1
    claim(client, primary, key, True)
    current = claim(client, backup)["lease_id"]
    assert not claim(client, primary)["granted"]
    assert not claim(client, backup, current)["granted"]
    claim(client, backup, current, True)
    assert not claim(client, backup)["granted"]

    class Later(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(UTC) + timedelta(minutes=3)

    monkeypatch.setattr(terminal_leases, "datetime", Later)
    assert claim(client, backup)["granted"]
    assert post(client, backup, "status", MODE, current).status_code == 409
    assert post(client, backup, "lease", {**MODE, "previous": "bad-id"}).status_code == 422
