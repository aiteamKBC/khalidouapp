"""Spec 013 — development criteria and AI development plans.

Owner: agent E. Contract: specs/013-employee-assessments/contracts.md section 5
and development-plan-prompts.md.
"""

from uuid import UUID

from sqlalchemy.orm import Session


def request_refresh(db: Session, *, company_id: UUID, employee_id: UUID, trigger: str) -> None:
    """Ask for a plan refresh after an exam result (trigger 'result').

    Called by agent A inside its transaction; must not call OpenAI inline.
    Deliberate no-op until agent E implements it.
    """
    if trigger not in {"monthly", "result", "on_demand"}:
        raise ValueError("Unknown plan trigger.")
    return None
