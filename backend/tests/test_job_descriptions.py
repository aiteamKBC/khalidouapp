"""Spec 022 section 5: job descriptions (HR, employee portal, tracker).

Invented people and invented text only. Expected values are written by hand
from the contract: who may see a job description, the version states, what an
approval records, the reminder rule, and that no job description text reaches
a log, the audit log, an event detail or a notification.
"""

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from test_assessment_survey import device_headers, employee_headers
from test_hci_foundation import data, hci_api  # noqa: F401
from app.core.config import settings
from app.models import (
    AuditLog,
    Employee,
    JobDescriptionEvent,
    JobDescriptionVersion,
    TaskNotification,
    TeamMember,
)
from app.services import job_descriptions

MARK = "QUOKKA7"  # appears in every piece of invented job description text
API = "/api/v1/job-descriptions"
PORTAL = "/api/v1/employee-portal/job-description"
AGENT = "/api/v1/agent/me/job-description"


@pytest.fixture()
def h(hci_api, tmp_path, monkeypatch):  # noqa: F811 - the shared HCI fixture
    monkeypatch.setattr(settings, "job_description_storage_path", tmp_path / "jd")
    monkeypatch.setattr(settings, "job_description_reminder_days", 3)
    # No PDF work during these API tests; the PDF has its own test file.
    monkeypatch.setattr(job_descriptions, "_render", lambda db, jd, version: b"%PDF-1.7 invented")
    return hci_api


def content(extra: str = "") -> dict:
    return {
        "details": {"programme": f"Programme {MARK}", "line_manager": f"Manager {MARK}"},
        "note": None,
        "role_purpose": f"Purpose of the role {MARK}{extra}",
        "sections": [
            {"heading": f"Duties {MARK}", "list_label": "Duty", "items": [f"First duty {MARK}", f"Second duty {MARK}"]},
            {"heading": f"Working pattern {MARK}", "text": f"Free text {MARK}"},
        ],
        "outputs_and_performance_indicators": f"Outputs {MARK}",
        "skills": None,
        "effective_date_text": "1 September 2025",
        "acknowledgement_text": f"I have read this {MARK}",
    }


def hr(h, method, path, actor="hr", **kwargs):
    return h.client.request(method, API + path, headers=h.headers[actor], **kwargs)


def portal(h, method, path="", key="visible", **kwargs):
    return h.client.request(method, PORTAL + path, headers=employee_headers(h, key), **kwargs)


def create(h, key="visible", title=f"Data Officer {MARK}"):
    body = {
        "employee_id": str(h.employees[key].id),
        "job_title": title,
        "department": f"Operations {MARK}",
        "effective_date": "2025-09-01",
        "content": content(),
    }
    return data(hr(h, "POST", "", json=body))


def draft_id(detail: dict) -> str:
    return next(version["id"] for version in detail["versions"] if version["state"] == "draft")


def sent_jd(h, key="visible"):
    detail = create(h, key)
    data(hr(h, "POST", f"/versions/{draft_id(detail)}/send"))
    return detail["id"], draft_id(detail)


def pending_hash(h, key="visible"):
    return data(portal(h, "GET", key=key))["pending"]["content_hash"]


def approve(h, version_id, key="visible"):
    body = {"content_hash": pending_hash(h, key)}
    return data(portal(h, "POST", f"/versions/{version_id}/approve", key=key, json=body))


# ---- visibility ----------------------------------------------------------------------


