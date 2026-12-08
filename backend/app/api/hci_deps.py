from typing import Annotated

from fastapi import Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.database.session import get_db
from app.models import AdminUser
from app.services.hci_access import HciContext, context_for


Database = Annotated[Session, Depends(get_db)]


def current_hci_context(
    db: Database, admin: Annotated[AdminUser, Depends(get_current_admin)]
) -> HciContext:
    return context_for(db, admin)


Context = Annotated[HciContext, Depends(current_hci_context)]
