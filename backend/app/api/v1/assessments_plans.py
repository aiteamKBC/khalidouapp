"""Spec 013 — development criteria and AI plans (section 5). Owner: agent E. See specs/013-employee-assessments/contracts.md."""

from fastapi import APIRouter, Depends

from app.api.hci_cache import no_store
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="",
    tags=["assessments-plans"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
