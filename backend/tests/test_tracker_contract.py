# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 022: the desktop tracker's contract with the server.

The tracker (frontend/desktop-agent) was written against contracts.md before
these routes existed. This file calls every tracker route the way
``electron/services/agentApi.ts`` does (same paths, same request bodies, a
device token) and checks that each answer carries the fields the tracker
reads, with the types it expects.

Keep in step with ``frontend/desktop-agent/src/types/spec022.ts`` (what the
screens read), ``electron/services/examHold.ts`` (exam hold),
``electron/services/examWindowPolicy.ts`` (ticket refusal codes) and the web
exam page's ticket pattern (``admin-dashboard/.../model/stationTicket.ts``).
When a field changes on either side, change it here too.
"""

import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.core.config import settings
from app.services import assessment_ai_marking, job_descriptions
from test_assessment_exam import exam, paper  # noqa: F401
from test_assessment_station import assign_direct
from test_exam_hold import started
from test_hci_foundation import data, hci_api  # noqa: F401
from test_job_descriptions import create, draft_id
from test_own_device_exams import make_device

NEW = "2.0.24"  # the tracker version that ships these screens
API = "/api/v1/agent"
JD_HR = "/api/v1/job-descriptions"

# electron/services/examWindowPolicy.ts TICKET_REFUSAL_CODES
TICKET_REFUSAL_CODES = {
    "OWN_DEVICE_EXAMS_OFF",
    "EMPLOYEE_NOT_ACTIVE",
    "DEVICE_NOT_ASSIGNED",
    "DEVICE_CHANGE_PENDING",
    "TRACKER_TOO_OLD",
    "EXAM_DEVICE_NOT_CONFIRMED",
}
# src/types/spec022.ts ExamState
EXAM_STATES = {"ready", "waiting_hr", "scheduled", "closed", "in_progress", "done"}
# admin-dashboard/src/features/assessments/model/stationTicket.ts TICKET_PATTERN
WEB_TICKET_PATTERN = re.compile(r"^kxt_[A-Za-z0-9_-]{20,190}$")
# electron/services/examWindowPolicy.ts isValidWindowKey
WINDOW_KEY_PATTERN = re.compile(r"^[A-Za-z0-9_-]{43,128}$")

STR = (str,)
OPT_STR = (str, type(None))
INT = (int,)
OPT_INT = (int, type(None))
NUM = (int, float)
OPT_NUM = (int, float, type(None))
BOOL = (bool,)
OPT_BOOL = (bool, type(None))
LIST = (list,)
DICT = (dict,)
OPT_DICT = (dict, type(None))


def shape(value: dict, spec: dict, where: str = "") -> None:
    """Every key of ``spec`` is present in ``value`` with one of the allowed types."""
    assert isinstance(value, dict), f"{where}: expected an object, got {value!r}"
    for key, kinds in spec.items():
        assert key in value, f"{where}.{key} is missing (the tracker reads it)"
        item = value[key]
        # bool is an int in Python: an int field must not be a bool.
        if bool not in kinds and isinstance(item, bool):
            raise AssertionError(f"{where}.{key} is a bool, expected {kinds}")
        assert isinstance(item, kinds), f"{where}.{key}={item!r} is not {kinds}"


def code_of(response) -> str:
    return response.json()["error"]["code"]


def window_key() -> str:
    """As the tracker makes it: randomBytes(32).toString("base64url")."""
    key = secrets.token_urlsafe(32)
    assert WINDOW_KEY_PATTERN.match(key)
    return key


@pytest.fixture()
def tracker(exam, tmp_path, monkeypatch):
    """The visible employee's tracker (assigned device, version 2.0.24)."""
    h = exam
    monkeypatch.setattr(settings, "job_description_storage_path", tmp_path / "jd")
    monkeypatch.setattr(job_descriptions, "_render", lambda db, jd, version: b"%PDF-1.7 invented")
    monkeypatch.setattr(assessment_ai_marking, "after_submit", lambda *args: None)
    h.device_id, h.device = make_device(h, seen_minutes_ago=1, version=NEW)
    return h


