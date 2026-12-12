"""Spec 013 — assessment notifications (portal list, desktop, email).

Owner: agent B. Contract: specs/013-employee-assessments/contracts.md section 4.
A and E call ``notify``; until B implements it, it is a deliberate no-op so
callers can be built and tested independently.
"""

from uuid import UUID

from sqlalchemy.orm import Session

KINDS = frozenset(
    {
        "exam_request_submitted",
        "exam_request_decided",
        "exam_code_ready",
        "exam_result_ready",
        "survey_open",
        "survey_reminder",
        "checkin_open",
        "assignment_open",
        "plan_ready_for_review",
        "plan_published",
    }
)


def notify(
    db: Session,
    *,
    company_id: UUID,
    kind: str,
    title: str,
    body: str,
    link: str = "",
    employee_id: UUID | None = None,
    admin_user_id: UUID | None = None,
    email: bool = True,
) -> None:
    """Queue one notification in the caller's transaction (caller commits).

    Never put answers, scores of other people, survey content or codes in
    ``title``/``body``. Exactly one of ``employee_id`` / ``admin_user_id``.
    """
    if kind not in KINDS:
        raise ValueError(f"Unknown assessment notification kind: {kind}")
    if (employee_id is None) == (admin_user_id is None):
        raise ValueError("Notify exactly one employee or one admin user.")
    return None
