"""Spec 013 — open track, anonymous staff survey, capture pause, schedule, insights (section 4). Owner: agent B. See specs/013-employee-assessments/contracts.md."""

from fastapi import APIRouter, Depends

from app.api.hci_cache import no_store
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="",
    tags=["assessments-open"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
