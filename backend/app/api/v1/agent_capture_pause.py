"""Spec 013 — desktop capture-pause signal (section 4). Owner: agent B. See specs/013-employee-assessments/contracts.md."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.assessment_deps import Database
from app.api.deps import DeviceAuthContext, get_current_device
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.services import assessment_survey
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/agent",
    tags=["desktop-agent"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


@router.get("/capture-pause")
def capture_pause(db: Database, auth: Annotated[DeviceAuthContext, Depends(get_current_device)]):
    """``{paused, paused_until, server_time}`` for this device's employee only."""
    device = auth.device
    return success_response(
        assessment_survey.device_pause_state(db, device.company_id, device.employee_id)
    )
