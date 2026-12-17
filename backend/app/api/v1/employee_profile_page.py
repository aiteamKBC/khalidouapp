"""Spec 022: Profile routes for the portal, the tracker and admins, and the HR queue.

Thin routes: authenticate, validate, delegate to ``app.services.employee_profile``.
See specs/022-tracker-profile-jd/contracts.md sections 4 and 6.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import DeviceAuthContext, get_current_admin, get_current_device, get_current_employee
from app.api.hci_cache import no_store
from app.api.v1.employee_auth import validate_avatar
from app.core.responses import success_response
from app.database.session import get_db
from app.models import AdminUser, Employee
from app.schemas.profile_page import (
    PortalProfileUpdate,
    ProfileCorrectionCreate,
    ProfileCorrectionHandle,
    TrackerProfileUpdate,
)
from app.services import employee_profile

Database = Annotated[Session, Depends(get_db)]
CurrentEmployee = Annotated[Employee, Depends(get_current_employee)]
CurrentAdmin = Annotated[AdminUser, Depends(get_current_admin)]
CurrentDevice = Annotated[DeviceAuthContext, Depends(get_current_device)]

portal_router = APIRouter(
    prefix="/employee-portal", tags=["employee-portal"], dependencies=[Depends(no_store)]
)
agent_router = APIRouter(prefix="/agent", tags=["desktop-agent"], dependencies=[Depends(no_store)])
admin_router = APIRouter(tags=["employee-profile"], dependencies=[Depends(no_store)])


def _device_employee(db: Session, auth: DeviceAuthContext) -> Employee:
    return employee_profile.device_employee(db, auth.device)


# ---- employee portal ----------------------------------------------------------------------


@portal_router.get("/profile")
def portal_profile(employee: CurrentEmployee, db: Database):
    return success_response(data=employee_profile.profile_for(db, employee, viewer="self"))


@portal_router.patch("/profile")
def portal_update_profile(payload: PortalProfileUpdate, employee: CurrentEmployee, db: Database):
    changes = payload.model_dump(exclude_unset=True)
    if "photo_url" in changes:
        changes["photo_url"] = validate_avatar(changes["photo_url"])
    return success_response(data=employee_profile.update_own_profile(db, employee, changes))


@portal_router.post("/profile/corrections", status_code=201)
def portal_request_correction(
    payload: ProfileCorrectionCreate, employee: CurrentEmployee, db: Database
):
    return success_response(
        data=employee_profile.request_correction(db, employee, **payload.model_dump())
    )


# ---- tracker (device authentication) ---------------------------------------------------------


@agent_router.get("/me/profile")
def tracker_profile(auth: CurrentDevice, db: Database):
    employee = _device_employee(db, auth)
    return success_response(data=employee_profile.profile_for(db, employee, viewer="self", source="tracker"))


@agent_router.patch("/me/profile")
def tracker_update_profile(payload: TrackerProfileUpdate, auth: CurrentDevice, db: Database):
    employee = _device_employee(db, auth)
    changes = payload.model_dump(exclude_unset=True)
    return success_response(data=employee_profile.update_own_profile(db, employee, changes, source="tracker"))


@agent_router.post("/me/profile/corrections", status_code=201)
def tracker_request_correction(
    payload: ProfileCorrectionCreate, auth: CurrentDevice, db: Database
):
    employee = _device_employee(db, auth)
    return success_response(
        data=employee_profile.request_correction(db, employee, **payload.model_dump())
    )


# ---- admin -----------------------------------------------------------------------------------


@admin_router.get("/employees/{employee_id}/profile")
def admin_employee_profile(employee_id: UUID, admin: CurrentAdmin, db: Database):
    return success_response(data=employee_profile.admin_profile(db, admin, employee_id))


@admin_router.get("/people/queue")
def people_queue(admin: CurrentAdmin, db: Database):
    return success_response(data=employee_profile.people_queue(db, admin))


@admin_router.patch("/employees/profile-corrections/{correction_id}")
def handle_profile_correction(
    correction_id: UUID, payload: ProfileCorrectionHandle, admin: CurrentAdmin, db: Database
):
    return success_response(
        data=employee_profile.handle_correction(db, admin, correction_id, hr_note=payload.hr_note)
    )
