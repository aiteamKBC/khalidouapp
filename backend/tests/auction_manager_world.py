"""Shared steps for the tests of house managers who are employees (spec 023, contract-managers.md).

A manager without a dashboard account signs in to the employee portal and nowhere else. ``house_only``
makes one and registers them under their own name in ``h.admins`` and ``h.headers``, so every shared
step that names a dashboard account ("admin mia", ``dash(..., "mia")``) works for them with their
portal token. Holds no tests. Invented people only.
"""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import select

from auction_world import add_person, fixture_team, person_id
from test_assessment_survey import employee_headers
from test_auction_tasks import API, dash, rows
from test_hci_foundation import data
from app.core.security import create_jwt_token
from app.models import AdminUser, AuctionHouseManager


def account_of(h, key):
    """The account behind an employee, or None."""
    return next(iter(rows(h, AdminUser, AdminUser.employee_id == h.employees[key].id)), None)


def account_row(h, account):
    """The account as it is now. ``h.admins`` keeps what it was at the start."""
    (found,) = rows(h, AdminUser, AdminUser.id == h.admins[account].id)
    return found


def accounts(h):
    """How many accounts there are, to see that a refused request made none."""
    return len(rows(h, AdminUser))


def set_managers(h, *keys, keep=(), house=None, actor="owner"):
    """The whole list: employees by name, and with ``keep`` accounts of nobody that stay."""
    body = {"manager_ids": [person_id(h, key) for key in keys]}
    if keep:
        body["unlinked_manager_ids"] = [person_id(h, f"admin {key}") for key in keep]
    return dash(h, "PATCH", f"/{house or h.house}", actor, json=body)


def new_house(h, *keys, actor="owner", **changes):
    body = {
        "name": {"en": "New house", "ar": ""},
        "team_ids": [str(fixture_team(h))],
        "manager_ids": [person_id(h, key) for key in keys],
        **changes,
    }
    return dash(h, "POST", "", actor, json=body)


def managers_of(h, house=None):
    """The account ids of a house, from the database."""
    found = rows(h, AuctionHouseManager, AuctionHouseManager.house_id == UUID(str(house or h.house)))
    return {row.admin_user_id for row in found}


def signed_in(h, key):
    """From now on "admin <key>" is this person's account, used with their portal sign-in."""
    account = account_of(h, key)
    h.admins[key], h.headers[key] = account, employee_headers(h, key)
    return account


def house_only(h, key="mia", *, house=None, team=None):
    """An employee without a dashboard account joins the managers of a house."""
    if key not in h.employees:
        add_person(h, key, team=team)
    ids = managers_of(h, house)
    with h.factory() as db:
        present = db.scalars(select(AdminUser).where(AdminUser.id.in_(ids))).all()
    body = {
        "manager_ids": [
            *(str(one.employee_id) for one in present if one.employee_id), person_id(h, key),
        ],
        "unlinked_manager_ids": [str(one.id) for one in present if one.employee_id is None],
    }  # fmt: skip
    data(dash(h, "PATCH", f"/{house or h.house}", "owner", json=body))
    return signed_in(h, key)


def from_portal(h, method, path="", key="mia", **request):
    """A managers' route with an employee's portal token."""
    return h.client.request(method, API + path, headers=employee_headers(h, key), **request)


def dashboard_token(account):
    """What a dashboard sign-in would give this account, if it could sign in."""
    token = create_jwt_token(
        subject=account.id, company_id=account.company_id, token_type="access",
        expires_delta=timedelta(minutes=30), extra_claims={"role": account.role},
    )  # fmt: skip
    return {"Authorization": f"Bearer {token}"}