def test_leader_teammate_candidate_and_other_company_get_404(h):
    jd_id, version_id = sent_jd(h)
    # The team leader of the employee's own team.
    for path in ("", f"/{jd_id}", f"/versions/{version_id}/pdf", "/export.csv"):
        response = hr(h, "GET", path, actor="lead")
        assert response.status_code == 404, path
        assert response.json()["error"]["code"] == "JD_NOT_FOUND"
    assert hr(h, "POST", f"/versions/{version_id}/withdraw", actor="lead").status_code == 404
    assert hr(h, "GET", f"/{jd_id}", actor="foreign").status_code == 404
    # A teammate (same team) with his own portal token.
    with h.factory() as db:
        team_id = db.scalar(select(TeamMember.team_id).where(TeamMember.employee_id == h.employees["visible"].id))
        db.add(TeamMember(team_id=team_id, employee_id=h.employees["hidden"].id, status="active", role="member"))
        db.commit()
    assert data(portal(h, "GET", key="hidden")) == {}
    for method, path in (
        ("POST", f"/versions/{version_id}/approve"),
        ("POST", f"/versions/{version_id}/request-changes"),
        ("GET", f"/versions/{version_id}/pdf"),
    ):
        response = portal(h, method, path, key="hidden", json={"comment": "x" * 20})
        assert response.status_code == 404, path
    # Through his tracker too.
    response = h.client.post(f"{AGENT}/versions/{version_id}/approve", headers=device_headers(h, "hidden"), json={})
    assert response.status_code == 404
    # A candidate: the portal refuses his token, and the service shows nothing.
    with h.factory() as db:
        person = db.get(Employee, h.employees["visible"].id)
        person.status = "candidate"
        db.commit()
        assert job_descriptions.employee_view(db, person) is None
        assert job_descriptions.documents_for(db, person) == []
        with pytest.raises(Exception) as caught:
            job_descriptions.approve(db, person, version_id, via="portal")
        assert getattr(caught.value, "status_code", None) == 404
    assert portal(h, "GET").status_code == 401
    # HR and general admin see it.
    assert data(hr(h, "GET", f"/{jd_id}"))["id"] == jd_id
    assert data(hr(h, "GET", f"/{jd_id}", actor="owner"))["id"] == jd_id


def test_archived_employee_loses_access_and_hr_keeps_it(h):
    jd_id, version_id = sent_jd(h)
    with h.factory() as db:
        person = db.get(Employee, h.employees["visible"].id)
        person.status = "archived"
        person.archived_at = datetime.now(UTC)
        db.commit()
        assert job_descriptions.employee_view(db, person) is None
    assert portal(h, "GET").status_code == 401
    detail = data(hr(h, "GET", f"/{jd_id}"))
    assert detail["employee"]["archived"] is True
    rows = data(hr(h, "GET", ""))["rows"]
    assert any(row["id"] == jd_id for row in rows)


# ---- states and versions -------------------------------------------------------------


def test_draft_is_hr_only_then_sent_viewed_approved(h):
    detail = create(h)
    assert detail["state"] == "draft" and len(detail["versions"]) == 1
    version_id = draft_id(detail)
    # A draft is never shown to the employee.
    assert data(portal(h, "GET")) == {}
    assert portal(h, "POST", f"/versions/{version_id}/approve", json={}).status_code == 404
    data(hr(h, "PUT", f"/versions/{version_id}", json={"department": f"Finance {MARK}"}))
    data(hr(h, "POST", f"/versions/{version_id}/send"))
    view = data(portal(h, "GET"))
    assert view["pending"]["id"] == version_id and view["in_force"] is None
    assert view["pending"]["department"] == f"Finance {MARK}"
    data(portal(h, "GET"))  # a second fetch does not add a second "viewed"
    result = approve(h, version_id)
    assert result["pending"] is None and result["in_force"]["id"] == version_id
    assert result["in_force"]["approved_at"]
    events = [event["event"] for event in data(hr(h, "GET", f"/{detail['id']}"))["events"]]
    assert events == ["created", "edited", "sent", "viewed", "approved", "title_updated"]
    assert data(hr(h, "GET", f"/{detail['id']}"))["state"] == "approved"
    # Approving twice is refused.
    assert portal(h, "POST", f"/versions/{version_id}/approve", json={}).status_code == 409


def test_withdraw_returns_sent_to_draft_and_resend(h):
    jd_id, version_id = sent_jd(h)
    data(hr(h, "POST", f"/versions/{version_id}/withdraw"))
    assert data(portal(h, "GET")) == {}
    assert data(hr(h, "GET", f"/{jd_id}"))["state"] == "draft"
    assert hr(h, "POST", f"/versions/{version_id}/withdraw").status_code == 409
    data(hr(h, "POST", f"/versions/{version_id}/send"))
    assert data(portal(h, "GET"))["pending"]["id"] == version_id
    events = [event["event"] for event in data(hr(h, "GET", f"/{jd_id}"))["events"]]
    assert events == ["created", "sent", "withdrawn", "resent", "viewed"]


