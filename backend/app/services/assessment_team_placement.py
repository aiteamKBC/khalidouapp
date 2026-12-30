"""Spec 024 phase 2: every active employee counts in exactly one team. HR only.

Lists who needs a decision and sets the primary team through the existing
profile rule (membership check, revision, audit). Also the quality setting.
"""

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.assessments.period_figures import STRAIGHT_LINE_ITEMS
from app.models import Employee
from app.models.assessments import AssessmentCompanySettings
from app.schemas.employee_profile import EmployeeProfileUpdate
from app.services import assessment_periods, employee_profiles
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.permissions import require_capability


def _people(company_id: UUID, *columns):
    return select(*columns).where(Employee.company_id == company_id, Employee.status == "active")


def listing(db: Session, access: AssessmentAccess) -> dict:
    """Active employees whose team is not settled, with the team used meanwhile."""
    access.require_hr()
    company_id = access.admin.company_id
    people = db.execute(
        _people(company_id, Employee.id, Employee.name, Employee.primary_team_id).order_by(
            Employee.name, Employee.id
        )
    ).all()
    teams = assessment_periods.memberships(db, company_id, [person.id for person in people])
    items, settled = [], 0
    for person in people:
        mine = teams[person.id]
        if any(team[0] == person.primary_team_id for team in mine):
            settled += 1
            continue
        team_id, name = assessment_periods.pick_team(mine, None)
        items.append(
            {
                "employee_id": str(person.id),
                "name": person.name,
                "teams": [{"id": str(team[0]), "name": team[1]} for team in mine],
                # A saved primary team that is no longer a membership is not in force.
                "primary_team_id": None,
                "effective_team": {"id": str(team_id), "name": name} if team_id else None,
                "issue": "no_team"
                if not mine
                else "several_teams"
                if len(mine) > 1
                else "no_primary",
            }
        )
    return {"total": len(people), "set_count": settled, "items": items}


def set_primary(db: Session, access: AssessmentAccess, employee_id: UUID, team_id: UUID) -> dict:
    access.require_hr()
    company_id = access.admin.company_id
    person = db.execute(
        _people(company_id, Employee.professional_revision, Employee.primary_team_id).where(
            Employee.id == employee_id
        )
    ).first()
    if person is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Employee was not found.", 404)
    employee_profiles.save_profile(
        db,
        access.admin,
        employee_id,
        EmployeeProfileUpdate(
            primary_team_id=team_id, expected_revision=person.professional_revision
        ),
    )
    if person.primary_team_id is None:
        assessment_periods.correct_team(db, company_id, employee_id, team_id)
        db.commit()
    return listing(db, access)


def apply_single(db: Session, access: AssessmentAccess) -> dict:
    """Everyone with exactly one active team gets it as the primary team."""
    access.require_hr()
    # The same rights as saving one profile.
    require_capability(access.admin, "people.manage")
    company_id = access.admin.company_id
    people = db.scalars(
        _people(company_id, Employee)
        .order_by(Employee.id)
        .with_for_update(of=Employee, key_share=True)
    ).all()
    teams = assessment_periods.memberships(db, company_id, [person.id for person in people])
    updated = 0
    for person in people:
        mine = teams[person.id]
        if len(mine) != 1 or person.primary_team_id == mine[0][0]:
            continue
        person.primary_team_id = mine[0][0]
        person.professional_revision += 1
        person.professional_updated_at = datetime.now(UTC)
        record_audit_log(
            db,
            access.admin,
            "employee.professional_profile.updated",
            "employee",
            entity_id=person.id,
            details={
                "revision": person.professional_revision,
                "changed_fields": ["primary_team_id"],
            },
        )
        updated += 1
    db.commit()
    return {"updated": updated}


# ---- quality of answers ------------------------------------------------------------------


def quality(db: Session, access: AssessmentAccess) -> dict:
    access.require_hr()
    return {
        "min_seconds_per_question": float(
            assessment_periods.min_seconds(db, access.admin.company_id)
        ),
        "straight_line_items": STRAIGHT_LINE_ITEMS,
    }


def save_quality(db: Session, access: AssessmentAccess, seconds: float) -> dict:
    """Applies to months that are not final; the worker marks their answers again."""
    access.require_hr()
    company_id = access.admin.company_id
    row = db.scalar(
        select(AssessmentCompanySettings)
        .where(AssessmentCompanySettings.company_id == company_id)
        .with_for_update()
    )
    if row is None:
        row = AssessmentCompanySettings(company_id=company_id)
        db.add(row)
    before = row.quality_min_seconds
    row.quality_min_seconds = Decimal(str(seconds))
    row.updated_at = datetime.now(UTC)
    row.updated_by_admin_user_id = access.admin.id
    assessment_periods.mark_open_months(db, company_id)
    record_audit_log(
        db,
        access.admin,
        "assessment_settings_updated",
        "assessment_company_settings",
        details={
            "quality_min_seconds": {
                "from": None if before is None else float(before),
                "to": float(row.quality_min_seconds),
            }
        },
    )
    db.commit()
    return quality(db, access)
