"""Owner request 13 Dec, part C — "Who is this for?" assignment rules.

Contract: specs/014-candidate-assessments/assignments-contract.md section 4.
Routes authenticate, validate and delegate (``assessment_rules`` /
``assessment_delivery``); every access rule is enforced in the services.
"""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.api.assessment_deps import Access, Database, Person
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.schemas.assessments import (
    AudiencePreview,
    BulkAssign,
    BulkAssignSave,
    Revisioned,
    RuleCreate,
    RuleStatusChange,
    RuleUpdate,
    SavedAudienceInput,
    SavedAudienceUpdate,
    TestLimits,
)
from app.schemas.hci_foundation import HciInput
from app.services import (
    assessment_bulk_assign,
    assessment_delivery,
    assessment_results,
    assessment_rules,
)
from app.services.assessment_access import require_assessments_enabled
from app.services.assessment_rules import RuleDuplicate
from pydantic import Field

router = APIRouter(
    prefix="",
    tags=["assessments-rules"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
ADMIN = "/assessments"
PORTAL = "/employee-portal/assessments"


class AvailableStart(HciInput):
    request_key: str = Field(min_length=8, max_length=80)


# ---- rules -----------------------------------------------------------------------


@router.get(f"{ADMIN}/rules")
def list_rules(
    db: Database,
    access: Access,
    status: Literal["active", "paused", "ended"] | None = None,
    instrument_id: UUID | None = None,
    source: Literal["manual", "team_mapping", "direct", "rollout", "candidate"] | None = None,
    delivery: Literal["on_request", "assigned"] | None = None,
    search: str | None = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
):
    return success_response(
        assessment_rules.list_rules(
            db,
            access,
            status=status,
            instrument_id=instrument_id,
            source=source,
            delivery_mode=delivery,
            search=search,
            page=page,
            page_size=page_size,
        )
    )


@router.post(f"{ADMIN}/rules", status_code=201)
def create_rule(payload: RuleCreate, db: Database, access: Access):
    return success_response(assessment_rules.create_rule(db, access, payload))


# Spec 015 section 6: several tests at once, one rule per test (declared before
# the ``/rules/{rule_id}`` routes).
@router.post(f"{ADMIN}/rules/bulk-assign/preview")
def bulk_assign_preview(payload: BulkAssign, db: Database, access: Access):
    return success_response(assessment_bulk_assign.preview(db, access, payload))


@router.post(f"{ADMIN}/rules/bulk-assign", status_code=201)
def bulk_assign(payload: BulkAssignSave, db: Database, access: Access):
    return success_response(assessment_bulk_assign.assign(db, access, payload))


@router.get(f"{ADMIN}/rules/{{rule_id}}")
def get_rule(rule_id: UUID, db: Database, access: Access):
    return success_response(assessment_rules.get_rule(db, access, rule_id))


@router.put(f"{ADMIN}/rules/{{rule_id}}")
def update_rule(rule_id: UUID, payload: RuleUpdate, db: Database, access: Access):
    return success_response(assessment_rules.update_rule(db, access, rule_id, payload))


@router.post(f"{ADMIN}/rules/{{rule_id}}/status")
def change_status(rule_id: UUID, payload: RuleStatusChange, db: Database, access: Access):
    return success_response(assessment_rules.change_status(db, access, rule_id, payload))


@router.post(f"{ADMIN}/rules/{{rule_id}}/duplicate", status_code=201)
def duplicate_rule(rule_id: UUID, payload: RuleDuplicate, db: Database, access: Access):
    return success_response(assessment_rules.duplicate_rule(db, access, rule_id, payload))


# ---- audiences -------------------------------------------------------------------


@router.post(f"{ADMIN}/audiences/preview")
def preview(payload: AudiencePreview, db: Database, access: Access):
    return success_response(assessment_rules.preview(db, access, payload))


@router.get(f"{ADMIN}/audiences/options")
def audience_options(db: Database, access: Access):
    return success_response(assessment_rules.options(db, access))


@router.get(f"{ADMIN}/audiences")
def list_saved(db: Database, access: Access):
    return success_response(assessment_rules.list_saved(db, access))


@router.post(f"{ADMIN}/audiences", status_code=201)
def create_saved(payload: SavedAudienceInput, db: Database, access: Access):
    return success_response(assessment_rules.create_saved(db, access, payload))


@router.put(f"{ADMIN}/audiences/{{audience_id}}")
def update_saved(audience_id: UUID, payload: SavedAudienceUpdate, db: Database, access: Access):
    return success_response(assessment_rules.update_saved(db, access, audience_id, payload))


@router.delete(f"{ADMIN}/audiences/{{audience_id}}", status_code=204)
def archive_saved(
    audience_id: UUID, db: Database, access: Access, expected_revision: int = Query(ge=1)
):
    assessment_rules.archive_saved(db, access, audience_id, expected_revision)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


# ---- views and per-test limits -------------------------------------------------------


@router.get(f"{ADMIN}/teams/{{team_id}}/tests")
def team_tests(team_id: UUID, db: Database, access: Access):
    return success_response(assessment_rules.team_tests(db, access, team_id))


@router.get(f"{ADMIN}/people/{{employee_id}}/rules")
def person_rules(employee_id: UUID, db: Database, access: Access):
    return success_response(assessment_rules.person_rules(db, access, employee_id))


@router.patch(f"{ADMIN}/bank/tests/{{instrument_id}}/limits")
def update_limits(instrument_id: UUID, payload: TestLimits, db: Database, access: Access):
    return success_response(assessment_rules.update_limits(db, access, instrument_id, payload))


# ---- results held for HR review ----------------------------------------------------------


@router.post(f"{ADMIN}/attempts/{{attempt_id}}/release")
def release_result(attempt_id: UUID, payload: Revisioned, db: Database, access: Access):
    return success_response(
        assessment_results.release_held(db, access, attempt_id, payload.expected_revision)
    )


# ---- employee portal: open-track papers available on request ---------------------------


@router.post(f"{PORTAL}/open/available/{{instrument_id}}/start", status_code=201)
def start_available(instrument_id: UUID, payload: AvailableStart, db: Database, person: Person):
    return success_response(
        assessment_delivery.start_available(db, person, instrument_id, payload.request_key)
    )