def agent(h, method, path, **kwargs):
    return h.client.request(method, API + path, headers=h.device, **kwargs)


# ---- exam window: ticket, hold, focus events --------------------------------------------


def test_exam_ticket_answer_and_refusal_codes(tracker):
    h = tracker
    paper_id = paper(h, f"TC{uuid4().hex[:4].upper()}")
    assign_direct(h, "visible", paper_id)
    # agentApi.createExamTicket body.
    issued = data(
        agent(h, "POST", "/exam-ticket", json={"window_key": window_key(), "agent_version": NEW})
    )
    shape(issued, {"ticket": STR, "expires_at": STR, "exam_path": OPT_STR}, "exam-ticket")
    assert WEB_TICKET_PATTERN.match(issued["ticket"]), "the web exam page would ignore this ticket"
    assert issued["exam_path"] == "/exam"
    assert datetime.fromisoformat(issued["expires_at"]) > datetime.now(UTC)

    # Too old: 403 with the code examWindowPolicy.classifyTicketError knows.
    old = agent(
        h, "POST", "/exam-ticket", json={"window_key": window_key(), "agent_version": "2.0.23"}
    )
    assert old.status_code == 403
    assert code_of(old) == "TRACKER_TOO_OLD" and code_of(old) in TICKET_REFUSAL_CODES
    assert old.json()["error"]["details"]["minimum"] == NEW

    # A second computer of his: none is the exam device until HR chooses.
    _, other = make_device(h, seen_minutes_ago=120, version=NEW)

    def ticket_from(headers):
        return h.client.post(
            f"{API}/exam-ticket",
            headers=headers,
            json={"window_key": window_key(), "agent_version": NEW},
        )

    unconfirmed = ticket_from(other)
    assert unconfirmed.status_code == 403
    assert code_of(unconfirmed) == "EXAM_DEVICE_NOT_CONFIRMED"
    assert code_of(unconfirmed) in TICKET_REFUSAL_CODES
    summary = data(agent(h, "GET", "/me/assessments/summary"))
    assert summary["exam_device"] == {"state": "unchosen", "this_device": False}
    # HR marks the first one: the other is not the exam device.
    marked = h.client.post(f"/api/v1/devices/{h.device_id}/exam-device", headers=h.headers["hr"])
    assert marked.status_code == 200, marked.text
    refused = ticket_from(other)
    assert refused.status_code == 403 and code_of(refused) == "DEVICE_NOT_ASSIGNED"
    summary = data(agent(h, "GET", "/me/assessments/summary"))
    assert summary["exam_device"] == {"state": "chosen", "this_device": True}


def test_exam_hold_and_focus_event_shapes(tracker):
    h = tracker
    idle = data(agent(h, "GET", "/exam-hold"))
    hold_spec = {"active": BOOL, "hold_until": OPT_STR, "attempt_id": OPT_STR, "server_time": STR}
    shape(idle, hold_spec, "exam-hold")
    assert idle["active"] is False and idle["hold_until"] is None

    started(h)  # the visible employee starts an exam in a browser
    held = data(agent(h, "GET", "/exam-hold"))
    shape(held, hold_spec, "exam-hold")
    assert held["active"] is True
    assert datetime.fromisoformat(held["hold_until"]) > datetime.fromisoformat(held["server_time"])

    # examHold.createFocusEventTracker payload + agentApi.postFocusEvent's sent_at.
    shown = datetime.now(UTC) - timedelta(seconds=5)
    body = {
        "client_event_id": uuid4().hex,
        "kind": "idle_alert",
        "shown_at": shown.isoformat(),
        "hidden_at": None,
        "sent_at": datetime.now(UTC).isoformat(),
    }
    first = data(agent(h, "POST", "/focus-events", json=body))
    shape(first, {"client_event_id": STR, "shown_at": STR, "hidden_at": OPT_STR}, "focus-events")
    closed = data(
        agent(h, "POST", "/focus-events", json={**body, "hidden_at": datetime.now(UTC).isoformat()})
    )
    assert closed["client_event_id"] == body["client_event_id"] and closed["hidden_at"]


