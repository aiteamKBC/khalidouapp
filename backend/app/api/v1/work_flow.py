"""Employee endpoints never accept an admin identity or borrow an admin's authority."""

from typing import Annotated
from uuid import UUID

from fastapi import Header, APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.deps import get_current_admin, get_current_employee
from app.api.v1.auction_tasks import ENABLED
from app.core.responses import success_response
from app.models import AdminUser, Employee
from app.schemas.auction_houses import HouseTaskCreate
from app.schemas.work_flow import Intake, Confirmation, Access, Choose, Decision, Proposal, Reject
from app.services import work_support, work_inbox as inbox, work_permissions as access

router = APIRouter(prefix="/auction-houses/work", tags=["auction-houses"], dependencies=ENABLED)
owner_settings = APIRouter(prefix="/settings/work", tags=["settings"], dependencies=ENABLED)
integration = APIRouter(prefix="/integrations/work", tags=["integrations"], dependencies=ENABLED)
portal = APIRouter(
    prefix="/employee-portal/auction-houses/work", tags=["employee-portal"], dependencies=ENABLED
)
Person = Annotated[Employee, Depends(get_current_employee)]
Owner = Annotated[AdminUser, Depends(get_current_admin)]
Offset = Annotated[int, Query(ge=0, le=100000)]


def saved(db, result=None):
    db.commit()
    return success_response(result or {"saved": True})


@router.get("/houses")
def houses(db: Database, admin: LinkedAdmin):
    return success_response(inbox.spaces(db, admin))


@owner_settings.get("/access/{house_id}")
def rights(house_id: UUID, db: Database, owner: Owner):
    return success_response(access.house_access(db, owner, house_id))


@owner_settings.put("/access/{house_id}")
def grant(house_id: UUID, body: Access, request: Request, db: Database, owner: Owner):
    return saved(db, access.house_access(db, owner, house_id, body, request))


@router.get("/requests")
def requests(db: Database, admin: LinkedAdmin, offset: Offset = 0):
    return success_response(inbox.requests(db, admin, offset))


@router.post("/requests/{key}/publish")
def publish(key: UUID, body: HouseTaskCreate, db: Database, admin: LinkedAdmin):
    return saved(db, inbox.publish(db, admin, key, body))


@router.post("/requests/{key}/reject")
def reject(key: UUID, body: Reject, db: Database, admin: LinkedAdmin):
    return saved(db, inbox.reject(db, admin, key, body))


@router.get("/submissions")
def deliveries(db: Database, admin: LinkedAdmin, offset: Offset = 0):
    return success_response(inbox.deliveries(db, admin, offset))


@router.get("/options/{key}")
def options(key: UUID, db: Database, admin: LinkedAdmin):
    return success_response(inbox.choices(db, admin, key))


@router.post("/testers")
def choose(body: Choose, db: Database, admin: LinkedAdmin):
    return saved(db, inbox.assign_test(db, admin, body))


@portal.get("/houses")
def my_houses(db: Database, employee: Person):
    return success_response(inbox.spaces(db, employee))


@portal.get("/requests")
def mine(db: Database, employee: Person, offset: Offset = 0):
    return success_response(inbox.requests(db, employee, offset))


@portal.post("/requests")
def new(body: Proposal, db: Database, employee: Person):
    return saved(db, inbox.propose(db, employee, body))


@portal.get("/tests")
def assigned(db: Database, employee: Person, offset: Offset = 0):
    return success_response(inbox.tests(db, employee, offset))


@portal.get("/tests/{key}/files/{file_id}")
def evidence(key: UUID, file_id: UUID, db: Database, employee: Person):
    path, row = inbox.file(db, employee, key, file_id)
    return FileResponse(
        path,
        filename=row.file_name,
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@portal.post("/tests/{key}")
def decision(key: UUID, body: Decision, db: Database, employee: Person):
    return saved(db, inbox.decide(db, employee, key, body))


def destination(house_id: UUID, db: Database, authorization: Annotated[str, Header()] = ""):
    return work_support.target(db, house_id, authorization)


@integration.post("/support/{house_id}/intake")
def import_ticket(body: Intake, db: Database, house=Depends(destination)):
    return saved(db, work_support.intake(db, house, body))


@integration.post("/support/{house_id}/claim")
def pending_close(db: Database, house=Depends(destination)):
    return saved(db, {"items": work_support.claim(db, house)})


@integration.post("/support/{house_id}/confirm")
def confirm_ticket(body: Confirmation, db: Database, house=Depends(destination)):
    return saved(db, work_support.confirm(db, house, body))
