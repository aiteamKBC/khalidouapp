"""Spec 023, M1: dashboard routes for auction houses, team crests and settings.

Thin on purpose: rules and scope are in ``app.services``. Every route but ``/status``
answers 404 while AUCTION_HOUSES_ENABLED is off, even without a token.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request

from app.api.assessment_deps import Database
from app.api.auction_deps import HouseAccount, LinkedAdmin
from app.api.hci_cache import no_store
from app.core.config import settings
from app.core.responses import success_response
from app.models import AdminUser
from app.schemas.auction_houses import (
    AccountLink,
    ArmsUpdate,
    HouseCreate,
    HouseUpdate,
    NoticesSeen,
    SettingsUpdate,
)
from app.services import (
    auction_account_links,
    auction_houses,
    auction_request_common,
    auction_reviews,
    auction_settings,
    auction_strike_views,
    auction_tracking,
)
from app.services.auction_scope import is_house_admin, require_enabled

router = APIRouter(
    prefix="/auction-houses", tags=["auction-houses"], dependencies=[Depends(no_store)]
)

Level = Literal["company", "house", "task"]


def _enabled_admin(
    _: Annotated[None, Depends(require_enabled)], admin: LinkedAdmin
) -> AdminUser:
    return admin


HouseAdmin = Annotated[AdminUser, Depends(_enabled_admin)]


@router.get("/status")
def status(db: Database, admin: HouseAccount):
    enabled = settings.auction_houses_enabled
    return success_response(
        {
            "enabled": enabled,
            "is_admin": is_house_admin(admin),
            "house_count": auction_houses.count_houses(db, admin) if enabled else 0,
            "review_count": auction_reviews.waiting_count(db, admin) if enabled else 0,
            "request_count": auction_request_common.waiting_count(db, admin) if enabled else 0,
            "reviews": auction_houses.sees_reviews(db, admin) if enabled else False,
            "strikes": auction_strike_views.sees_strikes(db, admin) if enabled else False,
            # Whose houses "yours" are: the portal sign-in has no other way to know its account.
            "account_id": str(admin.id),
        }
    )


@router.get("")
def list_houses(
    db: Database, admin: HouseAdmin, status: Literal["active", "archived"] = "active"
):
    return success_response(auction_houses.list_houses(db, admin, status))


@router.post("", status_code=201)
def create_house(body: HouseCreate, request: Request, db: Database, admin: HouseAdmin):
    house = auction_houses.create_house(db, admin, body, request=request)
    card = auction_houses.house_card(db, admin, house)
    db.commit()
    return success_response(card)


@router.get("/directory")
def directory(db: Database, admin: HouseAdmin):
    return success_response(auction_houses.directory(db, admin))


@router.get("/accounts")
def list_accounts(db: Database, admin: HouseAdmin):
    return success_response(auction_account_links.accounts(db, admin))


@router.put("/accounts/{account_id}/employee")
def link_account(
    account_id: UUID, body: AccountLink, request: Request, db: Database, admin: HouseAdmin
):
    auction_account_links.link(db, admin, account_id, body.employee_id, request=request)
    saved = auction_account_links.accounts(db, admin)
    db.commit()
    return success_response(saved)


@router.delete("/accounts/{account_id}/employee")
def unlink_account(account_id: UUID, request: Request, db: Database, admin: HouseAdmin):
    auction_account_links.unlink(db, admin, account_id, request=request)
    saved = auction_account_links.accounts(db, admin)
    db.commit()
    return success_response(saved)


@router.get("/notices")
def notices(
    db: Database, admin: HouseAdmin, before: Annotated[str | None, Query(max_length=100)] = None
):
    """For a manager who works through the portal and has no dashboard notice list."""
    return success_response(auction_tracking.notice_list(db, admin, before))


@router.post("/notices/seen")
def notices_seen(body: NoticesSeen, db: Database, admin: HouseAdmin):
    updated = auction_tracking.notices_seen(db, admin, body)
    db.commit()
    return success_response({"updated": updated})


@router.put("/teams/{team_id}/arms")
def save_arms(team_id: UUID, body: ArmsUpdate, request: Request, db: Database, admin: HouseAdmin):
    team = auction_houses.save_arms(db, admin, team_id, body, request=request)
    db.commit()
    return success_response(team)


@router.get("/settings/catalogue")
def catalogue(admin: HouseAdmin):
    return success_response(auction_settings.catalogue())


@router.get("/settings/history")
def settings_history(
    db: Database,
    admin: HouseAdmin,
    level: Level,
    owner_id: UUID | None = None,
    limit: int = Query(50, ge=1, le=100),
):
    return success_response(
        auction_settings.history(db, admin, level=level, owner_id=owner_id, limit=limit)
    )


@router.get("/settings")
def get_settings(db: Database, admin: HouseAdmin, level: Level, owner_id: UUID | None = None):
    return success_response(
        auction_settings.settings_at(db, admin, level=level, owner_id=owner_id)
    )


@router.put("/settings")
def save_settings(body: SettingsUpdate, request: Request, db: Database, admin: HouseAdmin):
    auction_settings.save(
        db, admin, level=body.level, owner_id=body.owner_id,
        set_values=body.set, clear=body.clear, reason=body.reason, request=request,
    )
    saved = auction_settings.settings_at(db, admin, level=body.level, owner_id=body.owner_id)
    db.commit()
    return success_response(saved)


@router.patch("/{house_id}")
def update_house(
    house_id: UUID, body: HouseUpdate, request: Request, db: Database, admin: HouseAdmin
):
    house = auction_houses.update_house(db, admin, house_id, body, request=request)
    card = auction_houses.house_card(db, admin, house)
    db.commit()
    return success_response(card)