# ---- Assessments section ---------------------------------------------------------------


def test_assessments_summary_catalogue_request_and_cancel(tracker):
    h = tracker
    paper_id = paper(h, f"TS{uuid4().hex[:4].upper()}")
    request = assign_direct(h, "visible", paper_id)

    summary = data(agent(h, "GET", "/me/assessments/summary"))
    shape(
        summary,
        {
            "exams": LIST,
            "requests": LIST,
            "due": LIST,
            "results": LIST,
            "badge": INT,
            "time_zone": OPT_STR,
        },
        "summary",
    )
    exam_row = next(row for row in summary["exams"] if row["request_id"] == request["id"])
    shape(
        exam_row,
        {
            "request_id": STR,
            "test_name": STR,
            "minutes": OPT_INT,
            "state": STR,
            "available_from": OPT_STR,
            "available_until": OPT_STR,
            "window_state": STR,
            "due_at": OPT_STR,
        },
        "summary.exams[]",
    )
    assert exam_row["state"] == "ready" and exam_row["state"] in EXAM_STATES
    assert exam_row["minutes"] == 30
    assert summary["badge"] >= 1
    request_row = next(row for row in summary["requests"] if row["id"] == request["id"])
    shape(
        request_row,
        {
            "id": STR,
            "exam": DICT,
            "status": STR,
            "note": OPT_STR,
            "decline_reason": OPT_STR,
            "created_at": OPT_STR,
            "revision": INT,
        },
        "summary.requests[]",
    )
    shape(
        request_row["exam"],
        {"title": STR, "subject": OPT_STR, "level": OPT_INT},
        "summary.requests[].exam",
    )
    for item in summary["due"]:
        shape(item, {"kind": STR, "title": STR, "due_at": OPT_STR}, "summary.due[]")
        assert item["kind"] in {"questionnaire", "survey", "checkin"}
    for result in summary["results"]:
        shape(
            result,
            {
                "attempt_id": STR,
                "exam": DICT,
                "released_at": OPT_STR,
                "score_total": OPT_NUM,
                "passed": OPT_BOOL,
                "feedback": OPT_STR,
            },
            "summary.results[]",
        )

    catalogue = data(agent(h, "GET", "/me/assessments/catalogue"))
    shape(catalogue, {"subjects": LIST, "unlevelled": LIST}, "catalogue")
    entries = list(catalogue["unlevelled"])
    for subject in catalogue["subjects"]:
        shape(
            subject,
            {"subject_id": STR, "name": STR, "name_ar": OPT_STR, "exams": LIST},
            "catalogue.subjects[]",
        )
        entries.extend(subject["exams"])
    for entry in entries:
        shape(
            entry,
            {
                "instrument_id": STR,
                "title": STR,
                "level": OPT_INT,
                "state": STR,
                "time_limit_minutes": OPT_INT,
                "open_request": OPT_STR,
                "limit": OPT_STR,
            },
            "catalogue exam",
        )
        assert entry["state"] in {"available", "locked", "passed"}

    # agentApi.createMyExamRequest body is accepted as it is (no 422); this
    # exam already has an open request, so the service answers 409.
    asked = agent(
        h,
        "POST",
        "/me/assessments/exam-requests",
        json={"instrument_id": paper_id, "note": "", "request_key": uuid4().hex},
    )
    assert asked.status_code != 422, asked.text

    # agentApi.cancelMyExamRequest body.
    cancelled = data(
        agent(
            h,
            "POST",
            f"/me/assessments/exam-requests/{request['id']}/cancel",
            json={"expected_revision": request_row["revision"]},
        )
    )
    shape(cancelled, {"id": STR, "status": STR, "revision": INT}, "cancel")
    assert cancelled["status"] == "cancelled"