def test_edit_approved_makes_new_draft_and_what_changed_is_required(h):
    jd_id, first = sent_jd(h)
    approve(h, first)
    new = data(hr(h, "POST", f"/{jd_id}/versions"))
    assert new["number"] == 2 and new["state"] == "draft" and new["based_on_version_id"] == first
    assert new["content"] == data(hr(h, "GET", f"/{jd_id}"))["versions"][1]["content"]
    # Only one draft at a time.
    assert hr(h, "POST", f"/{jd_id}/versions").status_code == 409
    # A sent or approved version is never edited in place.
    assert hr(h, "PUT", f"/versions/{first}", json={"job_title": "Changed"}).status_code == 409
    response = hr(h, "POST", f"/versions/{new['id']}/send")
    assert response.status_code == 422 and response.json()["error"]["code"] == "JD_WHAT_CHANGED_REQUIRED"
    data(hr(h, "POST", f"/versions/{new['id']}/send", json={"what_changed": "Added one duty."}))
    # The in-force version stays in force while the new one waits.
    view = data(portal(h, "GET"))
    assert view["in_force"]["id"] == first and view["pending"]["id"] == new["id"]
    approve(h, new["id"])
    versions = {version["number"]: version["state"] for version in data(hr(h, "GET", f"/{jd_id}"))["versions"]}
    assert versions == {1: "superseded", 2: "approved"}
    documents = data(portal(h, "GET"))["documents"]
    assert [(document["number"], document["in_force"]) for document in documents] == [(2, True), (1, False)]


def test_comparison_returns_the_last_version_he_saw_and_what_changed(h):
    jd_id, first = sent_jd(h)
    approve(h, first)
    new = data(hr(h, "POST", f"/{jd_id}/versions"))
    changed = content(" changed")
    data(hr(h, "PUT", f"/versions/{new['id']}", json={"content": changed, "what_changed": "Purpose rewritten."}))
    data(hr(h, "POST", f"/versions/{new['id']}/send"))
    view = data(portal(h, "GET"))
    assert view["previous_seen"]["id"] == first
    assert view["pending"]["content"]["role_purpose"].endswith(" changed")
    assert view["previous_seen"]["content"]["role_purpose"] == f"Purpose of the role {MARK}"
    assert view["what_changed"] == "Purpose rewritten."


# ---- approval ------------------------------------------------------------------------


def test_tracker_approval_records_hash_device_and_version_in_one_call(h):
    jd_id, version_id = sent_jd(h)
    headers = device_headers(h)
    view = data(h.client.get(AGENT, headers=headers))
    assert view["documents"] == [] and view["pending"]["id"] == version_id
    response = h.client.post(
        f"{AGENT}/versions/{version_id}/approve", headers=headers, json={"content_hash": "0" * 64, "agent_version": "2.0.24"}
    )
    assert response.status_code == 409 and response.json()["error"]["code"] == "JD_CHANGED"
    # No hash (an old client): a clear 422, nothing recorded.
    missing = h.client.post(f"{AGENT}/versions/{version_id}/approve", headers=headers, json={})
    assert missing.status_code == 422 and missing.json()["error"]["code"] == "JD_CONTENT_HASH_REQUIRED"
    # The tracker sends the hash it showed; the app version comes from the device row.
    result = data(
        h.client.post(
            f"{AGENT}/versions/{version_id}/approve",
            headers=headers,
            json={"content_hash": view["pending"]["content_hash"]},
        )
    )
    assert result["documents"][0]["download_path"] == f"/agent/me/job-description/versions/{version_id}/pdf"
    with h.factory() as db:
        version = db.get(JobDescriptionVersion, UUID(version_id))
        assert version.state == "approved"
        assert version.approved_via == "tracker"
        assert version.approved_app_version == "test"  # device_headers' agent_version
        assert version.approved_device_id is not None
        assert version.approved_content_hash == version.content_hash == view["pending"]["content_hash"]
        assert version.viewed_at is not None  # the tracker's own GET marked it viewed
        assert version.pdf_storage_key is None  # PDFs are built on download, never stored
    assert h.client.get(f"{AGENT}/versions/{version_id}/pdf", headers=headers).content == b"%PDF-1.7 invented"


