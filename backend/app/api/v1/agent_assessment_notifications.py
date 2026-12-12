"""Spec 013 — assessment notifications for the desktop app (spec.md section 4).

Owner: agent H. Device-authenticated; returns only the bound employee's own
assessment notices (title and message exactly as the portal list shows them).
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.assessment_deps import Database
from app.api.deps import DeviceAuthContext, get_current_device
from app.api.hci_cache import no_store
from app.core.exceptions import ApiError
from app.core.responses import success_response
from app.services import assessment_notifications
from app.services.assessment_access import require_assessments_enabled

router = APIRouter(
    prefix="/agent",
    tags=["desktop-agent"],
    dependencies=[Depends(require_assessments_enabled), Depends(no_store)],
)


@router.get("/assessment-notifications")
def assessment_notifications_feed(
    db: Database,
    auth: Annotated[DeviceAuthContext, Depends(get_current_device)],
    cursor: Annotated[str | None, Query(max_length=120)] = None,
):
    """``{items, cursor, has_more, server_time}``; at most 20 items, oldest first."""
    try:
        parsed = assessment_notifications.parse_desktop_cursor(cursor)
    except ValueError as error:
        raise ApiError("INVALID_CURSOR", "Invalid notification cursor.", 422) from error
    device = auth.device
    return success_response(
        assessment_notifications.desktop_feed(db, device.company_id, device.employee_id, parsed)
    )