def test_summary_lists_a_future_window_as_scheduled(tracker):
    h = tracker
    paper_id = paper(h, f"TW{uuid4().hex[:4].upper()}")
    start = datetime.now(UTC) + timedelta(days=1)
    created = data(
        h.api(
            "POST",
            "/assessments/exam-assignments",
            json={
                "instrument_id": paper_id,
                "employee_ids": [str(h.employees["visible"].id)],
                "request_key": f"window-{uuid4()}",
                "available_from": start.isoformat(),
                "available_until": (start + timedelta(hours=2)).isoformat(),
            },
        ),
        201,
    )[0]
    summary = data(agent(h, "GET", "/me/assessments/summary"))
    row = next(row for row in summary["exams"] if row["request_id"] == created["id"])
    assert row["state"] == "scheduled" and row["window_state"] == "not_yet"
    assert abs(datetime.fromisoformat(row["available_from"]) - start) < timedelta(seconds=1)


# ---- Profile -------------------------------------------------------------------------------


PROFILE_SPEC = {
    "identity": DICT,
    "work": DICT,
    "professional": DICT,
    "about_me": DICT,
    "device": OPT_DICT,
    "job_description": OPT_DICT,
    "documents": LIST,
    "corrections": LIST,
    "editable": DICT,
}


def test_profile_read_update_and_correction(tracker):
    h = tracker
    profile = data(agent(h, "GET", "/me/profile"))
    shape(profile, PROFILE_SPEC, "profile")
    shape(
        profile["identity"],
        {
            "employee_id": STR,
            "name": STR,
            "photo_url": OPT_STR,
            "job_title": OPT_STR,
            "employee_code": OPT_STR,
            "email": OPT_STR,
        },
        "profile.identity",
    )
    work = profile["work"]
    shape(
        work,
        {
            "teams": LIST,
            "team_leaders": LIST,
            "join_date": OPT_STR,
            "status": OPT_STR,
            "time_zone": OPT_STR,
            "schedule": OPT_DICT,
            "leave": OPT_DICT,
        },
        "profile.work",
    )
    for team in work["teams"]:
        shape(team, {"id": STR, "name": STR}, "profile.work.teams[]")
    for leader in work["team_leaders"]:
        shape(leader, {"name": STR}, "profile.work.team_leaders[]")
    if work.get("service") is not None:
        shape(work["service"], {"years": INT, "months": INT}, "profile.work.service")
    if work["schedule"] is not None:
        shape(
            work["schedule"],
            {
                "type": OPT_STR,
                "shift_start": OPT_STR,
                "shift_end": OPT_STR,
                "working_days": (list, type(None)),
                "weekly_minutes": OPT_INT,
            },
            "profile.work.schedule",
        )
    if work["leave"] is not None:
        shape(
            work["leave"],
            {"allowance_days": OPT_NUM, "balance_days": OPT_NUM},
            "profile.work.leave",
        )
    shape(
        profile["professional"],
        {"specialisation": OPT_STR, "seniority": OPT_STR, "stack": OPT_STR},
        "profile.professional",
    )
    shape(profile["about_me"], {"text": OPT_STR, "updated_at": OPT_STR}, "profile.about_me")
    shape(profile["device"], {"name": OPT_STR, "agent_version": OPT_STR}, "profile.device")
    assert profile["device"]["agent_version"] == NEW
    shape(profile["editable"], {"about_me": BOOL, "photo": BOOL}, "profile.editable")
    assert profile["editable"]["about_me"] is True

    # agentApi.updateMyProfile body.
    updated = data(
        agent(h, "PATCH", "/me/profile", json={"about_me": "  I like invented puzzles.  "})
    )
    shape(updated, PROFILE_SPEC, "profile after update")
    assert updated["about_me"]["text"] == "I like invented puzzles."
    assert isinstance(updated["about_me"]["updated_at"], str)

    # agentApi.createMyProfileCorrection body (comment left out when empty).
    correction = data(
        agent(
            h,
            "POST",
            "/me/profile/corrections",
            json={"field": "job_title", "requested_value": "Invented title"},
        ),
        201,
    )
    shape(
        correction,
        {"id": STR, "field": STR, "requested_value": STR, "status": STR, "created_at": OPT_STR},
        "correction",
    )
    again = data(agent(h, "GET", "/me/profile"))
    assert [row["id"] for row in again["corrections"]] == [correction["id"]]


