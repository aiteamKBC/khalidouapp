"""Spec 013 — desktop capture-pause signal (section 4). Owner: agent B. See specs/013-employee-assessments/contracts.md."""

from fastapi import APIRouter, Depends

from app.api.hci_cache import no_store
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/agent",
    tags=["desktop-agent"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)
