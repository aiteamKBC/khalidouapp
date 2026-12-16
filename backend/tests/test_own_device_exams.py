# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 022 agent X: own-device exams from the tracker (contracts.md section 2).

Black-box over HTTP with invented people and papers. Expected outcomes come
from the contract (codes, reasons, one log entry per refusal), not the code.
"""

import json
import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.core.security import create_device_token, hash_token
from app.models import AuditLog, Device, DeviceToken, Employee
from app.models.assessments import (
    AssessmentCompanySettings,
    AssessmentDeviceTicket,
    AssessmentExamStationSession,
    AssessmentLogEvent,
)
from app.models.device_sign_in_attempt import DeviceSignInAttempt
from app.services import assessment_exams, assessment_own_device
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import assign_direct, error, reveal_code, sign_in, station
from test_hci_foundation import data, hci_api  # noqa: F401

WINDOW = "X-Khaliduo-Window"
NEW = "2.0.24"


def make_device(h, who="visible", *, seen_minutes_ago=1, version=NEW, name=None):
    """A synthetic tracker install for ``who``; returns (device id, auth headers)."""
    employee = h.employees[who]
    with h.factory() as db:
        device = Device(
            company_id=employee.company_id,
            employee_id=employee.id,
            device_name=name or f"Invented laptop {uuid4().hex[:6]}",
            installation_id=str(uuid4()),
            operating_system="Windows",
            agent_version=version,
            status="active",
            last_seen_at=datetime.now(UTC) - timedelta(minutes=seen_minutes_ago),
        )
        db.add(device)
        db.flush()
        token = create_device_token(
            device_id=device.id, employee_id=employee.id, company_id=employee.company_id
        )
        db.add(
            DeviceToken(
                company_id=employee.company_id,
                device_id=device.id,
                token_hash=hash_token(token),
                issued_at=datetime.now(UTC),
            )
        )
        db.commit()
        return device.id, {"Authorization": f"Bearer {token}"}


def new_key():
    return secrets.token_urlsafe(32)


def ask_ticket(h, headers, key=None, version=NEW):
    return h.client.post(
        "/api/v1/agent/exam-ticket",
        headers=headers,
        json={"window_key": key or new_key(), "agent_version": version},
    )


def redeem(h, ticket, key=None):
    headers = {WINDOW: key} if key is not None else {}
    return station(h, "POST", "/sign-in/ticket", json={"ticket": ticket}, headers=headers)


def own_session(h, headers):
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    body = data(redeem(h, ticket, key))
    return body, key


def error_logs(h, event_type):
    with h.factory() as db:
        return list(
            db.scalars(
                select(AssessmentLogEvent).where(
                    AssessmentLogEvent.company_id == h.company_id,
                    AssessmentLogEvent.event_type == event_type,
                )
            )
        )


def all_log_text(h):
    with h.factory() as db:
        rows = db.scalars(select(AssessmentLogEvent)).all()
        return json.dumps([[row.summary, row.details, row.group_key] for row in rows])


@pytest.fixture()
def ready(exam):
    """An exam assigned directly to the visible employee (ready, no code yet)."""
    h = exam
    h.exam_id = paper(h, "OD1")
    h.ready_request = assign_direct(h, "visible", h.exam_id)
    return h


# ---- ticket -------------------------------------------------------------------------


def test_ticket_is_issued_only_to_the_assigned_device_and_opens_a_list_without_a_code(ready):
    h = ready
    _, headers = make_device(h)
    key = new_key()
    issued = data(ask_ticket(h, headers, key))
    assert issued["ticket"].startswith("kxt_") and issued["exam_path"] == "/exam"
    with h.factory() as db:
        row = db.scalar(select(AssessmentDeviceTicket))
        # Hashes only: neither the ticket nor the key is stored.
        assert row.ticket_hash != issued["ticket"] and len(row.ticket_hash) == 64
        assert key not in (row.window_key_hash, row.ticket_hash)
    body = data(redeem(h, issued["ticket"], key))
    assert body["access"] == "own_device" and body["list_open"] is True
    token = body["session_token"]
    window = {WINDOW: key}
    listed = data(station(h, "GET", "/exams", token, headers=window))
    assert listed["access"] == "own_device"
    assert [row["request_id"] for row in listed["exams"]] == [h.ready_request["id"]]
    assert listed["exams"][0]["state"] == "available"
    intro = data(station(h, "POST", f"/exams/{h.ready_request['id']}/open", token, headers=window))
    assert intro["attempt_id"]
    session = data(station(h, "GET", "/session", token, headers=window))
    assert session["access"] == "own_device"
    with h.factory() as db:
        stored = db.scalar(
            select(AssessmentExamStationSession).where(
                AssessmentExamStationSession.ended_at.is_(None)
            )
        )
        assert stored.access == "own_device" and stored.tracker_device_id is not None
    # HR's Codes & sessions shows how the session was opened and on which computer.
    rows = data(h.api("GET", "/assessments/exam-sessions"))
    assert rows[0]["access"] == "own_device" and rows[0]["device_name"].startswith("Invented")


def test_a_browser_session_still_needs_the_code(ready):
    h = ready
    make_device(h)
    token = sign_in(h)
    assert error(station(h, "GET", "/exams", token)) == (409, "EXAM_CODE_REQUIRED")
    # The window header changes nothing for a code session.
    response = station(h, "GET", "/exams", token, headers={WINDOW: new_key()})
    assert error(response) == (409, "EXAM_CODE_REQUIRED")
    code = data(reveal_code(h, "visible"))["code"]
    listed = data(station(h, "POST", "/redeem", token, json={"code": code}))
    assert listed["access"] == "code"
    rows = data(h.api("GET", "/assessments/exam-sessions"))
    assert rows[0]["access"] == "code" and rows[0]["device_name"] is None


def _refused(h, response, code):
    assert response.status_code == 403, response.text
    assert response.json()["error"]["code"] == code
    return response.json()["error"]


def test_ticket_refusals_in_contract_order_each_logged_once(ready):
    h = ready
    old_id, old_headers = make_device(h, seen_minutes_ago=60, name="Invented old laptop")
    new_id, new_headers = make_device(h, seen_minutes_ago=1, name="Invented new laptop")

    # Two active computers and none chosen: neither opens exams without a code.
    _refused(h, ask_ticket(h, new_headers), "EXAM_DEVICE_NOT_CONFIRMED")
    _refused(h, ask_ticket(h, old_headers), "EXAM_DEVICE_NOT_CONFIRMED")
    # HR marks the new laptop; the old one is not the exam device.
    marked = h.client.post(f"/api/v1/devices/{new_id}/exam-device", headers=h.headers["hr"])
    assert marked.status_code == 200, marked.text
    _refused(h, ask_ticket(h, old_headers), "DEVICE_NOT_ASSIGNED")
    # Tracker too old (unparsable counts as below).
    err = _refused(h, ask_ticket(h, new_headers, version="2.0.23"), "TRACKER_TOO_OLD")
    assert err["details"]["minimum"] == "2.0.24"
    _refused(h, ask_ticket(h, new_headers, version="dev"), "TRACKER_TOO_OLD")
    # Pending change: someone else tried to sign in on this computer.
    with h.factory() as db:
        db.add(
            DeviceSignInAttempt(
                company_id=h.company_id,
                device_id=new_id,
                employee_id=h.employees["hidden"].id,
                owner_employee_id=h.employees["visible"].id,
            )
        )
        db.commit()
    _refused(h, ask_ticket(h, new_headers), "DEVICE_CHANGE_PENDING")
    # Company switch off wins over everything else.
    turned = data(h.api("PUT", "/assessments/settings", json={"own_device_exams": False}))
    assert turned["own_device_exams"] is False
    _refused(h, ask_ticket(h, new_headers), "OWN_DEVICE_EXAMS_OFF")
    _refused(h, ask_ticket(h, old_headers), "OWN_DEVICE_EXAMS_OFF")
    settings = data(h.api("GET", "/assessments/settings"))
    assert settings["own_device_exams"] is False and settings["time_zone"]
    with h.factory() as db:
        audit = db.scalar(select(AuditLog).where(AuditLog.action == "assessment_settings_updated"))
        assert audit is not None
    reasons = [row.details["reason"] for row in error_logs(h, "own_device_ticket_refused")]
    assert sorted(reasons) == sorted(
        [
            "exam_device_unconfirmed",
            "exam_device_unconfirmed",
            "not_assigned",
            "tracker_too_old",
            "tracker_too_old",
            "change_pending",
            "setting_off",
            "setting_off",
        ]
    )
    with h.factory() as db:
        assert db.scalar(select(AssessmentDeviceTicket)) is None
    # A team leader cannot change the switch.
    assert (
        h.api("PUT", "/assessments/settings", "lead", json={"own_device_exams": True}).status_code
        == 403
    )


def test_another_persons_device_never_gets_his_ticket(ready):
    h = ready
    _, hidden_headers = make_device(h, "hidden")
    # The ticket is the device owner's: it never lists the visible person's exam.
    key = new_key()
    issued = data(ask_ticket(h, hidden_headers, key))
    body = data(redeem(h, issued["ticket"], key))
    listed = data(station(h, "GET", "/exams", body["session_token"], headers={WINDOW: key}))
    assert listed["exams"] == [] and listed["all_done"] is False
    response = station(
        h,
        "POST",
        f"/exams/{h.ready_request['id']}/open",
        body["session_token"],
        headers={WINDOW: key},
    )
    assert error(response) == (404, "EXAM_NOT_ON_LIST")


def test_inactive_employee_gets_no_ticket(ready):
    h = ready
    device_id, _ = make_device(h)
    with h.factory() as db:
        employee = db.get(Employee, h.employees["visible"].id)
        employee.status = "inactive"
        device = db.get(Device, device_id)
        with pytest.raises(Exception) as caught:
            assessment_own_device.issue_ticket(db, device, new_key(), NEW)
        assert caught.value.code == "EMPLOYEE_NOT_ACTIVE"
    assert [row.details["reason"] for row in error_logs(h, "own_device_ticket_refused")] == [
        "inactive"
    ]


# ---- redeem -------------------------------------------------------------------------


def test_redeem_refusals_one_message_one_log_entry_each(ready, monkeypatch):
    h = ready
    device_id, headers = make_device(h)
    message = "This exam link can only be opened from the Khaliduo tracker."
    secrets_seen = []

    def refused(response, reason):
        assert response.status_code == 401, response.text
        body = response.json()["error"]
        assert (body["code"], body["message"]) == ("EXAM_TICKET_INVALID", message)
        return reason

    expected = []
    # Missing header.
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    secrets_seen += [ticket, key]
    expected.append(refused(redeem(h, ticket), "no_window"))
    # The same ticket again (spent by the refusal): reused.
    expected.append(refused(redeem(h, ticket, key), "reused"))
    # Wrong key (a pasted ticket in another browser).
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    secrets_seen += [ticket, key]
    expected.append(refused(redeem(h, ticket, new_key()), "window_mismatch"))
    # Expired after 60 s.
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    secrets_seen += [ticket, key]
    real, clock = datetime.now(UTC), assessment_exams.now
    monkeypatch.setattr(assessment_exams, "now", lambda: real + timedelta(seconds=61))
    expected.append(refused(redeem(h, ticket, key), "expired"))
    monkeypatch.setattr(assessment_exams, "now", clock)
    # Device revoked after the ticket was issued.
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    secrets_seen += [ticket, key]
    with h.factory() as db:
        device = db.get(Device, device_id)
        device.status, device.revoked_at = "revoked", datetime.now(UTC)
        db.commit()
    expected.append(refused(redeem(h, ticket, key), "device_changed"))
    with h.factory() as db:
        device = db.get(Device, device_id)
        device.status, device.revoked_at = "active", None
        db.commit()
    # Employee no longer active.
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    secrets_seen += [ticket, key]
    with h.factory() as db:
        db.get(Employee, h.employees["visible"].id).status = "inactive"
        db.commit()
    expected.append(refused(redeem(h, ticket, key), "inactive"))
    # Unknown ticket, even with a known window key: refused with the same
    # message but not logged (it has no known owner, R08).
    refused(redeem(h, "kxt_" + "A" * 43, key), "unknown")

    reasons = [row.details["reason"] for row in error_logs(h, "own_device_ticket_refused")]
    assert sorted(reasons) == sorted(expected)
    text = all_log_text(h)
    with h.factory() as db:
        hashes = [
            value
            for row in db.scalars(select(AssessmentDeviceTicket))
            for value in (row.ticket_hash, row.window_key_hash)
        ]
    for secret in secrets_seen + hashes:
        assert secret not in text


def test_reuse_after_success_is_refused(ready):
    h = ready
    _, headers = make_device(h)
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    data(redeem(h, ticket, key))
    assert error(redeem(h, ticket, key)) == (401, "EXAM_TICKET_INVALID")
    assert [row.details["reason"] for row in error_logs(h, "own_device_ticket_refused")] == [
        "reused"
    ]
    assert len(error_logs(h, "own_device_session_started")) == 1
    assert len(error_logs(h, "own_device_ticket_issued")) == 1


def test_every_later_request_needs_the_window_key(ready):
    h = ready
    _, headers = make_device(h)
    body, key = own_session(h, headers)
    token = body["session_token"]
    assert error(station(h, "GET", "/exams", token)) == (401, "EXAM_SESSION_INVALID")
    response = station(h, "GET", "/exams", token, headers={WINDOW: new_key()})
    assert error(response) == (401, "EXAM_SESSION_INVALID")
    response = station(h, "POST", f"/exams/{h.ready_request['id']}/open", token)
    assert error(response) == (401, "EXAM_SESSION_INVALID")
    # Logged (at most once a minute), and the session itself stays usable.
    assert len(error_logs(h, "own_device_window_mismatch")) == 1
    assert data(station(h, "GET", "/exams", token, headers={WINDOW: key}))["exams"]
    assert key not in all_log_text(h)


# ---- HR views and the tracker's Assessments section ---------------------------------------


def test_assigned_device_on_the_employees_list_and_person_panel(ready):
    h = ready
    make_device(h, seen_minutes_ago=90, name="Invented spare laptop")
    main_id, _ = make_device(h, seen_minutes_ago=2, name="Invented main laptop", version="2.0.20")
    # Two computers: none is the exam device until HR chooses.
    rows = {row["name"]: row for row in data(h.api("GET", "/assessments/employees"))}
    assert rows["Fixture visible"]["assigned_device"] is None
    assert rows["Fixture visible"]["exam_device"]["state"] == "unchosen"
    marked = h.client.post(f"/api/v1/devices/{main_id}/exam-device", headers=h.headers["hr"])
    assert marked.status_code == 200, marked.text
    rows = {row["name"]: row for row in data(h.api("GET", "/assessments/employees"))}
    assert rows["Fixture visible"]["assigned_device"] == {
        "name": "Invented main laptop",
        "agent_version": "2.0.20",
    }
    assert rows["Fixture hidden"]["assigned_device"] is None
    panel = data(h.api("GET", f"/assessments/employees/{h.employees['visible'].id}/assessments"))
    assert panel["assigned_device"]["name"] == "Invented main laptop"


def test_tracker_readiness_counts_people_below_the_minimum(ready):
    h = ready
    path = f"/assessments/tests/{h.exam_id}/tracker-readiness"
    # Assigned: visible (no device yet).
    assert data(h.api("GET", path)) == {
        "minimum_version": "2.0.24",
        "below_count": 1,
        "assigned_count": 1,
    }
    make_device(h, version="2.0.23")
    assert data(h.api("GET", path))["below_count"] == 1
    newer_id, _ = make_device(h, version="2.0.24", seen_minutes_ago=0)
    # Two computers and none chosen: still counted (no exam device yet).
    assert data(h.api("GET", path))["below_count"] == 1
    marked = h.client.post(f"/api/v1/devices/{newer_id}/exam-device", headers=h.headers["hr"])
    assert marked.status_code == 200, marked.text
    assert data(h.api("GET", path))["below_count"] == 0
    assign_direct(h, "hidden", h.exam_id)
    assert data(h.api("GET", path)) == {
        "minimum_version": "2.0.24",
        "below_count": 1,
        "assigned_count": 2,
    }
    # The editor note is for people who may edit the test.
    assert h.api("GET", path, "lead").status_code == 404


def test_tracker_assessments_reuse_the_portal_rules(ready):
    h = ready
    _, headers = make_device(h)
    base = "/api/v1/agent/me/assessments"
    summary = data(h.client.get(f"{base}/summary", headers=headers))
    assert [row["state"] for row in summary["exams"]] == ["ready"]
    assert summary["badge"] == 1 and summary["results"] == [] and summary["due"] == []
    catalogue = data(h.client.get(f"{base}/catalogue", headers=headers))
    offered = [exam for subject in catalogue["subjects"] for exam in subject["exams"]]
    assert [exam["code"] for exam in offered] == ["OD1"]
    # A request for another offered exam, then cancelled, exactly as on the portal.
    other = paper(h, "OD2")
    made = data(
        h.client.post(
            f"{base}/exam-requests",
            headers=headers,
            json={
                "instrument_id": other,
                "note": "Ready for the next level.",
                "request_key": f"tracker-{uuid4()}",
            },
        ),
        201,
    )
    assert made["status"] in ("pending_leader", "pending_hr")
    summary = data(h.client.get(f"{base}/summary", headers=headers))
    states = {row["request_id"]: row["state"] for row in summary["exams"]}
    assert states[made["id"]] == "waiting_hr" and summary["badge"] == 1
    cancelled = data(
        h.client.post(
            f"{base}/exam-requests/{made['id']}/cancel",
            headers=headers,
            json={"expected_revision": made["revision"]},
        )
    )
    assert cancelled["status"] == "cancelled"
    # Device auth only: an employee portal token is not accepted here.
    portal = h.client.get(f"{base}/summary", headers=h.emp_headers["visible"])
    assert portal.status_code == 401


def test_cors_preflight_allows_the_window_header(hci_api, monkeypatch):
    # The tracker's exam window adds X-Khaliduo-Window; a cross-origin
    # preflight must accept it (credentials on, so "*" must echo the name).
    from app.core.config import settings

    origin = (settings.cors_origins or ["http://localhost:5173"])[0]
    if origin == "*":
        origin = "http://localhost:5173"
    response = hci_api.client.options(
        "/api/v1/exam-station/sign-in/ticket",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type, x-khaliduo-window",
        },
    )
    if origin not in settings.cors_origins and "*" not in settings.cors_origins:
        pytest.skip("no CORS origin configured for tests")
    assert response.status_code == 200
    assert "x-khaliduo-window" in response.headers["access-control-allow-headers"].lower()


def test_switch_turned_off_after_issue_refuses_the_ticket(ready):
    """HR turns "Allow exams without a code" off inside the 60 s window."""
    h = ready
    _, headers = make_device(h)
    key = new_key()
    ticket = data(ask_ticket(h, headers, key))["ticket"]
    with h.factory() as db:
        db.add(AssessmentCompanySettings(company_id=h.company_id, own_device_exams=False))
        db.commit()
    assert error(redeem(h, ticket, key)) == (401, "EXAM_TICKET_INVALID")
    assert [row.details["reason"] for row in error_logs(h, "own_device_ticket_refused")] == [
        "setting_off"
    ]


# ---- review fix M3: later revocation ------------------------------------------------------


def _start(h, token, key, request_id):
    window = {WINDOW: key}
    intro = data(station(h, "POST", f"/exams/{request_id}/open", token, headers=window))
    body = {"language": "en", "expected_revision": intro["revision"]}
    return data(station(h, "POST", "/attempt/start", token, json=body, headers=window))


@pytest.mark.parametrize("change", ["revoked", "newer_device", "pending", "switch_off"])
def test_a_revoked_own_device_session_cannot_list_or_open(ready, change):
    """M3: after the session opened, the computer stops being the assigned
    one (or HR turns the switch off): list and open are refused."""
    h = ready
    device_id, headers = make_device(h)
    body, key = own_session(h, headers)
    token, window = body["session_token"], {WINDOW: key}
    assert data(station(h, "GET", "/exams", token, headers=window))["exams"]
    with h.factory() as db:
        if change == "revoked":
            device = db.get(Device, device_id)
            device.status, device.revoked_at = "revoked", datetime.now(UTC)
        elif change == "pending":
            db.add(
                DeviceSignInAttempt(
                    company_id=h.company_id,
                    device_id=device_id,
                    employee_id=h.employees["hidden"].id,
                    owner_employee_id=h.employees["visible"].id,
                )
            )
        elif change == "switch_off":
            db.add(AssessmentCompanySettings(company_id=h.company_id, own_device_exams=False))
        db.commit()
    if change == "newer_device":
        make_device(h, seen_minutes_ago=0)
    assert error(station(h, "GET", "/exams", token, headers=window)) == (
        401,
        "EXAM_SESSION_INVALID",
    )
    response = station(h, "POST", f"/exams/{h.ready_request['id']}/open", token, headers=window)
    assert error(response) == (401, "EXAM_SESSION_INVALID")


def test_an_attempt_in_progress_continues_after_revocation(ready):
    """M3: answers are never lost; the running attempt reopens and saves."""
    h = ready
    device_id, headers = make_device(h)
    body, key = own_session(h, headers)
    token, window = body["session_token"], {WINDOW: key}
    attempt = _start(h, token, key, h.ready_request["id"])
    with h.factory() as db:
        device = db.get(Device, device_id)
        device.status, device.revoked_at = "revoked", datetime.now(UTC)
        db.commit()
    reopened = station(h, "POST", f"/exams/{h.ready_request['id']}/open", token, headers=window)
    assert reopened.status_code == 200, reopened.text
    current = data(station(h, "GET", "/attempt", token, headers=window))
    assert current["attempt_id"] == attempt["attempt_id"]


def test_switch_off_keeps_a_session_with_a_running_exam(ready):
    """M3: HR turns the switch off while an own-device exam runs: that session
    stays open (answers keep saving), and the audit counts what was closed."""
    h = ready
    _, headers = make_device(h)
    body, key = own_session(h, headers)
    _start(h, body["session_token"], key, h.ready_request["id"])
    assert (
        data(h.api("PUT", "/assessments/settings", json={"own_device_exams": False}))[
            "own_device_exams"
        ]
        is False
    )
    with h.factory() as db:
        open_rows = db.scalars(
            select(AssessmentExamStationSession).where(
                AssessmentExamStationSession.ended_at.is_(None)
            )
        ).all()
        assert len(open_rows) == 1 and open_rows[0].attempt_id is not None
        audit = db.scalars(
            select(AuditLog).where(AuditLog.action == "assessment_settings_updated")
        ).all()
        assert audit[-1].details["own_device_sessions_closed"] == 0
    window = {WINDOW: key}
    current = data(station(h, "GET", "/attempt", body["session_token"], headers=window))
    assert current["attempt_id"]


def test_switch_off_ends_a_session_without_an_attempt(ready):
    h = ready
    _, headers = make_device(h)
    own_session(h, headers)
    data(h.api("PUT", "/assessments/settings", json={"own_device_exams": False}))
    with h.factory() as db:
        rows = db.scalars(select(AssessmentExamStationSession)).all()
        assert [(row.access, row.end_reason) for row in rows] == [("own_device", "closed")]


def test_log_cleanup_purges_tickets_older_than_a_day(ready):
    """Review fix: tickets (60 s) are deleted a day after issue by the Logs
    retention step that the API loop and the worker already run."""
    from app.services import assessment_logs

    h = ready
    _, headers = make_device(h)
    data(ask_ticket(h, headers))
    with h.factory() as db:
        issued = db.scalar(select(AssessmentDeviceTicket.issued_at))
        assert (
            assessment_logs.cleanup(db, assessment_exams.utc(issued) + timedelta(hours=23))[
                "device_tickets"
            ]
            == 0
        )
        removed = assessment_logs.cleanup(
            db, assessment_exams.utc(issued) + timedelta(days=1, minutes=1), company_id=h.company_id
        )
        assert removed["device_tickets"] == 1
        assert db.scalar(select(AssessmentDeviceTicket.id)) is None