def test_portal_approval_records_browser_and_no_device(h):
    _, version_id = sent_jd(h)
    long_agent = "Mozilla/5.0 " + "x" * 200
    data(
        h.client.post(
            f"{PORTAL}/versions/{version_id}/approve",
            headers={**employee_headers(h), "User-Agent": long_agent},
            json={"content_hash": pending_hash(h)},
        )
    )
    with h.factory() as db:
        version = db.get(JobDescriptionVersion, UUID(version_id))
        assert version.approved_via == "portal" and version.approved_device_id is None
        assert version.approved_app_version == long_agent[:80]


@pytest.mark.parametrize("switch, expected", [(True, "Team Coordinator"), (False, "Engineer")])
def test_job_title_switch(h, switch, expected):
    detail = create(h, title="Team Coordinator")
    version_id = draft_id(detail)
    data(hr(h, "PUT", f"/versions/{version_id}", json={"update_job_title": switch}))
    data(hr(h, "POST", f"/versions/{version_id}/send"))
    with h.factory() as db:
        before = db.get(Employee, h.employees["visible"].id)
        name, email, code = before.name, before.email, before.employee_code
    approve(h, version_id)
    with h.factory() as db:
        after = db.get(Employee, h.employees["visible"].id)
        assert after.job_title == expected
        assert (after.name, after.email, after.employee_code) == (name, email, code)
    events = [event["event"] for event in data(hr(h, "GET", f"/{detail['id']}"))["events"]]
    assert ("title_updated" in events) is switch


# ---- requests ------------------------------------------------------------------------


@pytest.mark.parametrize("length, status", [(9, 422), (2001, 422), (10, 200), (2000, 200)])
def test_change_request_comment_length(h, length, status):
    _, version_id = sent_jd(h)
    response = portal(h, "POST", f"/versions/{version_id}/request-changes", json={"comment": "a" * length, "section": "Duties"})
    assert response.status_code == status, response.text
    if status == 422:
        assert response.json()["error"]["code"] == "JD_COMMENT_LENGTH"


def test_change_request_then_hr_notifications_and_timeline(h):
    jd_id, version_id = sent_jd(h)
    comment = "Please add the evening rota to my duties."
    data(portal(h, "POST", f"/versions/{version_id}/request-changes", json={"comment": comment, "section": f"Duties {MARK}"}))
    detail = data(hr(h, "GET", f"/{jd_id}"))
    assert detail["state"] == "changes_requested"
    assert detail["versions"][0]["state"] == "changes_requested"
    event = next(event for event in detail["events"] if event["event"] == "changes_requested")
    assert event["comment"] == comment
    assert detail["open_requests"][0]["kind"] == "changes"
    # Every HR / general admin is told; the team leader is not.
    with h.factory() as db:
        rows = db.scalars(
            select(TaskNotification).where(TaskNotification.notification_type == "job_description.changes_requested")
        ).all()
        assert {row.admin_user_id for row in rows} == {h.admins["owner"].id, h.admins["hr"].id}
    # The queue row (section 6) and the list counts.
    with h.factory() as db:
        queue = job_descriptions.queue_rows(db, h.company_id)
    assert [(row["kind"], row["employee"]["name"]) for row in queue] == [("jd_changes", "Fixture visible")]
    listed = data(hr(h, "GET", ""))
    assert listed["counts"]["changes_requested"] == 1 and listed["open_requests"] == 1
    # HR answers with a new draft; sending it needs "what changed" and closes the request.
    new = data(hr(h, "POST", f"/{jd_id}/versions"))
    assert hr(h, "POST", f"/versions/{new['id']}/send").status_code == 422
    data(hr(h, "POST", f"/versions/{new['id']}/send", json={"what_changed": "Evening rota added."}))
    assert data(hr(h, "GET", ""))["open_requests"] == 0
    approve(h, new["id"])
    with h.factory() as db:
        approvals = db.scalars(
            select(TaskNotification).where(TaskNotification.notification_type == "job_description.approved")
        ).all()
        assert len(approvals) == 2


