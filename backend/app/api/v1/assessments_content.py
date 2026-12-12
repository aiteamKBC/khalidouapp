"""Spec 013 — subjects, test bank, editor, keys, import, copy (section 5). Owner: agent E. See specs/013-employee-assessments/contracts.md."""

from fastapi import APIRouter, Depends

from app.api.hci_cache import no_store
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/assessments",
    tags=["assessments-content"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
