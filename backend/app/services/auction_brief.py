"""A live management brief and immutable snapshots of the last completed Cairo week."""

import logging
from datetime import UTC, datetime, time, timedelta
from typing import Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from pydantic import BaseModel
from sqlalchemy import and_, case, exists, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domain.auction_houses.board import HELD, REVIEW, SUBMITTED, WORKING
from app.models import AdminUser, AuctionHouse, Task, TaskAward, TaskSubmission
from app.models.house_auction import TaskDraftSlot, TaskWeeklyBrief
from app.services import auction_dictation
from app.services.auction_scope import managed_house

CAIRO = ZoneInfo("Africa/Cairo")
logger = logging.getLogger(__name__)


def bounds(now: datetime) -> tuple[datetime, datetime]:
    # Friday through Thursday. Construct both midnights locally for daylight saving.
    day = now.astimezone(CAIRO).date()
    friday = day - timedelta(days=(day.weekday() - 4) % 7)
    end = datetime.combine(friday, time.min, tzinfo=CAIRO)
    return (end - timedelta(days=7)).astimezone(UTC), end.astimezone(UTC)


class Advice(BaseModel):
    action: Literal["review", "criteria", "plan"]


def _advice(db, company, week_end, houses, figures):
    # One paid reservation for a group of active houses. No titles, IDs or people leave the app.
    class Suggestions(BaseModel):
        actions: list[Advice]

    request = uuid4()
    day = datetime.now(CAIRO).date().isoformat()
    auction_dictation._reserve(db, company, request, day[:7])
    result, price = auction_dictation._request(
        "For each row [submissions, approvals, returns] choose one useful next action "
        "in input order. review=check review queue, criteria=clarify acceptance criteria, "
        "plan=plan next work. Independent event counts, not a funnel. Return JSON actions.",
        str(figures),
        day,
        Suggestions,
    )
    if len(result.actions) == len(houses):
        db.execute(
            update(TaskWeeklyBrief)
            .where(
                TaskWeeklyBrief.company_id == company,
                TaskWeeklyBrief.week_end == week_end,
                TaskWeeklyBrief.house_id.in_(houses),
            )
            .values(
                advice=case(
                    {h: a.action for h, a in zip(houses, result.actions, strict=True)},
                    value=TaskWeeklyBrief.house_id,
                )
            )
        )
    db.execute(
        update(TaskDraftSlot)
        .where(
            TaskDraftSlot.request_id == request,
            TaskDraftSlot.company_id == company,
        )
        .values(cost_micros=price)
    )
    db.commit()


def prepare(db: Session, now: datetime) -> None:
    start, end = bounds(now)
    pending = db.execute(
        select(AuctionHouse.company_id, AuctionHouse.id)
        .where(
            AuctionHouse.status == "active",
            ~exists().where(
                TaskWeeklyBrief.house_id == AuctionHouse.id, TaskWeeklyBrief.week_end == end
            ),
        )
        .order_by(AuctionHouse.company_id, AuctionHouse.id)
        .limit(50)
    ).all()
    for company in dict.fromkeys(c for c, _ in pending):
        ids = [key for c, key in pending if c == company]

        def totals(model, moment, *filters):
            return dict(
                db.execute(
                    select(model.house_id, func.count())
                    .where(
                        model.company_id == company,
                        model.house_id.in_(ids),
                        moment >= start,
                        moment < end,
                        *filters,
                    )
                    .group_by(model.house_id)
                ).all()
            )

        sent = totals(TaskSubmission, TaskSubmission.submitted_at)
        done = totals(TaskAward, TaskAward.posted_at)
        changed = totals(
            TaskSubmission, TaskSubmission.decided_at, TaskSubmission.state == "returned"
        )
        active, figures = [], []
        for key in ids:
            counts = [sent.get(key, 0), done.get(key, 0), changed.get(key, 0)]
            db.add(
                TaskWeeklyBrief(
                    company_id=company,
                    house_id=key,
                    week_end=end,
                    handed_in=counts[0],
                    completed=counts[1],
                    changes=counts[2],
                )
            )
            if any(counts):
                active.append(key)
                figures.append(counts)
        try:
            db.commit()  # The unique key elects one worker before any paid call.
        except IntegrityError:
            db.rollback()
            continue
        if active and settings.task_draft_key.get_secret_value():
            try:
                _advice(db, company, end, active, figures)
            except Exception as error:
                db.rollback()
                logger.warning("Weekly numbers ready without AI (%s)", type(error).__name__)


def read(db: Session, admin: AdminUser, offset: int = 0) -> dict:
    from app.services.auction_deadlines import overdue

    now = datetime.now(CAIRO)
    start, end = bounds(now)
    houses = db.execute(
        select(AuctionHouse.id, AuctionHouse.name_en, AuctionHouse.name_ar, TaskWeeklyBrief)
        .outerjoin(
            TaskWeeklyBrief,
            and_(
                TaskWeeklyBrief.house_id == AuctionHouse.id,
                TaskWeeklyBrief.company_id == admin.company_id,
                TaskWeeklyBrief.week_end == end,
            ),
        )
        .where(managed_house(admin), AuctionHouse.status == "active")
        .order_by(AuctionHouse.name_en, AuctionHouse.name_ar, AuctionHouse.id)
        .offset(offset)
        .limit(51)
    ).all()
    pending = Task.stage.in_([HELD, WORKING])
    review = Task.stage.in_([REVIEW, SUBMITTED])
    live = {
        key: (n, late, ready)
        for key, n, late, ready in db.execute(
            select(
                Task.house_id,
                func.count(case((pending, 1))),
                func.count(case((and_(pending, overdue(now)), 1))),
                func.count(case((review, 1))),
            )
            .where(
                Task.company_id == admin.company_id,
                Task.house_id.in_([r[0] for r in houses[:50]]),
                Task.status == "active",
                pending | review,
            )
            .group_by(Task.house_id)
        )
    }
    return {
        "start": start.astimezone(CAIRO).date().isoformat(),
        "through": (end.astimezone(CAIRO).date() - timedelta(days=1)).isoformat(),
        "next": offset + 50 if len(houses) > 50 else None,
        "houses": [
            {
                "id": str(key),
                "en": en or ar,
                "ar": ar or en,
                "open": live.get(key, (0, 0, 0))[0],
                "late": live.get(key, (0, 0, 0))[1],
                "review": live.get(key, (0, 0, 0))[2],
                "week": {
                    "submitted": row.handed_in,
                    "approved": row.completed,
                    "changes": row.changes,
                    "advice": row.advice,
                }
                if row
                else None,
            }
            for key, en, ar, row in houses[:50]
        ],
    }