def test_edit_request_keeps_the_approved_version_in_force(h):
    jd_id, version_id = sent_jd(h)
    approve(h, version_id)
    assert portal(h, "POST", "/request-edit", json={"comment": "short"}).status_code == 422
    view = data(portal(h, "POST", "/request-edit", json={"comment": "My line manager has changed."}))
    assert view["in_force"]["id"] == version_id and view["open_request"]["kind"] == "edit"
    assert portal(h, "POST", "/request-edit", json={"comment": "My line manager has changed."}).status_code == 409
    assert data(hr(h, "GET", f"/{jd_id}"))["state"] == "edit_requested"
    with h.factory() as db:
        assert db.scalar(
            select(TaskNotification.id).where(TaskNotification.notification_type == "job_description.edit_requested")
        )
    request_id = data(hr(h, "GET", f"/{jd_id}"))["open_requests"][0]["id"]
    data(hr(h, "PATCH", f"/requests/{request_id}", json={"status": "done"}))
    assert data(hr(h, "GET", f"/{jd_id}"))["state"] == "approved"
    assert data(portal(h, "GET"))["in_force"]["id"] == version_id


# ---- notifications and reminders -----------------------------------------------------


def test_one_notification_when_sent_and_one_reminder_after_n_days(h):
    jd_id, version_id = sent_jd(h)

    def count(kind):
        with h.factory() as db:
            return len(
                db.scalars(
                    select(TaskNotification).where(
                        TaskNotification.notification_type == f"job_description.{kind}",
                        TaskNotification.employee_id == h.employees["visible"].id,
                    )
                ).all()
            )

    assert count("sent") == 1
    now = datetime.now(UTC)
    with h.factory() as db:
        assert job_descriptions.send_due_reminders(db, now + timedelta(days=2, hours=23)) == 0
        assert job_descriptions.send_due_reminders(db, now + timedelta(days=3, minutes=1)) == 1
        assert job_descriptions.send_due_reminders(db, now + timedelta(days=9)) == 0
    assert count("reminder") == 1
    # Approved versions are never reminded.
    approve(h, version_id)
    with h.factory() as db:
        assert job_descriptions.send_due_reminders(db, now + timedelta(days=30)) == 0
    # HR's manual reminder is separate and audited.
    jd2, _ = sent_jd(h, "hidden")
    data(hr(h, "POST", f"/{jd2}/remind"))
    assert hr(h, "POST", f"/{jd_id}/remind").status_code == 409


# ---- list, bulk send, export, attach, signed on paper --------------------------------


def test_list_counts_filters_bulk_send_and_csv(h):
    create(h, "visible")
    listed = data(hr(h, "GET", ""))
    assert listed["counts"]["draft"] == 1 and listed["counts"]["none"] == 1  # "hidden" has none
    assert [row["state"] for row in data(hr(h, "GET", "", params={"state": "none"}))["rows"]] == ["none"]
    assert data(hr(h, "GET", "", params={"q": "visible"}))["total"] == 1
    team_id = data(hr(h, "GET", "", params={"state": "draft"}))["rows"][0]["employee"]["teams"][0]["id"]
    assert data(hr(h, "GET", "", params={"team_id": team_id}))["total"] == 1
    assert data(hr(h, "GET", "", params={"department": f"operations {MARK.lower()}"}))["total"] == 1
    preview = data(hr(h, "POST", "/send", json={"all_drafts": True, "dry_run": True}))
    assert preview == {"dry_run": True, "count": 1, "skipped": {}}
    assert data(hr(h, "GET", "", params={"state": "draft"}))["total"] == 1  # nothing sent by the preview
    sent = data(hr(h, "POST", "/send", json={"all_drafts": True, "dry_run": False}))
    assert sent["count"] == 1
    waiting = data(hr(h, "GET", "", params={"not_responded": True}))["rows"]
    assert waiting[0]["state"] == "waiting" and waiting[0]["days_waiting"] == 0
    response = hr(h, "GET", "/export.csv")
    assert response.status_code == 200
    text = response.content.decode("utf-8-sig")
    assert text.splitlines()[0] == "employee,employee_status,state,version,in_force_version,sent_at,responded_at,days_waiting,signed_on_paper"
    assert MARK not in text and "waiting" in text


