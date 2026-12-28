"""Spec 023 M6: strikes and bans (contract-m6.md). Dashboard only, under ``/auction-houses``.

What a person reads about their own is in ``/auction-houses/status`` of the portal and the tracker.
"""

from uuid import UUID

from fastapi import APIRouter
from sqlalchemy.orm import Session

from app.api.assessment_deps import Database
from app.api.auction_deps import LinkedAdmin
from app.api.v1.auction_tasks import ENABLED
from app.core.responses import success_response
from app.models import AdminUser
from app.schemas.auction_houses import CancelStrike, GiveStrike, LiftBan
from app.services import auction_strike_views, auction_strikes

router = APIRouter(prefix="/auction-houses", tags=["auction-houses"], dependencies=ENABLED)


def _saved(db: Session, admin: AdminUser):
    db.commit()
    return success_response(auction_strike_views.board(db, admin))


@router.get("/strikes")
def board(db: Database, admin: LinkedAdmin):
    return success_response(auction_strike_views.board(db, admin))


@router.get("/{house_id}/strikes/people")
def people(house_id: UUID, db: Database, admin: LinkedAdmin):
    return success_response(auction_strike_views.people_of(db, admin, house_id))


@router.post("/strikes")
def give(body: GiveStrike, db: Database, admin: LinkedAdmin):
    auction_strikes.give(db, admin, body)
    return _saved(db, admin)


@router.post("/strikes/{strike_id}/cancel")
def cancel(strike_id: UUID, body: CancelStrike, db: Database, admin: LinkedAdmin):
    auction_strikes.cancel(db, admin, strike_id, body)
    return _saved(db, admin)


@router.post("/bans/{employee_id}/lift")
def lift(employee_id: UUID, body: LiftBan, db: Database, admin: LinkedAdmin):
    auction_strikes.lift(db, admin, employee_id, body)
    return _saved(db, admin)
