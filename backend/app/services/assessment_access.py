"""Who may do what in spec 013 employee assessments (spec.md section 3).

Admin roles decide who opens admin screens:
- HR authority (role hr or general_admin with company scope, or the Super
  Admin) acts company-wide.
- A team leader is an active ``team_owner`` admin; he acts only for the teams
  in ``team_owners``.
Employees act only as themselves through the employee portal and the exam
station. Every rule here is enforced on the server; the UI only mirrors it.
"""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select, union
from sqlalchemy.orm import Session

from app.domain.assessments import candidates as candidate_rules
from app.core.config import settings
from app.core.exceptions import ApiError
from app.models import AdminUser, Team, TeamMember, TeamOwner
from app.models.assessments import AssessmentExamRequest, AssessmentTeamPaper
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment
from app.services.permissions import TEAM_MANAGER, has_company_data_scope, has_hr_authority

HR_CAPABILITIES = frozenset(
    {
        "assessments.requests.hr_decide",
        "assessments.exams.assign",
        "assessments.codes.reveal",
        "assessments.attempts.reset",
        "assessments.devices.manage",
        "assessments.bank.create",
        "assessments.bank.copy",
        "assessments.bank.edit_any",
        "assessments.keys.view_all",
        "assessments.results.all",
        "assessments.questionnaires.view",
        "assessments.marking",
        "assessments.schedule.manage",
        "assessments.survey.insights",
        "assessments.mapping.manage",
        "assessments.subjects.manage",
        "assessments.criteria.all",
        "assessments.plans.all",
    }
)
LEADER_CAPABILITIES = frozenset(
    {
        "assessments.requests.leader_decide",
        "assessments.bank.create",
        "assessments.bank.copy",
        "assessments.results.team",
        "assessments.criteria.team",
        "assessments.plans.team",
    }
)


def require_assessments_enabled() -> None:
    """FastAPI dependency: the whole feature is hidden until enabled."""
    if not settings.assessments_enabled:
        raise ApiError("ASSESSMENTS_DISABLED", "Assessments are not enabled.", 404)


def candidates_enabled() -> bool:
    """Spec 014 switch; only effective while the assessments switch is on."""
    return candidate_rules.flag_effective(
        settings.assessments_enabled, settings.candidates_enabled
    )


def require_candidates_enabled() -> None:
    """FastAPI dependency for every candidate route (404 while off)."""
    if not candidates_enabled():
        raise ApiError("CANDIDATES_DISABLED", "Candidate assessments are not enabled.", 404)


@dataclass(frozen=True)
class AssessmentAccess:
    admin: AdminUser
    is_hr: bool
    leader_team_ids: frozenset[UUID]

    @property
    def is_leader(self) -> bool:
        return bool(self.leader_team_ids)

    @property
    def capabilities(self) -> frozenset[str]:
        result = set()
        if self.is_hr:
            result |= HR_CAPABILITIES
        if self.is_leader:
            result |= LEADER_CAPABILITIES
        return frozenset(result)

    def require(self, capability: str) -> None:
        if capability not in self.capabilities:
            raise ApiError(
                "ASSESSMENTS_FORBIDDEN", "You do not have access to this assessment action.", 403
            )

    def require_hr(self) -> None:
        if not self.is_hr:
            raise ApiError("ASSESSMENTS_HR_REQUIRED", "This action is for HR only.", 403)

    def require_leader_or_hr(self) -> None:
        if not (self.is_hr or self.is_leader):
            raise ApiError(
                "ASSESSMENTS_FORBIDDEN", "You do not have access to this assessment action.", 403
            )

    def sees_team(self, team_id: UUID | None) -> bool:
        return self.is_hr or (team_id is not None and team_id in self.leader_team_ids)

    def require_team(self, team_id: UUID | None) -> None:
        # 404, not 403: another team's records must not be confirmed to exist.
        if not self.sees_team(team_id):
            raise ApiError("ASSESSMENTS_NOT_FOUND", "Not found.", 404)

    # ---- test bank -----------------------------------------------------
    def wrote(self, instrument: HciInstrument) -> bool:
        return instrument.author_admin_user_id == self.admin.id

    def can_edit(self, instrument: HciInstrument) -> bool:
        """HR edits any test; a leader only tests he wrote."""
        return self.is_hr or (self.is_leader and self.wrote(instrument))

    def can_view_keys(self, instrument: HciInstrument, version_status: str) -> bool:
        """HR always; a leader only while his own test's version is a draft."""
        return self.is_hr or (
            self.is_leader and self.wrote(instrument) and version_status == "draft"
        )

    def can_mark(self, instrument: HciInstrument) -> bool:
        return self.is_hr or instrument.marker_admin_user_id == self.admin.id


