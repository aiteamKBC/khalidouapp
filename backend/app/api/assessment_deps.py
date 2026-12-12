"""Shared FastAPI dependencies for spec 013 routes."""

from typing import Annotated

from fastapi import Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin, get_current_employee
from app.database.session import get_db
from app.models import AdminUser, Employee
from app.services.assessment_access import AssessmentAccess, access_for

Database = Annotated[Session, Depends(get_db)]
Admin = Annotated[AdminUser, Depends(get_current_admin)]
Person = Annotated[Employee, Depends(get_current_employee)]


def current_access(db: Database, admin: Admin) -> AssessmentAccess:
    return access_for(db, admin)


Access = Annotated[AssessmentAccess, Depends(current_access)]
