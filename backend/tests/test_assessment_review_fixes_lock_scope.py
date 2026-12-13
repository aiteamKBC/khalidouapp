# ruff: noqa: F811  (pytest fixtures imported from test_assessment_exam)
"""Spec 013 review fixes 5 and 6.

Fix 5: the five-wrong-codes lock is counted per employee over 15 minutes
(``exam_codes.CODE_FAILURE_WINDOW``), across sign-ins and exam devices. At the
limit a code is refused at once with EXAM_CODE_LOCKED (429) without being
looked up or consumed; a correct code clears the employee's count.

Fix 6: a team leader sees an exam request and its result, in both the results
list and the employee profile tab, iff he leads the team frozen on the request
when it was made. Requests without a frozen team are HR only.

Expected values are worked out from the review brief, not from the code.
"""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import delete, func, select

from app.core.security import create_jwt_token
from app.models import AdminUser, TeamMember, TeamOwner
from app.models.assessments import (
    AssessmentExamCode,
    AssessmentExamCodeFailure,
    AssessmentExamRequest,
)
from test_assessment_exam import exam, paper, reveal  # noqa: F401
from test_assessment_results_admin import profile
from test_assessment_station import (
    GOOD,
    approved_code,
    current_request,
    error,
    paired_device,
    shift_clock,
    sign_in,
    station,
    take,
)
from test_hci_foundation import data, hci_api  # noqa: F401

INVALID = (422, "EXAM_CODE_INVALID")
LOCKED = (429, "EXAM_CODE_LOCKED")
ENDED = (401, "EXAM_SESSION_ENDED")


def redeem(h, credential, token, code):
    return station(h, credential, "POST", "/redeem", token, json={"code": code})


def wrong(h, credential, token):
    # A well-formed code that was never revealed.
    return error(redeem(h, credential, token, "ABCD-EFGH"))


def failures(h, who):
    with h.factory() as db:
        return db.scalar(
            select(func.count())
            .select_from(AssessmentExamCodeFailure)
            .where(AssessmentExamCodeFailure.employee_id == h.employees[who].id)
        )


def code_row(h, request_id):
    with h.factory() as db:
        return db.scalar(
            select(AssessmentExamCode)
            .where(AssessmentExamCode.request_id == request_id)
            .order_by(AssessmentExamCode.revealed_at.desc())
            .limit(1)
        )


# ---- fix 5: wrong-code lock per employee ---------------------------------------------


def test_lock_survives_sign_in_and_is_fresh_after_15_minutes(exam, monkeypatch):
    h = exam
    theirs = paper(h, "OT-1", level=1, team="other")
    request, code = approved_code(h, "hidden", theirs)
    _, credential = paired_device(h)

    token = sign_in(h, credential, "hidden")
    for attempt in range(4):
        assert wrong(h, credential, token) == INVALID, attempt
    # Signing out and in again does not reset the count: the fifth wrong code locks.
    assert station(h, credential, "POST", "/sign-out", token).status_code == 204
    token = sign_in(h, credential, "hidden")
    assert wrong(h, credential, token) == LOCKED
    assert error(redeem(h, credential, token, code)) == ENDED
    assert failures(h, "hidden") == 5

    # A new sign-in within the window: even his own valid code is refused at
    # once, the session ends, and the code is neither checked nor consumed.
    token = sign_in(h, credential, "hidden")
    assert error(redeem(h, credential, token, code)) == LOCKED
    assert error(redeem(h, credential, token, code)) == ENDED
    row = code_row(h, request["id"])
    assert row.redeemed_at is None and row.failed_attempts == 0
    assert failures(h, "hidden") == 5

    # 15 minutes later the count starts again from zero; the old rows are pruned.
    shift_clock(monkeypatch, timedelta(minutes=15, seconds=1))
    token = sign_in(h, credential, "hidden")
    assert wrong(h, credential, token) == INVALID
    assert failures(h, "hidden") == 1
    # The first code has expired by now; HR reveals a new one and it works.
    fresh = data(reveal(h, current_request(h, request["id"])))["code"]
    intro = data(redeem(h, credential, token, fresh))
    assert intro["employee_name"] == "Fixture hidden"
    assert failures(h, "hidden") == 0


def test_correct_code_clears_count_and_other_employee_is_unaffected(exam):
    h = exam
    one = paper(h, "PY-1", level=1)
    theirs = paper(h, "OT-1", level=1, team="other")
    _, mine = approved_code(h, "visible", one)
    their_request, their_code = approved_code(h, "hidden", theirs)
    _, credential = paired_device(h)

    # "hidden" locks himself out on this device.
    token = sign_in(h, credential, "hidden")
    for attempt in range(4):
        assert wrong(h, credential, token) == INVALID, attempt
    assert wrong(h, credential, token) == LOCKED

    # "visible" on the same device keeps his own allowance.
    token = sign_in(h, credential, "visible")
    for attempt in range(4):
        assert wrong(h, credential, token) == INVALID, attempt
    assert failures(h, "visible") == 4
    intro = data(redeem(h, credential, token, mine))
    assert intro["employee_name"] == "Fixture visible"
    # The correct code cleared his count; "hidden" is still counted and locked.
    assert failures(h, "visible") == 0
    assert failures(h, "hidden") == 5
    token = sign_in(h, credential, "hidden")
    assert error(redeem(h, credential, token, their_code)) == LOCKED
    assert code_row(h, their_request["id"]).redeemed_at is None