def leader_team_ids(db: Session, admin: AdminUser) -> frozenset[UUID]:
    if admin.role != TEAM_MANAGER or admin.status != "active":
        return frozenset()
    return frozenset(
        db.scalars(
            select(TeamOwner.team_id)
            .join(Team, Team.id == TeamOwner.team_id)
            .where(
                TeamOwner.admin_user_id == admin.id,
                Team.company_id == admin.company_id,
                Team.status == "active",
            )
        )
    )


def access_for(db: Session, admin: AdminUser) -> AssessmentAccess:
    is_hr = bool(admin.is_super_admin) or (
        has_hr_authority(admin) and has_company_data_scope(admin)
    )
    return AssessmentAccess(admin, is_hr, leader_team_ids(db, admin))


def access_summary(access: AssessmentAccess) -> dict:
    return {
        "enabled": settings.assessments_enabled,
        # Spec 014: the web shows candidate screens only while this is true.
        "candidates_enabled": candidates_enabled(),
        "candidate_account_days": settings.candidate_account_days,
        "is_hr": access.is_hr,
        "is_leader": access.is_leader,
        "leader_team_ids": sorted(str(value) for value in access.leader_team_ids),
        "capabilities": sorted(access.capabilities),
    }


# Requests that mean the test was, is, or is about to be given to the employee.
# Declined and cancelled requests do not count.
WITHHOLDING_REQUEST_STATUSES = ("pending_leader", "pending_hr", "approved", "completed")


def withheld_instrument_ids(
    db: Session, access: AssessmentAccess, instruments: list[HciInstrument]
) -> set[UUID]:
    """The tests among ``instruments`` whose questions this caller may not see.

    Owner decision (spec 013 review): a team leader never sees the questions
    of an exam he can be given. Through his own employee row
    (``admin_users.employee_id``) a test is withheld when (a) it is assigned to
    him (an approved or completed request, or an exam attempt of one of its
    versions), (b) he has an open request for it, or (c) it targets a team
    where he is an active member (``team_members``, not ``team_owners``).
    HR is never affected, and neither is the author, who can never be given
    his own test. One bounded query for the whole page.
    """
    if access.is_hr:
        return set()
    employee_id = access.admin.employee_id
    if employee_id is None:
        return set()
    candidates = {row.id for row in instruments if not access.wrote(row)}
    if not candidates:
        return set()
    company = access.admin.company_id
    requested = select(AssessmentExamRequest.instrument_id).where(
        AssessmentExamRequest.company_id == company,
        AssessmentExamRequest.employee_id == employee_id,
        AssessmentExamRequest.instrument_id.in_(candidates),
        AssessmentExamRequest.status.in_(WITHHOLDING_REQUEST_STATUSES),
    )
    attempted = (
        select(HciContentVersion.instrument_id)
        .join(HciAssignment, HciAssignment.version_id == HciContentVersion.id)
        .where(
            HciAssignment.company_id == company,
            HciAssignment.employee_id == employee_id,
            HciAssignment.track == "exam",
            HciContentVersion.company_id == company,
            HciContentVersion.instrument_id.in_(candidates),
        )
    )
    targeted = (
        select(AssessmentTeamPaper.instrument_id)
        .join(TeamMember, TeamMember.team_id == AssessmentTeamPaper.team_id)
        .join(Team, Team.id == TeamMember.team_id)
        .where(
            AssessmentTeamPaper.company_id == company,
            AssessmentTeamPaper.instrument_id.in_(candidates),
            TeamMember.employee_id == employee_id,
            TeamMember.status == "active",
            Team.company_id == company,
            Team.status == "active",
        )
    )
    return set(db.scalars(union(requested, attempted, targeted)))


def content_withheld(db: Session, access: AssessmentAccess, instrument: HciInstrument) -> bool:
    """True when this caller may be given the test, so its questions are hidden."""
    return instrument.id in withheld_instrument_ids(db, access, [instrument])


def require_content_visible(
    db: Session, access: AssessmentAccess, instrument: HciInstrument
) -> None:
    if content_withheld(db, access, instrument):
        raise ApiError(
            "BANK_TEST_WITHHELD",
            "You can be given this test, so its questions are hidden from you.",
            403,
        )


def is_author_employee(db: Session, instrument: HciInstrument, employee_id: UUID) -> bool:
    """True when the employee is the person who wrote the test (never assign it)."""
    if instrument.author_admin_user_id is None:
        return False
    return (
        db.scalar(
            select(AdminUser.id).where(
                AdminUser.id == instrument.author_admin_user_id,
                AdminUser.company_id == instrument.company_id,
                AdminUser.employee_id == employee_id,
            )
        )
        is not None
    )


def require_not_author(db: Session, instrument: HciInstrument, employee_id: UUID) -> None:
    if is_author_employee(db, instrument, employee_id):
        raise ApiError(
            "ASSESSMENT_AUTHOR_CANNOT_TAKE",
            "The person who wrote this test cannot be assigned it.",
            409,
        )