def test_attach_unassigned_and_signed_on_paper(h):
    from app.models import JobDescription

    with h.factory() as db:
        moment = datetime.now(UTC)
        jd = JobDescription(company_id=h.company_id, employee_id=None, source_name="Person Not In Khaliduo", created_at=moment, updated_at=moment)
        db.add(jd)
        db.flush()
        job_descriptions.new_version(
            db, jd, admin=None,
            data=job_descriptions.VersionInput(job_title="Clerk", department="Office", content=content()),
        )
        db.commit()
        jd_id = str(jd.id)
    assert data(hr(h, "GET", "", params={"state": "unassigned"}))["total"] == 1
    create(h, "visible")
    response = hr(h, "POST", f"/{jd_id}/attach", json={"employee_id": str(h.employees["visible"].id)})
    assert response.status_code == 409 and response.json()["error"]["code"] == "JD_DUPLICATE_EMPLOYEE"
    foreign = hr(h, "POST", f"/{jd_id}/attach", json={"employee_id": str(h.employees["foreign"].id)})
    assert foreign.status_code == 422
    detail = data(hr(h, "POST", f"/{jd_id}/attach", json={"employee_id": str(h.employees["hidden"].id)}))
    assert detail["employee"]["id"] == str(h.employees["hidden"].id) and detail["state"] == "draft"
    assert hr(h, "POST", f"/{jd_id}/attach", json={"employee_id": str(h.employees["hidden"].id)}).status_code == 409
    assert data(hr(h, "PUT", f"/{jd_id}/signed-on-paper", json={"signed_on": "2025-09-03"})) == {"signed_on_paper_on": "2025-09-03"}
    assert data(hr(h, "GET", f"/{jd_id}"))["scan_upload"] is False


# ---- nothing written anywhere contains job description text --------------------------


def test_no_job_description_text_in_audit_events_notifications_or_logs(h, caplog):
    caplog.set_level(logging.DEBUG)
    jd_id, first = sent_jd(h)
    data(hr(h, "GET", f"/{jd_id}"))
    data(portal(h, "POST", f"/versions/{first}/request-changes", json={"comment": "Please fix the second duty line."}))
    new = data(hr(h, "POST", f"/{jd_id}/versions"))
    data(hr(h, "POST", f"/versions/{new['id']}/send", json={"what_changed": "Second duty fixed."}))
    approve(h, new["id"])
    assert hr(h, "GET", f"/versions/{new['id']}/pdf").status_code == 200
    hr(h, "GET", "/export.csv")
    data(portal(h, "POST", "/request-edit", json={"comment": "Another small request."}))
    data(hr(h, "PUT", f"/{jd_id}/signed-on-paper", json={"signed_on": "2025-09-03"}))
    with h.factory() as db:
        audits = db.scalars(select(AuditLog).where(AuditLog.company_id == h.company_id)).all()
        actions = {row.action for row in audits}
        assert {
            "job_description_created", "job_description_sent", "job_description_viewed",
            "job_description_draft_created", "job_description_pdf_downloaded",
            "job_descriptions_exported", "job_description_signed_on_paper",
        } <= actions
        for row in audits:
            assert MARK not in repr((row.action, row.entity_name, row.details))
        for row in db.scalars(select(JobDescriptionEvent)).all():
            assert MARK not in repr(row.detail)
        for row in db.scalars(select(TaskNotification)).all():
            assert MARK not in row.title and MARK not in row.message
    assert MARK not in caplog.text
    assert "Please fix" not in caplog.text


def test_unknown_ids_are_404(h):
    assert hr(h, "GET", f"/{uuid4()}").status_code == 404
    assert hr(h, "POST", f"/versions/{uuid4()}/send").status_code == 404
    assert portal(h, "GET", f"/versions/{uuid4()}/pdf").status_code == 404


