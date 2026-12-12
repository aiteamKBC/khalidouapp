"""Spec 013 — team-to-paper mapping (H11). HR only; never hard-code team names.

Owner: agent A. Contract: specs/013-employee-assessments/contracts.md section 3.
Eligibility by team is derived from these rows in ``assessment_exams``.
"""

from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.models import Team
from app.models.assessments import AssessmentTeamPaper
from app.models.hci_content import HciInstrument
from app.schemas.assessments import TeamPapersReplace
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit


def _rows(db: Session, company_id: UUID, team_id: UUID | None) -> list[dict]:
    query = (
        select(AssessmentTeamPaper, HciInstrument)
        .join(HciInstrument, HciInstrument.id == AssessmentTeamPaper.instrument_id)
        .where(
            AssessmentTeamPaper.company_id == company_id,
            HciInstrument.company_id == company_id,
        )
        .order_by(AssessmentTeamPaper.team_id, HciInstrument.code)
        .limit(2000)
    )
    if team_id is not None:
        query = query.where(AssessmentTeamPaper.team_id == team_id)
    return [
        {
            "team_id": str(paper.team_id),
            "instrument_id": str(instrument.id),
            "code": instrument.code,
            "title": instrument.title,
            "role": paper.role,
        }
        for paper, instrument in db.execute(query)
    ]


def team_papers(db: Session, access: AssessmentAccess, team_id: UUID | None) -> list[dict]:
    access.require("assessments.mapping.manage")
    return _rows(db, access.admin.company_id, team_id)


def replace_team_papers(
    db: Session, access: AssessmentAccess, team_id: UUID, payload: TeamPapersReplace
) -> list[dict]:
    access.require("assessments.mapping.manage")
    company = access.admin.company_id
    team = db.scalar(
        select(Team).where(Team.id == team_id, Team.company_id == company).with_for_update()
    )
    if team is None:
        raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)
    wanted = {entry.instrument_id: entry.role for entry in payload.papers}
    if len(wanted) != len(payload.papers):
        raise ApiError("ASSESSMENT_DUPLICATE_PAPER", "List each paper once.", 422)
    if wanted:
        found = set(
            db.scalars(
                select(HciInstrument.id).where(
                    HciInstrument.company_id == company, HciInstrument.id.in_(list(wanted))
                )
            )
        )
        if found != set(wanted):
            raise ApiError("ASSESSMENTS_NOT_FOUND", "Every paper must exist in the bank.", 404)
    db.execute(
        delete(AssessmentTeamPaper).where(
            AssessmentTeamPaper.company_id == company, AssessmentTeamPaper.team_id == team_id
        )
    )
    for instrument_id, role in wanted.items():
        db.add(
            AssessmentTeamPaper(
                company_id=company,
                team_id=team_id,
                instrument_id=instrument_id,
                role=role,
                created_by_admin_user_id=access.admin.id,
            )
        )
    record_audit_log(
        db,
        access.admin,
        "assessment_team_papers_replaced",
        "team",
        entity_id=team_id,
        entity_name=team.name,
        details={"paper_count": len(wanted)},
    )
    commit(db)
    return _rows(db, company, team_id)
