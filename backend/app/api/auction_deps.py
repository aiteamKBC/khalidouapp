"""Who a manager's request about auction houses is from.

A dashboard sign-in, as everywhere else. Here only, also the portal sign-in of an employee who
manages a house and has no dashboard account of their own. No other route takes that sign-in for an
admin's.
"""

from typing import Annotated

import jwt
from fastapi import Depends

from app.api.assessment_deps import Database
from app.api.deps import get_bearer_token, get_current_admin, get_current_employee
from app.core.config import settings
from app.core.exceptions import ApiError
from app.core.security import decode_jwt_token
from app.models import AdminUser
from app.services.auction_accounts import refuse_unlinked_account
from app.services.auction_manager_accounts import portal_manager


def _from_portal(token: str) -> bool:
    try:
        return decode_jwt_token(token).get("type") == "employee_access"
    except jwt.PyJWTError:
        return False


def house_account(token: Annotated[str, Depends(get_bearer_token)], db: Database) -> AdminUser:
    # While the feature is off this is the dashboard's own check and nothing else.
    if not settings.auction_houses_enabled or not _from_portal(token):
        return get_current_admin(token, db)
    account = portal_manager(db, get_current_employee(token, db))
    if account is None:
        raise ApiError(
            "NOT_A_HOUSE_MANAGER",
            "You do not manage a house from the employee portal. If you have a dashboard account, "
            "sign in to the dashboard with it.",
            403,
        )
    return account


def linked_admin(
    admin: Annotated[AdminUser, Depends(house_account)], db: Database
) -> AdminUser:
    """Every rule about own bids and own work follows the employee behind the account."""
    refuse_unlinked_account(db, admin)
    return admin


HouseAccount = Annotated[AdminUser, Depends(house_account)]
LinkedAdmin = Annotated[AdminUser, Depends(linked_admin)]