def test_profile_and_badge_reads_do_not_mark_viewed_only_the_jd_routes_do(h):
    jd_id, version_id = sent_jd(h)
    with h.factory() as db:
        person = db.get(Employee, h.employees["visible"].id)
        assert job_descriptions.employee_view(db, person)["pending"]["id"] == version_id
        assert job_descriptions.employee_view(db, person)["pending"]["viewed_at"] is None
    assert "viewed" not in [event["event"] for event in data(hr(h, "GET", f"/{jd_id}"))["events"]]
    assert data(portal(h, "GET"))["pending"]["viewed_at"] is not None
    data(portal(h, "GET"))
    events = [event["event"] for event in data(hr(h, "GET", f"/{jd_id}"))["events"]]
    assert events.count("viewed") == 1


def test_list_and_detail_carry_what_the_web_needs(h):
    """Row action ids, reminder time, signed-by name, event actor kind and comment;
    a first draft may be written without a department."""
    body = {
        "employee_id": str(h.employees["visible"].id),
        "job_title": f"Data Officer {MARK}",
        "content": content(),
    }
    detail = data(hr(h, "POST", "", json=body))
    assert detail["versions"][0]["department"] == ""
    first = draft_id(detail)
    row = data(hr(h, "GET", "", params={"state": "draft"}))["rows"][0]
    assert row["draft_version_id"] == first and row["sent_version_id"] is None
    assert "job_title" in row["employee"]
    data(hr(h, "POST", f"/versions/{first}/send"))
    data(hr(h, "POST", f"/{detail['id']}/remind"))
    row = data(hr(h, "GET", "", params={"state": "waiting"}))["rows"][0]
    assert row["sent_version_id"] == first and row["draft_version_id"] is None
    assert row["reminder_sent_at"] is not None
    data(portal(h, "POST", f"/versions/{first}/request-changes", json={"comment": f"Please add a duty {MARK}"}))
    data(hr(h, "PUT", f"/{detail['id']}/signed-on-paper", json={"signed_on": "2025-09-03"}))
    shown = data(hr(h, "GET", f"/{detail['id']}"))
    assert shown["signed_marked_by"] and shown["signed_marked_at"]
    kinds = {event["event"]: event for event in shown["events"]}
    assert kinds["sent"]["actor_kind"] == "admin" and kinds["sent"]["actor"]
    assert kinds["changes_requested"]["actor_kind"] == "employee"
    assert kinds["changes_requested"]["comment"] == f"Please add a duty {MARK}"


# ---- review fixes (M4, reminders, bulk send, CSV) --------------------------------------


def test_double_approve_records_one_approval_event_and_notification(h):
    """M4: the second approve (double click, second tab) gets JD_NOT_WAITING
    and adds no event or HR notification."""
    jd_id, version_id = sent_jd(h)
    body = {"content_hash": pending_hash(h)}
    first = portal(h, "POST", f"/versions/{version_id}/approve", json=body)
    second = portal(h, "POST", f"/versions/{version_id}/approve", json=body)
    assert first.status_code == 200
    assert second.status_code == 409 and second.json()["error"]["code"] == "JD_NOT_WAITING"
    with h.factory() as db:
        events = db.scalars(
            select(JobDescriptionEvent.event).where(
                JobDescriptionEvent.job_description_id == UUID(jd_id),
                JobDescriptionEvent.event == "approved",
            )
        ).all()
        assert events == ["approved"]
        notes = db.scalars(
            select(TaskNotification.admin_user_id).where(
                TaskNotification.notification_type == "job_description.approved"
            )
        ).all()
        assert len(notes) == len(set(notes)) >= 1


def test_approve_needs_the_hash_and_refuses_a_changed_one(h):
    _, version_id = sent_jd(h)
    missing = portal(h, "POST", f"/versions/{version_id}/approve", json={})
    assert missing.status_code == 422 and missing.json()["error"]["code"] == "JD_CONTENT_HASH_REQUIRED"
    no_body = portal(h, "POST", f"/versions/{version_id}/approve")
    assert no_body.status_code == 422
    changed = portal(h, "POST", f"/versions/{version_id}/approve", json={"content_hash": "1" * 64})
    assert changed.status_code == 409 and changed.json()["error"]["code"] == "JD_CHANGED"
    with h.factory() as db:
        assert db.get(JobDescriptionVersion, UUID(version_id)).state == "sent"


