"""Who a dashboard request about auction houses is from."""

from typing import Annotated

from fastapi import Depends

from app.api.assessment_deps import Database
from app.api.deps import get_current_admin
from app.models import AdminUser
from app.services.auction_accounts import refuse_unlinked_account


def linked_admin(
    admin: Annotated[AdminUser, Depends(get_current_admin)], db: Database
) -> AdminUser:
    """Every rule about own bids and own work follows the employee behind the account."""
    refuse_unlinked_account(db, admin)
    return admin


LinkedAdmin = Annotated[AdminUser, Depends(linked_admin)]
