"""Spec 014 section 6: a candidate never appears where staff appear.

A candidate is an ``employees`` row with status ``candidate``. These tests pin
the lead's audit of the non-assessment code: shared clauses, the per-employee
access check, the People and employee endpoints, payroll drafts, team
membership, sign-in paths and admin identity linking. The assessment services
are covered by agent A's ``test_candidate_*`` files.
"""

from datetime import date

import pytest
from sqlalchemy import select

from app.core.exceptions import ApiError
from app.core.security import hash_password
from app.domain.assessments.candidates import CANDIDATE_STATUS, STAFF_EXCLUDED_STATUSES
from app.models import AdminUser, Employee, Team, TeamMember
from app.services.employee_archive import (
    HIDDEN_EMPLOYEE_STATUSES,
    current_employee_clause,
    staff_clause,
)
from app.services.person_access import ensure_tracked_employee
from app.services.team_scope import ensure_employee_access

from test_employee_archive import PASSWORD, _ids, _run, _token, archive_context  # noqa: F401
from app.services.payroll import refresh_run_entries


CANDIDATE_EMAIL = "candidate@example.com"


@pytest.fixture()
def with_candidate(archive_context):
    client, data = archive_context
    db = data["factory"]()
    try:
        candidate = Employee(
            company_id=data["company"].id,
            name="Applying Candidate",
            email=CANDIDATE_EMAIL,
            employee_code="CAND-0001",
            timezone="UTC",
            status=CANDIDATE_STATUS,
            start_date=date(2026, 1, 1),
            # Defence in depth: even with a portal hash the status refuses him.
            portal_password_hash=hash_password(PASSWORD),
        )
        db.add(candidate)
        db.commit()
        data["candidate"] = candidate
        data["team"] = db.scalar(select(Team).where(Team.company_id == data["company"].id))
    finally:
        db.close()
    return client, data


def test_candidate_is_a_hidden_non_staff_status():
    assert CANDIDATE_STATUS in STAFF_EXCLUDED_STATUSES
    assert CANDIDATE_STATUS in HIDDEN_EMPLOYEE_STATUSES
    # Existing statuses keep their meaning.
    assert {"deleted", "archived"} <= set(HIDDEN_EMPLOYEE_STATUSES)
    assert not {"active", "invited", "inactive"} & set(HIDDEN_EMPLOYEE_STATUSES)


def test_shared_clauses_exclude_only_the_candidate(with_candidate):
    _client, data = with_candidate
    db = data["factory"]()
    try:
        company = data["company"].id
        current = set(
            db.scalars(
                select(Employee.id).where(Employee.company_id == company, current_employee_clause())
            )
        )
        staff = set(
            db.scalars(select(Employee.id).where(Employee.company_id == company, staff_clause()))
        )
        assert data["candidate"].id not in current
        assert data["candidate"].id not in staff
        assert {data["employee"].id, data["stayer"].id} <= current
        assert {data["employee"].id, data["stayer"].id} <= staff
    finally:
        db.close()


def test_candidate_is_absent_from_employee_lists_and_lookups(with_candidate):
    client, data = with_candidate
    headers = _token(data["hr"])
    candidate_id = str(data["candidate"].id)
    stayer_id = str(data["stayer"].id)
    for path in (
        "/api/v1/employees-overview",
        "/api/v1/employees-overview?include_archived=true",
        "/api/v1/employees-monitoring",
        "/api/v1/employees",
    ):
        ids = _ids(client.get(path, headers=headers))
        assert candidate_id not in ids, path
        assert stayer_id in ids, path
    # Explicit filters never reveal him either.
    assert candidate_id not in _ids(
        client.get(f"/api/v1/employees-overview?employee_id={candidate_id}", headers=headers)
    )
    assert _ids(client.get("/api/v1/employees?status=candidate", headers=headers)) == set()
    # Per-employee staff endpoints answer as if he did not exist.
    detail = client.get(f"/api/v1/employees/{candidate_id}", headers=headers)
    assert detail.status_code == 404, detail.text
    update = client.patch(
        f"/api/v1/employees/{candidate_id}", headers=headers, json={"status": "active"}
    )
    assert update.status_code == 404, update.text
    archive = client.post(
        f"/api/v1/people/employee/{candidate_id}/archive",
        headers=headers,
        json={"reason": "resigned", "last_working_day": "2026-08-10"},
    )
    assert archive.status_code == 404, archive.text


