"""Spec 014 pure rules (app.domain.assessments.candidates) and secret helpers."""

import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.core.assessment_secrets import candidate_code_hash, exam_code_hash, new_candidate_code
from app.domain.assessments import candidates as rules


def test_employee_code_sequence():
    assert rules.employee_code(1) == "CAND-0001"
    assert rules.employee_code(12345) == "CAND-12345"
    assert rules.next_sequence([]) == 1
    assert rules.next_sequence(["CAND-0007", "EMP-ABC", "cand-0009", "CAND-x", None]) == 10
    with pytest.raises(ValueError):
        rules.employee_code(0)


def test_generated_password_shape_and_normalisation():
    password = rules.generate_password(secrets.choice)
    groups = password.split("-")
    assert [len(group) for group in groups] == [4, 4, 4]
    assert all(char in "ABCDEFGHJKMNPQRSTUVWXYZ23456789" for char in "".join(groups))
    # Typed as HR sees it: groups, spaces, no dashes, lower case.
    compact = "".join(groups)
    for typed in (password, compact, compact.lower(), " ".join(groups), f" {password.lower()} "):
        assert rules.normalize_password(typed) == password
    # Anything else is left alone (and fails verification).
    assert rules.normalize_password("not-a-password") == "not-a-password"
    assert rules.normalize_password(compact[:-1]) == compact[:-1]


def test_add_months_clamps_to_month_end():
    start = datetime(2026, 8, 31, 10, 0, tzinfo=UTC)
    assert rules.add_months(start, 6) == datetime(2027, 2, 28, 10, 0, tzinfo=UTC)
    assert rules.add_months(datetime(2026, 12, 15, tzinfo=UTC), 1) == datetime(
        2027, 1, 15, tzinfo=UTC
    )
    assert rules.add_months(datetime(2027, 7, 31, tzinfo=UTC), 7) == datetime(
        2028, 2, 29, tzinfo=UTC
    )


def test_delete_after_by_outcome():
    expires = datetime(2026, 12, 27, tzinfo=UTC)
    decided = datetime(2026, 12, 20, tzinfo=UTC)
    common = {"account_expires_at": expires, "retention_months": 6}
    assert rules.delete_after(outcome="hired", outcome_at=decided, **common) is None
    assert rules.delete_after(outcome="not_hired", outcome_at=decided, **common) == datetime(
        2027, 6, 20, tzinfo=UTC
    )
    assert rules.delete_after(outcome=None, outcome_at=None, **common) == datetime(
        2027, 6, 27, tzinfo=UTC
    )
    with pytest.raises(ValueError):
        rules.delete_after(outcome="not_hired", outcome_at=None, **common)


def test_sign_in_refusal_order():
    now = datetime(2026, 12, 13, tzinfo=UTC)
    later = now + timedelta(days=1)

    def state(**changes):
        base = {
            "status": rules.CANDIDATE_STATUS,
            "outcome": None,
            "account_expires_at": later,
            "has_password": True,
        }
        return rules.SignInState(**{**base, **changes})

    assert rules.sign_in_refusal(state(), now) is None
    assert rules.sign_in_refusal(state(status="active"), now) == "not_candidate"
    assert rules.sign_in_refusal(state(outcome="not_hired", account_expires_at=now), now) == "decided"
    assert rules.sign_in_refusal(state(account_expires_at=now), now) == "expired"
    assert rules.sign_in_refusal(state(has_password=False), now) == "no_password"


def test_candidate_code_is_reusable_while_valid():
    now = datetime(2026, 12, 13, 9, tzinfo=UTC)
    owner = uuid4()
    code = rules.CandidateCodeState(
        employee_id=owner, expires_at=rules.code_expires_at(now, 8), revoked_at=None
    )
    assert rules.code_outcome(code, employee_id=owner, now=now) == "ok"
    assert rules.code_outcome(code, employee_id=owner, now=now + timedelta(hours=7)) == "ok"
    assert rules.code_outcome(code, employee_id=owner, now=now + timedelta(hours=8)) == "expired"
    assert rules.code_outcome(code, employee_id=uuid4(), now=now) == "wrong_candidate"
    revoked = rules.CandidateCodeState(
        employee_id=owner, expires_at=code.expires_at, revoked_at=now
    )
    assert rules.code_outcome(revoked, employee_id=owner, now=now) == "revoked"


def test_candidate_and_exam_code_hashes_are_domain_separated():
    company = uuid4()
    code = new_candidate_code()
    assert candidate_code_hash(code, company) != exam_code_hash(code, company)
    assert candidate_code_hash(code, company) != candidate_code_hash(code, uuid4())
    assert candidate_code_hash(code.lower().replace("-", ""), company) == candidate_code_hash(
        code, company
    )


def test_switch_needs_assessments():
    assert rules.flag_effective(True, True) is True
    assert rules.flag_effective(False, True) is False
    assert rules.flag_effective(True, False) is False
    assert rules.is_staff_status("active") and not rules.is_staff_status("candidate")