def test_two_devices_share_the_count(exam):
    h = exam
    theirs = paper(h, "OT-1", level=1, team="other")
    request, code = approved_code(h, "hidden", theirs)
    _, first = paired_device(h, "Device 1")
    _, second = paired_device(h, "Device 2")
    on_first = sign_in(h, first, "hidden")
    on_second = sign_in(h, second, "hidden")

    for attempt in range(3):
        assert wrong(h, first, on_first) == INVALID, attempt
    assert wrong(h, second, on_second) == INVALID
    # Fifth wrong code overall, on the second device: locked.
    assert wrong(h, second, on_second) == LOCKED
    assert failures(h, "hidden") == 5
    # The first device's session is still open but the count is at the limit:
    # his valid code is refused at once and not consumed.
    assert error(redeem(h, first, on_first, code)) == LOCKED
    assert error(redeem(h, first, on_first, code)) == ENDED
    assert code_row(h, request["id"]).redeemed_at is None


# ---- fix 6: leader scope by the request's frozen team ----------------------------------


def add_leader(h, team_id, key="lead2"):
    with h.factory() as db:
        admin = AdminUser(
            company_id=h.company_id,
            name="Fixture other leader",
            email=f"{key}@example.invalid",
            password_hash="unused",
            role="team_owner",
            data_scope="assigned_teams",
            is_super_admin=False,
            permission_mode="role",
        )
        db.add(admin)
        db.flush()
        db.add(TeamOwner(team_id=team_id, admin_user_id=admin.id))
        db.commit()
        h.admins[key] = admin
        h.headers[key] = {
            "Authorization": "Bearer "
            + create_jwt_token(
                subject=admin.id,
                company_id=admin.company_id,
                token_type="access",
                expires_delta=timedelta(minutes=30),
                extra_claims={"role": admin.role},
            )
        }


def move(h, who, from_team, to_team):
    employee_id = h.employees[who].id
    with h.factory() as db:
        db.execute(
            delete(TeamMember).where(
                TeamMember.employee_id == employee_id, TeamMember.team_id == from_team
            )
        )
        db.add(
            TeamMember(team_id=to_team, employee_id=employee_id, status="active", role="member")
        )
        db.commit()


def listed(h, actor):
    return {row["attempt_id"] for row in data(h.api("GET", "/assessments/results", actor))}


def tab(h, actor, who="visible"):
    body = profile(h, actor, who)
    return (
        {row["attempt_id"] for row in body["results"]},
        {row["id"] for row in body["requests"]},
    )


def test_leader_scope_follows_the_frozen_request_team_after_a_move(exam):
    h = exam
    add_leader(h, h.other_team_id)
    one = paper(h, "PY-1", level=1)
    request, code = approved_code(h, "visible", one)
    assert request["team"]["id"] == str(h.team_id)
    _, credential = paired_device(h)
    attempt, _ = take(h, credential, "visible", code, GOOD)
    # Before the move: his leader sees it in both places, the other leader in neither.
    assert attempt in listed(h, "lead")
    assert tab(h, "lead") == ({attempt}, {request["id"]})
    assert attempt not in listed(h, "lead2")

    # The employee moves to the other team after the request was made.
    move(h, "visible", h.team_id, h.other_team_id)

    # Old team's leader (the frozen team): sees it in BOTH the list and the tab,
    # although the employee is no longer in his team.
    assert attempt in listed(h, "lead")
    assert tab(h, "lead") == ({attempt}, {request["id"]})
    # New team's leader: sees it in NEITHER (the tab opens, the employee is his now).
    assert attempt not in listed(h, "lead2")
    by_employee = f"/assessments/results?employee_id={h.employees['visible'].id}"
    assert data(h.api("GET", by_employee, "lead2")) == []
    assert tab(h, "lead2") == (set(), set())
    # ...and no passed level from the old team's result reaches him through progress.
    assert all(not entry["passed_levels"] for entry in profile(h, "lead2", "visible")["progress"])
    assert all(entry["next_level"] is None for entry in profile(h, "lead2", "visible")["progress"])
    # HR sees everything.
    assert attempt in listed(h, "hr")
    assert tab(h, "hr") == ({attempt}, {request["id"]})

    # A request without a frozen team is HR only.
    with h.factory() as db:
        db.get(AssessmentExamRequest, UUID(request["id"])).team_id = None
        db.commit()
    assert attempt not in listed(h, "lead") and attempt not in listed(h, "lead2")
    assert tab(h, "lead2") == (set(), set())
    # "lead" no longer has any reason to open the tab: not a member, no frozen request.
    path = f"/assessments/employees/{h.employees['visible'].id}/assessments"
    assert h.api("GET", path, "lead").status_code == 404
    assert attempt in listed(h, "hr")
    assert tab(h, "hr") == ({attempt}, {request["id"]})