def test_ensure_employee_access_refuses_a_candidate(with_candidate):
    _client, data = with_candidate
    db = data["factory"]()
    try:
        hr = db.get(AdminUser, data["hr"].id)
        with pytest.raises(ApiError) as refused:
            ensure_employee_access(db, hr, data["candidate"].id)
        assert refused.value.code == "EMPLOYEE_NOT_FOUND"
        assert ensure_employee_access(db, hr, data["stayer"].id).id == data["stayer"].id
    finally:
        db.close()


def test_candidate_cannot_be_added_to_a_team(with_candidate):
    client, data = with_candidate
    response = client.post(
        f"/api/v1/teams/{data['team'].id}/members",
        headers=_token(data["general"]),
        json={"employee_id": str(data["candidate"].id), "status": "active", "role": "member"},
    )
    assert response.status_code == 404, response.text
    db = data["factory"]()
    try:
        assert (
            db.scalar(select(TeamMember).where(TeamMember.employee_id == data["candidate"].id))
            is None
        )
    finally:
        db.close()


def test_candidate_never_signs_in_to_the_employee_portal(with_candidate):
    client, _data = with_candidate
    login = client.post(
        "/api/v1/employee-auth/login", json={"email": CANDIDATE_EMAIL, "password": PASSWORD}
    )
    assert login.status_code in {401, 403}, login.text


def test_draft_payroll_never_includes_a_candidate(with_candidate):
    _client, data = with_candidate
    db = data["factory"]()
    try:
        run = _run(db, data, date(2026, 8, 1), date(2026, 8, 31))
        employee_ids = {entry.employee_id for entry in refresh_run_entries(db, run)}
        db.commit()
        assert data["candidate"].id not in employee_ids
        assert data["stayer"].id in employee_ids
    finally:
        db.close()


def test_people_create_refuses_a_candidate_email_for_any_kind(with_candidate):
    client, data = with_candidate
    for kind in ("employee", "team_manager", "general_admin", "hr"):
        response = client.post(
            "/api/v1/people/invitations",
            headers=_token(data["super_admin"]),
            json={"name": "Someone", "email": CANDIDATE_EMAIL, "kind": kind},
        )
        assert response.status_code == 409, (kind, response.text)
        assert response.json()["error"]["code"] == "CANDIDATE_EMAIL_EXISTS", kind
    db = data["factory"]()
    try:
        candidate = db.get(Employee, data["candidate"].id)
        assert candidate.status == CANDIDATE_STATUS
    finally:
        db.close()


def test_admin_identity_linking_never_adopts_a_candidate(with_candidate):
    _client, data = with_candidate
    db = data["factory"]()
    try:
        admin = AdminUser(
            company_id=data["company"].id,
            name="Same Email Admin",
            email=CANDIDATE_EMAIL,
            password_hash=hash_password(PASSWORD),
            role="general_admin",
            status="active",
            data_scope="company",
        )
        db.add(admin)
        db.flush()
        with pytest.raises(ApiError) as refused:
            ensure_tracked_employee(db, admin)
        assert refused.value.code == "EMPLOYEE_IS_CANDIDATE"
        db.rollback()
        candidate = db.get(Employee, data["candidate"].id)
        assert candidate.status == CANDIDATE_STATUS
    finally:
        db.close()


def test_hidden_candidate_does_not_affect_archived_behaviour(with_candidate):
    """The ``!= "deleted"`` queries that keep archived people still do."""
    client, data = with_candidate
    headers = _token(data["hr"])
    archived = client.post(
        f"/api/v1/people/employee/{data['employee'].id}/archive",
        headers=headers,
        json={"reason": "resigned", "last_working_day": "2026-08-10"},
    )
    assert archived.status_code == 200, archived.text
    assert str(data["employee"].id) in _ids(
        client.get("/api/v1/employees?status=archived", headers=headers)
    )
    assert str(data["employee"].id) in _ids(
        client.get("/api/v1/employees-overview?include_archived=true", headers=headers)
    )
