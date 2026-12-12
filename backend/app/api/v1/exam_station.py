"""Spec 013 — exam-station API, separate from admin and portal surfaces (section 3). Owner: agent A. See specs/013-employee-assessments/contracts.md."""

from fastapi import APIRouter, Depends

from app.api.hci_cache import no_store
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/exam-station",
    tags=["exam-station"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
