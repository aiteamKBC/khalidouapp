"""Spec 013 Wave 0: pure rules, schema pins and role-based access.

Expected values are worked by hand from spec.md, not from the implementation.
"""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest

from app.database.base import Base
from app.domain.assessments import exam_codes, levels, survey_anonymity
from app.models import AdminUser, HciInstrument
from test_hci_foundation import data, hci_api  # noqa: F401


# ---- levels -------------------------------------------------------------


def test_pass_mark_default_is_eight_of_ten_inclusive():
    assert levels.is_pass(Decimal("8.0")) is True
    assert levels.is_pass(Decimal("7.9")) is False
    assert levels.is_pass(7.95) is True  # shown as 8.0, half up
    assert levels.is_pass(None) is False
    assert levels.is_pass(6, pass_mark=6) is True


def test_level_n_must_be_passed_before_n_plus_one():
    existing = [1, 2, 3]
    assert levels.level_state(1, set(), existing) == "available"
    assert levels.level_state(2, set(), existing) == "locked"
    assert levels.level_state(2, {1}, existing) == "available"
    assert levels.level_state(1, {1}, existing) == "passed"
    assert levels.level_state(3, {1}, existing) == "locked"
    assert levels.can_request(2, {1}, existing) is True
    assert levels.can_request(1, {1}, existing) is False  # already passed


def test_gap_in_levels_uses_highest_existing_lower_level():
    assert levels.prerequisite_level(4, [1, 2, 4]) == 2
    assert levels.level_state(4, {2}, [1, 2, 4]) == "available"
    assert levels.level_state(4, {1}, [1, 2, 4]) == "locked"
    assert levels.prerequisite_level(None, [1, 2]) is None
    assert levels.level_state(None, set(), []) == "available"


def test_exam_total_is_ten_times_fraction_half_up():
    assert levels.exam_total(8, 10) == Decimal("8.0")
    assert levels.exam_total(2, 3) == Decimal("6.7")
    assert levels.exam_total(1, 8) == Decimal("1.3")  # 1.25 rounds half up
    with pytest.raises(ValueError):
        levels.exam_total(0, 0)
    with pytest.raises(ValueError):
        levels.exam_total(11, 10)


# ---- codes --------------------------------------------------------------


def test_code_shape_and_normalisation():
    picks = iter("ABCDEFGH")
    code = exam_codes.generate_code(lambda alphabet: next(picks))
    assert code == "ABCD-EFGH"
    assert exam_codes.normalize_code(" abcd efgh ") == "ABCDEFGH"
    assert exam_codes.normalize_code("ABCD-EFG0") is None  # 0 is not in the alphabet
    assert exam_codes.normalize_code("ABC") is None
    assert exam_codes.normalize_code(None) is None


def test_code_hash_is_keyed_and_company_bound():
    from app.core.assessment_secrets import exam_code_hash, new_exam_code

    company, other = uuid4(), uuid4()
    code = new_exam_code()
    assert exam_codes.normalize_code(code) is not None
    assert exam_code_hash(code, company) == exam_code_hash(code.lower().replace("-", ""), company)
    assert exam_code_hash(code, company) != exam_code_hash(code, other)
    assert code.replace("-", "") not in exam_code_hash(code, company)
    with pytest.raises(ValueError):
        exam_code_hash("not a code!", company)


def test_redeem_outcome_single_use_expiry_and_binding():
    now = datetime(2026, 12, 12, 10, 0, tzinfo=UTC)
    employee, request = uuid4(), uuid4()
    state = exam_codes.CodeState(
        employee_id=employee,
        request_id=request,
        expires_at=exam_codes.expires_at(now),
        redeemed_at=None,
        revoked_at=None,
    )
    ok = dict(employee_id=employee, request_id=request)
    assert (
        exam_codes.redeem_outcome(state, now=now + timedelta(minutes=14, seconds=59), **ok) == "ok"
    )
    assert exam_codes.redeem_outcome(state, now=now + timedelta(minutes=15), **ok) == "expired"
    assert (
        exam_codes.redeem_outcome(state, now=now, employee_id=uuid4(), request_id=request)
        == "wrong_employee"
    )
    assert (
        exam_codes.redeem_outcome(state, now=now, employee_id=employee, request_id=uuid4())
        == "wrong_exam"
    )
    used = exam_codes.CodeState(**{**state.__dict__, "redeemed_at": now})
    assert exam_codes.redeem_outcome(used, now=now, **ok) == "used"
    # A used code never reveals that it belonged to someone else.
    assert exam_codes.redeem_outcome(used, now=now, employee_id=uuid4(), request_id=None) == "used"
    revoked = exam_codes.CodeState(**{**state.__dict__, "revoked_at": now})
    assert exam_codes.redeem_outcome(revoked, now=now, **ok) == "revoked"


def test_secret_tokens_are_long_and_hashed():
    from app.core.assessment_secrets import new_secret_token, token_hash

    token = new_secret_token("kxd")
    assert token.startswith("kxd_") and len(token) > 40
    assert token_hash(token) != token and len(token_hash(token)) == 64
    assert new_secret_token("kxd") != token


# ---- anonymous survey storage -------------------------------------------