# ---- Job description ----------------------------------------------------------------------


VERSION_SPEC = {
    "id": STR,
    "number": INT,
    "state": STR,
    "content_hash": STR,
    "job_title": OPT_STR,
    "department": OPT_STR,
    "language": OPT_STR,
    "effective_date": OPT_STR,
    "content": DICT,
    "what_changed": OPT_STR,
    "sent_at": OPT_STR,
    "approved_at": OPT_STR,
}
VIEW_SPEC = {
    "in_force": OPT_DICT,
    "pending": OPT_DICT,
    "previous_seen": OPT_DICT,
    "what_changed": OPT_STR,
    "open_request": OPT_DICT,
    "waiting_for_hr": BOOL,
    "documents": LIST,
}


def send_jd(h) -> str:
    detail = create(h)
    version_id = draft_id(detail)
    data(h.client.post(f"{JD_HR}/versions/{version_id}/send", headers=h.headers["hr"]))
    return version_id


def test_job_description_view_approve_pdf_and_edit_request(tracker):
    h = tracker
    version_id = send_jd(h)
    view = data(agent(h, "GET", "/me/job-description"))
    shape(view, VIEW_SPEC, "job-description")
    shape(view["pending"], VERSION_SPEC, "job-description.pending")
    assert re.fullmatch(r"[0-9a-f]{64}", view["pending"]["content_hash"])
    for section in view["pending"]["content"]["sections"]:
        assert isinstance(section["heading"], str)
        assert isinstance(section.get("items"), list) or isinstance(section.get("text"), str)

    # agentApi.approveMyJobDescription with the hash the employee read.
    stale = agent(
        h,
        "POST",
        f"/me/job-description/versions/{version_id}/approve",
        json={"content_hash": "0" * 64},
    )
    assert stale.status_code == 409 and code_of(stale) == "JD_CHANGED"
    approved = data(
        agent(
            h,
            "POST",
            f"/me/job-description/versions/{version_id}/approve",
            json={"content_hash": view["pending"]["content_hash"]},
        )
    )
    shape(approved, VIEW_SPEC, "approve")
    assert approved["pending"] is None and approved["in_force"]["id"] == version_id
    document = approved["documents"][0]
    shape(
        document,
        {
            "version_id": STR,
            "number": INT,
            "job_title": OPT_STR,
            "in_force": BOOL,
            "approved_at": OPT_STR,
            "download_path": STR,
        },
        "documents[]",
    )
    # agentApi.downloadMyJobDescriptionPdf builds this same path.
    assert document["download_path"] == f"/agent/me/job-description/versions/{version_id}/pdf"
    pdf = agent(h, "GET", f"/me/job-description/versions/{version_id}/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")

    # The Profile carries the same view and documents (read only).
    profile = data(agent(h, "GET", "/me/profile"))
    shape(profile["job_description"], VIEW_SPEC, "profile.job_description")
    assert [row["version_id"] for row in profile["documents"]] == [version_id]

    # agentApi.requestMyJobDescriptionEdit body (section left out when empty).
    edited = data(
        agent(
            h,
            "POST",
            "/me/job-description/request-edit",
            json={"comment": "Please add the invented duty."},
        )
    )
    shape(
        edited["open_request"],
        {"kind": STR, "comment": STR, "section": OPT_STR, "created_at": STR, "status": STR},
        "open_request",
    )
    assert edited["open_request"]["kind"] == "edit"


def test_changes_requested_on_a_first_version_leaves_nothing_shown_but_waiting_for_hr(tracker):
    """The tracker shows "HR will send you a new version" (not "no job
    description") when neither a pending nor an approved version exists."""
    h = tracker
    version_id = send_jd(h)
    after = data(
        agent(
            h,
            "POST",
            f"/me/job-description/versions/{version_id}/request-changes",
            json={"comment": "The invented hours are wrong.", "section": "Duties"},
        )
    )
    shape(after, VIEW_SPEC, "request-changes")
    assert after["pending"] is None and after["in_force"] is None
    assert after["waiting_for_hr"] is True
    assert after["open_request"]["kind"] == "changes"