def test_state_checks_after_the_lock_refuse_a_second_withdraw_send_and_change_request(h):
    _, version_id = sent_jd(h)
    assert hr(h, "POST", f"/versions/{version_id}/withdraw").status_code == 200
    again = hr(h, "POST", f"/versions/{version_id}/withdraw")
    assert again.status_code == 409 and again.json()["error"]["code"] == "JD_NOT_SENT"
    assert hr(h, "POST", f"/versions/{version_id}/send").status_code == 200
    twice = hr(h, "POST", f"/versions/{version_id}/send")
    assert twice.status_code == 409 and twice.json()["error"]["code"] == "JD_NOT_DRAFT"
    comment = {"comment": "Please change the second duty " + "x" * 10}
    assert portal(h, "POST", f"/versions/{version_id}/request-changes", json=comment).status_code == 200
    second = portal(h, "POST", f"/versions/{version_id}/request-changes", json=comment)
    assert second.status_code == 409 and second.json()["error"]["code"] == "JD_NOT_WAITING"


def test_a_resent_version_gets_its_own_automatic_reminder(h):
    _, version_id = sent_jd(h)
    now = datetime.now(UTC)
    with h.factory() as db:
        assert job_descriptions.send_due_reminders(db, now + timedelta(days=4)) == 1
    # HR withdraws and sends the same version again: a new sending, a new reminder.
    data(hr(h, "POST", f"/versions/{version_id}/withdraw"))
    data(hr(h, "POST", f"/versions/{version_id}/send"))
    with h.factory() as db:
        assert job_descriptions.send_due_reminders(db, now + timedelta(days=4)) == 1
        reminders = db.scalars(
            select(TaskNotification).where(
                TaskNotification.notification_type == "job_description.reminder",
                TaskNotification.employee_id == h.employees["visible"].id,
            )
        ).all()
    assert len(reminders) == 2


def test_bulk_send_reads_in_batches(h):
    """Low: a fixed number of reads however many drafts (no per-row queries)."""
    from sqlalchemy import event

    from app.models import AdminUser

    create(h, "visible")
    create(h, "hidden")
    statements = []

    def seen(conn, cursor, statement, *args):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    with h.factory() as db:
        admin = db.get(AdminUser, h.admins["hr"].id)
        event.listen(h.engine, "before_cursor_execute", seen)
        try:
            result = job_descriptions.bulk_send(db, admin, ids=None, all_drafts=True, dry_run=True)
        finally:
            event.remove(h.engine, "before_cursor_execute", seen)
    assert result == {"dry_run": True, "count": 2, "skipped": {}}
    # drafts, employees, versions, open requests
    assert len(statements) <= 4, statements
    sent = data(hr(h, "POST", "/send", json={"all_drafts": True, "dry_run": False}))
    assert sent["count"] == 2


def test_bulk_send_returns_the_ids_sent_and_skipped(h):
    """The web clears only the ticks in ``sent_ids``."""
    ready = create(h, "visible")
    blocked = create(h, "hidden")
    with h.factory() as db:
        db.get(Employee, h.employees["hidden"].id).status = "inactive"
        db.commit()
    body = {"ids": [ready["id"], blocked["id"]], "all_drafts": False, "dry_run": False}
    sent = data(hr(h, "POST", "/send", json=body))
    assert sent["count"] == 1 and sent["skipped"] == {"JD_EMPLOYEE_INACTIVE": 1}
    assert sent["sent_ids"] == [ready["id"]]
    assert sent["skipped_ids"] == {"JD_EMPLOYEE_INACTIVE": [blocked["id"]]}
    preview = data(hr(h, "POST", "/send", json={**body, "dry_run": True}))
    assert "sent_ids" not in preview


def test_csv_safe_neutralises_tab_and_carriage_return():
    for value in ("=1+1", "+1", "-1", "@x", "\tcmd", "\rcmd"):
        assert job_descriptions._csv_safe(value).startswith("'")
    assert job_descriptions._csv_safe("Plain") == "Plain"