def test_anonymous_tables_carry_no_identity_or_time():
    responses = set(Base.metadata.tables["assessment_survey_responses"].c.keys())
    participation = set(Base.metadata.tables["assessment_survey_participation"].c.keys())
    assert responses == survey_anonymity.RESPONSE_COLUMNS
    assert participation == survey_anonymity.PARTICIPATION_COLUMNS
    assert not responses & {"employee_id", "device_id", "created_at", "updated_at", "ip"}
    assert not participation & {"response_id", "created_at", "updated_at"}
    foreign = {
        fk.column.table.name
        for fk in Base.metadata.tables["assessment_survey_responses"].foreign_keys
    }
    assert foreign == {"companies", "assessment_survey_windows", "teams"}


def test_anonymous_payload_guard_and_no_minimum():
    survey_anonymity.assert_anonymous_payload({"answers": {}, "team_id": None})
    for key in ("employee_id", "created_at", "ip_address", "session_id"):
        with pytest.raises(ValueError):
            survey_anonymity.assert_anonymous_payload({"answers": {}, key: "x"})
    assert survey_anonymity.can_show_group(1) is True
    assert survey_anonymity.can_show_group(0) is False
    notice = survey_anonymity.SURVEY_NOTICE_DEFAULT.lower()
    assert "name" in notice and "employee id" in notice
    assert "never" not in notice  # must not promise answers can never be recognised


def test_no_automatic_purge_columns_are_optional():
    campaigns = Base.metadata.tables["hci_campaigns"].c
    assert campaigns["purge_after"].nullable is True
    assert campaigns["retention_days"].nullable is True
    assert Base.metadata.tables["hci_assignments"].c["campaign_id"].nullable is True


# ---- role-based access ---------------------------------------------------


def admin(role, *, super_admin=False, scope="company", employee_id=None):
    return AdminUser(
        id=uuid4(),
        company_id=uuid4(),
        name=role,
        email=f"{role}@example.invalid",
        password_hash="unused",
        role=role,
        is_super_admin=super_admin,
        data_scope=scope,
        permission_mode="role",
        status="active",
        employee_id=employee_id,
    )


def access(row, teams=()):
    from app.services.assessment_access import AssessmentAccess

    return AssessmentAccess(
        row, row.is_super_admin or row.role in {"hr", "general_admin"}, frozenset(teams)
    )


def instrument(author=None, marker=None):
    return HciInstrument(
        id=uuid4(),
        company_id=uuid4(),
        code="PYS-01",
        title="Python",
        module="M1",
        classification="identified",
        author_admin_user_id=author,
        marker_admin_user_id=marker,
    )


def test_leader_edits_only_his_tests_and_sees_keys_only_in_draft():
    from app.core.exceptions import ApiError

    team = uuid4()
    leader = access(admin("team_owner", scope="assigned_teams"), [team])
    hr = access(admin("hr"))
    own, other = instrument(author=leader.admin.id), instrument(author=uuid4())
    assert leader.can_edit(own) and not leader.can_edit(other)
    assert hr.can_edit(other)
    assert leader.can_view_keys(own, "draft") is True
    assert leader.can_view_keys(own, "published") is False
    assert leader.can_view_keys(other, "draft") is False
    assert hr.can_view_keys(other, "published") is True
    assert "assessments.keys.view_all" not in leader.capabilities
    assert "assessments.codes.reveal" not in leader.capabilities
    leader.require_team(team)
    with pytest.raises(ApiError) as hidden:
        leader.require_team(uuid4())
    assert hidden.value.status_code == 404
    with pytest.raises(ApiError):
        leader.require_hr()
    hr.require_team(uuid4())


def test_plain_team_owner_without_teams_has_no_assessment_admin_access():
    from app.core.exceptions import ApiError

    nobody = access(admin("team_owner", scope="assigned_teams"))
    assert nobody.capabilities == frozenset()
    with pytest.raises(ApiError):
        nobody.require_leader_or_hr()


def test_access_for_uses_hr_authority_and_owned_active_teams(monkeypatch):
    from app.services import assessment_access

    class Db:
        def scalars(self, statement):
            return [team]

    team = uuid4()
    monkeypatch.setattr(
        assessment_access, "has_hr_authority", lambda row: row.role in {"hr", "general_admin"}
    )
    lead = assessment_access.access_for(Db(), admin("team_owner", scope="assigned_teams"))
    assert lead.is_leader and not lead.is_hr and lead.leader_team_ids == {team}
    hr = assessment_access.access_for(Db(), admin("hr"))
    assert hr.is_hr and not hr.is_leader
    scoped_hr = assessment_access.access_for(Db(), admin("hr", scope="assigned_teams"))
    assert scoped_hr.is_hr is False
    owner = assessment_access.access_for(Db(), admin("team_owner", super_admin=True))
    assert owner.is_hr is True


# ---- HTTP: access summary and feature flag -------------------------------


def test_access_endpoint_reports_roles_and_flag(hci_api, monkeypatch):
    from app.core.config import settings

    def summary(actor):
        return data(
            hci_api.client.get("/api/v1/assessments/access", headers=hci_api.headers[actor])
        )

    monkeypatch.setattr(settings, "assessments_enabled", False)
    assert summary("hr")["enabled"] is False
    monkeypatch.setattr(settings, "assessments_enabled", True)
    hr, lead, empty = summary("hr"), summary("lead"), summary("empty")
    assert hr["is_hr"] and "assessments.codes.reveal" in hr["capabilities"]
    assert lead["is_leader"] and not lead["is_hr"] and len(lead["leader_team_ids"]) == 1
    assert "assessments.keys.view_all" not in lead["capabilities"]
    assert empty["capabilities"] == [] or empty["is_leader"]
    assert summary("owner")["is_hr"] is True
    assert hci_api.client.get("/api/v1/assessments/access").status_code == 401
