from uuid import UUID
from pydantic import BaseModel, StrictBool, Field
from app.services import capture_policy
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.api.v1.admin_utils import get_company_settings
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser
from app.schemas.admin import TrackingSettingsUpdate
from app.services.audit import record_audit_log
from app.services.device_enrollment import serialize_tracking_settings
from app.services.permissions import require_capability
from app.services.workday_policy import plan_change


def _tracking_response(settings):
    data = serialize_tracking_settings(settings)
    if settings.workday_rules:
        data["workday_rule"] = settings.workday_rules[-1]
    return data

router = APIRouter(prefix="/settings", tags=["settings"])


@router.get("/tracking")
def get_tracking_settings(
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "settings.view")
    return success_response(
        data=_tracking_response(get_company_settings(db, current_admin.company_id))
    )


@router.patch("/tracking")
def update_tracking_settings(
    payload: TrackingSettingsUpdate,
    request: Request,
    current_admin: Annotated[AdminUser, Depends(get_current_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    require_capability(current_admin, "settings.manage")
    settings = get_company_settings(db, current_admin.company_id)
    if payload.workday_rule:
        settings = plan_change(db, current_admin.company_id, payload.workday_rule)
    for key, value in payload.model_dump(exclude_unset=True, exclude={"workday_rule"}).items():
        setattr(settings, key, value)
    db.add(settings)
    db.commit()
    db.refresh(settings)
    record_audit_log(
        db,
        current_admin,
        "updated",
        "tracking_settings",
        entity_name="Company tracking settings",
        details=payload.model_dump(mode="json", exclude_unset=True),
        request=request,
    )
    db.commit()
    return success_response(data=_tracking_response(settings))


class CaptureChange(BaseModel):
    enabled: StrictBool
    revision: str | None = Field(max_length=36)


@router.get("/capture/people")
def capture_people(current_admin: Annotated[AdminUser, Depends(get_current_admin)],
                   db: Annotated[Session, Depends(get_db)], search: str = ""):
    return success_response(data=capture_policy.people(db, current_admin, search[:100]))


@router.get("/capture/{employee_id}")
def capture_preference(employee_id: UUID, current_admin: Annotated[AdminUser, Depends(get_current_admin)],
                       db: Annotated[Session, Depends(get_db)]):
    return success_response(data=capture_policy.preference(db, current_admin, employee_id))


@router.patch("/capture/{employee_id}")
def change_capture(employee_id: UUID, payload: CaptureChange, request: Request,
                   current_admin: Annotated[AdminUser, Depends(get_current_admin)],
                   db: Annotated[Session, Depends(get_db)]):
    result = capture_policy.preference(db, current_admin, employee_id, change=payload, request=request)
    db.commit()
    return success_response(data=result)
